import { useEffect, useRef, useState } from 'react';
import { contacts } from './contacts';
import district from '../../assets/ramenki-map.svg?inline';
import { connectYandexMap } from './yandexClubMap';

const { latitude, longitude } = contacts.coordinates;
const club = [latitude, longitude];
const point = `${longitude},${latitude}`;
const widgetUrl = new URL('https://yandex.ru/map-widget/v1/');
widgetUrl.search = new URLSearchParams({
  ll: point,
  pt: `${point},pm2rdm`,
  z: '17',
  l: 'map',
  lang: 'ru_RU',
});

export function ClubMap() {
  const view = useRef(null);
  const controls = useRef(null);
  const [provider, setProvider] = useState(null);

  useEffect(() => {
    const host = view.current;
    let disposed = false;

    async function init() {
      const label = document.createElement('span');
      label.className = 'club-pin-label';
      label.textContent = 'SPACE ARENA';

      const map = await connectYandexMap(host, club, label, () => !disposed).catch(() => null);
      if (disposed) {
        map?.remove();
        return;
      }

      controls.current = map;
      setProvider(map ? 'api' : 'widget');
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void init();
      },
      { rootMargin: '350px' },
    );
    observer.observe(host);
    return () => {
      disposed = true;
      observer.disconnect();
      controls.current?.remove();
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
      >
        {provider === 'widget' && (
          <iframe
            className="map-widget"
            src={widgetUrl.href}
            title="Яндекс Карты — Space Arena, Мичуринский проспект, 27"
          />
        )}
      </div>
      {provider === 'api' && (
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
      )}
    </div>
  );
}
