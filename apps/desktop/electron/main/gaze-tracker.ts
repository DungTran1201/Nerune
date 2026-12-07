import { screen } from "electron";
import { IPC_CHANNELS, type GazeData } from "@vrm/platform-contracts";
import { mainState } from "./main-state.js";

let cursorTrackingTimer: NodeJS.Timeout | null = null;

/**
 * Polls OS cursor coordinates at 30Hz while the Avatar Stage is visible and
 * forwards normalized stage-relative gaze coordinates to the Stage renderer.
 */
export function startCursorTracking(): void {
  if (cursorTrackingTimer) return;

  cursorTrackingTimer = setInterval(() => {
    const stageWindow = mainState.stageWindow;
    if (!stageWindow || stageWindow.isDestroyed() || !stageWindow.isVisible()) {
      return;
    }
    if (mainState.avatarConfig.lookAtEnabled === false) {
      return;
    }

    try {
      const cursor = screen.getCursorScreenPoint();
      const bounds = stageWindow.getBounds();

      const halfW = Math.max(bounds.width / 2, 1);
      const halfH = Math.max(bounds.height / 2, 1);
      const centerX = bounds.x + halfW;
      const centerY = bounds.y + halfH;

      const relX = (cursor.x - centerX) / halfW;
      const relY = (cursor.y - centerY) / halfH;

      const isInsideStage =
        cursor.x >= bounds.x &&
        cursor.x <= bounds.x + bounds.width &&
        cursor.y >= bounds.y &&
        cursor.y <= bounds.y + bounds.height;

      const gazeData: GazeData = {
        screenX: cursor.x,
        screenY: cursor.y,
        relX,
        relY,
        stageX: cursor.x - bounds.x,
        stageY: cursor.y - bounds.y,
        stageWidth: bounds.width,
        stageHeight: bounds.height,
        normalizedX: Math.max(-4, Math.min(4, relX)),
        normalizedY: Math.max(-4, Math.min(4, relY)),
        isInsideStage,
        timestamp: Date.now(),
      };

      stageWindow.webContents.send(IPC_CHANNELS.STAGE_CURSOR_MOVE, gazeData);
    } catch {
      // Window may be closing mid-interval
    }
  }, 33);
}

export function stopCursorTracking(): void {
  if (cursorTrackingTimer) {
    clearInterval(cursorTrackingTimer);
    cursorTrackingTimer = null;
  }
}
