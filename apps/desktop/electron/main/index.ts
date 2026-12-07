import { app, globalShortcut, screen } from "electron";
import {
  disposeEmbeddedAuthServer,
  startEmbeddedAuthServer,
} from "./embedded-server.js";
import { stopCursorTracking } from "./gaze-tracker.js";
import { IngestGrantRegistry } from "./ingest-grant-registry.js";
import { registerIpcHandlers } from "./ipc-handlers.js";
import {
  WINDOW_GLASS_RADIUS_DIP,
  broadcastIngestionProgress,
  loadPersistedConfig,
  mainState,
} from "./main-state.js";
import {
  disposePlatformGlass,
  updatePlatformGlassRegion,
} from "./platform-glass.js";
import { configureSessionSecurity } from "./security.js";
import {
  createSystemTray,
  registerGlobalShortcuts,
} from "./tray-and-shortcuts.js";
import { showWorkspace } from "./window-actions.js";
import {
  createStageWindow,
  createWorkspaceWindow,
} from "./window-factories.js";

const ingestGrantRegistry = new IngestGrantRegistry();
const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    showWorkspace();
  });

  app.whenReady().then(async () => {
    configureSessionSecurity();
    await loadPersistedConfig();
    await startEmbeddedAuthServer({
      ingestGrantReader: ingestGrantRegistry,
      onIngestionProgress: broadcastIngestionProgress,
    });
    registerIpcHandlers(ingestGrantRegistry);
    createSystemTray();
    registerGlobalShortcuts();

    createWorkspaceWindow();

    screen.on("display-metrics-changed", () => {
      updatePlatformGlassRegion(mainState.mainWindow, WINDOW_GLASS_RADIUS_DIP);
      updatePlatformGlassRegion(
        mainState.menubarWindow,
        WINDOW_GLASS_RADIUS_DIP,
        mainState.workspaceState.menubarDock || "floating",
      );
    });

    if (mainState.avatarConfig.showStageOnStartup) {
      createStageWindow();
    }

    app.on("activate", () => {
      showWorkspace();
    });
  });

  app.on("window-all-closed", () => {
    // Intentionally keep application running in system tray unless user explicitly quit
  });

  app.on("will-quit", () => {
    stopCursorTracking();
    disposePlatformGlass();
    globalShortcut.unregisterAll();
    disposeEmbeddedAuthServer();
  });
}
