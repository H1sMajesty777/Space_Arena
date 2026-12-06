from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib import PasswordHash
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .cache import redis
from .config import settings
from .database import get_db
from .models import AdminUser

password_hash = PasswordHash.recommended()
bearer = HTTPBearer(auto_error=False)
ALGORITHM = "HS256"


def make_token(username: str, session_id: str) -> str:
    expires = datetime.now(timezone.utc) + timedelta(minutes=settings.access_token_minutes)
    return jwt.encode({"sub": username, "sid": session_id, "exp": expires}, settings.secret_key, algorithm=ALGORITHM)


def staff_session_key(role: str, session_id: str) -> str:
    return f"{role}-session:{session_id}"


async def active_staff(username: str, db: AsyncSession) -> AdminUser | None:
    return await db.scalar(select(AdminUser).where(AdminUser.username == username, AdminUser.is_active.is_(True)))


def staff_session(user: AdminUser) -> str:
    return json.dumps([user.username, user.role, sha256(user.password_hash.encode()).hexdigest()])


def valid_staff_session(stored: str | None, user: AdminUser) -> bool:
    return stored == staff_session(user) or (user.role == "admin" and stored == user.username)


async def require_staff(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), db: AsyncSession = Depends(get_db)) -> AdminUser:
    unauthorized = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Нужна авторизация", headers={"WWW-Authenticate": "Bearer"})
    if credentials is None:
        raise unauthorized
    try:
        payload = jwt.decode(credentials.credentials, settings.secret_key, algorithms=[ALGORITHM])
        username = payload.get("sub")
    except jwt.PyJWTError:
        raise unauthorized
    session_id = payload.get("sid")
    if not isinstance(username, str) or not isinstance(session_id, str):
        raise unauthorized
    user = await active_staff(username, db)
    if user is None or not valid_staff_session(await redis.get(staff_session_key(user.role, session_id)), user):
        raise unauthorized
    return user


async def require_admin(user: AdminUser = Depends(require_staff)) -> AdminUser:
    if user.role != "admin":
        raise HTTPException(403, "Нужен профиль администратора")
    return user
