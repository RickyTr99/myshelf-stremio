// Page frame: header with the navigation on desktop (md and up), bottom navigation below, TMDB attribution at the end.
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Activity, Check, ChevronDown, Clapperboard, FolderOpen, Languages, LayoutList, LogOut, Moon, MoreHorizontal, PlugZap, Settings, Sun } from 'lucide-react';
import { useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { useSession } from '../session';
import { useTheme } from '../theme';
import { hasUnsaved } from '../update';

interface NavItem { to: string; label: string; short?: string; Icon: ComponentType<{ size?: number; strokeWidth?: number }> }

function Wordmark() {
  return (
    <span className="tracking-tight leading-none text-gray-800 dark:text-white text-xl sm:text-[22px]">
      <span className="font-extrabold">My</span>
      <span className="font-light">Shelf</span>
    </span>
  );
}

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

const MENU = 'absolute right-0 mt-2 w-56 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg overflow-hidden animate-fadeInDown z-50';
const MENU_ITEM = 'w-full text-left px-4 py-2.5 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700/50 flex items-center gap-2.5 transition-colors';
const ROUND_BTN =
  'h-9 sm:h-[42px] rounded-full bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 flex items-center justify-center text-gray-500 dark:text-gray-400 hover:border-accent-600/60 dark:hover:border-accent-400/60 transition-colors';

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
          <button className={`${MENU_ITEM} border-b border-gray-100 dark:border-gray-700`} onClick={run(toggle)}>
            {isDark ? <Sun size={16} /> : <Moon size={16} />} {isDark ? t('menu.theme_light') : t('menu.theme_dark')}
          </button>
          <button className={`${MENU_ITEM} border-b border-gray-100 dark:border-gray-700`} onClick={run(() => setLang(lang === 'it' ? 'en' : 'it'))}>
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
  const [wordmarkOpacity, setWordmarkOpacity] = useState(1);

  useEffect(() => {
    const onScroll = () => setWordmarkOpacity(Math.max(0, 1 - window.scrollY / 120));
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const items: NavItem[] = [
    { to: '/home', label: t('nav.home'), Icon: LayoutList },
    { to: '/collections', label: t('nav.collections'), Icon: FolderOpen },
    { to: '/details', label: t('nav.details'), Icon: Clapperboard },
    { to: '/status', label: t('nav.status'), Icon: Activity },
    { to: '/install', label: t('nav.install'), Icon: PlugZap },
    { to: '/settings', label: t('nav.settings'), short: t('nav.settings_short'), Icon: Settings },
  ];

  const desktop = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center gap-1.5 w-[86px] lg:w-28 py-3.5 rounded-full transition-colors text-xs font-semibold ${
      isActive
        ? 'bg-accent-100 text-accent-600 dark:bg-accent-400/25 dark:text-accent-300'
        : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5'
    }`;
  const mobile = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-0.5 min-w-0 flex-1 py-3 px-0.5 rounded-full transition-colors ${
      isActive ? 'bg-accent-100 text-accent-700 dark:bg-accent-400/30 dark:text-accent-300 font-bold' : 'text-gray-500 dark:text-gray-400 font-medium'
    }`;

  return (
    <div className="min-h-screen bg-page flex flex-col">
      <header className="px-5 sm:px-10 pt-[calc(1rem+env(safe-area-inset-top))] pb-4 sm:pt-[calc(1.25rem+env(safe-area-inset-top))] sm:pb-5 flex items-center justify-between md:grid md:grid-cols-[1fr_auto_1fr] sticky top-0 z-40 pointer-events-none fade-top-nav">
        <NavLink
          to="/home"
          className="pointer-events-auto md:justify-self-start transition-opacity duration-150"
          style={{ opacity: wordmarkOpacity, pointerEvents: wordmarkOpacity === 0 ? 'none' : undefined }}
        >
          <Wordmark />
        </NavLink>

        <nav className="hidden md:flex pointer-events-auto items-center bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-full p-1.5 shadow-[0_4px_16px_rgba(60,45,30,.08)]">
          {items.map(({ to, label, Icon }) => (
            <NavLink key={to} to={to} className={desktop}>
              <Icon size={18} strokeWidth={1.8} />
              <span className="leading-none">{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="flex pointer-events-auto items-center justify-end md:justify-self-end gap-2 sm:gap-2.5">
          <ProfileSwitcher />
          <UserMenu />
        </div>
      </header>

      <main key={location.pathname} className="flex-1 px-4 sm:px-8 pt-2 pb-8 max-w-6xl mx-auto w-full animate-fadeIn">
        <Outlet />
      </main>

      <footer className="px-4 sm:px-8 pb-32 md:pb-8 max-w-6xl mx-auto w-full text-[11px] leading-snug text-gray-400 dark:text-gray-500 text-center">
        {t('footer.tmdb')}
      </footer>

      <div className="md:hidden fixed bottom-0 inset-x-0 h-28 pointer-events-none z-30 fade-bottom-nav" />
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2">
        <div className="flex items-center bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-full p-1.5 gap-0.5">
          {items.map(({ to, label, short, Icon }) => (
            <NavLink key={to} to={to} className={mobile}>
              <Icon size={18} strokeWidth={1.8} />
              <span className="text-[10px] font-semibold leading-none truncate max-w-full">{short ?? label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
