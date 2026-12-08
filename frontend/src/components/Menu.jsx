import { usePhotoTilt } from '../hooks/usePhotoTilt';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { imageSource, isPackshot } from '../api/client';
import { MAX_QUANTITY_PER_VARIANT, money } from '../config/orders';
import { hasOptions, unavailableLabel } from '../config/menu';
import { categoryRank, orderSection, ORDER_SECTIONS } from '../config/orderMenu';
import { ItemOptionsForm } from './ItemChoices';

function ItemAction({
  item,
  value,
  onChange,
  onChoose,
  expanded,
  optionsId,
  enabled,
  busy,
  sectionClosed,
}) {
  const unavailable = unavailableLabel(item);
  if (unavailable) return sectionClosed ? null : <span className="menu-status">{unavailable}</span>;
  if (!enabled) return null;
  if (hasOptions(item)) {
    return (
      <button
        type="button"
        className="order-button order-button-secondary choose-item menu-action-cut"
        disabled={busy}
        onClick={onChoose}
        aria-expanded={expanded}
        aria-controls={optionsId}
        aria-label={`Настроить: ${item.name}`}
      >
        Выбрать
      </button>
    );
  }
  return (
    <div className={`quantity menu-quantity${value > 0 ? ' has-value' : ''}`}>
      {value > 0 && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => onChange(item, -1)}
            aria-label={`Уменьшить: ${item.name}`}
            className="quantity-minus"
          />
          <output aria-label="В корзине">
            <span className="menu-cart-count" key={value}>
              {value}
            </span>
          </output>
        </>
      )}
      <button
        type="button"
        className="quantity-plus menu-action-cut"
        disabled={busy || value >= MAX_QUANTITY_PER_VARIANT}
        onClick={() => onChange(item, 1)}
        aria-label={`Добавить: ${item.name}`}
      >
        <span className="menu-add-icon" aria-hidden="true" />
      </button>
    </div>
  );
}

function MenuRow({ item, value = 0, onChange, onDetails, onSave, enabled, busy, sectionClosed }) {
  const unavailable = unavailableLabel(item);
  const photo = item.image_url;
  const hit = Boolean(item.is_hit && photo);
  const [expanded, setExpanded] = useState(false);
  const optionsId = useId();
  return (
    <li className="order-menu-row" data-hit={hit || undefined}>
      <div className="order-menu-name">
        {isPackshot(photo) && (
          <button
            type="button"
            className="order-menu-packshot"
            onClick={() => onDetails(item)}
            aria-label={`Фото: ${item.name}`}
          >
            <img src={imageSource(photo)} alt="" width="48" height="48" loading="lazy" />
          </button>
        )}
        <div>
          <b>
            <button
              type="button"
              className="name-button"
              aria-label={[item.name, hit && 'Хит', unavailable].filter(Boolean).join(' · ')}
              onClick={() => onDetails(item)}
            >
              {item.name}
            </button>
          </b>
          {item.description && <small>{item.description}</small>}
        </div>
      </div>
      <span className="order-menu-leader" aria-hidden="true">
        {hit && <span className="order-menu-hit-badge">Хит</span>}
      </span>
      <strong>{money(item.price)}</strong>
      <div className="order-menu-action">
        <ItemAction
          {...{ item, value, onChange, enabled, busy, sectionClosed }}
          onChoose={photo ? () => onDetails(item) : () => setExpanded(!expanded)}
          expanded={photo ? undefined : expanded}
          optionsId={photo ? undefined : optionsId}
        />
      </div>
      {!photo && hasOptions(item) && (
        <div id={optionsId} className="inline-options" hidden={!expanded || Boolean(unavailable)}>
          {expanded && !unavailable && (
            <ItemOptionsForm
              key={JSON.stringify([item.removable_ingredients, item.temperature_options])}
              item={item}
              enabled={enabled && !busy}
              onClose={() => setExpanded(false)}
              onSave={onSave}
            />
          )}
        </div>
      )}
    </li>
  );
}

function HitPhotos({ hits, onDetails }) {
  return (
    <div className="order-hit-photos" role="group" aria-label="Хиты раздела">
      {hits.map((item, index) => (
        <button
          key={item.id}
          type="button"
          className="order-hit-photo"
          data-photo-tilt=""
          style={{ '--photo-delay': `${Math.min(index, 4) * 70}ms` }}
          onClick={() => onDetails(item)}
          aria-label={`Подробнее: ${item.name} · Хит`}
        >
          <img src={imageSource(item.image_url)} alt="" loading="lazy" />
          <span className="order-hit-badge">✦ Хит</span>
          <span className="order-hit-caption">
            {item.name} · {money(item.price)}
          </span>
        </button>
      ))}
    </div>
  );
}

const normalize = (value) => value.toLocaleLowerCase('ru').replaceAll('ё', 'е');
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const ENERGY_DRINKS = 'Энергетики';

export function Menu({ items, cart, onChange, onDetails, onSave, enabled, busy, ready }) {
  const catalog = useRef(null);
  const toolbar = useRef(null);
  const searchInput = useRef(null);
  const filterChanged = useRef(false);
  const sectionAnimation = useRef(null);
  usePhotoTilt(catalog);
  const [search, setSearch] = useState('');
  const [onlyAllDay, setOnlyAllDay] = useState(false);
  const [onlyAvailable, setOnlyAvailable] = useState(true);

  const sections = items.some((item) => orderSection(item.category) === 'other')
    ? [...ORDER_SECTIONS, { id: 'other', title: 'Другие позиции' }]
    : ORDER_SECTIONS;
  const query = normalize(search.trim());
  const groups = new Map();
  for (const item of items) {
    if (onlyAllDay && !item.all_day) continue;
    if (onlyAvailable && unavailableLabel(item)) continue;
    if (
      query &&
      !normalize(`${item.name} ${item.description || ''} ${item.category}`).includes(query)
    )
      continue;
    if (!groups.has(item.category)) groups.set(item.category, []);
    groups.get(item.category).push(item);
  }

  const categories = [...groups.keys()].sort((a, b) => categoryRank(a) - categoryRank(b));
  const categoryKey = JSON.stringify(categories);
  const shownSections = sections
    .map((entry) => ({
      ...entry,
      categories: categories.filter((category) => orderSection(category) === entry.id),
    }))
    .filter(
      (section) =>
        section.categories.length || (ready && categories.length && section.id !== 'other'),
    );
  const hitKey = [...groups.values()]
    .flatMap((group) =>
      group.filter((item) => item.is_hit && item.image_url).map((item) => item.id),
    )
    .join(',');

  function toolbarBottom() {
    const headerBottom = document.querySelector('.order-header').getBoundingClientRect().bottom;
    const toolbarHeight =
      getComputedStyle(toolbar.current).position === 'sticky' ? toolbar.current.offsetHeight : 0;
    return headerBottom + toolbarHeight;
  }

  function resetResultsPosition() {
    const offset = catalog.current.getBoundingClientRect().top - toolbarBottom();
    if (offset < 0) window.scrollBy({ top: offset, behavior: 'instant' });
  }

  function changeSearch(value) {
    setSearch(value);
    resetResultsPosition();
  }

  function toggleFilter(setFilter) {
    filterChanged.current = true;
    setFilter((checked) => !checked);
    resetResultsPosition();
  }

  function goToSection(id) {
    const section = document.getElementById(`order-section-${id}`);
    if (!section) return;
    const offset = section.getBoundingClientRect().top - toolbarBottom() - 12;
    section.focus({ preventScroll: true });
    const reduced = matchMedia(REDUCED_MOTION).matches;
    const nearby = Math.abs(offset) < window.innerHeight;
    window.scrollBy({ top: offset, behavior: !reduced && nearby ? 'smooth' : 'instant' });

    sectionAnimation.current?.cancel();
    if (reduced) return;
    sectionAnimation.current = section.querySelector('.order-catalog-title').animate?.(
      [
        { opacity: 0.55, translate: '0 10px' },
        { opacity: 1, translate: '0 0' },
      ],
      { duration: 360, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
  }

  useLayoutEffect(() => {
    if (!filterChanged.current) return;
    filterChanged.current = false;
    if (matchMedia(REDUCED_MOTION).matches || !Element.prototype.animate) return;

    const visibleTop = toolbarBottom();
    const dock = document.querySelector('.order-dock');
    const visibleBottom = dock?.offsetHeight
      ? dock.getBoundingClientRect().top
      : window.innerHeight;
    const rows = [
      ...catalog.current.querySelectorAll('.order-menu-row, .order-section-empty, .order-empty'),
    ];
    const animations = rows
      .filter((row) => {
        const { top, bottom } = row.getBoundingClientRect();
        return bottom > visibleTop && top < visibleBottom;
      })
      .slice(0, 8)
      .map((row, index) =>
        row.animate(
          [
            { opacity: 0.52, translate: `${index % 2 ? 14 : -14}px 9px` },
            { opacity: 1, translate: '0 0' },
          ],
          {
            duration: 280,
            delay: index * 18,
            easing: 'cubic-bezier(.2,.8,.2,1)',
            fill: 'backwards',
          },
        ),
      );
    return () => animations.forEach((animation) => animation.cancel());
  }, [onlyAvailable, onlyAllDay]);

  useEffect(() => {
    if (!('IntersectionObserver' in window) || matchMedia(REDUCED_MOTION).matches) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (target.hasAttribute('data-hit')) {
            target.classList.toggle('order-hit-in-view', isIntersecting);
            continue;
          }
          if (!isIntersecting) continue;
          target.classList.add('menu-category-arrived', 'photos-arrived');
          observer.unobserve(target);
        }
      },
      { threshold: 0 },
    );
    catalog.current
      .querySelectorAll('[data-category], [data-hit], .order-hit-photos')
      .forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [categoryKey, hitKey]);

  function openItem(item) {
    onDetails(
      item,
      groups.get(item.category).map((entry) => entry.id),
    );
  }

  function renderCategory(category) {
    const group = groups.get(category);
    const hits = group.filter((item) => item.is_hit && item.image_url);
    const sectionClosed = group.every((item) => item.unavailable_reason === 'kitchen_closed');
    return (
      <section
        className="mc order-menu-section"
        data-category={category}
        key={category}
        id={`order-category-${category}`}
        aria-labelledby={`order-category-heading-${category}`}
      >
        <div className="ms gl order-menu-panel">
          <header className="mh2">
            <h3 id={`order-category-heading-${category}`}>{category}</h3>
            {group.every((item) => item.all_day) && <em>24/7</em>}
            {sectionClosed && <span className="order-section-closed">Кухня закрыта</span>}
          </header>
          <ul>
            {group.map((item) => (
              <MenuRow
                key={item.id}
                item={item}
                value={cart[item.id]?.quantity}
                onDetails={openItem}
                {...{ onChange, onSave, enabled, busy, sectionClosed }}
              />
            ))}
          </ul>
        </div>
        {hits.length > 0 && <HitPhotos hits={hits} onDetails={openItem} />}
      </section>
    );
  }

  return (
    <div id="order-menu" tabIndex={-1} className="order-menu-shell">
      <div className="bar order-toolbar" ref={toolbar}>
        <div className="w order-search-controls">
          <div className="order-search-field" role="search" aria-label="Меню">
            <span className="order-search-icon" aria-hidden="true" />
            <input
              ref={searchInput}
              type="search"
              value={search}
              onChange={(event) => changeSearch(event.target.value)}
              placeholder="Поиск по меню"
              aria-label="Поиск по меню"
            />
            {search && (
              <button
                type="button"
                className="order-search-clear"
                aria-label="Очистить поиск"
                onClick={() => {
                  changeSearch('');
                  searchInput.current.focus({ preventScroll: true });
                }}
              >
                ×
              </button>
            )}
          </div>
          <div className="order-menu-filters" role="group" aria-label="Фильтры меню">
            <button
              type="button"
              aria-pressed={onlyAvailable}
              onClick={() => toggleFilter(setOnlyAvailable)}
            >
              Доступно сейчас
            </button>
            <button
              type="button"
              aria-pressed={onlyAllDay}
              onClick={() => toggleFilter(setOnlyAllDay)}
            >
              24/7
            </button>
          </div>
          {ready && categories.length > 0 && (
            <nav className="order-section-links" aria-label="Разделы меню">
              {ORDER_SECTIONS.map(({ id, title }) => (
                <button key={id} type="button" onClick={() => goToSection(id)}>
                  {title}
                </button>
              ))}
            </nav>
          )}
        </div>
      </div>
      <div className="w order-catalog" ref={catalog}>
        {shownSections.map(({ id, title, categories }) => (
          <section
            className="order-catalog-group"
            id={`order-section-${id}`}
            aria-labelledby={`order-section-heading-${id}`}
            tabIndex={-1}
            key={id}
          >
            <h2 className="order-catalog-title" id={`order-section-heading-${id}`}>
              {title}
            </h2>
            {!categories.length && (
              <p className="order-section-empty">Нет позиций по текущему поиску и фильтрам.</p>
            )}
            <div
              className={`mg order-menu-columns${id === 'club-drinks' ? ' order-drink-columns' : ''}`}
              hidden={!categories.length}
            >
              {id === 'club-drinks' ? (
                <>
                  <div className="order-drink-column">
                    {categories
                      .filter((category) => category !== ENERGY_DRINKS)
                      .map(renderCategory)}
                  </div>
                  <div className="order-drink-column">
                    {categories.includes(ENERGY_DRINKS) && renderCategory(ENERGY_DRINKS)}
                  </div>
                </>
              ) : (
                categories.map(renderCategory)
              )}
            </div>
          </section>
        ))}
        {ready && !categories.length && (
          <div className="order-panel order-empty">
            <h2>Ничего не найдено</h2>
            <p>Измените запрос или сбросьте фильтры.</p>
            <button
              type="button"
              className="order-button order-button-secondary"
              onClick={() => {
                setSearch('');
                setOnlyAllDay(false);
                setOnlyAvailable(false);
                resetResultsPosition();
              }}
            >
              Сбросить поиск и фильтры
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
