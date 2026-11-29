// Nuvio account link (Settings → Nuvio) and "Send to Nuvio" (Install): the server writes the addon, the collections
// and the home order to the chosen Nuvio profiles through Nuvio's sync API.
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Link2, Loader2, Send, Unlink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../api';
import { useI18n } from '../i18n';
import { ago } from '../time';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui';
import { ConfirmPopover } from './ConfirmPopover';
import { Disclosure, Field, FieldList, FIELD_CONTROL } from './Field';
import { InfoTip } from './InfoTip';

export interface NuvioStatus { linked: boolean; email?: string; server: string; customKey: boolean }
interface NuvioProfile { index: number; name: string; color?: string; sharedAddons: boolean }
interface PushResult { index: number; ok: boolean; addon?: 'added' | 'present' | 'shared_missing'; collections?: number; rows?: number; error?: string }
interface Targets { profiles: NuvioProfile[]; targets: number[]; pushed?: { at: number; results: PushResult[] } }

export function useNuvioStatus() {
  const [status, setStatus] = useState<NuvioStatus | null>(null);
  useEffect(() => {
    api<NuvioStatus>('/nuvio').then(setStatus).catch(() => setStatus(null));
  }, []);
  return [status, setStatus] as const;
}

export function NuvioAccount() {
  const { t } = useI18n();
  const [status, setStatus] = useNuvioStatus();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServer] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'invalid' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState(false);
  if (!status) return null;

  const link = async () => {
    setState('busy');
    try {
      const body = { email: email.trim(), password, ...(server !== null ? { server: server.trim() } : {}), ...(key.trim() ? { key: key.trim() } : {}) };
      setStatus(await api<NuvioStatus>('/nuvio/link', { method: 'POST', body }));
      setPassword('');
      setKey('');
      setState('idle');
    } catch (e) {
      const invalid = e instanceof ApiError && e.status === 422;
      setMessage(e instanceof ApiError && e.status === 502 ? e.message : '');
      setState(invalid ? 'invalid' : 'error');
    }
  };

  const unlink = async () => {
    setState('busy');
    try {
      setStatus(await api<NuvioStatus>('/nuvio/unlink', { method: 'POST', body: {} }));
      setState('idle');
    } catch {
      setState('error');
    }
  };

  if (status.linked) {
    return (
      <FieldList>
        <Field label={t('nuvio.account')} hint={t('nuvio.account_hint')}>
          <span className="text-sm text-gray-600 dark:text-gray-300 truncate">{status.email}</span>
          <div className="relative">
            <button type="button" className={BTN_SECONDARY} disabled={state === 'busy'} onClick={() => setConfirm((v) => !v)}>
              {state === 'busy' ? <Loader2 size={16} className="animate-spin" /> : <Unlink size={16} />} {t('nuvio.unlink')}
            </button>
            <ConfirmPopover
              open={confirm}
              align="right"
              message={t('nuvio.unlink_confirm')}
              confirmLabel={t('nuvio.unlink')}
              onCancel={() => setConfirm(false)}
              onConfirm={() => {
                setConfirm(false);
                void unlink();
              }}
            />
          </div>
        </Field>
        {status.server && <Field label={t('nuvio.server')}><span className="font-mono text-xs text-gray-500 dark:text-gray-400 truncate">{status.server}</span></Field>}
      </FieldList>
    );
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (email.trim() && password) void link();
      }}
    >
      <FieldList>
        <Field label={t('nuvio.email')} hint={t('nuvio.account_hint')}>
          <input className={`${FIELD_CONTROL} w-64`} type="email" name="nuvio-email" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('login.password')}>
          <input className={`${FIELD_CONTROL} w-64`} type="password" name="nuvio-password" autoComplete="off" maxLength={512} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Disclosure label={t('nuvio.advanced')} hint={t('nuvio.advanced_hint')} summary={status.server || 'api.nuvio.tv'}>
          <div className="flex flex-col gap-2">
            <input className={`${FIELD_CONTROL} w-full font-mono`} placeholder="https://api.nuvio.tv" spellCheck={false} value={server ?? status.server} onChange={(e) => setServer(e.target.value)} />
            <input className={`${FIELD_CONTROL} w-full font-mono`} type="password" autoComplete="off" placeholder={t(status.customKey ? 'nuvio.key_custom' : 'nuvio.key')} spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
          </div>
        </Disclosure>
      </FieldList>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={BTN_PRIMARY} disabled={!email.trim() || !password || state === 'busy'}>
          {state === 'busy' ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />} {t('nuvio.link')}
        </button>
        {state === 'invalid' && <span className="text-sm text-red-600 dark:text-red-400">{t('login.wrong')}</span>}
        {state === 'error' && <span className="text-sm text-red-600 dark:text-red-400 break-words">{message || t('common.error')}</span>}
      </div>
    </form>
  );
}

/** "Send to Nuvio" for the current profile: Nuvio profiles to write to, last send. */
export function NuvioPush({ slug }: { slug: string }) {
  const { t, lang } = useI18n();
  const [status] = useNuvioStatus();
  const [data, setData] = useState<Targets | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'busy' | 'expired' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const fail = (e: unknown) => {
    setMessage(e instanceof ApiError && e.status === 502 ? e.message : '');
    setState(e instanceof ApiError && e.status === 409 ? 'expired' : 'error');
  };

  const load = useCallback(() => {
    setState('loading');
    api<Targets>(`/profiles/${slug}/nuvio`)
      .then((d) => {
        setData(d);
        const known = d.targets.filter((i) => d.profiles.some((p) => p.index === i));
        setChosen(known.length ? known : d.profiles.slice(0, 1).map((p) => p.index));
        setState('idle');
      })
      .catch(fail);
  }, [slug]);
  useEffect(() => {
    if (status?.linked) load();
  }, [status?.linked, load]);

  const send = async () => {
    setState('busy');
    try {
      const r = await api<Targets & { results: PushResult[] }>(`/profiles/${slug}/nuvio`, { method: 'POST', body: { profiles: chosen } });
      setData((d) => (d ? { ...d, targets: r.targets, pushed: r.pushed } : d));
      setState('idle');
    } catch (e) {
      fail(e);
    }
  };

  if (!status) return null;
  const title = (
    <h2 className="flex items-center gap-2 font-display text-base sm:text-lg font-medium text-gray-900 dark:text-white">
      {t('nuvio.push_title')}
      <InfoTip label={t('nuvio.push_title')}>{t('nuvio.push_hint')}</InfoTip>
    </h2>
  );
  if (!status.linked || state === 'expired') {
    return (
      <section className="flex flex-col gap-3 pt-4 border-t border-gray-200 dark:border-white/[0.07]">
        {title}
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/settings/nuvio" className={BTN_SECONDARY}>
            <Link2 size={16} /> {t(state === 'expired' ? 'nuvio.relink' : 'nuvio.link')}
          </Link>
          {state === 'expired' && <span className="text-sm text-amber-700 dark:text-amber-400">{t('nuvio.expired')}</span>}
        </div>
      </section>
    );
  }

  const name = (i: number) => data?.profiles.find((p) => p.index === i)?.name ?? `#${i}`;
  const pushed = data?.pushed;
  return (
    <section className="flex flex-col gap-3 pt-4 border-t border-gray-200 dark:border-white/[0.07]">
      {title}
      {state === 'loading' && !data ? (
        <Loader2 size={18} className="animate-spin text-gray-400" />
      ) : data && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('nuvio.profiles')}>
            {data.profiles.map((p) => {
              const on = chosen.includes(p.index);
              return (
                <button
                  key={p.index}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChosen((c) => (on ? c.filter((x) => x !== p.index) : [...c, p.index].sort()))}
                  className={`press btn-key h-9 px-3 rounded-lg text-sm flex items-center gap-2 ${on ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'}`}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color ?? '#6b7280', opacity: on ? 1 : 0.35 }} />
                  {p.name}
                  {on && <Check size={14} className="text-accent-300" />}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={BTN_PRIMARY} disabled={!chosen.length || state === 'busy'} onClick={() => void send()}>
              {state === 'busy' ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} {t('nuvio.send')}
            </button>
            {state === 'error' && <span className="text-sm text-red-600 dark:text-red-400 break-words">{message || t('common.error')}</span>}
            {pushed && state !== 'error' && (
              <span className="text-xs text-gray-500 dark:text-gray-400">{t('nuvio.sent', { x: ago(pushed.at, lang) })}</span>
            )}
          </div>
          {pushed && (
            <ul className="flex flex-col gap-1.5">
              {pushed.results.map((r) => (
                <li key={r.index} className={`flex items-start gap-1.5 text-xs ${r.ok && r.addon !== 'shared_missing' ? 'text-green-700 dark:text-green-400' : 'text-amber-700 dark:text-amber-400'}`}>
                  {r.ok && r.addon !== 'shared_missing' ? <Check size={14} className="shrink-0" /> : <AlertTriangle size={14} className="shrink-0" />}
                  <span className="break-words">
                    {name(r.index)}: {r.ok ? t('nuvio.result', { rows: r.rows ?? 0, collections: r.collections ?? 0 }) : r.error}
                    {r.addon === 'shared_missing' && ` · ${t('nuvio.shared_missing', { x: name(1) })}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {state === 'error' && !data && <span className="text-sm text-red-600 dark:text-red-400 break-words">{message || t('common.error')}</span>}
    </section>
  );
}
