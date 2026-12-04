insert into locations
  (name, type, city, free_minutes, rate_per_hour_kes, reserve_timeout_minutes)
values
  ('Lanet Fresh Supermarket', 'supermarket', 'Nakuru', 30, 50,  2),
  ('Rift Valley Airfield',    'airport',     'Nakuru', 30, 200, 2);

insert into bays (location_id, label)
select l.id, b.label
from locations l
join (values
  ('Lanet Fresh Supermarket', 'A1'),
  ('Lanet Fresh Supermarket', 'A2'),
  ('Lanet Fresh Supermarket', 'A3'),
  ('Lanet Fresh Supermarket', 'A4'),
  ('Rift Valley Airfield', 'A1'),
  ('Rift Valley Airfield', 'A2'),
  ('Rift Valley Airfield', 'A3'),
  ('Rift Valley Airfield', 'A4'),
  ('Rift Valley Airfield', 'A5')
) as b(lot_name, label) on b.lot_name = l.name;