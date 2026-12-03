// Version history of the current profile (Settings → Profile): who saved each earlier state and when, and restoring
// one. A restore is a save too: it can be undone from the same list.
import { useCallback, useEffect, useState } from 'react';
import { FileText, FileUp, Loader2, Pencil, RotateCcw, Sparkles, Terminal, type LucideIcon } from 'lucide-react';
import { ApiError, api } from '../api';
import { useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { ago } from '../time';
import { BTN_SECONDARY } from '../ui';
import { ConfirmPopover } from './ConfirmPopover';
import { Disclosure } from './Field';
import { InfoTip } from './InfoTip';

type Author = 'editor' | 'ai' | 'file' | 'import' | 'cli';

export interface Version {
  id: number;
  savedAt: number;
  author: Author;
  replacedAt: number;
  replacedBy: Author;
  summary: { rows: number; collections: number };
  changes: number;
  notes: string[];
  restore: boolean;
}

interface VersionList { updatedAt: number; author: Author; versions: Version[] }

const ICONS: Record<Author, LucideIcon> = { editor: Pencil, ai: Sparkles, file: FileText, import: FileUp, cli: Terminal };

/** The AI's notes of a group, one per change (older saves joined several with "; "), repeats counted. */
function changeList(notes: string[]): string[] {
  const counts = new Map<string, number>();
  for (const n of notes.flatMap((x) => x.split('; '))) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n));
}

function AiChanges({ notes }: { notes: string[] }) {
  const { t } = useI18n();
  if (!notes.length) return null;
  return (
    <InfoTip label={t('versions.ai_changes')}>
      <span className="block font-medium mb-1">{t('versions.ai_changes')}</span>
      <ul className="list-disc pl-4">{changeList(notes).map((n, i) => <li key={i}>{n}</li>)}</ul>
    </InfoTip>
  );
}

function Head({ author, at, sub }: { author: Author; at: number; sub: string }) {
  const { t, lang } = useI18n();
  const Icon = ICONS[author] ?? Pencil;
  return (
    <>
      <Icon size={16} className="shrink-0 text-gray-400" aria-label={t(`versions.author_${author}`)} />
      <span className="min-w-0 flex-1 flex flex-col">
        <span className="text-sm text-gray-200">{ago(at, lang)}</span>
        <span className="font-mono text-[12px] text-gray-500 tabular-nums truncate">{sub}</span>
      </span>
    </>
  );
}

// `notes`: the AI changes that made this version (kept on the version they replaced, the next older one).
function Entry({ v, notes, busy, onRestore }: { v: Version; notes: string[]; busy: boolean; onRestore: () => void }) {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="py-2.5 flex items-center gap-3">
      <Head author={v.author} at={v.savedAt} sub={t('versions.summary', { rows: v.summary.rows, collections: v.summary.collections })} />
      <AiChanges notes={notes} />
      <div className="relative">
        <button type="button" className={`${BTN_SECONDARY} h-8 px-3`} disabled={busy} onClick={() => setConfirm((x) => !x)}>
          <RotateCcw size={15} /> <span className="hidden sm:inline">{t('versions.restore')}</span>
        </button>
        <ConfirmPopover
          open={confirm}
          align="right"
          message={t('versions.restore_confirm')}
          confirmLabel={t('versions.restore')}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            onRestore();
          }}
        />
      </div>
    </li>
  );
}

export function Versions() {
  const { t } = useI18n();
  const { current, reload } = useProfiles();
  const [data, setData] = useState<VersionList | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    if (!current) return;
    api<VersionList>(`/profiles/${current.slug}/versions`).then(setData).catch(() => setError(true));
  }, [current]);
  useEffect(load, [load]);

  if (!current || !data) return null;
  const restore = async (id: number) => {
    setBusy(true);
    setError(false);
    try {
      await api(`/profiles/${current.slug}/versions/${id}/restore`, { method: 'POST', body: { updatedAt: data.updatedAt } });
      reload();
    } catch (e) {
      // Saved meanwhile somewhere else: the list is read again, nothing restored.
      if (e instanceof ApiError && e.status === 409) load();
      else setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Disclosure label={t('versions.title')} summary={data.versions.length ? String(data.versions.length) : t('versions.none')}>
      {busy && <Loader2 size={16} className="animate-spin text-gray-400 mb-2" />}
      {error && <p className="text-sm text-red-400 mb-2">{t('common.error')}</p>}
      {data.versions.length > 0 && (
        <ul className="flex flex-col divide-y divide-white/[0.06]">
          <li className="py-2.5 flex items-center gap-3">
            <Head author={data.author} at={data.updatedAt} sub={t('versions.current')} />
            <AiChanges notes={data.versions[0]!.replacedBy === 'ai' ? data.versions[0]!.notes : []} />
          </li>
          {data.versions.map((v, i) => {
            const older = data.versions[i + 1];
            const notes = v.author === 'ai' && older?.replacedBy === 'ai' ? older.notes : [];
            return <Entry key={v.id} v={v} notes={notes} busy={busy} onRestore={() => void restore(v.id)} />;
          })}
        </ul>
      )}
    </Disclosure>
  );
}
