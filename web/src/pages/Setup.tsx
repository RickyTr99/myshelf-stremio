// First start: create the editor account, then the TMDB key and a first profile (starter rows, empty, or a file:
// a MyShelf profile or an Xperience export). On a server that already has profiles the profile step is skipped.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, FileUp, Loader2 } from 'lucide-react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ApiError, api, type ProfileSummary } from '../api';
import { InfoTip } from '../components/InfoTip';
import { KeyRow, type KeyName, type KeyStatus } from '../components/KeyRow';
import { Segmented } from '../components/RowEditor';
import { Select } from '../components/Select';
import { Disclosure, Field, FieldList, FIELD_CONTROL } from '../components/Field';
import { useI18n } from '../i18n';
import { rememberProfile } from '../profiles';
import { LANGUAGES, REGIONS, browserLocale, displayName } from '../regions';
import { useSession } from '../session';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LABEL } from '../ui';
import { Gate } from './Login';

type Step = 'account' | 'keys' | 'profile' | 'done';
const STEPS: Step[] = ['account', 'keys', 'profile', 'done'];
const MIN_PASSWORD = 8;

function Steps({ step, skipProfile }: { step: Step; skipProfile: boolean }) {
  const { t } = useI18n();
  const steps = STEPS.filter((s) => s !== 'done' && !(skipProfile && s === 'profile'));
  return (
    <ol className="flex items-center gap-2 mb-8">
      {steps.map((s, i) => {
        const done = STEPS.indexOf(step) > STEPS.indexOf(s);
        const active = s === step;
        return (
          <li key={s} className="flex items-center gap-2 min-w-0">
            {i > 0 && <span className="w-5 h-px bg-gray-300 dark:bg-white/10" />}
            <span
              className={`flex items-center justify-center w-5 h-5 rounded-md font-mono text-[10.5px] ${
                active ? 'bg-accent-400 text-accent-50' : done ? 'text-accent-300' : 'well text-gray-400 dark:text-gray-500'
              }`}
            >
              {done ? <Check size={12} /> : i + 1}
            </span>
            <span className={`text-xs truncate ${active ? 'text-gray-900 dark:text-white' : 'text-gray-400 dark:text-gray-500'}`}>{t(`setup.step_${s}`)}</span>
          </li>
        );
      })}
    </ol>
  );
}

function AccountStep({ onStart, onDone }: { onStart: (on: boolean) => void; onDone: () => void }) {
  const { t } = useI18n();
  const { createAccount } = useSession();
  const [code, setCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const short = password.length > 0 && password.length < MIN_PASSWORD;
  const mismatch = repeat.length > 0 && repeat !== password;
  const valid = code.trim() && username.trim() && password.length >= MIN_PASSWORD && repeat === password;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      onStart(true);
      await createAccount(code.trim(), username.trim(), password);
      onDone();
    } catch (err) {
      onStart(false);
      const status = err instanceof ApiError ? err.status : 0;
      setError(t(status === 409 ? 'setup.taken' : status === 403 ? 'setup.wrong_code' : status === 429 ? 'login.locked' : 'common.error'));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <div className={`${LABEL} flex items-center gap-1.5`}>
          <label htmlFor="setup-code">{t('setup.code')}</label>
          <InfoTip label={t('setup.code')}>{t('setup.code_info')}</InfoTip>
        </div>
        <input id="setup-code" name="setup-code" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} maxLength={32} value={code} onChange={(e) => setCode(e.target.value)} className={`${INPUT} font-mono uppercase`} />
      </div>
      <label>
        <span className={LABEL}>{t('login.username')}</span>
        <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={128} value={username} onChange={(e) => setUsername(e.target.value)} className={INPUT} />
      </label>
      <label>
        <span className={LABEL}>{t('login.password')}</span>
        <input type="password" name="new-password" autoComplete="new-password" maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} className={INPUT} />
        {short && <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">{t('setup.short', { n: MIN_PASSWORD })}</p>}
      </label>
      <label>
        <span className={LABEL}>{t('setup.repeat')}</span>
        <input type="password" name="repeat-password" autoComplete="new-password" maxLength={128} value={repeat} onChange={(e) => setRepeat(e.target.value)} className={INPUT} />
        {mismatch && <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">{t('setup.mismatch')}</p>}
      </label>
      {error && <p className="text-sm text-red-500 dark:text-red-400">{error}</p>}
      <button type="submit" disabled={!valid || busy} className={BTN_PRIMARY}>
        {busy && <Loader2 size={16} className="animate-spin" />} {t('setup.create_account')}
      </button>
    </form>
  );
}

function KeysStep({ onNext }: { onNext: () => void }) {
  const { t } = useI18n();
  const [keys, setKeys] = useState<Record<KeyName, KeyStatus> | null>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    api<Record<KeyName, KeyStatus>>('/keys').then(setKeys).catch(() => setKeys(null));
  }, []);
  if (!keys) return <Loader2 className="mx-auto animate-spin text-gray-400" />;
  const names: KeyName[] = more ? ['tmdb', 'trakt', 'mdblist', 'tvdb'] : ['tmdb'];
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col divide-y divide-gray-100 dark:divide-white/[0.06]">
        {names.map((n) => (
          <KeyRow key={n} name={n} status={keys[n]} onChange={(s) => setKeys({ ...keys, [n]: s })} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={BTN_PRIMARY} onClick={onNext}>
          {t(keys.tmdb.set ? 'setup.next' : 'setup.later')}
        </button>
        {!more && (
          <button type="button" className={BTN_SECONDARY} onClick={() => setMore(true)}>
            {t('setup.more_keys')}
          </button>
        )}
      </div>
    </div>
  );
}

type Start = 'example' | 'empty' | 'file';

function ProfileStep({ onDone }: { onDone: () => void }) {
  const { t, lang } = useI18n();
  const [start, setStart] = useState<Start>('example');
  const [name, setName] = useState('MyShelf');
  const [{ language, region }, setLocale] = useState(browserLocale);
  const [file, setFile] = useState<{ name: string; data: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [example, setExample] = useState<Array<{ name: string; type: string }>>([]);
  useEffect(() => {
    api<{ rows: Array<{ name: string; type: string }> }>('/example').then((r) => setExample(r.rows), () => {});
  }, []);

  const onFile = async (f: File) => {
    setError('');
    try {
      setFile({ name: f.name, data: JSON.parse(await f.text()) as unknown });
    } catch {
      setFile(null);
      setError(t('settings.bad_file'));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const ready = start === 'file' ? file !== null : name.trim().length > 0;
  const create = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    const body =
      start === 'file'
        ? { data: file!.data, region, replace: true }
        : { name: name.trim(), language, region, ...(start === 'example' ? { example: true } : {}) };
    try {
      const r = await api<{ slug: string }>('/profiles', { method: 'POST', body });
      rememberProfile(r.slug);
      onDone();
    } catch (e) {
      setError(start === 'file' ? t('settings.bad_file') : e instanceof ApiError && e.status === 400 ? e.message : t('common.error'));
      setBusy(false);
    }
  };

  const languages = LANGUAGES.includes(language) ? LANGUAGES : [language, ...LANGUAGES];
  return (
    <div className="flex flex-col gap-6">
      <Segmented
        value={start}
        onChange={(v) => {
          setStart(v);
          setError('');
        }}
        options={[
          { value: 'example', label: t('setup.start_example') },
          { value: 'empty', label: t('setup.start_empty') },
          { value: 'file', label: t('setup.start_file') },
        ]}
      />
      <FieldList>
        {start === 'example' && (
          <Disclosure label={t('setup.rows')} summary={String(example.length || '')}>
            <ul className="flex flex-col gap-1.5 text-sm">
              {example.map((r, i) => (
                <li key={i} className="flex justify-between gap-4">
                  <span className="text-gray-800 dark:text-gray-100 truncate">{r.name}</span>
                  <span className="text-gray-500 dark:text-gray-400 shrink-0">{t(`type.${r.type}`)}</span>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
        {start === 'file' ? (
          <Field label={t('settings.import')} hint={t('settings.import_hint')}>
            <button type="button" className={BTN_SECONDARY} onClick={() => fileRef.current?.click()}>
              <FileUp size={16} /> <span className="max-w-44 truncate">{file ? file.name : t('setup.choose_file')}</span>
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} />
          </Field>
        ) : (
          <>
            <Field label={t('settings.name')}>
              <input className={`${FIELD_CONTROL} w-52`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t('settings.language')}>
              <Select className={`${FIELD_CONTROL} w-52`} value={language} onChange={(v) => setLocale((l) => ({ ...l, language: v }))}>
                {languages.map((l) => <option key={l} value={l}>{displayName(l, lang, 'language')}</option>)}
              </Select>
            </Field>
          </>
        )}
        <Field label={t('settings.region')} hint={start === 'file' ? t('setup.region_file') : undefined}>
          <Select className={`${FIELD_CONTROL} w-52`} value={region} onChange={(v) => setLocale((l) => ({ ...l, region: v }))}>
            {REGIONS.map((r) => <option key={r} value={r}>{displayName(r, lang, 'region')}</option>)}
          </Select>
        </Field>
      </FieldList>
      {error && <p className="text-sm text-red-600 dark:text-red-400 break-words">{error}</p>}
      <div>
        <button type="button" className={BTN_PRIMARY} disabled={!ready || busy} onClick={() => void create()}>
          {busy && <Loader2 size={16} className="animate-spin" />} {t('settings.create')}
        </button>
      </div>
    </div>
  );
}

function DoneStep() {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <div className="flex flex-col items-start gap-6">
      <p className="flex items-center gap-2 text-gray-800 dark:text-gray-100">
        <Check size={18} className="text-accent-300" /> {t('setup.ready')}
      </p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={BTN_PRIMARY} onClick={() => navigate('/install', { replace: true })}>
          {t('nav.install')}
        </button>
        <button type="button" className={BTN_SECONDARY} onClick={() => navigate('/home', { replace: true })}>
          {t('nav.home')}
        </button>
      </div>
    </div>
  );
}

export default function Setup() {
  const { t, lang, setLang } = useI18n();
  const { setup, authenticated } = useSession();
  const [step, setStep] = useState<Step>('account');
  const [skipProfile, setSkipProfile] = useState(false);
  // Set when this wizard creates the account: from then on the session says "no setup", but the wizard goes on.
  const started = useRef(false);

  useEffect(() => {
    if (step !== 'keys') return;
    api<ProfileSummary[]>('/profiles').then((l) => setSkipProfile(l.length > 0)).catch(() => {});
  }, [step]);

  if (!setup && !started.current) return <Navigate to={authenticated ? '/home' : '/login'} replace />;

  return (
    <Gate wide>
      <div className="flex items-center justify-between gap-4 mb-2">
        <h1 className="font-display text-2xl font-normal text-gray-900 dark:text-white">{t(`setup.title_${step}`)}</h1>
        {step === 'account' && (
          <InfoTip label={t('setup.title_account')}>{t('setup.account_hint')}</InfoTip>
        )}
      </div>
      <Steps step={step} skipProfile={skipProfile} />
      <div key={step} className="animate-fadeIn">
        {step === 'account' && (
          <AccountStep
            onStart={(on) => {
              started.current = on;
            }}
            onDone={() => setStep('keys')}
          />
        )}
        {step === 'keys' && <KeysStep onNext={() => setStep(skipProfile ? 'done' : 'profile')} />}
        {step === 'profile' && <ProfileStep onDone={() => setStep('done')} />}
        {step === 'done' && <DoneStep />}
      </div>
      {step === 'account' && (
        <div className="mt-10 flex justify-center">
          <Segmented value={lang} onChange={setLang} options={[{ value: 'it', label: 'Italiano' }, { value: 'en', label: 'English' }]} />
        </div>
      )}
    </Gate>
  );
}
