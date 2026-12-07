"""Bounded device diagnostics carried by the existing authenticated heartbeat."""

import asyncio
import hashlib
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import delete
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError

from .database import SessionLocal
from .models import AgentEvent, AgentHour
from .banner_rollouts import ROLLOUT_ID

RETENTION_DAYS = 30
OFFLINE_SECONDS = 120
AGENT_HEADER = "x-space-arena-agent"
RESTART_LOG_WINDOW_SECONDS = 30
REPEATED_STARTUP_EVENTS = {"agent_started", "update_check", "update_current", "banner_loaded"}
ERROR_EVENTS = frozenset({"api_error", "update_error", "banner_load_error", "browser_error", "renderer_terminated", "watchdog_restart"})
DeviceEventKind = Literal[
    "agent_started", "watchdog_restart", "api_error", "api_restored", "update_check",
    "update_none", "update_current", "update_staged", "update_error", "banner_loaded",
    "banner_load_error", "browser_error", "renderer_terminated", "overlay_hidden", "overlay_restored",
]
EventReason = Literal[
    "http", "network", "response", "poll_state", "check_error", "download_error",
    "page_load", "browser", "cache_write",
]


class AgentSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(pattern=r"^[0-9]{1,6}(\.[0-9]{1,6}){1,3}$")
    python: str = Field(pattern=r"^[0-9]{1,6}(\.[0-9]{1,6}){1,3}$")
    qt: str = Field(pattern=r"^[0-9]{1,6}(\.[0-9]{1,6}){1,3}$")
    windows_build: int = Field(ge=0, le=999999)
    started_at: int = Field(ge=0, le=4102444800)
    uptime_seconds: int = Field(ge=0, le=315576000)
    api_rtt_ms: int | None = Field(default=None, ge=0, le=120000)
    qr_expires_at: int | None = Field(default=None, ge=0, le=4102444800)
    overlay: Literal["starting", "visible", "paused", "hidden", "locked"] = "starting"
    screen_width: int | None = Field(default=None, ge=1, le=32000)
    screen_height: int | None = Field(default=None, ge=1, le=32000)
    cache_builds: int | None = Field(default=None, ge=0, le=10000)
    cache_bytes: int | None = Field(default=None, ge=0, le=10**12)
    banner_rollout_supported: bool = False
    banner_rollout_id: str | None = Field(default=None, pattern=ROLLOUT_ID)


class DeviceEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-f0-9]{32}$")
    at: int = Field(ge=0, le=4102444800)
    kind: DeviceEventKind
    reason: EventReason | None = None
    version: str | None = Field(default=None, pattern=r"^(bundled|[0-9]{1,20}-[0-9]{1,6})$")
    code: int | None = Field(default=None, ge=0, le=2**32 - 1)


class DiagnosticsFrame(BaseModel):
    model_config = ConfigDict(extra="forbid")
    protocol: Literal[1]
    snapshot: AgentSnapshot
    events: list[DeviceEvent] = Field(default_factory=list, max_length=12)


def diagnostics_frame(raw: str) -> DiagnosticsFrame | None:
    if not raw or len(raw) > 4096:
        return None
    try:
        return DiagnosticsFrame.model_validate_json(raw)
    except ValidationError:
        return None


def journal_key(event: DeviceEvent, details: dict) -> str:
    if event.kind not in REPEATED_STARTUP_EVENTS and not (event.kind == "watchdog_restart" and event.code == 0):
        return event.id
    # Keep one representative entry per PC, event type, details and 30-second window.
    signature = json.dumps([event.at // RESTART_LOG_WINDOW_SECONDS, event.kind, details], sort_keys=True)
    return hashlib.blake2b(signature.encode(), digest_size=16).hexdigest()


async def store_poll(db, pc_id, now, qr_issued, frame):
    bucket = now.replace(minute=0, second=0, microsecond=0)
    await db.execute(insert(AgentHour).values(pc_id=pc_id, bucket=bucket, polls=1, qr_issued=int(qr_issued))
                     .on_conflict_do_update(index_elements=[AgentHour.pc_id, AgentHour.bucket], set_={
                         "polls": AgentHour.polls + 1,
                         "qr_issued": AgentHour.qr_issued + int(qr_issued),
                     }))
    if not frame or not frame.events:
        return []

    rows = []
    for event in frame.events:
        details = event.model_dump(include={"reason", "version", "code"}, exclude_none=True)
        rows.append({
            "pc_id": pc_id, "event_key": journal_key(event, details), "kind": event.kind,
            "occurred_at": datetime.fromtimestamp(event.at, timezone.utc), "received_at": now,
            "details": details,
        })
    await db.execute(insert(AgentEvent).values(rows).on_conflict_do_nothing(
        index_elements=[AgentEvent.pc_id, AgentEvent.event_key],
    ))
    return [event.id for event in frame.events]


def server_event(db, pc_id, kind):
    now = datetime.now(timezone.utc)
    db.add(AgentEvent(pc_id=pc_id, event_key=uuid4().hex, kind=kind, occurred_at=now,
                      received_at=now, details={}))


async def prune_diagnostics():
    while True:
        try:
            cutoff = datetime.now(timezone.utc) - timedelta(days=RETENTION_DAYS)
            async with SessionLocal.begin() as db:
                await db.execute(delete(AgentEvent).where(AgentEvent.received_at < cutoff))
                await db.execute(delete(AgentHour).where(AgentHour.bucket < cutoff.replace(minute=0, second=0, microsecond=0)))
        except SQLAlchemyError:
            logging.exception("Could not prune agent diagnostics")
        await asyncio.sleep(24 * 60 * 60)
