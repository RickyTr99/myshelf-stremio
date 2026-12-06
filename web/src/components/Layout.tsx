// Page frame: floating navigation (top from md up, bottom below) whose highlight springs to the active section,
// profile and the settings gear on the right, TMDB (and TVDB, when its key is set) attribution at the end, as their terms require.
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Activity, Check, ChevronDown, Download, Search, Home as HomeIcon, Settings2 } from 'lucide-react';
import { api } from '../api';
import tmdbLogo from '../assets/tmdb.svg';
import { useI18n } from '../i18n';
import { Logo } from './Logo';
import { Stage } from './Stage';
import { useProfiles } from '../profiles';
import { prefetchApp } from '../memo';
import { hasUnsaved } from '../update';
import { pageScrollTop } from '../ui';

interface NavItem { to: string; label: string; Icon: ComponentType<{ size?: number; strokeWidth?: number }>; alert?: boolean }

/** Closes when clicking outside `ref`. */
function useOutside(ref: React.RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [ref, open, close]);
}

const MENU = 'key-float absolute right-0 mt-2 w-56 p-1.5 rounded-xl overflow-hidden animate-fadeInDown z-50';
const MENU_ITEM = 'w-full text-left px-3 py-2 rounded-lg text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors';
const ROUND_BTN =
  'btn-key h-9 sm:h-11 rounded-xl flex items-center justify-center text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors';

/**
 * Bar of icon + label links; an accent blob sits behind the active one and slides to the next (measured, so the
 * same code serves the fixed-width desktop items and the stretching mobile ones). Only `transform` moves, so the
 * slide runs on the compositor and stays smooth on phones while the next page mounts; it stretches a little halfway.
 */
function FloatingNav({ items, active, className, itemClass }: { items: NavItem[]; active: number; className: string; itemClass: string }) {
  const refs = useRef<(HTMLAnchorElement | null)[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const blobRef = useRef<HTMLSpanElement>(null);
  const [blob, setBlob] = useState<{ x: number; y: number; w: number; h: number; active: number } | null>(null);
  // Where the blob was last drawn and for which item: a new item animates, a resize just moves it.
  const shown = useRef<{ x: number; active: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[active];
      setBlob(el ? { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight, active } : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [active, items.length]);

  useLayoutEffect(() => {
    if (!blob) return;
    // The item comes from the measured blob, not from `active`: that changes one render before the blob does.
    const prev = shown.current;
    shown.current = { x: blob.x, active: blob.active };
    const el = blobRef.current;
    if (!el || !prev || prev.active === blob.active || prev.x === blob.x || !el.animate) return;
    const at = (x: number, sx = 1) => `translate(${x}px, ${blob.y}px) scaleX(${sx})`;
    const stretch = 1 + Math.min(0.25, (Math.abs(blob.x - prev.x) / blob.w) * 0.08);
    el.animate([{ transform: at(prev.x) }, { transform: at((prev.x + blob.x) / 2, stretch), offset: 0.4 }, { transform: at(blob.x) }], {
      duration: 420,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
  }, [blob]);

  return (
    <div ref={box} className={`key relative items-center p-1.5 gap-1 rounded-[20px] bg-gray-900/95 pointer-fine:bg-gray-900/60 pointer-fine:backdrop-blur-xl ${className}`}>
      {blob && (
        <span
          ref={blobRef}
          aria-hidden="true"
          className="absolute left-0 top-0 rounded-[14px] bg-accent-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] will-change-transform"
          style={{ width: blob.w, height: blob.h, transform: `translate(${blob.x}px, ${blob.y}px)` }}
        />
      )}
      {items.map(({ to, label, Icon, alert }, i) => (
        <NavLink
          key={to}
          to={to}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className={`relative flex flex-col items-center justify-center gap-1 rounded-[14px] text-[10px] sm:text-xs font-medium leading-none transition-colors duration-300 ${
            i === active ? 'text-accent-50' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
          } ${itemClass}`}
        >
          <Icon size={20} strokeWidth={1.9} />
          <span className="truncate max-w-full px-0.5">{label}</span>
          {alert && i !== active && <span aria-hidden="true" className="absolute top-2 right-[calc(50%-17px)] w-[7px] h-[7px] rounded-full bg-orange-400" />}
        </NavLink>
      ))}
    </div>
  );
}

function ProfileSwitcher() {
  const { list, current, select } = useProfiles();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, open, () => setOpen(false));
  if (!current || !list || list.length < 2) return null;
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className={`${ROUND_BTN} gap-1.5 px-3 sm:px-4 text-sm font-semibold text-gray-700 dark:text-gray-200 max-w-40`} title={t('menu.profile')}>
        <span className="truncate">{current.name}</span>
        <ChevronDown size={15} className="shrink-0" />
      </button>
      {open && (
        <div className={MENU}>
          {list.map((p) => (
            <button key={p.slug} className={MENU_ITEM} onClick={() => {
              setOpen(false);
              if (p.slug === current.slug || (hasUnsaved() && !window.confirm(t('home.leave')))) return;
              select(p.slug);
            }}>
              <span className="w-4 shrink-0">{p.slug === current.slug && <Check size={15} />}</span>
              <span className="truncate">{p.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Settings (and the app's own options inside them) behind the gear on the right. */
function SettingsButton({ active }: { active: boolean }) {
  const { t } = useI18n();
  return (
    <NavLink
      to="/settings"
      className={`${ROUND_BTN} w-9 sm:w-11 ${active ? '!text-accent-400 dark:!text-accent-300' : ''}`}
      aria-label={t('nav.settings')}
      title={t('nav.settings')}
    >
      <Settings2 size={19} strokeWidth={1.9} />
    </NavLink>
  );
}

export default function Layout() {
  const { t } = useI18n();
  // The pages' data in the background, so each one shows at once (memo.ts).
  const slug = useProfiles().current?.slug;
  useEffect(() => prefetchApp(slug), [slug]);
  const location = useLocation();
  const [logoOpacity, setLogoOpacity] = useState(1);
  const [tvdb, setTvdb] = useState(false);

  useEffect(() => {
    api<Record<string, { set: boolean }>>('/keys').then((k) => setTvdb(Boolean(k.tvdb?.set))).catch(() => {});
  }, []);

  // The torch on `.torch` cards follows the pointer.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('.torch');
      if (!el) return;
      const box = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - box.left}px`);
      el.style.setProperty('--my', `${e.clientY - box.top}px`);
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    return () => document.removeEventListener('pointermove', onMove);
  }, []);

  useEffect(() => {
    // Capture: on touch screens the page scrolls inside #root, whose scroll events don't reach window.
    const onScroll = () => setLogoOpacity(Math.max(0, 1 - pageScrollTop() / 120));
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);

  const items: NavItem[] = [
    { to: '/home', label: t('nav.home'), Icon: HomeIcon },
    { to: '/search', label: t('nav.details'), Icon: Search },
    { to: '/status', label: t('nav.status'), Icon: Activity },
    { to: '/install', label: t('nav.install'), Icon: Download },
  ];
  const active = items.findIndex((i) => location.pathname.startsWith(i.to));

  return (
    <div className="relative isolate min-h-screen bg-page flex flex-col">
      <Stage section={location.pathname.split('/')[1]} />
      <header className="px-4 sm:px-10 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 sm:pt-[calc(1.25rem+env(safe-area-inset-top))] sm:pb-6 flex items-center justify-between md:grid md:grid-cols-[1fr_auto_1fr] sticky top-0 z-40 pointer-events-none">
        {/* Hides what scrolls under the bar; absent at the top, where it would cover the room's light. */}
        <div aria-hidden="true" className="absolute inset-0 -z-10 fade-top-nav" style={{ opacity: 1 - logoOpacity }} />
        <NavLink
          to="/home"
          className="pointer-events-auto md:justify-self-start transition-opacity duration-150"
          style={{ opacity: logoOpacity, pointerEvents: logoOpacity === 0 ? 'none' : undefined }}
          aria-label="MyShelf"
        >
          <Logo />
        </NavLink>

        <FloatingNav items={items} active={active} className="hidden md:flex pointer-events-auto" itemClass="w-[76px] lg:w-[84px] h-[60px]" />

        <div className="flex pointer-events-auto items-center justify-end md:justify-self-end gap-2 sm:gap-2.5">
          <ProfileSwitcher />
          <SettingsButton active={location.pathname.startsWith('/settings')} />
        </div>
      </header>

      {/* Keyed by section, not by full path: subpages (/settings/<x>) keep the page mounted and animate themselves. */}
      <main key={location.pathname.split('/')[1]} className="flex-1 px-4 sm:px-8 pt-2 sm:pt-4 pb-8 max-w-6xl mx-auto w-full animate-fadeIn">
        <Outlet />
      </main>

      <footer className="px-4 sm:px-8 pb-28 md:pb-10 max-w-6xl mx-auto w-full flex flex-col items-center gap-1 text-center text-[10px] leading-tight text-gray-400 dark:text-gray-500">
        <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" aria-label="TMDB">
          <img src={tmdbLogo} alt="TMDB" className="h-2 opacity-80" />
        </a>
        <p>{t('footer.tmdb')}</p>
        {tvdb && (
          <p>
            {t('footer.tvdb')}{' '}
            <a href="https://thetvdb.com/subscribe" target="_blank" rel="noreferrer" className="underline hover:text-gray-200">TheTVDB</a>
          </p>
        )}
      </footer>

      <div className="md:hidden fixed bottom-0 inset-x-0 h-24 pointer-events-none z-30 fade-bottom-nav" />
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 px-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
        <FloatingNav items={items} active={active} className="flex w-full" itemClass="flex-1 min-w-0 h-[52px]" />
      </nav>
    </div>
  );
}
