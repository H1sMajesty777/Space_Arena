import { useState } from 'react';
import { imageSource, isPackshot } from '../api/client';
import { hasOptions, unavailableLabel } from '../config/menu';
import { defaultPackshot, ORDER_SECTIONS, orderSection } from '../config/orderMenu';
import { money } from '../config/orders';

function pickRecommendations(items, rows, failedPhotos) {
  const cartIds = new Set(rows.map(({ item }) => item.id));
  const present = new Set(
    rows
      .filter(({ unavailable }) => !unavailable)
      .map(({ current, item }) => orderSection((current ?? item).category)),
  );
  const missing = ORDER_SECTIONS.map(({ id }) => id).filter((id) => !present.has(id));
  const candidates = [];
  for (const item of items) {
    if (cartIds.has(item.id) || unavailableLabel(item)) continue;
    const section = orderSection(item.category);
    if (missing.length && !missing.includes(section)) continue;
    const photos = [item.image_url, defaultPackshot(item)];
    const photo = photos.find((url) => url && !failedPhotos.includes(url));
    if (photo) candidates.push({ item, photo, section });
  }
  candidates.sort((a, b) => Number(b.item.is_hit) - Number(a.item.is_hit));

  // Give every missing section with a photo one slot before filling the rest.
  const firstInMissing = missing
    .map((id) => candidates.find(({ section }) => section === id))
    .filter(Boolean);
  return [
    ...firstInMissing,
    ...candidates.filter((entry) => !firstInMissing.includes(entry)),
  ].slice(0, 3);
}

export function CheckoutRecommendations({ items, rows, canAdd, onAdd, onDetails }) {
  const [failedPhotos, setFailedPhotos] = useState([]);
  const recommended = pickRecommendations(items, rows, failedPhotos);

  if (!recommended.length) return null;

  return (
    <section
      className="order-panel checkout-recommendations"
      aria-labelledby="checkout-recommendations"
    >
      <h2 id="checkout-recommendations">Не забудьте добавить</h2>
      <ul className="checkout-recommendation-grid">
        {recommended.map(({ item, photo }) => {
          const configurable = hasOptions(item);
          return (
            <li className="checkout-recommendation" key={item.id}>
              <img
                className={isPackshot(photo) ? 'checkout-packshot' : undefined}
                src={imageSource(photo)}
                alt=""
                loading="lazy"
                onError={() => setFailedPhotos((previous) => [...previous, photo])}
              />
              <div>
                <h3>{item.name}</h3>
                <strong>{money(item.price)}</strong>
                <button
                  type="button"
                  className="order-button order-button-secondary"
                  disabled={!canAdd}
                  aria-label={`${configurable ? 'Выбрать' : 'Добавить'} ${item.name}`}
                  onClick={() => (configurable ? onDetails(item) : onAdd(item, 1))}
                >
                  {configurable ? 'Выбрать' : 'Добавить'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
