import { useCallback, useEffect, useRef, useState } from 'react';
import { request } from '../api/client';
import { SiteBrand } from './SiteBrand';

const panels = {
  bar: {
    title: 'Панель бара',
    description: 'Заказы, карта клуба, меню и QR.',
    signIn: 'Войти в бар',
  },
  admin: {
    title: 'Панель администратора',
    description: 'Состояние компьютеров, обновления баннеров, статистика и журнал агентов.',
    signIn: 'Войти как администратор',
  },
};

export function StaffPanel({ role, children }) {
  const endpoint = `/api/${role}`;
  const panel = panels[role];
  const token = useRef('');
  const renewing = useRef(null);
  const signingOut = useRef(false);
  const [profile, setProfile] = useState(null);
  const [restoring, setRestoring] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const clearSession = useCallback(() => {
    token.current = '';
    setProfile(null);
  }, []);

  const installSession = useCallback(
    ({ access_token, username, role: sessionRole }) => {
      if (sessionRole !== role) throw new Error('Войдите под учётной записью для этой панели');
      token.current = access_token;
      setProfile({ username });
    },
    [role],
  );

  const renew = useCallback(() => {
    renewing.current ??= request(`${endpoint}/refresh`, { method: 'POST' })
      .then(installSession)
      .catch((issue) => {
        if (issue.status === 401) clearSession();
        throw issue;
      })
      .finally(() => {
        renewing.current = null;
      });
    return renewing.current;
  }, [clearSession, endpoint, installSession]);

  const restore = useCallback(async () => {
    setRestoring(true);
    setError('');
    try {
      await renew();
    } catch (issue) {
      if (issue.status !== 401) setError(issue.message);
    } finally {
      setRestoring(false);
    }
  }, [renew]);

  useEffect(() => {
    restore();
  }, [restore]);

  const api = useCallback(
    async (path, options) => {
      if (signingOut.current) throw new Error('Идёт выход из панели');
      const previous = token.current;
      try {
        return await request(path, { ...options, token: previous });
      } catch (issue) {
        if (issue.status !== 401 || signingOut.current) throw issue;
        if (!token.current || previous === token.current) await renew();
        return request(path, { ...options, token: token.current });
      }
    },
    [renew],
  );

  async function logout() {
    if (signingOut.current) return;
    signingOut.current = true;
    try {
      await renewing.current?.catch(() => {});
      await request(`${endpoint}/logout`, { method: 'POST' });
      clearSession();
      setError('');
    } finally {
      signingOut.current = false;
    }
  }

  async function login(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      installSession(
        await request(`${endpoint}/login`, {
          method: 'POST',
          body: { username: fields.get('username'), password: fields.get('password') },
        }),
      );
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  if (restoring)
    return (
      <main className="w admin-main" role="status">
        Восстанавливаем сессию…
      </main>
    );
  if (profile) return children({ api, logout, username: profile.username });

  return (
    <main className="login-layout w">
      <section>
        <SiteBrand className="login-logo" src="/assets/logo.png" alt="SPACE ARENA" />
        <h1>{panel.title}</h1>
        <p className="muted">{panel.description}</p>
      </section>
      <form className="club-form login-form gl" onSubmit={login}>
        <h2>Вход</h2>
        <label>
          Логин
          <input name="username" autoComplete="username" required />
        </label>
        <label>
          Пароль
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn" disabled={busy}>
          {busy ? 'Входим…' : panel.signIn}
        </button>
      </form>
    </main>
  );
}

export function StaffHeader({ title, username, onLogout, loggingOut = false }) {
  return (
    <header className="hd">
      <div className="w hi club-header">
        <SiteBrand className="club-logo" src="/assets/logo.png" alt="SPACE ARENA" />
        <span className="table-indicator" title={username}>
          {title}
        </span>
        <button type="button" className="quiet-button" onClick={onLogout} disabled={loggingOut}>
          {loggingOut ? 'Выходим…' : 'Выйти'}
        </button>
      </div>
    </header>
  );
}
