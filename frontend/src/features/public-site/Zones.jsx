import { useRef, useState } from 'react';
import { Modal } from '../../components/Modal';
import { money } from '../../config/orders';
import { PRICES, TARIFF_DAYS, TARIFF_PERIODS } from './content';
import { AnimatedNumber } from './AnimatedText';
import { images } from './images';
import { ZONES } from './zones';

const tariffs = new Map(PRICES.map((tariff) => [tariff.name, tariff]));

function ZoneGallery({ photos }) {
  const [index, setIndex] = useState(0);
  const [id, caption] = photos[index];
  const count = photos.length;
  const move = (offset) => setIndex((current) => (current + offset + count) % count);

  return (
    <figure className="zone-gallery">
      <img className="zone-gallery-photo" src={images[id]} alt={caption} decoding="async" />
      <figcaption className="zone-gallery-caption">
        <span aria-live="polite">{caption}</span>
        {count > 1 && (
          <div className="zone-gallery-controls">
            <button type="button" onClick={() => move(-1)} aria-label="Предыдущий снимок">
              ←
            </button>
            <span aria-hidden="true">
              {index + 1} / {count}
            </span>
            <button type="button" onClick={() => move(1)} aria-label="Следующий снимок">
              →
            </button>
          </div>
        )}
      </figcaption>
    </figure>
  );
}

function ZoneRates({ tariff }) {
  return (
    <table className="zone-rates">
      <caption>Тарифы зоны</caption>
      <thead>
        <tr>
          <th scope="col">Период</th>
          {Object.values(TARIFF_DAYS).map((day) => (
            <th key={day} scope="col">
              {day}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {TARIFF_PERIODS.map((period, index) => (
          <tr key={period}>
            <th scope="row">{period}</th>
            {Object.keys(TARIFF_DAYS).map((day) => (
              <td key={day}>{<AnimatedNumber value={tariff[day][index]} rubles />}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ZoneDetails({ zone, booking, onClose }) {
  const tariff = tariffs.get(zone.tariff);

  return (
    <Modal title={zone.name} onClose={onClose} className="zone-dialog">
      <div className="zone-dialog-layout">
        <ZoneGallery photos={zone.photos} />
        <div className="zone-dialog-content">
          <div className="zone-meta">
            <span>{zone.floor}</span>
            <span>{zone.capacity}</span>
          </div>
          <p className="zone-description">{zone.description}</p>
          {tariff && (
            <>
              <section className="zone-equipment">
                <h3>Оборудование</h3>
                <p>{tariff.specs}</p>
              </section>
              <ZoneRates tariff={tariff} />
            </>
          )}
          {tariff ? (
            <a
              className="btn zone-action"
              href={booking.href}
              onClick={(event) => {
                onClose();
                booking.onClick(event);
              }}
            >
              Забронировать
            </a>
          ) : (
            <a className="btn zone-action" href={zone.href} onClick={onClose}>
              {zone.action} ↗
            </a>
          )}
        </div>
      </div>
    </Modal>
  );
}

const filters = [
  ['all', 'Все пространства'],
  ['pc', 'Игровые ПК'],
  ['console', 'PlayStation'],
  ['club', 'Лаунж, бар и ресепшен'],
];

function zoneType(zone) {
  if (!zone.tariff) return 'club';
  if (zone.name.startsWith('PlayStation')) return 'console';
  return 'pc';
}

export function Zones({ booking }) {
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState('all');
  const opener = useRef(null);

  function closeDetails() {
    const trigger = opener.current;
    setSelected(null);
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  }

  return (
    <section className="s w" id="zones">
      <div className="zone-intro">
        <h2 className="rv">
          Игровые <span className="gr">зоны</span>
        </h2>
        <div className="zone-filters" role="group" aria-label="Тип пространства">
          {filters.map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="zone-grid" data-filter={filter}>
        {ZONES.map((zone, index) => {
          const [photo, caption] = zone.photos[0];
          const tariff = tariffs.get(zone.tariff);
          const type = zoneType(zone);
          const visible =
            filter === 'all' ||
            filter === type ||
            (filter === 'console' && zone.name === 'Space Room');
          return (
            <article
              key={zone.name}
              className="zone-card rv"
              data-photo-tilt=""
              hidden={!visible}
              style={{ '--d': `${(index % 3) * 0.06}s` }}
            >
              <img
                src={images[`${photo}-thumb`]}
                alt={caption}
                loading="lazy"
                decoding="async"
                draggable={false}
              />
              <div className="zone-card-info">
                <p className="zone-card-meta">
                  {zone.floor} · {zone.capacity}
                </p>
                <h3>{zone.name}</h3>
                <p className="zone-card-spec">{zone.summary}</p>
                {tariff && (
                  <p className="zone-card-price">
                    от <strong>{money(tariff.weekday[0])}</strong> / час
                  </p>
                )}
              </div>
              <button
                className="zone-open"
                type="button"
                aria-haspopup="dialog"
                aria-label={`Подробнее о зоне «${zone.name}»`}
                onClick={(event) => {
                  opener.current = event.currentTarget;
                  setSelected(zone);
                }}
              >
                <span aria-hidden="true">↗</span>
              </button>
            </article>
          );
        })}
      </div>
      {selected && <ZoneDetails zone={selected} booking={booking} onClose={closeDetails} />}
    </section>
  );
}
