import { useCallback, useRef, useState } from 'react';
import { placeName, tableRooms } from '../../config/floor';
import { BAR_REFRESH_MS } from '../../config/orders';
import { usePolling } from '../../hooks/usePolling';
import { Modal } from '../Modal';
import { BannerReports } from './BannerReports';
import { EnrollmentCodes } from './EnrollmentCodes';

const otherRoom = 'Вне схемы';
const rooms = [...new Set(tableRooms.values()), otherRoom];
const statuses = {
  missing: 'Не добавлен',
  empty: 'Без ПК',
  waiting: 'Ожидает подключения',
  ready: 'ПК подключался',
  disabled: 'Отключён',
};

function placeStatus(table, pcs) {
  if (!table) return 'missing';
  if (!table.active) return 'disabled';
  if (!pcs.length) return 'empty';
  if (pcs.some((pc) => pc.active && pc.last_seen)) return 'ready';
  return pcs.some((pc) => pc.active) ? 'waiting' : 'disabled';
}

function parseNumbers(value) {
  const numbers = new Set();
  for (const part of value
    .trim()
    .replace(/\s*[-–—]\s*/g, '-')
    .split(/[\s,;]+/)) {
    const match = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!match) throw new Error('Введите номера через запятую или диапазон, например 1–12, 25.');
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || last > 500 || first > last)
      throw new Error('Введите номера от 1 до 500 и укажите диапазоны по возрастанию.');
    for (let number = first; number <= last; number++) numbers.add(number);
  }
  return [...numbers];
}

export function TableAccess({ api, visible }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [codes, setCodes] = useState([]);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [extraNumbers, setExtraNumbers] = useState([]);
  const [query, setQuery] = useState('');
  const [room, setRoom] = useState('');
  const [status, setStatus] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [codesOpen, setCodesOpen] = useState(false);
  const [reportsOpen, setReportsOpen] = useState(false);
  const refreshAttempt = useRef(0);

  const refresh = useCallback(async () => {
    if (!visible) return;
    const attempt = ++refreshAttempt.current;
    try {
      const current = await api('/api/admin/access');
      if (attempt !== refreshAttempt.current) return;
      setData(current);
      setLoadError('');
    } catch (issue) {
      if (attempt === refreshAttempt.current) setLoadError(issue.message);
    }
  }, [api, visible]);
  usePolling(refresh, BAR_REFRESH_MS);

  const tables = new Map(data?.tables.map((table) => [table.number, table]));
  const pcsByTable = new Map();
  for (const pc of data?.pcs ?? []) {
    if (!pcsByTable.has(pc.table_id)) pcsByTable.set(pc.table_id, []);
    pcsByTable.get(pc.table_id).push(pc);
  }
  const numbers = new Set([...tableRooms.keys(), ...tables.keys(), ...extraNumbers]);
  const places = [...numbers]
    .sort((a, b) => a - b)
    .map((number) => {
      const table = tables.get(number);
      const pcs = pcsByTable.get(table?.id) ?? [];
      return {
        number,
        table,
        pcs,
        name: placeName(number),
        room: tableRooms.get(number) ?? otherRoom,
        status: placeStatus(table, pcs),
        canSetUp: !table || (table.active && !pcs.length),
      };
    });
  const eligible = places.filter((place) => place.canSetUp);
  const chosen = eligible.filter((place) => selected.has(place.number));
  const newCount = chosen.filter((place) => !place.table).length;
  const search = query.trim().toLowerCase();
  const shown = places.filter(
    (place) =>
      (!room || place.room === room) &&
      (!status || place.status === status) &&
      (!search ||
        String(place.number) === search ||
        place.name.toLowerCase().includes(search) ||
        place.pcs.some((pc) => pc.name.toLowerCase().includes(search))),
  );
  const shownEligible = shown.filter((place) => place.canSetUp);
  const editingPlace = places.find((place) => place.number === expanded);
  const allShownSelected =
    shownEligible.length > 0 && shownEligible.every((place) => selected.has(place.number));

  function choosePlaces(numbersToChange, checked) {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const number of numbersToChange) {
        if (checked) next.add(number);
        else next.delete(number);
      }
      return next;
    });
  }

  function addNumbers(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setError('');
    setNotice('');
    try {
      const entered = parseNumbers(new FormData(form).get('numbers'));
      const selectable = entered.filter(
        (number) => !tables.has(number) || eligible.some((place) => place.number === number),
      );
      if (!selectable.length) throw new Error('У этих мест уже есть ПК или они отключены.');
      setExtraNumbers((previous) => [...new Set([...previous, ...selectable])]);
      choosePlaces(selectable, true);
      setQuery('');
      setRoom('');
      setStatus('');
      setRangeOpen(false);
      form.reset();
      const skipped = entered.length - selectable.length;
      setNotice(
        `Выбрано по номерам: ${selectable.length}.${skipped ? ` Пропущено: ${skipped}.` : ''}`,
      );
    } catch (issue) {
      setError(issue.message);
    }
  }

  function showCodes(entries) {
    if (!entries.length) return;
    const issued = new Set(entries.map((entry) => entry.pc_id));
    setCodes((previous) => [...previous.filter((entry) => !issued.has(entry.pc_id)), ...entries]);
    setCodesOpen(true);
  }

  async function change(path, method, body, onSuccess) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      onSuccess?.(await api(path, { method, body }));
      await refresh();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  function setup(enrollPcs) {
    const targets = enrollPcs ? chosen : chosen.filter((place) => !place.table);
    change(
      '/api/admin/tables/setup',
      'POST',
      {
        places: targets.map(({ number, name }) => ({ number, pc_name: name })),
        enroll_pcs: enrollPcs,
      },
      ({ created_numbers, enrollments, skipped_numbers }) => {
        choosePlaces(
          targets.map((place) => place.number),
          false,
        );
        showCodes(enrollments);
        const parts = [`Добавлено мест: ${created_numbers.length}`];
        if (enrollPcs) parts.push(`Выпущено кодов: ${enrollments.length}`);
        if (skipped_numbers.length) parts.push(`Пропущено мест: ${skipped_numbers.length}`);
        setNotice(parts.join(' · '));
      },
    );
  }

  return (
    <section className="table-access club-form" aria-labelledby="table-access-title">
      <h2 id="table-access-title">Места и компьютеры</h2>
      {visible && reportsOpen && data && (
        <BannerReports places={places} loadError={loadError} onClose={() => setReportsOpen(false)} />
      )}
      <EnrollmentCodes
        codes={codes}
        setCodes={setCodes}
        open={visible && codesOpen}
        onClose={() => setCodesOpen(false)}
      />
      {!data && !loadError && (
        <p className="muted" role="status">
          Загружаем места…
        </p>
      )}
      {!data && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}
      {data && (
        <>
          <div className="table-access-tools">
            <div className="table-access-filters">
              <input
                type="search"
                aria-label="Поиск"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Номер, место или ПК"
              />
              <select
                aria-label="Зал"
                value={room}
                onChange={(event) => setRoom(event.target.value)}
              >
                <option value="">Все залы</option>
                {rooms.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <select
                aria-label="Статус"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="">Все статусы</option>
                {Object.entries(statuses).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="table-access-button"
                aria-expanded={rangeOpen}
                onClick={() => setRangeOpen(!rangeOpen)}
              >
                По номерам
              </button>
              <button type="button" className="table-access-button" onClick={() => setReportsOpen(true)}>
                Обновления баннеров
              </button>
            </div>
            {rangeOpen && (
              <form className="table-access-numbers" onSubmit={addNumbers}>
                <label>
                  Номера мест в системе
                  <input
                    name="numbers"
                    placeholder="Например, 1–12, 25"
                    maxLength="2400"
                    required
                  />
                </label>
                <button type="submit" className="table-access-button" disabled={busy}>
                  Выбрать номера
                </button>
              </form>
            )}
            {((error && !editingPlace) || loadError) && (
              <p className="form-error" role="alert">
                {(editingPlace ? '' : error) || loadError}
              </p>
            )}
            {notice && (
              <p className="table-access-notice" role="status">
                {notice}
              </p>
            )}
          </div>
          {shown.length ? (
            <ul className="table-access-list" aria-label="Список мест">
              {shown.map((place) => (
                <li className="table-access-place" key={place.number}>
                  <label className="table-access-name">
                    <input
                      type="checkbox"
                      checked={place.canSetUp && selected.has(place.number)}
                      disabled={busy || !place.canSetUp}
                      onChange={(event) => choosePlaces([place.number], event.target.checked)}
                    />
                    <span>
                      <strong>{place.name}</strong>
                      <small title={place.room}>
                        {place.room}
                        {place.name !== `Стол ${place.number}` && ` · № ${place.number}`}
                      </small>
                    </span>
                  </label>
                  <span className="table-access-status" data-status={place.status}>
                    {statuses[place.status]}
                  </span>
                  {place.table && (
                    <button
                      type="button"
                      className="table-access-settings"
                      aria-label={`Настройки · ${place.name}`}
                      title="Настройки места"
                      onClick={() => {
                        setError('');
                        setExpanded(place.number);
                      }}
                    >
                      ⋯
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty-state">Места не найдены.</p>
          )}
          <div className="table-access-actions">
            <button
              type="button"
              className="table-access-button"
              disabled={busy || !shownEligible.length}
              onClick={() =>
                choosePlaces(
                  shownEligible.map((place) => place.number),
                  !allShownSelected,
                )
              }
            >
              {allShownSelected ? 'Снять выбор' : 'Выбрать все'}
            </button>
            <span className="muted" role="status">
              Выбрано: {chosen.length}
            </span>
            {chosen.length > 0 && (
              <button
                type="button"
                className="quiet-button"
                disabled={busy}
                onClick={() => setSelected(new Set())}
              >
                Сбросить
              </button>
            )}
            <div className="table-access-submit">
              {codes.length > 0 && (
                <button
                  type="button"
                  className="table-access-button"
                  onClick={() => setCodesOpen(true)}
                >
                  Коды ({codes.length})
                </button>
              )}
              {newCount > 0 && (
                <button
                  type="button"
                  className="table-access-button"
                  disabled={busy}
                  onClick={() => setup(false)}
                >
                  Без кодов
                </button>
              )}
              {chosen.length > 0 && (
                <button type="button" className="btn s" disabled={busy} onClick={() => setup(true)}>
                  {busy ? 'Сохраняем…' : newCount ? 'Добавить и выпустить коды' : 'Выпустить коды'}
                </button>
              )}
            </div>
          </div>
        </>
      )}
      {visible && editingPlace?.table && (
        <Modal
          title={editingPlace.name}
          onClose={() => {
            setExpanded(null);
            setError('');
          }}
        >
          <div className="table-access-details club-form">
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button
              type="button"
              className="quiet-button"
              disabled={busy}
              onClick={() =>
                change(`/api/admin/tables/${editingPlace.table.id}/active`, 'PATCH', {
                  active: !editingPlace.table.active,
                })
              }
            >
              {editingPlace.table.active ? 'Отключить место' : 'Включить место'}
            </button>
            {editingPlace.pcs.map((pc) => (
              <div className="table-access-device" key={pc.id}>
                <div>
                  <strong>{pc.name}</strong>
                  <small>
                    {!pc.active && 'ПК отключён · '}
                    {pc.last_seen
                      ? `Последняя связь: ${new Date(pc.last_seen).toLocaleString('ru-RU')}`
                      : 'Ещё не подключался'}
                  </small>
                </div>
                <button
                  type="button"
                  className="quiet-button"
                  disabled={busy}
                  onClick={() =>
                    change(`/api/admin/pcs/${pc.id}/active`, 'PATCH', { active: !pc.active }, () =>
                      setCodes((previous) => previous.filter((entry) => entry.pc_id !== pc.id)),
                    )
                  }
                >
                  {pc.active ? 'Отключить ПК' : 'Включить ПК'}
                </button>
                <button
                  type="button"
                  className="table-access-button"
                  disabled={busy || !editingPlace.table.active || !pc.active}
                  onClick={() => {
                    if (
                      confirm(
                        `Выпустить новый код для «${pc.name}»? ПК потребуется заново настроить в Windows-агенте.`,
                      )
                    )
                      change(`/api/admin/pcs/${pc.id}/rotate`, 'POST', undefined, (code) =>
                        showCodes([{ ...code, number: editingPlace.number }]),
                      );
                  }}
                >
                  Новый код
                </button>
              </div>
            ))}
            {editingPlace.table.active && (
              <form
                className="table-access-numbers"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const name = new FormData(form).get('name').trim();
                  if (!name) {
                    setError('Введите название ПК.');
                    return;
                  }
                  change(
                    '/api/admin/pcs',
                    'POST',
                    { name, table_id: editingPlace.table.id },
                    (code) => {
                      form.reset();
                      showCodes([{ ...code, number: editingPlace.number }]);
                    },
                  );
                }}
              >
                <label>
                  Название ПК
                  <input name="name" maxLength="100" required />
                </label>
                <button type="submit" className="table-access-button" disabled={busy}>
                  Добавить ПК
                </button>
              </form>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
