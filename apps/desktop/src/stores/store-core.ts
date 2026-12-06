import { reactive } from "vue";
import type {
  AppSettings,
  WorkspaceWindowMode,
  WorkspaceWindowState,
} from "@vrm/platform-contracts";
import { isElectronEnvironment } from "./platform.js";
import { createInitialAppState } from "./store-defaults.js";
import type { AppState } from "./store-types.js";

/** Detects whether the renderer runs as menubar, panel, or combined window. */
export function detectWorkspaceWindowMode(): WorkspaceWindowMode {
  if (typeof window === "undefined") return "combined";
  try {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get("window");
    if (mode === "menubar" || mode === "panel") {
      return mode;
    }
  } catch {
    // Ignore malformed query string
  }
  return "combined";
}

export const state: AppState = reactive<AppState>(
  createInitialAppState(detectWorkspaceWindowMode()),
);

let cachedApiBaseUrl: string | null = null;

/** Resolves the embedded control-plane HTTP base URL once and caches it. */
export async function resolveApiBaseUrl(): Promise<string> {
  if (typeof window !== "undefined" && (window as any).VITE_API_BASE_URL) {
    cachedApiBaseUrl = (window as any).VITE_API_BASE_URL;
    return cachedApiBaseUrl!;
  }
  if (cachedApiBaseUrl) return cachedApiBaseUrl;
  if (typeof window !== "undefined") {
    if (window.desktopAPI?.getApiBaseUrl) {
      try {
        const url = await window.desktopAPI.getApiBaseUrl();
        if (url) {
          cachedApiBaseUrl = url;
          return url;
        }
      } catch {
        // Fallback to default local address
      }
    }
  }
  return "http://127.0.0.1:3000";
}

/** Returns the cached control-plane HTTP base URL synchronously. */
export function getApiBaseUrl(): string {
  if (cachedApiBaseUrl) return cachedApiBaseUrl;
  if (typeof window !== "undefined" && (window as any).VITE_API_BASE_URL) {
    return (window as any).VITE_API_BASE_URL;
  }
  return "http://127.0.0.1:3000";
}

/** Performs an authenticated CSRF-aware JSON request against the backend API. */
export async function apiRequest(
  path: string,
  options: RequestInit = {},
): Promise<any> {
  const baseUrl = await resolveApiBaseUrl();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) || {}),
  };

  if (state.csrfToken) {
    headers["X-CSRF-Token"] = state.csrfToken;
  }
  if (state.sessionToken) {
    headers["Authorization"] = `Bearer ${state.sessionToken}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
    credentials: "include",
  });

  const csrfHeader = res.headers.get("x-csrf-token");
  if (csrfHeader) {
    state.csrfToken = csrfHeader;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Request failed with status ${res.status}`);
  }
  return data;
}

export const THEME_STORAGE_KEY = "ycw-interface-theme";

export const workspaceSyncRuntime = {
  systemThemeListenerRegistered: false,
  workspaceSyncCleanup: null as (() => void) | null,
  isApplyingRemoteWorkspaceState: false,
};

/** Synchronizes partial workspace window state to the Electron main coordinator. */
export function pushWorkspaceStateToMain(
  partial: Partial<WorkspaceWindowState>,
) {
  if (workspaceSyncRuntime.isApplyingRemoteWorkspaceState) return;
  if (
    typeof window !== "undefined" &&
    typeof window.desktopAPI?.workspace?.syncState === "function"
  ) {
    const plainPayload = JSON.parse(
      JSON.stringify(partial),
    ) as Partial<WorkspaceWindowState>;
    window.desktopAPI.workspace.syncState(plainPayload).catch((err) => {
      console.warn("[Workspace Sync] syncState failed:", err);
    });
  }
}

/** Resolves "system" theme preference against prefers-color-scheme. */
export function resolveEffectiveTheme(
  theme: AppSettings["theme"],
): "light" | "dark" {
  if (theme === "dark" || theme === "light") {
    return theme;
  }
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  }
  return "light";
}

/** Sets document root data-glass-backdrop attribute for native/fallback styles. */
export function applyGlassBackdropModeToDocument(
  mode: "native-blur" | "frosted-fallback",
) {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-glass-backdrop", mode);
  }
}

/** Applies the resolved theme to documentElement and notifies main process. */
export function applyThemeToDocument(theme: AppSettings["theme"]) {
  const resolved = resolveEffectiveTheme(theme);
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", resolved);
    if (!document.documentElement.getAttribute("data-glass-backdrop")) {
      applyGlassBackdropModeToDocument(
        isElectronEnvironment() ? "native-blur" : "frosted-fallback",
      );
    }
  }
  if (
    typeof window !== "undefined" &&
    typeof window.desktopAPI?.workspace?.syncTheme === "function"
  ) {
    window.desktopAPI.workspace.syncTheme(resolved).catch(() => {
      // Ignore sync error outside Electron runtime
    });
  }
}
