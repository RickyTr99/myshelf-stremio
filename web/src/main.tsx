import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { I18nProvider } from './i18n';
import { SessionProvider } from './session';
import { AccentProvider } from './accent';
import { startAutoUpdate } from './update';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AccentProvider>
      <I18nProvider>
        <SessionProvider>
          <App />
        </SessionProvider>
      </I18nProvider>
    </AccentProvider>
  </StrictMode>,
);

void startAutoUpdate();

// Service worker: makes the editor installable as an app. Not in development, where Vite serves the files.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}

// In the installed app on iOS a pinch or double tap zooms the whole interface with no way back (there is no browser
// bar to reset it), and it reopens zoomed. In a browser tab zoom stays allowed.
const standalone =
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
if (standalone) {
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover');
}
