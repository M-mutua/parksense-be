/* 1. Add the 'exited' status to the allowed ticket statuses */
alter table tickets drop constraint tickets_status_check;
alter table tickets add constraint tickets_status_check
  check (status in ('issued', 'reserved', 'parked', 'exited', 'paid', 'expired'));

/* 2. Sensor IDs for the 3 physical bays (names must be agreed with hardware) */
update bays
set sensor_id = 'wsm-' || lower(label)
from locations l
where bays.location_id = l.id and l.name = 'West Side Mall';

/* 3. The function the gateway calls when a sensor reading changes */
create function update_bay_sensor(p_sensor_id text, p_occupied boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bay_id uuid;
begin
  update bays
  set sensor_occupied = p_occupied,
      sensor_updated_at = now()
  where sensor_id = p_sensor_id
  returning id into v_bay_id;

  if v_bay_id is null then
    raise exception 'Unknown sensor';
  end if;

  if p_occupied then
    /* A car arrived: a reserved ticket becomes parked and the timer starts */
    update tickets
    set status = 'parked', parked_at = now()
    where bay_id = v_bay_id and status = 'reserved';
  else
    /* A car left: a parked ticket becomes exited */
    update tickets
    set status = 'exited', exited_at = now()
    where bay_id = v_bay_id and status = 'parked';
  end if;
end;
$$;

revoke all on function update_bay_sensor(text, boolean) from public, anon, authenticated;
grant execute on function update_bay_sensor(text, boolean) to service_role;