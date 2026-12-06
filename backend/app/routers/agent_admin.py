"""Administrator-only fleet inventory, historical counters and device events."""

from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent_monitoring import ERROR_EVENTS, OFFLINE_SECONDS, RETENTION_DAYS
from ..banner_rollouts import BannerRollout, latest_rollout, rollout_status, start_rollout
from ..database import get_db
from ..models import AgentEvent, AgentHour, ClubPC, ClubTable
from ..security import require_admin

router = APIRouter(prefix="/api/admin/agents", dependencies=[Depends(require_admin)])
UPDATE_FAILURES = {"check_error", "download_error", "load_error"}


@router.post("/banner-rollout", response_model=BannerRollout, status_code=202)
async def deploy_banner():
    return await start_rollout()


@router.get("")
async def agents(db: AsyncSession = Depends(get_db)):
    now = datetime.now(timezone.utc)
    rollout = await latest_rollout()
    records = await db.execute(select(ClubPC, ClubTable).join(ClubTable, ClubPC.table_id == ClubTable.id)
                               .order_by(ClubTable.number, ClubPC.id))
    devices = []
    for pc, table in records:
        age_seconds = max(0, int((now - pc.last_seen).total_seconds())) if pc.last_seen else None
        connection = "never" if age_seconds is None else "online" if age_seconds < OFFLINE_SECONDS else "offline"
        if not (pc.active and table.active):
            connection = "disabled"
        devices.append({
            "id": pc.id, "name": pc.name, "table_number": table.number, "pc_active": pc.active,
            "table_active": table.active, "connection": connection, "last_seen_age_seconds": age_seconds,
            "first_seen": pc.first_seen, "last_seen": pc.last_seen, "banner": pc.banner_report,
            "runtime": pc.agent_snapshot,
        })

    online = [device for device in devices if device["connection"] == "online"]
    banners = [device["banner"] or {} for device in devices]
    active_versions = Counter((device["banner"] or {}).get("version") for device in online)
    available = [report["available"] for report in banners if report.get("available")]
    latest = max(available, key=lambda version: tuple(map(int, version.split("-"))), default=None)
    rollout_counts = Counter()
    if rollout:
        for device in devices:
            state = rollout_status(device, rollout)
            device["rollout_status"] = state
            rollout_counts[state] += 1
    return {
        "as_of": now, "retention_days": RETENTION_DAYS, "offline_after_seconds": OFFLINE_SECONDS,
        "devices": devices, "latest_reported_banner": latest,
        "banner_rollout": rollout, "rollout_counts": dict(rollout_counts),
        "counts": {
            "total": len(devices), "online": len(online),
            **{status: sum(d["connection"] == status for d in devices) for status in ("offline", "never", "disabled")},
            "without_diagnostics": sum(d["runtime"] is None for d in devices),
            "pending": sum(report.get("status") == "pending" for report in banners),
            "update_errors": sum(report.get("status") in UPDATE_FAILURES for report in banners),
            "on_latest": active_versions[latest] if latest else 0,
        },
    }


@router.get("/history")
async def agent_history(
    days: Literal["1", "7", "30"] = "7", pc_id: int | None = Query(None, ge=1), db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    since = (now - timedelta(days=int(days))).replace(minute=0, second=0, microsecond=0)
    interval = "hour" if days == "1" else "day"
    bucket = func.date_trunc(interval, func.timezone("UTC", AgentHour.bucket))
    counters = select(bucket.label("bucket"), func.sum(AgentHour.polls), func.sum(AgentHour.qr_issued)).where(
        AgentHour.bucket >= since,
    ).group_by(bucket).order_by(bucket)
    events = select(AgentEvent.kind, func.count()).where(AgentEvent.received_at >= since).group_by(AgentEvent.kind)
    if pc_id is not None:
        counters = counters.where(AgentHour.pc_id == pc_id)
        events = events.where(AgentEvent.pc_id == pc_id)
    timeline = [{"at": at.replace(tzinfo=timezone.utc), "polls": polls, "qr_issued": qr}
                for at, polls, qr in await db.execute(counters)]
    event_counts = dict((await db.execute(events)).all())
    return {
        "from": since, "to": now, "interval": interval, "timeline": timeline,
        "polls": sum(point["polls"] for point in timeline), "qr_issued": sum(point["qr_issued"] for point in timeline),
        "error_events": sum(event_counts.get(kind, 0) for kind in ERROR_EVENTS), "event_counts": event_counts,
    }


@router.get("/events")
async def agent_events(
    days: Literal["1", "7", "30"] = "7", pc_id: int | None = Query(None, ge=1),
    severity: Literal["all", "error"] = "all", before: int | None = Query(None, ge=1, le=2**63 - 1),
    limit: int = Query(50, ge=1, le=100), db: AsyncSession = Depends(get_db),
):
    since = datetime.now(timezone.utc) - timedelta(days=int(days))
    query = (select(AgentEvent, ClubPC.name, ClubTable.number).select_from(AgentEvent)
             .join(ClubPC, ClubPC.id == AgentEvent.pc_id).join(ClubTable, ClubTable.id == ClubPC.table_id)
             .where(AgentEvent.received_at >= since))
    if pc_id is not None:
        query = query.where(AgentEvent.pc_id == pc_id)
    if severity == "error":
        query = query.where(AgentEvent.kind.in_(ERROR_EVENTS))
    if before is not None:
        query = query.where(AgentEvent.id < before)
    rows = (await db.execute(query.order_by(AgentEvent.id.desc()).limit(limit + 1))).all()
    return {"events": [
        {"id": str(event.id), "pc_id": event.pc_id, "pc_name": name, "table_number": number, "kind": event.kind,
         "severity": "error" if event.kind in ERROR_EVENTS else "info", "occurred_at": event.occurred_at,
         "received_at": event.received_at, "details": event.details}
        for event, name, number in rows[:limit]
    ], "next_before": str(rows[limit - 1][0].id) if len(rows) > limit else None}
