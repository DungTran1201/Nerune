import { screen, type BrowserWindow } from "electron";
import { IPC_CHANNELS, type GazeData } from "@vrm/platform-contracts";

/**
 * Coordinates the 30Hz global cursor gaze tracker for the independent Avatar Stage window.
 */
export class StageGazeTracker {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly getStageWindow: () => BrowserWindow | null,
    private readonly isLookAtEnabled: () => boolean,
  ) {}

  public start(): void {
    if (this.timer) return;

    this.timer = setInterval(() => {
      const stageWindow = this.getStageWindow();
      if (
        !stageWindow ||
        stageWindow.isDestroyed() ||
        !stageWindow.isVisible()
      ) {
        return;
      }
      if (!this.isLookAtEnabled()) {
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
        // Ignored if window is in the middle of closing
      }
    }, 33);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
