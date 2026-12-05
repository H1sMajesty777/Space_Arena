import { createRoot } from 'react-dom/client';
import { PublicPage } from './pages/PublicPage';
import './styles/arena.css';
import './styles/arena-mobile.css';
import './styles/winter.css';
import './styles/zones.css';

createRoot(document.getElementById('root')).render(<PublicPage />);
