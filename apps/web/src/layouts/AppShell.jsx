import { AccountMenu } from '../components/Workspace.jsx';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Menu, Activity,
  Bell,
  BookOpen,
  ChevronLeft,
  ChevronRight,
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
  Settings,
  Star,
  Sun,
  Terminal
} from 'lucide-react';
import { api, refreshAuthSession } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';
import { CommandPalette } from '../components/CommandPalette.jsx';
import { CreateRepoDialog } from '../components/CreateRepoDialog.jsx';

const SIDEBAR_GROUPS = [
  {
    title: 'Workspace',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/repositories', label: 'Repositories', icon: FolderGit2 },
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
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);

  const theme = useWorkspaceStore((s) => s.theme);
  const toggleTheme = useWorkspaceStore((s) => s.toggleTheme);
  const [drawer,setDrawer]=useState(false);
  const [mobile,setMobile]=useState(()=>window.innerWidth<768);
  useEffect(()=>{
    const handle=()=>setMobile(window.innerWidth<768);
    window.addEventListener('resize',handle);
    return ()=>window.removeEventListener('resize',handle);
  },[]);
  useEffect(()=>setDrawer(false),[location.pathname]);
  const narrow = useWorkspaceStore((s) => s.sidebarCollapsed);
  const collapsed = false;
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar);
  const setPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const inspectorOpen = useWorkspaceStore((s) => s.inspectorOpen);
  const inspectorData = useWorkspaceStore((s) => s.inspectorData);
  const closeInspector = useWorkspaceStore((s) => s.closeInspector);
  const auth = useWorkspaceStore((s) => s.auth);
  const clearAuth = useWorkspaceStore((s) => s.clearAuth);
  const sessionNotice = useWorkspaceStore((s) => s.sessionNotice);
  const clearSessionNotice = useWorkspaceStore((s) => s.clearSessionNotice);

  // Silently rehydrate in-memory access token from HttpOnly refresh cookie on page load
  useEffect(() => {
    if (auth.user && !auth.accessToken) {
      refreshAuthSession().catch(() => {});
    }
  }, [auth.user, auth.accessToken]);

  const healthQuery = useQuery({
    queryKey: ['api-health'],
    queryFn: api.health,
    retry: false,
    staleTime: 30_000
  });

  const apiOnline = healthQuery.isSuccess;
  const breadcrumbs = location.pathname.split('/').filter(Boolean);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bf-bg)] text-[var(--bf-text)]">
      {/* Top Global Navigation */}
      <header className="forge-bar flex h-12 shrink-0 items-center justify-between border-b border-[var(--bf-border)] bg-[var(--bf-sidebar)] px-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={()=>setDrawer(!drawer)}
            aria-label="Toggle navigation"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-[var(--bf-text-muted)] hover:border-[var(--bf-border)] hover:text-[var(--bf-text)]"
          >
            <Menu size={19}/>
          </button>

          <Link to="/overview" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[var(--bf-accent)]/15 text-[var(--bf-accent)]">
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <span>BranchForge</span>
          </Link>


        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Search" onClick={() => setPaletteOpen(true)}
            className="flex items-center gap-2 rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2.5 py-1 text-xs text-[var(--bf-text-muted)] transition-colors duration-150 hover:border-[var(--bf-accent)] hover:text-[var(--bf-text)]"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Search repositories…</span>
            <kbd className="hidden md:inline rounded border border-[var(--bf-border)] px-1 font-mono text-[10px]">Ctrl+K</kbd>
          </button>

          {auth.user && <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1 rounded bg-[var(--bf-accent)] px-2.5 py-1 text-xs font-semibold text-[#090C10] hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">New Repo</span>
          </button>}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] text-[var(--bf-text-muted)] hover:text-[var(--bf-text)]"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          {auth.user ? (
            <AccountMenu key={location.pathname} auth={auth} logout={async()=>{
              await api.logout(auth.refreshToken).catch(()=>{});
              clearAuth();
              queryClient.clear();
            }}/>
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

      <nav className="forge-tabs" aria-label="Main navigation"><div>
        {SIDEBAR_GROUPS.flatMap(g=>g.items).map(({to,label,icon:Icon})=><NavLink key={to} to={to} title={label} aria-label={label}>
          <Icon size={16}/>{to==='/dashboard'?'Overview':to==='/forgelens'?'Visualizer':label}
        </NavLink>)}
      </div></nav>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {mobile && drawer && <button className="fixed inset-0 z-20 bg-black/60" aria-label="Close navigation" onClick={()=>setDrawer(false)}/>}
        {(mobile && drawer) && location.pathname !== '/auth' &&
        <aside
          className={`${mobile?"fixed inset-y-0 left-0 z-30":""} shrink-0 overflow-y-auto border-r border-[var(--bf-border)] bg-[var(--bf-sidebar)] transition-[width] duration-200 ${
            collapsed ? 'w-14' : 'w-56'
          }`}
        >
          <div className="space-y-4 p-2.5">
            {SIDEBAR_GROUPS.map((group) => (
              <div key={group.title}>
                {!collapsed && (
                  <p className="mb-1 px-2 text-[11px] font-semibold tracking-wider text-[var(--bf-text-muted)] uppercase">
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
                          onClick={()=>setDrawer(false)}
                          title={item.label}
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
                            {!collapsed && <span>{item.label}</span>}
                          </span>
                          {!collapsed && item.badge && (
                            <span className="rounded border border-[var(--bf-border)] px-1 font-mono text-[10px] text-[var(--bf-text-muted)]">
                              {item.badge}
                            </span>
                          )}
                        </NavLink>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </aside>}

        {/* Central Workspace */}
        <main key={location.pathname} className="forge-main min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {sessionNotice && (
            <div
              role="alert"
              className="mx-auto mb-4 flex max-w-6xl flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--bf-warning)]/50 bg-[var(--bf-warning)]/10 px-3 py-2 text-xs text-[var(--bf-warning)]"
            >
              <span>{sessionNotice}</span>
              <div className="flex items-center gap-2">
                <Link
                  to="/auth"
                  className="rounded bg-[var(--bf-accent)] px-2.5 py-1 font-semibold text-[#090C10]"
                >
                  Sign in
                </Link>
                <button
                  type="button"
                  onClick={clearSessionNotice}
                  className="rounded border border-[var(--bf-border)] px-2 py-1 text-[var(--bf-text-muted)] hover:text-[var(--bf-text)]"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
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
                apiOnline ? 'bg-[var(--bf-success)]' : 'bg-[var(--bf-warning)]'
              }`}
            />
            <span>{apiOnline ? 'API Connected' : 'Offline'}</span>
          </span>

        </div>
        <div className="flex items-center gap-3 font-mono">
          <span className="hidden md:inline">Ctrl+K Search</span>

        </div>
      </footer>

      <CommandPalette onOpenCreateRepo={() => setCreateOpen(true)} />
      <CreateRepoDialog open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}
