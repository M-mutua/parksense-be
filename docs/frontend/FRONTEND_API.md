# ParkSense frontend API

## Client setup

Use the publishable key in frontend code. Do not use the Supabase secret key in the frontend.

Do not use Supabase Auth sign in in this app. The read policies and function grants are written for the anonymous role only, so a signed in user would receive the authenticated role and would see no data.

```js
import { createClient } from '@supabase/supabase-js'

const supabase = createClient('<PROJECT_URL>', '<PUBLISHABLE_KEY>')
```

The examples below use the anonymous role. The SQL grants that role public read access to locations, bays, and `bay_status`, and execute access to `issue_ticket` and `reserve_bay`.

## Read locations

```js
const { data, error } = await supabase
  .from('locations')
  .select('id, name, type, city, free_minutes, rate_per_hour_kes, reserve_timeout_minutes')
```

On success, `data` is an array of rows with this shape:

```js
[
  {
    id: 'location uuid',
    name: 'West Side Mall',
    type: 'mall',
    city: 'Nakuru',
    free_minutes: 30,
    rate_per_hour_kes: 100,
    reserve_timeout_minutes: 2
  }
]
```

The allowed location types are `mall`, `supermarket`, and `airport`. The anonymous role can read this table. It cannot write it. If the request fails, `error` contains the Supabase client error.

## Read bays

```js
const { data, error } = await supabase
  .from('bays')
  .select('id, location_id, label, sensor_id, sensor_occupied, sensor_updated_at')
  .eq('location_id', locationId)
```

On success, `data` is an array of rows with this shape:

```js
[
  {
    id: 'bay uuid',
    location_id: 'location uuid',
    label: 'A1',
    sensor_id: 'wsm-a1',
    sensor_occupied: false,
    sensor_updated_at: 'UTC timestamp or null'
  }
]
```

The anonymous role can read this table. It cannot write it. If the request fails, inspect `error`.

For the dashboard status, prefer `bay_status`. It combines sensor occupancy with active reservations and parked tickets.

## Read bay status

```js
const { data, error } = await supabase
  .from('bay_status')
  .select('bay_id, location_id, label, status, reserved_until, free_period_ends_at')
  .eq('location_id', locationId)
```

On success, `data` is an array of rows with this shape:

```js
[
  {
    bay_id: 'bay uuid',
    location_id: 'location uuid',
    label: 'A1',
    status: 'free',
    reserved_until: null,
    free_period_ends_at: null
  }
]
```

`status` is `free`, `reserved`, or `occupied`.

* `reserved_until` is set only while the bay has a live reservation.
* `free_period_ends_at` is set only while a ticket is parked. It is `parked_at` plus the location's free minutes.
* An expired reservation appears as `free`.
* Sensor occupancy takes precedence in the view, so a bay whose sensor sees a car appears as `occupied`.

The anonymous role can read the view. If the request fails, inspect `error`.

Until Realtime is set up, refresh this query every 3 seconds. Calculate the countdown in the browser from the returned timestamps. Do not rely on a countdown value stored in the database.

## Issue a ticket

```js
const { data, error } = await supabase.rpc('issue_ticket', {
  p_location_id: locationId
})
```

On success, the function returns rows. In `supabase-js`, `data` is an array containing the new ticket row:

```js
[
  {
    ticket_id: 'long secret uuid',
    ticket_no: 'PK000001'
  }
]
```

The function creates a ticket with status `issued` and no bay. It fails when the location id does not exist. A failed request is returned in `error`.

Keep `ticket_id` private. It works like a password and must not be shared, logged, or placed in analytics data. `ticket_no` is a short display number only. Never use `ticket_no` to look anything up.

## Reserve a bay

```js
const { data, error } = await supabase.rpc('reserve_bay', {
  p_ticket_id: ticketId,
  p_bay_id: bayId
})
```

On success, `data` is the reservation deadline as a `timestamptz` value returned by Supabase:

```js
'UTC timestamp'
```

The reservation succeeds only when all of these conditions hold:

* the ticket is in `issued` status
* the bay belongs to the same location as the ticket
* the bay sensor does not currently see a car
* no other active ticket holds the bay

The database clears an old reservation whose deadline has passed before trying to reserve the bay. Only one ticket can be in `reserved` or `parked` status for a bay.

The database uses these errors:

* `Cannot reserve this bay` means the ticket is invalid or not issued, the bay is in another location, or the sensor sees a car.
* `Bay already taken` means another active reservation or parked ticket holds the bay.

A failed request is returned in `error`.

## Time and display rules

All times are stored in UTC. Convert them to `Africa/Nairobi` before displaying them. Kenya is UTC plus 3.

Use the timestamps from `bay_status` to calculate reservation and free period countdowns in the browser. Refresh `bay_status` every 3 seconds until Realtime is available.

## Read a ticket

```js
const { data, error } = await supabase.rpc('get_ticket', { p_ticket_id: ticketId })
```

`data[0]` has `ticket_id, ticket_no, location_id, bay_id, bay_label, status, entered_at, reserved_until, parked_at, exited_at, amount_kes, payment_status`. While `status` is `exited`, `amount_kes` is the live amount due. Poll every 3 seconds after reserving. `status` moves to `exited` when the car leaves, then `paid`.

## Pay by M-Pesa (PayHero)

When the ticket is `exited` and `amount_kes` is above 0:

```js
const { error } = await supabase.functions.invoke('pay-start', {
  body: { ticket_id: ticketId, phone: '0712345678' }
})
```

The driver gets an M-Pesa prompt. Keep polling `get_ticket`. `payment_status` becomes `success` (and `status` becomes `paid`) or `failed`. While waiting, also call `supabase.functions.invoke('pay-status', { body: { ticket_id } })` each poll so a late PayHero webhook never blocks the driver. Errors from `pay-start` carry a safe message in `{ error }`.

If `amount_kes` is 0, call `supabase.rpc('settle_free_exit', { p_ticket_id: ticketId })` to close the ticket.

Never put the Supabase secret key in frontend code. It belongs only on the gateway laptop.
