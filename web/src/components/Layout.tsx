// Page frame: floating navigation (top from md up, bottom below) whose highlight springs to the active section,
// profile and menu on the right, TMDB (and TVDB, when its key is set) attribution at the end, as their terms require.
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Activity, Check, ChevronDown, Clapperboard, Download, Home as HomeIcon, Languages, Layers, LogOut, Moon, MoreHorizontal, Settings2, Sun } from 'lucide-react';
import { api } from '../api';
import tmdbLogo from '../assets/tmdb.svg';
import { useI18n } from '../i18n';
import { Logo } from './Logo';
import { useProfiles } from '../profiles';
import { useSession } from '../session';
import { useTheme } from '../theme';
import { hasUnsaved } from '../update';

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
  'btn-key h-10 sm:h-11 rounded-xl flex items-center justify-center text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors';

/**
 * Bar of icon + label links; an accent blob sits behind the active one and slides to the next (measured, so the
 * same code serves the fixed-width desktop items and the stretching mobile ones). Its leading edge moves first and
 * the trailing one catches up, so it stretches a little on the way without overshooting past the pill.
 */
function FloatingNav({ items, active, className, itemClass }: { items: NavItem[]; active: number; className: string; itemClass: string }) {
  const refs = useRef<(HTMLAnchorElement | null)[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const [blob, setBlob] = useState<{ left: number; right: number; top: number; h: number; dir: number } | null>(null);
  // No animation for the first placement (it would fly in from the left edge).
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[active];
      const w = box.current?.clientWidth ?? 0;
      setBlob((prev) => {
        if (!el) return null;
        const left = el.offsetLeft;
        return { left, right: w - left - el.offsetWidth, top: el.offsetTop, h: el.offsetHeight, dir: prev ? Math.sign(left - prev.left) : 0 };
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [active, items.length]);
  useEffect(() => {
    if (blob && !ready) requestAnimationFrame(() => setReady(true));
  }, [blob, ready]);

  const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const fast = `0.32s ${EASE}`;
  const slow = `0.5s ${EASE}`;
  const transition = !ready || !blob ? 'none' : `left ${blob.dir < 0 ? fast : slow}, right ${blob.dir > 0 ? fast : slow}, top 0.3s, height 0.3s`;

  return (
    <div ref={box} className={`key relative items-center p-1.5 gap-1 rounded-[20px] bg-white/85 dark:bg-gray-900/60 backdrop-blur-[48px] ${className}`}>
      {blob && (
        <span
          aria-hidden="true"
          className="absolute rounded-[14px] bg-accent-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]"
          style={{ left: blob.left, right: blob.right, top: blob.top, height: blob.h, transition }}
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
          <Icon size={21} strokeWidth={1.9} />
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

function UserMenu() {
  const { t, lang, setLang } = useI18n();
  const { isDark, toggle } = useTheme();
  const { logout } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, open, () => setOpen(false));
  const run = (fn: () => void) => () => { fn(); setOpen(false); };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className={`${ROUND_BTN} w-9 sm:w-[42px]`} aria-label="Menu">
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <div className={MENU}>
          <button className={MENU_ITEM} onClick={run(toggle)}>
            {isDark ? <Sun size={16} /> : <Moon size={16} />} {isDark ? t('menu.theme_light') : t('menu.theme_dark')}
          </button>
          <button className={MENU_ITEM} onClick={run(() => setLang(lang === 'it' ? 'en' : 'it'))}>
            <Languages size={16} /> {t('menu.language')}
          </button>
          <button className={`${MENU_ITEM} text-red-500 dark:text-red-400`} onClick={run(() => void logout())}>
            <LogOut size={16} /> {t('menu.logout')}
          </button>
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { t } = useI18n();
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
    const onScroll = () => setLogoOpacity(Math.max(0, 1 - window.scrollY / 120));
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const items: NavItem[] = [
    { to: '/home', label: t('nav.home'), Icon: HomeIcon },
    { to: '/collections', label: t('nav.collections'), Icon: Layers },
    { to: '/details', label: t('nav.details'), Icon: Clapperboard },
    { to: '/status', label: t('nav.status'), Icon: Activity },
    { to: '/install', label: t('nav.install'), Icon: Download },
    { to: '/settings', label: t('nav.settings_short'), Icon: Settings2 },
  ];
  const active = items.findIndex((i) => location.pathname.startsWith(i.to));

  return (
    <div className="relative isolate min-h-screen bg-page flex flex-col">
      <div className="stage-light" aria-hidden="true"><i /></div>
      <header className="px-5 sm:px-10 pt-[calc(1rem+env(safe-area-inset-top))] pb-4 sm:pt-[calc(1.25rem+env(safe-area-inset-top))] sm:pb-6 flex items-center justify-between md:grid md:grid-cols-[1fr_auto_1fr] sticky top-0 z-40 pointer-events-none">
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
          <UserMenu />
        </div>
      </header>

      <main key={location.pathname} className="flex-1 px-4 sm:px-8 pt-4 pb-8 max-w-6xl mx-auto w-full animate-fadeIn">
        <Outlet />
      </main>

      <footer className="px-4 sm:px-8 pb-36 md:pb-10 max-w-6xl mx-auto w-full flex flex-col items-center gap-2 text-center text-xs text-gray-400 dark:text-gray-500">
        <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" aria-label="TMDB">
          <img src={tmdbLogo} alt="TMDB" className="h-3" />
        </a>
        <p>{t('footer.tmdb')}</p>
        {tvdb && (
          <p>
            {t('footer.tvdb')}{' '}
            <a href="https://thetvdb.com/subscribe" target="_blank" rel="noreferrer" className="underline hover:text-gray-200">TheTVDB</a>
          </p>
        )}
      </footer>

      <div className="md:hidden fixed bottom-0 inset-x-0 h-32 pointer-events-none z-30 fade-bottom-nav" />
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">
        <FloatingNav items={items} active={active} className="flex w-full" itemClass="flex-1 min-w-0 h-[58px]" />
      </nav>
    </div>
  );
}
