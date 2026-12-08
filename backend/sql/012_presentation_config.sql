/* Temporary presentation configuration.
   Run after 011_payments.sql.
   This migration changes only the four seeded locations and the charge
   function. It refuses to run if their expected original values have changed
   or if a reserved, parked, or exited ticket exists for one of them. */

begin;

/* Preview the exact rows and any tickets that would block this change. */
select
  l.id,
  l.name,
  l.type,
  l.city,
  l.free_minutes,
  l.rate_per_hour_kes,
  count(t.id) filter (where t.status in ('reserved', 'parked', 'exited'))
    as active_ticket_count
from locations l
left join tickets t on t.location_id = l.id
where (l.name, l.type, l.city) in (
  ('West Side Mall', 'mall', 'Nakuru'),
  ('Sarit Centre', 'mall', 'Nairobi'),
  ('Lanet Fresh Supermarket', 'supermarket', 'Nakuru'),
  ('Rift Valley Airfield', 'airport', 'Nakuru')
)
group by l.id, l.name, l.type, l.city, l.free_minutes, l.rate_per_hour_kes
order by l.name;

do $$
declare
  v_location_count integer;
  v_distinct_location_count integer;
  v_original_count integer;
  v_active_ticket_count integer;
begin
  select count(*), count(distinct (l.name, l.type, l.city))
    into v_location_count, v_distinct_location_count
  from locations l
  where (l.name, l.type, l.city) in (
    ('West Side Mall', 'mall', 'Nakuru'),
    ('Sarit Centre', 'mall', 'Nairobi'),
    ('Lanet Fresh Supermarket', 'supermarket', 'Nakuru'),
    ('Rift Valley Airfield', 'airport', 'Nakuru')
  );

  if v_location_count <> 4 or v_distinct_location_count <> 4 then
    raise exception 'Expected exactly the four seeded presentation locations';
  end if;

  select count(*) into v_original_count
  from locations l
  where (l.name, l.type, l.city, l.free_minutes, l.rate_per_hour_kes) in (
    ('West Side Mall', 'mall', 'Nakuru', 30, 100),
    ('Sarit Centre', 'mall', 'Nairobi', 30, 100),
    ('Lanet Fresh Supermarket', 'supermarket', 'Nakuru', 30, 50),
    ('Rift Valley Airfield', 'airport', 'Nakuru', 30, 200)
  );

  if v_original_count <> 4 then
    raise exception 'Seeded locations do not match their expected original values';
  end if;

  select count(*) into v_active_ticket_count
  from tickets t
  join locations l on l.id = t.location_id
  where (l.name, l.type, l.city) in (
    ('West Side Mall', 'mall', 'Nakuru'),
    ('Sarit Centre', 'mall', 'Nairobi'),
    ('Lanet Fresh Supermarket', 'supermarket', 'Nakuru'),
    ('Rift Valley Airfield', 'airport', 'Nakuru')
  )
    and t.status in ('reserved', 'parked', 'exited');

  if v_active_ticket_count <> 0 then
    raise exception 'Presentation locations have active tickets';
  end if;
end;
$$;

alter table locations
  alter column free_minutes set default 3;

update locations l
set free_minutes = 3,
    rate_per_hour_kes = 1
where (l.name, l.type, l.city, l.free_minutes, l.rate_per_hour_kes) in (
  ('West Side Mall', 'mall', 'Nakuru', 30, 100),
  ('Sarit Centre', 'mall', 'Nairobi', 30, 100),
  ('Lanet Fresh Supermarket', 'supermarket', 'Nakuru', 30, 50),
  ('Rift Valley Airfield', 'airport', 'Nakuru', 30, 200)
);

/* Charge from confirmed parking timestamps. A positive remainder starts at
   one billable hour, then each additional commenced hour adds the rate. */
create or replace function calculate_charge(p_ticket_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case
    when t.parked_at is null or t.exited_at is null then 0
    when extract(epoch from (t.exited_at - t.parked_at))
         <= l.free_minutes * 60 then 0
    else
      greatest(
        1::numeric,
        ceil(
          (
            extract(epoch from (t.exited_at - t.parked_at)) / 60.0
            - l.free_minutes
          ) / 60.0
        )
      ) * l.rate_per_hour_kes
  end
  from tickets t
  join locations l on l.id = t.location_id
  where t.id = p_ticket_id;
$$;

revoke all on function calculate_charge(uuid) from public, anon, authenticated;
grant execute on function calculate_charge(uuid) to service_role;

commit;
