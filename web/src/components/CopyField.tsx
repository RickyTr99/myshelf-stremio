// Read-only value with a Copy button (install address, AI address, a new token).
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useI18n } from '../i18n';
import { BTN_SECONDARY, copyToClipboard } from '../ui';

export function CopyField({ value }: { value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    setCopied(await copyToClipboard(value));
    setTimeout(() => setCopied(null), 1800);
  };
  return (
    <div className="flex gap-2 items-stretch">
      {/* Selectable on its own: if copying fails the address can still be copied by hand. */}
      <input readOnly value={value} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 h-9 rounded-lg px-3 text-[13px] sm:text-sm font-mono text-gray-700 dark:text-gray-200" />
      <button onClick={copy} className={BTN_SECONDARY} title={t('common.copy')}>
        {copied ? <Check size={16} /> : <Copy size={16} />}
        <span className="hidden sm:inline">{copied ? t('common.copied') : t('common.copy')}</span>
      </button>
    </div>
  );
}
