const paths = {
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  history: 'M3 3v18h18 M8 16v-4 M13 16V8 M18 16V5',
  events: 'M8 6h12 M8 12h12 M8 18h12 M4 6h.01 M4 12h.01 M4 18h.01',
  monitor: 'M3 4h18v13H3z M8 21h8 M12 17v4',
  search: 'M15.5 15.5L21 21 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  right: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  refresh: 'M20 7v5h-5 M4 17v-5h5 M6 8a7 7 0 0 1 12-1l2 5 M4 12l2 5a7 7 0 0 0 12-1',
};

export function AdminIcon({ name }) {
  return (
    <svg
      className="admin-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
