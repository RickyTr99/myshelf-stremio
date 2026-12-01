// The profile was saved elsewhere (an AI, another tab) while the Home is open. Without local changes the Home has
// already reloaded: a short notice with Undo. With local changes: reload (losing them) or keep them (the next save
// overwrites; the other save stays in the version history).
import { useState } from 'react';
import { AlertTriangle, Loader2, RotateCcw, Sparkles, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { BTN_GHOST, BTN_SECONDARY, CARD } from '../ui';
import { ConfirmPopover } from './ConfirmPopover';

export interface Updated {
  updatedAt: number;
  author: string;
  /** The version that undoes that save. */
  undo: number | null;
}

const BAR = 'fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-6 z-40 px-3 flex justify-center pointer-events-none';

function Bar({ children }: { children: React.ReactNode }) {
  return (
    <div className={BAR}>
      <div className={`${CARD} pointer-events-auto shadow-xl px-4 py-3 flex flex-wrap items-center gap-3 animate-slideUp max-w-full`}>{children}</div>
    </div>
  );
}

/** Reloaded after a save made elsewhere. */
export function ProfileReloaded({ by, onUndo, onClose }: { by: Updated; onUndo: () => Promise<void>; onClose: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <Bar>
      <span className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-200">
        {by.author === 'ai' && <Sparkles size={16} className="text-accent-300" />}
        {t(by.author === 'ai' ? 'home.updated_ai' : 'home.updated')}
      </span>
      {by.undo != null && (
        <button
          className={BTN_SECONDARY}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            onUndo().finally(() => setBusy(false));
          }}
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <RotateCcw size={16} />} {t('home.undo')}
        </button>
      )}
      <button className={`${BTN_GHOST} -mr-2`} aria-label={t('common.close')} onClick={onClose}>
        <X size={18} />
      </button>
    </Bar>
  );
}

/** Saved elsewhere while there are local changes. */
export function ProfileChanged({ by, onReload, onKeep }: { by: Updated; onReload: () => void; onKeep: () => void }) {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  return (
    <Bar>
      <span className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
        <AlertTriangle size={16} /> {t(by.author === 'ai' ? 'home.changed_ai' : 'home.conflict')}
      </span>
      <div className="relative">
        <button className={BTN_SECONDARY} onClick={() => setConfirm((v) => !v)}>
          <RotateCcw size={16} /> {t('common.reload')}
        </button>
        <ConfirmPopover open={confirm} message={t('home.reload_lose')} confirmLabel={t('common.reload')} onCancel={() => setConfirm(false)} onConfirm={onReload} />
      </div>
      <button className={BTN_SECONDARY} onClick={onKeep}>{t('home.keep_mine')}</button>
    </Bar>
  );
}
