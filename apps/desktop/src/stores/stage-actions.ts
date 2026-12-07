import type { AvatarConfig, WindowBounds } from "@vrm/platform-contracts";
import { getPlatformAPI } from "./platform.js";
import type { StoreActionContext } from "./store-types.js";

/** Creates Avatar Stage visibility, bounds, VRM selection, and sync actions. */
export function createStageActions(ctx: StoreActionContext) {
  const { state } = ctx;

  async function initStageSync() {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        state.stageStatus = await api.stage.getStatus();
        state.avatarConfig = await api.stage.getConfig();

        if (typeof api.stage.onStatusChanged === "function") {
          api.stage.onStatusChanged((status) => {
            Object.assign(state.stageStatus, status);
          });
        }

        if (typeof api.stage.onConfigChanged === "function") {
          api.stage.onConfigChanged((cfg) => {
            Object.assign(state.avatarConfig, cfg);
          });
        }
      }
    } catch (err: any) {
      state.stageError =
        err.message || "Failed to initialize stage synchronization";
    }
  }

  async function showStage() {
    state.stageLoading = true;
    state.stageError = null;
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.show();
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    } finally {
      state.stageLoading = false;
    }
  }

  async function hideStage() {
    state.stageLoading = true;
    state.stageError = null;
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.hide();
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    } finally {
      state.stageLoading = false;
    }
  }

  async function toggleStage() {
    if (state.stageStatus.stageVisible) {
      await hideStage();
    } else {
      await showStage();
    }
  }

  async function setStageClickThrough(enabled: boolean) {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.setClickThrough(enabled);
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    }
  }

  async function setStageAlwaysOnTop(enabled: boolean) {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.setAlwaysOnTop(enabled);
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    }
  }

  async function setStageAnimationPaused(paused: boolean) {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.setAnimationPaused(paused);
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    }
  }

  async function getStageBounds(): Promise<WindowBounds> {
    const api = getPlatformAPI();
    return (
      (await api.stage?.getBounds?.()) || {
        x: state.avatarConfig.stageX ?? 100,
        y: state.avatarConfig.stageY ?? 100,
        width: state.avatarConfig.stageWidth || 420,
        height: state.avatarConfig.stageHeight || 640,
      }
    );
  }

  async function setStageBounds(
    bounds: Partial<WindowBounds>,
  ): Promise<WindowBounds> {
    const api = getPlatformAPI();
    const result = (await api.stage?.setBounds?.(bounds)) || {
      x: bounds.x ?? state.avatarConfig.stageX ?? 100,
      y: bounds.y ?? state.avatarConfig.stageY ?? 100,
      width: bounds.width ?? state.avatarConfig.stageWidth ?? 420,
      height: bounds.height ?? state.avatarConfig.stageHeight ?? 640,
    };
    if (result.width) state.avatarConfig.stageWidth = result.width;
    if (result.height) state.avatarConfig.stageHeight = result.height;
    if (result.x !== undefined) state.avatarConfig.stageX = result.x;
    if (result.y !== undefined) state.avatarConfig.stageY = result.y;
    return result;
  }

  async function updateAvatarConfig(partial: Partial<AvatarConfig>) {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const updated = await api.stage.updateConfig(partial);
        Object.assign(state.avatarConfig, updated);
      } else {
        Object.assign(state.avatarConfig, partial);
      }
    } catch (err: any) {
      state.stageError = err.message;
    }
  }

  async function selectVrmFile(): Promise<string | null> {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.selectVrmFile();
        if (!res.canceled && res.filePath) {
          await updateAvatarConfig({
            avatarPath: res.filePath,
            avatarName: res.fileName || "Custom Avatar",
          });
          return res.filePath;
        }
      }
      return null;
    } catch (err: any) {
      state.stageError = err.message;
      return null;
    }
  }

  async function loadSampleVrm(): Promise<{
    success: boolean;
    filePath?: string;
    error?: string;
  }> {
    state.stageLoading = true;
    state.stageError = null;
    try {
      const api = getPlatformAPI();
      if (!api.stage?.ensureSampleVrm) {
        throw new Error("Sample VRM downloader unavailable");
      }
      const res = await api.stage.ensureSampleVrm();
      if (!res.success || !res.filePath) {
        throw new Error(res.error || "Failed to download sample VRM");
      }

      if (state.isGuest) {
        state.avatarConfig.avatarPath = res.filePath;
        state.avatarConfig.avatarName = res.fileName || "AvatarSample_B.vrm";
        state.stageStatus.avatarLoaded = true;
        state.stageStatus.currentAvatarName =
          res.fileName || "AvatarSample_B.vrm";
        if (api.stage.updateConfig) {
          await api.stage.updateConfig({
            avatarPath: res.filePath,
            avatarName: res.fileName,
          });
        }
      } else {
        await updateAvatarConfig({
          avatarPath: res.filePath,
          avatarName: res.fileName || "AvatarSample_B.vrm",
        });
      }
      return { success: true, filePath: res.filePath };
    } catch (err: any) {
      const errMsg = err?.message || "Failed to load sample VRM";
      state.stageError = errMsg;
      return { success: false, error: errMsg };
    } finally {
      state.stageLoading = false;
    }
  }

  return {
    initStageSync,
    showStage,
    hideStage,
    toggleStage,
    setStageClickThrough,
    setStageAlwaysOnTop,
    setStageAnimationPaused,
    getStageBounds,
    setStageBounds,
    updateAvatarConfig,
    selectVrmFile,
    loadSampleVrm,
  };
}
