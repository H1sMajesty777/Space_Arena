import { useEffect, useRef } from 'react';
import { contacts } from './contacts';
import district from '../../assets/ramenki-map.svg?inline';
import buildings from '../../assets/ramenki-buildings.svg?inline';
import { connectYandexMap } from './yandexClubMap';
import 'leaflet/dist/leaflet.css';

const { latitude, longitude } = contacts.coordinates;
const club = [latitude, longitude];

// Georeference the local street plan beneath the online tiles for slow connections.
const planBounds = [
  [latitude - 262 / 139150, longitude - 455 / 78462.5],
  [latitude + 218 / 139150, longitude + 345 / 78462.5],
];

export function ClubMap() {
  const view = useRef(null);
  const controls = useRef(null);
  const attribution = useRef(null);

  useEffect(() => {
    const host = view.current;
    let map;
    let size;
    let disposed = false;

    async function init() {
      const label = document.createElement('span');
      label.className = 'club-pin-label';
      label.textContent = 'SPACE ARENA';
      try {
        const yandex = await connectYandexMap(host, club, label, () => !disposed);
        if (yandex) {
          map = yandex;
          controls.current = yandex;
          attribution.current.hidden = true;
          return;
        }
      } catch {
        if (disposed) return;
        label.classList.remove('yandex-pin');
      }

      const L = await import('leaflet');
      if (disposed) return;
      map = L.map(host, {
        scrollWheelZoom: false,
        zoomControl: false,
        attributionControl: false,
        minZoom: 12,
        maxZoom: 19,
      });
      const centerClub = () => {
        const wide = host.clientWidth > 700;
        const center = map.project(club, 17).subtract([wide ? host.clientWidth * 0.12 : 0, 0]);
        map.setView(map.unproject(center, 17), 17, { animate: false });
      };
      controls.current = {
        recenter: centerClub,
        zoom: (step) => map.setZoom(map.getZoom() + step),
      };
      centerClub();
      L.imageOverlay(district, planBounds, { pane: 'tilePane', zIndex: 0 }).addTo(map);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        className: 'district-tiles',
        maxZoom: 19,
        zIndex: 1,
      }).addTo(map);
      const buildingsLayer = L.imageOverlay(buildings, [
        [55.695, 37.493],
        [55.7002, 37.5075],
      ]);
      const syncBuildings = () => {
        if (map.getZoom() >= 16) buildingsLayer.addTo(map);
        else buildingsLayer.remove();
      };
      map.on('zoomend', syncBuildings);
      syncBuildings();
      L.marker(club, {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: 'club-pin',
          html: label,
          iconSize: [115, 30],
          iconAnchor: [14, 15],
        }),
      }).addTo(map);
      let wide = host.clientWidth > 700;
      size = new ResizeObserver(() => {
        map.invalidateSize({ pan: false });
        const nextWide = host.clientWidth > 700;
        if (wide !== nextWide) {
          wide = nextWide;
          centerClub();
        }
      });
      size.observe(host);
      attribution.current.hidden = false;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void init().catch(() => {
          host.dataset.offline = 'true';
        });
      },
      { rootMargin: '350px' },
    );
    observer.observe(host);
    return () => {
      disposed = true;
      observer.disconnect();
      size?.disconnect();
      map?.remove();
      controls.current = null;
    };
  }, []);

  return (
    <div className="district-map">
      <div
        className="map-surface"
        ref={view}
        role="region"
        aria-label="Интерактивная карта Space Arena, Москва"
        style={{ '--local-plan': `url("${district}")` }}
      />
      <div className="map-buttons" role="group" aria-label="Управление картой">
        <button type="button" onClick={() => controls.current?.zoom(1)} aria-label="Приблизить">
          +
        </button>
        <button type="button" onClick={() => controls.current?.zoom(-1)} aria-label="Отдалить">
          −
        </button>
        <button
          className="map-locate"
          type="button"
          onClick={() => controls.current?.recenter()}
          aria-label="Показать клуб на карте"
        >
          ◎
        </button>
      </div>
      <a
        ref={attribution}
        className="map-credit"
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noopener"
        hidden
      >
        © OpenStreetMap contributors
      </a>
    </div>
  );
}
