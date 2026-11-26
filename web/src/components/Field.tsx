// Settings rows for the editors: label on the left, control on the right, thin separators between rows (the parent
// is a FieldList). Disclosure is a row that opens below itself, with a summary of its value while closed.
import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { InfoTip } from './InfoTip';

export const FIELD_LIST = 'flex flex-col divide-y divide-gray-100 dark:divide-white/[0.06]';

/** Compact select or input for the right side of a Field. */
export const FIELD_CONTROL =
  'h-10 min-w-0 max-w-full bg-gray-100 dark:bg-gray-800/70 border border-transparent text-gray-800 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 rounded-xl px-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent-400 transition-colors';

export function FieldList({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section>
      {title && <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-1">{title}</h3>}
      <div className={FIELD_LIST}>{children}</div>
    </section>
  );
}

function Label({ label, hint }: { label: string; hint?: ReactNode }) {
  return (
    <span className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-200">
      {label}
      {hint && <InfoTip label={label}>{hint}</InfoTip>}
    </span>
  );
}

/** Label and control on one line; `stacked` puts a wide control (a URL, a list) under the label. */
export function Field({ label, hint, stacked = false, children }: { label: string; hint?: ReactNode; stacked?: boolean; children: ReactNode }) {
  return stacked ? (
    <div className="py-3 flex flex-col gap-2">
      <Label label={label} hint={hint} />
      {children}
    </div>
  ) : (
    <div className="py-2.5 min-h-14 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <Label label={label} hint={hint} />
      <div className="flex flex-wrap items-center justify-end gap-2 min-w-0 ml-auto">{children}</div>
    </div>
  );
}

export function Disclosure({
  label,
  hint,
  summary,
  defaultOpen = false,
  children,
}: {
  label: string;
  hint?: ReactNode;
  /** Value shown on the right while closed. */
  summary?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <div className="py-2.5 min-h-14 flex items-center gap-4">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex-1 min-w-0 flex items-center gap-4 text-left group"
        >
          <span className="flex items-center gap-1.5 text-sm font-medium text-gray-700 dark:text-gray-200">
            <ChevronRight size={16} className={`text-gray-400 transition-transform duration-200 ${open ? 'rotate-90' : ''}`} />
            {label}
          </span>
          <span className="flex-1 min-w-0 text-right text-sm text-gray-500 dark:text-gray-400 truncate">{summary}</span>
        </button>
        {hint && <InfoTip label={label}>{hint}</InfoTip>}
      </div>
      {open && <div className="pb-4 pl-5 animate-fadeIn">{children}</div>}
    </div>
  );
}
