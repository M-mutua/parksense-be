"""Settings from environment variables, CLI flags and sensors.json."""
import json
import os
from dataclasses import dataclass, field
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent


@dataclass
class SensorMap:
    aliases: dict = field(default_factory=dict)
    expected: list = field(default_factory=list)

    @classmethod
    def load(cls, path):
        path = Path(path)
        if not path.exists():
            return cls()
        data = json.loads(path.read_text())
        return cls(
            aliases={str(k): str(v) for k, v in data.get("aliases", {}).items()},
            expected=list(data.get("expected", [])),
        )

    def canonical(self, raw_id):
        """Map an id from the Arduino to the id stored in the database."""
        return self.aliases.get(raw_id, raw_id)


@dataclass
class Settings:
    serial_port: str = "/dev/ttyACM0"
    baud_rate: int = 9600
    sensors_path: str = str(HERE / "sensors.json")
    buffer_path: str = str(HERE / "gateway_buffer.sqlite3")
    heartbeat_timeout: float = 15.0   # seconds of silence before a sensor is dead
    health_interval: float = 30.0     # how often online sensors are re-reported
    reconnect_min: float = 1.0
    reconnect_max: float = 30.0

    @classmethod
    def from_env(cls):
        s = cls()
        s.serial_port = os.environ.get("SERIAL_PORT", s.serial_port)
        s.baud_rate = int(os.environ.get("BAUD_RATE", s.baud_rate))
        s.sensors_path = os.environ.get("SENSORS_FILE", s.sensors_path)
        s.buffer_path = os.environ.get("BUFFER_FILE", s.buffer_path)
        s.heartbeat_timeout = float(os.environ.get("HEARTBEAT_TIMEOUT", s.heartbeat_timeout))
        s.health_interval = float(os.environ.get("HEALTH_INTERVAL", s.health_interval))
        return s
