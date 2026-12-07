"""Fetch versioned, static banner builds from the public GitHub update channel."""

import hashlib
import io
import json
import logging
import random
import re
import shutil
import stat
import tempfile
import time
import zipfile
from http.client import HTTPException
from pathlib import Path, PurePosixPath
from threading import Condition, Lock
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


REPOSITORY = "H1sMajesty777/Space_Arena"
CHANNEL_URL = f"https://raw.githubusercontent.com/{REPOSITORY}/space-arena-banner-updates/banner-update.json"
RELEASE_URL = f"https://github.com/{REPOSITORY}/releases/download"
VERSION = re.compile(r"[0-9]{1,20}-[0-9]{1,6}")
SHA256 = re.compile(r"[a-f0-9]{64}")
ROLLOUT_ID = re.compile(r"[a-f0-9]{32}")
DOWNLOAD_HOSTS = {
    "raw.githubusercontent.com", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com",
}
CHECK_INTERVAL = 30 * 60
MAX_ARCHIVE_BYTES = 16 * 1024 * 1024
MAX_EXTRACTED_BYTES = 40 * 1024 * 1024
MAX_FILES = 256
STATIC_SUFFIXES = {
    ".avif", ".css", ".gif", ".ico", ".jpeg", ".jpg", ".js", ".json", ".mp4", ".png",
    ".svg", ".txt", ".webm", ".webp", ".woff", ".woff2",
}
SAFE_COMPONENT = re.compile(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*[a-zA-Z0-9_-]|[a-zA-Z0-9_]")
WINDOWS_DEVICES = {"AUX", "CON", "NUL", "PRN"} | {f"{kind}{n}" for kind in ("COM", "LPT") for n in range(10)}


class BannerReport:
    def __init__(self):
        self._lock = Lock()
        self._data = {"version": None, "available": None, "checked_at": None, "status": "waiting"}

    def update(self, **fields):
        with self._lock:
            self._data.update(fields)

    def loaded(self, version):
        with self._lock:
            self._data["version"] = version or "bundled"
            available = self._data["available"]
            if version and available and version_parts(version) >= version_parts(available):
                self._data["status"] = "current"
            elif not available and self._data["status"] == "load_error":
                self._data["status"] = "waiting"

    def snapshot(self):
        with self._lock:
            return self._data.copy()


class RolloutInbox:
    def __init__(self):
        self._changed = Condition()
        self._last_id = None
        self._pending = None

    def offer(self, command):
        if not isinstance(command, dict) or command.get("protocol") != 1:
            return
        rollout_id, version, digest = (command.get(key) for key in ("id", "version", "sha256"))
        if not all(isinstance(value, str) and pattern.fullmatch(value) for value, pattern in (
            (rollout_id, ROLLOUT_ID), (version, VERSION), (digest, SHA256),
        )):
            return
        with self._changed:
            if rollout_id != self._last_id:
                self._last_id = rollout_id
                self._pending = rollout_id, version, digest
                self._changed.notify()

    def wait(self, stop, timeout):
        with self._changed:
            self._changed.wait_for(lambda: stop.is_set() or self._pending is not None, timeout)
            pending, self._pending = self._pending, None
            return pending

    def wake(self):
        with self._changed:
            self._changed.notify_all()


class GitHubRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(newurl)
        if target.scheme != "https" or target.netloc not in DOWNLOAD_HOSTS:
            raise ValueError("Unexpected GitHub download redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_bytes(opener, url, limit, stop):
    request = Request(url, headers={"User-Agent": "SpaceArenaBannerUpdater/1"})
    with opener.open(request, timeout=15) as response:
        data = bytearray()
        deadline = time.monotonic() + 120
        while not stop.is_set() and time.monotonic() < deadline:
            chunk = response.read1(min(65536, limit + 1 - len(data)))
            if not chunk:
                return bytes(data)
            data.extend(chunk)
            if len(data) > limit:
                raise ValueError("Banner update exceeds the download limit")
    raise TimeoutError("Banner update download stopped or timed out")


def read_version(cache, name="active"):
    try:
        version = (cache / name).read_text(encoding="ascii").strip()
    except (OSError, ValueError):
        return None
    if VERSION.fullmatch(version) and (cache / version / "index.html").is_file():
        return version
    return None


def version_parts(version):
    return tuple(map(int, version.split("-")))


def write_version(cache, name, version):
    staged = cache / f"{name}.tmp"
    staged.write_text(version, encoding="ascii")
    staged.replace(cache / name)


def extract_banner(data, directory):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        files = archive.infolist()
        if len(files) > MAX_FILES or sum(info.file_size for info in files) > MAX_EXTRACTED_BYTES:
            raise ValueError("Banner archive exceeds extraction limits")
        names = set()
        for info in files:
            name = info.orig_filename.rstrip("/")
            parts = name.split("/")
            if any(not SAFE_COMPONENT.fullmatch(part) or part.split(".")[0].upper() in WINDOWS_DEVICES
                   for part in parts):
                raise ValueError("Invalid path in banner archive")
            file_type = stat.S_IFMT(info.external_attr >> 16)
            if file_type not in (0, stat.S_IFREG, stat.S_IFDIR):
                raise ValueError("Invalid file type in banner archive")
            if info.is_dir():
                continue
            lower_name = name.lower()
            if lower_name in names or (name != "index.html" and PurePosixPath(name).suffix.lower() not in STATIC_SUFFIXES):
                raise ValueError("Unexpected or duplicate file in banner archive")
            names.add(lower_name)
            target = directory.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(info) as source, target.open("xb") as file:
                shutil.copyfileobj(source, file)
        if "index.html" not in names or not any(name.startswith("assets/") and name.endswith(".js") for name in names):
            raise ValueError("Incomplete banner archive")


def published_release(opener, stop):
    manifest = json.loads(fetch_bytes(opener, CHANNEL_URL, 4096, stop))
    if not isinstance(manifest, dict) or manifest.get("protocol") != 1:
        raise ValueError("Unsupported banner update protocol")
    version = manifest.get("version")
    digest = manifest.get("sha256")
    if not isinstance(version, str) or not VERSION.fullmatch(version):
        raise ValueError("Invalid banner version")
    if not isinstance(digest, str) or not SHA256.fullmatch(digest):
        raise ValueError("Invalid banner checksum")
    return version, digest


def stage_update(cache, opener, stop, version, digest):
    destination = cache / version
    if not (destination / "index.html").is_file():
        url = f"{RELEASE_URL}/banner-{version}/SpaceArena-Banner.zip"
        data = fetch_bytes(opener, url, MAX_ARCHIVE_BYTES, stop)
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("Banner SHA-256 does not match the published build")
        with tempfile.TemporaryDirectory(prefix="download-", dir=cache) as temp:
            staged = Path(temp) / "banner"
            staged.mkdir()
            extract_banner(data, staged)
            staged.rename(destination)


def initial_delay(stamp):
    delay = random.uniform(30, 180)
    try:
        age = max(0, time.time() - stamp.stat().st_mtime)
    except OSError:
        return delay
    return max(delay, CHECK_INTERVAL - age)


def watch_updates(cache, stop, on_ready, report, diagnostics, rollouts):
    from diagnostics import record_event

    opener = build_opener(GitHubRedirects())
    stamp = cache / "last-check"
    offered = None
    delay = initial_delay(stamp)
    while not stop.is_set():
        command = rollouts.wait(stop, delay)
        if stop.is_set():
            return
        delay = CHECK_INTERVAL
        failure = "check_error"
        report.update(checked_at=int(time.time()), status="checking")
        if command:
            rollout_id, version, digest = command
            report.update(available=version)
            diagnostics.update(banner_rollout_id=rollout_id)
        try:
            cache.mkdir(parents=True, exist_ok=True)
            stamp.touch()
            record_event("update_check")
            if not command:
                version, digest = published_release(opener, stop)
            report.update(available=version)
            active = read_version(cache)
            rejected = read_version(cache, "rejected")
            retry_rejected = command is not None and version == rejected
            if active and active != rejected and version_parts(active) >= version_parts(version):
                loaded = report.snapshot()["version"]
                report.update(status="current" if loaded == active else "waiting")
                record_event("update_current", version=version)
            elif offered and offered != rejected and version_parts(offered) > version_parts(version):
                report.update(available=offered, status="pending")
            elif version == rejected and not retry_rejected:
                report.update(status="load_error")
            else:
                failure = "download_error"
                stage_update(cache, opener, stop, version, digest)
                report.update(status="pending")
                if (version != offered or retry_rejected) and not stop.is_set():
                    keep = {version, offered, active}
                    for directory in cache.iterdir():
                        if VERSION.fullmatch(directory.name) and directory.is_dir() and directory.name not in keep:
                            shutil.rmtree(directory, ignore_errors=True)
                    diagnostics.cache_info(cache, VERSION)
                    record_event("update_staged", version=version)
                    offered = version
                    on_ready(version)
        except HTTPError as error:
            error.close()
            if not stop.is_set():
                if failure == "check_error" and error.code == 404:
                    report.update(status="no_release", available=None)
                    record_event("update_none")
                else:
                    report.update(status=failure)
                    record_event("update_error", reason=failure, code=error.code)
                    logging.warning("Could not check or install the banner update", exc_info=True)
        except (OSError, ValueError, RuntimeError, HTTPException, zipfile.BadZipFile):
            if not stop.is_set():
                report.update(status=failure)
                record_event("update_error", reason=failure)
                logging.warning("Could not check or install the banner update", exc_info=True)
