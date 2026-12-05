import { useRef, useState } from 'react';
import { imageSource } from '../../api/client';
import { money } from '../../config/orders';
import { hasOptions, KITCHEN_HOURS } from '../../config/menu';
import { Modal } from '../Modal';

const normalize = (text) => text.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');

export function Catalog({ items, loadFailed, api, onAdd, onEdit, onItemChanged, onReload }) {
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [schedule, setSchedule] = useState('');
  const [changes, setChanges] = useState({});
  const [notice, setNotice] = useState('');
  const [archive, setArchive] = useState(null);
  const statusFilters = useRef(null);

  const catalog = items ?? [];
  const stopped = catalog.filter((item) => !item.is_available).length;
  const statuses = [
    { value: 'all', label: 'Все', count: catalog.length },
    { value: 'available', label: 'В меню', count: catalog.length - stopped },
    { value: 'stopped', label: 'В стоп-листе', count: stopped },
  ];
  const categories = [...new Set(catalog.map((item) => item.category))];
  if (category && !categories.includes(category)) categories.push(category);

  const query = normalize(search);
  const hasFilters = Boolean(search || category || schedule);
  const visible = catalog.filter(
    (item) =>
      (status === 'all' || item.is_available === (status === 'available')) &&
      (!category || item.category === category) &&
      (!schedule || item.all_day === (schedule === 'all_day')) &&
      normalize(`${item.name} ${item.category}`).includes(query),
  );
  const groups = new Map();
  for (const item of visible) {
    if (!groups.has(item.category)) groups.set(item.category, []);
    groups.get(item.category).push(item);
  }
  const emptyMessage = !catalog.length
    ? 'В меню пока нет позиций.'
    : hasFilters
      ? 'По этим фильтрам позиций нет.'
      : status === 'stopped'
        ? 'Стоп-лист пуст.'
        : 'Все позиции сейчас в стоп-листе.';

  function resetFilters() {
    setStatus('all');
    setSearch('');
    setCategory('');
    setSchedule('');
  }

  async function toggle(item, button) {
    if (changes[item.id]?.pending) return;
    setChanges((current) => ({ ...current, [item.id]: { pending: true } }));
    setNotice('');
    try {
      const saved = await api(`/api/admin/menu/${item.id}/availability`, {
        method: 'PATCH',
        body: { is_available: !item.is_available },
      });
      if (status !== 'all' && button.matches(':focus-visible')) {
        const actions = [
          ...button.closest('.catalog-list').querySelectorAll('.catalog-availability'),
        ];
        const index = actions.indexOf(button);
        const next = actions[index + 1] ?? actions[index - 1];
        (next ?? statusFilters.current.querySelector('[aria-pressed="true"]')).focus();
      }
      onItemChanged(item.id, saved);
      setNotice(`«${saved.name}» теперь ${saved.is_available ? 'в меню' : 'в стоп-листе'}.`);
      setChanges((current) => ({ ...current, [item.id]: undefined }));
    } catch (issue) {
      setChanges((current) => ({ ...current, [item.id]: { error: issue.message } }));
    }
  }

  async function archiveItem() {
    const { item } = archive;
    setArchive({ item, saving: true });
    setNotice('');
    try {
      await api(`/api/admin/menu/${item.id}`, { method: 'DELETE' });
      onItemChanged(item.id, null);
      setArchive(null);
      setNotice(`«${item.name}» в архиве.`);
    } catch (issue) {
      setArchive({ item, error: issue.message });
    }
  }

  return (
    <section className="catalog" aria-labelledby="catalog-heading">
      <header className="catalog-header">
        <h2 id="catalog-heading">Позиции меню</h2>
        <button type="button" className="btn s" onClick={onAdd}>
          + Добавить позицию
        </button>
      </header>
      <div className="catalog-toolbar">
        <div
          className="catalog-status-filters"
          role="group"
          aria-label="Статус позиции"
          ref={statusFilters}
        >
          {statuses.map(({ value, label, count }) => (
            <button
              type="button"
              key={value}
              aria-pressed={status === value}
              onClick={() => setStatus(value)}
            >
              {label}
              {items && <span>{count}</span>}
            </button>
          ))}
        </div>
        <div className="catalog-fields">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Название или категория"
            aria-label="Поиск по названию или категории"
          />
          <select
            aria-label="Категория"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            <option value="">Все категории</option>
            {categories.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="Расписание"
            value={schedule}
            onChange={(event) => setSchedule(event.target.value)}
          >
            <option value="">Все часы</option>
            <option value="all_day">24/7</option>
            <option value="kitchen">Кухня Guliani</option>
          </select>
        </div>
        <div className="catalog-summary">
          {items && (
            <span className="muted">
              Показано {visible.length} из {catalog.length}
            </span>
          )}
          {hasFilters && (
            <button type="button" className="quiet-button" onClick={resetFilters}>
              Сбросить фильтры
            </button>
          )}
          <p className="catalog-notice" role="status">
            {notice}
          </p>
        </div>
      </div>
      {items === null ? (
        <div className="empty-state">
          {loadFailed ? (
            <button type="button" className="quiet-button" onClick={onReload}>
              Повторить загрузку позиций
            </button>
          ) : (
            <p role="status">Загружаем позиции…</p>
          )}
        </div>
      ) : visible.length === 0 ? (
        <p className="empty-state">{emptyMessage}</p>
      ) : (
        <div className="catalog-list">
          {[...groups].map(([name, group]) => (
            <section className="catalog-group" key={name}>
              <h3>
                {name} <span>{group.length}</span>
              </h3>
              {group.map((item) => (
                <CatalogRow
                  key={item.id}
                  item={item}
                  change={changes[item.id]}
                  onToggle={toggle}
                  onEdit={onEdit}
                  onArchive={(selected) => setArchive({ item: selected })}
                />
              ))}
            </section>
          ))}
        </div>
      )}
      {archive && (
        <Modal title="Убрать позицию из меню?" onClose={() => !archive.saving && setArchive(null)}>
          <div className="club-form">
            <p>
              «{archive.item.name}» будет скрыта из меню. В прошлых заказах она сохранится. Для
              временной недоступности используйте стоп-лист.
            </p>
            {archive.error && (
              <p className="form-error" role="alert">
                {archive.error}
              </p>
            )}
            <button type="button" className="btn" disabled={archive.saving} onClick={archiveItem}>
              {archive.saving ? 'Убираем…' : 'Убрать в архив'}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function CatalogRow({ item, change, onToggle, onEdit, onArchive }) {
  const nameId = `catalog-name-${item.id}`;
  const status = item.is_available ? 'available' : 'stopped';
  return (
    <article className="catalog-item" data-status={status} aria-labelledby={nameId}>
      <button
        type="button"
        className="catalog-photo"
        onClick={() => onEdit(item)}
        disabled={change?.pending}
        aria-label={`Изменить фото: ${item.name}`}
      >
        {item.image_url ? (
          <img src={imageSource(item.image_url)} alt="" loading="lazy" />
        ) : (
          <span>+ фото</span>
        )}
      </button>
      <div className="catalog-title">
        <div className="catalog-name">
          <h4 id={nameId}>{item.name}</h4>
          <span className="catalog-badge">{item.is_available ? 'В меню' : 'В стоп-листе'}</span>
        </div>
        <div className="catalog-meta">
          <span>{money(item.price)}</span>
          <span>{item.all_day ? '24/7' : KITCHEN_HOURS}</span>
          {item.is_hit && <b className="catalog-hit-label">✦ Хит</b>}
          {hasOptions(item) && <span>Есть настройки для гостя</span>}
        </div>
      </div>
      <div className="catalog-actions">
        <button
          type="button"
          className="catalog-availability"
          aria-describedby={nameId}
          aria-disabled={change?.pending || undefined}
          onClick={(event) => onToggle(item, event.currentTarget)}
        >
          {change?.pending ? 'Сохраняем…' : item.is_available ? 'В стоп-лист' : 'Вернуть в меню'}
        </button>
        <div className="catalog-secondary">
          <button
            type="button"
            className="quiet-button"
            aria-describedby={nameId}
            disabled={change?.pending}
            onClick={() => onEdit(item)}
          >
            Изменить
          </button>
          <button
            type="button"
            className="quiet-button"
            aria-describedby={nameId}
            disabled={change?.pending}
            onClick={() => onArchive(item)}
          >
            В архив
          </button>
        </div>
      </div>
      {change?.error && (
        <p className="form-error catalog-error" role="alert">
          Не удалось изменить статус. {change.error}
        </p>
      )}
    </article>
  );
}
