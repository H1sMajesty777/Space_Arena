import { useEffect, useState } from 'react';
import { placeName } from '../../config/floor';
import { Modal } from '../Modal';

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    // The bar can run over plain HTTP on the local network.
    const focused = document.activeElement;
    const field = document.createElement('textarea');
    field.value = value;
    field.readOnly = true;
    field.className = 'table-access-copy-field';
    (focused?.closest('dialog') ?? document.body).append(field);
    field.select();
    try {
      if (!document.execCommand('copy')) throw new Error('Буфер обмена недоступен.');
    } finally {
      field.remove();
      focused?.focus();
    }
  }
}

export function EnrollmentCodes({ codes, setCodes, open, onClose }) {
  const [feedback, setFeedback] = useState('');
  const nextExpiry = codes.length
    ? Math.min(...codes.map((code) => Date.parse(code.expires_at)))
    : null;

  useEffect(() => {
    if (nextExpiry === null) return;
    const timer = setTimeout(
      () => {
        const now = Date.now();
        setCodes((previous) => previous.filter((entry) => Date.parse(entry.expires_at) > now));
      },
      Math.max(0, nextExpiry - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [nextExpiry, setCodes]);

  async function copy(value, message) {
    try {
      await copyText(value);
      setFeedback(message);
    } catch {
      setFeedback('Не удалось скопировать. Выделите код и скопируйте вручную.');
    }
  }

  if (!open) return null;

  const ordered = [...codes].sort((a, b) => a.number - b.number || a.pc_id - b.pc_id);
  const name = (entry) => {
    const place = placeName(entry.number);
    return entry.pc_name === place ? place : `${place} · ${entry.pc_name}`;
  };
  const list = ordered.map((entry) => `${name(entry)}\t${entry.enrollment_code}`).join('\n');

  return (
    <Modal title="Коды подключения" onClose={onClose} className="table-access-codes">
      {codes.length > 0 ? (
        <div className="club-form">
          <p className="muted">Введите код нужного ПК в Windows-агенте. Код действует 10 минут.</p>
          <div className="table-access-copy-actions">
            <button
              type="button"
              className="table-access-button"
              onClick={() => copy(list, 'Список кодов скопирован.')}
            >
              Скопировать список
            </button>
            <span className="muted" role="status">
              {feedback}
            </span>
          </div>
          <ul className="table-access-code-list">
            {ordered.map((entry) => (
              <li key={entry.pc_id}>
                <div>
                  <strong>{name(entry)}</strong>
                  <small>
                    До{' '}
                    {new Date(entry.expires_at).toLocaleTimeString('ru-RU', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </small>
                </div>
                <input
                  aria-label={`Код · ${name(entry)}`}
                  readOnly
                  autoComplete="off"
                  value={entry.enrollment_code}
                  onFocus={(event) => event.target.select()}
                />
                <button
                  type="button"
                  className="table-access-button"
                  aria-label={`Скопировать код · ${name(entry)}`}
                  onClick={() => copy(entry.enrollment_code, `Код скопирован · ${name(entry)}`)}
                >
                  Копировать
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="muted">Срок действия кодов истёк.</p>
      )}
    </Modal>
  );
}
