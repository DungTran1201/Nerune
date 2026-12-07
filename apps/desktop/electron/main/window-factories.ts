import { BrowserWindow, nativeTheme, screen } from "electron";
import { join } from "node:path";
import {
  IPC_CHANNELS,
  type MenubarDockPosition,
} from "@vrm/platform-contracts";
import {
  APP_METADATA,
  DEFAULT_MENUBAR_BOUNDS,
  DEFAULT_WORKSPACE_BOUNDS,
  MENUBAR_COLLAPSED_WIDTH,
  MENUBAR_EXPANDED_WIDTH,
} from "@vrm/shared";
import { validateWindowBounds } from "./bounds.js";
import { startCursorTracking, stopCursorTracking } from "./gaze-tracker.js";
import {
  MAIN_DIRNAME,
  WINDOW_GLASS_RADIUS_DIP,
  broadcastStageStatus,
  broadcastWorkspaceState,
  isWorkspaceSessionActive,
  mainState,
  resolveWorkspaceGlassTheme,
  savePersistedConfig,
  triggerTrayMenuUpdate,
} from "./main-state.js";
import {
  getFloatingMenubarDimensions,
  getNotchDimensionsForDock,
} from "./menubar-notch.js";
import {
  applyPlatformGlass,
  configureNonIntrusiveOverlayWindow,
  getGlassBrowserWindowOptions,
  hidePlatformGlass,
  updatePlatformGlassRegion,
} from "./platform-glass.js";
import { enforceWindowSecurity } from "./security.js";

function createSecureWebPreferences(): Electron.WebPreferences {
  return {
    preload: join(MAIN_DIRNAME, "../preload/index.cjs"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    navigateOnDragDrop: false,
  };
}

function getDisplayList() {
  return screen.getAllDisplays().map((d) => ({
    bounds: d.bounds,
    workArea: d.workArea,
  }));
}

export function createWorkspaceWindow(): BrowserWindow {
  const existing = mainState.mainWindow;
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    mainState.workspaceState.panelVisible = true;
    broadcastWorkspaceState();
    return existing;
  }

  const displays = getDisplayList();
  const { workspaceBounds, workspaceState } = mainState;
  const initialWidth = workspaceBounds.width || DEFAULT_WORKSPACE_BOUNDS.width;
  const initialHeight =
    workspaceBounds.height || DEFAULT_WORKSPACE_BOUNDS.height;

  let validatedX = workspaceBounds.x;
  let validatedY = workspaceBounds.y;

  if (typeof validatedX !== "number" || typeof validatedY !== "number") {
    const primary = displays[0]?.workArea || {
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    };
    const combinedWidth = initialWidth + MENUBAR_EXPANDED_WIDTH + 14;
    const startX = Math.max(
      primary.x + 16,
      Math.round(primary.x + (primary.width - combinedWidth) / 2),
    );
    validatedX = startX + MENUBAR_EXPANDED_WIDTH + 14;
    validatedY = Math.max(
      primary.y + 16,
      Math.round(primary.y + (primary.height - initialHeight) / 2),
    );
  }

  const bounds = validateWindowBounds(
    {
      x: validatedX,
      y: validatedY,
      width: initialWidth,
      height: initialHeight,
    },
    displays,
    { minWidth: 540, minHeight: 440 },
  );

  nativeTheme.themeSource = workspaceState.theme;

  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 540,
    minHeight: 440,
    show: false,
    title: APP_METADATA.name,
    ...getGlassBrowserWindowOptions(),
    webPreferences: createSecureWebPreferences(),
  });
  mainState.mainWindow = win;

  win.removeMenu();
  enforceWindowSecurity(win);

  const devUrl = process.env["VITE_DEV_SERVER_URL"];
  if (devUrl) {
    win.loadURL(`${devUrl}/?window=panel`);
  } else {
    win.loadFile(join(MAIN_DIRNAME, "../../dist/index.html"), {
      query: { window: "panel" },
    });
  }

  win.once("ready-to-show", () => {
    if (!mainState.mainWindow || mainState.mainWindow.isDestroyed()) return;
    mainState.workspaceState.panelVisible = true;
    applyPlatformGlass(
      mainState.mainWindow,
      resolveWorkspaceGlassTheme(),
      WINDOW_GLASS_RADIUS_DIP,
    );
    mainState.mainWindow.show();
    if (mainState.workspaceBounds.isMaximized) {
      mainState.mainWindow.maximize();
    }
    triggerTrayMenuUpdate();
  });

  win.on("show", () => {
    if (!win.isDestroyed()) {
      applyPlatformGlass(
        win,
        resolveWorkspaceGlassTheme(),
        WINDOW_GLASS_RADIUS_DIP,
      );
    }
  });
  win.on("hide", () => hidePlatformGlass(win));
  win.on("minimize", () => hidePlatformGlass(win));
  win.on("restore", () => {
    if (!win.isDestroyed()) {
      applyPlatformGlass(
        win,
        resolveWorkspaceGlassTheme(),
        WINDOW_GLASS_RADIUS_DIP,
      );
    }
  });

  win.on("close", (event) => {
    if (!mainState.isQuitting) {
      event.preventDefault();
      hidePlatformGlass(win);
      win.hide();
      mainState.workspaceState.panelVisible = false;
      broadcastWorkspaceState();
    }
  });

  win.on("closed", () => {
    mainState.mainWindow = null;
  });

  win.on("resize", () => {
    if (!win.isDestroyed()) {
      updatePlatformGlassRegion(win, WINDOW_GLASS_RADIUS_DIP);
      if (!win.isMaximized()) {
        const size = win.getSize();
        if (typeof size[0] === "number")
          mainState.workspaceBounds.width = size[0];
        if (typeof size[1] === "number")
          mainState.workspaceBounds.height = size[1];
        void savePersistedConfig();
      }
    }
  });

  win.on("move", () => {
    if (!win.isDestroyed() && !win.isMaximized()) {
      const pos = win.getPosition();
      if (typeof pos[0] === "number" && typeof pos[1] === "number") {
        mainState.workspaceBounds.x = pos[0];
        mainState.workspaceBounds.y = pos[1];
        void savePersistedConfig();
      }
    }
  });

  win.on("maximize", () => {
    mainState.workspaceBounds.isMaximized = true;
    updatePlatformGlassRegion(win, WINDOW_GLASS_RADIUS_DIP);
    void savePersistedConfig();
  });

  win.on("unmaximize", () => {
    mainState.workspaceBounds.isMaximized = false;
    updatePlatformGlassRegion(win, WINDOW_GLASS_RADIUS_DIP);
    void savePersistedConfig();
  });

  return win;
}

export function createMenubarWindow(): BrowserWindow {
  const existing = mainState.menubarWindow;
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.setAlwaysOnTop(true, "floating");
    existing.showInactive();
    existing.moveTop();
    mainState.workspaceState.menubarVisible = true;
    broadcastWorkspaceState();
    return existing;
  }

  const displays = getDisplayList();
  const { mainWindow, menubarBounds, workspaceBounds, workspaceState } =
    mainState;

  const targetWidth = workspaceState.menubarCollapsed
    ? MENUBAR_COLLAPSED_WIDTH
    : Math.max(
        MENUBAR_EXPANDED_WIDTH,
        menubarBounds.width || DEFAULT_MENUBAR_BOUNDS.width,
      );
  const targetHeight = menubarBounds.height || workspaceBounds.height || 740;

  let targetX = menubarBounds.x;
  let targetY = menubarBounds.y;

  if (typeof targetX !== "number" || typeof targetY !== "number") {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const panelBounds = mainWindow.getBounds();
      const panelDisplay = screen.getDisplayMatching(panelBounds);
      const wa = panelDisplay.workArea;
      const dockedLeft = panelBounds.x - targetWidth - 14;
      if (mainWindow.isMaximized() || dockedLeft < wa.x) {
        targetX = wa.x + 16;
        targetY = wa.y + 16;
      } else {
        targetX = dockedLeft;
        targetY = Math.max(wa.y, panelBounds.y);
      }
    } else {
      const primary = displays[0]?.workArea || {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
      };
      targetX = primary.x + 28;
      targetY = Math.max(
        primary.y + 16,
        Math.round(primary.y + (primary.height - targetHeight) / 2),
      );
    }
  }

  const initialDock: MenubarDockPosition =
    workspaceState.menubarDock || "floating";
  const refWorkArea =
    mainWindow && !mainWindow.isDestroyed()
      ? screen.getDisplayMatching(mainWindow.getBounds()).workArea
      : displays[0]?.workArea || { x: 0, y: 0, width: 1920, height: 1080 };
  const floatingDims = getFloatingMenubarDimensions(
    workspaceState.menubarCollapsed,
    menubarBounds.width,
    menubarBounds.height,
    refWorkArea,
  );
  const notchDims = getNotchDimensionsForDock(
    initialDock,
    refWorkArea,
    floatingDims,
  );

  const bounds = validateWindowBounds(
    {
      x: targetX,
      y: targetY,
      width: notchDims.width,
      height: notchDims.height,
    },
    displays,
    { minWidth: 44, minHeight: 44 },
  );

  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 44,
    minHeight: 44,
    maxWidth: 900,
    show: false,
    title: `${APP_METADATA.shortName} — Menubar`,
    ...getGlassBrowserWindowOptions(process.platform, { overlay: true }),
    webPreferences: createSecureWebPreferences(),
  });
  mainState.menubarWindow = win;

  win.removeMenu();
  enforceWindowSecurity(win);

  const devUrl = process.env["VITE_DEV_SERVER_URL"];
  if (devUrl) {
    win.loadURL(`${devUrl}/?window=menubar`);
  } else {
    win.loadFile(join(MAIN_DIRNAME, "../../dist/index.html"), {
      query: { window: "menubar" },
    });
  }

  win.once("ready-to-show", () => {
    if (win.isDestroyed()) return;
    const activeDock = mainState.workspaceState.menubarDock || "floating";
    configureNonIntrusiveOverlayWindow(win);
    win.setAlwaysOnTop(true, "floating");
    applyPlatformGlass(
      win,
      resolveWorkspaceGlassTheme(),
      WINDOW_GLASS_RADIUS_DIP,
      activeDock,
    );
    win.webContents.send(IPC_CHANNELS.WORKSPACE_STATE_CHANGED, {
      ...mainState.workspaceState,
    });
    win.webContents.send(IPC_CHANNELS.STAGE_STATUS_CHANGED, {
      ...mainState.stageStatus,
    });
    if (mainState.workspaceState.menubarVisible && isWorkspaceSessionActive()) {
      win.showInactive();
      win.moveTop();
    }
  });

  win.on("show", () => {
    if (!win.isDestroyed()) {
      const activeDock = mainState.workspaceState.menubarDock || "floating";
      configureNonIntrusiveOverlayWindow(win);
      win.setAlwaysOnTop(true, "floating");
      applyPlatformGlass(
        win,
        resolveWorkspaceGlassTheme(),
        WINDOW_GLASS_RADIUS_DIP,
        activeDock,
      );
    }
  });

  win.on("hide", () => hidePlatformGlass(win));

  win.on("close", (event) => {
    if (!mainState.isQuitting) {
      event.preventDefault();
      hidePlatformGlass(win);
      win.hide();
      mainState.workspaceState.menubarVisible = false;
      void savePersistedConfig();
      broadcastWorkspaceState();
    }
  });

  win.on("closed", () => {
    mainState.menubarWindow = null;
  });

  win.on("resize", () => {
    if (!win.isDestroyed()) {
      const activeDock = mainState.workspaceState.menubarDock || "floating";
      updatePlatformGlassRegion(win, WINDOW_GLASS_RADIUS_DIP, activeDock);
      if (activeDock === "floating") {
        const size = win.getSize();
        if (
          typeof size[0] === "number" &&
          !mainState.workspaceState.menubarCollapsed
        ) {
          mainState.menubarBounds.width = Math.max(
            MENUBAR_EXPANDED_WIDTH,
            size[0],
          );
        }
        if (typeof size[1] === "number") {
          mainState.menubarBounds.height = size[1];
        }
        void savePersistedConfig();
      }
    }
  });

  win.on("move", () => {
    if (!win.isDestroyed()) {
      if ((mainState.workspaceState.menubarDock || "floating") === "floating") {
        const pos = win.getPosition();
        if (typeof pos[0] === "number" && typeof pos[1] === "number") {
          mainState.menubarBounds.x = pos[0];
          mainState.menubarBounds.y = pos[1];
          void savePersistedConfig();
        }
      }
    }
  });

  return win;
}

export function createStageWindow(): BrowserWindow {
  const existing = mainState.stageWindow;
  if (existing && !existing.isDestroyed()) {
    existing.showInactive();
    mainState.stageStatus.stageVisible = true;
    broadcastStageStatus();
    startCursorTracking();
    return existing;
  }

  const displays = getDisplayList();
  const { avatarConfig, stageStatus } = mainState;
  const bounds = validateWindowBounds(
    {
      x: avatarConfig.stageX,
      y: avatarConfig.stageY,
      width: avatarConfig.stageWidth || 420,
      height: avatarConfig.stageHeight || 640,
    },
    displays,
  );

  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 240,
    minHeight: 320,
    show: false,
    title: "Avatar Stage",
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    alwaysOnTop: avatarConfig.alwaysOnTop !== false,
    resizable: true,
    skipTaskbar: true,
    focusable: false,
    webPreferences: createSecureWebPreferences(),
  });
  mainState.stageWindow = win;

  configureNonIntrusiveOverlayWindow(win);
  if (avatarConfig.alwaysOnTop !== false) {
    win.setAlwaysOnTop(true, "screen-saver");
  }
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) {
      configureNonIntrusiveOverlayWindow(win);
      win.showInactive();
    }
  });

  enforceWindowSecurity(win);

  if (avatarConfig.clickThrough) {
    win.setIgnoreMouseEvents(true, { forward: true });
  }

  const devUrl = process.env["VITE_DEV_SERVER_URL"];
  if (devUrl) {
    win.loadURL(`${devUrl}/stage.html`);
  } else {
    win.loadFile(join(MAIN_DIRNAME, "../../dist/stage.html"));
  }

  win.on("close", (event) => {
    if (!mainState.isQuitting) {
      event.preventDefault();
      win.hide();
      mainState.stageStatus.stageVisible = false;
      stopCursorTracking();
      broadcastStageStatus();
    }
  });

  win.on("resize", () => {
    if (!win.isDestroyed()) {
      const size = win.getSize();
      if (typeof size[0] === "number")
        mainState.avatarConfig.stageWidth = size[0];
      if (typeof size[1] === "number")
        mainState.avatarConfig.stageHeight = size[1];
      void savePersistedConfig();
    }
  });

  win.on("move", () => {
    if (!win.isDestroyed()) {
      const pos = win.getPosition();
      if (typeof pos[0] === "number" && typeof pos[1] === "number") {
        mainState.avatarConfig.stageX = pos[0];
        mainState.avatarConfig.stageY = pos[1];
        void savePersistedConfig();
      }
    }
  });

  stageStatus.stageVisible = true;
  stageStatus.stageReady = true;
  stageStatus.alwaysOnTop = avatarConfig.alwaysOnTop !== false;
  stageStatus.clickThrough = !!avatarConfig.clickThrough;
  stageStatus.animationPaused = !!avatarConfig.animationPaused;
  broadcastStageStatus();
  startCursorTracking();

  return win;
}
