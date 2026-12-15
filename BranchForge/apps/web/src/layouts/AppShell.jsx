import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  LayoutDashboard,
  LogIn,
  LogOut,
  Moon,
  PanelRightClose,
  Plus,
  Search,
  Star,
  Sun,
  Terminal,
  X
} from 'lucide-react';
import { api } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';
import { CommandPalette } from '../components/CommandPalette.jsx';
import { CreateRepoDialog } from '../components/CreateRepoDialog.jsx';

const SIDEBAR_GROUPS = [
  {
    title: 'Workspace',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/repositories', label: 'Repositories', icon: FolderGit2 },
      { to: '/repo/demo/mehakbera30/FlowStudio', label: 'Demo Repo', icon: Star }
    ]
  },
  {
    title: 'Development',
    items: [
      { to: '/forgelens', label: 'Engine Visualizer', icon: Activity },
      { to: '/pull-requests', label: 'Pull Requests', icon: GitPullRequest }
    ]
  },
  {
    title: 'Personal',
    items: [
      { to: '/cli-setup', label: 'CLI Setup', icon: Terminal },
      { to: '/architecture', label: 'Architecture', icon: BookOpen }
    ]
  }
];

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const [createOpen, setCreateOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const theme = useWorkspaceStore((s) => s.theme);
  const toggleTheme = useWorkspaceStore((s) => s.toggleTheme);
  const collapsed = useWorkspaceStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar);
  const setPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const inspectorOpen = useWorkspaceStore((s) => s.inspectorOpen);
  const inspectorData = useWorkspaceStore((s) => s.inspectorData);
  const closeInspector = useWorkspaceStore((s) => s.closeInspector);
  const auth = useWorkspaceStore((s) => s.auth);
  const clearAuth = useWorkspaceStore((s) => s.clearAuth);
  const demoMode = useWorkspaceStore((s) => s.demoMode);
  const exitDemoMode = useWorkspaceStore((s) => s.exitDemoMode);

  const healthQuery = useQuery({
    queryKey: ['api-health'],
    queryFn: api.health,
    retry: false,
    staleTime: 30_000
  });

  const apiOnline = healthQuery.isSuccess;
  const isDemoRoute = location.pathname.startsWith('/repo/demo');
  const activeDemoSession = demoMode || isDemoRoute;
  const breadcrumbs = location.pathname.split('/').filter(Boolean);

  function handleExitDemo() {
    exitDemoMode();
    if (isDemoRoute) {
      navigate('/dashboard');
    }
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bf-bg)] text-[var(--bf-text)]">
      {/* Top Global Navigation */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--bf-border)] bg-[var(--bf-sidebar)] px-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              if (window.innerWidth < 768) {
                setMobileNavOpen((prev) => !prev);
              } else {
                toggleSidebar();
              }
            }}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-[var(--bf-text-muted)] hover:border-[var(--bf-border)] hover:text-[var(--bf-text)]"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>

          <Link to="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[var(--bf-accent)]/15 text-[var(--bf-accent)]">
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <span>BranchForge</span>
          </Link>

          <nav aria-label="Breadcrumb" className="hidden items-center gap-1.5 text-xs text-[var(--bf-text-muted)] sm:flex">
            <span>/</span>
            {breadcrumbs.length === 0 ? (
              <span className="text-[var(--bf-text)]">overview</span>
            ) : (
              breadcrumbs.map((seg, i) => (
                <span key={`${seg}-${i}`} className="flex items-center gap-1.5">
                  <span className={i === breadcrumbs.length - 1 ? 'font-mono text-[var(--bf-text)]' : 'font-mono'}>
                    {seg}
                  </span>
                  {i < breadcrumbs.length - 1 && <span>/</span>}
                </span>
              ))
            )}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex items-center gap-2 rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2.5 py-1 text-xs text-[var(--bf-text-muted)] transition-colors duration-150 hover:border-[var(--bf-accent)] hover:text-[var(--bf-text)]"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Search or jump...</span>
            <kbd className="hidden rounded border border-[var(--bf-border)] px-1 font-mono text-[10px] sm:inline">
              Ctrl+K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1 rounded bg-[var(--bf-accent)] px-2.5 py-1 text-xs font-semibold text-[#090C10] hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">New Repo</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] text-[var(--bf-text-muted)] hover:text-[var(--bf-text)]"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          {auth.user && !activeDemoSession ? (
            <div className="flex items-center gap-2">
              <span className="hidden rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-2 py-0.5 font-mono text-xs text-[var(--bf-accent)] md:inline">
                @{auth.user.username}
              </span>
              <button
                type="button"
                onClick={() => {
                  api.logout(auth.refreshToken).catch(() => {});
                  clearAuth();
                }}
                aria-label="Log out"
                className="inline-flex h-7 items-center gap-1 rounded border border-[var(--bf-border)] px-2 text-xs text-[var(--bf-text-muted)] hover:text-[var(--bf-danger)]"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <Link
              to="/auth"
              className="inline-flex h-7 items-center gap-1 rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2.5 text-xs font-medium hover:border-[var(--bf-accent)]"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign in</span>
            </Link>
          )}
        </div>
      </header>

      {/* Explicit Demo Mode Banner */}
      {activeDemoSession && (
        <div
          role="region"
          aria-label="Demonstration mode notice"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--bf-warning)]/40 bg-[var(--bf-warning)]/10 px-4 py-1.5 text-xs text-[var(--bf-warning)]"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              <strong>Demonstration Mode</strong> — Viewing isolated sample data. Production repositories and accounts cannot be modified here.
            </span>
          </span>
          <button
            type="button"
            onClick={handleExitDemo}
            className="inline-flex items-center gap-1 rounded border border-[var(--bf-warning)]/60 bg-[var(--bf-bg)] px-2.5 py-0.5 font-semibold text-[var(--bf-text)] hover:border-[var(--bf-warning)]"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            <span>Exit Demo</span>
          </button>
        </div>
      )}

      {/* Main 3-Pane Workspace Body */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Collapsible Left Sidebar (compact icon rail on mobile unless drawer opened) */}
        <aside
          className={`shrink-0 overflow-y-auto border-r border-[var(--bf-border)] bg-[var(--bf-sidebar)] transition-[width] duration-200 ${
            mobileNavOpen
              ? 'fixed inset-y-12 left-0 z-40 w-56 shadow-2xl md:static md:shadow-none'
              : collapsed
                ? 'w-12 md:w-14'
                : 'w-12 md:w-56'
          }`}
        >
          <div className="space-y-4 p-2.5">
            {SIDEBAR_GROUPS.map((group) => (
              <div key={group.title}>
                {(!collapsed || mobileNavOpen) && (
                  <p
                    className={`mb-1 px-2 text-[11px] font-semibold tracking-wider text-[var(--bf-text-muted)] uppercase ${
                      mobileNavOpen ? 'block' : 'hidden md:block'
                    }`}
                  >
                    {group.title}
                  </p>
                )}
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <li key={item.to}>
                        <NavLink
                          to={item.to}
                          title={item.label}
                          onClick={() => setMobileNavOpen(false)}
                          className={({ isActive }) =>
                            `flex items-center justify-between rounded px-2 py-1.5 text-xs font-medium transition-colors duration-150 ${
                              isActive
                                ? 'bg-[var(--bf-elevated)] text-[var(--bf-accent)]'
                                : 'text-[var(--bf-text-muted)] hover:bg-[var(--bf-surface)] hover:text-[var(--bf-text)]'
                            }`
                          }
                        >
                          <span className="flex items-center gap-2.5">
                            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                            {(!collapsed || mobileNavOpen) && (
                              <span className={mobileNavOpen ? 'inline' : 'hidden md:inline'}>
                                {item.label}
                              </span>
                            )}
                          </span>
                        </NavLink>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </aside>

        {/* Central Workspace */}
        <main className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <Outlet context={{ openCreateRepo: () => setCreateOpen(true) }} />
        </main>

        {/* Optional Right Inspector */}
        {inspectorOpen && inspectorData && (
          <aside className="hidden w-80 shrink-0 flex-col border-l border-[var(--bf-border)] bg-[var(--bf-sidebar)] lg:flex">
            <div className="flex items-center justify-between border-b border-[var(--bf-border)] px-3 py-2">
              <span className="text-xs font-semibold text-[var(--bf-text)]">Inspector</span>
              <button
                type="button"
                onClick={closeInspector}
                aria-label="Close inspector"
                className="rounded p-1 text-[var(--bf-text-muted)] hover:bg-[var(--bf-elevated)] hover:text-[var(--bf-text)]"
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 overflow-y-auto p-3 text-xs">
              <div>
                <p className="text-[var(--bf-text-muted)]">Object / Commit</p>
                <p className="mt-0.5 break-all font-mono text-[var(--bf-accent)]">
                  {inspectorData.hash || inspectorData.shortHash}
                </p>
              </div>
              {inspectorData.message && (
                <div>
                  <p className="text-[var(--bf-text-muted)]">Message</p>
                  <p className="mt-0.5 whitespace-pre-wrap text-[var(--bf-text)]">{inspectorData.message}</p>
                </div>
              )}
              {inspectorData.author && (
                <div>
                  <p className="text-[var(--bf-text-muted)]">Author</p>
                  <p className="mt-0.5 text-[var(--bf-text)]">{inspectorData.author}</p>
                </div>
              )}
              {Array.isArray(inspectorData.parents) && (
                <div>
                  <p className="text-[var(--bf-text-muted)]">Parents ({inspectorData.parents.length})</p>
                  <ul className="mt-1 space-y-1">
                    {inspectorData.parents.map((p) => (
                      <li key={p} className="font-mono text-[11px] text-[var(--bf-accent-secondary)]">
                        {p.slice(0, 12)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Sync Status Bar */}
      <footer className="flex h-7 shrink-0 items-center justify-between border-t border-[var(--bf-border)] bg-[var(--bf-sidebar)] px-3 text-[11px] text-[var(--bf-text-muted)]">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                activeDemoSession
                  ? 'bg-[var(--bf-warning)]'
                  : apiOnline
                    ? 'bg-[var(--bf-success)]'
                    : 'bg-[var(--bf-danger)]'
              }`}
            />
            <span>
              {activeDemoSession
                ? 'Demo Mode (Isolated)'
                : apiOnline
                  ? 'API Connected'
                  : 'API Offline'}
            </span>
          </span>
          <span className="hidden font-mono sm:inline">CAS: SHA-256 + Zlib</span>
        </div>
        <div className="flex items-center gap-3 font-mono">
          <span>Ctrl+K Palette</span>
          <span className="hidden sm:inline">BranchForge v0.1.0</span>
        </div>
      </footer>

      <CommandPalette onOpenCreateRepo={() => setCreateOpen(true)} />
      <CreateRepoDialog open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}
