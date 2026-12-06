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

1. `sql/001_tables.sql`
2. `sql/002_policies.sql`
3. `sql/003_seed.sql`
4. `sql/004_more_seed.sql`
5. `sql/005_bay_status_view.sql`
6. `sql/006_issue_ticket.sql`
7. `sql/007_reserve_bay.sql`
8. `sql/008_sensor_link.sql`
9. `sql/009_tighten_grants.sql`
10. `sql/010_sensor_health.sql` (dead sensor flag, adds `sensor_offline` to `bay_status`)
11. `sql/011_payments.sql` (charge calculation, `get_ticket`, PayHero payment functions)

009 removes the default execute grant from the authenticated role on issue_ticket and reserve_bay.

The order matters. The first file creates the tables. Later files add policies, sample data, the view, and database functions. `008_sensor_link.sql` adds the final `exited` ticket status and creates `update_bay_sensor`. `009_tighten_grants.sql` tightens the function grants.

## Seed data

The SQL seeds 4 locations and 17 bays.

* `003_seed.sql` creates West Side Mall in Nakuru, a mall with 3 bays and a rate of 100 KES per hour. This rate is an estimate because no published rate was found.
* `003_seed.sql` creates Sarit Centre in Nairobi, a mall with 5 bays and a rate of 100 KES per hour. This approximates its published tiered tariff.
* `004_more_seed.sql` creates Lanet Fresh Supermarket in Nakuru, a supermarket with 4 bays and a rate of 50 KES per hour, and Rift Valley Airfield in Nakuru, an airport with 5 bays and a rate of 200 KES per hour. Both are made up with placeholder rates.
* West Side Mall and Sarit Centre are real venues.
* All four locations use 30 free minutes and a 2 minute reservation timeout for the demo.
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

1. [ ] Charge calculation function. The rule decision is pending. The recommended rule is per started hour after the free period. It must use the server clock only.
2. [ ] M-Pesa payment. Add an Edge Function for the Daraja STK push and a callback endpoint. It needs Safaricom sandbox credentials. The callback is not signed, so accept only callbacks that match a pending payment and make repeated callbacks harmless. Then change the ticket to paid.
3. [ ] A read function so the ticket page can show its own ticket, including status, bay, times, and amount due, by secret ticket id.
4. [ ] Live updates. Realtime is not enabled yet. It cannot watch a view, and tickets are locked. Decide between polling `bay_status` and enabling Realtime on a table.
5. [ ] Flag a car detected in a bay with no ticket. The planned marker belongs in `bay_status`.
6. [ ] Clean up tickets that stay issued forever when a driver never picks a bay.
7. [ ] Agree sensor IDs and the serial JSON format with the hardware team. Ask the hardware to resend each bay state every few seconds so a lost update can correct itself.
8. [ ] Invite the other backend members to the Supabase project. Agree that SQL changes go through one person as numbered files in the `sql` folder.
9. [ ] Check the 2 minute demo timeout and the placeholder rates before the demo.


## PayHero payments setup

Payment code is in `supabase/functions/` (`pay-start`, `pay-status`, `payhero-callback`) and `backend/sql/011_payments.sql`.

1. Create a PayHero account, add an M-Pesa payment channel, and note the channel id and the API username and password.
2. Set the secrets. Never commit them and never put them in the frontend:

```sh
supabase secrets set PAYHERO_API_USERNAME='<USERNAME>' PAYHERO_API_PASSWORD='<PASSWORD>' PAYHERO_CHANNEL_ID='<CHANNEL_ID>' PAYHERO_CALLBACK_SECRET="$(openssl rand -hex 24)"
```

3. Deploy: `supabase functions deploy pay-start pay-status payhero-callback`. `config.toml` already turns off JWT checks for `payhero-callback` only.
4. Test with a small real amount such as KES 1. PayHero has no sandbox. Use the gateway simulator to move a ticket to `exited`.

The amount charged is always computed in the database (`calculate_charge`). The callback body is never trusted: the server asks PayHero for the transaction status before marking anything paid.
