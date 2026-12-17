import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProfilePage } from './pages/ProfilePage.jsx';
import { MotionConfig } from 'framer-motion';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './layouts/AppShell.jsx';
import { AuthPage } from './pages/AuthPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';

import { LandingPage } from './pages/LandingPage.jsx';
import { useMemo } from 'react';
import { useWorkspaceStore } from './stores/useWorkspaceStore.js';
import { Navigate } from 'react-router-dom';
import { lazy, Suspense } from 'react';
const CliSetupPage = lazy(() => import('./pages/CliSetupPage.jsx').then(m => ({default:m.CliSetupPage})));
const ArchitecturePage = lazy(() => import('./pages/ArchitecturePage.jsx').then(m => ({default:m.ArchitecturePage})));
const ForgeLensPage = lazy(() => import('./pages/ForgeLensPage.jsx').then(m => ({default:m.ForgeLensPage})));
const RepositoryPage = lazy(() => import('./pages/RepositoryPage.jsx').then(m => ({default:m.RepositoryPage})));

export function App() {
  const account = useWorkspaceStore(s => s.auth.user?.id);
  const queryClient = useMemo(() => new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false
    }
  }
}), [account]);
  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider key={account || "guest"} client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={import.meta.env.VITE_BF_PREVIEW === "true" ? <Navigate replace to="/dashboard"/> : <LandingPage />} />
              <Route path="/overview" element={<LandingPage />} />
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/repositories" element={<DashboardPage />} />
              <Route path="/repo/demo/:owner/:repo" element={<Navigate replace to="/repositories" />} />
              <Route path="/repo/:owner/:repo" element={<Suspense fallback={<p>Loading repository…</p>}><RepositoryPage /></Suspense>} />
              <Route path="/settings" element={<ProfilePage edit />} />
              <Route path="/u/:username" element={<ProfilePage />} />
              <Route path="/auth"  element={<AuthPage />} />
              <Route path="/cli-setup" element={<Suspense fallback={<p>Loading docs…</p>}><CliSetupPage /></Suspense>} />
              <Route path="/architecture" element={<Suspense fallback={<p>Loading docs…</p>}><ArchitecturePage /></Suspense>} />
              <Route path="/forgelens" element={<Suspense fallback={<p>Loading visualizer…</p>}><ForgeLensPage /></Suspense>} />
              <Route path="/pull-requests" element={<DashboardPage reviews />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    </MotionConfig>
  );
}
