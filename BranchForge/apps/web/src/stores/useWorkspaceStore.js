import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const useWorkspaceStore = create(
  persist(
    (set) => ({
      theme: 'dark',
      sidebarCollapsed: false,
      inspectorOpen: false,
      inspectorData: null,
      commandPaletteOpen: false,
      demoMode: false,
      auth: {
        user: null,
        accessToken: null,
        refreshToken: null
      },
      toggleTheme: () =>
        set((state) => {
          const next = state.theme === 'dark' ? 'light' : 'dark';
          document.documentElement.setAttribute('data-theme', next);
          return { theme: next };
        }),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      openInspector: (data) => set({ inspectorOpen: true, inspectorData: data }),
      closeInspector: () => set({ inspectorOpen: false }),
      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      enterDemoMode: () => set({ demoMode: true }),
      exitDemoMode: () => set({ demoMode: false }),
      setAuth: (auth) => set({ auth, demoMode: false }),
      clearAuth: () => set({ auth: { user: null, accessToken: null, refreshToken: null } })
    }),
    {
      name: 'branchforge-workspace',
      partialize: (state) => ({
        theme: state.theme,
        sidebarCollapsed: state.sidebarCollapsed,
        demoMode: state.demoMode,
        auth: state.auth
      })
    }
  )
);
