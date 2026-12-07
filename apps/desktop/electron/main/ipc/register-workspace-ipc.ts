import { BrowserWindow, dialog } from "electron";
import {
  IPC_CHANNELS,
  type MenubarDockPosition,
  type WindowBounds,
  type WorkspaceWindowState,
} from "@vrm/platform-contracts";
import type { IngestGrantRegistry } from "../ingest-grant-registry.js";
import type { AuthorizedIpcRegister } from "../ipc-handlers.js";
import {
  WINDOW_GLASS_RADIUS_DIP,
  applyThemeToWorkspaceWindows,
  mainState,
} from "../main-state.js";
import { updatePlatformGlassRegion } from "../platform-glass.js";
import {
  dragMenubar,
  hideMenubar,
  hidePanel,
  hideWorkspace,
  navigateWorkspaceTab,
  resetWorkspaceLayout,
  setMenubarCollapsed,
  setMenubarDock,
  showMenubar,
  showPanel,
  showWorkspace,
  syncWorkspaceState,
  toggleMenubar,
  togglePanel,
  toggleWorkspace,
} from "../window-actions.js";

const VALID_DOCKS = new Set([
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

export function registerWorkspaceIpcHandlers(
  handleAuthorized: AuthorizedIpcRegister,
  ingestGrantRegistry: IngestGrantRegistry,
): void {
  handleAuthorized(IPC_CHANNELS.MEMORY_PICK_INGEST_FILES, async () => {
    const parent = mainState.mainWindow || mainState.stageWindow || undefined;
    const res = await dialog.showOpenDialog(parent!, {
      title: "Select Companion Knowledge Files",
      filters: [
        {
          name: "Knowledge Documents (*.md, *.txt)",
          extensions: ["md", "markdown", "txt"],
        },
        {
          name: "All Supported Files",
          extensions: [
            "md",
            "markdown",
            "txt",
            "json",
            "csv",
            "yaml",
            "yml",
            "log",
            "py",
            "png",
            "jpg",
            "jpeg",
            "webp",
            "gif",
            "bmp",
            "mp3",
            "wav",
            "ogg",
            "m4a",
            "webm",
            "flac",
            "aac",
          ],
        },
      ],
      properties: ["openFile", "multiSelections"],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return {
        canceled: true,
        files: [],
        skippedCount: 0,
        skippedReasons: {},
      };
    }
    return ingestGrantRegistry.createGrantFromFiles(res.filePaths);
  });

  handleAuthorized(IPC_CHANNELS.MEMORY_PICK_INGEST_DIRECTORY, async () => {
    const parent = mainState.mainWindow || mainState.stageWindow || undefined;
    const res = await dialog.showOpenDialog(parent!, {
      title: "Select Companion Knowledge Folder",
      properties: ["openDirectory"],
    });
    if (res.canceled || !res.filePaths[0]) {
      return {
        canceled: true,
        files: [],
        skippedCount: 0,
        skippedReasons: {},
      };
    }
    return ingestGrantRegistry.createGrantFromDirectory(res.filePaths[0]);
  });

  handleAuthorized(IPC_CHANNELS.WORKSPACE_SHOW, (_event, tab?: string) => {
    showWorkspace(tab);
  });
  handleAuthorized(IPC_CHANNELS.WORKSPACE_HIDE, () => {
    hideWorkspace();
  });
  handleAuthorized(IPC_CHANNELS.WORKSPACE_TOGGLE, () => {
    toggleWorkspace();
  });

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_SYNC_THEME,
    (_event, theme: unknown) => {
      if (theme !== "light" && theme !== "dark") return;
      applyThemeToWorkspaceWindows(theme);
    },
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_GET_STATE,
    (): WorkspaceWindowState => ({ ...mainState.workspaceState }),
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_SYNC_STATE,
    (_event, partial: unknown): WorkspaceWindowState => {
      if (!partial || typeof partial !== "object") {
        throw new Error("Invalid workspace state payload");
      }
      return syncWorkspaceState(partial as Partial<WorkspaceWindowState>);
    },
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_SHOW_MENUBAR,
    (): WorkspaceWindowState => showMenubar(),
  );
  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_HIDE_MENUBAR,
    (): WorkspaceWindowState => hideMenubar(),
  );
  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_TOGGLE_MENUBAR,
    (_event, visible?: unknown): WorkspaceWindowState =>
      toggleMenubar(typeof visible === "boolean" ? visible : undefined),
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_SET_MENUBAR_COLLAPSED,
    (_event, collapsed: unknown): WorkspaceWindowState => {
      if (typeof collapsed !== "boolean") {
        throw new Error("Invalid collapsed flag");
      }
      return setMenubarCollapsed(collapsed);
    },
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_SET_MENUBAR_DOCK,
    (_event, dock: unknown): WorkspaceWindowState => {
      if (typeof dock !== "string" || !VALID_DOCKS.has(dock)) {
        throw new Error("Invalid menubar dock position");
      }
      return setMenubarDock(dock as MenubarDockPosition);
    },
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_DRAG_MENUBAR,
    (_event, input: unknown): WorkspaceWindowState => {
      if (!input || typeof input !== "object") {
        throw new Error("Invalid menubar drag payload");
      }
      const payload = input as Record<string, unknown>;
      if (
        !Number.isFinite(Number(payload.cursorX)) ||
        !Number.isFinite(Number(payload.cursorY)) ||
        !Number.isFinite(Number(payload.grabOffsetX)) ||
        !Number.isFinite(Number(payload.grabOffsetY))
      ) {
        throw new Error("Invalid drag coordinates");
      }
      return dragMenubar({
        cursorX: Number(payload.cursorX),
        cursorY: Number(payload.cursorY),
        grabOffsetX: Number(payload.grabOffsetX),
        grabOffsetY: Number(payload.grabOffsetY),
      });
    },
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_SHOW_PANEL,
    (_event, tab?: unknown): WorkspaceWindowState =>
      showPanel(typeof tab === "string" ? tab : undefined),
  );
  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_HIDE_PANEL,
    (): WorkspaceWindowState => hidePanel(),
  );
  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_TOGGLE_PANEL,
    (_event, visible?: unknown): WorkspaceWindowState =>
      togglePanel(typeof visible === "boolean" ? visible : undefined),
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_NAVIGATE_TAB,
    (_event, tab: unknown): WorkspaceWindowState => {
      if (typeof tab !== "string" || !tab.trim()) {
        throw new Error("Invalid tab identifier");
      }
      return navigateWorkspaceTab(tab.trim());
    },
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_RESET_LAYOUT,
    (): WorkspaceWindowState => resetWorkspaceLayout(),
  );

  handleAuthorized(IPC_CHANNELS.WORKSPACE_MINIMIZE_WINDOW, (event): void => {
    const senderWin = BrowserWindow.fromWebContents(event.sender);
    if (senderWin && !senderWin.isDestroyed()) {
      senderWin.minimize();
    }
  });

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_TOGGLE_MAXIMIZE_WINDOW,
    (event): void => {
      const senderWin = BrowserWindow.fromWebContents(event.sender);
      if (senderWin && !senderWin.isDestroyed()) {
        if (senderWin.isMaximized()) {
          senderWin.unmaximize();
        } else {
          senderWin.maximize();
        }
      }
    },
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_GET_WINDOW_BOUNDS,
    (event): WindowBounds => {
      const senderWin = BrowserWindow.fromWebContents(event.sender);
      if (senderWin && !senderWin.isDestroyed()) {
        const b = senderWin.getBounds();
        return { x: b.x, y: b.y, width: b.width, height: b.height };
      }
      return {
        x: mainState.workspaceBounds.x ?? 100,
        y: mainState.workspaceBounds.y ?? 100,
        width: mainState.workspaceBounds.width,
        height: mainState.workspaceBounds.height,
      };
    },
  );

  handleAuthorized(
    IPC_CHANNELS.WORKSPACE_SET_WINDOW_BOUNDS,
    (event, partial: Partial<WindowBounds>): WindowBounds => {
      const senderWin = BrowserWindow.fromWebContents(event.sender);
      if (!senderWin || senderWin.isDestroyed()) {
        throw new Error("Workspace window not found");
      }
      const isMenubar =
        mainState.menubarWindow !== null &&
        senderWin === mainState.menubarWindow;
      const cur = senderWin.getBounds();
      const minW = isMenubar ? 68 : 540;
      const maxW = isMenubar ? 320 : 3840;
      const minH = isMenubar ? 420 : 440;
      const maxH = 2160;
      const nextBounds: WindowBounds = {
        x: typeof partial.x === "number" ? Math.round(partial.x) : cur.x,
        y: typeof partial.y === "number" ? Math.round(partial.y) : cur.y,
        width: Math.max(
          minW,
          Math.min(
            maxW,
            typeof partial.width === "number"
              ? Math.round(partial.width)
              : cur.width,
          ),
        ),
        height: Math.max(
          minH,
          Math.min(
            maxH,
            typeof partial.height === "number"
              ? Math.round(partial.height)
              : cur.height,
          ),
        ),
      };
      senderWin.setBounds(nextBounds);
      updatePlatformGlassRegion(senderWin, WINDOW_GLASS_RADIUS_DIP);
      return nextBounds;
    },
  );
}
