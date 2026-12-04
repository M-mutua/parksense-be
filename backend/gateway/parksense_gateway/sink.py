"""Talking to Supabase, and classifying failures."""
import logging

import requests

log = logging.getLogger("gateway.sink")


class TransientError(Exception):
    """Network or server problem. Keep the reading and try again later."""


class PermanentError(Exception):
    """Supabase rejected the reading (for example unknown sensor). Drop it."""


def make_headers(secret_key):
    headers = {"apikey": secret_key, "Content-Type": "application/json"}
    if secret_key.startswith("eyJ"):  # older JWT style keys also need this
        headers["Authorization"] = f"Bearer {secret_key}"
    return headers


class SupabaseSink:
    def __init__(self, base_url, secret_key, session=None):
        self.base_url = base_url.rstrip("/")
        self.headers = make_headers(secret_key)
        self.session = session or requests.Session()

    def _rpc(self, name, payload):
        try:
            response = self.session.post(
                f"{self.base_url}/rest/v1/rpc/{name}",
                headers=self.headers,
                json=payload,
                timeout=10,
            )
        except requests.RequestException as err:
            raise TransientError(str(err)) from err
        if response.ok:
            return
        message = f"HTTP {response.status_code}: {response.text[:200]}"
        status = response.status_code
        # 401/403 mean a bad key or grant. Keep the data, the operator can fix it.
        if status >= 500 or status in (401, 403, 408, 429):
            raise TransientError(message)
        raise PermanentError(message)

    def send_reading(self, sensor_id, occupied):
        self._rpc("update_bay_sensor", {"p_sensor_id": sensor_id, "p_occupied": occupied})

    def report_health(self, sensor_id, online):
        self._rpc("report_sensor_health", {"p_sensor_id": sensor_id, "p_online": online})


class DryRunSink:
    """Prints what would be sent. Never touches the network."""

    def send_reading(self, sensor_id, occupied):
        log.info("[dry-run] reading %s -> %s", sensor_id, "occupied" if occupied else "free")

    def report_health(self, sensor_id, online):
        log.info("[dry-run] health  %s -> %s", sensor_id, "online" if online else "OFFLINE")
