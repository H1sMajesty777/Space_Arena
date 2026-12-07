import { useEffect, useState } from 'react';
import { Modal } from '../Modal';
import { AdminIcon } from './AdminIcon';
import './agent-dashboard.css';

const root = '/api/admin/agents';
const number = new Intl.NumberFormat('ru-RU');
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });
const time = new Intl.DateTimeFormat('ru-RU', { timeStyle: 'medium' });
const utcDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeZone: 'UTC' });
const connectionLabels = {
  online: 'На связи',
  offline: 'Нет связи',
  never: 'Ещё не подключался',
  disabled: 'Отключён',
};
const updateLabels = {
  waiting: 'Ожидает проверки',
  checking: 'Проверяет GitHub',
  current: 'Версия актуальна',
  pending: 'Скачан, ожидает применения',
  no_release: 'В канале нет релиза',
  check_error: 'Ошибка проверки GitHub',
  download_error: 'Ошибка скачивания',
  load_error: 'Сборка не загрузилась',
};
const rolloutLabels = {
  applied: 'Версия установлена',
  pending: 'Скачан, ждёт применения',
  received: 'Команда получена',
  waiting: 'Ждёт связи с сервером',
  offline: 'Получит при подключении',
  legacy: 'Проверяет по расписанию',
  error: 'Обновление не применилось',
};
const overlayLabels = {
  starting: 'Запускается',
  visible: 'Открыт',
  paused: 'Анимация на паузе',
  hidden: 'Скрыт',
  locked: 'Windows заблокирована',
};
const eventLabels = {
  agent_started: 'Запуск агента',
  watchdog_restart: 'Watchdog перезапустил процесс',
  api_error: 'Ошибка связи с API',
  api_restored: 'Связь с API восстановилась',
  update_check: 'Проверка канала GitHub',
  update_none: 'Релиз отсутствует',
  update_current: 'Версия уже актуальна',
  update_staged: 'Сборка скачана и проверена',
  update_error: 'Ошибка обновления',
  banner_loaded: 'Страница баннера загрузилась',
  banner_load_error: 'Ошибка загрузки баннера',
  browser_error: 'Не открылся браузер заказа',
  renderer_terminated: 'Процесс отрисовки завершился',
  overlay_hidden: 'Баннер скрыт в полноэкранном режиме',
  overlay_restored: 'Баннер снова показан',
  device_enrolled: 'ПК привязан',
  key_rotated: 'Ключ подключения обновлён',
  device_enabled: 'ПК включён в панели',
  device_disabled: 'ПК отключён в панели',
};
const reasonLabels = {
  http: 'HTTP',
  network: 'Сетевое соединение',
  response: 'Ответ API',
  poll_state: 'Локальное состояние проверки',
  check_error: 'Проверка GitHub',
  download_error: 'Скачивание и проверка архива',
  page_load: 'Загрузка страницы',
  browser: 'Запуск браузера',
  cache_write: 'Запись версии в кэш',
};
const updateErrors = new Set(['check_error', 'download_error', 'load_error']);
const pages = {
  overview: ['Мониторинг', 'компьютеров', 'Состояние ПК и обновлений баннеров в клубе.'],
  history: [
    'Статистика',
    'агентов',
    'Проверки связи, выпуск QR-кодов и ошибки за выбранный период.',
  ],
  events: ['Журнал', 'событий', 'События на компьютерах клуба и ошибки агентов.'],
};

function formattedDate(value) {
  return value == null ? '—' : date.format(new Date(value));
}

function unixDate(value) {
  return formattedDate(value == null ? null : value * 1000);
}

function duration(seconds) {
  if (seconds == null) return '—';
  if (seconds < 60) return `${seconds} с`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч ${minutes % 60} мин`;
  return `${Math.floor(hours / 24)} д ${hours % 24} ч`;
}

function bannerVersion(version) {
  return version === 'bundled' ? 'Из установщика' : (version ?? '—');
}

function updateStatus(banner) {
  if (banner?.status === 'load_error' && banner.version && banner.version !== banner.available) {
    return 'Работает резервный баннер';
  }
  return updateLabels[banner?.status] ?? 'Нет отчёта';
}

function useAgentData(api, path, revision, interval) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path) return;
    let active = true;
    let timer;
    async function request() {
      try {
        const data = await api(path);
        if (active) setResult({ path, revision, data, error: '' });
      } catch (issue) {
        if (active) {
          setResult((previous) => ({
            path,
            revision,
            data: previous?.path === path ? previous.data : null,
            error: issue.message,
          }));
        }
      } finally {
        if (active && interval) timer = setTimeout(request, interval);
      }
    }
    request();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, path, revision, interval]);
  if (result?.path !== path) return { data: null, error: '', pending: true };
  return { ...result, pending: result.revision !== revision };
}

function Metrics({ items, highlight = false }) {
  return (
    <dl className={highlight ? 'agent-metrics agent-metrics--highlight' : 'agent-metrics'}>
      {items.map(([label, value, tone]) => (
        <div key={label} data-tone={tone}>
          <dt>{label}</dt>
          <dd>{typeof value === 'number' ? number.format(value) : (value ?? '—')}</dd>
        </div>
      ))}
    </dl>
  );
}

function Notice({ error, loading }) {
  if (error)
    return (
      <p className="admin-notice" role="alert">
        {error}
      </p>
    );
  if (loading)
    return (
      <p className="agent-empty" role="status">
        {loading}
      </p>
    );
  return null;
}

function ConnectionStatus({ connection }) {
  return (
    <span className="agent-status" data-connection={connection}>
      {connectionLabels[connection] ?? '—'}
    </span>
  );
}

function BannerRollout({ rollout, counts }) {
  const entries = Object.entries(rolloutLabels).filter(([state]) => counts?.[state]);
  return (
    <section className="agent-panel agent-rollout" aria-labelledby="agent-rollout-title">
      <h2 id="agent-rollout-title">Обновление баннеров</h2>
      <p className="agent-meta" role="status">
        Сборка {rollout.version} · запущено {formattedDate(rollout.requested_at)}
      </p>
      {counts && (
        <>
          <Metrics items={entries.map(([state, label]) => [label, counts[state]])} />
          {counts.disabled > 0 && (
            <p className="agent-meta">Отключено в панели · {counts.disabled}</p>
          )}
        </>
      )}
    </section>
  );
}

function VersionCounts({ label, devices, versionOf }) {
  const grouped = new Map();
  for (const device of devices) {
    const version = versionOf(device);
    grouped.set(version, (grouped.get(version) ?? 0) + 1);
  }
  return (
    <section>
      <h3>{label}</h3>
      <dl className="agent-distribution">
        {[...grouped]
          .sort((a, b) => b[1] - a[1])
          .map(([version, count]) => (
            <div key={version}>
              <dt>{version}</dt>
              <dd>{count}</dd>
            </div>
          ))}
      </dl>
    </section>
  );
}

function AgentDetails({ device, onClose, onReport }) {
  const { banner, runtime } = device;
  const disk =
    runtime?.cache_bytes == null ? '—' : `${number.format(runtime.cache_bytes / 1048576)} МиБ`;
  const screen =
    runtime?.screen_width && runtime?.screen_height
      ? `${runtime.screen_width} × ${runtime.screen_height}`
      : '—';
  return (
    <Modal title={device.name} onClose={onClose} className="admin-device-dialog">
      <div className="agent-device-meta">
        <span>Место {device.table_number}</span>
        <ConnectionStatus connection={device.connection} />
      </div>
      <div className="agent-device-actions">
        <button
          type="button"
          className="admin-button"
          onClick={() => onReport('history', device.id)}
        >
          <AdminIcon name="history" /> Статистика ПК
        </button>
        <button
          type="button"
          className="admin-button"
          onClick={() => onReport('events', device.id)}
        >
          <AdminIcon name="events" /> Журнал ПК
        </button>
      </div>
      <section>
        <h3>Подключение</h3>
        <Metrics
          items={[
            ['ID устройства', device.id],
            ['ПК в панели', device.pc_active ? 'Включён' : 'Отключён'],
            ['Место в панели', device.table_active ? 'Включено' : 'Отключено'],
            ['Первое зафиксированное подключение', formattedDate(device.first_seen)],
            ['Последняя связь', formattedDate(device.last_seen)],
            ['Прошло с последней связи', duration(device.last_seen_age_seconds)],
          ]}
        />
      </section>
      <section>
        <h3>Агент и система</h3>
        <Metrics
          items={[
            ['Последний отчёт диагностики', formattedDate(runtime?.reported_at)],
            ['Версия агента', runtime?.version],
            ['Сборка Windows', runtime?.windows_build],
            ['Python', runtime?.python],
            ['Qt', runtime?.qt],
            ['Запуск текущего процесса', unixDate(runtime?.started_at)],
            ['Время работы по отчёту', duration(runtime?.uptime_seconds)],
            ['Ответ API по отчёту', runtime?.api_rtt_ms == null ? '—' : `${runtime.api_rtt_ms} мс`],
            ['QR действителен до', unixDate(runtime?.qr_expires_at)],
            ['Основной экран', screen],
          ]}
        />
      </section>
      <section>
        <h3>Баннер</h3>
        <Metrics
          items={[
            ['Окно баннера', overlayLabels[runtime?.overlay]],
            ['Активный баннер', bannerVersion(banner?.version)],
            ['Сборка в GitHub по отчёту', bannerVersion(banner?.available)],
            ['Последний результат обновления', updateStatus(banner)],
            ['Последняя проверка GitHub', unixDate(banner?.checked_at)],
            ['Версия впервые подтверждена сервером', formattedDate(banner?.version_seen_at)],
            ['Сборок в кэше', runtime?.cache_builds],
            ['Размер кэша баннера', disk],
          ]}
        />
      </section>
    </Modal>
  );
}

function Activity({ history }) {
  const peak = Math.max(1, ...history.timeline.map((point) => point.polls));
  return (
    <>
      <Metrics
        items={[
          ['Проверок связи', history.polls],
          ['QR выпущено', history.qr_issued],
          ['Событий с ошибками', history.error_events],
          ['Запусков агента', history.event_counts.agent_started ?? 0],
          ['Перезапусков watchdog', history.event_counts.watchdog_restart ?? 0],
          ['Проверок GitHub', history.event_counts.update_check ?? 0],
          ['Сборок скачано', history.event_counts.update_staged ?? 0],
          ['Ошибка связи с API', history.event_counts.api_error ?? 0],
          ['Ошибки обновления', history.event_counts.update_error ?? 0],
          ['Ошибки загрузки страницы', history.event_counts.banner_load_error ?? 0],
        ]}
      />
      {history.timeline.length > 0 && (
        <details className="agent-panel agent-disclosure" open>
          <summary>
            Активность по {history.interval === 'hour' ? 'часам' : 'дням UTC'}
            <AdminIcon name="down" />
          </summary>
          <div
            className="agent-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Активность агента"
          >
            <table className="agent-table agent-timeline">
              <thead>
                <tr>
                  <th>Период</th>
                  <th>Проверки связи</th>
                  <th>QR</th>
                  <th>Активность</th>
                </tr>
              </thead>
              <tbody>
                {history.timeline.map((point) => (
                  <tr key={point.at}>
                    <th scope="row">
                      {history.interval === 'hour'
                        ? formattedDate(point.at)
                        : utcDate.format(new Date(point.at))}
                    </th>
                    <td>{number.format(point.polls)}</td>
                    <td>{number.format(point.qr_issued)}</td>
                    <td>
                      <progress
                        aria-label="Проверки связи за период"
                        max={peak}
                        value={point.polls}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {Object.keys(history.event_counts).length > 0 && (
        <details className="agent-panel agent-disclosure">
          <summary>
            Все типы событий за период <AdminIcon name="down" />
          </summary>
          <Metrics
            items={Object.entries(history.event_counts).map(([kind, count]) => [
              eventLabels[kind] ?? kind,
              count,
            ])}
          />
        </details>
      )}
    </>
  );
}

function Overview({ inventory, search, connection, setSearch, setConnection, openDevice }) {
  const {
    counts,
    devices,
    latest_reported_banner: latestBanner,
    offline_after_seconds: offlineAfter,
  } = inventory;
  const query = search.trim().toLowerCase();
  const shown = devices.filter((device) => {
    const matchesStatus =
      connection === 'update_error'
        ? updateErrors.has(device.banner?.status)
        : !connection || device.connection === connection;
    return (
      matchesStatus &&
      [
        device.name,
        device.table_number,
        device.id,
        device.runtime?.version,
        device.banner?.version,
        device.banner?.available,
      ].some((value) =>
        String(value ?? '')
          .toLowerCase()
          .includes(query),
      )
    );
  });

  return (
    <>
      <Metrics
        highlight
        items={[
          ['Всего компьютеров', counts.total],
          ['На связи', counts.online, 'positive'],
          ['Нет связи', counts.offline, 'negative'],
          ['Ошибки обновления', counts.update_errors, 'warning'],
        ]}
      />
      <section className="agent-panel" aria-labelledby="agent-inventory-title">
        <div className="agent-panel-header">
          <div>
            <h2 id="agent-inventory-title">Компьютеры</h2>
            <p className="agent-meta" role="status">
              {number.format(shown.length)}
              {shown.length !== devices.length && ` из ${number.format(devices.length)}`} ПК
            </p>
          </div>
          <div className="agent-controls">
            <label className="agent-search">
              <span className="admin-sr-only">Поиск компьютеров</span>
              <AdminIcon name="search" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Поиск по ПК, месту или версии"
              />
            </label>
            <label>
              <span className="admin-sr-only">Состояние компьютеров</span>
              <select value={connection} onChange={(event) => setConnection(event.target.value)}>
                <option value="">Все состояния</option>
                {Object.entries(connectionLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
                <option value="update_error">Ошибки обновления</option>
              </select>
            </label>
          </div>
        </div>
        {shown.length > 0 ? (
          <div
            className="agent-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Список компьютеров"
          >
            <table className="agent-table agent-inventory">
              <thead>
                <tr>
                  <th scope="col">Компьютер</th>
                  <th scope="col" className="agent-place">
                    Место
                  </th>
                  <th scope="col">Связь</th>
                  <th scope="col" className="agent-version">
                    Агент
                  </th>
                  <th scope="col" className="agent-version">
                    Баннер
                  </th>
                  <th scope="col" className="agent-update">
                    Обновление
                  </th>
                  <th scope="col" className="agent-seen">
                    Последняя связь
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((device) => (
                  <tr key={device.id}>
                    <th scope="row">
                      <button
                        type="button"
                        className="agent-device"
                        aria-haspopup="dialog"
                        onClick={() => openDevice(device.id)}
                      >
                        <span className="agent-device-icon">
                          <AdminIcon name="monitor" />
                        </span>
                        <span>
                          <strong>{device.name}</strong>
                          <small>Место {device.table_number}</small>
                        </span>
                        <AdminIcon name="right" />
                      </button>
                    </th>
                    <td className="agent-place">{device.table_number}</td>
                    <td>
                      <ConnectionStatus connection={device.connection} />
                    </td>
                    <td className="agent-version">{device.runtime?.version ?? '—'}</td>
                    <td className="agent-version">{bannerVersion(device.banner?.version)}</td>
                    <td className="agent-update" data-update={device.banner?.status}>
                      {updateStatus(device.banner)}
                      {rolloutLabels[device.rollout_status] && (
                        <small className="agent-rollout-detail">
                          {rolloutLabels[device.rollout_status]}
                        </small>
                      )}
                    </td>
                    <td className="agent-seen">{formattedDate(device.last_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="agent-empty">
            <p>
              {devices.length
                ? 'Компьютеры по этому фильтру не найдены.'
                : 'В клубе ещё нет зарегистрированных компьютеров.'}
            </p>
            {devices.length > 0 && (
              <button
                type="button"
                className="admin-button"
                onClick={() => {
                  setSearch('');
                  setConnection('');
                }}
              >
                Сбросить фильтры
              </button>
            )}
          </div>
        )}
        <p className="agent-panel-footer agent-meta">
          Нет связи — ПК не отвечает {number.format(offlineAfter)} с или дольше.
        </p>
      </section>
      <details className="agent-panel agent-disclosure">
        <summary>
          Версии и диагностика <AdminIcon name="down" />
        </summary>
        <Metrics
          items={[
            ['Ещё не подключались', counts.never],
            ['Отключены', counts.disabled],
            ['Без расширенного отчёта', counts.without_diagnostics],
            ['Ожидают применения', counts.pending],
            ['На связи с последней сборкой', counts.on_latest],
            ['Последняя сборка по отчётам ПК', latestBanner],
          ]}
        />
        {devices.length > 0 && (
          <div className="agent-distributions">
            <VersionCounts
              label="Баннеры"
              devices={devices}
              versionOf={(device) => bannerVersion(device.banner?.version)}
            />
            <VersionCounts
              label="Версии агентов"
              devices={devices}
              versionOf={(device) => device.runtime?.version ?? '—'}
            />
            <VersionCounts
              label="Сборки Windows"
              devices={devices}
              versionOf={(device) => device.runtime?.windows_build ?? '—'}
            />
          </div>
        )}
      </details>
    </>
  );
}

function Journal({ journal, before, setBefore, retention }) {
  return (
    <section className="agent-panel" aria-labelledby="agent-journal-title">
      <div className="agent-panel-header">
        <div>
          <h2 id="agent-journal-title">События</h2>
          {retention != null && <p className="agent-meta">Хранятся на сервере {retention} дней</p>}
        </div>
      </div>
      <Notice error={journal.error} loading={!journal.data && 'Загружаем журнал…'} />
      {journal.data?.events.length > 0 ? (
        <div className="agent-table-wrap" tabIndex={0} role="region" aria-label="Журнал событий">
          <table className="agent-table agent-events">
            <thead>
              <tr>
                <th scope="col">Событие</th>
                <th scope="col">Уровень</th>
                <th scope="col">ПК / место</th>
                <th scope="col">Время на ПК</th>
                <th scope="col">Получено сервером</th>
                <th scope="col">Детали</th>
              </tr>
            </thead>
            <tbody>
              {journal.data.events.map((event) => (
                <tr key={event.id}>
                  <th scope="row">{eventLabels[event.kind] ?? event.kind}</th>
                  <td>
                    <span className="agent-status" data-severity={event.severity}>
                      {event.severity === 'error' ? 'Внимание' : 'Инфо'}
                    </span>
                  </td>
                  <td>
                    {event.pc_name} · {event.table_number}
                  </td>
                  <td>{formattedDate(event.occurred_at)}</td>
                  <td>{formattedDate(event.received_at)}</td>
                  <td>
                    {[
                      reasonLabels[event.details.reason],
                      event.details.version && bannerVersion(event.details.version),
                      event.details.code != null && `Код ${event.details.code}`,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        journal.data && <p className="agent-empty">За этот период событий нет.</p>
      )}
      <div className="agent-pagination agent-panel-footer">
        <button
          type="button"
          className="admin-button"
          disabled={!before}
          onClick={() => setBefore('')}
        >
          К свежим событиям
        </button>
        <button
          type="button"
          className="admin-button"
          disabled={!journal.data?.next_before || journal.pending}
          onClick={() => setBefore(journal.data.next_before)}
        >
          Более ранние события <AdminIcon name="right" />
        </button>
      </div>
    </section>
  );
}

export function AgentDashboard({ api, section, children }) {
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [connection, setConnection] = useState('');
  const [openPc, setOpenPc] = useState(null);
  const [reportPc, setReportPc] = useState('');
  const [days, setDays] = useState('7');
  const [severity, setSeverity] = useState('all');
  const [before, setBefore] = useState('');
  const [rolloutPending, setRolloutPending] = useState(false);
  const [rolloutError, setRolloutError] = useState('');
  const [lastSubmittedRollout, setLastSubmittedRollout] = useState(null);
  const inventory = useAgentData(api, root, revision, section === 'overview' ? 5_000 : 30_000);
  const devices = inventory.data?.devices ?? [];
  const selected = devices.find((device) => device.id === openPc);
  const scope = devices.find((device) => String(device.id) === reportPc);
  const filters = new URLSearchParams({ days });
  if (scope) filters.set('pc_id', scope.id);
  const historyPath = `${root}/history?${filters}`;
  filters.set('severity', severity);
  if (before) filters.set('before', before);
  const journalPath = `${root}/events?${filters}`;
  const history = useAgentData(api, section === 'history' ? historyPath : null, revision, 60_000);
  const journal = useAgentData(
    api,
    section === 'events' ? journalPath : null,
    revision,
    before ? 0 : 30_000,
  );
  const active = section === 'overview' ? inventory : section === 'history' ? history : journal;
  const refreshing = revision > 0 && active.pending && Boolean(active.data || active.error);
  const [title, accent, description] = pages[section];
  const snapshot = inventory.data?.as_of;
  const reportedRollout = inventory.data?.banner_rollout;
  const rollout =
    lastSubmittedRollout &&
    (!reportedRollout ||
      Date.parse(lastSubmittedRollout.requested_at) > Date.parse(reportedRollout.requested_at))
      ? lastSubmittedRollout
      : reportedRollout;

  async function deployBanner() {
    setRolloutPending(true);
    setRolloutError('');
    try {
      const submitted = await api(`${root}/banner-rollout`, { method: 'POST' });
      setLastSubmittedRollout(submitted);
      setRevision((value) => value + 1);
    } catch (issue) {
      setRolloutError(issue.message);
    } finally {
      setRolloutPending(false);
    }
  }

  function selectReportPc(value) {
    setReportPc(value);
    setBefore('');
  }

  function openReport(nextSection, id) {
    selectReportPc(String(id));
    setOpenPc(null);
    window.location.hash = nextSection;
  }

  return (
    <div className="agent-dashboard">
      <header className="admin-heading agent-heading">
        <div>
          <h1 id="agent-title">
            {title} <span className="gr">{accent}</span>
          </h1>
          <p>{description}</p>
        </div>
        <div className="agent-heading-actions">
          {section === 'overview' && (
            <button
              type="button"
              className="btn s admin-button--primary"
              disabled={rolloutPending}
              onClick={deployBanner}
              title="Разослать последнюю опубликованную сборку GitHub"
            >
              {rolloutPending ? 'Запускаем…' : 'Обновить все баннеры'}
            </button>
          )}
          {section === 'overview' && snapshot && (
            <span className="agent-updated" data-stale={Boolean(inventory.error)}>
              Данные на{' '}
              <time dateTime={snapshot} title={formattedDate(snapshot)}>
                {time.format(new Date(snapshot))}
              </time>
            </span>
          )}
          <button
            type="button"
            className="admin-button"
            disabled={refreshing}
            onClick={() => setRevision((value) => value + 1)}
          >
            <AdminIcon name="refresh" />
            {refreshing ? 'Обновляем…' : 'Обновить данные'}
          </button>
        </div>
      </header>
      {children}
      {section === 'overview' ? (
        <>
          <Notice
            error={inventory.error}
            loading={!inventory.data && 'Загружаем список компьютеров…'}
          />
          <Notice error={rolloutError} />
          {rollout && (
            <BannerRollout
              rollout={rollout}
              counts={rollout.id === reportedRollout?.id ? inventory.data.rollout_counts : null}
            />
          )}
          {inventory.data && (
            <Overview
              inventory={inventory.data}
              search={search}
              connection={connection}
              setSearch={setSearch}
              setConnection={setConnection}
              openDevice={setOpenPc}
            />
          )}
          {selected && (
            <AgentDetails device={selected} onClose={() => setOpenPc(null)} onReport={openReport} />
          )}
        </>
      ) : (
        <>
          {inventory.error && <Notice error={inventory.error} />}
          <div className="agent-panel agent-report-filters agent-controls">
            <label>
              Компьютер
              <select
                value={scope ? reportPc : ''}
                onChange={(event) => selectReportPc(event.target.value)}
              >
                <option value="">Все компьютеры</option>
                {devices.map((device) => (
                  <option key={device.id} value={device.id}>
                    {device.name} · место {device.table_number}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Период
              <select
                value={days}
                onChange={(event) => {
                  setDays(event.target.value);
                  setBefore('');
                }}
              >
                <option value="1">24 часа</option>
                <option value="7">7 дней</option>
                <option value="30">30 дней</option>
              </select>
            </label>
            {section === 'events' && (
              <label>
                Уровень
                <select
                  value={severity}
                  onChange={(event) => {
                    setSeverity(event.target.value);
                    setBefore('');
                  }}
                >
                  <option value="all">Все события</option>
                  <option value="error">Ошибки и перезапуски</option>
                </select>
              </label>
            )}
          </div>
          {section === 'history' ? (
            <>
              <Notice error={history.error} loading={!history.data && 'Загружаем статистику…'} />
              {history.data && <Activity history={history.data} />}
            </>
          ) : (
            <Journal
              journal={journal}
              before={before}
              setBefore={setBefore}
              retention={inventory.data?.retention_days}
            />
          )}
        </>
      )}
    </div>
  );
}
