import { Component } from 'react';
import { createRoot } from 'react-dom/client';
import { ScrollProgress } from './components/ScrollProgress';
import { Sky } from './components/Sky';
import './styles/winter.css';

class PageErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="w" style={{ paddingTop: 100 }} role="alert">
          <h1>Не удалось открыть страницу</h1>
          <p>Обновите страницу. Если ошибка повторится, обратитесь к администратору клуба.</p>
          <button className="btn" onClick={() => location.reload()}>
            Обновить
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}

export function mountClubPage(Page, { cursorGlow = false, scrollProgress = false } = {}) {
  createRoot(document.getElementById('root')).render(
    <PageErrorBoundary>
      <Sky cursorGlow={cursorGlow} />
      {scrollProgress && <ScrollProgress />}
      <Page />
    </PageErrorBoundary>,
  );
}
