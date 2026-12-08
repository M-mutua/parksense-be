# ParkSense backend

## Overview

ParkSense Kenya is a smart parking system. Sensors detect cars in parking bays. The sensor data goes to a Supabase backend. A web dashboard shows bay availability. A driver receives a ticket by QR code, picks a bay, parks, and pays by M-Pesa at exit.

The backend uses Supabase with a Postgres database and a Python gateway. The gateway reads JSON readings from an Arduino over USB serial and sends sensor updates to Supabase.

The frontend developers are Amy and Reagan. The hardware team is Ericko and Ian. The backend team is Moses, Mathias, and Kamau.

More detail is in [FRONTEND_API.md](FRONTEND_API.md) and [DATABASE.md](DATABASE.md).

## Architecture summary

1. An Arduino sensor reports whether a bay is occupied.
2. The Python gateway reads one JSON line at a time over USB serial.
3. The gateway calls the `update_bay_sensor` database function with its secret key.
4. Supabase stores locations, bays, tickets, and payments in Postgres.
5. The frontend reads public locations, bays, and the `bay_status` view with the publishable key.
6. The frontend creates a ticket and reserves a bay through database functions.
7. The sensor changes the ticket from reserved to parked when a car arrives, then to exited when the car leaves.
8. After exit, the driver pays by M-Pesa through PayHero. The `pay-start` Edge Function sends the STK push, and `payhero-callback` / `pay-status` confirm the result with PayHero and close the ticket.

Sensor occupancy and booking state are stored separately. The `bay_status` view combines them for the public dashboard.

## SQL setup order

Run these files in this order in the Supabase SQL editor:

1. `backend/sql/001_tables.sql`
2. `backend/sql/002_policies.sql`
3. `backend/sql/003_seed.sql`
4. `backend/sql/004_more_seed.sql`
5. `backend/sql/005_bay_status_view.sql`
6. `backend/sql/006_issue_ticket.sql`
7. `backend/sql/007_reserve_bay.sql`
8. `backend/sql/008_sensor_link.sql`
9. `backend/sql/009_tighten_grants.sql`
10. `backend/sql/010_sensor_health.sql` (dead sensor flag, adds `sensor_offline` to `bay_status`)
11. `backend/sql/011_payments.sql` (charge calculation, `get_ticket`, PayHero payment functions)
12. `backend/sql/012_presentation_config.sql` (temporary 3-minute free period, KES 1 seeded rates, and minimum-hour charge calculation)

009 removes the default execute grant from the authenticated role on issue_ticket and reserve_bay.
012 is the temporary presentation configuration. The rollback is in `backend/sql/rollback_012_presentation_config.sql`.

The order matters. The first file creates the tables. Later files add policies, sample data, the view, and database functions. `008_sensor_link.sql` adds the final `exited` ticket status and creates `update_bay_sensor`. `009_tighten_grants.sql` tightens the function grants.

## Seed data

The SQL seeds 4 locations and 17 bays.

* `003_seed.sql` creates West Side Mall in Nakuru, a mall with 3 bays and a temporary presentation rate of KES 1 per hour. The normal reference rate is an estimate because no published rate was found.
* `003_seed.sql` creates Sarit Centre in Nairobi, a mall with 5 bays and a temporary presentation rate of KES 1 per hour. The normal reference rate approximates its published tiered tariff.
* `004_more_seed.sql` creates Lanet Fresh Supermarket in Nakuru, a supermarket with 4 bays, and Rift Valley Airfield in Nakuru, an airport with 5 bays. Both use a temporary presentation rate of KES 1 per hour; their normal reference rates are KES 50 and KES 200.
* West Side Mall and Sarit Centre are real venues.
* The presentation configuration uses 3 free minutes, KES 1 per hour at all four locations, and a 2 minute reservation timeout for the demo. The backend charges KES 0 through 3 minutes, then at least one hourly rate for any positive billable duration.
* `008_sensor_link.sql` sets sensor ids `wsm-a1`, `wsm-a2`, and `wsm-a3` on the West Side Mall bays. These names must be agreed with the hardware team.

## Gateway setup and run

The gateway is in `backend/gateway/bridge.py`. It needs Python and the dependencies in `backend/gateway/requirements.txt`.

From the repository root, create and activate the virtual environment and install the dependencies:

```sh
cd backend/gateway
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
```

Set the configuration from environment variables. The first command uses the placeholder only. Replace it with the project URL when running the gateway.

```sh
export SUPABASE_URL='<PROJECT_URL>'
read -s SUPABASE_SECRET_KEY
export SUPABASE_SECRET_KEY
export SERIAL_PORT='/dev/ttyACM0'
export BAUD_RATE='9600'
```

`SERIAL_PORT` and `BAUD_RATE` are optional. The defaults are `/dev/ttyACM0` and `9600`. Reading the secret with `read -s` avoids putting the secret value in shell history. Do not create a `.env` file with the key. Never put the secret key in frontend code.

Start the gateway with:

```sh
python bridge.py
```

The gateway expects one JSON line for each sensor reading:

```json
{"sensor_id": "wsm-a1", "occupied": true}
```

For a hardware free reading, send `false` instead of `true`. The gateway ignores malformed readings. It forwards only readings that changed, and it retries a reading on the next identical line if the previous send failed.

For a manual simulation, use the following command after setting the environment variables:

```sh
python bridge.py --simulate wsm-a1 occupied
```

Use `free` instead of `occupied` for a free reading. This command sends an actual request to Supabase, so it must not be used against a real database unless that is intended.

### Gateway features

* Reconnects to the serial port with backoff and re-scans for `ttyACM*`/`ttyUSB*` after a replug.
* `sensors.json` maps ids sent by the Arduino to the `sensor_id` in the database and lists the sensors that must send heartbeats.
* Readings are written to a local SQLite file first. If Supabase is unreachable they stay there and only the latest state per sensor is sent when it returns.
* A sensor silent for `HEARTBEAT_TIMEOUT` seconds (default 15) is flagged dead through `report_sensor_health`. The Arduino should resend each state every few seconds.
* Simulator, with no hardware: `python bridge.py --sim` prints fake events and sends nothing. Add `--sim-kill wsm-a2` to make a sensor go silent, and `--live` to really send to Supabase.
* Tests: `python -m pip install pytest && python -m pytest tests`.

## Status

Done and tested:

* tables
* security rules
* seed data
* public `bay_status` view
* `issue_ticket`
* `reserve_bay`, including double booking and expiry
* the sensor link and gateway
* refusal of `update_bay_sensor` for the publishable key

Remaining, with owners to be decided by the team:

1. [ ] Live updates. Realtime is not enabled yet. The frontend currently polls `bay_status` every 3 seconds.
2. [ ] Flag a car detected in a bay with no ticket. The planned marker belongs in `bay_status`.
3. [ ] Clean up tickets that stay issued forever when a driver never picks a bay.
4. [ ] Agree sensor IDs and the serial JSON format with the hardware team. Ask the hardware to resend each bay state every few seconds so a lost update can correct itself.
5. [ ] Invite the other backend members to the Supabase project. Agree that SQL changes go through one person as numbered files in the `backend/sql` folder.
6. [ ] Apply and verify the temporary presentation configuration before the demo, then restore it afterwards.


## PayHero payments setup

Payment code is in `supabase/functions/` (`pay-start`, `pay-status`, `payhero-callback`) and `backend/sql/011_payments.sql`.

1. Create a PayHero account, add an M-Pesa payment channel, and note the channel id and the API username and password.
2. Set the PayHero secrets server-side. Never commit them and never put them in the frontend:

```sh
supabase secrets set PAYHERO_API_USERNAME='<USERNAME>' PAYHERO_API_PASSWORD='<PASSWORD>' PAYHERO_CHANNEL_ID='<CHANNEL_ID>' PAYHERO_CALLBACK_SECRET="$(openssl rand -hex 24)"
```

3. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` must be available to the Edge Functions. Supabase normally provides these hosted-function values; verify their presence by name only.
4. Deploy each function from the repository root: `supabase functions deploy pay-start`, `supabase functions deploy pay-status`, and `supabase functions deploy payhero-callback`. `config.toml` turns off JWT checks for `payhero-callback` only; the other two keep JWT verification enabled.
5. If using a custom public HTTPS domain, set the server-side `PAYHERO_CALLBACK_URL` to the public route that forwards to `payhero-callback` and preserves the `secret` query parameter. Otherwise the function uses the Supabase Edge Function URL automatically.
6. Do not test a real payment until the callback route, secrets and PayHero channel have been verified. PayHero's STK Push documentation does not specify a minimum amount; its payment-button example uses amount 1, but that does not prove that every M-Pesa channel accepts a KES 1 STK transaction.

The amount charged is always computed in the database (`calculate_charge`). The callback body is never trusted: the server asks PayHero for the transaction status before marking anything paid.

### Temporary presentation configuration

`backend/sql/012_presentation_config.sql` is a forward migration for the already-populated database. It previews the four exact seeded locations, verifies their expected original values (30 free minutes and rates of 100, 100, 50, and 200 KES), refuses to continue if those values differ or if a `reserved`, `parked`, or `exited` ticket exists, and then changes only those locations to 3 free minutes and KES 1 per hour. It also replaces the authoritative `calculate_charge` function so a positive billable duration charges at least one commenced hour. It does not modify tickets or payments.

Fresh seed deployments use the temporary values directly in `003_seed.sql` and `004_more_seed.sql`. Do not apply the forward migration to a live database until the presentation window is approved; these instructions are not executed by the application task.

The exact rollback is `backend/sql/rollback_012_presentation_config.sql`. It restores the four original rates, the 30-minute default and location values, and the original charge function. Confirm that presentation tickets are no longer active before running it.
