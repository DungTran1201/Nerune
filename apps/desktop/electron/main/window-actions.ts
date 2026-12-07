import { app, globalShortcut, screen } from "electron";
import type {
  MenubarDockPosition,
  MenubarDragInput,
  StageStatus,
  WindowBounds,
  WorkspaceWindowState,
} from "@vrm/platform-contracts";
import {
  DEFAULT_WORKSPACE_BOUNDS,
  MENUBAR_COLLAPSED_WIDTH,
  MENUBAR_EXPANDED_WIDTH,
} from "@vrm/shared";
import { startCursorTracking, stopCursorTracking } from "./gaze-tracker.js";
import {
  WINDOW_GLASS_RADIUS_DIP,
  applyThemeToWorkspaceWindows,
  broadcastStageConfig,
  broadcastStageStatus,
  broadcastWorkspaceState,
  isWorkspaceSessionActive,
  mainState,
  resolveWorkspaceGlassTheme,
  savePersistedConfig,
} from "./main-state.js";
import {
  getCornerBounds,
  getFloatingMenubarDimensions,
  getNotchDimensionsForDock,
  isCornerDock,
  resolveMenubarPerimeterDrag,
} from "./menubar-notch.js";
import { applyPlatformGlass, disposePlatformGlass } from "./platform-glass.js";
import {
  createMenubarWindow,
  createStageWindow,
  createWorkspaceWindow,
} from "./window-factories.js";

export function showPanel(targetTab?: string): WorkspaceWindowState {
  const win = createWorkspaceWindow();
  mainState.workspaceState.panelVisible = true;
  if (targetTab && typeof targetTab === "string") {
    mainState.workspaceState.currentTab = targetTab;
    if (!win.isDestroyed()) {
      win.webContents.send("app:navigate-tab", targetTab);
    }
  }
  broadcastWorkspaceState();
  return { ...mainState.workspaceState };
}

export function hidePanel(): WorkspaceWindowState {
  if (mainState.mainWindow && !mainState.mainWindow.isDestroyed()) {
    mainState.mainWindow.hide();
  }
  mainState.workspaceState.panelVisible = false;
  broadcastWorkspaceState();
  return { ...mainState.workspaceState };
}

export function togglePanel(visible?: boolean): WorkspaceWindowState {
  const mw = mainState.mainWindow;
  const shouldShow =
    typeof visible === "boolean"
      ? visible
      : !(mw && !mw.isDestroyed() && mw.isVisible());
  return shouldShow ? showPanel() : hidePanel();
}

export function showMenubar(): WorkspaceWindowState {
  mainState.workspaceState.menubarVisible = true;
  void savePersistedConfig();
  if (isWorkspaceSessionActive()) {
    createMenubarWindow();
  }
  broadcastWorkspaceState();
  return { ...mainState.workspaceState };
}

export function hideMenubar(): WorkspaceWindowState {
  if (mainState.menubarWindow && !mainState.menubarWindow.isDestroyed()) {
    mainState.menubarWindow.hide();
  }
  mainState.workspaceState.menubarVisible = false;
  void savePersistedConfig();
  broadcastWorkspaceState();
  return { ...mainState.workspaceState };
}

export function toggleMenubar(visible?: boolean): WorkspaceWindowState {
  const mb = mainState.menubarWindow;
  const isCurrentlyVisible = !!(mb && !mb.isDestroyed() && mb.isVisible());
  const shouldShow =
    typeof visible === "boolean" ? visible : !isCurrentlyVisible;
  return shouldShow ? showMenubar() : hideMenubar();
}

export function setMenubarCollapsed(collapsed: boolean): WorkspaceWindowState {
  mainState.workspaceState.menubarCollapsed = collapsed;
  if ((mainState.workspaceState.menubarDock || "floating") !== "floating") {
    mainState.workspaceState.menubarDock = "floating";
  }
  const mb = mainState.menubarWindow;
  if (mb && !mb.isDestroyed()) {
    const bounds = mb.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const floatingDims = getFloatingMenubarDimensions(
      collapsed,
      mainState.menubarBounds.width,
      mainState.menubarBounds.height,
      display.workArea,
    );
    mb.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: floatingDims.width,
      height: floatingDims.height,
    });
    applyPlatformGlass(
      mb,
      resolveWorkspaceGlassTheme(),
      WINDOW_GLASS_RADIUS_DIP,
      "floating",
    );
  }
  void savePersistedConfig();
  broadcastWorkspaceState();
  return { ...mainState.workspaceState };
}

export function setMenubarDock(
  dock: MenubarDockPosition,
): WorkspaceWindowState {
  const prevDock = mainState.workspaceState.menubarDock || "floating";
  mainState.workspaceState.menubarDock = dock;

  const mb = mainState.menubarWindow;
  if (mb && !mb.isDestroyed()) {
    const cur = mb.getBounds();
    const display = screen.getDisplayMatching(cur);
    const wa = display.workArea;
    const floatingDims = getFloatingMenubarDimensions(
      mainState.workspaceState.menubarCollapsed,
      mainState.menubarBounds.width,
      mainState.menubarBounds.height,
      wa,
    );

    let nextBounds: WindowBounds;
    if (dock === "floating") {
      const targetX =
        typeof mainState.menubarBounds.x === "number"
          ? Math.max(
              wa.x + 16,
              Math.min(
                wa.x + wa.width - floatingDims.width - 16,
                mainState.menubarBounds.x,
              ),
            )
          : wa.x + 28;
      const targetY =
        typeof mainState.menubarBounds.y === "number"
          ? Math.max(
              wa.y + 16,
              Math.min(
                wa.y + wa.height - floatingDims.height - 16,
                mainState.menubarBounds.y,
              ),
            )
          : Math.max(
              wa.y + 16,
              Math.round(wa.y + (wa.height - floatingDims.height) / 2),
            );
      nextBounds = {
        x: targetX,
        y: targetY,
        width: floatingDims.width,
        height: floatingDims.height,
      };
    } else if (isCornerDock(dock)) {
      nextBounds = getCornerBounds(dock, wa);
    } else {
      const dims = getNotchDimensionsForDock(dock, wa, floatingDims);
      nextBounds = {
        x:
          dock === "left"
            ? wa.x
            : dock === "right"
              ? wa.x + wa.width - dims.width
              : Math.round(wa.x + (wa.width - dims.width) / 2),
        y:
          dock === "top"
            ? wa.y
            : dock === "bottom"
              ? wa.y + wa.height - dims.height
              : Math.round(wa.y + (wa.height - dims.height) / 2),
        width: dims.width,
        height: dims.height,
      };
    }

    mb.setBounds(nextBounds);
    applyPlatformGlass(
      mb,
      resolveWorkspaceGlassTheme(),
      WINDOW_GLASS_RADIUS_DIP,
      dock,
    );
  }

  void savePersistedConfig();
  if (prevDock !== dock) {
    broadcastWorkspaceState();
  }
  return { ...mainState.workspaceState };
}

export function dragMenubar(input: MenubarDragInput): WorkspaceWindowState {
  const mb = mainState.menubarWindow;
  if (!mb || mb.isDestroyed()) {
    return { ...mainState.workspaceState };
  }

  const prevDock = mainState.workspaceState.menubarDock || "floating";
  const display = screen.getDisplayNearestPoint({
    x: Math.round(input.cursorX),
    y: Math.round(input.cursorY),
  });
  const wa = display.workArea;
  const floatingDims = getFloatingMenubarDimensions(
    mainState.workspaceState.menubarCollapsed,
    mainState.menubarBounds.width,
    mainState.menubarBounds.height,
    wa,
  );

  const result = resolveMenubarPerimeterDrag({
    cursorX: input.cursorX,
    cursorY: input.cursorY,
    grabOffsetX: input.grabOffsetX,
    grabOffsetY: input.grabOffsetY,
    currentDock: prevDock,
    workArea: wa,
    floatingWidth: floatingDims.width,
    floatingHeight: floatingDims.height,
  });

  mainState.workspaceState.menubarDock = result.dock;
  mb.setBounds(result.bounds);

  if (result.dock === "floating") {
    mainState.menubarBounds.x = result.bounds.x;
    mainState.menubarBounds.y = result.bounds.y;
  }

  if (prevDock !== result.dock) {
    applyPlatformGlass(
      mb,
      resolveWorkspaceGlassTheme(),
      WINDOW_GLASS_RADIUS_DIP,
      result.dock,
    );
    void savePersistedConfig();
    broadcastWorkspaceState();
  }

  return { ...mainState.workspaceState };
}

export function navigateWorkspaceTab(tab: string): WorkspaceWindowState {
  mainState.workspaceState.currentTab = tab;
  if (
    !mainState.workspaceState.panelVisible ||
    !mainState.mainWindow ||
    !mainState.mainWindow.isVisible()
  ) {
    showPanel(tab);
    return { ...mainState.workspaceState };
  }
  broadcastWorkspaceState();
  return { ...mainState.workspaceState };
}

export function resetWorkspaceLayout(): WorkspaceWindowState {
  const mw = mainState.mainWindow;
  const display =
    mw && !mw.isDestroyed()
      ? screen.getDisplayMatching(mw.getBounds())
      : screen.getPrimaryDisplay();
  const workArea = display.workArea;
  const menubarW = mainState.workspaceState.menubarCollapsed
    ? MENUBAR_COLLAPSED_WIDTH
    : MENUBAR_EXPANDED_WIDTH;
  const gap = 14;
  const panelW = Math.min(
    DEFAULT_WORKSPACE_BOUNDS.width,
    Math.max(540, workArea.width - menubarW - gap - 48),
  );
  const height = Math.min(
    DEFAULT_WORKSPACE_BOUNDS.height,
    workArea.height - 48,
  );
  const totalW = menubarW + gap + panelW;
  const startX = Math.max(
    workArea.x + 16,
    Math.round(workArea.x + (workArea.width - totalW) / 2),
  );
  const startY = Math.max(
    workArea.y + 16,
    Math.round(workArea.y + (workArea.height - height) / 2),
  );

  mainState.menubarBounds = {
    x: startX,
    y: startY,
    width: MENUBAR_EXPANDED_WIDTH,
    height,
  };
  mainState.workspaceBounds = {
    x: startX + menubarW + gap,
    y: startY,
    width: panelW,
    height,
    isMaximized: false,
  };

  if (mw && !mw.isDestroyed()) {
    if (mw.isMaximized()) mw.unmaximize();
    mw.setBounds({
      x: mainState.workspaceBounds.x!,
      y: mainState.workspaceBounds.y!,
      width: mainState.workspaceBounds.width,
      height: mainState.workspaceBounds.height,
    });
    mw.show();
    mainState.workspaceState.panelVisible = true;
  }

  if (isWorkspaceSessionActive()) {
    mainState.workspaceState.menubarDock = "floating";
    const mb = createMenubarWindow();
    if (!mb.isDestroyed()) {
      mb.setBounds({
        x: startX,
        y: startY,
        width: menubarW,
        height,
      });
      applyPlatformGlass(
        mb,
        resolveWorkspaceGlassTheme(),
        WINDOW_GLASS_RADIUS_DIP,
        "floating",
      );
      mb.showInactive();
      mb.moveTop();
      mainState.workspaceState.menubarVisible = true;
    }
  }

  void savePersistedConfig();
  broadcastWorkspaceState();
  return { ...mainState.workspaceState };
}

export function syncWorkspaceState(
  partial: Partial<WorkspaceWindowState>,
): WorkspaceWindowState {
  const wasActive = isWorkspaceSessionActive();
  const ws = mainState.workspaceState;

  if (typeof partial.isAuthenticated === "boolean") {
    ws.isAuthenticated = partial.isAuthenticated;
  }
  if (typeof partial.isGuest === "boolean") {
    ws.isGuest = partial.isGuest;
  }
  if ("user" in partial) {
    ws.user = partial.user ?? null;
  }
  if (typeof partial.currentTab === "string" && partial.currentTab.trim()) {
    ws.currentTab = partial.currentTab.trim();
  }
  if (
    partial.theme === "light" ||
    partial.theme === "dark" ||
    partial.theme === "system"
  ) {
    ws.theme = partial.theme;
    applyThemeToWorkspaceWindows(partial.theme);
    void savePersistedConfig();
  }
  if (typeof partial.menubarCollapsed === "boolean") {
    setMenubarCollapsed(partial.menubarCollapsed);
  }
  if (typeof partial.menubarVisible === "boolean") {
    ws.menubarVisible = partial.menubarVisible;
  }
  if (typeof partial.panelVisible === "boolean") {
    ws.panelVisible = partial.panelVisible;
  }

  const isActive = isWorkspaceSessionActive();
  const mb = mainState.menubarWindow;
  const mw = mainState.mainWindow;

  if (isActive) {
    if (!wasActive && ws.menubarVisible) {
      createMenubarWindow();
    } else if (ws.menubarVisible) {
      if (mb && !mb.isDestroyed()) {
        mb.setAlwaysOnTop(true, "floating");
        if (!mb.isVisible()) mb.showInactive();
        mb.moveTop();
      } else {
        createMenubarWindow();
      }
    } else if (mb && !mb.isDestroyed()) {
      mb.hide();
    }
  } else {
    if (mb && !mb.isDestroyed()) {
      mb.hide();
    }
    if (wasActive && mw && !mw.isDestroyed() && !mw.isVisible()) {
      mw.show();
      ws.panelVisible = true;
    }
  }

  broadcastWorkspaceState();
  return { ...ws };
}

export function showWorkspace(targetTab?: string): void {
  showPanel(targetTab);
  if (isWorkspaceSessionActive() && mainState.workspaceState.menubarVisible) {
    createMenubarWindow();
  }
}

export function hideWorkspace(): void {
  hidePanel();
}

export function toggleWorkspace(): void {
  togglePanel();
}

export function showStage(): StageStatus {
  createStageWindow();
  mainState.stageStatus.stageVisible = true;
  broadcastStageStatus();
  startCursorTracking();
  return { ...mainState.stageStatus };
}

export function hideStage(): StageStatus {
  if (mainState.stageWindow && !mainState.stageWindow.isDestroyed()) {
    mainState.stageWindow.hide();
  }
  mainState.stageStatus.stageVisible = false;
  stopCursorTracking();
  broadcastStageStatus();
  return { ...mainState.stageStatus };
}

export function toggleStage(): StageStatus {
  const sw = mainState.stageWindow;
  if (sw && !sw.isDestroyed() && sw.isVisible()) {
    return hideStage();
  }
  return showStage();
}

export function setClickThrough(enabled: boolean): StageStatus {
  mainState.avatarConfig.clickThrough = enabled;
  mainState.stageStatus.clickThrough = enabled;
  if (mainState.stageWindow && !mainState.stageWindow.isDestroyed()) {
    mainState.stageWindow.setIgnoreMouseEvents(enabled, { forward: true });
  }
  void savePersistedConfig();
  broadcastStageStatus();
  broadcastStageConfig();
  return { ...mainState.stageStatus };
}

export function setAlwaysOnTop(enabled: boolean): StageStatus {
  mainState.avatarConfig.alwaysOnTop = enabled;
  mainState.stageStatus.alwaysOnTop = enabled;
  if (mainState.stageWindow && !mainState.stageWindow.isDestroyed()) {
    if (enabled) {
      mainState.stageWindow.setAlwaysOnTop(true, "screen-saver");
    } else {
      mainState.stageWindow.setAlwaysOnTop(false);
    }
  }
  void savePersistedConfig();
  broadcastStageStatus();
  broadcastStageConfig();
  return { ...mainState.stageStatus };
}

export function setAnimationPaused(paused: boolean): StageStatus {
  mainState.avatarConfig.animationPaused = paused;
  mainState.stageStatus.animationPaused = paused;
  void savePersistedConfig();
  broadcastStageStatus();
  broadcastStageConfig();
  return { ...mainState.stageStatus };
}

export function quitApplication(): void {
  mainState.isQuitting = true;
  stopCursorTracking();
  disposePlatformGlass();
  globalShortcut.unregisterAll();
  if (mainState.menubarWindow && !mainState.menubarWindow.isDestroyed()) {
    mainState.menubarWindow.destroy();
    mainState.menubarWindow = null;
  }
  if (mainState.mainWindow && !mainState.mainWindow.isDestroyed()) {
    mainState.mainWindow.destroy();
    mainState.mainWindow = null;
  }
  if (mainState.stageWindow && !mainState.stageWindow.isDestroyed()) {
    mainState.stageWindow.destroy();
    mainState.stageWindow = null;
  }
  if (mainState.tray) {
    mainState.tray.destroy();
    mainState.tray = null;
  }
  app.quit();
}
