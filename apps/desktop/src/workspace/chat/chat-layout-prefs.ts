export type ChatModuleId = "conversations" | "chat" | "sandbox";

export interface ChatLayoutPreferences {
  moduleOrder: ChatModuleId[];
  centerCodeOnArtifact: boolean;
  autoOpenCodePane: boolean;
  showConversationPreviews: boolean;
  compactMode: boolean;
  sidebarWidth: number;
  sandboxWidth: number;
}

export const CHAT_LAYOUT_STORAGE_KEY = "ycw-chat-layout-prefs";

export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 440;
export const SIDEBAR_DEFAULT_WIDTH = 248;

export const SANDBOX_MIN_WIDTH = 280;
export const SANDBOX_MAX_WIDTH = 1400;
export const SANDBOX_DEFAULT_WIDTH = 420;

export const DEFAULT_CHAT_MODULE_ORDER: readonly ChatModuleId[] = [
  "conversations",
  "chat",
  "sandbox",
];

export const DEFAULT_CHAT_LAYOUT_PREFS: ChatLayoutPreferences = {
  moduleOrder: ["conversations", "chat", "sandbox"],
  centerCodeOnArtifact: false,
  autoOpenCodePane: true,
  showConversationPreviews: true,
  compactMode: false,
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  sandboxWidth: SANDBOX_DEFAULT_WIDTH,
};

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.round(
    Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, width)),
  );
}

export function clampSandboxWidth(width: number): number {
  if (!Number.isFinite(width)) return SANDBOX_DEFAULT_WIDTH;
  return Math.round(
    Math.max(SANDBOX_MIN_WIDTH, Math.min(SANDBOX_MAX_WIDTH, width)),
  );
}

export function normalizeModuleOrder(raw: unknown): ChatModuleId[] {
  const valid = new Set<ChatModuleId>(DEFAULT_CHAT_MODULE_ORDER);
  const out: ChatModuleId[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (
        typeof item === "string" &&
        valid.has(item as ChatModuleId) &&
        !out.includes(item as ChatModuleId)
      ) {
        out.push(item as ChatModuleId);
      }
    }
  }
  for (const fallback of DEFAULT_CHAT_MODULE_ORDER) {
    if (!out.includes(fallback)) {
      out.push(fallback);
    }
  }
  return out;
}

export function sanitizeChatLayoutPrefs(raw: unknown): ChatLayoutPreferences {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_CHAT_LAYOUT_PREFS,
      moduleOrder: [...DEFAULT_CHAT_LAYOUT_PREFS.moduleOrder],
    };
  }
  const rec = raw as Record<string, unknown>;
  return {
    moduleOrder: normalizeModuleOrder(rec.moduleOrder),
    centerCodeOnArtifact:
      typeof rec.centerCodeOnArtifact === "boolean"
        ? rec.centerCodeOnArtifact
        : DEFAULT_CHAT_LAYOUT_PREFS.centerCodeOnArtifact,
    autoOpenCodePane:
      typeof rec.autoOpenCodePane === "boolean"
        ? rec.autoOpenCodePane
        : DEFAULT_CHAT_LAYOUT_PREFS.autoOpenCodePane,
    showConversationPreviews:
      typeof rec.showConversationPreviews === "boolean"
        ? rec.showConversationPreviews
        : DEFAULT_CHAT_LAYOUT_PREFS.showConversationPreviews,
    compactMode:
      typeof rec.compactMode === "boolean"
        ? rec.compactMode
        : DEFAULT_CHAT_LAYOUT_PREFS.compactMode,
    sidebarWidth: clampSidebarWidth(Number(rec.sidebarWidth)),
    sandboxWidth: clampSandboxWidth(Number(rec.sandboxWidth)),
  };
}

export function loadChatLayoutPrefs(): ChatLayoutPreferences {
  if (typeof localStorage === "undefined") {
    return sanitizeChatLayoutPrefs(null);
  }
  try {
    const raw = localStorage.getItem(CHAT_LAYOUT_STORAGE_KEY);
    if (!raw) return sanitizeChatLayoutPrefs(null);
    return sanitizeChatLayoutPrefs(JSON.parse(raw));
  } catch {
    return sanitizeChatLayoutPrefs(null);
  }
}

export function saveChatLayoutPrefs(prefs: ChatLayoutPreferences): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      CHAT_LAYOUT_STORAGE_KEY,
      JSON.stringify(sanitizeChatLayoutPrefs(prefs)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Resolves effective visual slot order of the 3 Chat Panel modules.
 * When `centerCodeOnArtifact` is enabled and a code artifact is open,
 * `"sandbox"` is automatically placed in the center slot while preserving
 * the relative side of `"conversations"` and `"chat"`.
 */
export function computeEffectiveModuleOrder(
  prefs: ChatLayoutPreferences,
  hasActiveSandbox: boolean,
): ChatModuleId[] {
  const base = normalizeModuleOrder(prefs.moduleOrder);
  if (!hasActiveSandbox || !prefs.centerCodeOnArtifact) {
    return base;
  }
  const others = base.filter((id) => id !== "sandbox");
  return [others[0]!, "sandbox", others[1]!];
}

export function moveChatModule(
  order: readonly ChatModuleId[],
  moduleId: ChatModuleId,
  direction: -1 | 1,
): ChatModuleId[] {
  const next = normalizeModuleOrder(order);
  const idx = next.indexOf(moduleId);
  if (idx === -1) return next;
  const targetIdx = idx + direction;
  if (targetIdx < 0 || targetIdx >= next.length) return next;
  const swapped = next[targetIdx]!;
  next[targetIdx] = moduleId;
  next[idx] = swapped;
  return next;
}

export function reorderChatModuleTo(
  order: readonly ChatModuleId[],
  sourceId: ChatModuleId,
  targetId: ChatModuleId,
): ChatModuleId[] {
  if (sourceId === targetId) return normalizeModuleOrder(order);
  const next = normalizeModuleOrder(order);
  const fromIdx = next.indexOf(sourceId);
  const toIdx = next.indexOf(targetId);
  if (fromIdx === -1 || toIdx === -1) return next;
  next.splice(fromIdx, 1);
  next.splice(toIdx, 0, sourceId);
  return next;
}
