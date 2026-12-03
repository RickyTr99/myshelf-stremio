import { Loader2, RotateCcw } from 'lucide-react';
import { Navigate, Outlet, RouterProvider, createBrowserRouter, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import Authorize from './pages/Authorize';
import Details from './pages/Details';
import Home from './pages/Home';
import Install from './pages/Install';
import Login from './pages/Login';
import Settings from './pages/Settings';
import Setup from './pages/Setup';
import Status from './pages/Status';
import { ProfilesProvider } from './profiles';
import { useSession } from './session';
import { useI18n } from './i18n';
import { BTN_SECONDARY } from './ui';

/** The editor's pages: the setup wizard first if there is no account yet, then the login. */
function RequireAuth() {
  const { setup, authenticated } = useSession();
  const location = useLocation();
  if (setup) return <Navigate to="/setup" replace />;
  if (!authenticated) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return (
    <ProfilesProvider>
      <Outlet />
    </ProfilesProvider>
  );
}

// The search page was /details (and briefly /preview): old links and bookmarks keep their query.
function DetailsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/search${search}`} replace />;
}

/** Anything that breaks a page: a way back instead of the router's developer screen. */
function Crash() {
  const { t } = useI18n();
  return (
    <div className="min-h-screen bg-page flex flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-sm text-gray-300">{t('common.error')}</p>
      <button type="button" className={BTN_SECONDARY} onClick={() => window.location.reload()}>
        <RotateCcw size={16} /> {t('common.reload')}
      </button>
    </div>
  );
}

const router = createBrowserRouter([
  {
    errorElement: <Crash />,
    children: [
  { path: '/setup', element: <Setup /> },
  { path: '/login', element: <Login /> },
  {
    element: <RequireAuth />,
    children: [
      // OAuth consent of an AI client: outside the editor's frame, like the login.
      { path: '/authorize', element: <Authorize /> },
      {
        element: <Layout />,
        children: [
          { path: '/', element: <Navigate to="/home" replace /> },
          { path: '/home', element: <Home /> },
          { path: '/collections', element: <Navigate to="/home" replace /> },
          { path: '/search', element: <Details /> },
          { path: '/preview', element: <DetailsRedirect /> },
          { path: '/details', element: <DetailsRedirect /> },
          { path: '/status', element: <Status /> },
          { path: '/install', element: <Install /> },
          { path: '/settings', element: <Navigate to="/settings/general" replace /> },
          { path: '/settings/:section', element: <Settings /> },
          { path: '*', element: <Navigate to="/home" replace /> },
        ],
      },
    ],
  },
    ],
  },
]);

export default function App() {
  const { ready } = useSession();
  if (!ready) {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center text-gray-400">
        <Loader2 className="animate-spin" />
      </div>
    );
  }
  return <RouterProvider router={router} />;
}
