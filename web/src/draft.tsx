// The home of the profile (its rows and its collections) edited as a local draft, saved as a whole with a conflict
// check: unsaved changes block leaving the page, the tab and the automatic reload.
import { useCallback, useEffect, useMemo, useState, type Dispatch, type ReactElement, type SetStateAction } from 'react';
import { useBlocker } from 'react-router-dom';
import { AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
import { ApiError, api, type CatalogDef, type Collection, type ProfileDetail, type Row } from './api';
import { useI18n } from './i18n';
import { useProfiles } from './profiles';
import { BTN_PRIMARY, BTN_SECONDARY, CARD } from './ui';
import { blockReload } from './update';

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
  /** Shown instead of the page while there is nothing to edit (loading, error, no profiles). */
  placeholder: ReactElement | null;
  saveBar: ReactElement | null;
}

const savedOf = (d: ProfileDetail): HomeDraft => ({ catalogs: d.profile.catalogs, collections: d.profile.collections ?? [] });

export function useProfileDraft(): ProfileDraft {
  const { t } = useI18n();
  const { current, list, error: listError, reload: reloadList } = useProfiles();
  const [detail, setDetail] = useState<ProfileDetail | null>(null);
  const [draft, setDraft] = useState<HomeDraft>({ catalogs: [], collections: [] });
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const load = useCallback(() => {
    if (!current) return;
    setLoadError(false);
    setConflict(false);
    setSaveError(null);
    api<ProfileDetail>(`/profiles/${current.slug}`)
      .then((d) => {
        setDetail(d);
        setDraft(savedOf(d));
      })
      .catch(() => setLoadError(true));
  }, [current]);
  useEffect(load, [load]);

  const dirty = useMemo(() => detail !== null && JSON.stringify(draft) !== JSON.stringify(savedOf(detail)), [draft, detail]);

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
      if (e instanceof ApiError && e.status === 409) setConflict(true);
      else setSaveError(e instanceof ApiError && e.status === 400 ? e.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  let placeholder: ReactElement | null = null;
  if (listError || loadError) {
    placeholder = (
      <div className="py-16 text-center">
        <p className="text-gray-500 dark:text-gray-400">{t('common.error')}</p>
        <button className={`${BTN_SECONDARY} mt-4`} onClick={listError ? reloadList : load}>{t('common.retry')}</button>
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

  const saveBar =
    detail && (dirty || conflict) ? (
      <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-6 z-40 px-3 flex justify-center pointer-events-none">
        <div className={`${CARD} pointer-events-auto shadow-xl px-4 py-3 flex flex-wrap items-center gap-3 animate-slideUp max-w-full`}>
          {conflict ? (
            <>
              <span className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
                <AlertTriangle size={16} /> {t('home.conflict')}
              </span>
              <button className={BTN_SECONDARY} onClick={load}>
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

  return { slug: current?.slug ?? null, detail, draft, setDraft, dirty, placeholder, saveBar };
}
