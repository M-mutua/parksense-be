import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

from parksense_gateway.app import Gateway
from parksense_gateway.buffer import ReadingBuffer
from parksense_gateway.config import SensorMap, Settings
from parksense_gateway.heartbeat import HeartbeatMonitor
from parksense_gateway.protocol import parse_reading
from parksense_gateway.simulator import SimulatorSource
from parksense_gateway.sink import PermanentError, TransientError
from parksense_gateway.sources import SourceError


class Clock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


class FakeSink:
    def __init__(self):
        self.readings, self.health = [], []
        self.fail = None  # exception class to raise

    def send_reading(self, sid, occ):
        if self.fail:
            raise self.fail("boom")
        self.readings.append((sid, occ))

    def report_health(self, sid, online):
        if self.fail is TransientError:
            raise TransientError("down")
        self.health.append((sid, online))


def make_gateway(sink=None, clock=None, expected=("wsm-a1",)):
    clock = clock or Clock()
    sink = sink or FakeSink()
    sensors = SensorMap(aliases={"1": "wsm-a1"}, expected=list(expected))
    gw = Gateway(None, sink, ReadingBuffer(":memory:"), sensors, Settings(), clock)
    return gw, sink, clock


def line(sid, occ):
    return json.dumps({"sensor_id": sid, "occupied": occ})


# --- protocol / mapping --------------------------------------------------
def test_parse_valid_and_invalid():
    assert parse_reading(line("wsm-a1", True)) == ("wsm-a1", True)
    assert parse_reading('{"sensor_id": 1, "occupied": false}') == ("1", False)
    assert parse_reading("garbage") is None
    assert parse_reading('{"sensor_id": "A!", "occupied": true}') is None
    assert parse_reading('{"sensor_id": "x", "occupied": 1}') is None
    assert parse_reading("[1]") is None


def test_alias_is_mapped_to_canonical_id():
    gw, sink, _ = make_gateway()
    gw.handle_line(line("1", True))
    assert sink.readings == [("wsm-a1", True)]


def test_unchanged_reading_is_not_resent():
    gw, sink, _ = make_gateway()
    gw.handle_line(line("wsm-a1", True))
    gw.handle_line(line("wsm-a1", True))
    assert sink.readings == [("wsm-a1", True)]


# --- offline buffering ---------------------------------------------------
def test_offline_readings_are_buffered_and_only_latest_replayed():
    gw, sink, clock = make_gateway()
    sink.fail = TransientError
    gw.handle_line(line("wsm-a1", True))
    clock.t += 5
    gw.handle_line(line("wsm-a1", False))
    assert sink.readings == [] and len(gw.buffer) == 1
    sink.fail = None
    clock.t += 60
    gw.flush()
    assert sink.readings == [("wsm-a1", False)]
    assert len(gw.buffer) == 0


def test_permanent_error_drops_reading():
    gw, sink, _ = make_gateway()
    sink.fail = PermanentError
    gw.handle_line(line("zzz", True))
    assert len(gw.buffer) == 0


def test_buffer_survives_restart(tmp_path):
    path = str(tmp_path / "b.sqlite3")
    b = ReadingBuffer(path)
    b.put("wsm-a1", True)
    b.close()
    assert ReadingBuffer(path).pending()[0][:2] == ("wsm-a1", True)


def test_done_keeps_newer_reading():
    b = ReadingBuffer(":memory:")
    b.put("s", True)
    _, _, old_seq = b.pending()[0]
    b.put("s", False)
    b.done("s", old_seq)
    assert [(s, o) for s, o, _ in b.pending()] == [("s", False)]


# --- heartbeat -----------------------------------------------------------
def test_heartbeat_flags_dead_and_recovered_sensor():
    clock = Clock()
    hb = HeartbeatMonitor(["a", "b"], timeout=15, clock=clock)
    clock.t = 10
    hb.seen("a")
    hb.seen("b")
    assert hb.check() == []
    clock.t = 30
    hb.seen("a")
    assert hb.check() == [("b", False)]
    assert hb.check() == []          # reported once
    hb.seen("b")
    assert hb.check() == [("b", True)]


def test_gateway_reports_dead_sensor_health():
    gw, sink, clock = make_gateway(expected=("wsm-a1", "wsm-a2"))
    clock.t = 20
    gw.handle_line(line("wsm-a1", False))
    gw.check_health()
    assert ("wsm-a2", False) in sink.health
    assert ("wsm-a1", False) not in sink.health


# --- reconnects ----------------------------------------------------------
class FlakySource:
    def __init__(self):
        self.opens = 0
        self.script = [line("wsm-a1", True), SourceError("unplugged")]

    def open(self):
        self.opens += 1

    def close(self):
        pass

    def readline(self):
        if not self.script:
            raise KeyboardInterrupt
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def test_run_reconnects_after_source_error():
    gw, sink, _ = make_gateway()
    gw.source = FlakySource()
    with pytest.raises(KeyboardInterrupt):
        gw.run()
    assert gw.source.opens == 2
    assert sink.readings == [("wsm-a1", True)]


# --- simulator -----------------------------------------------------------
def test_simulator_emits_valid_lines_and_kill_goes_silent():
    clock = Clock()
    sim = SimulatorSource(["a", "b"], resend=1, kill="b", kill_after=5,
                          clock=clock, sleep=lambda s: setattr(clock, "t", clock.t + s))
    sim.open()
    seen = {"early": set(), "late": set()}
    for _ in range(400):
        out = sim.readline()
        if out:
            sid = parse_reading(out)[0]
            seen["early" if clock.t < 5 else "late"].add(sid)
    assert seen["early"] == {"a", "b"}
    assert seen["late"] == {"a"}
