import { createRoot } from 'react-dom/client';
import './style.css';

const root = createRoot(document.getElementById('root')!);
if (location.pathname.replace(/\/$/, '') === '/race') {
  void import('./racing/RacingPage.tsx').then(({ RacingPage }) => root.render(<RacingPage />));
} else {
  void import('./App.tsx').then(({ App }) => root.render(<App />));
}
