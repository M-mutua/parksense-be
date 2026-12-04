"""The gateway main loop."""
import argparse
import logging
import os
import sys
import time

from .buffer import ReadingBuffer
from .config import SensorMap, Settings
from .heartbeat import HeartbeatMonitor
from .protocol import parse_reading
from .simulator import SimulatorSource
from .sink import DryRunSink, PermanentError, SupabaseSink, TransientError
from .sources import SerialSource, SourceError

log = logging.getLogger("gateway")


class Gateway:
    def __init__(self, source, sink, buffer, sensors, settings, clock=time.monotonic):
        self.source = source
        self.sink = sink
        self.buffer = buffer
        self.sensors = sensors
        self.settings = settings
        self.clock = clock
        self.heartbeat = HeartbeatMonitor(sensors.expected, settings.heartbeat_timeout, clock)
        self.last_state = {}       # latest state accepted per sensor
        self.unknown_logged = set()
        self.health_unreported = {}  # sensor_id -> online, waiting to be sent
        self._flush_delay = 0.0
        self._flush_at = 0.0
        self._health_at = 0.0

    # --- readings -------------------------------------------------------
    def handle_line(self, raw):
        reading = parse_reading(raw)
        if reading is None:
            log.warning("Ignored invalid line: %r", raw[:80])
            return
        sensor_id = self.sensors.canonical(reading[0])
        occupied = reading[1]
        self.heartbeat.seen(sensor_id)
        if self.last_state.get(sensor_id) == occupied:
            return  # nothing changed, do not call the database
        self.last_state[sensor_id] = occupied
        self.buffer.put(sensor_id, occupied)   # written first, so a crash loses nothing
        self._flush_at = 0.0
        self.flush()

    def flush(self):
        """Deliver buffered readings. Stops at the first network failure."""
        if self.clock() < self._flush_at:
            return
        for sensor_id, occupied, seq in self.buffer.pending():
            try:
                self.sink.send_reading(sensor_id, occupied)
            except PermanentError as err:
                if sensor_id not in self.unknown_logged:
                    log.error("Rejected %s: %s (dropping)", sensor_id, err)
                    self.unknown_logged.add(sensor_id)
                self.buffer.done(sensor_id, seq)
                continue
            except TransientError as err:
                self._flush_delay = min(max(self._flush_delay * 2, 1.0), 30.0)
                self._flush_at = self.clock() + self._flush_delay
                log.warning("Offline, %d reading(s) buffered, retry in %.0fs: %s",
                            len(self.buffer), self._flush_delay, err)
                return
            self.buffer.done(sensor_id, seq)
            log.info("%s is now %s", sensor_id, "occupied" if occupied else "free")
        self._flush_delay = 0.0

    # --- heartbeat ------------------------------------------------------
    def check_health(self):
        for sensor_id, online in self.heartbeat.check():
            if online:
                log.info("Sensor %s is back online", sensor_id)
            else:
                log.error("Sensor %s is DEAD (silent for %.0fs)",
                          sensor_id, self.settings.heartbeat_timeout)
            self.health_unreported[sensor_id] = online
        now = self.clock()
        if now >= self._health_at:
            # Refresh online sensors too, so the database can tell a quiet
            # gateway from a quiet sensor.
            for sensor_id in self.heartbeat.online_sensors():
                self.health_unreported.setdefault(sensor_id, True)
            self._health_at = now + self.settings.health_interval
        for sensor_id, online in list(self.health_unreported.items()):
            try:
                self.sink.report_health(sensor_id, online)
            except PermanentError as err:
                log.warning("Health report for %s rejected: %s", sensor_id, err)
            except TransientError:
                break
            del self.health_unreported[sensor_id]

    # --- loop -----------------------------------------------------------
    def run(self, stop=lambda: False):
        backoff = self.settings.reconnect_min
        while not stop():
            try:
                self.source.open()
            except SourceError as err:
                log.warning("Cannot open source (%s), retrying in %.0fs", err, backoff)
                self._idle(backoff, stop)
                backoff = min(backoff * 2, self.settings.reconnect_max)
                continue
            backoff = self.settings.reconnect_min
            try:
                while not stop():
                    line = self.source.readline()
                    if line:
                        self.handle_line(line)
                    self.flush()
                    self.check_health()
            except SourceError as err:
                log.warning("Source lost (%s), reconnecting", err)
            finally:
                self.source.close()

    def _idle(self, seconds, stop):
        end = self.clock() + seconds
        while self.clock() < end and not stop():
            time.sleep(0.1)
            self.flush()
            self.check_health()


def require_env(name):
    value = os.environ.get(name)
    if not value:
        sys.exit(f"Missing environment variable: {name}")
    return value


def build_parser():
    p = argparse.ArgumentParser(description="ParkSense sensor gateway")
    p.add_argument("--simulate", nargs=2, metavar=("SENSOR_ID", "STATE"),
                   help="send one fake reading (occupied or free) and exit")
    p.add_argument("--sim", action="store_true",
                   help="run fake sensors instead of reading the serial port")
    p.add_argument("--live", action="store_true",
                   help="with --sim: really send to Supabase (default is dry-run)")
    p.add_argument("--sim-kill", metavar="SENSOR_ID",
                   help="with --sim: make this sensor go silent after 20s")
    p.add_argument("--dry-run", action="store_true", help="print instead of sending")
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    settings = Settings.from_env()
    sensors = SensorMap.load(settings.sensors_path)

    dry = args.dry_run or (args.sim and not args.live)
    if dry:
        sink = DryRunSink()
    else:
        sink = SupabaseSink(require_env("SUPABASE_URL"), require_env("SUPABASE_SECRET_KEY"))

    if args.simulate:
        sensor_id, state = args.simulate
        if state not in ("occupied", "free"):
            sys.exit("STATE must be 'occupied' or 'free'")
        sink.send_reading(sensors.canonical(sensor_id), state == "occupied")
        log.info("Sent %s as %s", sensor_id, state)
        return

    if args.sim:
        ids = sensors.expected or ["wsm-a1", "wsm-a2", "wsm-a3"]
        source = SimulatorSource(ids, kill=args.sim_kill)
        log.info("Simulator on %s (%s)", ids, "dry-run" if dry else "LIVE to Supabase")
        # a throwaway buffer, so fake data never lingers on disk
        buffer = ReadingBuffer(":memory:")
    else:
        source = SerialSource(settings.serial_port, settings.baud_rate)
        buffer = ReadingBuffer(settings.buffer_path)

    gateway = Gateway(source, sink, buffer, sensors, settings)
    try:
        gateway.run()
    except KeyboardInterrupt:
        log.info("Stopped")
