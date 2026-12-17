import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../services/apiClient.js';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  FolderGit2,
  Home,
  LayoutDashboard,
  Moon,
  Plus,
  Search,
  Sun,
  Terminal
} from 'lucide-react';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

/**
 * Global Ctrl+K / Cmd+K Command Palette built on native <dialog> showModal()
 * (per modern-web-guidance: no redundant role="dialog" or aria-modal).
 */
export function CommandPalette({ onOpenCreateRepo }) {
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const open = useWorkspaceStore((s) => s.commandPaletteOpen);
  const setOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const toggleTheme = useWorkspaceStore((s) => s.toggleTheme);
  const theme = useWorkspaceStore((s) => s.theme);

  const repos=useQuery({queryKey:['repos','search'],queryFn:api.listRepos,enabled:open});
  const actions = useMemo(
    () => [
      ...(repos.data?.repositories || []).map(r=>({id:r.id,label:r.fullName,hint:r.visibility,icon:FolderGit2,run:()=>navigate('/repo/'+r.fullName)})),
      { id: 'pulls', label: 'Pull requests', hint:'/pull-requests',icon:Activity, run:()=>navigate('/pull-requests') },
      { id: 'home', label: 'Go to Landing Page', hint: '/', icon: Home, run: () => navigate('/') },
      { id: 'dash', label: 'Go to Workspace Dashboard', hint: '/dashboard', icon: LayoutDashboard, run: () => navigate('/dashboard') },
      { id: 'repositories', label: 'Browse repositories', hint: '/repositories', icon: FolderGit2, run: () => navigate('/repositories') },
      { id: 'cli', label: 'Open CLI Setup & Commands Guide', hint: '/cli-setup', icon: Terminal, run: () => navigate('/cli-setup') },
      { id: 'forgelens', label: 'Open Engine Visualizer', hint: '/forgelens', icon: Activity, run: () => navigate('/forgelens') },
      { id: 'create-repo', label: 'Create New Repository', hint: 'Action', icon: Plus, run: () => onOpenCreateRepo?.() },
      { id: 'theme', label: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`, hint: 'Theme', icon: theme === 'dark' ? Sun : Moon, run: () => toggleTheme() }
    ],
    [navigate, onOpenCreateRepo, theme, toggleTheme, repos.data]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    function onKeyDown(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useWorkspaceStore.getState().commandPaletteOpen);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      setQuery('');
      dialog.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function handleSelect(item) {
    setOpen(false);
    item.run();
  }

  function handleKeyDown(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      handleSelect(filtered[activeIndex]);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="command-palette-title"
      onClose={() => setOpen(false)}
      className="m-auto mt-20 w-full max-w-xl rounded-lg p-0 shadow-2xl"
    >
      <div className="flex items-center gap-2 border-b border-[var(--bf-border)] px-3 py-2.5">
        <Search className="h-4 w-4 text-[var(--bf-text-muted)]" aria-hidden="true" />
        <h1 id="command-palette-title" className="sr-only">
          Command Palette
        </h1>
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Jump to repository, page, or workspace action..."
          aria-label="Search workspace commands"
          className="w-full bg-transparent text-sm text-[var(--bf-text)] placeholder:text-[var(--bf-text-muted)] focus:outline-none"
        />
        <kbd className="rounded border border-[var(--bf-border)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--bf-text-muted)]">
          ESC
        </kbd>
      </div>

      <ul className="max-h-72 overflow-y-auto p-1.5">
        {filtered.length === 0 ? (
          <li className="px-3 py-6 text-center text-xs text-[var(--bf-text-muted)]">
            No matching workspace commands.
          </li>
        ) : (
          filtered.map((item, idx) => {
            const Icon = item.icon;
            const active = idx === activeIndex;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => handleSelect(item)}
                  className={`flex w-full items-center justify-between rounded px-3 py-2 text-left text-sm transition-colors duration-150 ${
                    active
                      ? 'bg-[var(--bf-elevated)] text-[var(--bf-accent)]'
                      : 'text-[var(--bf-text)] hover:bg-[var(--bf-elevated)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </span>
                  <span className="font-mono text-xs text-[var(--bf-text-muted)]">{item.hint}</span>
                </button>
              </li>
            );
          })
        )}
      </ul>
    </dialog>
  );
}
