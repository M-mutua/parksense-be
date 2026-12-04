"""Parsing of one serial line."""
import json
import re

SENSOR_ID_PATTERN = re.compile(r"^[a-z0-9-]{1,32}$")


def parse_reading(line):
    """Return (raw_sensor_id, occupied), or None if the line is not valid.

    Numeric ids are accepted (and turned into text) so a simple Arduino
    sketch can send {"sensor_id": 1, "occupied": true}.
    """
    try:
        data = json.loads(line)
    except (json.JSONDecodeError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    sensor_id = data.get("sensor_id")
    occupied = data.get("occupied")
    if isinstance(sensor_id, int) and not isinstance(sensor_id, bool):
        sensor_id = str(sensor_id)
    if not isinstance(sensor_id, str) or not SENSOR_ID_PATTERN.match(sensor_id):
        return None
    if not isinstance(occupied, bool):
        return None
    return sensor_id, occupied
