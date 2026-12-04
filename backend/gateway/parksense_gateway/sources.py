"""Where lines come from: a real serial port. The simulator is in simulator.py.

A source has open(), close() and readline(). readline() returns a text line,
or None when nothing arrived within the timeout. It raises SourceError when
the device disappears, and the app reconnects.
"""
import glob
import logging
import os

import serial

log = logging.getLogger("gateway.serial")


class SourceError(Exception):
    pass


class SerialSource:
    def __init__(self, port, baud, timeout=1.0):
        self.port = port
        self.baud = baud
        self.timeout = timeout
        self._ser = None

    def _candidates(self):
        """The configured port first, then any USB serial port that exists.

        After a replug Linux often gives a new name (ttyACM0 -> ttyACM1).
        """
        found = sorted(glob.glob("/dev/ttyACM*") + glob.glob("/dev/ttyUSB*"))
        if os.path.exists(self.port) or not found:
            return [self.port]
        return found

    def open(self):
        last_err = None
        for port in self._candidates():
            try:
                self._ser = serial.Serial(port, self.baud, timeout=self.timeout)
                log.info("Listening on %s at %d baud", port, self.baud)
                return
            except (serial.SerialException, OSError) as err:
                last_err = err
        raise SourceError(str(last_err))

    def close(self):
        if self._ser is not None:
            try:
                self._ser.close()
            except Exception:
                pass
            self._ser = None

    def readline(self):
        try:
            raw = self._ser.readline()
        except (serial.SerialException, OSError) as err:
            raise SourceError(str(err)) from err
        text = raw.decode("utf-8", errors="ignore").strip()
        return text or None
