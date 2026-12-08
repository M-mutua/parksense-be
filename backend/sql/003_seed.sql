/* Seed data: real venues, temporary presentation rates */
/* Sarit Centre rate approximates its published tariff. */
/* West Side Mall rate is an ESTIMATE, no published rate found. */
insert into locations
  (name, type, city, free_minutes, rate_per_hour_kes, reserve_timeout_minutes)
values
  ('West Side Mall', 'mall', 'Nakuru',  3, 1, 2),
  ('Sarit Centre',   'mall', 'Nairobi', 3, 1, 2);

/* West Side Mall has 3 bays to match the foam board model. */
insert into bays (location_id, label)
select l.id, b.label
from locations l
join (values
  ('West Side Mall', 'A1'),
  ('West Side Mall', 'A2'),
  ('West Side Mall', 'A3'),
  ('Sarit Centre', 'A1'),
  ('Sarit Centre', 'A2'),
  ('Sarit Centre', 'A3'),
  ('Sarit Centre', 'A4'),
  ('Sarit Centre', 'A5')
) as b(lot_name, label) on b.lot_name = l.name;
