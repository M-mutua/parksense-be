/* Rollback for 012_presentation_config.sql.
   Run only after confirming that presentation tickets are no longer active. */

begin;

/* Preview the exact presentation rows before restoring them. */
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
  v_presentation_count integer;
  v_distinct_presentation_count integer;
  v_active_ticket_count integer;
begin
  select count(*) into v_presentation_count
  from locations l
  where (l.name, l.type, l.city, l.free_minutes, l.rate_per_hour_kes) in (
    ('West Side Mall', 'mall', 'Nakuru', 3, 1),
    ('Sarit Centre', 'mall', 'Nairobi', 3, 1),
    ('Lanet Fresh Supermarket', 'supermarket', 'Nakuru', 3, 1),
    ('Rift Valley Airfield', 'airport', 'Nakuru', 3, 1)
  );

  select count(distinct (l.name, l.type, l.city))
    into v_distinct_presentation_count
  from locations l
  where (l.name, l.type, l.city) in (
    ('West Side Mall', 'mall', 'Nakuru'),
    ('Sarit Centre', 'mall', 'Nairobi'),
    ('Lanet Fresh Supermarket', 'supermarket', 'Nakuru'),
    ('Rift Valley Airfield', 'airport', 'Nakuru')
  );

  if v_presentation_count <> 4 or v_distinct_presentation_count <> 4 then
    raise exception 'Expected exactly the four presentation locations';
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
    raise exception 'Presentation locations still have active tickets';
  end if;
end;
$$;

alter table locations
  alter column free_minutes set default 30;

update locations l
set free_minutes = 30,
    rate_per_hour_kes = case l.name
      when 'West Side Mall' then 100
      when 'Sarit Centre' then 100
      when 'Lanet Fresh Supermarket' then 50
      when 'Rift Valley Airfield' then 200
    end
where (l.name, l.type, l.city, l.free_minutes, l.rate_per_hour_kes) in (
  ('West Side Mall', 'mall', 'Nakuru', 3, 1),
  ('Sarit Centre', 'mall', 'Nairobi', 3, 1),
  ('Lanet Fresh Supermarket', 'supermarket', 'Nakuru', 3, 1),
  ('Rift Valley Airfield', 'airport', 'Nakuru', 3, 1)
);

/* Restore the charge policy from 011_payments.sql. */
create or replace function calculate_charge(p_ticket_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case
    when t.parked_at is null or t.exited_at is null then 0
    else
      ceil(
        greatest(
          0,
          ceil(extract(epoch from (t.exited_at - t.parked_at)) / 60.0)
            - l.free_minutes
        ) / 60.0
      ) * l.rate_per_hour_kes
  end
  from tickets t
  join locations l on l.id = t.location_id
  where t.id = p_ticket_id;
$$;

revoke all on function calculate_charge(uuid) from public, anon, authenticated;
grant execute on function calculate_charge(uuid) to service_role;

commit;
