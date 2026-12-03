create view bay_status as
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
  end as free_period_ends_at
from bays b
join locations l on l.id = b.location_id
left join tickets t
  on t.bay_id = b.id and t.status in ('reserved', 'parked');

grant select on bay_status to anon;