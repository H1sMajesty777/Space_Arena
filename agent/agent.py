"""Windows-агент. Секрет зашифрован DPAPI для текущей учётной записи."""

import hashlib
import ipaddress
import json
import logging
import os
import sys
import threading
import time
import tkinter as tk
from datetime import datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tkinter import messagebox, simpledialog
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

import pythoncom
import pywintypes
import win32api
import win32con
import win32crypt
import win32event
import win32gui
import win32process
import win32service
import winerror
from win32com.shell import shell
from PySide6.QtCore import Qt, QTimer, QUrl, Signal, Slot, qVersion
from PySide6.QtWebEngineCore import QWebEngineLoadingInfo, QWebEnginePage, QWebEngineScript
from PySide6.QtWebEngineWidgets import QWebEngineView
from PySide6.QtWidgets import QApplication

from banner_updates import BannerReport, RolloutInbox, VERSION as BANNER_VERSION, read_version, watch_updates, write_version
from diagnostics import Diagnostics, record_event, reset_events
from watchdog import EXIT_SETUP_REQUIRED


# Настройки баннера. Координаты и отступы указаны в процентах от размера основного экрана.
BANNER_WINDOW_TITLE = "Space Arena Banner"
BANNER_LEFT_PERCENT = 51.0
BANNER_TOP_PERCENT = 8.3
BANNER_RIGHT_MARGIN_PERCENT = 2.1
BANNER_BOTTOM_PERCENT = 59.0

# Полноэкранный режим и разблокировка Windows.
FULLSCREEN_CHECK_INTERVAL_MS = 250
STARTUP_DESKTOP_SETTLE_SECONDS = 15
UNLOCK_REPLAY_DELAY_MS = 350
OVERLAY_SETTLE_DELAY_SECONDS = 5  # Завершить заставку и приостановить анимацию.
OVERLAY_DISCARD_DELAY_SECONDS = 60  # Скрыть баннер и выгрузить его страницу.
RENDERER_RETRY_SECONDS = 5

# Связь с сервером и обновление QR. Срок действия ссылки задаёт сервер.
API_TIMEOUT_SECONDS = 15
POLL_TIMEOUT_SECONDS = 5
API_POLL_INTERVAL_SECONDS = 60
FIRST_RECONNECT_DELAY_SECONDS = 2
MAX_RECONNECT_DELAY_SECONDS = 30
RESTART_POLL_INTERVAL_SECONDS = 30
QR_REFRESH_BEFORE_EXPIRY_SECONDS = 60

# Открытие заказа в развёрнутом окне браузера по умолчанию.
BROWSER_WINDOW_TIMEOUT_SECONDS = 10
BROWSER_WINDOW_CHECK_INTERVAL_SECONDS = 0.1


# Служебные пути и идентификаторы Windows.
DEVICE_SETTINGS_PATH = Path(os.environ["LOCALAPPDATA"]) / "SpaceArena" / "device.bin"
POLL_STAMP_PATH = DEVICE_SETTINGS_PATH.with_name("last-api-poll")
BANNER_DIRECTORY = Path(__file__).resolve().parent / "banner"
BANNER_CACHE = DEVICE_SETTINGS_PATH.with_name("banner-updates")
BANNER_UPDATE_PREFIX = "/_banner/"
BANNER_BIND_HOST = "127.0.0.1"  # Страница баннера доступна только на этом ПК.
# Один агент на профиль Windows, даже если открыт второй сеанс того же пользователя.
PROFILE_ID = hashlib.sha256(os.path.normcase(str(DEVICE_SETTINGS_PATH)).encode()).hexdigest()
AGENT_MUTEX_NAME = rf"Global\SpaceArenaOrdersAgent-{PROFILE_ID}"

ASSOCF_IS_PROTOCOL = 0x1000
ASSOCSTR_EXECUTABLE = 2


class BannerHandler(SimpleHTTPRequestHandler):
    """Отдаёт баннер и временную гостевую ссылку только этому ПК."""

    current = None

    @property
    def local_host(self):
        return f"{BANNER_BIND_HOST}:{self.server.server_port}"

    def do_GET(self):
        if self.headers.get("Host") != self.local_host:
            self.send_error(403)
            return
        if self.path != "/api/current":
            super().do_GET()
            return

        link = self.current.copy()
        payload = json.dumps({
            "order_url": self.active_order_url(link),
            "expires_at": link["expires_at"],
            "status": link["status"],
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def translate_path(self, path):
        if path.startswith(BANNER_UPDATE_PREFIX):
            version, separator, asset = path[len(BANNER_UPDATE_PREFIX):].partition("/")
            if separator and BANNER_VERSION.fullmatch(version):
                bundled = self.directory
                self.directory = str(BANNER_CACHE / version)
                try:
                    return super().translate_path("/" + asset)
                finally:
                    self.directory = bundled
        return super().translate_path(path)

    def do_POST(self):
        host = self.local_host
        origin = self.headers.get("Origin")
        if self.headers.get("Host") != host or origin not in (None, f"http://{host}"):
            self.send_error(403)
            return
        if self.path != "/api/open-order":
            self.send_error(404)
            return
        order_url = self.active_order_url(self.current.copy())
        if not order_url:
            self.send_error(403, "QR expired")
            return
        try:
            open_order_in_browser(order_url)
        except Exception:
            logging.warning("Could not open the order browser")
            record_event("browser_error", reason="browser")
            self.send_error(503, "Could not open browser")
            return
        self.send_response(204)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    @staticmethod
    def active_order_url(link):
        if link["order_url"] and time.time() < link["expires_at"]:
            return link["order_url"]
        return None

    def log_message(self, *args):
        pass  # Не записываем временные ссылки в журналы.


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def browser_windows(executable):
    """Находит видимые окна выбранного браузера в порядке от переднего к заднему."""
    windows = []

    def collect_window(handle, _):
        if not win32gui.IsWindowVisible(handle):
            return
        try:
            _, process_id = win32process.GetWindowThreadProcessId(handle)
            permissions = win32con.PROCESS_QUERY_INFORMATION | win32con.PROCESS_VM_READ
            process = win32api.OpenProcess(permissions, False, process_id)
            try:
                window_executable = win32process.GetModuleFileNameEx(process, 0)
            finally:
                process.Close()
            if os.path.normcase(window_executable) == executable:
                windows.append(handle)
        except win32api.error:
            # Окно могло закрыться во время обхода, часть системных процессов недоступна.
            return

    win32gui.EnumWindows(collect_window, None)
    return windows


def open_order_in_browser(order_url):
    """Открывает ссылку и разворачивает окно, в том числе у уже запущенного браузера."""
    pythoncom.CoInitialize()
    try:
        association = shell.AssocCreate()
        association.Init(ASSOCF_IS_PROTOCOL, urlsplit(order_url).scheme)
        executable = os.path.normcase(association.GetString(0, ASSOCSTR_EXECUTABLE))
        previous_windows = set(browser_windows(executable))

        win32api.ShellExecute(0, "open", order_url, None, None, win32con.SW_SHOWMAXIMIZED)
        deadline = time.monotonic() + BROWSER_WINDOW_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            windows = browser_windows(executable)
            foreground = win32gui.GetForegroundWindow()
            new_windows = [handle for handle in windows if handle not in previous_windows]
            if foreground in windows:
                target = foreground
            elif new_windows:
                target = new_windows[0]
            else:
                time.sleep(BROWSER_WINDOW_CHECK_INTERVAL_SECONDS)
                continue

            win32gui.ShowWindow(target, win32con.SW_SHOWMAXIMIZED)
            return
        raise TimeoutError("Order browser window did not appear")
    finally:
        pythoncom.CoUninitialize()


def valid_origin(url):
    parsed = urlsplit(url)
    try:
        address = ipaddress.ip_address(parsed.hostname)
        local = address.is_private or address.is_loopback
    except ValueError:
        local = parsed.hostname == "localhost"
    allowed_scheme = parsed.scheme == "https" or (parsed.scheme == "http" and local)
    return (
        allowed_scheme
        and parsed.path in ("", "/")
        and not parsed.query
        and not parsed.fragment
        and not parsed.username
    )


def load_config():
    unreadable = False
    if DEVICE_SETTINGS_PATH.exists() and "--configure" not in sys.argv:
        try:
            encrypted = DEVICE_SETTINGS_PATH.read_bytes()
            _, payload = win32crypt.CryptUnprotectData(encrypted, None, None, None, 0)
            return json.loads(payload)
        except Exception:
            unreadable = True

    root = tk.Tk()
    root.withdraw()
    try:
        if unreadable:
            messagebox.showerror(
                "SPACE ARENA",
                "Не удалось прочитать настройки устройства. Настройте подключение заново.",
                parent=root,
            )
        return enroll_device(root)
    except Exception as issue:
        messagebox.showerror("Настройка SPACE ARENA", str(issue), parent=root)
        return None
    finally:
        root.destroy()


def enroll_device(root):
    origin = simpledialog.askstring(
        "Подключение ПК", "Адрес сервера, например http://192.168.0.134:8080", parent=root,
    )
    if not origin or not valid_origin(origin.strip()):
        raise ValueError("Укажите HTTPS-адрес или локальный IP с портом, без пути")
    enrollment_code = simpledialog.askstring(
        "Подключение ПК", "Одноразовый код подключения из панели администратора",
        show="*", parent=root,
    )
    if not enrollment_code:
        raise ValueError("Секрет не указан")
    origin = origin.strip().rstrip("/")
    request = Request(
        origin + "/api/pc/enroll",
        data=json.dumps({"code": enrollment_code.strip()}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with build_opener(NoRedirect()).open(request, timeout=API_TIMEOUT_SECONDS) as response:
            device = json.load(response)
    except Exception as error:
        raise ValueError("Не удалось подключить ПК. Проверьте сервер и получите свежий код.") from error

    config = {"origin": origin, "secret": device["device_secret"]}
    payload = json.dumps(config).encode()
    encrypted = win32crypt.CryptProtectData(payload, "Space Arena", None, None, None, 0)
    DEVICE_SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    DEVICE_SETTINGS_PATH.write_bytes(encrypted)
    reset_events()
    return config


def restart_poll_delay():
    try:
        elapsed = (time.monotonic_ns() - int(POLL_STAMP_PATH.read_text(encoding="ascii"))) / 1e9
    except (OSError, ValueError):
        return 0
    if elapsed < 0:
        return 0  # Windows was restarted.
    return max(0, RESTART_POLL_INTERVAL_SECONDS - elapsed)


def remember_poll_attempt():
    try:
        pending = POLL_STAMP_PATH.with_suffix(".tmp")
        pending.write_text(str(time.monotonic_ns()), encoding="ascii")
        pending.replace(POLL_STAMP_PATH)
    except OSError:
        logging.debug("Could not save the last device API attempt", exc_info=True)


def update_guest_link(config, current, stop, poll_ready, notify, banner_report, diagnostics, rollouts):
    """Делает один запрос за проверку, в том числе при смене версии доступа."""
    opener = build_opener(NoRedirect())
    origin = config["origin"]
    headers = {"Authorization": "Device " + config["secret"]}
    access_version = None
    last_error = None
    reconnect_delay = FIRST_RECONNECT_DELAY_SECONDS

    def report_error(reason, code=None):
        nonlocal last_error
        if last_error != (reason, code):
            details = {"reason": reason}
            if code is not None:
                details["code"] = code
            record_event("api_error", **details)
            last_error = (reason, code)
        diagnostics.update(api_rtt_ms=None)

    def publish(order_url, expires_at, status):
        diagnostics.update(qr_expires_at=int(expires_at) if order_url else None)
        next_link = {"order_url": order_url, "expires_at": expires_at, "status": status}
        if next_link != current:
            current.update(next_link)
            if not stop.is_set():
                notify()

    if stop.wait(restart_poll_delay()):
        return
    while True:
        poll_ready.wait()
        if stop.is_set():
            return
        delay = API_POLL_INTERVAL_SECONDS
        reconnect = False
        try:
            check_status = (
                access_version is not None
                and time.time() < current["expires_at"] - QR_REFRESH_BEFORE_EXPIRY_SECONDS
            )
            if check_status:
                path = "/api/pc/status?" + urlencode({"qr_version": access_version})
            else:
                path = "/api/pc/qr-token"
            report = json.dumps(banner_report.snapshot(), separators=(",", ":"))
            packet, sent = diagnostics.frame()
            request = Request(origin + path, headers={
                **headers, "X-Space-Arena-Banner-Report": report, "X-Space-Arena-Agent": packet,
            })
            if not poll_ready.is_set() or stop.is_set():
                delay = 0
                continue
            remember_poll_attempt()
            before_request = time.monotonic()
            with opener.open(request, timeout=POLL_TIMEOUT_SECONDS) as response:
                result = json.load(response)
            rollouts.offer(result.get("banner_rollout"))
            diagnostics.acknowledge(sent, result.get("diagnostics_ack"))
            diagnostics.update(api_rtt_ms=min(120000, round((time.monotonic() - before_request) * 1000)))

            if check_status and "order_url" not in result:
                reconnect_delay = FIRST_RECONNECT_DELAY_SECONDS
                if last_error is not None:
                    record_event("api_restored")
                    last_error = None
                if result.get("access_version") != access_version:
                    # Старый сервер отдаёт только версию. QR заберём при следующей проверке.
                    access_version = None
                    publish(None, 0, "Обновляем QR…")
                continue

            expires_at = datetime.fromisoformat(result["expires_at"]).timestamp()
            order_url = result["order_url"]
            target = urlsplit(order_url)
            target_origin = f"{target.scheme}://{target.netloc}"
            if not valid_origin(target_origin) or target.path != "/order":
                raise ValueError("Unexpected order URL")

            # В QR попадёт готовая ссылка API с публичным адресом из PUBLIC_ORIGIN.
            reconnect_delay = FIRST_RECONNECT_DELAY_SECONDS
            if last_error is not None:
                record_event("api_restored")
                last_error = None
            access_version = result.get("access_version")
            publish(order_url, expires_at, "Отсканируйте QR или нажмите на баннер")
        except HTTPError as error:
            try:
                report_error("http", error.code)
                if error.code == 429:
                    retry_after = error.headers.get("Retry-After", "")
                    if retry_after.isdecimal():
                        delay = max(delay, int(retry_after))
                    continue
                access_version = None
                if error.code in (401, 403):
                    publish(None, 0, "Компьютер отключён. Обратитесь к сотруднику клуба.")
                else:
                    reconnect = error.code == 408 or 500 <= error.code < 600
                    publish(None, 0, "Сервис временно недоступен. Повторяем подключение…")
            finally:
                error.close()
        except Exception as error:
            reconnect = isinstance(error, OSError)
            report_error("network" if reconnect else "response")
            access_version = None
            publish(None, 0, "Нет связи с сервером. Повторяем подключение…")
        finally:
            if reconnect:
                delay = reconnect_delay
                reconnect_delay = min(MAX_RECONNECT_DELAY_SECONDS, reconnect_delay * 2)
            stop.wait(delay)


def lower_overlay(handle):
    """Держим баннер ниже обычных окон."""
    flags = win32con.SWP_NOMOVE | win32con.SWP_NOSIZE | win32con.SWP_NOACTIVATE
    win32gui.SetWindowPos(handle, win32con.HWND_BOTTOM, 0, 0, 0, 0, flags)


def input_desktop_is_available():
    try:
        desktop = win32service.OpenInputDesktop(0, False, win32con.DESKTOP_READOBJECTS)
        try:
            return win32service.GetUserObjectInformation(desktop, win32con.UOI_NAME) == "Default"
        finally:
            desktop.CloseDesktop()
    except pywintypes.error:
        return False


def foreground_state(handle):
    foreground = win32gui.GetForegroundWindow()
    if not foreground:
        return "desktop" if win32gui.FindWindow("Shell_TrayWnd", None) else "waiting"
    if foreground == handle or win32gui.IsIconic(foreground):
        return "desktop"
    window_class = win32gui.GetClassName(foreground)
    if window_class in {"Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"}:
        return "desktop"
    monitor = win32api.MonitorFromWindow(handle, win32con.MONITOR_DEFAULTTONEAREST)
    screen_left, screen_top, screen_right, screen_bottom = win32api.GetMonitorInfo(monitor)["Monitor"]
    left, top, right, bottom = win32gui.GetWindowRect(foreground)
    covers_screen = left <= screen_left and top <= screen_top and right >= screen_right and bottom >= screen_bottom
    if not covers_screen:
        return "desktop"
    # LANGAME's WPF window can cover the screen while the Windows input desktop is still Default.
    if window_class.startswith("HwndWrapper[LanGameService.exe;"):
        return "langame_locked"
    style = win32gui.GetWindowLong(foreground, win32con.GWL_STYLE)
    has_title_bar = (style & win32con.WS_CAPTION) == win32con.WS_CAPTION
    return "desktop" if style & win32con.WS_MAXIMIZE and has_title_bar else "fullscreen"


class SessionOverlay(QWebEngineView):
    guest_link_changed = Signal()
    banner_update_ready = Signal(str)

    def __init__(self, current, local_origin, banner_report):
        super().__init__()
        self._guest_link = current
        self._local_origin = local_origin
        self._banner_report = banner_report
        self._active_banner = None
        self._loading_banner = None
        self._pending_banner = None
        self._banner_url = QUrl()
        self._renderer_retry_at = None
        self._shutting_down = False
        self.add_interaction_rules()
        self.guest_link_changed.connect(self.sync_guest_link, Qt.ConnectionType.QueuedConnection)
        self.banner_update_ready.connect(self.queue_banner, Qt.ConnectionType.QueuedConnection)
        self.page().loadingChanged.connect(self.on_banner_loading_changed)
        self.page().renderProcessTerminated.connect(self.on_renderer_terminated)

    def add_interaction_rules(self):
        script = QWebEngineScript()
        script.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentCreation)
        script.setWorldId(QWebEngineScript.ScriptWorldId.ApplicationWorld)
        script.setSourceCode("""
            const preventDefault = event => event.preventDefault();
            document.addEventListener("selectstart", preventDefault, true);
            document.addEventListener("dragstart", preventDefault, true);
            document.addEventListener("DOMContentLoaded", () => {
                const style = document.createElement("style");
                style.textContent = "* { user-select: none !important; -webkit-user-drag: none; }";
                document.head.append(style);
            }, { once: true });
        """)
        self.page().scripts().insert(script)

    def on_renderer_terminated(self, status, exit_code):
        if not self._shutting_down and status != QWebEnginePage.RenderProcessTerminationStatus.NormalTerminationStatus:
            self._renderer_retry_at = time.monotonic() + RENDERER_RETRY_SECONDS
            record_event("renderer_terminated", code=exit_code & 0xFFFFFFFF)

    def load_banner(self, version):
        self._renderer_retry_at = None
        self._loading_banner = version
        path = f"{BANNER_UPDATE_PREFIX}{version}/index.html" if version else "/"
        self._banner_url = QUrl(self._local_origin + path + "?embedded=1")
        self.load(self._banner_url)

    @Slot(str)
    def queue_banner(self, version):
        if version != self._loading_banner:
            self._pending_banner = version

    def refresh_banner(self):
        if self.page().isLoading():
            return
        if self._pending_banner is not None:
            version, self._pending_banner = self._pending_banner, None
            self.load_banner(version)
        elif self._renderer_retry_at is not None and time.monotonic() >= self._renderer_retry_at:
            self.load_banner(self._loading_banner)

    @Slot()
    def sync_guest_link(self):
        page = self.page()
        if page.isLoading() or page.lifecycleState() != QWebEnginePage.LifecycleState.Active:
            return
        if not page.url().toString().startswith(self._local_origin + "/"):
            return
        payload = json.dumps(self._guest_link.copy())
        page.runJavaScript(
            f"window.spaceArenaGuestLink = {payload};"
            'window.dispatchEvent(new Event("space-arena-guest-link"));'
        )

    def on_banner_loading_changed(self, info):
        if self._shutting_down or info.url() != self._banner_url:
            return
        status = info.status()
        load_status = QWebEngineLoadingInfo.LoadStatus
        version = self._loading_banner
        if status == load_status.LoadStoppedStatus:
            if version != self._active_banner and self._pending_banner is None:
                self._pending_banner = version
            return
        if status == load_status.LoadSucceededStatus:
            self._renderer_retry_at = None
            if version and version != self._active_banner:
                try:
                    write_version(BANNER_CACHE, "active", version)
                    if read_version(BANNER_CACHE, "rejected") == version:
                        (BANNER_CACHE / "rejected").unlink(missing_ok=True)
                except OSError:
                    logging.warning("Could not save the selected banner version", exc_info=True)
                    record_event("banner_load_error", reason="cache_write", version=version)
            if version != self._active_banner or self._banner_report.snapshot()["version"] is None:
                record_event("banner_loaded", version=version or "bundled")
            self._active_banner = version
            self._banner_report.loaded(version)
            QTimer.singleShot(0, self.sync_guest_link)
            return
        if status != load_status.LoadFailedStatus:
            return
        if version:
            record_event("banner_load_error", reason="page_load", version=version)
            self._banner_report.update(status="load_error")
            try:
                write_version(BANNER_CACHE, "rejected", version)
                if self._active_banner in (None, version):
                    (BANNER_CACHE / "active").unlink(missing_ok=True)
            except OSError:
                logging.warning("Could not save the rejected banner version", exc_info=True)
            fallback = self._active_banner if self._active_banner != version else None
            self.load_banner(fallback)
        else:
            record_event("banner_load_error", reason="page_load", version="bundled")
            self._banner_report.update(version=None, status="load_error")

    def closeEvent(self, event):
        self.begin_shutdown()
        super().closeEvent(event)

    def begin_shutdown(self):
        self._shutting_down = True


def create_overlay(local_origin, current, banner_report):
    window = SessionOverlay(current, local_origin, banner_report)
    window.setWindowTitle(BANNER_WINDOW_TITLE)
    window.setWindowFlags(
        Qt.WindowType.FramelessWindowHint | Qt.WindowType.Tool
        | Qt.WindowType.WindowStaysOnBottomHint | Qt.WindowType.WindowDoesNotAcceptFocus
    )
    window.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground)
    window.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
    window.setContextMenuPolicy(Qt.ContextMenuPolicy.NoContextMenu)
    window.page().setBackgroundColor(Qt.GlobalColor.transparent)

    screen = QApplication.primaryScreen().geometry()
    screen_width = screen.width()
    screen_height = screen.height()
    left = round(screen_width * (BANNER_LEFT_PERCENT / 100))
    top = round(screen_height * (BANNER_TOP_PERCENT / 100))
    right_margin = round(screen_width * (BANNER_RIGHT_MARGIN_PERCENT / 100))
    bottom = round(screen_height * (BANNER_BOTTOM_PERCENT / 100))
    window.setGeometry(
        screen.x() + left,
        screen.y() + top,
        screen_width - left - right_margin,
        bottom - top,
    )
    return window


def pause_overlay_animation(page):
    page.runJavaScript("""
        for (const animation of document.getAnimations()) {
            if (Number.isFinite(animation.effect.getComputedTiming().endTime)) {
                animation.finish();
            }
        }
    """)
    set_overlay_motion(page, False)


def set_overlay_motion(page, enabled):
    paused = "false" if enabled else "true"
    page.runJavaScript(f'document.documentElement.toggleAttribute("data-motion-paused", {paused})')


def watch_overlay_visibility(window, diagnostics, poll_ready):
    page = window.page()
    lifecycle = QWebEnginePage.LifecycleState
    fullscreen_since = None
    animation_paused = False
    resume_at = 0
    first_desktop_at = None
    langame_lock_seen = False
    started = False
    page_ready = False

    timer = QTimer(window)
    timer.setInterval(FULLSCREEN_CHECK_INTERVAL_MS)

    def restore_overlay():
        nonlocal started
        was_discarded = page.lifecycleState() == lifecycle.Discarded
        if window.isMinimized():
            window.setWindowState(window.windowState() & ~Qt.WindowState.WindowMinimized)
        window.show()
        lower_overlay(int(window.winId()))
        if not started:
            started = True
            cached = read_version(BANNER_CACHE)
            window.load_banner(cached if cached != read_version(BANNER_CACHE, "rejected") else None)
        elif was_discarded:
            # Qt заново загружает страницу при выходе из Discarded.
            page.setLifecycleState(lifecycle.Active)
        elif not page.isLoading():
            window.reload()
        record_event("overlay_restored")

    def hide_overlay():
        if window.isVisible():
            window.hide()
            page.setVisible(False)
            record_event("overlay_hidden")
        if started and page.lifecycleState() != lifecycle.Discarded and not page.isLoading():
            page.setLifecycleState(lifecycle.Discarded)

    def check_visibility():
        nonlocal fullscreen_since, animation_paused, resume_at, first_desktop_at, langame_lock_seen
        if window._shutting_down:
            return
        now = time.monotonic()
        try:
            state = foreground_state(int(window.winId())) if input_desktop_is_available() else "locked"
        except pywintypes.error:
            # Окно могло закрыться между чтением его свойств.
            first_desktop_at = None
            return

        if state != "desktop":
            first_desktop_at = None
        if state == "waiting":
            return
        if state in ("locked", "langame_locked"):
            langame_lock_seen = langame_lock_seen or state == "langame_locked"
            poll_ready.clear()
            resume_at = now + UNLOCK_REPLAY_DELAY_MS / 1000
            fullscreen_since = None
            animation_paused = False
            hide_overlay()
            diagnostics.update(overlay="locked")
            return

        if state == "desktop":
            if not started and not langame_lock_seen:
                # После загрузки Windows рабочий стол может появиться раньше экрана LANGAME.
                if first_desktop_at is None:
                    first_desktop_at = now
                if now - first_desktop_at < STARTUP_DESKTOP_SETTLE_SECONDS:
                    return
            if now < resume_at:
                return
            was_paused = animation_paused
            fullscreen_since = None
            animation_paused = False
            if window.isHidden() or window.isMinimized():
                restore_overlay()
            else:
                if was_paused:
                    set_overlay_motion(page, True)
                window.refresh_banner()
            diagnostics.update(overlay="visible")
            if page_ready and page.lifecycleState() == lifecycle.Active:
                poll_ready.set()
            return

        if fullscreen_since is None:
            fullscreen_since = now
        elapsed = now - fullscreen_since
        if elapsed >= OVERLAY_SETTLE_DELAY_SECONDS and not animation_paused and window.isVisible():
            animation_paused = True
            pause_overlay_animation(page)
            diagnostics.update(overlay="paused")
        if elapsed >= OVERLAY_DISCARD_DELAY_SECONDS:
            hide_overlay()
            diagnostics.update(overlay="hidden")

    def on_load_started():
        nonlocal page_ready
        page_ready = False

    def on_load_finished(loaded):
        nonlocal page_ready
        page_ready = loaded
        check_visibility()
        if loaded and animation_paused and window.isVisible():
            pause_overlay_animation(page)

    timer.timeout.connect(check_visibility)
    window.loadStarted.connect(on_load_started)
    window.loadFinished.connect(on_load_finished)
    check_visibility()
    timer.start()


def run():
    config = load_config()
    if config is None:
        return EXIT_SETUP_REQUIRED

    if not (BANNER_DIRECTORY / "index.html").exists():
        logging.error("Bundled Space Arena banner is missing")
        return EXIT_SETUP_REQUIRED

    stop = threading.Event()
    poll_ready = threading.Event()
    rollouts = RolloutInbox()
    banner_report = BannerReport()
    diagnostics = Diagnostics(qVersion())
    diagnostics.update(banner_rollout_supported=True)
    record_event("agent_started")
    diagnostics.cache_info(BANNER_CACHE, BANNER_VERSION)
    current = {"order_url": None, "expires_at": 0, "status": "Подключаемся…"}
    BannerHandler.current = current
    handler = partial(BannerHandler, directory=str(BANNER_DIRECTORY))
    # Порт 0 позволяет Windows выбрать свободный порт при каждом запуске.
    server = ThreadingHTTPServer((BANNER_BIND_HOST, 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def stop_workers():
        stop.set()
        poll_ready.set()
        rollouts.wake()

    try:
        app = QApplication([])
        app.setApplicationName(BANNER_WINDOW_TITLE)
        app.setApplicationDisplayName(BANNER_WINDOW_TITLE)
        geometry = app.primaryScreen().geometry()
        diagnostics.update(screen_width=geometry.width(), screen_height=geometry.height())
        window = create_overlay(f"http://{BANNER_BIND_HOST}:{server.server_port}", current, banner_report)
        window.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose)
        window.destroyed.connect(stop_workers)
        window.destroyed.connect(app.quit)
        app.aboutToQuit.connect(window.begin_shutdown)
        watch_overlay_visibility(window, diagnostics, poll_ready)
        threading.Thread(
            target=update_guest_link,
            args=(config, current, stop, poll_ready, window.guest_link_changed.emit, banner_report, diagnostics, rollouts),
            daemon=True,
        ).start()
        threading.Thread(
            target=watch_updates,
            args=(BANNER_CACHE, stop, window.banner_update_ready.emit, banner_report, diagnostics, rollouts),
            daemon=True,
        ).start()
        return app.exec()
    finally:
        stop_workers()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    mutex = win32event.CreateMutex(None, False, AGENT_MUTEX_NAME)
    if win32api.GetLastError() != winerror.ERROR_ALREADY_EXISTS:
        sys.exit(run())
    sys.exit(EXIT_SETUP_REQUIRED)
