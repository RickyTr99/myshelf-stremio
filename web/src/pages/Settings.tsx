// Settings, one section at a time (/settings/<section>): general (the current profile's name, language, country, title
// details, search; one save), profiles (list, new, import; versions, export, delete on each), API keys, Nuvio accounts,
// AI access and the app itself (accent color, interface language, log out, account).
// A menu on the left from md up, a row of tabs above the section below.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, FileDown, FileUp, History, KeyRound, Link2, Loader2, LogOut, MonitorSmartphone, MonitorX, Plus, SlidersHorizontal, Sparkles, Trash2, Users, type LucideIcon } from 'lucide-react';
import { Navigate, NavLink, useParams } from 'react-router-dom';
import { ApiError, api, type NuvioApp, type ProfileDetail, type ProfileSummary } from '../api';
import { ConfirmPopover } from '../components/ConfirmPopover';
import { InfoTip } from '../components/InfoTip';
import { Toggle } from '../components/Toggle';
import { Segmented } from '../components/RowEditor';
import { useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { hasUnsaved } from '../update';
import { BTN_ICON, BTN_PRIMARY, BTN_SECONDARY, INPUT, H1 } from '../ui';
import { Field, FieldList, FIELD_CONTROL, FIELD_LIST } from '../components/Field';
import { useSession } from '../session';
import { peek, remember, useRemembered } from '../memo';
import { ACCENTS, useAccent, type Accent } from '../accent';
import { Select } from '../components/Select';
import { LANGUAGES, REGIONS, browserLocale, displayName } from '../regions';
import { KeyRow, type KeyName, type KeyStatus } from '../components/KeyRow';
import { NuvioAccounts } from '../components/Nuvio';
import { VersionsModal } from '../components/Versions';
import { AiAccess } from '../components/AiAccess';


type Detail = Pick<ProfileDetail, 'profile' | 'updatedAt'> & { names?: Record<string, string> };

/** Nuvio app settings compared regardless of key order. */
const sameApp = (n: NuvioApp) => JSON.stringify(Object.entries(n).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)));

function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-5">
      {title && <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] text-gray-400 dark:text-gray-500 -mb-3">{title}</h2>}
      {children}
    </section>
  );
}


/**
 * The profile's own fields, one save: name, language, country; title details (episode source); search rows; Nuvio app
 * settings (written by Send to Nuvio).
 */
function ProfileForm() {
  const { t, lang } = useI18n();
  const { current, reload } = useProfiles();
  const path = current ? `/profiles/${current.slug}?only=profile` : null;
  const [detail, setDetail] = useState<Detail | null>(() => (path ? peek(path) ?? null : null));
  const [name, setName] = useState(detail?.profile.name ?? '');
  const [language, setLanguage] = useState(detail?.profile.language ?? '');
  const [region, setRegion] = useState(detail?.profile.region ?? '');
  const [meta, setMeta] = useState(detail?.profile.meta !== false);
  const [episodes, setEpisodes] = useState<'tmdb' | 'tvdb'>(detail?.profile.episodes === 'tvdb' ? 'tvdb' : 'tmdb');
  const [search, setSearch] = useState(detail?.profile.search?.enabled !== false);
  const [searchAnime, setSearchAnime] = useState(detail?.profile.search?.anime !== false);
  const [nuvio, setNuvio] = useState<NuvioApp>(detail?.profile.nuvio ?? {});
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error' | 'conflict'>('idle');

  const show = useCallback((d: Detail) => {
    setDetail(d);
    setName(d.profile.name);
    setLanguage(d.profile.language);
    setRegion(d.profile.region);
    setMeta(d.profile.meta !== false);
    setEpisodes(d.profile.episodes === 'tvdb' ? 'tvdb' : 'tmdb');
    setSearch(d.profile.search?.enabled !== false);
    setSearchAnime(d.profile.search?.anime !== false);
    setNuvio(d.profile.nuvio ?? {});
  }, []);

  // The fields are reset only when the saved profile changed since the copy shown (a save made elsewhere).
  const load = useCallback(() => {
    if (!path) return;
    api<Detail>(path).then((d) => {
      remember(path, d);
      setDetail((old) => {
        if (old?.updatedAt !== d.updatedAt) show(d);
        return d;
      });
      setState('idle');
    });
  }, [path, show]);
  useEffect(load, [load]);

  if (!detail || !current) return null;
  const dirty = name.trim() !== detail.profile.name || language !== detail.profile.language || region !== detail.profile.region
    || meta !== (detail.profile.meta !== false)
    || episodes !== (detail.profile.episodes === 'tvdb' ? 'tvdb' : 'tmdb')
    || search !== (detail.profile.search?.enabled !== false)
    || searchAnime !== (detail.profile.search?.anime !== false)
    || sameApp(nuvio) !== sameApp(detail.profile.nuvio ?? {});

  const save = async () => {
    setState('saving');
    try {
      const { meta: _m, episodes: _e, search: _s, nuvio: _n, ...rest } = detail.profile;
      const searchDef = search && searchAnime ? undefined : { enabled: search, anime: searchAnime };
      const profile = {
        ...rest, name: name.trim(), language, region,
        ...(meta ? {} : { meta: false }), ...(episodes === 'tvdb' ? { episodes } : {}), ...(searchDef ? { search: searchDef } : {}),
        ...(Object.keys(nuvio).length ? { nuvio } : {}),
      };
      const r = await api<{ updatedAt: number }>(`/profiles/${current.slug}`, { method: 'PUT', body: { profile, updatedAt: detail.updatedAt } });
      const saved = { ...detail, profile, updatedAt: r.updatedAt };
      if (path) remember(path, saved);
      setDetail(saved);
      setState('saved');
      reload();
    } catch (e) {
      setState(e instanceof ApiError && e.status === 409 ? 'conflict' : 'error');
    }
  };

  const languages = LANGUAGES.includes(language) ? LANGUAGES : [language, ...LANGUAGES];
  const regions = REGIONS.includes(region) ? REGIONS : [region, ...REGIONS];
  // A yes / no setting of the app, or the app's own choice (field left out).
  const choice = (k: 'cleanNames' | 'addonMeta' | 'addonOrder') => (
    <Select
      className={`${FIELD_CONTROL} w-56`}
      value={nuvio[k] === undefined ? '' : nuvio[k] ? 'on' : 'off'}
      onChange={(v) => setNuvio(({ [k]: _, ...rest }) => (v ? { ...rest, [k]: v === 'on' } : rest))}
    >
      <option value="">{t('settings.nuvio_keep')}</option>
      <option value="on">{t('settings.nuvio_on')}</option>
      <option value="off">{t('settings.nuvio_off')}</option>
    </Select>
  );
  const heroRows = detail.profile.catalogs.filter((c) => c.home !== false).map((c) => `${c.type}:${c.id}`);
  const hero = nuvio.hero?.[0] ?? '';
  return (
    <>
      <Section>
        <FieldList>
          <Field label={t('settings.name')}>
            <input className={`${FIELD_CONTROL} w-56`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('settings.language')}>
            <Select className={`${FIELD_CONTROL} w-56`} value={language} onChange={(v) => setLanguage(v)}>
              {languages.map((l) => <option key={l} value={l}>{displayName(l, lang, 'language')}</option>)}
            </Select>
          </Field>
          <Field label={t('settings.region')}>
            <Select className={`${FIELD_CONTROL} w-56`} value={region} onChange={(v) => setRegion(v)}>
              {regions.map((r) => <option key={r} value={r}>{displayName(r, lang, 'region')}</option>)}
            </Select>
          </Field>
        </FieldList>
      </Section>
      <Section title={t('settings.section_details')}>
        <FieldList>
          <Field label={t('settings.meta')} hint={t(meta ? 'settings.meta_on' : 'settings.meta_off')}>
            <Toggle checked={meta} onChange={setMeta} label={t('settings.meta')} />
          </Field>
          {meta && (
            <Field label={t('settings.episodes')} hint={t(`settings.episodes_${episodes}`)}>
              <Segmented value={episodes} onChange={setEpisodes} options={[{ value: 'tmdb', label: 'TMDB' }, { value: 'tvdb', label: 'TVDB' }]} />
            </Field>
          )}
        </FieldList>
      </Section>
      <Section title={t('settings.section_search')}>
        <FieldList>
          <Field label={t('settings.search')} hint={t('settings.search_info')}>
            <Toggle checked={search} onChange={setSearch} label={t('settings.search')} />
          </Field>
          {search && (
            <Field label={t('settings.search_anime')} hint={t('settings.search_anime_info')}>
              <Toggle checked={searchAnime} onChange={setSearchAnime} label={t('settings.search_anime')} />
            </Field>
          )}
        </FieldList>
      </Section>
      <Section title={t('settings.section_nuvio_app')}>
        <FieldList>
          <Field label={t('settings.nuvio_clean_names')} hint={<>{t('settings.nuvio_clean_names_info')} {t('settings.nuvio_info')}</>}>{choice('cleanNames')}</Field>
          <Field label={t('settings.nuvio_addon_meta')} hint={<>{t('settings.nuvio_addon_meta_info')} {t('settings.nuvio_info')}</>}>{choice('addonMeta')}</Field>
          <Field label={t('settings.nuvio_addon_order')} hint={<>{t('settings.nuvio_addon_order_info')} {t('settings.nuvio_info')}</>}>{choice('addonOrder')}</Field>
          <Field label={t('settings.nuvio_hero')} hint={<>{t('settings.nuvio_hero_info')} {t('settings.nuvio_info')}</>}>
            <Select
              className={`${FIELD_CONTROL} w-56`}
              value={hero}
              onChange={(v) => setNuvio(({ hero: _, ...rest }) => (v ? { ...rest, hero: [v] } : rest))}
            >
              <option value="">{t('settings.nuvio_keep')}</option>
              {(heroRows.includes(hero) || !hero ? heroRows : [hero, ...heroRows]).map((r) => <option key={r} value={r}>{detail.names?.[r] ?? r.slice(r.indexOf(':') + 1)}</option>)}
            </Select>
          </Field>
        </FieldList>
      </Section>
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
    </>
  );
}

function KeysSection() {
  const { data: keys, set: setKeys } = useRemembered<Record<KeyName, KeyStatus>>('/keys');
  if (!keys) return null;
  return (
    <Section>
      <div className="flex flex-col divide-y divide-gray-100 dark:divide-gray-800">
        {(['tmdb', 'trakt', 'mdblist', 'tvdb'] as const).map((n) => (
          <KeyRow key={n} name={n} status={keys[n]} onChange={(s) => setKeys({ ...keys, [n]: s })} />
        ))}
      </div>
    </Section>
  );
}

/** Download a profile (as saved) as a JSON file: "Import file" reads it back here or on another install. */
async function downloadProfile(slug: string): Promise<void> {
  const d = await api<ProfileDetail>(`/profiles/${slug}`);
  const url = URL.createObjectURL(new Blob([JSON.stringify(d.profile, null, 2) + '\n'], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One profile of the list: a click makes it the one being edited; export and delete on the right. */
function ProfileItem({ p, active, last, onError }: { p: ProfileSummary; active: boolean; last: boolean; onError: () => void }) {
  const { t } = useI18n();
  const { list, select, reload } = useProfiles();
  const [confirm, setConfirm] = useState(false);
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState<'export' | 'delete' | null>(null);

  const open = () => {
    if (active || (hasUnsaved() && !window.confirm(t('home.leave')))) return;
    select(p.slug);
  };
  const exportIt = async () => {
    setBusy('export');
    try {
      await downloadProfile(p.slug);
    } catch {
      onError();
    } finally {
      setBusy(null);
    }
  };
  const remove = async () => {
    setBusy('delete');
    try {
      await api(`/profiles/${p.slug}`, { method: 'DELETE' });
      const next = list?.find((x) => x.slug !== p.slug);
      if (active && next) select(next.slug);
      reload();
    } catch {
      onError();
      setBusy(null);
    }
  };

  return (
    <li className="py-2 flex items-center gap-3">
      <button type="button" onClick={open} className="press flex-1 min-w-0 flex items-center gap-3 text-left py-1">
        <span className={`w-2 h-2 shrink-0 rounded-full ${active ? 'bg-accent-400' : 'bg-white/10'}`} />
        <span className="min-w-0 flex flex-col">
          <span className={`text-sm font-medium truncate ${active ? 'text-white' : 'text-gray-300'}`}>{p.name}</span>
          <span className="font-mono text-[12px] text-gray-500 tabular-nums truncate">{t('versions.summary', { rows: p.catalogs, collections: p.collections })}</span>
        </span>
      </button>
      <button type="button" className={BTN_ICON} onClick={() => setHistory(true)} title={t('versions.title')} aria-label={t('versions.title')}>
        <History size={17} />
      </button>
      {history && <VersionsModal slug={p.slug} name={p.name} onClose={() => setHistory(false)} />}
      <button type="button" className={BTN_ICON} disabled={busy !== null} onClick={() => void exportIt()} title={t('settings.export')} aria-label={t('settings.export')}>
        {busy === 'export' ? <Loader2 size={17} className="animate-spin" /> : <FileDown size={17} />}
      </button>
      <div className="relative">
        <button
          type="button"
          className={`${BTN_ICON} !text-red-400`}
          disabled={last || busy !== null}
          onClick={() => setConfirm((v) => !v)}
          title={last ? t('settings.delete_last') : t('common.delete')}
          aria-label={t('common.delete')}
        >
          {busy === 'delete' ? <Loader2 size={17} className="animate-spin" /> : <Trash2 size={17} />}
        </button>
        <ConfirmPopover
          open={confirm}
          align="right"
          message={t('settings.delete_confirm', { x: p.name })}
          confirmLabel={t('common.delete')}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            void remove();
          }}
        />
      </div>
    </li>
  );
}

/** All the profiles: new and import on top, then the list (the current one marked). */
function ProfilesSection() {
  const { t } = useI18n();
  const { list, current, reload, select } = useProfiles();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A file whose profile already exists: replace it after confirming.
  const [pending, setPending] = useState<{ data: unknown } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const create = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ slug: string }>('/profiles', { method: 'POST', body });
      setPending(null);
      setName('');
      setAdding(false);
      reload();
      if (!hasUnsaved()) select(r.slug);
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

  if (!list) return null;
  return (
    <Section>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
          <Plus size={16} /> {t('settings.new')}
        </button>
        <div className="relative">
          <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy && !adding ? <Loader2 size={16} className="animate-spin" /> : <FileUp size={16} />} {t('settings.import')}
          </button>
          <ConfirmPopover
            open={pending !== null}
            message={t('settings.replace_confirm')}
            confirmLabel={t('settings.replace')}
            onCancel={() => setPending(null)}
            onConfirm={() => pending && void create({ data: pending.data, replace: true })}
          />
        </div>
        <InfoTip label={t('settings.import')}>{t('settings.import_hint')} {t('settings.export_hint')}</InfoTip>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} />
      </div>
      {adding && (
        <form
          className="flex flex-wrap gap-2 animate-fadeIn"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void create({ name: name.trim(), ...browserLocale() });
          }}
        >
          <input className={`${INPUT} min-w-0 flex-1 basis-48`} value={name} maxLength={60} placeholder={t('settings.name')} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className={BTN_PRIMARY} disabled={!name.trim() || busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} {t('settings.create')}
          </button>
        </form>
      )}
      {error && <p className="text-sm text-red-600 dark:text-red-400 break-words">{error}</p>}
      <ul className={FIELD_LIST}>
        {list.map((p) => (
          <ProfileItem key={p.slug} p={p} active={p.slug === current?.slug} last={list.length < 2} onError={() => setError(t('common.error'))} />
        ))}
      </ul>
    </Section>
  );
}

function AccountSection() {
  const { t } = useI18n();
  const { username, setUsername } = useSession();
  const [name, setName] = useState(username);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'wrong' | 'short' | 'locked' | 'error'>('idle');
  const dirty = (name.trim() && name.trim() !== username) || password.length > 0;

  const save = async () => {
    if (password && password.length < 8) return setState('short');
    setState('saving');
    try {
      const r = await api<{ username: string }>('/account', { method: 'PUT', body: { current, ...(name.trim() ? { username: name.trim() } : {}), ...(password ? { password } : {}) } });
      setUsername(r.username);
      setCurrent('');
      setPassword('');
      setState('saved');
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      setState(status === 401 ? 'wrong' : status === 429 ? 'locked' : status === 400 ? 'short' : 'error');
    }
  };

  return (
    <Section title={t('settings.account')}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty && current) void save();
        }}
      >
        <FieldList>
          <Field label={t('login.username')}>
            <input className={`${FIELD_CONTROL} w-56`} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={128} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('settings.new_password')}>
            <input className={`${FIELD_CONTROL} w-56`} type="password" name="new-password" autoComplete="new-password" maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {dirty && (
            <Field label={t('settings.current_password')}>
              <input className={`${FIELD_CONTROL} w-56`} type="password" name="current-password" autoComplete="current-password" maxLength={128} value={current} onChange={(e) => setCurrent(e.target.value)} />
            </Field>
          )}
        </FieldList>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={BTN_PRIMARY} disabled={!dirty || !current || state === 'saving'}>
            {state === 'saving' && <Loader2 size={16} className="animate-spin" />} {t('common.save')}
          </button>
          {state === 'saved' && !dirty && <span className="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400"><Check size={16} /> {t('common.saved')}</span>}
          {state === 'wrong' && <span className="text-sm text-red-600 dark:text-red-400">{t('login.wrong')}</span>}
          {state === 'locked' && <span className="text-sm text-red-600 dark:text-red-400">{t('login.locked')}</span>}
          {state === 'short' && <span className="text-sm text-amber-700 dark:text-amber-400">{t('setup.short', { n: 8 })}</span>}
          {state === 'error' && <span className="text-sm text-red-600 dark:text-red-400">{t('common.error')}</span>}
        </div>
      </form>
    </Section>
  );
}

function LogoutOthers() {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const run = async () => {
    setState('busy');
    try {
      await api('/logout-others', { method: 'POST', body: {} });
      setState('done');
    } catch {
      setState('error');
    }
  };
  if (state === 'done') return <span className="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400"><Check size={16} /> {t('settings.other_sessions_done')}</span>;
  return (
    <div className="flex items-center gap-3">
      {state === 'error' && <span className="text-sm text-red-600 dark:text-red-400">{t('common.error')}</span>}
      <button type="button" className={BTN_SECONDARY} disabled={state === 'busy'} onClick={() => void run()}>
        {state === 'busy' ? <Loader2 size={16} className="animate-spin" /> : <MonitorX size={16} />} {t('settings.logout_others')}
      </button>
    </div>
  );
}

function AppSection() {
  const { t, lang, setLang } = useI18n();
  const { accent, setAccent } = useAccent();
  const { logout } = useSession();
  return (
    <Section>
      <FieldList>
        <Field label={t('settings.accent')}>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('settings.accent')}>
            {(Object.keys(ACCENTS) as Accent[]).map((a) => (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={a === accent}
                aria-label={t(`settings.accent_${a}`)}
                title={t(`settings.accent_${a}`)}
                onClick={() => setAccent(a)}
                className={`press w-7 h-7 rounded-full flex items-center justify-center text-white ring-offset-2 ring-offset-gray-950 ${a === accent ? 'ring-2 ring-white/70' : 'ring-1 ring-white/10'}`}
                style={{ backgroundColor: `oklch(0.585 ${0.165 * ACCENTS[a].c} ${ACCENTS[a].h})` }}
              >
                {a === accent && <Check size={14} strokeWidth={2.5} />}
              </button>
            ))}
          </div>
        </Field>
        <Field label={t('settings.ui_language')}>
          <Segmented value={lang} onChange={setLang} options={[{ value: 'it', label: 'Italiano' }, { value: 'en', label: 'English' }]} />
        </Field>
        <Field label={t('settings.session')}>
          <button type="button" className={`${BTN_SECONDARY} text-red-600 dark:text-red-400`} onClick={() => void logout()}>
            <LogOut size={16} /> {t('menu.logout')}
          </button>
        </Field>
        <Field label={t('settings.other_sessions')} hint={t('settings.other_sessions_info')}>
          <LogoutOthers />
        </Field>
      </FieldList>
    </Section>
  );
}

type SectionId = 'general' | 'profiles' | 'keys' | 'nuvio' | 'ai' | 'app';
const SECTIONS: { id: SectionId; Icon: LucideIcon; label: string; profile?: boolean }[] = [
  { id: 'general', Icon: SlidersHorizontal, label: 'settings.section_general', profile: true },
  { id: 'profiles', Icon: Users, label: 'settings.section_profiles' },
  { id: 'keys', Icon: KeyRound, label: 'settings.section_keys' },
  { id: 'nuvio', Icon: Link2, label: 'settings.section_nuvio' },
  { id: 'ai', Icon: Sparkles, label: 'settings.section_ai' },
  { id: 'app', Icon: MonitorSmartphone, label: 'settings.section_app' },
];
/** Sections renamed or merged into others: old links still land in the right place. */
const MOVED: Record<string, SectionId> = {
  profile: 'general', details: 'general', search: 'general', versions: 'profiles', history: 'profiles', services: 'keys',
};

const MENU_ITEM = 'press shrink-0 flex items-center gap-2.5 h-9 px-3 rounded-lg text-sm font-medium whitespace-nowrap transition-colors';

export default function Settings() {
  const { t } = useI18n();
  const { current: profile } = useProfiles();
  const { section } = useParams();
  const index = SECTIONS.findIndex((s) => s.id === section);
  // Direction of the last move in the menu: the new section slides in from that side.
  const prev = useRef(index);
  const dir = useRef(0);
  if (index !== prev.current) {
    dir.current = Math.sign(index - prev.current);
    prev.current = index;
  }
  // Mobile tabs: bring the active one into view without jumping back to the start.
  const tabs = useRef<(HTMLAnchorElement | null)[]>([]);
  useLayoutEffect(() => {
    tabs.current[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [index]);
  const current = SECTIONS[index];
  if (!current) return <Navigate to={`/settings/${MOVED[section ?? ''] ?? 'general'}`} replace />;
  return (
    <div className="flex flex-col gap-6 md:gap-10 stagger">
      <h1 className={H1}>{t('settings.title')}</h1>
      <div className="flex flex-col md:flex-row gap-6 md:gap-10">
        <nav className="flex md:flex-col gap-1 md:w-48 shrink-0 overflow-x-auto md:overflow-visible -mx-4 px-4 -my-1 py-1 md:m-0 md:p-0 md:sticky md:top-28 md:self-start">
          {SECTIONS.map(({ id, Icon, label }, i) => (
              <NavLink
                key={id}
                ref={(el) => {
                  tabs.current[i] = el;
                }}
                to={`/settings/${id}`}
                replace
                className={({ isActive }) =>
                  `${MENU_ITEM} ${isActive
                    ? 'key bg-white dark:bg-white/[0.06] text-gray-900 dark:text-white'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/[0.04]'}`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon size={16} className={isActive ? 'text-accent-400 dark:text-accent-300' : ''} />
                    {t(label)}
                  </>
                )}
              </NavLink>
          ))}
        </nav>
        {/* Clips the sideways slide without cutting the edges of the controls (they are drawn just outside the box). */}
        <div className="flex-1 min-w-0 overflow-x-clip -mx-2 px-2">
          <div key={`${current.id}:${current.profile ? profile?.slug : ''}`} className={`flex flex-col gap-8 md:gap-10 ${dir.current > 0 ? 'animate-sectionNext' : dir.current < 0 ? 'animate-sectionPrev' : 'animate-fadeIn'}`}>
            {current.id === 'general' && <ProfileForm />}
            {current.id === 'profiles' && <ProfilesSection />}
            {current.id === 'keys' && <KeysSection />}
            {current.id === 'nuvio' && <NuvioAccounts />}
            {current.id === 'ai' && <AiAccess />}
            {current.id === 'app' && (
              <>
                <AppSection />
                <AccountSection />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
