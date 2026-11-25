// Confirmation anchored to the button that opens it (same pattern for every destructive action). Place it inside a
// `relative` wrapper around the trigger only.
import { useI18n } from '../i18n';

export function ConfirmPopover({
  open,
  message,
  confirmLabel,
  onCancel,
  onConfirm,
  align = 'left',
}: {
  open: boolean;
  message: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  align?: 'left' | 'right';
}) {
  const { t } = useI18n();
  if (!open) return null;
  return (
    <div
      className={`absolute ${align === 'left' ? 'left-0' : 'right-0'} bottom-full mb-1.5 z-20 w-60 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-xl p-3 flex flex-col gap-3 animate-fadeIn`}
    >
      <p className="text-sm font-medium text-gray-700 dark:text-gray-200 text-center">{message}</p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 h-8 rounded-lg text-sm font-medium border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="flex-1 h-8 rounded-lg text-sm font-semibold bg-red-500 hover:bg-red-600 text-white transition-colors"
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}
