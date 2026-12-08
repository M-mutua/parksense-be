# ParkSense database

## Database access model

The database is Supabase Postgres. Row Level Security, also called RLS, is enabled on every table. RLS locks a table for API access unless a policy opens it.

The anonymous role can select from `locations` and `bays`. It can also select from the `bay_status` view. There are no public policies for `tickets` or `payments`, so the public cannot read or write those tables. The public can call only the two functions explicitly granted to the anonymous role.

## Tables

### `locations`

Each row is a parking location.

* `id`: UUID primary key.
* `name`: location name.
* `type`: `mall`, `supermarket`, or `airport`.
* `city`: city name.
* `free_minutes`: free parking time in minutes. The historical table default is 30; the temporary presentation migration changes the deployed default and seeded locations to 3.
* `rate_per_hour_kes`: one hourly rate in Kenyan shillings.
* `reserve_timeout_minutes`: how long a reservation lasts. The table default is 5. The demo seed data sets it to 2.

### `bays`

Each row is a parking bay inside a location.

* `id`: UUID primary key.
* `location_id`: foreign key to `locations`. Deleting a location deletes its bays.
* `label`: bay label such as `A1`.
* `sensor_id`: optional unique sensor identifier.
* `sensor_occupied`: latest sensor state, with a default of `false`.
* `sensor_updated_at`: time of the latest sensor update.

The pair of `location_id` and `label` is unique.

### `tickets`

Each row represents a driver's parking ticket.

* `id`: UUID primary key. This is the long secret ticket id.
* `ticket_number`: unique short display number such as `PK000001`.
* `location_id`: foreign key to `locations`.
* `bay_id`: optional foreign key to `bays`. It is empty until a bay is chosen.
* `status`: ticket status.
* `entered_at`: ticket creation time.
* `reserved_until`: reservation deadline.
* `parked_at`: time the sensor saw the car arrive.
* `exited_at`: time the sensor saw the car leave.
* `amount_kes`: amount due or paid, when available.

The database has a partial unique index that allows only one ticket with status `reserved` or `parked` for a bay. This prevents double booking.

### `payments`

Each row records a payment for a ticket.

* `id`: UUID primary key.
* `ticket_id`: foreign key to `tickets`.
* `method`: payment method, with a default of `mpesa`.
* `amount_kes`: payment amount.
* `mpesa_checkout_request_id`: M-Pesa checkout request id from PayHero, when available, and unique.
* `payhero_reference`: PayHero's transaction reference, unique. Used to ask PayHero for the real result.
* `phone_last4`: last 4 digits of the paying phone. The full number is never stored.
* `failure_reason`, `updated_at`: why a payment failed, and when it last changed.
* `mpesa_receipt`: M-Pesa receipt, when available, and unique.
* `status`: `pending`, `success`, or `failed`. The default is `pending`.
* `created_at`: payment creation time.

## Ticket status lifecycle

The normal lifecycle is:

1. `issued`: a ticket was created, but no bay has been selected.
2. `reserved`: a bay was selected and the reservation deadline is running.
3. `parked`: the bay sensor saw the car arrive. This starts the free period timer.
4. `exited`: the bay sensor saw the car leave, so the bay is free again.
5. `paid`: payment was completed after exit.

A `reserved` ticket whose deadline passes becomes `expired`. The view treats an expired reservation as free. A car leaving changes a parked ticket to `exited` immediately. Payment closes the ticket afterwards.

## Public view: `bay_status`

The `bay_status` view is the public dashboard read model. It has these columns:

* `bay_id`
* `location_id`
* `label`
* `status`, which is `free`, `reserved`, or `occupied`
* `reserved_until`, set only while a reservation is live
* `free_period_ends_at`, set only while a ticket is parked. It is `parked_at` plus the location's `free_minutes`.

The view uses the sensor state and the active ticket state together. A sensor that sees a car produces `occupied`. Otherwise, a live reservation produces `reserved`. All other bays are `free`.

The SQL grants select on this view to the anonymous role.

## Database functions and callers

### `issue_ticket(p_location_id uuid)`

This function returns rows with `ticket_id` as a UUID and `ticket_no` as short text. It inserts a ticket with status `issued`. It fails when the location id does not exist.

Execute is granted to the anonymous role only, and was verified with a query of the routine privileges after 009 was applied. It is a security definer function. No public frontend code should receive or use the secret key.

### `reserve_bay(p_ticket_id uuid, p_bay_id uuid)`

This function returns the reservation deadline as a `timestamptz`.

It succeeds only when the ticket is `issued`, the bay is in the same location, the sensor does not see a car, and no other ticket holds the bay. It first expires an old reservation on that bay when its deadline has passed.

It raises `Cannot reserve this bay` for a bad or non issued ticket, a bay in the wrong location, or a car detected by the sensor. It raises `Bay already taken` when a unique constraint detects another active holder.

Execute is granted to the anonymous role only, and was verified with a query of the routine privileges after 009 was applied.

### `update_bay_sensor(p_sensor_id text, p_occupied boolean)`

This function returns no rows. It updates the matching bay's `sensor_occupied` and `sensor_updated_at` values.

When `p_occupied` is true, a reserved ticket for the bay becomes `parked` and gets `parked_at`. When it is false, a parked ticket becomes `exited` and gets `exited_at`. An unknown sensor raises `Unknown sensor`.

The SQL revokes execute from `public`, `anon`, and `authenticated`, and grants execute only to `service_role`. The Python gateway uses the Supabase secret key for this call. A publishable key receives permission denied.

## Design decisions

1. Sensor state in `bays.sensor_occupied` is separate from booking state in `tickets`. The public view combines them.
2. A car leaving frees the bay immediately by changing the ticket to `exited`. Payment closes the ticket afterwards.
3. Reservation and ticket logic live in database functions, called Option A. This keeps the logic simple and atomic. Edge Functions are used only for PayHero M-Pesa payments.
4. Each location has one flat hourly rate. Pricing is not tiered in this version.
5. All times use UTC. Kenya is UTC plus 3, so the frontend converts times to `Africa/Nairobi` when displaying them.

## Security and known weaknesses

1. Anyone with the publishable key can create unlimited tickets and reserve bays. A script could reserve every bay repeatedly, causing denial of service. This is accepted for the class demo. A real system needs a deposit by M-Pesa before reserving or rate limiting.
2. The ticket id is the only secret protecting a ticket. It must not be shared or logged. The short ticket number is for display only and must never be used to look up a ticket.
3. The secret key lives only on the gateway laptop. A leak would give full database access.
4. Rates are estimates, and pricing is a flat rate simplification.
5. Error messages are deliberately generic.


## Payment functions (011_payments.sql and 012_presentation_config.sql)

* `calculate_charge(ticket_id)`: uses confirmed `parked_at` and `exited_at`. The presentation definition charges 0 through the configured free period, then at least one commenced billable hour for any positive remainder, at the location rate. Internal, `service_role` only.
* `get_ticket(ticket_id)`: anon. Returns one ticket with bay label, times, amount due and latest payment status. Lookup is by the secret ticket id only.
* `settle_free_exit(ticket_id)`: anon. Marks an `exited` ticket `paid` when the charge is 0.
* `begin_payment(ticket_id, phone_last4)`: `service_role`. Needs an `exited` ticket and a charge above 0. Refuses a second prompt within 90 seconds. At most one `pending` payment per ticket.
* `attach_payhero_ref(...)`: `service_role`. Saves PayHero's reference after the STK push is queued.
* `complete_payment(payment_id, success, receipt, reason)`: `service_role`. Idempotent. On success the payment is `success` and the ticket is `paid`.

With the presentation configuration (3 free minutes and KES 1 per hour), the charge cases are: 2 minutes = KES 0, 3 minutes exactly = KES 0, 3 minutes 1 second = KES 1, 20 minutes = KES 1, 45 minutes = KES 1, 63 minutes = KES 1, and 63 minutes 1 second = KES 2. The backend calculates these values from the confirmed parking timestamps; the frontend does not calculate the amount.
