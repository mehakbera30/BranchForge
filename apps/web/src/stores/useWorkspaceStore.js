import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

const memoryFallbackStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {}
};

const safeStorage = createJSONStorage(() =>
  typeof window !== 'undefined' && window.localStorage
    ? window.localStorage
    : memoryFallbackStorage
);

export const useWorkspaceStore = create(
  persist(
    (set) => ({
      theme: 'dark',
      sidebarCollapsed: false,
      inspectorOpen: false,
      inspectorData: null,
      commandPaletteOpen: false,
      auth: {
        user: null,
        accessToken: null,
        refreshToken: null
      },
      sessionNotice: null,
      reviewDrafts: {},
      toggleTheme: () =>
        set((state) => {
          const next = state.theme === 'dark' ? 'light' : 'dark';
          if (typeof document !== 'undefined') {
            document.documentElement.setAttribute('data-theme', next);
          }
          try { window.localStorage.setItem('branchforge-workbench', next); } catch {}
          return { theme: next };
        }),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      openInspector: (data) => set({ inspectorOpen: true, inspectorData: data }),
      closeInspector: () => set({ inspectorOpen: false }),
      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      setAuth: (auth) =>
        set({
          auth: {
            user: auth?.user || null,
            accessToken: auth?.accessToken || null,
            refreshToken: auth?.refreshToken || null
          },
          sessionNotice: null
        }),
      clearAuth: () =>
        set({
          auth: { user: null, accessToken: null, refreshToken: null },
          sessionNotice: null
        }),
      expireSession: (message) =>
        set({
          auth: { user: null, accessToken: null, refreshToken: null },
          sessionNotice:
            message || 'Your session has expired. Please sign in again to continue.'
        }),
      clearSessionNotice: () => set({ sessionNotice: null }),
      setReviewDraft: (draftKey, draft) =>
        set((state) => {
          if (!draftKey) return state;
          const next = { ...state.reviewDrafts };
          if (!draft || (!draft.body && !draft.activeTarget)) {
            delete next[draftKey];
          } else {
            next[draftKey] = draft;
          }
          return { reviewDrafts: next };
        }),
      clearReviewDraft: (draftKey) =>
        set((state) => {
          if (!draftKey || !state.reviewDrafts[draftKey]) return state;
          const next = { ...state.reviewDrafts };
          delete next[draftKey];
          return { reviewDrafts: next };
        })
    }),
    {
      name: 'branchforge-workspace',
      merge: (persisted,current)=>({...current,...persisted,theme:typeof window!=='undefined'&&window.localStorage.getItem('branchforge-workbench')==='light'?'light':'dark'}),
      storage: safeStorage,
      // Security: never persist JWT access tokens or refresh tokens in localStorage.
      // Refresh tokens live in HttpOnly cookies; access tokens stay in memory and
      // rehydrate via /api/auth/refresh on page load. Review drafts are preserved
      // across token renewal or re-authentication.
      partialize: (state) => ({
        theme: state.theme,
        sidebarCollapsed: state.sidebarCollapsed,
        auth: {
          user: state.auth.user,
          accessToken: null,
          refreshToken: null
        },
        reviewDrafts: state.reviewDrafts
      })
    }
  )
);
