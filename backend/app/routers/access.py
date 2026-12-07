"""Устройства, временные QR и гостевые cookie. Redis хранит только хэши ключей."""
import base64
import ipaddress
import hashlib
import hmac
import json
import math
import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlencode, urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response, RedirectResponse, HTMLResponse
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from ..cache import redis
from ..agent_monitoring import AGENT_HEADER, diagnostics_frame, store_poll, server_event
from ..banner_rollouts import latest_rollout
from ..config import settings
from ..database import get_db
from ..models import ClubTable, ClubPC, Order
from ..security import require_staff
from ..visits import get_visit, join_visit

router = APIRouter()
COOKIE = "space_guest"
ENROLLMENT_SECONDS = 600
STARTUP_QR_REUSE_SECONDS = 30

GET_OR_CREATE_STARTUP_QR = """
local cached = redis.call('GET', KEYS[1])
if cached then
    local entry = cjson.decode(cached)
    if redis.call('EXISTS', 'qr:' .. entry.hash) == 1 then
        return {entry.nonce, entry.expires_at_ms, 0}
    end
end
local now = redis.call('TIME')
local now_ms = tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)
local expires_at_ms = now_ms + tonumber(ARGV[4]) * 1000
local data = cjson.decode(ARGV[3])
data.created_at = now_ms / 1000
redis.call('SET', KEYS[2], cjson.encode(data), 'PXAT', expires_at_ms)
redis.call('SET', KEYS[1], cjson.encode({
    nonce = ARGV[1], hash = ARGV[2], expires_at_ms = expires_at_ms
}), 'PXAT', math.min(expires_at_ms, now_ms + tonumber(ARGV[5]) * 1000))
return {ARGV[1], expires_at_ms, 1}
"""


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


async def rate_limit(key, limit, seconds):
    count = await redis.eval("local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n", 1, "limit:" + key, seconds)
    if count > limit:
        raise HTTPException(429, "Слишком много запросов. Попробуйте позже.")


def check_origin(request):
    if request.headers.get("origin", "") != settings.public_origin.rstrip("/"):
        raise HTTPException(403, "Откройте заказ на сайте клуба")


def require_transport():
    origin = urlsplit(settings.public_origin)
    try:
        address = ipaddress.ip_address(origin.hostname)
        local = address.is_private or address.is_loopback
    except ValueError:
        local = origin.hostname == "localhost"
    if origin.scheme != "https" and not (settings.allow_insecure_local and local):
        raise HTTPException(503, "Для доступа требуется HTTPS")


async def validate_place(data, db, *, lock_table=False):
    table = await db.get(
        ClubTable, data["table_id"], with_for_update=lock_table, populate_existing=lock_table
    )
    pc = await db.get(ClubPC, data["pc_id"])
    if not table or not pc or not table.active or not pc.active:
        raise HTTPException(403, "Стол или компьютер отключён")
    if table.version != data["table_version"] or pc.version != data["pc_version"] or pc.table_id != table.id:
        raise HTTPException(403, "Доступ отозван. Обновите QR")
    return table


async def require_guest(request: Request, db: AsyncSession = Depends(get_db)):
    raw = request.cookies.get(COOKIE, "")
    value = await redis.get("session:" + digest(raw)) if raw else None
    if not value:
        raise HTTPException(401, "Сессия завершена. Откройте свежий QR на компьютере клуба")
    data = json.loads(value)
    await validate_place(data, db)
    if data.get("visit_id"):
        await get_visit(data, db)
    data["id"] = digest(raw)
    return data


@router.get("/api/session")
async def session_info(session: dict = Depends(require_guest)):
    return {
        "table_id": session["table_id"],
        "table_number": session["table_number"],
        "visit_id": session.get("visit_id"),
        "expires_at": session["expires_at"],
    }


async def require_device_access(request, db, *, missing_secret_status=403):
    require_transport()
    auth = request.headers.get("authorization", "")
    if not auth.startswith("Device ") or len(auth) > 256:
        raise HTTPException(missing_secret_status, "Нужен секрет устройства")

    secret_hash = digest(auth[7:])
    result = await db.execute(select(ClubPC, ClubTable).outerjoin(ClubTable, ClubTable.id == ClubPC.table_id)
                              .where(ClubPC.secret_hash == secret_hash))
    row = result.one_or_none()
    if row is None or not row[0].active:
        raise HTTPException(403, "Компьютер отключён или секрет заменён")
    pc, table = row
    if not table or not table.active:
        raise HTTPException(403, "Стол отключён")
    return pc, table


def sign_startup_qr(cache_key, nonce):
    signature = hmac.new(settings.secret_key.encode(), f"{cache_key}:{nonce}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(signature).rstrip(b"=").decode("ascii")


async def issue_device_qr(pc, table, now, *, startup_reuse=False):
    access_version = f"{pc.version}:{table.version}"
    data = {"table_id": table.id, "table_number": table.number, "pc_id": pc.id,
            "pc_version": pc.version, "table_version": table.version, "created_at": now.timestamp(), "scan_count": 0}
    if startup_reuse:
        # A change of device secret or access version starts a fresh cache window.
        identity = sign_startup_qr("startup-qr-index", f"{pc.id}:{table.id}:{access_version}:{pc.secret_hash}")
        cache_key = f"startup-qr:{identity}"
        nonce = secrets.token_urlsafe(32)
        token_hash = digest(sign_startup_qr(cache_key, nonce))
        active_nonce, expires_ms, issued = await redis.eval(
            GET_OR_CREATE_STARTUP_QR, 2, cache_key, "qr:" + token_hash,
            nonce, token_hash, json.dumps(data), settings.qr_token_seconds, STARTUP_QR_REUSE_SECONDS,
        )
        token = sign_startup_qr(cache_key, active_nonce)
        expires_at = datetime.fromtimestamp(expires_ms / 1000, timezone.utc)
    else:
        token = secrets.token_urlsafe(32)
        await redis.set("qr:" + digest(token), json.dumps(data), ex=settings.qr_token_seconds)
        expires_at = now + timedelta(seconds=settings.qr_token_seconds)
        issued = True
    result = {
        "temp_token": token, "table_id": table.id, "access_version": access_version,
        "expires_at": expires_at.isoformat(),
        "order_url": settings.public_origin.rstrip("/") + "/order?" + urlencode({"table": table.id, "t": token}),
    }
    return result, bool(issued)


class BannerReportInput(BaseModel):
    version: str | None = Field(default=None, pattern=r"^(bundled|[0-9]{1,20}-[0-9]{1,6})$")
    available: str | None = Field(default=None, pattern=r"^[0-9]{1,20}-[0-9]{1,6}$")
    checked_at: int | None = Field(default=None, ge=0, le=253402300799, strict=True)
    status: Literal[
        "waiting", "checking", "current", "pending", "no_release", "check_error", "download_error", "load_error"
    ]


async def record_device_poll(pc, request, db, now, frame, *, qr_issued=False):
    values = {
        "last_seen": func.greatest(ClubPC.last_seen, now),
        "first_seen": func.coalesce(ClubPC.first_seen, ClubPC.last_seen, now),
    }
    if frame:
        values["agent_snapshot"] = {**frame.snapshot.model_dump(), "reported_at": now.isoformat()}
    raw = request.headers.get("x-space-arena-banner-report", "")
    if 0 < len(raw) <= 512:
        try:
            report = BannerReportInput.model_validate_json(raw).model_dump()
        except ValidationError:
            pass
        else:
            previous = pc.banner_report or {}
            if report["checked_at"] is None and previous:
                report["checked_at"] = previous.get("checked_at")
                report["available"] = previous.get("available")
                if report["status"] == "waiting" and report["version"] in (None, previous.get("version")):
                    report["version"] = previous.get("version")
                    if previous["status"] != "checking":
                        report["status"] = previous["status"]
            reported_at = now.isoformat()
            report["reported_at"] = reported_at
            report["version_seen_at"] = None
            if report["version"]:
                report["version_seen_at"] = (
                    previous.get("version_seen_at") if previous.get("version") == report["version"] else reported_at
                )
            values["banner_report"] = report
    matched = await db.scalar(
        update(ClubPC).where(ClubPC.id == pc.id, ClubPC.secret_hash == pc.secret_hash,
                            ClubPC.version == pc.version).values(**values).returning(ClubPC.id)
    )
    ack = await store_poll(db, pc.id, now, qr_issued, frame) if matched else []
    await db.commit()
    if not frame:
        return {}
    result = {"diagnostics_ack": ack}
    if matched and frame.snapshot.banner_rollout_supported:
        rollout = await latest_rollout()
        if rollout:
            result["banner_rollout"] = rollout.model_dump(mode="json")
    return result


@router.get("/api/pc/qr-token")
async def pc_token(request: Request, db: AsyncSession = Depends(get_db)):
    pc, table = await require_device_access(request, db, missing_secret_status=401)
    now = datetime.now(timezone.utc)
    frame = diagnostics_frame(request.headers.get(AGENT_HEADER, ""))
    startup = frame is not None and frame.snapshot.uptime_seconds < STARTUP_QR_REUSE_SECONDS
    result, issued = await issue_device_qr(pc, table, now, startup_reuse=startup)
    result.update(await record_device_poll(pc, request, db, now, frame, qr_issued=issued))
    return result


@router.get("/api/pc/status")
async def device_status(request: Request, qr_version: str | None = None, db: AsyncSession = Depends(get_db)):
    pc, table = await require_device_access(request, db)
    now = datetime.now(timezone.utc)
    frame = diagnostics_frame(request.headers.get(AGENT_HEADER, ""))
    access_version = f"{pc.version}:{table.version}"
    result = {"active": True, "access_version": access_version}
    issued = False
    if qr_version is not None and qr_version != access_version:
        qr, issued = await issue_device_qr(pc, table, now)
        result.update(qr)
    result.update(await record_device_poll(pc, request, db, now, frame, qr_issued=issued))
    return result


@router.get("/order")
async def enter(request: Request, db: AsyncSession = Depends(get_db)):
    require_transport()
    token = request.query_params.get("t")
    try:
        if token is None:
            await require_guest(request, db)
            return Response(headers={"X-Accel-Redirect": "/_guest_page", "Cache-Control": "no-store"})
        value = await redis.get("qr:" + digest(token))
        if not value:
            raise HTTPException(403, "QR истёк. Отсканируйте новый код на компьютере клуба")
        data = json.loads(value)
        if str(data["table_id"]) != request.query_params.get("table"):
            raise HTTPException(403, "QR принадлежит другому столу")
        await validate_place(data, db)
        # Многоразовый QR. Счётчик не продлевает срок его действия.
        scanned = await redis.eval("local v=redis.call('GET',KEYS[1]); if not v then return 0 end; local d=cjson.decode(v); d.scan_count=d.scan_count+1; redis.call('SET',KEYS[1],cjson.encode(d),'KEEPTTL'); return 1", 1, "qr:" + digest(token))
        if not scanned:
            raise HTTPException(403, "QR истёк")
        try:
            existing = await require_guest(request, db)
        except HTTPException:
            existing = None
        await validate_place(data, db, lock_table=True)
        visit = await join_visit(data, db)
        if existing and existing.get("visit_id") == visit.id:
            return RedirectResponse("/order", status_code=303)

        # Переносим старые заказы только из подтверждённой cookie этого же ПК.
        if existing and not existing.get("visit_id") and existing["pc_id"] == data["pc_id"]:
            await db.execute(
                update(Order)
                .where(
                    Order.session_id == existing["id"],
                    Order.table_id == visit.table_id,
                    Order.visit_id.is_(None),
                    Order.paid_at.is_(None),
                    Order.billing_archived.is_(False),
                )
                .values(visit_id=visit.id)
            )
        await db.commit()

        session_token = secrets.token_urlsafe(32)
        data["visit_id"] = visit.id
        data["expires_at"] = visit.expires_at.isoformat()
        data["ip"] = request.client.host
        data["user_agent"] = request.headers.get("user-agent", "")[:500]
        remaining = max(1, math.ceil((visit.expires_at - datetime.now(timezone.utc)).total_seconds()))
        await redis.set("session:" + digest(session_token), json.dumps(data), ex=remaining)
        response = RedirectResponse("/order", status_code=303)
        response.set_cookie(COOKIE, session_token, max_age=remaining,
                            httponly=True, secure=settings.public_origin.startswith("https://"), samesite="lax", path="/")
        return response
    except HTTPException as issue:
        return HTMLResponse('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="background:#10091c;color:#eee;font:20px system-ui;padding:8vw"><h1>Откройте свежий QR</h1><p>Доступ к заказу завершён или код недействителен. Отсканируйте QR на компьютере клуба.</p></body>', status_code=403)


class TableInput(BaseModel):
    number: int = Field(ge=1, le=500)


class SetupPlace(TableInput):
    pc_name: str = Field(min_length=1, max_length=100)


class TableSetupInput(BaseModel):
    places: list[SetupPlace] = Field(min_length=1, max_length=500)
    enroll_pcs: bool = True


class PCInput(BaseModel):
    table_id: int
    name: str = Field(min_length=1, max_length=100)


class ActiveInput(BaseModel):
    active: bool


@router.get("/api/admin/access")
async def list_access(db: AsyncSession = Depends(get_db), user=Depends(require_staff)):
    tables = (await db.scalars(select(ClubTable).order_by(ClubTable.number))).all()
    pcs = (await db.scalars(select(ClubPC).order_by(ClubPC.id))).all()
    return {"tables": [{"id": t.id, "number": t.number, "active": t.active} for t in tables],
            "pcs": [{"id": p.id, "name": p.name, "table_id": p.table_id, "active": p.active,
                     "last_seen": p.last_seen, "banner_report": p.banner_report if user.role == "admin" else None}
                    for p in pcs]}


@router.post("/api/admin/tables", dependencies=[Depends(require_staff)])
async def create_table(payload: TableInput, db: AsyncSession = Depends(get_db)):
    table = ClubTable(number=payload.number)
    db.add(table)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Такой стол уже существует")
    return {"id": table.id, "number": table.number}


@router.post("/api/admin/tables/setup", dependencies=[Depends(require_staff)])
async def setup_tables(payload: TableSetupInput, db: AsyncSession = Depends(get_db)):
    names = {place.number: place.pc_name for place in payload.places}
    numbers = sorted(names)
    created = await db.scalars(
        insert(ClubTable)
        .values([{"number": number} for number in numbers])
        .on_conflict_do_nothing(index_elements=[ClubTable.number])
        .returning(ClubTable.number)
    )
    created_numbers = sorted(created.all())
    enrollments = []
    skipped = []
    if payload.enroll_pcs:
        # Serialize first-PC setup against other batches and individual registrations.
        tables = (await db.scalars(
            select(ClubTable).where(ClubTable.number.in_(numbers)).order_by(ClubTable.number).with_for_update()
        )).all()
        occupied = set(await db.scalars(
            select(ClubPC.table_id).where(ClubPC.table_id.in_([table.id for table in tables]))
        ))
        devices = {}
        for table in tables:
            if not table.active or table.id in occupied:
                skipped.append(table.number)
                continue
            devices[table.number] = new_pc(table.id, names[table.number])
        db.add_all(devices.values())
        await db.flush()
        codes = await issue_enrollments(devices.values())
        enrollments = [
            {"number": number, **code} for number, code in zip(devices, codes)
        ]
    await db.commit()
    return {"created_numbers": created_numbers, "enrollments": enrollments, "skipped_numbers": skipped}


def new_pc(table_id, name):
    return ClubPC(name=name, table_id=table_id, secret_hash=digest(secrets.token_urlsafe(48)))


@router.post("/api/admin/pcs", dependencies=[Depends(require_staff)])
async def create_pc(payload: PCInput, db: AsyncSession = Depends(get_db)):
    if not await db.get(ClubTable, payload.table_id, with_for_update=True):
        raise HTTPException(404, "Стол не найден")
    pc = new_pc(payload.table_id, payload.name)
    db.add(pc)
    await db.flush()
    [code] = await issue_enrollments([pc])
    await db.commit()
    return {"id": pc.id, **code}


@router.patch("/api/admin/{kind}/{identifier}/active", dependencies=[Depends(require_staff)])
async def set_active(kind: str, identifier: int, payload: ActiveInput, db: AsyncSession = Depends(get_db)):
    model = {"tables": ClubTable, "pcs": ClubPC}.get(kind)
    if not model:
        raise HTTPException(404)
    record = await db.get(model, identifier, with_for_update=True)
    if not record:
        raise HTTPException(404)
    if record.active != payload.active:
        record.version += 1
        if kind == "pcs":
            server_event(db, record.id, "device_enabled" if payload.active else "device_disabled")
    record.active = payload.active
    await db.commit()
    return {"active": record.active}


@router.post("/api/admin/pcs/{identifier}/rotate", dependencies=[Depends(require_staff)])
async def rotate(identifier: int, db: AsyncSession = Depends(get_db)):
    pc = await db.get(ClubPC, identifier, with_for_update=True)
    if not pc:
        raise HTTPException(404)
    secret = secrets.token_urlsafe(48)
    pc.secret_hash = digest(secret)
    pc.banner_report = None
    pc.agent_snapshot = None
    pc.last_seen = None
    pc.version += 1
    server_event(db, pc.id, "key_rotated")
    [code] = await issue_enrollments([pc])
    await db.commit()
    return code


async def issue_enrollments(pcs):
    if not pcs:
        return []
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=ENROLLMENT_SECONDS)
    result = []
    async with redis.pipeline() as pipeline:
        for pc in pcs:
            code = secrets.token_urlsafe(24)
            pipeline.set(
                "enroll:" + digest(code),
                json.dumps({"id": pc.id, "version": pc.version}),
                ex=ENROLLMENT_SECONDS,
            )
            result.append({
                "pc_id": pc.id,
                "pc_name": pc.name,
                "enrollment_code": code,
                "expires_at": expires_at,
            })
        await pipeline.execute()
    return result


class EnrollmentInput(BaseModel):
    code: str = Field(min_length=20, max_length=128)


@router.post("/api/pc/enroll")
async def enroll(payload: EnrollmentInput, request: Request, db: AsyncSession = Depends(get_db)):
    require_transport()
    await rate_limit("enroll:" + request.client.host, 10, 60)
    value = await redis.getdel("enroll:" + digest(payload.code))
    if not value:
        raise HTTPException(403, "Код подключения истёк или уже использован")
    data = json.loads(value)
    pc = await db.get(ClubPC, data["id"], with_for_update=True)
    if not pc or not pc.active or pc.version != data["version"]:
        raise HTTPException(403, "Подключение отменено")
    secret = secrets.token_urlsafe(48)
    pc.secret_hash = digest(secret)
    server_event(db, pc.id, "device_enrolled")
    await db.commit()
    return {"device_secret": secret}
