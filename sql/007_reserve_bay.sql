create function reserve_bay(p_ticket_id uuid, p_bay_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deadline timestamptz;
begin
  /* Clear an old reservation on this bay whose deadline has passed */
  update tickets
  set status = 'expired'
  where bay_id = p_bay_id
    and status = 'reserved'
    and reserved_until <= now();

  /* Reserve the bay for this ticket, only if every rule holds */
  update tickets t
  set bay_id = p_bay_id,
      status = 'reserved',
      reserved_until = now() + make_interval(mins => l.reserve_timeout_minutes)
  from bays b, locations l
  where t.id = p_ticket_id
    and t.status = 'issued'
    and b.id = p_bay_id
    and b.location_id = t.location_id
    and b.sensor_occupied = false
    and l.id = t.location_id
  returning t.reserved_until into v_deadline;

  if v_deadline is null then
    raise exception 'Cannot reserve this bay';
  end if;

  return v_deadline;

exception
  when unique_violation then
    raise exception 'Bay already taken';
end;
$$;

revoke all on function reserve_bay(uuid, uuid) from public;
grant execute on function reserve_bay(uuid, uuid) to anon;