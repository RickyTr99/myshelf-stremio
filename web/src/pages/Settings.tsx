// Settings: the profile (name, language, country), the API keys, new profiles (empty or from a JSON file).
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ExternalLink, FileUp, KeyRound, Loader2, Plus, Trash2 } from 'lucide-react';
import { ApiError, api, type ProfileDetail } from '../api';
import { ConfirmPopover } from '../components/ConfirmPopover';
import { InfoTip } from '../components/InfoTip';
import { Toggle } from '../components/Toggle';
import { Segmented } from '../components/RowEditor';
import { useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { hasUnsaved } from '../update';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP, INPUT, LABEL, H1 } from '../ui';
import { Select } from '../components/Select';

const LANGUAGES = ['it-IT', 'en-US', 'en-GB', 'es-ES', 'fr-FR', 'de-DE', 'pt-BR', 'pt-PT', 'nl-NL', 'pl-PL', 'ja-JP'];
const REGIONS = ['IT', 'US', 'GB', 'ES', 'FR', 'DE', 'BR', 'PT', 'NL', 'PL', 'JP', 'CH', 'AT', 'BE', 'CA', 'AU', 'IE'];

type KeyName = 'tmdb' | 'trakt' | 'mdblist' | 'tvdb';
interface KeyStatus { set: boolean; hint: string; check?: 'ok' | 'unreachable' }
const KEY_LINKS: Record<KeyName, string> = {
  tmdb: 'https://www.themoviedb.org/settings/api',
  trakt: 'https://trakt.tv/oauth/applications',
  mdblist: 'https://mdblist.com/preferences/',
  tvdb: 'https://thetvdb.com/api-information',
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-5">
      <h2 className="pb-3 border-b border-gray-200 dark:border-white/[0.07] font-display text-lg font-semibold tracking-tight text-gray-900 dark:text-white">{title}</h2>
      {children}
    </section>
  );
}

const displayName = (code: string, lang: string, type: 'language' | 'region') => {
  try {
    return new Intl.DisplayNames([lang], { type }).of(code) ?? code;
  } catch {
    return code;
  }
};

function ProfileSection() {
  const { t, lang } = useI18n();
  const { current, reload } = useProfiles();
  const [detail, setDetail] = useState<ProfileDetail | null>(null);
  const [name, setName] = useState('');
  const [language, setLanguage] = useState('');
  const [region, setRegion] = useState('');
  const [meta, setMeta] = useState(true);
  const [episodes, setEpisodes] = useState<'tmdb' | 'tvdb'>('tmdb');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'conflict'>('idle');

  const load = useCallback(() => {
    if (!current) return;
    api<ProfileDetail>(`/profiles/${current.slug}`).then((d) => {
      setDetail(d);
      setName(d.profile.name);
      setLanguage(d.profile.language);
      setRegion(d.profile.region);
      setMeta(d.profile.meta !== false);
      setEpisodes(d.profile.episodes === 'tvdb' ? 'tvdb' : 'tmdb');
      setState('idle');
    });
  }, [current]);
  useEffect(load, [load]);

  if (!detail || !current) return null;
  const dirty = name.trim() !== detail.profile.name || language !== detail.profile.language || region !== detail.profile.region
    || meta !== (detail.profile.meta !== false)
    || episodes !== (detail.profile.episodes === 'tvdb' ? 'tvdb' : 'tmdb');

  const save = async () => {
    setState('saving');
    try {
      const { meta: _m, episodes: _e, ...rest } = detail.profile;
      const profile = { ...rest, name: name.trim(), language, region, ...(meta ? {} : { meta: false }), ...(episodes === 'tvdb' ? { episodes } : {}) };
      const r = await api<{ updatedAt: number }>(`/profiles/${current.slug}`, { method: 'PUT', body: { profile, updatedAt: detail.updatedAt } });
      setDetail({ ...detail, profile, updatedAt: r.updatedAt });
      setState('saved');
      reload();
    } catch (e) {
      setState(e instanceof ApiError && e.status === 409 ? 'conflict' : 'error');
    }
  };

  const languages = LANGUAGES.includes(language) ? LANGUAGES : [language, ...LANGUAGES];
  const regions = REGIONS.includes(region) ? REGIONS : [region, ...REGIONS];
  return (
    <Section title={t('settings.profile')}>
      <div className="grid sm:grid-cols-3 gap-4">
        <label>
          <span className={LABEL}>{t('settings.name')}</span>
          <input className={INPUT} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span className={LABEL}>{t('settings.language')}</span>
          <Select className={INPUT} value={language} onChange={(v) => setLanguage(v)}>
            {languages.map((l) => <option key={l} value={l}>{displayName(l, lang, 'language')}</option>)}
          </Select>
        </label>
        <label>
          <span className={LABEL}>{t('settings.region')}</span>
          <Select className={INPUT} value={region} onChange={(v) => setRegion(v)}>
            {regions.map((r) => <option key={r} value={r}>{displayName(r, lang, 'region')}</option>)}
          </Select>
        </label>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-200">
          {t('settings.meta')}
          <InfoTip label={t('settings.meta')}>{t(meta ? 'settings.meta_on' : 'settings.meta_off')}</InfoTip>
        </span>
        <Toggle checked={meta} onChange={setMeta} label={t('settings.meta')} />
      </div>
      {meta && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-200">
            {t('settings.episodes')}
            <InfoTip label={t('settings.episodes')}>{t(`settings.episodes_${episodes}`)}</InfoTip>
          </span>
          <Segmented value={episodes} onChange={setEpisodes} options={[{ value: 'tmdb', label: 'TMDB' }, { value: 'tvdb', label: 'TVDB' }]} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button className={BTN_PRIMARY} disabled={!dirty || !name.trim() || state === 'saving'} onClick={save}>
          {state === 'saving' && <Loader2 size={16} className="animate-spin" />} {t('common.save')}
        </button>
        {state === 'saved' && !dirty && <span className="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400"><Check size={16} /> {t('common.saved')}</span>}
        {state === 'error' && <span className="text-sm text-red-600 dark:text-red-400">{t('common.error')}</span>}
        {state === 'conflict' && (
          <button className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400 hover:underline" onClick={load}>
            <AlertTriangle size={16} /> {t('home.conflict')} · {t('common.reload')}
          </button>
        )}
      </div>
    </Section>
  );
}

function KeyRow({ name, status, onChange }: { name: KeyName; status: KeyStatus; onChange: (s: KeyStatus) => void }) {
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
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) void put(value.trim());
        }}
      >
        <input
          className={`${INPUT} min-w-0 flex-1 basis-48 font-mono`}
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
            <button type="button" className={BTN_SECONDARY} disabled={busy !== null} onClick={() => setConfirmClear((v) => !v)} aria-label={t('common.delete')} title={t('common.delete')}>
              <Trash2 size={16} />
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

function KeysSection() {
  const { t } = useI18n();
  const [keys, setKeys] = useState<Record<KeyName, KeyStatus> | null>(null);
  useEffect(() => {
    api<Record<KeyName, KeyStatus>>('/keys').then(setKeys).catch(() => setKeys(null));
  }, []);
  if (!keys) return null;
  return (
    <Section title={t('settings.keys')}>
      <div className="flex flex-col divide-y divide-gray-100 dark:divide-gray-800">
        {(['tmdb', 'trakt', 'mdblist', 'tvdb'] as const).map((n) => (
          <KeyRow key={n} name={n} status={keys[n]} onChange={(s) => setKeys({ ...keys, [n]: s })} />
        ))}
      </div>
    </Section>
  );
}

function NewProfileSection() {
  const { t, lang } = useI18n();
  const { reload, select } = useProfiles();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // A file whose profile already exists: replace it after confirming.
  const [pending, setPending] = useState<{ data: unknown } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const open = (slug: string) => {
    reload();
    if (!hasUnsaved()) select(slug);
    setDone(slug);
  };

  const create = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const r = await api<{ slug: string }>('/profiles', { method: 'POST', body });
      setPending(null);
      setName('');
      open(r.slug);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && body.data !== undefined) setPending({ data: body.data });
      else if (e instanceof ApiError && e.status === 409) setError(t('settings.exists'));
      else setError(e instanceof ApiError && e.status === 400 ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (file: File) => {
    setError(null);
    try {
      const data: unknown = JSON.parse(await file.text());
      await create({ data });
    } catch {
      setError(t('settings.bad_file'));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <Section title={t('settings.new_profile')}>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void create({ name: name.trim(), language: lang === 'it' ? 'it-IT' : 'en-US', region: lang === 'it' ? 'IT' : 'US' });
        }}
      >
        <input className={`${INPUT} min-w-0 flex-1 basis-48`} value={name} maxLength={60} placeholder={t('settings.name')} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className={BTN_PRIMARY} disabled={!name.trim() || busy}>
          <Plus size={16} /> {t('settings.create')}
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <FileUp size={16} />} {t('settings.import')}
          </button>
          <ConfirmPopover
            open={pending !== null}
            message={t('settings.replace_confirm')}
            confirmLabel={t('settings.replace')}
            onCancel={() => setPending(null)}
            onConfirm={() => pending && void create({ data: pending.data, replace: true })}
          />
        </div>
        <InfoTip label={t('settings.import')}>{t('settings.import_hint')}</InfoTip>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} />
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400 break-words">{error}</p>}
      {done && <p className="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400"><Check size={15} /> {t('settings.created', { x: done })}</p>}
    </Section>
  );
}

/** Delete the current profile (its file is kept on the server as a backup). Not the last one. */
function DeleteProfileSection() {
  const { t } = useI18n();
  const { list, current, reload, select } = useProfiles();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!current || !list) return null;
  const last = list.length < 2;
  const remove = async () => {
    setBusy(true);
    setError(false);
    try {
      await api(`/profiles/${current.slug}`, { method: 'DELETE' });
      const next = list.find((p) => p.slug !== current.slug);
      if (next) select(next.slug);
      reload();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={t('settings.delete_profile')}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 min-w-48 flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          {current.name}
          <InfoTip label={t('settings.delete_profile')}>{t(last ? 'settings.delete_last' : 'settings.delete_hint', { x: current.name })}</InfoTip>
        </p>
        <div className="relative">
          <button type="button" className={`${BTN_SECONDARY} text-red-600 dark:text-red-400`} disabled={last || busy} onClick={() => setConfirm((v) => !v)}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />} {t('settings.delete_profile')}
          </button>
          <ConfirmPopover
            open={confirm}
            align="right"
            message={t('settings.delete_confirm', { x: current.name })}
            confirmLabel={t('common.delete')}
            onCancel={() => setConfirm(false)}
            onConfirm={() => {
              setConfirm(false);
              void remove();
            }}
          />
        </div>
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{t('common.error')}</p>}
    </Section>
  );
}

export default function Settings() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-12 stagger">
      <h1 className={H1}>{t('settings.title')}</h1>
      <ProfileSection />
      <KeysSection />
      <NewProfileSection />
      <DeleteProfileSection />
    </div>
  );
}
