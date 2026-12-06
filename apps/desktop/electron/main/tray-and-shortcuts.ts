import { Menu, Tray, globalShortcut, nativeImage } from "electron";
import {
  isWorkspaceSessionActive,
  mainState,
  setTrayMenuUpdater,
} from "./main-state.js";
import {
  quitApplication,
  resetWorkspaceLayout,
  setAnimationPaused,
  setClickThrough,
  showWorkspace,
  toggleMenubar,
  togglePanel,
  toggleStage,
} from "./window-actions.js";

export function updateTrayMenu(): void {
  if (!mainState.tray) return;

  const isStageActive = mainState.stageStatus.stageVisible;
  const isPaused = mainState.stageStatus.animationPaused;
  const mw = mainState.mainWindow;
  const mb = mainState.menubarWindow;
  const isPanelVisible = !!(mw && !mw.isDestroyed() && mw.isVisible());
  const isMenubarVisible = !!(mb && !mb.isDestroyed() && mb.isVisible());

  const contextMenu = Menu.buildFromTemplate([
    {
      label: isPanelVisible
        ? "Hide Workspace Panel (Ctrl+Alt+\\)"
        : "Show Workspace Panel (Ctrl+Alt+\\)",
      click: () => togglePanel(),
    },
    ...(isWorkspaceSessionActive()
      ? [
          {
            label: isMenubarVisible
              ? "Hide Menubar (Ctrl+Alt+B)"
              : "Show Menubar (Ctrl+Alt+B)",
            click: () => toggleMenubar(),
          },
          {
            label: "Arrange Menubar & Panel Side-by-Side",
            click: () => resetWorkspaceLayout(),
          },
        ]
      : []),
    { type: "separator" as const },
    {
      label: isStageActive ? "Hide Avatar Stage" : "Show Avatar Stage",
      click: () => toggleStage(),
    },
    {
      label: isPaused ? "Resume Animation" : "Pause Animation",
      click: () => setAnimationPaused(!isPaused),
    },
    {
      label: mainState.stageStatus.clickThrough
        ? "Disable Click-Through (Interactive)"
        : "Enable Click-Through (Ctrl+Shift+M)",
      click: () => setClickThrough(!mainState.stageStatus.clickThrough),
    },
    { type: "separator" as const },
    {
      label: "Avatar Settings",
      click: () => showWorkspace("avatar"),
    },
    {
      label: "Application Settings",
      click: () => showWorkspace("settings"),
    },
    { type: "separator" as const },
    {
      label: "Quit YourCustomWaifu",
      click: () => quitApplication(),
    },
  ]);

  mainState.tray.setContextMenu(contextMenu);
}

export function createSystemTray(): void {
  const iconBase64 =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAZElEQVQ4T2NkoBAwUqifYdQACj0wbvh/gOEdHkOwhg+G9/8/xOIBvIZg0w1j4zOErACfIUg+w2sIHkPQdMDZGE6QO2BuB6nHYT/2cMAwhA8jY5ghfgbjNYRSb4AczpRGkBoAAGsWJBGKx1hQAAAAAElFTkSuQmCC";
  const icon = nativeImage.createFromDataURL(iconBase64);

  const tray = new Tray(icon);
  tray.setToolTip("YourCustomWaifu — Desktop Companion");
  tray.on("click", () => {
    showWorkspace();
  });

  mainState.tray = tray;
  setTrayMenuUpdater(updateTrayMenu);
  updateTrayMenu();
}

export function registerGlobalShortcuts(): void {
  try {
    globalShortcut.register("CommandOrControl+Shift+A", () => {
      toggleStage();
    });
    globalShortcut.register("CommandOrControl+Shift+M", () => {
      setClickThrough(!mainState.stageStatus.clickThrough);
    });
    globalShortcut.register("CommandOrControl+Alt+B", () => {
      if (isWorkspaceSessionActive()) {
        toggleMenubar();
      }
    });
    globalShortcut.register("CommandOrControl+Alt+\\", () => {
      togglePanel();
    });
  } catch (err) {
    console.warn("Failed to register some global shortcuts:", err);
  }
}
