import { useState } from 'react';
import { Modal } from '../Modal';

const OFFLINE_AFTER_MS = 2 * 60 * 1000;
const states = {
  waiting: ['Ожидает проверки GitHub', 'waiting'],
  checking: ['Проверяет GitHub', 'waiting'],
  pending: ['Скачан · ожидает применения', 'waiting'],
  current: ['Актуален', 'ready'],
  no_release: ['Канал GitHub пока пуст или недоступен', 'waiting'],
  check_error: ['Ошибка проверки GitHub', 'error'],
  download_error: ['Ошибка скачивания или проверки архива', 'error'],
  load_error: ['Ошибка загрузки страницы', 'error'],
};

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'short',
});
const byVersion = new Intl.Collator('en', { numeric: true });

function dateLabel(value) {
  return value == null ? '—' : dateFormat.format(new Date(value));
}

export function BannerReports({ places, loadError, onClose }) {
  const [query, setQuery] = useState('');
  const now = Date.now();
  const latest = places
    .flatMap((place) => place.pcs)
    .reduce((known, pc) => {
      const available = pc.banner_report?.available;
      return available && byVersion.compare(available, known) > 0 ? available : known;
    }, '');
  const rows = places.flatMap((place) =>
    place.pcs.map((pc) => {
      const report = pc.banner_report;
      const enabled = pc.active && place.table.active;
      const recent = pc.last_seen && now - Date.parse(pc.last_seen) < OFFLINE_AFTER_MS;
      const connection = !enabled
        ? 'Отключён'
        : recent
          ? 'На связи'
          : pc.last_seen
            ? 'Давно не на связи'
            : 'Ещё не подключался';
      const outdated =
        report?.status === 'current' && latest && byVersion.compare(report.version, latest) < 0;
      const [label, tone] = outdated
        ? ['Ожидает проверки новой версии', 'waiting']
        : states[report?.status] ?? ['Нет отчёта', 'unknown'];
      return { place, pc, report, label, tone, connection, online: enabled && recent };
    }),
  );
  const search = query.trim().toLowerCase();
  const shown = rows.filter(({ place, pc, report }) =>
    [place.number, place.name, place.room, pc.name, report?.version, report?.available].some((value) =>
      String(value ?? '').toLowerCase().includes(search),
    ),
  );
  const current = rows.filter((row) => row.online && row.tone === 'ready').length;
  const pending = rows.filter((row) => row.report?.status === 'pending').length;
  const errors = rows.filter((row) => row.tone === 'error').length;
  const unreported = rows.filter((row) => !row.report).length;

  return (
    <Modal title="Обновления баннеров" onClose={onClose} className="banner-reports">
      <div className="banner-reports-tools">
        <input
          type="search"
          aria-label="Поиск устройства или версии"
          placeholder="ПК, место или версия"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <p className="muted">
          ПК: {rows.length} · Актуальны и на связи: {current} · Ожидают применения: {pending} ·
          Ошибки: {errors} · Без отчёта: {unreported}
        </p>
        {latest && <p className="muted">Последняя версия по отчётам ПК: {latest}</p>}
        {loadError && <p className="form-error" role="alert">{loadError}</p>}
      </div>
      {shown.length ? (
        <div className="banner-reports-scroll" role="region" aria-label="Таблица обновлений" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">ПК / место</th>
                <th scope="col">Версии</th>
                <th scope="col">Состояние</th>
                <th scope="col">Время</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ place, pc, report, label, tone, connection }) => (
                <tr key={pc.id}>
                  <th scope="row">
                    <strong>{pc.name}</strong>
                    <small>{place.name} · {place.room}</small>
                  </th>
                  <td>
                    <strong>{report?.version === 'bundled' ? 'Из установщика' : report?.version || '—'}</strong>
                    <small>Найдена на GitHub {report?.available ?? '—'}</small>
                  </td>
                  <td>
                    <span className="table-access-status" data-status={tone}>{label}</span>
                    <small>{connection}</small>
                  </td>
                  <td>
                    <small>Связь {dateLabel(pc.last_seen)}</small>
                    <small>Проверка GitHub {dateLabel(report?.checked_at == null ? null : report.checked_at * 1000)}</small>
                    <small>Версия подтверждена {dateLabel(report?.version_seen_at)}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty-state">{rows.length ? 'По запросу ничего не найдено.' : 'Добавьте ПК, чтобы получать отчёты.'}</p>
      )}
    </Modal>
  );
}
