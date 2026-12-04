"""Offline buffer: a SQLite file holding readings not yet delivered.

Only the latest state per sensor is kept. update_bay_sensor stamps the time
with now(), so replaying an old sequence (occupied, free, occupied) would
make tickets change state at the wrong moments. The latest state is all the
database needs to catch up. The table can never grow beyond one row per sensor.
"""
import sqlite3
import time


class ReadingBuffer:
    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.execute(
            """create table if not exists pending (
                 sensor_id text primary key,
                 occupied integer not null,
                 seq integer not null,
                 queued_at real not null)"""
        )
        self.db.commit()
        self._seq = (self.db.execute("select max(seq) from pending").fetchone()[0] or 0)

    def put(self, sensor_id, occupied):
        self._seq += 1
        self.db.execute(
            "insert into pending values (?, ?, ?, ?) "
            "on conflict(sensor_id) do update set "
            "occupied=excluded.occupied, seq=excluded.seq, queued_at=excluded.queued_at",
            (sensor_id, int(occupied), self._seq, time.time()),
        )
        self.db.commit()

    def pending(self):
        """List of (sensor_id, occupied, seq), oldest first."""
        rows = self.db.execute(
            "select sensor_id, occupied, seq from pending order by seq"
        ).fetchall()
        return [(sid, bool(occ), seq) for sid, occ, seq in rows]

    def done(self, sensor_id, seq):
        """Remove an entry, unless a newer reading replaced it meanwhile."""
        self.db.execute("delete from pending where sensor_id=? and seq=?", (sensor_id, seq))
        self.db.commit()

    def __len__(self):
        return self.db.execute("select count(*) from pending").fetchone()[0]

    def close(self):
        self.db.close()
