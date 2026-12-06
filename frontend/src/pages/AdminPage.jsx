import { useEffect, useRef, useState } from 'react';
import { StaffHeader, StaffPanel } from '../components/StaffPanel';
import { AdminIcon } from '../components/admin/AdminIcon';
import { AgentDashboard } from '../components/admin/AgentDashboard';
import '../styles/admin.css';

const sections = {
  overview: 'Обзор',
  history: 'Статистика',
  events: 'Журнал',
};

function currentSection() {
  const hash = window.location.hash.slice(1);
  return Object.hasOwn(sections, hash) ? hash : 'overview';
}

export function AdminPage() {
  return <StaffPanel role="admin">{(session) => <AdminWorkspace {...session} />}</StaffPanel>;
}

function AdminWorkspace({ api, logout, username }) {
  const [section, setSection] = useState(currentSection);
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const main = useRef(null);
  const previousSection = useRef(section);

  useEffect(() => {
    function syncSection() {
      setSection(currentSection());
    }

    window.addEventListener('hashchange', syncSection);
    return () => window.removeEventListener('hashchange', syncSection);
  }, []);

  useEffect(() => {
    if (previousSection.current === section) return;
    previousSection.current = section;
    main.current.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [section]);

  async function signOut() {
    setError('');
    setLeaving(true);
    try {
      await logout();
    } catch (issue) {
      setError(issue.message);
    } finally {
      setLeaving(false);
    }
  }

  return (
    <>
      <StaffHeader
        title="Администратор"
        username={username}
        onLogout={signOut}
        loggingOut={leaving}
      />
      <main
        className="w admin-main admin-workspace"
        ref={main}
        tabIndex={-1}
        aria-labelledby="agent-title"
      >
        {error && (
          <p className="admin-notice" role="alert">
            {error}
          </p>
        )}
        <AgentDashboard api={api} section={section}>
          <nav className="admin-tabs agent-nav" aria-label="Разделы панели администратора">
            {Object.entries(sections).map(([id, label]) => (
              <a
                key={id}
                href={`#${id}`}
                className={section === id ? 'active' : undefined}
                aria-current={section === id ? 'page' : undefined}
              >
                <AdminIcon name={id} />
                {label}
              </a>
            ))}
          </nav>
        </AgentDashboard>
      </main>
    </>
  );
}
