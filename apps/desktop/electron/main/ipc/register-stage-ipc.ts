import { app, dialog, screen } from "electron";
import fs from "node:fs/promises";
import { basename, join } from "node:path";
import {
  IPC_CHANNELS,
  type AvatarConfig,
  type AvatarOrientationMode,
  type BlinkDiagnostic,
  type StageStatus,
  type WindowBounds,
} from "@vrm/platform-contracts";
import { validateWindowBounds } from "../bounds.js";
import { isGuestPreviewAllowed } from "../guest-preview.js";
import type { AuthorizedIpcRegister } from "../ipc-handlers.js";
import {
  MAIN_DIRNAME,
  broadcastStageConfig,
  broadcastStageStatus,
  getAvatarStorageKey,
  mainState,
  savePersistedConfig,
} from "../main-state.js";
import { ensureSampleVrm, getSampleVrmPath } from "../sample-vrm.js";
import {
  hideStage,
  setAlwaysOnTop,
  setAnimationPaused,
  setClickThrough,
  showStage,
  toggleStage,
} from "../window-actions.js";

function applySavedAvatarOverrides(avatarPath: string): void {
  const key = getAvatarStorageKey(avatarPath);
  const saved = mainState.avatarOverrides[key];
  if (saved) {
    mainState.avatarConfig.orientationMode = saved.orientationMode ?? "auto";
    mainState.avatarConfig.rotationY = saved.rotationY ?? 0;
    mainState.avatarConfig.scale = saved.scale ?? 1.0;
  } else {
    mainState.avatarConfig.orientationMode = "auto";
    mainState.avatarConfig.rotationY = 0;
    mainState.avatarConfig.scale = 1.0;
  }
}

export function registerStageIpcHandlers(
  handleAuthorized: AuthorizedIpcRegister,
): void {
  handleAuthorized(IPC_CHANNELS.STAGE_GET_STATUS, (): StageStatus => ({
    ...mainState.stageStatus,
  }));

  handleAuthorized(IPC_CHANNELS.STAGE_GET_CONFIG, (): AvatarConfig => ({
    ...mainState.avatarConfig,
  }));

  handleAuthorized(IPC_CHANNELS.STAGE_GET_BOUNDS, (): WindowBounds => {
    const sw = mainState.stageWindow;
    if (sw && !sw.isDestroyed()) {
      const b = sw.getBounds();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    return {
      x: mainState.avatarConfig.stageX ?? 100,
      y: mainState.avatarConfig.stageY ?? 100,
      width: mainState.avatarConfig.stageWidth || 420,
      height: mainState.avatarConfig.stageHeight || 640,
    };
  });

  handleAuthorized(
    IPC_CHANNELS.STAGE_SET_BOUNDS,
    async (_event, newBounds: Partial<WindowBounds>): Promise<WindowBounds> => {
      if (!newBounds || typeof newBounds !== "object") {
        throw new Error("Invalid bounds payload");
      }
      const sw = mainState.stageWindow;
      if (!sw || sw.isDestroyed()) {
        throw new Error("Stage window is not available");
      }

      const cur = sw.getBounds();
      let targetX = newBounds.x !== undefined ? Number(newBounds.x) : cur.x;
      let targetY = newBounds.y !== undefined ? Number(newBounds.y) : cur.y;
      let targetW =
        newBounds.width !== undefined ? Number(newBounds.width) : cur.width;
      let targetH =
        newBounds.height !== undefined ? Number(newBounds.height) : cur.height;

      if (
        !Number.isFinite(targetX) ||
        !Number.isFinite(targetY) ||
        !Number.isFinite(targetW) ||
        !Number.isFinite(targetH)
      ) {
        throw new Error(
          "Bounds coordinates and dimensions must be finite numbers",
        );
      }

      targetW = Math.max(240, Math.min(3840, Math.round(targetW)));
      targetH = Math.max(320, Math.min(2160, Math.round(targetH)));
      targetX = Math.round(targetX);
      targetY = Math.round(targetY);

      const displays = screen.getAllDisplays().map((d) => ({
        bounds: d.bounds,
        workArea: d.workArea,
      }));
      const validated = validateWindowBounds(
        { x: targetX, y: targetY, width: targetW, height: targetH },
        displays,
      );

      sw.setBounds({
        x: validated.x,
        y: validated.y,
        width: validated.width,
        height: validated.height,
      });

      mainState.avatarConfig.stageX = validated.x;
      mainState.avatarConfig.stageY = validated.y;
      mainState.avatarConfig.stageWidth = validated.width;
      mainState.avatarConfig.stageHeight = validated.height;

      await savePersistedConfig();
      return {
        x: validated.x,
        y: validated.y,
        width: validated.width,
        height: validated.height,
      };
    },
  );

  handleAuthorized(IPC_CHANNELS.STAGE_SHOW, (): StageStatus => showStage());
  handleAuthorized(IPC_CHANNELS.STAGE_HIDE, (): StageStatus => hideStage());
  handleAuthorized(IPC_CHANNELS.STAGE_TOGGLE, (): StageStatus => toggleStage());

  handleAuthorized(
    IPC_CHANNELS.STAGE_SET_CLICKTHROUGH,
    (_event, enabled: boolean): StageStatus => setClickThrough(enabled),
  );

  handleAuthorized(
    IPC_CHANNELS.STAGE_SET_IGNORE_MOUSE_EVENTS,
    (_event, ignore: boolean, forward = true): void => {
      if (mainState.stageWindow && !mainState.stageWindow.isDestroyed()) {
        mainState.stageWindow.setIgnoreMouseEvents(Boolean(ignore), {
          forward: Boolean(forward),
        });
      }
    },
  );

  handleAuthorized(
    IPC_CHANNELS.STAGE_SET_ALWAYSONTOP,
    (_event, enabled: boolean): StageStatus => setAlwaysOnTop(enabled),
  );

  handleAuthorized(
    IPC_CHANNELS.STAGE_SET_ANIMATION_PAUSED,
    (_event, paused: boolean): StageStatus => setAnimationPaused(paused),
  );

  handleAuthorized(
    IPC_CHANNELS.STAGE_UPDATE_CONFIG,
    async (_event, partial: Partial<AvatarConfig>): Promise<AvatarConfig> => {
      if (
        partial.avatarPath &&
        partial.avatarPath !== mainState.avatarConfig.avatarPath
      ) {
        applySavedAvatarOverrides(partial.avatarPath);
      }

      Object.assign(mainState.avatarConfig, partial);

      if (mainState.avatarConfig.avatarPath) {
        const key = getAvatarStorageKey(mainState.avatarConfig.avatarPath);
        const existing = mainState.avatarOverrides[key] || {};
        if (partial.orientationMode !== undefined) {
          existing.orientationMode = partial.orientationMode;
        }
        if (partial.rotationY !== undefined) {
          existing.rotationY = partial.rotationY;
        }
        if (partial.scale !== undefined) {
          existing.scale = partial.scale;
        }
        mainState.avatarOverrides[key] = existing;
      }

      if (partial.alwaysOnTop !== undefined) {
        setAlwaysOnTop(partial.alwaysOnTop);
      }
      if (partial.clickThrough !== undefined) {
        setClickThrough(partial.clickThrough);
      }
      if (partial.animationPaused !== undefined) {
        setAnimationPaused(partial.animationPaused);
      }
      if (
        (partial.stageWidth !== undefined ||
          partial.stageHeight !== undefined ||
          partial.stageX !== undefined ||
          partial.stageY !== undefined) &&
        mainState.stageWindow &&
        !mainState.stageWindow.isDestroyed()
      ) {
        const cur = mainState.stageWindow.getBounds();
        mainState.stageWindow.setBounds({
          x: Math.round(partial.stageX ?? cur.x),
          y: Math.round(partial.stageY ?? cur.y),
          width: Math.max(
            240,
            Math.min(3840, Math.round(partial.stageWidth ?? cur.width)),
          ),
          height: Math.max(
            320,
            Math.min(2160, Math.round(partial.stageHeight ?? cur.height)),
          ),
        });
      }

      await savePersistedConfig();
      broadcastStageConfig();
      return { ...mainState.avatarConfig };
    },
  );

  handleAuthorized(IPC_CHANNELS.STAGE_SELECT_VRM_FILE, async () => {
    const parent = mainState.mainWindow || mainState.stageWindow || undefined;
    const res = await dialog.showOpenDialog(parent!, {
      title: "Select VRM Avatar File",
      filters: [{ name: "VRM 3D Avatar (*.vrm)", extensions: ["vrm"] }],
      properties: ["openFile"],
    });

    if (res.canceled || !res.filePaths[0]) {
      return { canceled: true };
    }

    const filePath = res.filePaths[0];
    const fileName = basename(filePath);
    applySavedAvatarOverrides(filePath);

    mainState.avatarConfig.avatarPath = filePath;
    mainState.avatarConfig.avatarName = fileName;
    mainState.stageStatus.avatarLoaded = true;
    mainState.stageStatus.currentAvatarName = fileName;
    mainState.stageStatus.orientationMode =
      mainState.avatarConfig.orientationMode;
    await savePersistedConfig();
    broadcastStageConfig();
    broadcastStageStatus();

    return { canceled: false, filePath, fileName };
  });

  handleAuthorized(
    IPC_CHANNELS.STAGE_REPORT_MODEL_STATUS,
    async (
      _event,
      status: {
        avatarLoaded: boolean;
        currentAvatarName?: string;
        vrmVersion?: string;
        orientationMode?: AvatarOrientationMode;
      },
    ) => {
      mainState.stageStatus.avatarLoaded = status.avatarLoaded;
      if (status.currentAvatarName) {
        mainState.stageStatus.currentAvatarName = status.currentAvatarName;
      }
      if (status.vrmVersion) {
        mainState.stageStatus.vrmVersion = status.vrmVersion;
      }
      if (status.orientationMode) {
        mainState.stageStatus.orientationMode = status.orientationMode;
      }
      broadcastStageStatus();
    },
  );

  handleAuthorized(
    IPC_CHANNELS.STAGE_LOAD_VRM_BUFFER,
    async (_event, customPath?: string) => {
      let targetPath = customPath || mainState.avatarConfig.avatarPath;
      if (
        !targetPath &&
        isGuestPreviewAllowed(
          app.isPackaged,
          process.env["YCW_ENABLE_GUEST_PREVIEW"],
        )
      ) {
        const sample = await ensureSampleVrm();
        if (sample.success && sample.filePath) {
          targetPath = sample.filePath;
        }
      }
      if (!targetPath) {
        throw new Error(
          "No avatar file specified and sample model unavailable",
        );
      }

      const buffer = await fs.readFile(targetPath);
      return {
        data: buffer.buffer.slice(
          buffer.byteOffset,
          buffer.byteOffset + buffer.byteLength,
        ),
        name: basename(targetPath),
      };
    },
  );

  handleAuthorized(IPC_CHANNELS.STAGE_LOAD_DEFAULT_VRM, async () => {
    const candidates = [
      process.resourcesPath
        ? join(process.resourcesPath, "sample-vrm", "AvatarSample_B.vrm")
        : "",
      join(MAIN_DIRNAME, "../../assets/sample-vrm/AvatarSample_B.vrm"),
      join(process.cwd(), "assets", "sample-vrm", "AvatarSample_B.vrm"),
      join(
        process.cwd(),
        "apps",
        "desktop",
        "assets",
        "sample-vrm",
        "AvatarSample_B.vrm",
      ),
      getSampleVrmPath(),
    ].filter(Boolean);

    const maxBytes = 35 * 1024 * 1024;
    for (const candidate of candidates) {
      try {
        const stat = await fs.stat(candidate);
        if (stat.isFile() && stat.size > 1024 && stat.size <= maxBytes) {
          const buffer = await fs.readFile(candidate);
          return {
            data: buffer.buffer.slice(
              buffer.byteOffset,
              buffer.byteOffset + buffer.byteLength,
            ),
            name: basename(candidate),
          };
        }
      } catch {
        // Candidate path unavailable on disk; probe next fallback
      }
    }

    throw new Error("Bundled default VRM model is not available on disk");
  });

  handleAuthorized(
    IPC_CHANNELS.STAGE_ENSURE_SAMPLE_VRM,
    async () => await ensureSampleVrm(),
  );

  handleAuthorized(IPC_CHANNELS.STAGE_TRIGGER_TEST_BLINK, async () => {
    const sw = mainState.stageWindow;
    if (sw && !sw.isDestroyed()) {
      sw.webContents.send(IPC_CHANNELS.STAGE_TRIGGER_TEST_BLINK);
      return { success: true };
    }
    return { success: false, error: "Avatar Stage window is not active" };
  });

  handleAuthorized(
    IPC_CHANNELS.STAGE_GET_BLINK_DIAGNOSTIC,
    (): BlinkDiagnostic | null => mainState.stageStatus.blinkDiagnostic || null,
  );
}
