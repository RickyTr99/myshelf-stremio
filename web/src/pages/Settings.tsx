// Settings, one section at a time (/settings/<section>): the profile (name, language, country, title details, search,
// versions), services (API keys, Nuvio accounts, AI access), profiles (new, import, delete) and the app itself
// (accent color, interface language, log out, account).
// A menu on the left from md up, a row of tabs above the section below.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, FileDown, FileUp, Link2, Loader2, LogOut, MonitorSmartphone, MonitorX, Plus, Trash2, User, Users, type LucideIcon } from 'lucide-react';
import { Navigate, NavLink, useParams } from 'react-router-dom';
import { ApiError, api, type ProfileDetail } from '../api';
import { ConfirmPopover } from '../components/ConfirmPopover';
import { InfoTip } from '../components/InfoTip';
import { Toggle } from '../components/Toggle';
import { Segmented } from '../components/RowEditor';
import { useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { hasUnsaved } from '../update';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, H1 } from '../ui';
import { Field, FieldList, FIELD_CONTROL } from '../components/Field';
import { useSession } from '../session';
import { ACCENTS, useAccent, type Accent } from '../accent';
import { Select } from '../components/Select';
import { LANGUAGES, REGIONS, browserLocale, displayName } from '../regions';
import { KeyRow, type KeyName, type KeyStatus } from '../components/KeyRow';
import { NuvioAccounts } from '../components/Nuvio';
import { Versions } from '../components/Versions';
import { AiAccess } from '../components/AiAccess';


function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-5">
      {title && <h2 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] text-gray-400 dark:text-gray-500 -mb-3">{title}</h2>}
      {children}
    </section>
  );
}


/** The profile's own fields, one save: name, language, country; title details (episode source); search rows. */
function ProfileForm() {
  const { t, lang } = useI18n();
  const { current, reload } = useProfiles();
  const [detail, setDetail] = useState<ProfileDetail | null>(null);
  const [name, setName] = useState('');
  const [language, setLanguage] = useState('');
  const [region, setRegion] = useState('');
  const [meta, setMeta] = useState(true);
  const [episodes, setEpisodes] = useState<'tmdb' | 'tvdb'>('tmdb');
  const [search, setSearch] = useState(true);
  const [searchAnime, setSearchAnime] = useState(true);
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
      setSearch(d.profile.search?.enabled !== false);
      setSearchAnime(d.profile.search?.anime !== false);
      setState('idle');
    });
  }, [current]);
  useEffect(load, [load]);

  if (!detail || !current) return null;
  const dirty = name.trim() !== detail.profile.name || language !== detail.profile.language || region !== detail.profile.region
    || meta !== (detail.profile.meta !== false)
    || episodes !== (detail.profile.episodes === 'tvdb' ? 'tvdb' : 'tmdb')
    || search !== (detail.profile.search?.enabled !== false)
    || searchAnime !== (detail.profile.search?.anime !== false);

  const save = async () => {
    setState('saving');
    try {
      const { meta: _m, episodes: _e, search: _s, ...rest } = detail.profile;
      const searchDef = search && searchAnime ? undefined : { enabled: search, anime: searchAnime };
      const profile = {
        ...rest, name: name.trim(), language, region,
        ...(meta ? {} : { meta: false }), ...(episodes === 'tvdb' ? { episodes } : {}), ...(searchDef ? { search: searchDef } : {}),
      };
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
  const [keys, setKeys] = useState<Record<KeyName, KeyStatus> | null>(null);
  useEffect(() => {
    api<Record<KeyName, KeyStatus>>('/keys').then(setKeys).catch(() => setKeys(null));
  }, []);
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

function NewProfileSection() {
  const { t } = useI18n();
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
          if (name.trim()) void create({ name: name.trim(), ...browserLocale() });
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

/** Download the current profile (as saved) as a JSON file: "Import file" reads it back here or on another install. */
function ExportProfileSection() {
  const { t } = useI18n();
  const { current } = useProfiles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!current) return null;
  const download = async () => {
    setBusy(true);
    setError(false);
    try {
      const d = await api<ProfileDetail>(`/profiles/${current.slug}`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(d.profile, null, 2) + '\n'], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${current.slug}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={t('settings.export_profile')}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 min-w-48 flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          {current.name}
          <InfoTip label={t('settings.export_profile')}>{t('settings.export_hint')}</InfoTip>
        </p>
        <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => void download()}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />} {t('settings.export')}
        </button>
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{t('common.error')}</p>}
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

type SectionId = 'profile' | 'services' | 'profiles' | 'app';
const SECTIONS: { id: SectionId; Icon: LucideIcon }[] = [
  { id: 'profile', Icon: User },
  { id: 'services', Icon: Link2 },
  { id: 'profiles', Icon: Users },
  { id: 'app', Icon: MonitorSmartphone },
];
/** Sections merged into others: old links still land in the right place. */
const MOVED: Record<string, SectionId> = { details: 'profile', search: 'profile', keys: 'services', nuvio: 'services', ai: 'services' };

const MENU_ITEM = 'press shrink-0 flex items-center gap-2.5 h-9 px-3 rounded-lg text-sm font-medium whitespace-nowrap transition-colors';

export default function Settings() {
  const { t } = useI18n();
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
  if (!current) return <Navigate to={`/settings/${MOVED[section ?? ''] ?? 'profile'}`} replace />;
  return (
    <div className="flex flex-col gap-6 md:gap-10 stagger">
      <h1 className={H1}>{t('settings.title')}</h1>
      <div className="flex flex-col md:flex-row gap-6 md:gap-10">
        <nav className="flex md:flex-col gap-1 md:w-48 shrink-0 overflow-x-auto md:overflow-visible -mx-4 px-4 -my-1 py-1 md:m-0 md:p-0 md:sticky md:top-28 md:self-start">
          {SECTIONS.map(({ id, Icon }, i) => (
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
                  {t(`settings.section_${id}`)}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        {/* Clips the sideways slide without cutting the edges of the controls (they are drawn just outside the box). */}
        <div className="flex-1 min-w-0 overflow-x-clip -mx-2 px-2">
          <div key={current.id} className={`flex flex-col gap-8 md:gap-10 ${dir.current > 0 ? 'animate-sectionNext' : dir.current < 0 ? 'animate-sectionPrev' : 'animate-fadeIn'}`}>
            <h2 className="font-display text-xl md:text-2xl font-normal text-gray-900 dark:text-white">{t(`settings.section_${current.id}`)}</h2>
            {current.id === 'profile' && (
              <>
                <ProfileForm />
                <FieldList><Versions /></FieldList>
              </>
            )}
            {current.id === 'services' && (
              <>
                <Section title={t('settings.section_keys')}><KeysSection /></Section>
                <Section title={t('settings.section_nuvio')}><NuvioAccounts /></Section>
                <Section title={t('settings.section_ai')}><AiAccess /></Section>
              </>
            )}
            {current.id === 'profiles' && (
              <>
                <NewProfileSection />
                <ExportProfileSection />
                <DeleteProfileSection />
              </>
            )}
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
