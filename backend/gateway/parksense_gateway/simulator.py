"""Fake sensors for development without hardware.

Behaves like the Arduino: each sensor resends its state every `resend`
seconds, and now and then a car arrives or leaves. A killed sensor goes
silent, which lets you watch the heartbeat flag it.
"""
import json
import random
import time


class SimulatorSource:
    def __init__(self, sensor_ids, resend=3.0, change_chance=0.15,
                 kill=None, kill_after=20.0, rng=None, clock=time.monotonic,
                 sleep=time.sleep):
        self.sensor_ids = list(sensor_ids)
        self.resend = resend
        self.change_chance = change_chance
        self.kill = kill
        self.kill_after = kill_after
        self.rng = rng or random.Random()
        self.clock = clock
        self.sleep = sleep
        self.state = {sid: False for sid in self.sensor_ids}
        self._queue = []
        self._next_round = None
        self._started = None

    def open(self):
        self._started = self.clock()
        self._next_round = self._started

    def close(self):
        pass

    def _round(self, now):
        dead = self.kill and (now - self._started) >= self.kill_after
        for sid in self.sensor_ids:
            if dead and sid == self.kill:
                continue
            if self.rng.random() < self.change_chance:
                self.state[sid] = not self.state[sid]
            self._queue.append(json.dumps({"sensor_id": sid, "occupied": self.state[sid]}))

    def readline(self):
        if not self._queue:
            now = self.clock()
            if now < self._next_round:
                self.sleep(min(0.2, self._next_round - now))
                return None
            self._round(now)
            self._next_round = now + self.resend
        return self._queue.pop(0) if self._queue else None
