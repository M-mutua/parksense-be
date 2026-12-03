"""ParkSense gateway.

Reads one JSON line per reading from the Arduino over USB serial, for example
{"sensor_id": "wsm-a1", "occupied": true}, and forwards changes to Supabase.
"""
import argparse
import json
import logging
import os
import re
import sys

import requests
import serial

log = logging.getLogger("gateway")
SENSOR_ID_PATTERN = re.compile(r"^[a-z0-9-]{1,32}$")


def require_env(name):
    value = os.environ.get(name)
    if not value:
        sys.exit(f"Missing environment variable: {name}")
    return value


def make_headers(secret_key):
    headers = {"apikey": secret_key, "Content-Type": "application/json"}
    if secret_key.startswith("eyJ"):  # older JWT style keys also need this
        headers["Authorization"] = f"Bearer {secret_key}"
    return headers


def parse_reading(line):
    """Return (sensor_id, occupied), or None if the line is not valid."""
    try:
        data = json.loads(line)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    sensor_id = data.get("sensor_id")
    occupied = data.get("occupied")
    if not isinstance(sensor_id, str) or not SENSOR_ID_PATTERN.match(sensor_id):
        return None
    if not isinstance(occupied, bool):
        return None
    return sensor_id, occupied


def send_reading(base_url, headers, sensor_id, occupied):
    response = requests.post(
        f"{base_url}/rest/v1/rpc/update_bay_sensor",
        headers=headers,
        json={"p_sensor_id": sensor_id, "p_occupied": occupied},
        timeout=10,
    )
    if not response.ok:
        raise RuntimeError(f"HTTP {response.status_code}: {response.text[:200]}")


def run_serial(port, baud, base_url, headers):
    last_sent = {}  # last value we successfully sent for each sensor
    with serial.Serial(port, baud, timeout=1) as arduino:
        log.info("Listening on %s at %d baud", port, baud)
        while True:
            raw = arduino.readline().decode("utf-8", errors="ignore").strip()
            if not raw:
                continue
            reading = parse_reading(raw)
            if reading is None:
                log.warning("Ignored invalid line: %r", raw[:80])
                continue
            sensor_id, occupied = reading
            if last_sent.get(sensor_id) == occupied:
                continue  # nothing changed, do not call the database
            try:
                send_reading(base_url, headers, sensor_id, occupied)
            except (requests.RequestException, RuntimeError) as err:
                log.error("Could not send %s: %s", sensor_id, err)
                continue  # last_sent not updated, so the next line retries
            last_sent[sensor_id] = occupied
            log.info("%s is now %s", sensor_id, "occupied" if occupied else "free")


def main():
    parser = argparse.ArgumentParser(description="ParkSense sensor gateway")
    parser.add_argument(
        "--simulate",
        nargs=2,
        metavar=("SENSOR_ID", "STATE"),
        help="send one fake reading (STATE is occupied or free) and exit",
    )
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

    base_url = require_env("SUPABASE_URL").rstrip("/")
    headers = make_headers(require_env("SUPABASE_SECRET_KEY"))

    if args.simulate:
        sensor_id, state = args.simulate
        if state not in ("occupied", "free"):
            sys.exit("STATE must be 'occupied' or 'free'")
        send_reading(base_url, headers, sensor_id, state == "occupied")
        log.info("Sent %s as %s", sensor_id, state)
        return

    port = os.environ.get("SERIAL_PORT", "/dev/ttyACM0")
    baud = int(os.environ.get("BAUD_RATE", "9600"))
    try:
        run_serial(port, baud, base_url, headers)
    except KeyboardInterrupt:
        log.info("Stopped")


if __name__ == "__main__":
    main()
