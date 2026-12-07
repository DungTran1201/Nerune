import { computed, onUnmounted, ref, type Ref } from "vue";
import {
  clampSandboxWidth,
  clampSidebarWidth,
  computeEffectiveModuleOrder,
  DEFAULT_CHAT_LAYOUT_PREFS,
  loadChatLayoutPrefs,
  saveChatLayoutPrefs,
  sanitizeChatLayoutPrefs,
  type ChatLayoutPreferences,
  type ChatModuleId,
} from "./chat-layout-prefs.js";
import type { CodeArtifactBlock } from "./code-artifact-parser.js";

/** Manages Chat workspace module ordering, preferences, and drag-resize handles. */
export function useChatLayoutState(
  activeCodeArtifact: Ref<CodeArtifactBlock | null>,
) {
  const layoutPrefs = ref<ChatLayoutPreferences>(loadChatLayoutPrefs());
  const activeResizeTarget = ref<"sidebar" | "sandbox" | null>(null);
  let resizeStartX = 0;
  let resizeStartWidth = 0;
  let resizeDirection = 1;

  const effectiveModuleOrder = computed(() =>
    computeEffectiveModuleOrder(
      layoutPrefs.value,
      activeCodeArtifact.value !== null,
    ),
  );

  function moduleOrderIndex(id: ChatModuleId): number {
    const idx = effectiveModuleOrder.value.indexOf(id);
    return idx === -1 ? 0 : idx;
  }

  const isSandboxCentered = computed(
    () =>
      activeCodeArtifact.value !== null && moduleOrderIndex("sandbox") === 1,
  );

  const sidebarResizerSide = computed<"left" | "right">(() => {
    const convIdx = moduleOrderIndex("conversations");
    if (activeCodeArtifact.value === null) {
      return convIdx > moduleOrderIndex("chat") ? "left" : "right";
    }
    return convIdx === effectiveModuleOrder.value.length - 1 ? "left" : "right";
  });

  const sandboxResizerSide = computed<"left" | "right" | "both">(() => {
    const idx = moduleOrderIndex("sandbox");
    if (idx === 0) return "right";
    if (idx === 1) return "both";
    return "left";
  });

  function updateLayoutPrefs(patch: Partial<ChatLayoutPreferences>): void {
    const next = sanitizeChatLayoutPrefs({
      ...layoutPrefs.value,
      ...patch,
    });
    layoutPrefs.value = next;
    saveChatLayoutPrefs(next);
  }

  function resetLayoutPrefs(): void {
    const next = sanitizeChatLayoutPrefs(DEFAULT_CHAT_LAYOUT_PREFS);
    layoutPrefs.value = next;
    saveChatLayoutPrefs(next);
  }

  function handleResizeMouseMove(event: MouseEvent): void {
    if (!activeResizeTarget.value) return;
    const deltaX = (event.clientX - resizeStartX) * resizeDirection;
    if (activeResizeTarget.value === "sidebar") {
      layoutPrefs.value.sidebarWidth = clampSidebarWidth(
        resizeStartWidth + deltaX,
      );
    } else {
      layoutPrefs.value.sandboxWidth = clampSandboxWidth(
        resizeStartWidth + deltaX,
      );
    }
  }

  function stopActiveResize(): void {
    if (activeResizeTarget.value) {
      activeResizeTarget.value = null;
      saveChatLayoutPrefs(layoutPrefs.value);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("mousemove", handleResizeMouseMove);
      window.removeEventListener("mouseup", stopActiveResize);
    }
  }

  function startSidebarResize(event: MouseEvent): void {
    stopActiveResize();
    activeResizeTarget.value = "sidebar";
    resizeStartX = event.clientX;
    resizeStartWidth = layoutPrefs.value.sidebarWidth;
    resizeDirection = sidebarResizerSide.value === "left" ? -1 : 1;
    if (typeof window !== "undefined") {
      window.addEventListener("mousemove", handleResizeMouseMove);
      window.addEventListener("mouseup", stopActiveResize);
    }
  }

  function startSandboxResize(event: MouseEvent, side: "left" | "right"): void {
    stopActiveResize();
    activeResizeTarget.value = "sandbox";
    resizeStartX = event.clientX;
    resizeStartWidth = layoutPrefs.value.sandboxWidth;
    resizeDirection = side === "right" ? 1 : -1;
    if (typeof window !== "undefined") {
      window.addEventListener("mousemove", handleResizeMouseMove);
      window.addEventListener("mouseup", stopActiveResize);
    }
  }

  function stepSidebarWidth(deltaPx: number): void {
    updateLayoutPrefs({
      sidebarWidth: clampSidebarWidth(layoutPrefs.value.sidebarWidth + deltaPx),
    });
  }

  function stepSandboxWidth(deltaPx: number): void {
    updateLayoutPrefs({
      sandboxWidth: clampSandboxWidth(layoutPrefs.value.sandboxWidth + deltaPx),
    });
  }

  onUnmounted(() => {
    stopActiveResize();
  });

  return {
    layoutPrefs,
    activeResizeTarget,
    effectiveModuleOrder,
    moduleOrderIndex,
    isSandboxCentered,
    sidebarResizerSide,
    sandboxResizerSide,
    updateLayoutPrefs,
    resetLayoutPrefs,
    startSidebarResize,
    startSandboxResize,
    stopActiveResize,
    stepSidebarWidth,
    stepSandboxWidth,
  };
}
