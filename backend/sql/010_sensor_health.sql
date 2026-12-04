/* Sensor health: lets the dashboard flag a dead sensor.
   The gateway watches the heartbeat and calls report_sensor_health.
   It re-reports every ~30s, so a silent gateway also shows as offline. */

alter table bays
  add column sensor_online boolean not null default true,
  add column sensor_last_seen timestamptz;

/* Any reading also proves the sensor is alive */
create or replace function update_bay_sensor(p_sensor_id text, p_occupied boolean)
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
      sensor_updated_at = now(),
      sensor_online = true,
      sensor_last_seen = now()
  where sensor_id = p_sensor_id
  returning id into v_bay_id;

  if v_bay_id is null then
    raise exception 'Unknown sensor';
  end if;

  if p_occupied then
    update tickets
    set status = 'parked', parked_at = now()
    where bay_id = v_bay_id and status = 'reserved';
  else
    update tickets
    set status = 'exited', exited_at = now()
    where bay_id = v_bay_id and status = 'parked';
  end if;
end;
$$;

create function report_sensor_health(p_sensor_id text, p_online boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update bays
  set sensor_online = p_online,
      sensor_last_seen = case when p_online then now() else sensor_last_seen end
  where sensor_id = p_sensor_id;

  if not found then
    raise exception 'Unknown sensor';
  end if;
end;
$$;

revoke all on function report_sensor_health(text, boolean) from public, anon, authenticated;
grant execute on function report_sensor_health(text, boolean) to service_role;

/* Expose the flag. New columns must go last in a replaced view.
   Offline if flagged, or if the gateway has not reported for 2 minutes. */
create or replace view bay_status as
select
  b.id as bay_id,
  b.location_id,
  b.label,
  case
    when b.sensor_occupied then 'occupied'
    when t.status = 'reserved' and t.reserved_until > now() then 'reserved'
    else 'free'
  end as status,
  case
    when t.status = 'reserved' and t.reserved_until > now()
      then t.reserved_until
  end as reserved_until,
  case
    when t.status = 'parked'
      then t.parked_at + make_interval(mins => l.free_minutes)
  end as free_period_ends_at,
  (b.sensor_id is not null
   and (not b.sensor_online
        or b.sensor_last_seen is null
        or b.sensor_last_seen < now() - interval '2 minutes')) as sensor_offline
from bays b
join locations l on l.id = b.location_id
left join tickets t
  on t.bay_id = b.id and t.status in ('reserved', 'parked');
