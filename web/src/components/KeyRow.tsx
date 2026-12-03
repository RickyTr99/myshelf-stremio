// One API key: status, a field to paste a new one (checked by the server before saving), check and delete.
// Used by Settings and by the setup wizard.
import { useState } from 'react';
import { AlertTriangle, Check, ExternalLink, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { ApiError, api } from '../api';
import { ConfirmPopover } from './ConfirmPopover';
import { InfoTip } from './InfoTip';
import { useI18n } from '../i18n';
import { BTN_ICON, BTN_PRIMARY, BTN_SECONDARY, CHIP } from '../ui';
import { FIELD_CONTROL } from './Field';

export type KeyName = 'tmdb' | 'trakt' | 'mdblist' | 'tvdb';
export interface KeyStatus { set: boolean; hint: string; check?: 'ok' | 'unreachable' }
const KEY_LINKS: Record<KeyName, string> = {
  tmdb: 'https://www.themoviedb.org/settings/api',
  trakt: 'https://trakt.tv/oauth/applications',
  mdblist: 'https://mdblist.com/preferences/',
  tvdb: 'https://thetvdb.com/api-information',
};

export function KeyRow({ name, status, onChange }: { name: KeyName; status: KeyStatus; onChange: (s: KeyStatus) => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState<'save' | 'check' | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const put = async (v: string) => {
    setBusy('save');
    setMessage(null);
    try {
      const r = await api<KeyStatus>(`/keys/${name}`, { method: 'PUT', body: { value: v } });
      onChange(r);
      setValue('');
      if (r.check === 'unreachable') setMessage({ ok: false, text: t('keys.saved_unverified') });
      else if (v) setMessage({ ok: true, text: t('keys.valid') });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof ApiError && e.status === 422 ? t('keys.invalid') : t('common.error') });
    } finally {
      setBusy(null);
    }
  };

  const check = async () => {
    setBusy('check');
    setMessage(null);
    try {
      const r = await api<{ check: string }>(`/keys/${name}/check`, { method: 'POST' });
      setMessage(
        r.check === 'ok' ? { ok: true, text: t('keys.valid') } : { ok: false, text: t(r.check === 'invalid' ? 'keys.invalid' : 'keys.unreachable') },
      );
    } catch {
      setMessage({ ok: false, text: t('common.error') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-2.5 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <KeyRound size={16} className="text-gray-400" />
        <span className="font-medium text-gray-800 dark:text-gray-100">{t(`keys.${name}`)}</span>
        <InfoTip label={t(`keys.${name}`)}>{t(`keys.${name}_hint`)}</InfoTip>
        {status.set ? (
          <span className={`${CHIP} bg-green-100 dark:bg-green-400/15 text-green-800 dark:text-green-300`}>
            {t('keys.set')} {status.hint}
          </span>
        ) : (
          <span className={`${CHIP} bg-amber-100 dark:bg-amber-400/15 text-amber-800 dark:text-amber-300`}>
            {t(name === 'tmdb' ? 'keys.required' : 'keys.missing')}
          </span>
        )}
        <a href={KEY_LINKS[name]} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs text-gray-500 hover:text-accent-700 dark:hover:text-accent-300">
          {t('keys.get')} <ExternalLink size={12} />
        </a>
      </div>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) void put(value.trim());
        }}
      >
        <input
          className={`${FIELD_CONTROL} min-w-0 flex-1 basis-40 font-mono text-[13px] placeholder:font-sans`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={status.set ? t('keys.replace') : t('keys.paste')}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="submit" className={BTN_PRIMARY} disabled={!value.trim() || busy !== null}>
          {busy === 'save' && <Loader2 size={16} className="animate-spin" />} {t('common.save')}
        </button>
        {status.set && (
          <button type="button" className={BTN_SECONDARY} disabled={busy !== null} onClick={check}>
            {busy === 'check' && <Loader2 size={16} className="animate-spin" />} {t('keys.check')}
          </button>
        )}
        {status.set && (
          <div className="relative">
            <button type="button" className={BTN_ICON} disabled={busy !== null} onClick={() => setConfirmClear((v) => !v)} aria-label={t('common.delete')} title={t('common.delete')}>
              <Trash2 size={17} />
            </button>
            <ConfirmPopover
              open={confirmClear}
              align="right"
              message={t('keys.clear_confirm')}
              confirmLabel={t('common.delete')}
              onCancel={() => setConfirmClear(false)}
              onConfirm={() => {
                setConfirmClear(false);
                void put('');
              }}
            />
          </div>
        )}
      </form>
      {message && (
        <p className={`text-sm flex items-center gap-1.5 ${message.ok ? 'text-green-700 dark:text-green-400' : 'text-amber-700 dark:text-amber-400'}`}>
          {message.ok ? <Check size={15} /> : <AlertTriangle size={15} />} {message.text}
        </p>
      )}
    </div>
  );
}
