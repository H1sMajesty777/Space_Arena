import { useState } from 'react';
import { money } from '../../config/orders';
import { PRICES, TARIFF_DAYS, TARIFF_PERIODS } from './content';
import { images } from './images';
import { ZONES } from './zones';

const tariffs = new Map(PRICES.map((tariff) => [tariff.name, tariff]));
const groups = [
  {
    label: 'Игровые ПК',
    zones: ZONES.filter((zone) => zone.tariff && !zone.name.startsWith('PlayStation')),
  },
  {
    label: 'PlayStation',
    zones: ZONES.filter(
      (zone) => zone.name.startsWith('PlayStation') || zone.name === 'Space Room',
    ),
  },
  { label: 'В клубе', zones: ZONES.filter((zone) => !zone.tariff) },
];

function ZoneGallery({ zone }) {
  const [index, setIndex] = useState(0);
  const [photo, caption] = zone.photos[index];
  const count = zone.photos.length;
  const move = (offset) => setIndex((current) => (current + offset + count) % count);

  return (
    <figure className="zone-gallery">
      <img key={photo} src={images[photo]} alt={caption} loading="lazy" decoding="async" />
      {count > 1 && (
        <div className="zone-gallery-controls" role="group" aria-label="Фотографии зоны">
          <button
            type="button"
            className="previous"
            onClick={() => move(-1)}
            aria-label="Предыдущий снимок"
          />
          <span aria-live="polite">
            {index + 1} / {count}
          </span>
          <button type="button" onClick={() => move(1)} aria-label="Следующий снимок" />
        </div>
      )}
      <figcaption className="zone-photo-caption">{caption}</figcaption>
    </figure>
  );
}

function ZoneRates({ tariff }) {
  return (
    <details className="zone-rates">
      <summary>
        Тарифы <strong>от {money(tariff.weekday[0])} / час</strong>
      </summary>
      <table aria-label="Стоимость игры в выбранной зоне">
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
                <td key={day}>{money(tariff[day][index])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function ZoneDetail({ zone, booking }) {
  const tariff = tariffs.get(zone.tariff);

  return (
    <article id="zone-detail" className="zone-detail" aria-labelledby="zone-name">
      <ZoneGallery zone={zone} />
      <div className="zone-copy">
        <p className="zone-meta">
          {zone.floor} <i aria-hidden="true" /> {zone.capacity}
        </p>
        <h3 id="zone-name" aria-live="polite">
          {zone.name}
        </h3>
        <p className="zone-description">{zone.description}</p>
        {tariff && <p className="zone-equipment">{tariff.specs}</p>}
        <div className="zone-actions">
          {tariff && <ZoneRates tariff={tariff} />}
          <a className="zone-action" {...(tariff ? booking : { href: zone.href })}>
            {tariff ? 'Забронировать' : zone.action}
          </a>
        </div>
      </div>
    </article>
  );
}

export function Zones({ booking }) {
  const [group, setGroup] = useState(groups[0]);
  const [zone, setZone] = useState(group.zones[0]);

  function selectGroup(next) {
    setGroup(next);
    if (!next.zones.includes(zone)) setZone(next.zones[0]);
  }

  return (
    <section className="s w" id="zones" aria-labelledby="zones-title">
      <div className="zone-intro">
        <h2 id="zones-title">Игровые зоны</h2>
        <div className="zone-filters" role="group" aria-label="Тип пространства">
          {groups.map((item) => (
            <button
              type="button"
              key={item.label}
              aria-pressed={group === item}
              onClick={() => selectGroup(item)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="zone-catalog">
        <div className="zone-list" role="group" aria-label="Выбор пространства">
          {group.zones.map((item) => {
            const tariff = tariffs.get(item.tariff);
            return (
              <button
                type="button"
                key={item.name}
                aria-pressed={zone === item}
                aria-controls="zone-detail"
                onClick={() => setZone(item)}
              >
                <img src={images[`${item.photos[0][0]}-thumb`]} alt="" loading="lazy" />
                <span>
                  <strong>{item.name}</strong>
                  <small>{tariff ? `от ${money(tariff.weekday[0])} / час` : item.capacity}</small>
                </span>
              </button>
            );
          })}
        </div>
        <ZoneDetail key={zone.name} zone={zone} booking={booking} />
      </div>
    </section>
  );
}
