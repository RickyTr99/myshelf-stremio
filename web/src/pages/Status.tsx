// Status: first-run checklist, whether a client uses the addon, how each external source is doing, rows whose last
// refresh failed (with a button to try again), server facts. Refreshed every 30 seconds.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Circle, Loader2, RefreshCw, Server, Smartphone, Wifi } from 'lucide-react';
import { api, type ProfileStatus, type ServerStatus, type SourceName, type SourceState } from '../api';
import { useI18n, type T } from '../i18n';
import { useProfiles } from '../profiles';
import { InfoTip } from '../components/InfoTip';
import { ago, clientName } from '../time';
import { CARD, CHIP, H1 } from '../ui';

type Health = 'ok' | 'warn' | 'error' | 'idle' | 'off';

const DOT: Record<Health, string> = {
  ok: 'bg-green-500',
  warn: 'bg-amber-500',
  error: 'bg-red-500',
  idle: 'bg-gray-300 dark:bg-gray-600',
  off: 'bg-gray-300 dark:bg-gray-600',
};

/** Sources in display order; `key` marks the ones that need the user's key. */
const SOURCES: Array<{ name: SourceName; key?: keyof ServerStatus['keys']; optional?: boolean }> = [
  { name: 'tmdb', key: 'tmdb' },
  { name: 'trakt', key: 'trakt' },
  { name: 'mdblist', key: 'mdblist' },
  { name: 'tvdb', key: 'tvdb' },
  { name: 'anilist' },
  { name: 'arm' },
  { name: 'kitsu' },
  { name: 'animelists' },
  { name: 'flixpatrol', optional: true },
];

function health(s: SourceState | undefined, hasKey: boolean): Health {
  if (!hasKey) return 'off';
  if (!s || (!s.lastOk && !s.lastError)) return 'idle';
  if (s.lastError && (!s.lastOk || s.lastError > s.lastOk)) return 'error';
  if (s.errors > 0 && s.lastError && Date.now() - s.lastError < 3_600_000) return 'warn';
  return 'ok';
}

export function Section({ title, icon, tip, children, className = '' }: { title: string; icon?: React.ReactNode; tip?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`${CARD} p-5 sm:p-6 flex flex-col gap-3 ${className}`}>
      <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-gray-900 dark:text-white">
        {icon}
        {title}
        {tip && <InfoTip label={title}>{tip}</InfoTip>}
      </h2>
      {children}
    </section>
  );
}

/** First-run steps: TMDB key, a profile with rows, the addon installed in a client. Hidden once all are done. */
export function SetupSteps({ status, profile }: { status: ServerStatus; profile?: ProfileStatus }) {
  const { t } = useI18n();
  const { current } = useProfiles();
  const steps = [
    { done: status.keys.tmdb, label: t('status.step_key'), to: '/settings' },
    { done: (current?.catalogs ?? 0) > 0, label: t('status.step_rows'), to: '/home' },
    { done: Boolean(profile?.seen.manifest), label: t('status.step_install'), to: '/install' },
  ];
  if (steps.every((s) => s.done)) return null;
  return (
    <section className={`${CARD} p-4 sm:p-5 border-accent-600/40 dark:border-accent-400/40`}>
      <h2 className="font-display text-lg font-semibold text-gray-900 dark:text-white mb-3">{t('status.setup')}</h2>
      <ol className="grid sm:grid-cols-3 gap-2">
        {steps.map((s, i) => (
          <li key={s.to}>
            <Link
              to={s.to}
              className={`flex items-center gap-2.5 h-full rounded-xl px-3 py-2.5 text-sm transition-colors ${
                s.done ? 'text-gray-400 dark:text-gray-500' : 'bg-accent-100/60 dark:bg-accent-400/10 text-gray-800 dark:text-gray-100 hover:bg-accent-100 dark:hover:bg-accent-400/20'
              }`}
            >
              {s.done ? <CheckCircle2 size={18} className="text-green-600 shrink-0" /> : <Circle size={18} className="text-accent-600 shrink-0" />}
              <span>
                <span className="font-semibold">{i + 1}.</span> {s.label}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

function SourceRow({ name, state, hasKey, t, lang }: { name: SourceName; state?: SourceState; hasKey: boolean; t: T; lang: 'it' | 'en' }) {
  const h = health(state, hasKey);
  let detail: string;
  if (h === 'off') detail = t('status.no_key');
  else if (h === 'idle') detail = t('status.unused');
  else if (h === 'error') detail = `${t('status.failing')} · ${state!.lastMessage ?? ''} · ${ago(state!.lastError!, lang)}`;
  else detail = `${t('status.ok')} · ${ago(state!.lastOk!, lang)}${h === 'warn' ? ` · ${t('status.errors', { n: state!.errors })}` : ''}`;
  const q = state?.quota;
  return (
    <li className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
      <span className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${DOT[h]}`} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium text-gray-800 dark:text-gray-100">{t(`status.src_${name}`)}</span>
          <span className="text-xs text-gray-400">{t(`status.use_${name}`)}</span>
        </div>
        <p className={`text-xs ${h === 'error' ? 'text-red-600 dark:text-red-400' : h === 'warn' ? 'text-amber-700 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'}`}>
          {h === 'off' ? <Link to="/settings" className="underline underline-offset-2">{detail}</Link> : detail}
        </p>
        {q && (
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1.5 flex-1 max-w-48 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
              <div className={`h-full rounded-full ${q.remaining / q.limit < 0.1 ? 'bg-red-500' : 'bg-accent-400'}`} style={{ width: `${Math.max(2, (100 * (q.limit - q.remaining)) / q.limit)}%` }} />
            </div>
            <span className="text-[11px] text-gray-500 dark:text-gray-400">{t('status.quota', { used: q.limit - q.remaining, limit: q.limit })}</span>
          </div>
        )}
      </div>
      {state && state.ok + state.errors > 0 && <span className="text-[11px] text-gray-400 tabular-nums whitespace-nowrap">{state.ok + state.errors}</span>}
    </li>
  );
}

export default function Status() {
  const { t, lang } = useI18n();
  const { current } = useProfiles();
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<ServerStatus>('/status').then(setStatus).catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  if (!status) return <div className="flex justify-center py-16 text-gray-400"><Loader2 className="animate-spin" /></div>;
  const profile = status.profiles.find((p) => p.slug === current?.slug);

  const refresh = async (type: string, id: string) => {
    if (!current) return;
    setBusy(`${type}:${id}`);
    try {
      await api(`/profiles/${current.slug}/rows/${type}/${encodeURIComponent(id)}/refresh`, { method: 'POST' });
    } finally {
      setBusy(null);
      load();
    }
  };

  const seen = profile?.seen ?? {};
  const lastClient = seen.manifest ?? seen.catalog ?? seen.meta;
  const shown = SOURCES.filter((s) => !s.optional || status.sources[s.name]);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className={H1}>{t('status.title')}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('status.since', { x: ago(status.startedAt, lang) })}</p>
      </div>

      <SetupSteps status={status} profile={profile} />

      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <div className="flex flex-col gap-4">
          <Section title={t('status.client')} tip={t('status.counts_hint')} icon={<Smartphone size={18} className="text-gray-400" />}>
            {lastClient ? (
              <>
                <p className="text-sm text-gray-700 dark:text-gray-200">
                  <span className="font-semibold">{clientName(lastClient.ua) ?? t('status.a_client')}</span> · {ago(Math.max(...Object.values(seen).map((x) => x!.at)), lang)}
                </p>
                <dl className="grid grid-cols-3 gap-2 text-center">
                  {(['manifest', 'catalog', 'meta'] as const).map((k) => (
                    <div key={k} className="rounded-xl bg-gray-50 dark:bg-gray-800/60 py-2.5 px-1">
                      <dt className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">{t(`status.req_${k}`)}</dt>
                      <dd className="text-lg font-bold text-gray-800 dark:text-gray-100 tabular-nums">{profile?.counts[k] ?? 0}</dd>
                      <dd className="text-[11px] text-gray-400">{seen[k] ? ago(seen[k]!.at, lang) : '—'}</dd>
                    </div>
                  ))}
                </dl>
                {profile && !profile.meta && <p className="text-xs text-gray-500 dark:text-gray-400">{t('status.meta_off')}</p>}
              </>
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t('status.never')} <Link to="/install" className="text-accent-700 dark:text-accent-300 underline underline-offset-2">{t('status.install_now')}</Link>
              </p>
            )}
          </Section>

          <Section title={t('status.rows')} icon={<AlertTriangle size={18} className="text-gray-400" />}>
            {!profile || profile.failing.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-green-700 dark:text-green-400">
                <CheckCircle2 size={16} /> {t('status.rows_ok')}
              </p>
            ) : (
              <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                {profile.failing.map((c) => (
                  <li key={`${c.type}:${c.id}`} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-gray-800 dark:text-gray-100 truncate">{c.name}</span>
                        <span className={`${CHIP} bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300`}>{t(`type.${c.type}`)}</span>
                        <span className={`${CHIP} ${c.failure.stale ? 'bg-amber-100 dark:bg-amber-400/15 text-amber-800 dark:text-amber-300' : 'bg-red-100 dark:bg-red-400/15 text-red-700 dark:text-red-300'}`}>
                          {t(c.failure.stale ? 'status.stale' : 'status.failed')}
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                        {c.failure.message} · {ago(c.failure.at, lang)}
                        {c.lastGood ? ` · ${t('status.serving', { n: c.lastGood.count, x: ago(c.lastGood.at, lang) })}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void refresh(c.type, c.id)}
                      disabled={busy !== null}
                      className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-gray-500 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
                      title={t('home.refresh')}
                      aria-label={t('home.refresh')}
                    >
                      <RefreshCw size={16} className={busy === `${c.type}:${c.id}` ? 'animate-spin' : ''} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {profile && profile.unavailable > 0 && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('status.unavailable', { n: profile.unavailable })} <Link to="/settings" className="underline underline-offset-2">{t('status.keys_link')}</Link>
              </p>
            )}
          </Section>
        </div>

        <div className="flex flex-col gap-4">
          <Section title={t('status.sources')} icon={<Wifi size={18} className="text-gray-400" />}>
            <ul className="divide-y divide-gray-100 dark:divide-gray-800">
              {shown.map((s) => (
                <SourceRow
                  key={s.name}
                  name={s.name}
                  // The anime list is read from disk at start: loaded counts as working even without a download yet.
                  state={s.name === 'animelists' && status.animeList.entries && !status.sources.animelists?.lastError
                    ? { ok: status.sources.animelists?.ok ?? 0, errors: 0, lastOk: status.animeList.fileAt ?? status.animeList.loadedAt }
                    : status.sources[s.name]}
                  hasKey={s.key ? status.keys[s.key] : true}
                  t={t}
                  lang={lang}
                />
              ))}
            </ul>
          </Section>

          <Section title={t('status.server')} icon={<Server size={18} className="text-gray-400" />}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-gray-500 dark:text-gray-400">{t('status.version')}</dt>
              <dd className="text-gray-800 dark:text-gray-100 font-mono text-xs self-center">{status.version}</dd>
              <dt className="text-gray-500 dark:text-gray-400">{t('status.anime_list')}</dt>
              <dd className="text-gray-800 dark:text-gray-100">
                {status.animeList.entries ? t('status.anime_entries', { n: status.animeList.entries.toLocaleString(lang) }) : '—'}
                {status.animeList.fileAt ? <span className="text-gray-400"> · {ago(status.animeList.fileAt, lang)}</span> : null}
              </dd>
            </dl>
          </Section>
        </div>
      </div>
    </div>
  );
}
