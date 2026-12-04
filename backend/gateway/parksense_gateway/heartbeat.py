"""Dead sensor detection.

A sensor is alive while we keep receiving lines from it. Readings that did
not change are still counted, so the Arduino should resend every few seconds.
"""
import time


class HeartbeatMonitor:
    def __init__(self, expected, timeout, clock=time.monotonic):
        self.timeout = timeout
        self.clock = clock
        start = clock()
        # Expected sensors start "never seen"; they count as alive until the
        # timeout runs out, so a slow boot is not reported as a failure.
        self.last_seen = {sid: start for sid in expected}
        self.online = {sid: True for sid in expected}

    def seen(self, sensor_id):
        """Record a line from a sensor. check() reports any state change."""
        self.last_seen[sensor_id] = self.clock()
        self.online.setdefault(sensor_id, True)

    def check(self):
        """Return [(sensor_id, online)] for sensors whose state changed."""
        now = self.clock()
        changes = []
        for sid, last in self.last_seen.items():
            alive = (now - last) <= self.timeout
            if alive != self.online.get(sid, True):
                self.online[sid] = alive
                changes.append((sid, alive))
        return changes

    def online_sensors(self):
        return [sid for sid, ok in self.online.items() if ok]
