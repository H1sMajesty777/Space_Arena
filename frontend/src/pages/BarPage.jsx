import { useCallback, useRef, useState } from 'react';
import { OrdersBoard } from '../components/admin/OrdersBoard';
import { Catalog } from '../components/admin/Catalog';
import { ItemEditor } from '../components/admin/ItemEditor';
import { TableAccess } from '../components/admin/TableAccess';
import { ClubMap } from '../components/admin/ClubMap';
import { StaffHeader, StaffPanel } from '../components/StaffPanel';
import { usePolling } from '../hooks/usePolling';
import { useOrderSound } from '../hooks/useOrderSound';
import { BAR_REFRESH_MS } from '../config/orders';

export function BarPage() {
  return <StaffPanel role="bar">{(session) => <Dashboard {...session} />}</StaffPanel>;
}

function Dashboard({ api, logout, username }) {
  const [view, setView] = useState('orders');
  const [menuOpened, setMenuOpened] = useState(false);
  const [tablesOpened, setTablesOpened] = useState(false);
  const [ordersFilter, setOrdersFilter] = useState('active');
  const [orders, setOrders] = useState([]);
  const [items, setItems] = useState(null);
  const [catalogLoadFailed, setCatalogLoadFailed] = useState(false);
  const [floor, setFloor] = useState(null);
  const [editor, setEditor] = useState(undefined);
  const [error, setError] = useState('');
  const [ordersError, setOrdersError] = useState('');
  const [updated, setUpdated] = useState('');
  const refreshAttempt = useRef(0);
  const catalogRevision = useRef(0);
  const ordersAttempt = useRef(0);
  const knownOrders = useRef(null);
  const { notify, toggleSound, soundState } = useOrderSound();
  const newCount = orders.filter((order) => order.status === 'new').length;
  const tabs = [
    ['orders', 'Заказы'],
    ['floor', 'Карта клуба'],
    ['menu', 'Меню и стоп-лист'],
    ['tables', 'Столики · QR'],
  ];

  const refreshOrders = useCallback(async () => {
    const attempt = ++ordersAttempt.current;
    try {
      const current = await api('/api/admin/orders?limit=500');
      if (attempt !== ordersAttempt.current) return;
      if (
        knownOrders.current &&
        current.some((order) => order.status === 'new' && !knownOrders.current.has(order.id))
      ) {
        notify();
      }
      knownOrders.current = new Set(current.map((order) => order.id));
      setOrders(current);
      setUpdated(new Date().toLocaleTimeString('ru-RU'));
      setOrdersError('');
    } catch (issue) {
      if (attempt === ordersAttempt.current) setOrdersError(issue.message);
    }
  }, [api, notify]);
  usePolling(refreshOrders, BAR_REFRESH_MS, true);

  const refreshCatalog = useCallback(async () => {
    const attempt = ++refreshAttempt.current;
    const revision = catalogRevision.current;
    try {
      const [currentItems, currentFloor] = await Promise.all([
        api('/api/admin/menu'),
        view === 'floor' ? api('/api/admin/floor') : null,
      ]);
      if (attempt !== refreshAttempt.current) return;
      if (revision === catalogRevision.current) setItems(currentItems);
      setCatalogLoadFailed(false);
      if (currentFloor) setFloor(currentFloor);
      setError('');
    } catch (issue) {
      if (attempt !== refreshAttempt.current) return;
      setCatalogLoadFailed(true);
      setError(issue.message);
    }
  }, [api, view]);
  usePolling(refreshCatalog, BAR_REFRESH_MS);
  const refresh = () => Promise.all([refreshOrders(), refreshCatalog()]);

  function applyCatalogChange(id, savedItem) {
    if (items === null) {
      refreshCatalog();
      return;
    }

    // Уже запущенное обновление может вернуть список до изменения.
    catalogRevision.current += 1;
    setItems((current) => {
      const next = current.filter((item) => item.id !== id);
      if (savedItem) next.push(savedItem);
      return next.sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
    });
  }

  return (
    <>
      <StaffHeader
        title="Панель бара"
        username={username}
        onLogout={() => logout().catch((issue) => setError(issue.message))}
      />
      <main className={view === 'tables' ? 'w admin-main admin-main--tables' : 'w admin-main'}>
        <div hidden={view === 'tables'}>
          <div className="admin-heading">
            <div>
              <p className="eb">SPACE ARENA · КОМАНДА</p>
              <h1>
                Бар <span className="gr">и кухня</span>
              </h1>
            </div>
            <div className="admin-heading-actions">
              <button
                type="button"
                className="quiet-button bar-sound"
                data-sound={soundState}
                onClick={toggleSound}
                aria-label={soundState === 'on' ? 'Выключить звук' : 'Включить звук'}
              >
                {soundState === 'on' ? 'Звук включён' : 'Включить звук'}
              </button>
              <button type="button" className="quiet-button" onClick={refresh}>
                Обновить ↻<small>{updated && `Обновлено ${updated}`}</small>
              </button>
            </div>
          </div>
          <div className="admin-metrics" hidden={view === 'menu'}>
            <div className="ticket-new">
              <small>Новые</small>
              <b>{newCount}</b>
            </div>
            <div className="ticket-preparing">
              <small>Готовятся</small>
              <b>
                {orders.filter((order) => ['accepted', 'preparing'].includes(order.status)).length}
              </b>
            </div>
            <div className="ticket-ready">
              <small>Готовы</small>
              <b>{orders.filter((order) => order.status === 'ready').length}</b>
            </div>
            <div>
              <small>В стоп-листе</small>
              <b>{items?.filter((item) => !item.is_available).length ?? '—'}</b>
            </div>
          </div>
        </div>
        <nav className="admin-tabs" aria-label="Разделы панели">
          {tabs.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={view === value ? 'active' : ''}
              aria-pressed={view === value}
              onClick={() => {
                if (value === 'orders' && view !== 'orders') setOrdersFilter('active');
                if (value === 'menu') setMenuOpened(true);
                if (value === 'tables') setTablesOpened(true);
                setView(value);
              }}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="bar-arrivals" role="status" hidden={!newCount}>
          <span>
            Новые заказы <b>{newCount}</b>
          </span>
          <button
            type="button"
            onClick={() => {
              setOrdersFilter('new');
              setView('orders');
            }}
          >
            Показать новые →
          </button>
        </div>
        {(ordersError || error) && (
          <p className="form-error" role="alert">
            {ordersError || error}
          </p>
        )}
        {view === 'orders' && (
          <OrdersBoard
            orders={orders}
            filter={ordersFilter}
            setFilter={setOrdersFilter}
            api={api}
            onChanged={refresh}
            onError={setError}
          />
        )}
        {view === 'floor' && <ClubMap tables={floor} api={api} onChanged={refresh} />}
        {menuOpened && (
          <div hidden={view !== 'menu'}>
            <Catalog
              items={items}
              loadFailed={catalogLoadFailed}
              api={api}
              onAdd={() => setEditor(null)}
              onEdit={setEditor}
              onItemChanged={applyCatalogChange}
              onReload={refreshCatalog}
            />
          </div>
        )}
        {tablesOpened && (
          <div hidden={view !== 'tables'}>
            <TableAccess api={api} visible={view === 'tables'} />
          </div>
        )}
      </main>
      {editor !== undefined && (
        <ItemEditor
          item={editor}
          categories={[...new Set((items ?? []).map((item) => item.category))]}
          api={api}
          onClose={() => setEditor(undefined)}
          onSaved={(saved) => {
            setEditor(undefined);
            applyCatalogChange(saved.id, saved);
          }}
        />
      )}
    </>
  );
}
