// Status: first-run checklist, whether a client uses the addon, how each external source is doing, rows whose last
// refresh failed (with a button to try again), server facts, what AI clients did (AI access on). Refreshed every 30 seconds.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Loader2, RefreshCw } from 'lucide-react';
import { peek, remember } from '../memo';
import { api, type AiAction, type ProfileStatus, type ServerStatus, type SourceName, type SourceState, type ViewerStatus } from '../api';
import { useI18n, type T } from '../i18n';
import { useProfiles } from '../profiles';
import { InfoTip } from '../components/InfoTip';
import { ago, clientName } from '../time';
import { BTN_GHOST, H1 } from '../ui';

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
  { name: 'imdb' },
];

function health(s: SourceState | undefined, hasKey: boolean): Health {
  if (!hasKey) return 'off';
  if (!s || (!s.lastOk && !s.lastError)) return 'idle';
  if (s.lastError && (!s.lastOk || s.lastError > s.lastOk)) return 'error';
  if (s.errors > 0 && s.lastError && Date.now() - s.lastError < 3_600_000) return 'warn';
  return 'ok';
}

/** Section without a box: a title over a hairline, then its rows. */
function Section({ title, tip, aside, children, className = '' }: { title: string; tip?: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`flex flex-col ${className}`}>
      <h2 className="flex items-center gap-2 pb-3 border-b border-gray-200 dark:border-white/[0.07] font-display text-lg font-medium text-gray-900 dark:text-white">
        {title}
        {tip && <InfoTip label={title}>{tip}</InfoTip>}
        {aside && <span className="ml-auto font-sans text-[13px] font-normal tracking-normal text-gray-500 dark:text-gray-400">{aside}</span>}
      </h2>
      {children}
    </section>
  );
}

const AI_SHOWN = 8;

/** Last tool calls of AI clients that changed something or failed, newest first. */
function AiLog({ actions, profiles }: { actions: AiAction[]; profiles: number }) {
  const { t, lang } = useI18n();
  const [all, setAll] = useState(false);
  const shown = all ? actions : actions.slice(0, AI_SHOWN);
  return (
    <Section title={t('status.ai')} tip={t('status.ai_info')}>
      {actions.length === 0 ? (
        <p className="py-4 text-sm text-gray-500 dark:text-gray-400">{t('status.ai_none')}</p>
      ) : (
        <>
          <ul>
            {shown.map((a, i) => (
              <li key={`${a.at}-${i}`} className="flex items-center gap-3 py-3 border-b border-gray-200 dark:border-white/[0.07] last:border-b-0">
                <span className={`w-2 h-2 rounded-full shrink-0 ${a.ok ? 'bg-green-500' : 'bg-red-500'}`} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[13px] text-gray-900 dark:text-white truncate">{a.tool}</span>
                    {a.error && <InfoTip label={a.tool}>{a.error}</InfoTip>}
                  </p>
                  <p className="text-[13px] text-gray-500 dark:text-gray-400 truncate">
                    {a.client}{profiles > 1 && a.profile ? ` · ${a.profile}` : ''} · {ago(a.at, lang)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {actions.length > AI_SHOWN && (
            <button type="button" className={`${BTN_GHOST} self-start mt-2`} onClick={() => setAll(!all)}>
              {all ? t('status.ai_less') : t('status.ai_all', { n: actions.length })}
            </button>
          )}
        </>
      )}
    </Section>
  );
}

/** "For you": each Nuvio profile with its own addon URL, when its picks were computed and from what, or why not. */
function ForYouStatus({ viewers }: { viewers: ViewerStatus[] }) {
  const { t, lang } = useI18n();
  return (
    <Section title={t('status.foryou')} tip={t('status.foryou_info')}>
      <ul>
        {viewers.map((v) => {
          const failed = v.error && (!v.at || v.error.at > v.at);
          const h: Health = failed ? 'error' : v.at ? 'ok' : 'idle';
          const label = v.name ?? `#${v.profile}`;
          return (
            <li key={v.id} className="flex items-center gap-3 py-3 border-b border-gray-200 dark:border-white/[0.07] last:border-b-0">
              <span className={`w-2 h-2 rounded-full shrink-0 ${DOT[h]}`} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 min-w-0">
                  <span className="text-[14px] text-gray-900 dark:text-white truncate">{label}</span>
                  {v.email && <span className="text-[13px] text-gray-500 dark:text-gray-400 truncate">{v.email}</span>}
                  {failed && <InfoTip label={label}>{v.error!.error === 'auth' ? t('status.foryou_auth') : v.error!.error}</InfoTip>}
                </p>
                <p className="text-[13px] text-gray-500 dark:text-gray-400 truncate">
                  {v.at
                    ? [
                        t('status.foryou_seeds', { n: v.seeds ?? 0, l: v.library ?? 0 }),
                        t('status.foryou_picks', { m: v.picks?.movie ?? 0, s: v.picks?.series ?? 0 }),
                        t('status.foryou_because', { n: (v.because?.movie ?? 0) + (v.because?.series ?? 0) }),
                        ago(v.at, lang),
                      ].join(' · ')
                    : v.queued ? t('status.foryou_queued') : failed ? ago(v.error!.at, lang) : t('status.foryou_never')}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** First-run steps: TMDB key, a profile with rows, the addon installed in a client. Hidden once all are done. */
function SetupSteps({ status, profile }: { status: ServerStatus; profile?: ProfileStatus }) {
  const { t } = useI18n();
  const { current } = useProfiles();
  const steps = [
    { done: status.keys.tmdb, label: t('status.step_key'), to: '/settings/keys' },
    { done: (current?.catalogs ?? 0) > 0, label: t('status.step_rows'), to: '/home' },
    { done: Boolean(profile?.seen.manifest), label: t('status.step_install'), to: '/install' },
  ];
  if (steps.every((s) => s.done)) return null;
  return (
    <ol className="flex flex-wrap items-center gap-2">
      {steps.map((s, i) => (
        <li key={s.to} className="flex items-center gap-2">
          {i > 0 && <span aria-hidden="true" className="w-6 h-px bg-gray-300 dark:bg-gray-700" />}
          <Link
            to={s.to}
            className={`press inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-[13.5px] font-medium ${
              s.done
                ? 'text-gray-400 dark:text-gray-500'
                : 'bg-accent-400 text-accent-50 hover:bg-accent-500'
            }`}
          >
            {s.done ? <Check size={16} className="text-emerald-500" /> : <span className="tabular-nums">{i + 1}</span>}
            {s.label}
          </Link>
        </li>
      ))}
    </ol>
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
    <li className="flex items-start gap-3 py-3.5 border-b border-gray-200 dark:border-white/[0.07] last:border-b-0">
      <span className={`mt-[7px] w-2 h-2 rounded-full shrink-0 ${DOT[h]}`} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold text-gray-900 dark:text-white">{t(`status.src_${name}`)}</span>
          <span className="text-[13px] text-gray-500 dark:text-gray-400">{t(`status.use_${name}`)}</span>
        </div>
        <p className={`mt-0.5 text-[13px] ${h === 'error' ? 'text-red-600 dark:text-red-400' : h === 'warn' ? 'text-amber-700 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'}`}>
          {h === 'off' ? <Link to="/settings/keys" className="underline underline-offset-2">{detail}</Link> : detail}
        </p>
        {q && (
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1 flex-1 max-w-56 rounded-full bg-gray-200 dark:bg-gray-800 overflow-hidden">
              <div className={`h-full rounded-full spring ${q.remaining / q.limit < 0.1 ? 'bg-red-500' : 'bg-accent-400'}`} style={{ width: `${Math.max(2, (100 * (q.limit - q.remaining)) / q.limit)}%` }} />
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
  const [status, setStatus] = useState<ServerStatus | null>(() => peek<ServerStatus>('/status') ?? null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<ServerStatus>('/status').then((s) => {
      remember('/status', s);
      setStatus(s);
    }).catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  // Nothing remembered yet: the page at once, a spinner in each section.
  if (!status) {
    const wait = <div className="py-6 flex justify-center text-gray-500"><Loader2 size={18} className="animate-spin" /></div>;
    return (
      <div className="flex flex-col gap-10">
        <h1 className={H1}>{t('status.title')}</h1>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-12 gap-y-10 items-start">
          <div className="flex flex-col gap-10">
            <Section title={t('status.client')} tip={t('status.counts_hint')}>{wait}</Section>
            <Section title={t('status.rows')}>{wait}</Section>
            <Section title={t('status.server')}>{wait}</Section>
          </div>
          <Section title={t('status.sources')}>{wait}</Section>
        </div>
      </div>
    );
  }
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
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-5">
        <h1 className={`${H1} flex flex-wrap items-baseline gap-x-3`}>
          {t('status.title')}
          <span className="font-sans text-sm font-medium tracking-normal text-gray-500 dark:text-gray-400">{t('status.since', { x: ago(status.startedAt, lang) })}</span>
        </h1>
        <SetupSteps status={status} profile={profile} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-12 gap-y-10 items-start stagger">
        <div className="flex flex-col gap-10">
          <Section
            title={t('status.client')}
            tip={t('status.counts_hint')}
            aside={lastClient ? `${clientName(lastClient.ua) ?? t('status.a_client')} · ${ago(Math.max(...Object.values(seen).map((x) => x!.at)), lang)}` : undefined}
          >
            {lastClient ? (
              <>
                <dl className="grid grid-cols-3">
                  {(['manifest', 'catalog', 'meta'] as const).map((k, i) => (
                    <div key={k} className={`py-4 ${i > 0 ? 'pl-5 border-l border-gray-200 dark:border-white/[0.07]' : ''}`}>
                      <dt className="text-[13px] text-gray-500 dark:text-gray-400">{t(`status.req_${k}`)}</dt>
                      <dd className="mt-1 font-display text-3xl font-medium text-gray-900 dark:text-white tabular-nums">{profile?.counts[k] ?? 0}</dd>
                      <dd className="text-[12px] text-gray-500 dark:text-gray-400">{seen[k] ? ago(seen[k]!.at, lang) : '—'}</dd>
                    </div>
                  ))}
                </dl>
                {profile && !profile.meta && (
                  <p className="flex items-center gap-2 text-[13px] text-gray-500 dark:text-gray-400">
                    <span className="w-[7px] h-[7px] rounded-full bg-gray-400" /> {t('status.meta_off')}
                  </p>
                )}
              </>
            ) : (
              <p className="py-4 text-sm text-gray-500 dark:text-gray-400">
                {t('status.never')} <Link to="/install" className="font-semibold text-accent-700 dark:text-accent-300">{t('status.install_now')} →</Link>
              </p>
            )}
          </Section>

          <Section
            title={t('status.rows')}
            aside={profile && profile.unavailable > 0 ? (
              <Link to="/settings/keys" className="hover:text-gray-900 dark:hover:text-white">{t('status.unavailable', { n: profile.unavailable })}</Link>
            ) : undefined}
          >
            {!profile || profile.failing.length === 0 ? (
              <p className="py-4 flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                <span className="w-[7px] h-[7px] rounded-full bg-emerald-500" /> {t('status.rows_ok')}
              </p>
            ) : (
              <ul>
                {profile.failing.map((c) => (
                  <li key={`${c.type}:${c.id}`} className="flex items-center gap-3 py-3.5 border-b border-gray-200 dark:border-white/[0.07] last:border-b-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${c.failure.stale ? 'bg-amber-500' : 'bg-red-500'}`} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-gray-900 dark:text-white truncate">{c.name}</span>
                        <InfoTip label={c.name}>
                          {c.failure.message}
                          {c.lastGood ? <span className="block mt-1 text-gray-500 dark:text-gray-400">{t('status.serving', { n: c.lastGood.count, x: ago(c.lastGood.at, lang) })}</span> : null}
                        </InfoTip>
                      </p>
                      <p className={`text-[13px] ${c.failure.stale ? 'text-amber-700 dark:text-amber-300' : 'text-red-600 dark:text-red-400'}`}>
                        {t(`type.${c.type}`)} · {t(c.failure.stale ? 'status.stale' : 'status.failed')} · {ago(c.failure.at, lang)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void refresh(c.type, c.id)}
                      disabled={busy !== null}
                      className={BTN_GHOST}
                      title={t('home.refresh')}
                      aria-label={t('home.refresh')}
                    >
                      <RefreshCw size={17} className={busy === `${c.type}:${c.id}` ? 'animate-spin' : ''} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title={t('status.server')}>
            <dl className="grid grid-cols-[auto_1fr] text-sm">
              <dt className="py-3 pr-6 text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-white/[0.07]">{t('status.version')}</dt>
              <dd className="py-3 text-gray-900 dark:text-white font-mono text-[13px] border-b border-gray-200 dark:border-white/[0.07]">{status.version}</dd>
              <dt className="py-3 pr-6 text-gray-500 dark:text-gray-400">{t('status.anime_list')}</dt>
              <dd className="py-3 text-gray-900 dark:text-white">
                {status.animeList.entries ? t('status.anime_entries', { n: status.animeList.entries.toLocaleString(lang) }) : '—'}
                {status.animeList.fileAt ? <span className="text-gray-500 dark:text-gray-400"> · {ago(status.animeList.fileAt, lang)}</span> : null}
              </dd>
            </dl>
          </Section>
        </div>

        <div className="flex flex-col gap-10">
        <Section title={t('status.sources')}>
          <ul>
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
        {status.viewers && status.viewers.length > 0 && <ForYouStatus viewers={status.viewers} />}
        {status.ai && <AiLog actions={status.ai} profiles={status.profiles.length} />}
        </div>
      </div>
    </div>
  );
}
