import { Loader2 } from 'lucide-react';
import { Navigate, RouterProvider, createBrowserRouter } from 'react-router-dom';
import Layout from './components/Layout';
import Collections from './pages/Collections';
import Details from './pages/Details';
import Home from './pages/Home';
import Install from './pages/Install';
import Login from './pages/Login';
import Settings from './pages/Settings';
import Status from './pages/Status';
import { ProfilesProvider } from './profiles';
import { useSession } from './session';

const router = createBrowserRouter(
  [
    {
      element: <Layout />,
      children: [
        { path: '/home', element: <Home /> },
        { path: '/collections', element: <Collections /> },
        { path: '/details', element: <Details /> },
        { path: '/status', element: <Status /> },
        { path: '/install', element: <Install /> },
        { path: '/settings', element: <Navigate to="/settings/profile" replace /> },
        { path: '/settings/:section', element: <Settings /> },
        { path: '*', element: <Navigate to="/home" replace /> },
      ],
    },
  ],
  { basename: '/ui' },
);

export default function App() {
  const { ready, authenticated } = useSession();
  if (!ready) {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center text-gray-400">
        <Loader2 className="animate-spin" />
      </div>
    );
  }
  if (!authenticated) return <Login />;
  return (
    <ProfilesProvider>
      <RouterProvider router={router} />
    </ProfilesProvider>
  );
}
