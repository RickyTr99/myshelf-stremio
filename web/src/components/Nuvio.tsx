// Nuvio accounts: link (a popup), manage (Settings → Nuvio) and send a profile to Nuvio profiles (Install). The server
// writes the addon, the collections and the home order through Nuvio's sync API.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Link2, Minus, Loader2, MonitorOff, Plus, RefreshCw, Send, Unlink, X, Undo2 } from 'lucide-react';
import { ApiError, api } from '../api';
import { useI18n } from '../i18n';
import { ago } from '../time';
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, CARD, CHIP, INPUT, LABEL } from '../ui';
import { ConfirmPopover } from './ConfirmPopover';
import { Field, FieldList, FIELD_CONTROL } from './Field';
import { Select } from './Select';
import { InfoTip } from './InfoTip';
import { Modal } from './Modal';

export interface NuvioAccount { id: string; email: string; server: string; customKey: boolean; expired: boolean; sharingBackup?: boolean }
export interface NuvioProfile { index: number; name: string; color?: string; avatar?: string; sharedAddons: boolean }
interface Target { account: string; profile: number }
interface PushProgress { done?: number; total?: number; current?: Target }
interface PushResult extends Target { ok: boolean; addon?: 'added' | 'present' | 'shared_missing'; personal?: boolean; unshareError?: string; collections?: number; rows?: number; tv?: 'set' | 'same' | 'missing'; error?: string }
interface Overview {
  accounts: Array<NuvioAccount & { profiles: NuvioProfile[]; error?: string }>;
  targets: Target[];
  pushed?: { at: number; results: PushResult[] };
}

const sameTarget = (a: Target, b: Target) => a.account === b.account && a.profile === b.profile;

// Accounts folded in Install (per browser).
const FOLDED_KEY = 'myshelf.nuvio.folded';
function loadFolded(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function saveFolded(ids: string[]) {
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable */
  }
}

// The last answers about Nuvio (accounts, their profiles, the Install overview), kept in memory and in the browser:
// pages show them at once, without a spinner, and refresh them in the background, so changes made in Nuvio (a new
// profile, a renamed one) still show up a moment later.
const CACHE_KEY = 'myshelf.nuvio.cache';
const memo: Record<string, unknown> = (() => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
})();
function cached<T>(key: string): T | null {
  return (memo[key] as T | undefined) ?? null;
}
function remember(key: string, value: unknown) {
  memo[key] = value;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(memo));
  } catch {
    /* storage unavailable */
  }
}

/** On logout: the kept copy names the accounts, it doesn't stay in the browser. */
export function forgetNuvioCache() {
  for (const k of Object.keys(memo)) delete memo[k];
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Nuvio profile picture: its avatar, or the initial on its color. */
export function NuvioAvatar({ profile, size = 40, dim = false }: { profile: NuvioProfile; size?: number; dim?: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <span
      className={`shrink-0 rounded-full overflow-hidden flex items-center justify-center font-medium text-white transition-opacity ${dim ? 'opacity-40' : ''}`}
      style={{ width: size, height: size, backgroundColor: profile.color ?? '#4b5563', fontSize: size * 0.42 }}
      aria-hidden
    >
      {profile.avatar && !broken ? (
        <img src={profile.avatar} alt="" className="w-full h-full object-cover" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        profile.name.trim().charAt(0).toUpperCase() || '?'
      )}
    </span>
  );
}

/** Link an account, or log in again to one whose session expired (`email` given). */
export function LinkAccountModal({ email: fixed, onClose, onLinked }: { email?: string; onClose: () => void; onLinked: (a: NuvioAccount) => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState(fixed ?? '');
  const [password, setPassword] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [server, setServer] = useState('');
  const [key, setKey] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'invalid' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const ready = email.trim() !== '' && password !== '';

  return (
    <Modal size="sm" onClose={onClose}>
      {({ close }) => {
        const submit = async () => {
          setState('busy');
          try {
            const r = await api<{ account: NuvioAccount }>('/nuvio/accounts', { method: 'POST', body: { email: email.trim(), password, server: server.trim(), key: key.trim() } });
            onLinked(r.account);
            close();
          } catch (e) {
            setMessage(e instanceof ApiError && e.status === 502 ? e.message : '');
            setState(e instanceof ApiError && e.status === 422 ? 'invalid' : 'error');
          }
        };
        return (
          <form
            className="flex flex-col min-h-0"
            onSubmit={(e) => {
              e.preventDefault();
              if (ready && state !== 'busy') void submit();
            }}
          >
            <header className="flex items-center gap-3 px-5 sm:px-6 pt-5 pb-3">
              <h2 className="flex-1 min-w-0 font-display text-xl font-medium text-gray-900 dark:text-white truncate">{t(fixed ? 'nuvio.relink' : 'nuvio.link_title')}</h2>
              <InfoTip label={t('nuvio.link_title')}>{t('nuvio.account_hint')}</InfoTip>
              <button type="button" onClick={close} aria-label={t('common.close')} className={`${BTN_GHOST} -mr-2`}>
                <X size={20} />
              </button>
            </header>
            <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-3 flex flex-col gap-4">
              <label>
                <span className={LABEL}>{t('nuvio.email')}</span>
                <input className={INPUT} type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={320} readOnly={!!fixed} value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label>
                <span className={LABEL}>{t('login.password')}</span>
                <input className={INPUT} type="password" autoComplete="off" maxLength={512} value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              {!fixed && (
                <div>
                  <button type="button" className="flex items-center gap-1 text-xs font-semibold text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200" aria-expanded={advanced} onClick={() => setAdvanced((v) => !v)}>
                    <ChevronRight size={14} className={`transition-transform duration-200 ${advanced ? 'rotate-90' : ''}`} /> {t('nuvio.advanced')}
                    <span className="ml-1" onClick={(e) => e.stopPropagation()}><InfoTip label={t('nuvio.advanced')}>{t('nuvio.advanced_hint')}</InfoTip></span>
                  </button>
                  {advanced && (
                    <div className="mt-3 flex flex-col gap-3 animate-fadeIn">
                      <label>
                        <span className={LABEL}>{t('nuvio.server')}</span>
                        <input className={`${INPUT} font-mono`} placeholder="https://api.nuvio.tv" spellCheck={false} value={server} onChange={(e) => setServer(e.target.value)} />
                      </label>
                      <label>
                        <span className={LABEL}>{t('nuvio.key')}</span>
                        <input className={`${INPUT} font-mono`} type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
                      </label>
                    </div>
                  )}
                </div>
              )}
              {state === 'invalid' && <p className="text-sm text-red-600 dark:text-red-400">{t('login.wrong')}</p>}
              {state === 'error' && <p className="text-sm text-red-600 dark:text-red-400 break-words">{message || t('common.error')}</p>}
            </div>
            <footer className="flex items-center justify-end gap-2 px-5 sm:px-6 py-4 border-t border-gray-200 dark:border-white/[0.07]">
              <button type="button" className={BTN_SECONDARY} onClick={close}>{t('common.cancel')}</button>
              <button type="submit" className={BTN_PRIMARY} disabled={!ready || state === 'busy'}>
                {state === 'busy' ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />} {t(fixed ? 'nuvio.relink_short' : 'nuvio.link')}
              </button>
            </footer>
          </form>
        );
      }}
    </Modal>
  );
}

function UnlinkButton({ account, onDone }: { account: NuvioAccount; onDone: (list: NuvioAccount[]) => void }) {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      onDone((await api<{ accounts: NuvioAccount[] }>(`/nuvio/accounts/${account.id}/unlink`, { method: 'POST', body: {} })).accounts);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative">
      <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => setConfirm((v) => !v)}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Unlink size={16} />} <span className="hidden sm:inline">{t('nuvio.unlink')}</span>
      </button>
      <ConfirmPopover
        open={confirm}
        align="right"
        message={t('nuvio.unlink_confirm', { x: account.email })}
        confirmLabel={t('nuvio.unlink')}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          void run();
        }}
      />
    </div>
  );
}

/** Put back the profile sharing saved before "Send to Nuvio" separated the addons. */
function RestoreSharingButton({ account, onDone }: { account: NuvioAccount; onDone: (list: NuvioAccount[]) => void }) {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      onDone((await api<{ accounts: NuvioAccount[] }>(`/nuvio/accounts/${account.id}/restore-sharing`, { method: 'POST', body: {} })).accounts);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative">
      <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => setConfirm((v) => !v)} title={t('nuvio.restore_sharing')}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Undo2 size={16} />} <span className="hidden sm:inline">{t('nuvio.restore_sharing')}</span>
      </button>
      <ConfirmPopover
        open={confirm}
        align="right"
        message={t('nuvio.restore_sharing_confirm')}
        confirmLabel={t('nuvio.restore_sharing')}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          void run();
        }}
      />
    </div>
  );
}

/** Before sending: the chosen profiles that read profile 1's addons, and whether to give them their own. */
function UnshareModal({ groups, onClose, onSend }: {
  groups: Array<{ email: string; main?: string; profiles: NuvioProfile[] }>;
  onClose: () => void;
  onSend: (unshare: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <Modal size="md" onClose={onClose}>
      {({ close }) => (
        <div className="flex flex-col min-h-0">
          <header className="flex items-center gap-3 px-5 sm:px-6 pt-5 pb-3">
            <h2 className="flex-1 min-w-0 font-display text-xl font-medium text-white truncate">{t('nuvio.unshare_title')}</h2>
            <InfoTip label={t('nuvio.unshare_title')}>{t('nuvio.unshare_hint')}</InfoTip>
            <button type="button" onClick={close} aria-label={t('common.close')} className={`${BTN_GHOST} -mr-2`}>
              <X size={20} />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-3 flex flex-col gap-4">
            {groups.map((g) => (
              <div key={g.email} className="flex flex-col gap-2">
                <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] text-gray-500 truncate">{g.email}</span>
                <ul className="flex flex-col gap-1.5">
                  {g.profiles.map((p) => (
                    <li key={p.index} className="well rounded-lg px-3 py-2 flex items-center gap-3">
                      <NuvioAvatar profile={p} size={28} />
                      <span className="flex-1 min-w-0 text-sm text-white truncate">{p.name}</span>
                      <span className="flex items-center gap-1 text-xs text-gray-500 truncate"><Link2 size={12} /> {g.main ?? '1'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <footer className="flex flex-wrap items-center justify-end gap-2 px-5 sm:px-6 py-4 border-t border-white/[0.07]">
            <button type="button" className={BTN_SECONDARY} onClick={close}>{t('common.cancel')}</button>
            <button type="button" className={BTN_SECONDARY} onClick={() => { onClose(); onSend(false); }}>{t('nuvio.send_shared')}</button>
            <button type="button" className={BTN_PRIMARY} onClick={() => { onClose(); onSend(true); }}>
              <Unlink size={16} /> {t('nuvio.unshare_send')}
            </button>
          </footer>
        </div>
      )}
    </Modal>
  );
}

/** One linked account in Settings: status, its Nuvio profiles, log in again, unlink. */
function AccountCard({ account, onChange, onRelink }: { account: NuvioAccount; onChange: (list: NuvioAccount[]) => void; onRelink: () => void }) {
  const { t } = useI18n();
  const [profiles, setProfiles] = useState<NuvioProfile[] | null>(() => cached(`profiles:${account.id}`));
  const [failed, setFailed] = useState<'expired' | 'error' | null>(account.expired ? 'expired' : null);
  useEffect(() => {
    if (account.expired) return setFailed('expired');
    setFailed(null);
    api<{ profiles: NuvioProfile[] }>(`/nuvio/accounts/${account.id}/profiles`)
      .then((r) => {
        remember(`profiles:${account.id}`, r.profiles);
        setProfiles(r.profiles);
      })
      .catch((e) => setFailed(e instanceof ApiError && e.status === 409 ? 'expired' : 'error'));
  }, [account.id, account.expired]);

  return (
    <div className={`${CARD} p-4 sm:p-5 flex flex-col gap-4`}>
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 shrink-0 rounded-full bg-accent-400/15 text-accent-300 flex items-center justify-center font-medium">
          {account.email.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{account.email}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {failed === 'expired' ? (
              <span className={`${CHIP} bg-amber-400/15 text-amber-300`}>{t('nuvio.expired')}</span>
            ) : failed === 'error' ? (
              <span className={`${CHIP} bg-red-400/15 text-red-300`}>{t('nuvio.unreachable')}</span>
            ) : (
              <span className={`${CHIP} bg-green-400/15 text-green-300`}>{t('nuvio.linked')}</span>
            )}
            {account.server && <span className={`${CHIP} font-mono bg-white/[0.06] text-gray-400 max-w-48 truncate`}>{account.server.replace(/^https?:\/\//, '')}</span>}
          </div>
        </div>
        {failed === 'expired' && (
          <button type="button" className={BTN_PRIMARY} onClick={onRelink}>
            <RefreshCw size={16} /> <span className="hidden sm:inline">{t('nuvio.relink_short')}</span>
          </button>
        )}
        {account.sharingBackup && <RestoreSharingButton account={account} onDone={onChange} />}
        <UnlinkButton account={account} onDone={onChange} />
      </div>
      {failed !== 'expired' && (
        <div className="flex flex-wrap gap-x-4 gap-y-3 pl-[52px]">
          {profiles === null && failed === null && <Loader2 size={16} className="animate-spin text-gray-500" />}
          {profiles?.map((p) => (
            <span key={p.index} className="flex items-center gap-2 text-sm text-gray-300">
              <NuvioAvatar profile={p} size={28} />
              {p.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Settings → Nuvio: the linked accounts and "Add account". */
export function NuvioAccounts() {
  const { t } = useI18n();
  const [accounts, setList] = useState<NuvioAccount[] | null>(() => cached('accounts'));
  const [fresh] = useState(() => cached('accounts') === null);
  const [modal, setModal] = useState<{ email?: string } | null>(null);
  const setAccounts = useCallback((list: NuvioAccount[]) => {
    remember('accounts', list);
    setList(list);
  }, []);
  const [hours, setHours] = useState<number | null>(() => cached('forYouHours'));
  const load = useCallback(() => {
    api<{ accounts: NuvioAccount[]; forYouHours: number }>('/nuvio').then((r) => {
      setAccounts(r.accounts);
      remember('forYouHours', r.forYouHours);
      setHours(r.forYouHours);
    }).catch(() => setList((l) => l ?? []));
  }, [setAccounts]);
  const changeHours = (v: string) => {
    const h = Number(v);
    const old = hours;
    setHours(h);
    api<{ forYouHours: number }>('/foryou', { method: 'PUT', body: { hours: h } })
      .then((r) => remember('forYouHours', r.forYouHours))
      .catch(() => setHours(old));
  };
  const period = (h: number) => (h < 24 ? t('nuvio.foryou_h', { n: h }) : h === 24 ? t('nuvio.foryou_d1') : h === 168 ? t('nuvio.foryou_w') : t('nuvio.foryou_d', { n: h / 24 }));
  useEffect(load, [load]);
  if (!accounts) return null;
  return (
    <section className="flex flex-col gap-4">
      {accounts.length === 0 ? (
        <div className={`${CARD} p-5 sm:p-6 flex flex-wrap items-center gap-4`}>
          <span className="w-11 h-11 shrink-0 rounded-xl bg-accent-400/15 text-accent-300 flex items-center justify-center"><Link2 size={20} /></span>
          <p className="flex-1 min-w-40 flex items-center gap-2 text-sm font-medium text-gray-200">
            {t('nuvio.none')}
            <InfoTip label={t('nuvio.none')}>{t('nuvio.push_hint')}</InfoTip>
          </p>
          <button type="button" className={BTN_PRIMARY} onClick={() => setModal({})}>
            <Link2 size={16} /> {t('nuvio.link')}
          </button>
        </div>
      ) : (
        <>
          <div className={`flex flex-col gap-3 ${fresh ? 'stagger' : ''}`}>
            {accounts.map((a) => (
              <AccountCard key={a.id} account={a} onChange={setAccounts} onRelink={() => setModal({ email: a.email })} />
            ))}
          </div>
          <div>
            <button type="button" className={BTN_SECONDARY} onClick={() => setModal({})}>
              <Plus size={16} /> {t('nuvio.add')}
            </button>
          </div>
          {hours !== null && (
            <FieldList>
              <Field label={t('nuvio.foryou_refresh')} hint={t('nuvio.foryou_refresh_info')}>
                <Select className={`${FIELD_CONTROL} w-56`} value={String(hours)} onChange={changeHours}>
                  {[6, 12, 24, 72, 168].map((h) => <option key={h} value={String(h)}>{period(h)}</option>)}
                </Select>
              </Field>
            </FieldList>
          )}
        </>
      )}
      {modal && <LinkAccountModal email={modal.email} onClose={() => setModal(null)} onLinked={load} />}
    </section>
  );
}

/**
 * Install: send the current profile to Nuvio. Without accounts, the invitation to link one; with accounts, their
 * profiles as tiles to choose, the send button and how the last send went. `onAccounts`: number of linked accounts.
 */
/** The profiles to send to: the saved choice where still usable, else the first profile of every account. */
function pickTargets(d: Overview): Target[] {
  const usable = (t: Target) => d.accounts.some((a) => a.id === t.account && !a.expired && a.profiles.some((p) => p.index === t.profile));
  const saved = d.targets.filter(usable);
  return saved.length ? saved : d.accounts.filter((a) => !a.expired && a.profiles[0]).map((a) => ({ account: a.id, profile: a.profiles[0]!.index }));
}

export function NuvioSend({ slug, onAccounts }: { slug: string; onAccounts: (n: number) => void }) {
  const { t, lang } = useI18n();
  const [data, setData] = useState<Overview | null>(() => cached(`overview:${slug}`));
  const [chosen, setChosen] = useState<Target[]>(() => (data ? pickTargets(data) : []));
  // Once the user picks profiles, the background refresh no longer changes the choice.
  const touched = useRef(false);
  const choose = (f: (c: Target[]) => Target[]) => {
    touched.current = true;
    setChosen(f);
  };
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [progress, setProgress] = useState<PushProgress>({});
  const [modal, setModal] = useState<{ email?: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [folded, setFolded] = useState<string[]>(loadFolded);
  const toggleFolded = (id: string) =>
    setFolded((f) => {
      const next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
      saveFolded(next);
      return next;
    });

  const load = useCallback(() => {
    api<Overview>(`/profiles/${slug}/nuvio`)
      .then((d) => {
        remember(`overview:${slug}`, d);
        setData(d);
        onAccounts(d.accounts.length);
        if (!touched.current) setChosen(pickTargets(d));
      })
      .catch(() => {
        setData((old) => old ?? { accounts: [], targets: [] });
        onAccounts(cached<Overview>(`overview:${slug}`)?.accounts.length ?? 0);
      });
  }, [slug, onAccounts]);
  useEffect(load, [load]);
  // From the kept copy, Install lays out at once (manual install folded or not) without waiting for the refresh.
  useEffect(() => {
    const kept = cached<Overview>(`overview:${slug}`);
    if (kept) onAccounts(kept.accounts.length);
  }, [slug, onAccounts]);

  // While sending, the server's progress is read every 400 ms.
  useEffect(() => {
    if (state !== 'busy') return;
    let stop = false;
    const id = setInterval(() => {
      api<PushProgress>(`/profiles/${slug}/nuvio/progress`)
        .then((p) => { if (!stop && p.total) setProgress(p); })
        .catch(() => {});
    }, 400);
    return () => { stop = true; clearInterval(id); };
  }, [state, slug]);

  const send = async (unshare = false) => {
    setProgress({});
    setState('busy');
    try {
      const r = await api<Overview & { results: PushResult[]; accounts: NuvioAccount[] }>(`/profiles/${slug}/nuvio`, { method: 'POST', body: { targets: chosen, unshare } });
      setData((d) => {
        if (!d) return d;
        const next = { ...d, targets: r.targets, pushed: r.pushed, accounts: d.accounts.map((a) => ({ ...a, expired: r.accounts.find((x) => x.id === a.id)?.expired ?? a.expired })) };
        remember(`overview:${slug}`, next);
        return next;
      });
      setState('idle');
      // Separated profiles no longer share: read the profiles again.
      if (unshare) load();
    } catch {
      setState('error');
    }
  };

  if (!data) {
    return <div className={`${CARD} p-6 flex justify-center`}><Loader2 size={20} className="animate-spin text-gray-500" /></div>;
  }
  // Chosen profiles reading profile 1's addons: asked about before sending.
  const sharedGroups = data.accounts
    .map((a) => ({ email: a.email, main: a.profiles.find((p) => p.index === 1)?.name, profiles: a.profiles.filter((p) => p.sharedAddons && chosen.some((c) => sameTarget(c, { account: a.id, profile: p.index }))) }))
    .filter((g) => g.profiles.length > 0);
  const start = () => (sharedGroups.length ? setAsking(true) : void send());
  const modalEl = (
    <>
      {modal && <LinkAccountModal email={modal.email} onClose={() => setModal(null)} onLinked={load} />}
      {asking && <UnshareModal groups={sharedGroups} onClose={() => setAsking(false)} onSend={(u) => void send(u)} />}
    </>
  );

  if (data.accounts.length === 0) {
    return (
      <section className={`${CARD} torch p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center gap-5`}>
        <span className="w-12 h-12 shrink-0 rounded-xl bg-accent-400/15 text-accent-300 flex items-center justify-center"><Send size={22} /></span>
        <div className="flex-1 min-w-0">
          <h2 className="flex items-center gap-2 font-display text-lg sm:text-xl font-medium text-white">
            {t('nuvio.send_title')}
            <InfoTip label={t('nuvio.send_title')}>{t('nuvio.push_hint')}</InfoTip>
          </h2>
          <p className="mt-1 text-sm text-gray-400">{t('nuvio.none')}</p>
        </div>
        <button type="button" className={BTN_PRIMARY} onClick={() => setModal({})}>
          <Link2 size={16} /> {t('nuvio.link')}
        </button>
        {modalEl}
      </section>
    );
  }

  const result = (target: Target) => data.pushed?.results.find((r) => sameTarget(r, target));
  const profileName = (target: Target) => data.accounts.find((a) => a.id === target.account)?.profiles.find((p) => p.index === target.profile)?.name ?? `#${target.profile}`;
  const problems = data.pushed?.results.filter((r) => !r.ok || r.addon === 'shared_missing' || r.unshareError) ?? [];
  const problem = (r: PushResult) => !r.ok ? (r.error === 'auth' ? t('nuvio.expired') : r.error)
    : r.unshareError ? `${t('nuvio.unshare_failed')}: ${r.unshareError}`
    : t('nuvio.shared_missing', { x: profileName({ account: r.account, profile: 1 }) });
  return (
    <section className={`${CARD} p-5 sm:p-6 flex flex-col gap-5`}>
      <div className="flex items-center gap-3">
        <h2 className="flex-1 flex items-center gap-2 font-display text-lg sm:text-xl font-medium text-white">
          {t('nuvio.send_title')}
          <InfoTip label={t('nuvio.send_title')}>{t('nuvio.push_hint')}</InfoTip>
        </h2>
        <button type="button" className={BTN_GHOST} onClick={() => setModal({})} title={t('nuvio.add')} aria-label={t('nuvio.add')}>
          <Plus size={18} />
        </button>
      </div>

      <div className="flex flex-col gap-5">
        {data.accounts.map((a) => {
          const usable = !a.expired && a.profiles.length > 0;
          const isFolded = usable && folded.includes(a.id);
          const picked = a.profiles.filter((p) => chosen.some((c) => sameTarget(c, { account: a.id, profile: p.index })));
          const all = usable && picked.length === a.profiles.length;
          const some = picked.length > 0 && !all;
          const setAll = () =>
            choose((c) => {
              const others = c.filter((x) => x.account !== a.id);
              return all ? others : [...others, ...a.profiles.map((p) => ({ account: a.id, profile: p.index }))];
            });
          return (
          <div key={a.id} className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              {usable ? (
                <button type="button" className="press flex items-center gap-1.5 min-w-0 text-gray-500 hover:text-gray-300 transition-colors" onClick={() => toggleFolded(a.id)} aria-expanded={!isFolded}>
                  <ChevronDown size={14} className={`shrink-0 transition-transform duration-200 ${isFolded ? '-rotate-90' : ''}`} />
                  <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] truncate">{a.email}</span>
                </button>
              ) : (
                <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] text-gray-500 truncate">{a.email}</span>
              )}
              {a.expired && (
                <button type="button" className="flex items-center gap-1 text-xs text-amber-400 hover:underline" onClick={() => setModal({ email: a.email })}>
                  <AlertTriangle size={13} /> {t('nuvio.expired')} · {t('nuvio.relink_short')}
                </button>
              )}
              {a.error && <span className="flex items-center gap-1 text-xs text-red-400 truncate" title={a.error}><AlertTriangle size={13} /> {t('nuvio.unreachable')}</span>}
              {usable && (
                <button type="button" className="press ml-auto shrink-0 flex items-center gap-2 text-xs text-gray-400 hover:text-white transition-colors" onClick={setAll} aria-pressed={all} title={t('nuvio.all_profiles')}>
                  <span className="font-mono tabular-nums">{picked.length}/{a.profiles.length}</span>
                  <span className={`w-[18px] h-[18px] rounded-[5px] flex items-center justify-center transition-colors ${all || some ? 'bg-accent-400 text-accent-50' : 'well'}`}>
                    {all ? <Check size={12} strokeWidth={3} /> : some ? <Minus size={12} strokeWidth={3} /> : null}
                  </span>
                </button>
              )}
            </div>
            {isFolded && picked.length > 0 && (
              <button type="button" className="press flex items-center gap-1.5 self-start" onClick={() => toggleFolded(a.id)} aria-label={a.email}>
                {picked.map((p) => <NuvioAvatar key={p.index} profile={p} size={24} />)}
              </button>
            )}
            {usable && !isFolded && (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">
                {a.profiles.map((p) => {
                  const target = { account: a.id, profile: p.index };
                  const on = chosen.some((c) => sameTarget(c, target));
                  const r = result(target);
                  const now = state === 'busy' && progress.current && sameTarget(progress.current, target);
                  return (
                    <button
                      key={p.index}
                      type="button"
                      aria-pressed={on}
                      onClick={() => choose((c) => (on ? c.filter((x) => !sameTarget(x, target)) : [...c, target]))}
                      className={`press relative rounded-xl px-3 pt-4 pb-3 flex flex-col items-center gap-2 text-center transition-colors ${on ? 'bg-accent-400/[0.08] shadow-[0_0_0_1.5px_var(--color-accent-400)]' : 'well hover:bg-white/[0.03]'}`}
                    >
                      {p.sharedAddons && (
                        // Reads profile 1's addons (and its URL): no "For you" rows of its own.
                        <span className="absolute top-2 left-2 text-gray-500" title={t('nuvio.shared_addons', { x: a.profiles.find((x) => x.index === 1)?.name ?? '1' })}>
                          <Link2 size={13} />
                        </span>
                      )}
                      {on && (
                        <span className="absolute top-2 right-2 w-5 h-5 rounded-full bg-accent-400 text-accent-50 flex items-center justify-center">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                      <NuvioAvatar profile={p} size={48} dim={!on} />
                      <span className={`text-sm font-medium truncate max-w-full ${on ? 'text-white' : 'text-gray-400'}`}>{p.name}</span>
                      {now ? (
                        <span className="flex items-center gap-1 text-[11px] text-accent-300"><Loader2 size={11} className="animate-spin" /></span>
                      ) : r && (
                        <span className={`flex items-center gap-1 text-[11px] ${r.ok ? (r.addon === 'shared_missing' ? 'text-amber-400' : 'text-gray-500') : 'text-red-400'}`}>
                          {r.ok ? <Check size={11} /> : <AlertTriangle size={11} />}
                          {r.ok ? ago(data.pushed!.at, lang) : t('nuvio.failed')}
                          {r.ok && r.tv === 'missing' && (
                            // Never opened on a TV (phone-only profile): the TV settings are written once it is.
                            <span title={t('nuvio.tv_missing')} aria-label={t('nuvio.tv_missing')}><MonitorOff size={11} /></span>
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={BTN_PRIMARY} disabled={!chosen.length || state === 'busy'} onClick={start}>
          {state === 'busy' ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          {chosen.length === 1 ? t('nuvio.send_one') : t('nuvio.send_n', { n: chosen.length })}
        </button>
        {state === 'busy' && <SendProgress progress={progress} name={progress.current && profileName(progress.current)} />}
        {state === 'error' && <span className="text-sm text-red-400">{t('common.error')}</span>}
        {data.pushed && state === 'idle' && <span className="text-xs text-gray-500">{t('nuvio.sent', { x: ago(data.pushed.at, lang) })}</span>}
      </div>
      {problems.length > 0 && (
        <ul className="flex flex-col gap-1.5 -mt-2">
          {problems.map((r) => (
            <li key={`${r.account}:${r.profile}`} className={`flex items-start gap-1.5 text-xs ${r.ok ? 'text-amber-400' : 'text-red-400'}`}>
              <AlertTriangle size={14} className="shrink-0 mt-px" />
              <span className="break-words">
                {profileName(r)}: {problem(r)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {modalEl}
    </section>
  );
}

/** Bar of a push in course: the Nuvio profile being written and the share of calls done. */
function SendProgress({ progress, name }: { progress: PushProgress; name?: string }) {
  const pct = progress.total ? Math.round(((progress.done ?? 0) / progress.total) * 100) : 0;
  return (
    <div className="flex-1 min-w-[10rem] flex flex-col gap-1.5" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <div className="flex items-center gap-2 text-xs">
        <span className="flex-1 truncate text-gray-400">{name ?? ''}</span>
        <span className="font-mono tabular-nums text-gray-500">{pct}%</span>
      </div>
      <div className="well h-1.5 rounded-[3px] overflow-hidden">
        <div className="h-full rounded-[3px] bg-accent-400 transition-[width] duration-500 ease-out" style={{ width: `${Math.max(pct, 2)}%` }} />
      </div>
    </div>
  );
}
