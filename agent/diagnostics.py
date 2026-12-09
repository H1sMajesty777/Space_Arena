"""Small local spool for structured events. Transported on the next QR heartbeat."""

import json
import os
import sqlite3
import sys
import time
from contextlib import closing, contextmanager
from pathlib import Path
from threading import Lock
from uuid import uuid4

AGENT_VERSION = "1.2.4"
DIAGNOSTICS_PATH = Path(os.environ["LOCALAPPDATA"]) / "SpaceArena" / "agent-diagnostics.sqlite3"
MAX_EVENTS = 500
BATCH_SIZE = 12


@contextmanager
def event_store():
    try:
        DIAGNOSTICS_PATH.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(DIAGNOSTICS_PATH, timeout=0.25)) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, payload TEXT NOT NULL)")
            yield db
    except (OSError, sqlite3.Error) as issue:
        # Diagnostics should never block QR, the overlay, or recovery.
        raise DiagnosticsUnavailable from issue


class DiagnosticsUnavailable(Exception):
    pass


def record_event(kind, **details):
    event_id = uuid4().hex
    event = {"id": event_id, "at": int(time.time()), "kind": kind, **details}
    try:
        with event_store() as db:
            db.execute("INSERT INTO events VALUES (?, ?)", (event_id, json.dumps(event, separators=(",", ":"))))
            db.execute("DELETE FROM events WHERE rowid IN (SELECT rowid FROM events ORDER BY rowid DESC LIMIT -1 OFFSET ?)", (MAX_EVENTS,))
    except DiagnosticsUnavailable:
        pass


def reset_events():
    try:
        with event_store() as db:
            db.execute("DELETE FROM events")
    except DiagnosticsUnavailable:
        pass


class Diagnostics:
    def __init__(self, qt_version):
        self.started = time.monotonic()
        self.lock = Lock()
        self.snapshot = {
            "version": AGENT_VERSION, "qt": qt_version,
            "python": ".".join(map(str, sys.version_info[:3])), "windows_build": sys.getwindowsversion().build,
            "started_at": int(time.time()), "overlay": "starting",
        }

    def update(self, **fields):
        with self.lock:
            self.snapshot.update(fields)

    def cache_info(self, cache, version_pattern):
        try:
            builds = [p for p in cache.iterdir() if version_pattern.fullmatch(p.name) and p.is_dir()]
            size = sum(path.stat().st_size for build in builds for path in build.rglob("*") if path.is_file())
        except FileNotFoundError:
            self.update(cache_builds=0, cache_bytes=0)
            return
        except OSError:
            return
        self.update(cache_builds=len(builds), cache_bytes=size)

    def frame(self):
        with self.lock:
            snapshot = {**self.snapshot, "uptime_seconds": int(time.monotonic() - self.started)}
        events = []
        try:
            with event_store() as db:
                rows = db.execute("SELECT id, payload FROM events ORDER BY rowid LIMIT ?", (BATCH_SIZE,)).fetchall()
                for event_id, payload in rows:
                    try:
                        event = json.loads(payload)
                    except ValueError:
                        event = None
                    if isinstance(event, dict) and event.get("id") == event_id:
                        events.append(event)
                    else:
                        db.execute("DELETE FROM events WHERE id = ?", (event_id,))
        except DiagnosticsUnavailable:
            pass
        packet = {"protocol": 1, "snapshot": snapshot, "events": events}
        return json.dumps(packet, separators=(",", ":")), {event["id"] for event in events}

    def acknowledge(self, sent, received):
        if not sent or not isinstance(received, list):
            return
        ids = sent.intersection(item for item in received if isinstance(item, str))
        if not ids:
            return
        try:
            with event_store() as db:
                db.executemany("DELETE FROM events WHERE id = ?", ((event_id,) for event_id in ids))
        except DiagnosticsUnavailable:
            pass
