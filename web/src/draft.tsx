// The home of the profile (its rows and its collections) edited as a local draft, saved as a whole with a conflict
// check: unsaved changes block leaving the page, the tab and the automatic reload. Saves made elsewhere (an AI over
// MCP, another tab) are noticed when the page comes back into view and every 30 s while it is visible: without local
// changes the draft reloads by itself (with Undo), with local changes the user chooses.
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactElement, type SetStateAction } from 'react';
import { useBlocker } from 'react-router-dom';
import { AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
import { ApiError, api, type CatalogDef, type Collection, type ProfileDetail, type Row } from './api';
import { useI18n } from './i18n';
import { useProfiles } from './profiles';
import { peek, remember } from './memo';
import { BTN_PRIMARY, BTN_SECONDARY, CARD } from './ui';
import { blockReload } from './update';
import { ProfileChanged, ProfileReloaded, type AiActive, type Updated } from './components/ProfileChanged';

/** How often a visible Home checks for saves made elsewhere; more often while an AI client works on the profile. */
const CHECK_MS = 30_000;
const CHECK_AI_MS = 5_000;
/** How long the "updated" notice stays. */
const NOTICE_MS = 15_000;

export interface HomeDraft {
  catalogs: CatalogDef[];
  collections: Collection[];
}

const BLOCK_ID = 'home';

export interface ProfileDraft {
  slug: string | null;
  detail: ProfileDetail | null;
  draft: HomeDraft;
  setDraft: Dispatch<SetStateAction<HomeDraft>>;
  dirty: boolean;
  /** AI clients working on this profile now (MCP). */
  ai: AiActive[];
  /** Shown instead of the page while there is nothing to edit (loading, error, no profiles). */
  placeholder: ReactElement | null;
  saveBar: ReactElement | null;
}

const savedOf = (d: ProfileDetail): HomeDraft => ({ catalogs: d.profile.catalogs, collections: d.profile.collections ?? [] });
/** A remembered copy that is really a profile (memo.ts keeps only good answers, but a page must never break on one). */
const usable = (d: ProfileDetail | undefined): ProfileDetail | null => (d && Array.isArray(d.profile?.catalogs) ? d : null);

export function useProfileDraft(): ProfileDraft {
  const { t } = useI18n();
  const { current, list, error: listError, reload: reloadList } = useProfiles();
  // Shown at once from the last copy (memo.ts); the fresh one replaces it, and the draft only if the saved profile changed.
  const [detail, setDetail] = useState<ProfileDetail | null>(() => (current ? usable(peek<ProfileDetail>(`/profiles/${current.slug}`)) : null));
  const [draft, setDraft] = useState<HomeDraft>(() => (detail ? savedOf(detail) : { catalogs: [], collections: [] }));
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  /** Saved elsewhere while there are local changes. */
  const [remote, setRemote] = useState<Updated | null>(null);
  /** Reloaded after a save made elsewhere. */
  const [notice, setNotice] = useState<Updated | null>(null);
  const [ai, setAi] = useState<AiActive[]>([]);

  const shownRef = useRef(detail);
  shownRef.current = detail;
  useEffect(() => {
    if (detail) remember(`/profiles/${detail.slug}`, detail);
  }, [detail]);

  const load = useCallback((): Promise<void> => {
    if (!current) return Promise.resolve();
    setLoadError(false);
    setConflict(false);
    setRemote(null);
    setSaveError(null);
    const path = `/profiles/${current.slug}`;
    const cached = usable(peek<ProfileDetail>(path));
    if (cached && shownRef.current?.slug !== current.slug) {
      setDetail(cached);
      setDraft(savedOf(cached));
    }
    return api<ProfileDetail>(path)
      .then((d) => {
        const shown = shownRef.current;
        if (!shown || shown.slug !== d.slug || shown.updatedAt !== d.updatedAt) setDraft(savedOf(d));
        setDetail(d);
      })
      .catch(() => setLoadError(true));
  }, [current]);
  useEffect(() => {
    setNotice(null);
    setAi([]);
    void load();
  }, [load]);

  const dirty = useMemo(() => detail !== null && JSON.stringify(draft) !== JSON.stringify(savedOf(detail)), [draft, detail]);

  // Saves made elsewhere. Refs: the checks run from timers and window events.
  const state = useRef({ detail, dirty, saving });
  state.current = { detail, dirty, saving };
  const checking = useRef(false);
  const check = useCallback(async () => {
    const { detail: d, dirty: localChanges, saving: busy } = state.current;
    if (!current || !d || d.slug !== current.slug || busy || checking.current) return;
    checking.current = true;
    try {
      // dirty tells AI clients that there are unsaved changes here.
      const u = await api<Updated>(`/profiles/${current.slug}/updated?dirty=${localChanges ? 1 : 0}`);
      setAi(u.ai ?? []);
      if (u.updatedAt === state.current.detail?.updatedAt) return;
      if (localChanges) {
        setRemote(u);
      } else {
        await load();
        setNotice(u);
        reloadList();
      }
    } catch {
      // Offline or the session ended: the next check tries again.
    } finally {
      checking.current = false;
    }
  }, [current, load, reloadList]);
  const aiBusy = ai.length > 0;
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === 'visible') void check();
    };
    const timer = window.setInterval(onShow, aiBusy ? CHECK_AI_MS : CHECK_MS);
    window.addEventListener('focus', onShow);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onShow);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [check, aiBusy]);
  // First check once the profile is there (shows a working AI at once), and whenever local changes start or end
  // (AI clients learn about them).
  const loaded = detail?.slug;
  useEffect(() => {
    if (loaded) void check();
  }, [loaded, dirty, check]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);
  // Local changes started: the notice of the reload no longer applies.
  useEffect(() => {
    if (dirty) setNotice(null);
  }, [dirty]);

  const undo = async () => {
    if (!current || !notice?.undo) return;
    try {
      await api(`/profiles/${current.slug}/versions/${notice.undo}/restore`, { method: 'POST', body: { updatedAt: notice.updatedAt } });
    } catch {
      // Changed again meanwhile: reload shows what is there now.
    }
    setNotice(null);
    await load();
    reloadList();
  };

  // Unsaved changes: ask before leaving the page, the editor or the tab; never auto-reload over them.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (window.confirm(t('home.leave'))) blocker.proceed();
      else blocker.reset();
    }
  }, [blocker, t]);
  useEffect(() => {
    blockReload(BLOCK_ID, dirty);
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
  useEffect(() => () => blockReload(BLOCK_ID, false), []);

  const save = async () => {
    if (!detail || !current) return;
    setSaving(true);
    setSaveError(null);
    try {
      const profile = { ...detail.profile, catalogs: draft.catalogs, collections: draft.collections };
      const r = await api<{ updatedAt: number; rows: Row[]; collectionsSync: ProfileDetail['collectionsSync'] }>(`/profiles/${current.slug}`, {
        method: 'PUT',
        body: { profile, updatedAt: detail.updatedAt },
      });
      setDetail({ ...detail, updatedAt: r.updatedAt, rows: r.rows, profile, collectionsSync: r.collectionsSync });
      reloadList();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const u = await api<Updated>(`/profiles/${current.slug}/updated?dirty=1`).catch(() => null);
        if (u) setRemote(u);
        else setConflict(true);
      } else setSaveError(e instanceof ApiError && e.status === 400 ? e.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  let placeholder: ReactElement | null = null;
  if (listError || loadError) {
    placeholder = (
      <div className="py-16 text-center">
        <p className="text-gray-500 dark:text-gray-400">{t('common.error')}</p>
        <button className={`${BTN_SECONDARY} mt-4`} onClick={listError ? reloadList : () => void load()}>{t('common.retry')}</button>
      </div>
    );
  } else if (list && list.length === 0) {
    placeholder = (
      <div className="py-16 text-center">
        <p className="font-semibold text-gray-700 dark:text-gray-200">{t('home.no_profiles')}</p>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t('home.no_profiles_hint')}</p>
      </div>
    );
  } else if (!detail || !current) {
    placeholder = (
      <div className="py-16 flex justify-center text-gray-400">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

  const saveBar = !detail ? null : remote ? (
    <ProfileChanged
      by={remote}
      onReload={() => void load()}
      onKeep={() => {
        // The next save overwrites the other one, which stays in the version history.
        setDetail({ ...detail, updatedAt: remote.updatedAt });
        setRemote(null);
      }}
    />
  ) : notice && !dirty ? (
    <ProfileReloaded by={notice} onUndo={undo} onClose={() => setNotice(null)} />
  ) : dirty || conflict ? (
      <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-6 z-40 px-3 flex justify-center pointer-events-none">
        <div className={`${CARD} pointer-events-auto shadow-xl px-4 py-3 flex flex-wrap items-center gap-3 animate-slideUp max-w-full`}>
          {conflict ? (
            <>
              <span className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
                <AlertTriangle size={16} /> {t('home.conflict')}
              </span>
              <button className={BTN_SECONDARY} onClick={() => void load()}>
                <RotateCcw size={16} /> {t('common.reload')}
              </button>
            </>
          ) : (
            <>
              <span className="text-sm font-medium text-gray-700 dark:text-gray-200 break-words min-w-0">{saveError ?? t('home.unsaved')}</span>
              <button className={BTN_SECONDARY} disabled={saving} onClick={() => setDraft(savedOf(detail))}>{t('common.cancel')}</button>
              <button className={BTN_PRIMARY} disabled={saving} onClick={save}>
                {saving && <Loader2 size={16} className="animate-spin" />} {saving ? t('common.saving') : t('common.save')}
              </button>
            </>
          )}
        </div>
      </div>
    ) : null;

  return { slug: current?.slug ?? null, detail, draft, setDraft, dirty, ai, placeholder, saveBar };
}
