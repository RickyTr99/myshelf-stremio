import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Navigate, useLocation } from 'react-router-dom';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { BTN_PRIMARY, INPUT, LABEL } from '../ui';
import { Logo } from '../components/Logo';

/** Centered frame of the pages outside the editor (login, setup). */
export function Gate({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-screen bg-page flex items-center justify-center px-4 py-10 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <div className={`w-full ${wide ? 'max-w-md' : 'max-w-sm'} animate-fadeIn`}>
        <div className="flex justify-center mb-10">
          <Logo />
        </div>
        {children}
      </div>
    </div>
  );
}

export default function Login() {
  const { t } = useI18n();
  const { setup, authenticated, login } = useSession();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (setup) return <Navigate to="/setup" replace />;
  if (authenticated) return <Navigate to={from && from !== '/login' ? from : '/home'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password || busy) return;
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? t('login.locked') : err instanceof ApiError && err.status === 401 ? t('login.wrong') : t('common.error'));
      setBusy(false);
    }
  };

  return (
    <Gate>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <label>
          <span className={LABEL}>{t('login.username')}</span>
          <input
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className={INPUT}
          />
        </label>
        <label>
          <span className={LABEL}>{t('login.password')}</span>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={INPUT}
          />
        </label>
        {error && <p className="text-sm text-red-500 dark:text-red-400">{error}</p>}
        <button type="submit" disabled={!username.trim() || !password || busy} className={BTN_PRIMARY}>
          {busy && <Loader2 size={16} className="animate-spin" />} {t('login.submit')}
        </button>
      </form>
    </Gate>
  );
}
