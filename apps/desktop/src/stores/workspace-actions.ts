import { computed } from "vue";
import type {
  AppSettings,
  MemoryOverviewResponseDTO,
  MenubarDockPosition,
  MenubarDragInput,
  PlatformType,
  WorkspaceWindowState,
} from "@vrm/platform-contracts";
import {
  detectPlatform,
  getPlatformAPI,
  hasPreloadBridgeError,
} from "./platform.js";
import {
  THEME_STORAGE_KEY,
  applyGlassBackdropModeToDocument,
  applyThemeToDocument,
  detectWorkspaceWindowMode,
  pushWorkspaceStateToMain,
  resolveEffectiveTheme,
  workspaceSyncRuntime,
} from "./store-core.js";
import type { NavigationTab, StoreActionContext } from "./store-types.js";

/** Creates workspace navigation, layout, theme, and diagnostics actions. */
export function createWorkspaceActions(ctx: StoreActionContext) {
  const { state, apiRequest } = ctx;

  const platform = computed<PlatformType>(() => detectPlatform());
  const hasBridgeError = computed<boolean>(() => hasPreloadBridgeError());
  const resolvedTheme = computed<"light" | "dark">(() =>
    resolveEffectiveTheme(state.settings.theme),
  );

  function setTab(tab: NavigationTab) {
    state.currentTab = tab;
    state.authError = null;
    state.authNotice = null;
    if (
      !workspaceSyncRuntime.isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.navigateTab === "function" &&
      (state.isAuthenticated || state.isGuest)
    ) {
      window.desktopAPI.workspace.navigateTab(tab).catch(() => undefined);
    }
  }

  function applyRemoteWorkspaceState(remote: WorkspaceWindowState) {
    workspaceSyncRuntime.isApplyingRemoteWorkspaceState = true;
    try {
      state.menubarVisible = remote.menubarVisible;
      state.panelVisible = remote.panelVisible;
      state.sidebarCollapsed = remote.menubarCollapsed;
      if (remote.menubarDock) {
        state.menubarDock = remote.menubarDock;
      }

      const wasSessionActive = state.isAuthenticated || state.isGuest;
      const isRemoteSessionActive = remote.isAuthenticated || remote.isGuest;

      if (
        remote.currentTab &&
        (state.windowMode === "menubar" ||
          isRemoteSessionActive ||
          wasSessionActive !== isRemoteSessionActive)
      ) {
        state.currentTab = remote.currentTab as NavigationTab;
      }

      if (
        remote.theme === "light" ||
        remote.theme === "dark" ||
        remote.theme === "system"
      ) {
        state.settings.theme = remote.theme;
        applyThemeToDocument(remote.theme);
      }

      if (
        remote.glassBackdropMode === "native-blur" ||
        remote.glassBackdropMode === "frosted-fallback"
      ) {
        applyGlassBackdropModeToDocument(remote.glassBackdropMode);
      }

      const wasAuthenticated = state.isAuthenticated;
      if (
        state.windowMode === "menubar" ||
        wasSessionActive !== isRemoteSessionActive ||
        isRemoteSessionActive
      ) {
        state.isAuthenticated = remote.isAuthenticated;
        state.isGuest = remote.isGuest;
        state.user = remote.user;
      }
      if (
        !wasAuthenticated &&
        remote.isAuthenticated &&
        state.windowMode === "panel"
      ) {
        ctx.fetchCompanionData().catch(() => undefined);
      }
    } finally {
      workspaceSyncRuntime.isApplyingRemoteWorkspaceState = false;
    }
  }

  async function initWorkspaceSync() {
    state.windowMode = detectWorkspaceWindowMode();
    if (typeof window === "undefined") return;
    const wsApi = window.desktopAPI?.workspace;
    if (!wsApi) return;

    if (
      !workspaceSyncRuntime.workspaceSyncCleanup &&
      typeof wsApi.onStateChanged === "function"
    ) {
      workspaceSyncRuntime.workspaceSyncCleanup = wsApi.onStateChanged(
        (remote) => {
          applyRemoteWorkspaceState(remote);
        },
      );
    }

    if (typeof wsApi.getState === "function") {
      try {
        const current = await wsApi.getState();
        if (current) {
          if (state.windowMode === "menubar") {
            applyRemoteWorkspaceState(current);
          } else {
            workspaceSyncRuntime.isApplyingRemoteWorkspaceState = true;
            try {
              state.menubarVisible = current.menubarVisible;
              state.panelVisible = current.panelVisible;
              state.sidebarCollapsed = current.menubarCollapsed;
              if (current.menubarDock) {
                state.menubarDock = current.menubarDock;
              }
              if (
                current.glassBackdropMode === "native-blur" ||
                current.glassBackdropMode === "frosted-fallback"
              ) {
                applyGlassBackdropModeToDocument(current.glassBackdropMode);
              }
            } finally {
              workspaceSyncRuntime.isApplyingRemoteWorkspaceState = false;
            }
          }
        }
      } catch {
        // Ignore if running under mock smoke harness
      }
    }
  }

  function initTheme() {
    if (typeof window !== "undefined") {
      try {
        const saved = window.localStorage?.getItem(THEME_STORAGE_KEY);
        if (saved === "light" || saved === "dark" || saved === "system") {
          state.settings.theme = saved;
        }
      } catch {
        // Ignore restricted storage
      }

      if (
        !workspaceSyncRuntime.systemThemeListenerRegistered &&
        typeof window.matchMedia === "function"
      ) {
        workspaceSyncRuntime.systemThemeListenerRegistered = true;
        try {
          const mq = window.matchMedia("(prefers-color-scheme: dark)");
          mq.addEventListener("change", () => {
            if (state.settings.theme === "system") {
              applyThemeToDocument("system");
            }
          });
        } catch {
          // Ignore environments without addEventListener on MediaQueryList
        }
      }
    }
    applyThemeToDocument(state.settings.theme);
  }

  function updateSettings(partial: Partial<AppSettings>) {
    Object.assign(state.settings, partial);
    if (partial.theme && typeof window !== "undefined") {
      try {
        window.localStorage?.setItem(THEME_STORAGE_KEY, partial.theme);
      } catch {
        // Ignore restricted storage
      }
      pushWorkspaceStateToMain({ theme: partial.theme });
    }
    applyThemeToDocument(state.settings.theme);
  }

  function toggleTheme() {
    const next = resolvedTheme.value === "dark" ? "light" : "dark";
    updateSettings({ theme: next });
  }

  async function loadDiagnostics() {
    state.isLoading = true;
    state.errorMessage = null;
    try {
      const api = getPlatformAPI();
      state.diagnostics = await api.getDiagnostics();
      if (state.isAuthenticated) {
        const overviewRes = (await apiRequest("/api/v1/memory/overview").catch(
          () => null,
        )) as MemoryOverviewResponseDTO | null;
        if (overviewRes?.profile) {
          state.memoryOverview = overviewRes;
        }
      }
    } catch (err: unknown) {
      state.errorMessage =
        err instanceof Error ? err.message : "Failed to fetch diagnostics";
    } finally {
      state.isLoading = false;
    }
  }

  async function executePing(): Promise<string> {
    try {
      const api = getPlatformAPI();
      const res = await api.ping();
      state.pingResult = res;
      return res;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Ping failed";
      state.pingResult = `Error: ${msg}`;
      return state.pingResult;
    }
  }

  function toggleSidebar(collapsed?: boolean) {
    const next =
      typeof collapsed === "boolean" ? collapsed : !state.sidebarCollapsed;
    state.sidebarCollapsed = next;
    if (
      !workspaceSyncRuntime.isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.setMenubarCollapsed === "function"
    ) {
      window.desktopAPI.workspace
        .setMenubarCollapsed(next)
        .catch(() => undefined);
    }
  }

  function toggleMenubar(visible?: boolean) {
    const next = typeof visible === "boolean" ? visible : !state.menubarVisible;
    state.menubarVisible = next;
    if (
      !workspaceSyncRuntime.isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.toggleMenubar === "function"
    ) {
      window.desktopAPI.workspace.toggleMenubar(next).catch(() => undefined);
    }
  }

  function togglePanel(visible?: boolean) {
    const next = typeof visible === "boolean" ? visible : !state.panelVisible;
    state.panelVisible = next;
    if (
      !workspaceSyncRuntime.isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.togglePanel === "function"
    ) {
      window.desktopAPI.workspace.togglePanel(next).catch(() => undefined);
    }
  }

  function setMenubarDock(dock: MenubarDockPosition) {
    state.menubarDock = dock;
    if (
      !workspaceSyncRuntime.isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.setMenubarDock === "function"
    ) {
      window.desktopAPI.workspace.setMenubarDock(dock).catch(() => undefined);
    }
  }

  function dragMenubar(input: MenubarDragInput) {
    if (
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.dragMenubar === "function"
    ) {
      window.desktopAPI.workspace
        .dragMenubar(input)
        .then((next) => {
          if (next?.menubarDock) {
            state.menubarDock = next.menubarDock;
          }
        })
        .catch(() => undefined);
    }
  }

  function resetWorkspaceLayout() {
    if (
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.resetLayout === "function"
    ) {
      window.desktopAPI.workspace.resetLayout().catch(() => undefined);
    } else {
      state.menubarVisible = true;
      state.panelVisible = true;
      state.sidebarCollapsed = false;
      state.menubarDock = "floating";
    }
  }

  function minimizeCurrentWindow() {
    if (
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.minimizeWindow === "function"
    ) {
      window.desktopAPI.workspace.minimizeWindow().catch(() => undefined);
    }
  }

  function toggleMaximizeCurrentWindow() {
    if (
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.toggleMaximizeWindow === "function"
    ) {
      window.desktopAPI.workspace.toggleMaximizeWindow().catch(() => undefined);
    }
  }

  return {
    platform,
    hasBridgeError,
    resolvedTheme,
    setTab,
    initWorkspaceSync,
    toggleSidebar,
    toggleMenubar,
    togglePanel,
    setMenubarDock,
    dragMenubar,
    resetWorkspaceLayout,
    minimizeCurrentWindow,
    toggleMaximizeCurrentWindow,
    initTheme,
    updateSettings,
    toggleTheme,
    loadDiagnostics,
    executePing,
  };
}
