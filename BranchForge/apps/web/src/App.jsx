import { Suspense, lazy } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './layouts/AppShell.jsx';

const LandingPage = lazy(() =>
  import('./pages/LandingPage.jsx').then((m) => ({ default: m.LandingPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage.jsx').then((m) => ({ default: m.DashboardPage }))
);
const RepositoryPage = lazy(() =>
  import('./pages/RepositoryPage.jsx').then((m) => ({ default: m.RepositoryPage }))
);
const AuthPage = lazy(() =>
  import('./pages/AuthPage.jsx').then((m) => ({ default: m.AuthPage }))
);
const CliSetupPage = lazy(() =>
  import('./pages/CliSetupPage.jsx').then((m) => ({ default: m.CliSetupPage }))
);
const ArchitecturePage = lazy(() =>
  import('./pages/ArchitecturePage.jsx').then((m) => ({ default: m.ArchitecturePage }))
);
const ForgeLensPage = lazy(() =>
  import('./pages/ForgeLensPage.jsx').then((m) => ({ default: m.ForgeLensPage }))
);
const GlobalPullRequestsPage = lazy(() =>
  import('./pages/GlobalPullRequestsPage.jsx').then((m) => ({ default: m.GlobalPullRequestsPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false
    }
  }
});

function RouteFallback() {
  return (
    <div className="mx-auto max-w-6xl space-y-3" aria-busy="true" aria-label="Loading view">
      <div className="h-8 w-64 animate-pulse rounded bg-[var(--bf-surface)]" />
      <div className="h-48 animate-pulse rounded bg-[var(--bf-surface)]" />
    </div>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<LandingPage />} />
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/repositories" element={<DashboardPage />} />
              <Route path="/repo/demo/:owner/:repo" element={<RepositoryPage demoMode />} />
              <Route path="/repo/:owner/:repo" element={<RepositoryPage />} />
              <Route path="/auth" element={<AuthPage />} />
              <Route path="/cli-setup" element={<CliSetupPage />} />
              <Route path="/architecture" element={<ArchitecturePage />} />
              <Route path="/forgelens" element={<ForgeLensPage />} />
              <Route path="/pull-requests" element={<GlobalPullRequestsPage />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
