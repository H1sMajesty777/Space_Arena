"""Independent bar and administrator sign-in and session renewal."""

import json
from asyncio import sleep
from hashlib import sha256
from secrets import token_urlsafe

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from ..cache import redis
from ..config import settings
from ..database import get_db
from ..schemas import LoginRequest, TokenResponse
from ..security import active_staff, make_token, password_hash, staff_session, staff_session_key, valid_staff_session

LEGACY_ADMIN_COOKIE = "space_bar_session"
CONSECUTIVE_FAILURES = """
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], 60) end
return count
"""


def check_staff_origin(request: Request):
    site = request.headers.get("sec-fetch-site")
    origin = request.headers.get("origin")
    allowed_origins = {settings.public_origin.rstrip("/"), *settings.allowed_origins}
    if (site and site != "same-origin") or (
        not site and origin and origin not in allowed_origins
    ):
        raise HTTPException(403, "Откройте панель на сайте клуба")


def session_id(secret: str) -> str:
    return sha256(secret.encode()).hexdigest()


def session_routes(role: str):
    path = f"/api/{role}"
    cookie = f"space_{role}_session"
    routes = APIRouter(prefix=path, dependencies=[Depends(check_staff_origin)])
    cookie_options = {"path": path, "httponly": True, "samesite": "strict",
                      "secure": settings.public_origin.startswith("https://")}

    def session_cookie(request: Request) -> str | None:
        return request.cookies.get(cookie) or (request.cookies.get(LEGACY_ADMIN_COOKIE) if role == "admin" else None)

    def delete_legacy_cookie(request: Request, response: Response):
        if role == "admin" and LEGACY_ADMIN_COOKIE in request.cookies:
            response.delete_cookie(LEGACY_ADMIN_COOKIE, **cookie_options)

    def session_response(request: Request, response: Response, user, secret: str):
        response.set_cookie(cookie, secret, max_age=settings.admin_session_seconds, **cookie_options)
        delete_legacy_cookie(request, response)
        return TokenResponse(access_token=make_token(user.username, session_id(secret)), username=user.username, role=user.role)

    @routes.post("/login", response_model=TokenResponse)
    async def login(payload: LoginRequest, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
        source = request.client.host if request.client else "unknown"
        key = f"login-failures:{role}:{source}"
        user = await active_staff(payload.username, db)
        if user is None or user.role != role or not await run_in_threadpool(password_hash.verify, payload.password, user.password_hash):
            await db.rollback()
            if await redis.eval(CONSECUTIVE_FAILURES, 1, key) > 5:
                await sleep(1)
            raise HTTPException(401, "Неверный логин или пароль для этой панели")
        await redis.delete(key)
        previous = session_cookie(request)
        if previous:
            await redis.delete(staff_session_key(role, session_id(previous)))
        secret = token_urlsafe(32)
        await redis.set(staff_session_key(role, session_id(secret)), staff_session(user), ex=settings.admin_session_seconds)
        return session_response(request, response, user, secret)

    @routes.post("/refresh", response_model=TokenResponse)
    async def refresh(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
        unauthorized = HTTPException(401, "Сессия завершена. Войдите в панель снова")
        secret = session_cookie(request)
        if not secret:
            raise unauthorized
        key = staff_session_key(role, session_id(secret))
        stored = await redis.get(key)
        if not stored:
            raise unauthorized
        # Older administrator sessions used a bare username as the Redis value.
        try:
            data = json.loads(stored)
        except ValueError:
            data = None
        username = data[0] if isinstance(data, list) and len(data) == 3 else stored
        user = await active_staff(username, db)
        if not (user and user.role == role and valid_staff_session(stored, user)
                and await redis.expire(key, settings.admin_session_seconds)):
            raise unauthorized
        return session_response(request, response, user, secret)

    @routes.post("/logout", status_code=204)
    async def logout(request: Request):
        secret = session_cookie(request)
        if secret:
            await redis.delete(staff_session_key(role, session_id(secret)))
        response = Response(status_code=204)
        response.delete_cookie(cookie, **cookie_options)
        delete_legacy_cookie(request, response)
        return response

    return routes


router = APIRouter()
router.include_router(session_routes("admin"), tags=["Вход администратора"])
router.include_router(session_routes("bar"), tags=["Вход в бар"])
