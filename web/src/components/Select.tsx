// Drop-in replacement for <select>: the native popup is drawn by the OS/browser and ignores the theme, so the list
// is ours (portal, fixed, above or below the button). Takes the same <option>/<optgroup> children; onChange gets the
// value.
import { Children, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

interface Item { kind: 'option'; value: string; label: ReactNode; disabled: boolean }
interface Group { kind: 'group'; label: string }
type Entry = Item | Group;

type El = ReactElement<{ value?: string | number; label?: string; disabled?: boolean; children?: ReactNode }>;

/** Flattens <option>/<optgroup> children (through fragments, arrays and conditionals). */
function entries(children: ReactNode, out: Entry[] = []): Entry[] {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as El;
    if (el.type === 'option') {
      out.push({ kind: 'option', value: String(el.props.value ?? ''), label: el.props.children, disabled: Boolean(el.props.disabled) });
    } else if (el.type === 'optgroup') {
      out.push({ kind: 'group', label: el.props.label ?? '' });
      entries(el.props.children, out);
    } else {
      entries(el.props.children, out);
    }
  });
  return out;
}

const MAX_H = 420;
const GAP = 6;

export function Select({
  value,
  onChange,
  children,
  className = '',
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  className?: string;
  'aria-label'?: string;
}) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number; above: boolean } | null>(null);
  const all = entries(children);
  const options = all.filter((e): e is Item => e.kind === 'option');
  const current = options.find((o) => o.value === value);

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - GAP - 8;
    const aboveSpace = r.top - GAP - 8;
    const above = below < Math.min(MAX_H, 200) && aboveSpace > below;
    const width = Math.min(Math.max(r.width, 200), window.innerWidth - 16);
    const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
    setPos({ left, width, above, top: above ? r.top - GAP : r.bottom + GAP, maxH: Math.min(MAX_H, above ? aboveSpace : below) });
  }, []);

  const show = () => {
    place();
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const close = useCallback((focus = true) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  }, []);
  const pick = (o: Item) => {
    if (o.disabled) return;
    if (o.value !== value) onChange(o.value);
    close();
  };

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  // The chosen option starts in view.
  useLayoutEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !list.current?.contains(t)) close(false);
    };
    const onScroll = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) close(false);
    };
    const onResize = () => close(false);
    // Capture, so Escape closes only this list and not the modal under it.
    const onKey = (e: KeyboardEvent) => {
      const step = (from: number, dir: number) => {
        for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (!options[i]!.disabled) return i;
        return from;
      };
      if (e.key === 'Tab') return close(false);
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      } else if (e.key === 'ArrowDown') setActive((a) => step(a, 1));
      else if (e.key === 'ArrowUp') setActive((a) => step(a, -1));
      else if (e.key === 'Home') setActive(step(-1, 1));
      else if (e.key === 'End') setActive(step(options.length, -1));
      else if (e.key === 'Enter') {
        const o = options[active];
        if (o) pick(o);
      } else if (e.key.length === 1 && e.key !== ' ') {
        const k = e.key.toLowerCase();
        const n = options.findIndex((o, i) => i > active && !o.disabled && String(textOf(o.label)).toLowerCase().startsWith(k));
        const m = n >= 0 ? n : options.findIndex((o) => !o.disabled && String(textOf(o.label)).toLowerCase().startsWith(k));
        if (m >= 0) setActive(m);
      } else return;
      e.preventDefault();
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey, { capture: true });
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, { capture: true });
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onResize);
    };
  });

  let n = -1;
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={ariaLabel}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            show();
          }
        }}
        className={`${className} btn-key inline-flex items-center justify-between gap-2 text-left cursor-pointer active:translate-y-px transition-[box-shadow,transform]`}
      >
        <span className="truncate">{current?.label ?? ''}</span>
        <ChevronDown size={16} className={`shrink-0 text-gray-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && pos &&
        createPortal(
          <div
            style={{ left: pos.left, top: pos.top, width: pos.width, transform: pos.above ? 'translateY(-100%)' : undefined }}
            className="fixed z-[70]"
          >
            {/* The surface and the animation sit on a wrapper, not on the scrolling list: Chrome on Android paints a
                scroller's content layer before its background, so for a moment the options floated over the page. */}
            <div className={`key-float rounded-xl overflow-hidden ${pos.above ? 'animate-popIn' : 'animate-fadeInDown'}`}>
            <div
              ref={list}
              id={id}
              role="listbox"
              style={{ maxHeight: pos.maxH }}
              className="overflow-y-auto overscroll-contain p-1.5"
            >
              {all.map((e, i) => {
                if (e.kind === 'group') {
                  return (
                    <div key={`g${i}`} role="presentation" className="px-3 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      {e.label}
                    </div>
                  );
                }
                const idx = ++n;
                const selected = e.value === value;
                return (
                  <div
                    key={`o${i}`}
                    data-i={idx}
                    role="option"
                    aria-selected={selected}
                    aria-disabled={e.disabled || undefined}
                    onPointerEnter={() => !e.disabled && setActive(idx)}
                    onClick={() => pick(e)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm select-none ${
                      e.disabled
                        ? 'text-gray-400 dark:text-gray-500 cursor-default'
                        : `cursor-pointer ${selected ? 'text-gray-900 dark:text-white font-medium' : 'text-gray-700 dark:text-gray-300'} ${
                            idx === active ? 'bg-gray-100 dark:bg-white/[0.06]' : ''
                          }`
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{e.label}</span>
                    {selected && <Check size={15} className="shrink-0 text-accent-500 dark:text-accent-300" />}
                  </div>
                );
              })}
            </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return '';
}
