export const APP_METADATA = {
  name: "YourCustomWaifu — Desktop AI Companion",
  shortName: "YourCustomWaifu",
  version: "0.4.0",
  description:
    "Desktop-First Personal AI Companion with Independent Transparent VRM Avatar Stage",
  repositoryUrl: "https://github.com/DungTran1201/YourCustomWaifu",
  author: "Operation Dev",
  license: "MIT",
} as const;

export const PASSWORD_POLICY = {
  minLength: 8,
  maxLength: 128,
} as const;

export const DEFAULT_SETTINGS = {
  theme: "light" as const,
  telemetryEnabled: false,
  logLevel: "info" as const,
};

export const DEFAULT_AVATAR_CONFIG = {
  avatarPath: null as string | null,
  avatarName: "Default Holographic Avatar",
  scale: 1.0,
  stageWidth: 420,
  stageHeight: 640,
  stageX: undefined as number | undefined,
  stageY: undefined as number | undefined,
  alwaysOnTop: true,
  clickThrough: false,
  animationPaused: false,
  showStageOnStartup: false,
  currentAnimation: "idle",
  lookAtEnabled: true,
  lookAtMode: "head_and_eyes" as const,
  lookAtIntensity: 1.0,
  rotationY: 0,
  orientationMode: "auto" as const,
  autoBlinkEnabled: true,
  customBlinkExpression: undefined as string | undefined,
};

export const DEFAULT_WORKSPACE_BOUNDS = {
  width: 920,
  height: 740,
  x: undefined as number | undefined,
  y: undefined as number | undefined,
  isMaximized: false,
};

export const DEFAULT_MENUBAR_BOUNDS = {
  width: 228,
  height: 740,
  x: undefined as number | undefined,
  y: undefined as number | undefined,
};

export const MENUBAR_EXPANDED_WIDTH = 228;
export const MENUBAR_COLLAPSED_WIDTH = 76;

export const INITIAL_STAGE_STATUS = {
  stageVisible: false,
  stageReady: false,
  avatarLoaded: false,
  currentAvatarName: null as string | null,
  vrmVersion: null as string | null,
  orientationMode: "auto" as const,
  loading: false,
  error: null as string | null,
  animationPaused: false,
  clickThrough: false,
  alwaysOnTop: true,
};
