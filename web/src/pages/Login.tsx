import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import { BTN_PRIMARY, CARD, INPUT, LABEL, pointerFine } from '../ui';

export default function Login() {
  const { t } = useI18n();
  const { enabled, login } = useSession();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError('');
    try {
      await login(password);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? t('login.locked') : err instanceof ApiError && err.status === 401 ? t('login.wrong') : t('common.error'));
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-page flex items-center justify-center px-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className={`${CARD} w-full max-w-sm p-6 sm:p-8 shadow-[0_4px_24px_rgba(60,45,30,.08)] animate-fadeIn`}>
        <p className="tracking-tight leading-none text-gray-800 dark:text-white text-2xl mb-6">
          <span className="font-extrabold">My</span>
          <span className="font-light">Shelf</span>
        </p>
        {enabled ? (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <label>
              <span className={LABEL}>{t('login.password')}</span>
              <input
                type="password"
                autoComplete="current-password"
                autoFocus={pointerFine()}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={INPUT}
              />
            </label>
            {error && <p className="text-sm text-red-500 dark:text-red-400">{error}</p>}
            <button type="submit" disabled={!password || busy} className={BTN_PRIMARY}>
              {busy && <Loader2 size={16} className="animate-spin" />} {t('login.submit')}
            </button>
          </form>
        ) : (
          <div>
            <p className="font-semibold text-gray-800 dark:text-gray-100">{t('login.disabled')}</p>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t('login.disabled_hint')}</p>
          </div>
        )}
      </div>
    </div>
  );
}
