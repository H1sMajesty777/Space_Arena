import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { snowflakes } from "../../frontend/src/components/winter/snowflakes";

type GuestLink = { order_url: string | null; expires_at: number; status: string };

declare global {
  interface Window {
    spaceArenaGuestLink?: GuestLink;
  }
}

const EMBEDDED = new URLSearchParams(window.location.search).get("embedded") === "1";
const LINK_EVENT = "space-arena-guest-link";
const LINK_POLL_INTERVAL_MS = 30_000;
const QR_QUIET_ZONE_MODULES = 4;
const INITIAL_LINK: GuestLink = { order_url: null, expires_at: 0, status: "Подключаемся…" };
const UNAVAILABLE_LINK: GuestLink = { order_url: null, expires_at: 0, status: "Запустите агент на клубном ПК" };

function useGuestLink() {
  const [link, setLink] = useState(() => window.spaceArenaGuestLink ?? INITIAL_LINK);
  useEffect(() => {
    function update(next: GuestLink) {
      setLink((previous) =>
        previous.order_url === next.order_url &&
        previous.expires_at === next.expires_at &&
        previous.status === next.status
          ? previous
          : next,
      );
    }

    if (EMBEDDED) {
      function syncFromAgent() {
        if (window.spaceArenaGuestLink) update(window.spaceArenaGuestLink);
      }
      window.addEventListener(LINK_EVENT, syncFromAgent);
      syncFromAgent();
      return () => window.removeEventListener(LINK_EVENT, syncFromAgent);
    }

    const pending = new AbortController();
    let timer: number | undefined;
    let refreshing = false;
    let nextPoll = 0;

    function scheduleRefresh() {
      window.clearTimeout(timer);
      if (document.hidden || refreshing || pending.signal.aborted) return;
      timer = window.setTimeout(refresh, Math.max(0, nextPoll - performance.now()));
    }

    async function refresh() {
      if (document.hidden) return;
      refreshing = true;
      try {
        const response = await fetch("/api/current", { cache: "no-store", signal: pending.signal });
        if (!response.ok) throw new Error("Агент недоступен");
        const next: GuestLink = await response.json();
        if (!pending.signal.aborted) update(next);
      } catch {
        if (!pending.signal.aborted) update(UNAVAILABLE_LINK);
      } finally {
        refreshing = false;
        nextPoll = performance.now() + LINK_POLL_INTERVAL_MS;
        scheduleRefresh();
      }
    }

    scheduleRefresh();
    document.addEventListener("visibilitychange", scheduleRefresh);
    return () => {
      pending.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", scheduleRefresh);
    };
  }, []);

  useEffect(() => {
    if (!link.order_url) return;
    const timer = window.setTimeout(() => {
      setLink((previous) =>
        previous === link ? { ...link, order_url: null, status: "Обновляем QR…" } : previous,
      );
    }, Math.max(0, link.expires_at * 1000 - Date.now()));
    return () => window.clearTimeout(timer);
  }, [link]);

  if (link.order_url && Date.now() >= link.expires_at * 1000) {
    return { ...link, order_url: null, status: "Обновляем QR…" };
  }
  return link;
}

// Фиксированное небо без одинаковых рядов, с разными размерами и яркостью звёзд.
function starCoordinate(index: number, frequency: number) {
  const value = Math.sin((index + 1) * frequency) * 43758.5453;
  return (value - Math.floor(value)) * 100;
}

const stars = Array.from({ length: 112 }, (_, index) => ({
  x: starCoordinate(index, 12.9898),
  y: starCoordinate(index, 78.233),
  size: 0.65 + ((index * 31) % 17) / 10,
  opacity: 0.25 + ((index * 13) % 19) / 30,
}));

function GuestAccess() {
  const guest = useGuestLink();

  function openOrder() {
    if (!guest.order_url || Date.now() >= guest.expires_at * 1000) return;
    void fetch("/api/open-order", { method: "POST", cache: "no-store" });
  }

  return (
    <>
      <div className="guest-access">
        <div className="guest-qr">
          {guest.order_url ? (
            <QRCodeSVG
              value={guest.order_url}
              title="QR-код для заказа"
              size={112}
              level="M"
              marginSize={QR_QUIET_ZONE_MODULES}
            />
          ) : (
            <span>QR<br />недоступен</span>
          )}
        </div>
        <div className="guest-access-text">
          <strong>МЕНЮ И ЗАКАЗ</strong>
          <span>{guest.order_url ? "Наведите камеру или нажмите на баннер" : guest.status}</span>
        </div>
      </div>

      {guest.order_url && (
        <button
          className="order-hitbox"
          type="button"
          onClick={openOrder}
          aria-label="Открыть меню и заказать"
        />
      )}
    </>
  );
}

function App() {
  return (
    <main className="banner" aria-label="Анимированный баннер SPACE ARENA X GULIANI">
      <div className="scene">
        <div className="wake-layer wake-heat" aria-hidden="true" />
        <div className="wake-layer backdrop" aria-hidden="true">
          <div className="sky-glow" />
          <div className="star-field">
            {stars.map((star, index) => (
              <i
                key={index}
                style={{
                  left: `${star.x}%`,
                  top: `${star.y}%`,
                  width: star.size,
                  opacity: star.opacity,
                }}
              />
            ))}
          </div>
          <div className="winter-snow">
            {snowflakes.map((style) => (
              <i key={style.left} style={style} />
            ))}
          </div>
        </div>

        <div className="launch-mark" aria-hidden="true">
          <div className="rocket-body">
            <img className="mark-main" src={`${import.meta.env.BASE_URL}space-mark.png`} alt="" />
            <span className="winter-hat" />
            <div className="exhaust">
              <div className="engine-plume" />
              <div className="engine-core" />
            </div>
          </div>
        </div>

        <section className="final-lockup" aria-label="SPACE ARENA X GULIANI">
          <div className="orbital-halo" aria-hidden="true" />
          <div className="logo-shell">
            <img className="arena-logo" src={`${import.meta.env.BASE_URL}space-arena.png`} alt="SPACE ARENA" />
            <span className="winter-hat" aria-hidden="true" />
          </div>
          <div className="collaboration">
            <span />
            <p>X GULIANI</p>
            <span />
          </div>
        </section>

        <div className="frame-corner frame-corner--tl" />
        <div className="frame-corner frame-corner--tr" />
        <div className="frame-corner frame-corner--bl" />
        <div className="frame-corner frame-corner--br" />

        <GuestAccess />
      </div>
    </main>
  );
}

export default App;
