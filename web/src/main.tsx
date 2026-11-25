import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { I18nProvider } from './i18n';
import { SessionProvider } from './session';
import { ThemeProvider } from './theme';
import { startAutoUpdate } from './update';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <I18nProvider>
        <SessionProvider>
          <App />
        </SessionProvider>
      </I18nProvider>
    </ThemeProvider>
  </StrictMode>,
);

void startAutoUpdate();
