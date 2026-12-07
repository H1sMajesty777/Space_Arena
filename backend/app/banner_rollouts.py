"""Pin a published GitHub build and deliver it on authenticated agent polls."""

import logging
from datetime import datetime, timezone
from http.client import HTTPException as HTTPProtocolError
from typing import Literal
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError
from redis.exceptions import WatchError
from starlette.concurrency import run_in_threadpool

from .cache import redis

ROLLOUT_KEY = "banner:rollout"
BUILD_VERSION = r"^[0-9]{1,20}-[0-9]{1,6}$"
ROLLOUT_ID = r"^[a-f0-9]{32}$"
MANIFEST_URL = (
    "https://api.github.com/repos/H1sMajesty777/Space_Arena/contents/"
    "banner-update.json?ref={}"
)
MANIFEST_BRANCHES = ("space-arena-banner-prepared", "space-arena-banner-updates")


class PublishedBuild(BaseModel):
    protocol: Literal[1]
    version: str = Field(pattern=BUILD_VERSION)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class BannerRollout(PublishedBuild):
    id: str = Field(pattern=ROLLOUT_ID)
    requested_at: datetime


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def version_parts(version):
    return tuple(map(int, version.split("-")))


def read_build(branch):
    request = Request(MANIFEST_URL.format(branch), headers={
        "Accept": "application/vnd.github.raw+json",
        "User-Agent": "SpaceArenaBannerRollout/1",
    })
    try:
        with build_opener(NoRedirect()).open(request, timeout=8) as response:
            data = response.read(4097)
    except HTTPError as error:
        error.close()
        if error.code == 404:
            return None
        raise HTTPException(503, "GitHub временно не отвечает. Повторите попытку позже.") from error
    except (URLError, OSError, HTTPProtocolError) as error:
        raise HTTPException(503, "Не удалось связаться с GitHub. Повторите попытку позже.") from error
    try:
        if len(data) > 4096:
            raise ValueError("Manifest too large")
        return PublishedBuild.model_validate_json(data)
    except (ValidationError, ValueError) as error:
        raise HTTPException(502, "GitHub вернул некорректные данные о сборке баннера.") from error


def published_build():
    builds = [build for branch in MANIFEST_BRANCHES if (build := read_build(branch))]
    if not builds:
        raise HTTPException(409, "Нет подготовленной сборки. Опубликуйте баннер в GitHub Actions.")
    return max(builds, key=lambda build: version_parts(build.version))


def decode_rollout(raw):
    if not raw:
        return None
    try:
        return BannerRollout.model_validate_json(raw)
    except ValidationError:
        logging.warning("Ignoring invalid banner rollout state")
        return None


async def latest_rollout():
    return decode_rollout(await redis.get(ROLLOUT_KEY))


async def start_rollout():
    build = await run_in_threadpool(published_build)
    rollout = BannerRollout(**build.model_dump(), id=uuid4().hex, requested_at=datetime.now(timezone.utc))
    async with redis.pipeline() as transaction:
        while True:
            try:
                await transaction.watch(ROLLOUT_KEY)
                current = decode_rollout(await transaction.get(ROLLOUT_KEY))
                if current and version_parts(current.version) > version_parts(rollout.version):
                    raise HTTPException(409, "Уже запущено обновление до более новой сборки.")
                transaction.multi()
                transaction.set(ROLLOUT_KEY, rollout.model_dump_json())
                await transaction.execute()
                return rollout
            except WatchError:
                continue


def rollout_status(device, rollout):
    connection = device["connection"]
    if connection == "disabled":
        return "disabled"
    banner = device["banner"] or {}
    current = banner.get("version")
    if current and current != "bundled" and version_parts(current) >= version_parts(rollout.version):
        return "applied"
    if connection != "online":
        return "offline"
    runtime = device["runtime"] or {}
    if not runtime.get("banner_rollout_supported"):
        return "legacy"
    if runtime.get("banner_rollout_id") != rollout.id:
        return "waiting"
    if banner.get("available") == rollout.version:
        if banner.get("status") in ("download_error", "load_error", "check_error"):
            return "error"
        if banner.get("status") == "pending":
            return "pending"
    return "received"
