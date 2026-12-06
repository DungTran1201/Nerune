import { app, nativeTheme, type BrowserWindow, type Tray } from "electron";
import { dirname, join, normalize } from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  IPC_CHANNELS,
  type AvatarConfig,
  type AvatarOrientationMode,
  type IngestionBatchDTO,
  type MenubarBounds,
  type StageStatus,
  type WorkspaceBounds,
  type WorkspaceWindowState,
} from "@vrm/platform-contracts";
import {
  DEFAULT_AVATAR_CONFIG,
  DEFAULT_MENUBAR_BOUNDS,
  DEFAULT_WORKSPACE_BOUNDS,
  INITIAL_STAGE_STATUS,
} from "@vrm/shared";
import {
  applyPlatformGlass,
  getPlatformGlassMode,
  onPlatformGlassModeChanged,
} from "./platform-glass.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const MAIN_DIRNAME = __dirname;
export const WINDOW_GLASS_RADIUS_DIP = 10;
const CONFIG_FILE_NAME = "waifu-stage-config.json";

export interface AvatarModelOverride {
  orientationMode?: AvatarOrientationMode;
  rotationY?: number;
  scale?: number;
}

export const mainState = {
  mainWindow: null as BrowserWindow | null,
  menubarWindow: null as BrowserWindow | null,
  stageWindow: null as BrowserWindow | null,
  tray: null as Tray | null,
  isQuitting: false,
  avatarOverrides: {} as Record<string, AvatarModelOverride>,
  avatarConfig: { ...DEFAULT_AVATAR_CONFIG } as AvatarConfig,
  workspaceBounds: { ...DEFAULT_WORKSPACE_BOUNDS } as WorkspaceBounds,
  menubarBounds: { ...DEFAULT_MENUBAR_BOUNDS } as MenubarBounds,
  stageStatus: { ...INITIAL_STAGE_STATUS } as StageStatus,
  workspaceState: {
    menubarVisible: true,
    panelVisible: true,
    menubarCollapsed: false,
    menubarDock: "floating",
    currentTab: "signin",
    theme: "light",
    glassBackdropMode: getPlatformGlassMode(),
    isAuthenticated: false,
    isGuest: false,
    user: null,
  } as WorkspaceWindowState,
};

let trayMenuUpdater: (() => void) | null = null;

export function setTrayMenuUpdater(fn: (() => void) | null): void {
  trayMenuUpdater = fn;
}

export function triggerTrayMenuUpdate(): void {
  trayMenuUpdater?.();
}

onPlatformGlassModeChanged((mode) => {
  mainState.workspaceState.glassBackdropMode = mode;
  broadcastWorkspaceState();
});

export function getAllowedWindows(): (BrowserWindow | null)[] {
  return [mainState.mainWindow, mainState.menubarWindow, mainState.stageWindow];
}

export function getAvatarStorageKey(avatarPath?: string | null): string {
  if (!avatarPath) return "default";
  return normalize(avatarPath).toLowerCase();
}

export function isWorkspaceSessionActive(): boolean {
  return (
    mainState.workspaceState.isAuthenticated || mainState.workspaceState.isGuest
  );
}

function getConfigFilePath(): string {
  return join(app.getPath("userData"), CONFIG_FILE_NAME);
}

const VALID_DOCK_POSITIONS = new Set([
  "floating",
  "top",
  "bottom",
  "left",
  "right",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
]);

export async function loadPersistedConfig(): Promise<void> {
  try {
    const raw = await fs.readFile(getConfigFilePath(), "utf-8");
    const parsed = JSON.parse(raw);
    if (parsed.avatarConfig || parsed.workspaceBounds) {
      mainState.avatarConfig = {
        ...DEFAULT_AVATAR_CONFIG,
        ...(parsed.avatarConfig || {}),
      };
      mainState.workspaceBounds = {
        ...DEFAULT_WORKSPACE_BOUNDS,
        ...(parsed.workspaceBounds || {}),
      };
      mainState.menubarBounds = {
        ...DEFAULT_MENUBAR_BOUNDS,
        ...(parsed.menubarBounds || {}),
      };
      if (parsed.workspacePrefs && typeof parsed.workspacePrefs === "object") {
        if (typeof parsed.workspacePrefs.menubarVisible === "boolean") {
          mainState.workspaceState.menubarVisible =
            parsed.workspacePrefs.menubarVisible;
        }
        if (typeof parsed.workspacePrefs.menubarCollapsed === "boolean") {
          mainState.workspaceState.menubarCollapsed =
            parsed.workspacePrefs.menubarCollapsed;
        }
        if (
          typeof parsed.workspacePrefs.menubarDock === "string" &&
          VALID_DOCK_POSITIONS.has(parsed.workspacePrefs.menubarDock)
        ) {
          mainState.workspaceState.menubarDock =
            parsed.workspacePrefs.menubarDock;
        }
        if (
          parsed.workspacePrefs.theme === "light" ||
          parsed.workspacePrefs.theme === "dark" ||
          parsed.workspacePrefs.theme === "system"
        ) {
          mainState.workspaceState.theme = parsed.workspacePrefs.theme;
        }
      }
      if (
        parsed.avatarOverrides &&
        typeof parsed.avatarOverrides === "object"
      ) {
        mainState.avatarOverrides = parsed.avatarOverrides;
      }
    } else {
      // Backward-compatibility: flat avatarConfig
      mainState.avatarConfig = { ...DEFAULT_AVATAR_CONFIG, ...parsed };
      mainState.workspaceBounds = { ...DEFAULT_WORKSPACE_BOUNDS };
      mainState.menubarBounds = { ...DEFAULT_MENUBAR_BOUNDS };
    }
  } catch {
    mainState.avatarConfig = { ...DEFAULT_AVATAR_CONFIG };
    mainState.workspaceBounds = { ...DEFAULT_WORKSPACE_BOUNDS };
    mainState.menubarBounds = { ...DEFAULT_MENUBAR_BOUNDS };
    mainState.avatarOverrides = {};
  }
}

export async function savePersistedConfig(): Promise<void> {
  try {
    const payload = {
      avatarConfig: mainState.avatarConfig,
      workspaceBounds: mainState.workspaceBounds,
      menubarBounds: mainState.menubarBounds,
      workspacePrefs: {
        menubarVisible: mainState.workspaceState.menubarVisible,
        menubarCollapsed: mainState.workspaceState.menubarCollapsed,
        menubarDock: mainState.workspaceState.menubarDock || "floating",
        theme: mainState.workspaceState.theme,
      },
      avatarOverrides: mainState.avatarOverrides,
    };
    await fs.writeFile(
      getConfigFilePath(),
      JSON.stringify(payload, null, 2),
      "utf-8",
    );
  } catch (err) {
    console.error("Failed to persist stage/workspace config:", err);
  }
}

export function broadcastWorkspaceState(): void {
  for (const win of [mainState.mainWindow, mainState.menubarWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.WORKSPACE_STATE_CHANGED, {
        ...mainState.workspaceState,
      });
    }
  }
  triggerTrayMenuUpdate();
}

export function resolveWorkspaceGlassTheme(
  theme: "light" | "dark" | "system" = mainState.workspaceState.theme,
): "light" | "dark" {
  if (theme === "dark") return "dark";
  if (theme === "system") {
    return nativeTheme.shouldUseDarkColors ? "dark" : "light";
  }
  return "light";
}

export function applyThemeToWorkspaceWindows(
  theme: "light" | "dark" | "system",
): void {
  nativeTheme.themeSource = theme;
  const resolved = resolveWorkspaceGlassTheme(theme);
  for (const win of [mainState.mainWindow, mainState.menubarWindow]) {
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor("#00000000");
      const dock =
        win === mainState.menubarWindow
          ? mainState.workspaceState.menubarDock || "floating"
          : "floating";
      applyPlatformGlass(win, resolved, WINDOW_GLASS_RADIUS_DIP, dock);
    }
  }
}

export function broadcastStageStatus(): void {
  for (const win of getAllowedWindows()) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.STAGE_STATUS_CHANGED, {
        ...mainState.stageStatus,
      });
    }
  }
  triggerTrayMenuUpdate();
}

export function broadcastStageConfig(): void {
  for (const win of getAllowedWindows()) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.STAGE_CONFIG_CHANGED, {
        ...mainState.avatarConfig,
      });
    }
  }
}

export function broadcastIngestionProgress(batch: IngestionBatchDTO): void {
  for (const win of [mainState.mainWindow, mainState.menubarWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.MEMORY_INGESTION_PROGRESS, batch);
    }
  }
}
