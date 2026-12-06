<script setup lang="ts">
import { ref, computed, nextTick } from "vue";
import type { ConversationSummary } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import {
  DEFAULT_CHAT_LAYOUT_PREFS,
  moveChatModule,
  reorderChatModuleTo,
  type ChatLayoutPreferences,
  type ChatModuleId,
} from "../chat/chat-layout-prefs.js";

const props = withDefaults(
  defineProps<{
    conversations: ConversationSummary[];
    activeConversationId: string | null;
    open: boolean;
    layoutPrefs?: ChatLayoutPreferences;
    resizerSide?: "left" | "right";
    widthPx?: number;
    moduleOrderIndex?: number;
  }>(),
  {
    layoutPrefs: () => ({
      ...DEFAULT_CHAT_LAYOUT_PREFS,
      moduleOrder: [...DEFAULT_CHAT_LAYOUT_PREFS.moduleOrder],
    }),
    resizerSide: "right",
    widthPx: 248,
    moduleOrderIndex: 0,
  },
);

const emit = defineEmits<{
  (e: "new-conversation"): void;
  (e: "select-conversation", id: string): void;
  (e: "rename-conversation", id: string, title: string): void;
  (e: "toggle-pin", id: string): void;
  (e: "delete-conversation", id: string): void;
  (e: "close"): void;
  (e: "update-layout-prefs", patch: Partial<ChatLayoutPreferences>): void;
  (e: "reset-layout-prefs"): void;
  (e: "resize-start", event: MouseEvent): void;
  (e: "resize-reset"): void;
  (e: "resize-step", deltaPx: number): void;
}>();

const searchQuery = ref("");
const editingId = ref<string | null>(null);
const editingTitle = ref("");
const confirmingDeleteId = ref<string | null>(null);
const renameInputRef = ref<HTMLInputElement | null>(null);
const isDisplaySettingsOpen = ref(false);
const draggingModuleId = ref<ChatModuleId | null>(null);

const MODULE_LABELS: Record<ChatModuleId, { label: string; icon: string }> = {
  conversations: { label: "Conversations", icon: "sidebar" },
  chat: { label: "Chat Stream", icon: "chat" },
  sandbox: { label: "Code Runner", icon: "code" },
};

const activeLayoutBadge = computed(() => {
  if (props.layoutPrefs.centerCodeOnArtifact) return "Code Center";
  const isDefaultOrder =
    props.layoutPrefs.moduleOrder.join(",") ===
    DEFAULT_CHAT_LAYOUT_PREFS.moduleOrder.join(",");
  return isDefaultOrder ? "Standard" : "Custom";
});

function toggleDisplaySettings(): void {
  isDisplaySettingsOpen.value = !isDisplaySettingsOpen.value;
}

function updatePref<K extends keyof ChatLayoutPreferences>(
  key: K,
  value: ChatLayoutPreferences[K],
): void {
  emit("update-layout-prefs", { [key]: value });
}

function applyPreset(preset: "standard" | "code-center"): void {
  if (preset === "code-center") {
    emit("update-layout-prefs", {
      moduleOrder: ["conversations", "sandbox", "chat"],
      centerCodeOnArtifact: true,
      autoOpenCodePane: true,
    });
    return;
  }
  emit("update-layout-prefs", {
    moduleOrder: ["conversations", "chat", "sandbox"],
    centerCodeOnArtifact: false,
  });
}

function stepModule(moduleId: ChatModuleId, direction: -1 | 1): void {
  const nextOrder = moveChatModule(
    props.layoutPrefs.moduleOrder,
    moduleId,
    direction,
  );
  emit("update-layout-prefs", { moduleOrder: nextOrder });
}

function handleModuleDragStart(moduleId: ChatModuleId, event: DragEvent): void {
  draggingModuleId.value = moduleId;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", moduleId);
  }
}

function handleModuleDrop(targetId: ChatModuleId): void {
  const sourceId = draggingModuleId.value;
  draggingModuleId.value = null;
  if (!sourceId || sourceId === targetId) return;
  const nextOrder = reorderChatModuleTo(
    props.layoutPrefs.moduleOrder,
    sourceId,
    targetId,
  );
  emit("update-layout-prefs", { moduleOrder: nextOrder });
}

function handleResizerKeydown(event: KeyboardEvent): void {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  const step = event.shiftKey ? 24 : 12;
  const sign = event.key === "ArrowRight" ? 1 : -1;
  emit(
    "resize-step",
    props.resizerSide === "left" ? -sign * step : sign * step,
  );
}

const filteredConversations = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const sorted = [...props.conversations].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
  if (!q) return sorted;
  return sorted.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      (c.lastMessagePreview || "").toLowerCase().includes(q),
  );
});

const pinnedConversations = computed(() =>
  filteredConversations.value.filter((c) => c.isPinned),
);

const regularConversations = computed(() =>
  filteredConversations.value.filter((c) => !c.isPinned),
);

function startRename(conv: ConversationSummary) {
  confirmingDeleteId.value = null;
  editingId.value = conv.id;
  editingTitle.value = conv.title;
  nextTick(() => {
    const el = Array.isArray(renameInputRef.value)
      ? renameInputRef.value[0]
      : renameInputRef.value;
    el?.focus();
    el?.select();
  });
}

function commitRename(id: string) {
  if (editingId.value !== id) return;
  const clean = editingTitle.value.trim();
  editingId.value = null;
  if (clean) {
    emit("rename-conversation", id, clean);
  }
}

function cancelRename() {
  editingId.value = null;
}

function requestDelete(id: string) {
  editingId.value = null;
  confirmingDeleteId.value = confirmingDeleteId.value === id ? null : id;
}

function confirmDelete(id: string) {
  confirmingDeleteId.value = null;
  emit("delete-conversation", id);
}

function formatRelativeTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}
</script>

<template>
  <aside
    v-if="open"
    id="chat-conversation-sidebar"
    class="conv-sidebar"
    :class="[
      `resizer-${resizerSide}`,
      { 'is-compact-list': !layoutPrefs.showConversationPreviews },
    ]"
    :style="{
      width: `${widthPx}px`,
      order: moduleOrderIndex,
    }"
    aria-label="Conversation Manager"
  >
    <div
      id="chat-sidebar-resizer"
      class="pane-resizer"
      :class="`edge-${resizerSide}`"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize conversations sidebar"
      tabindex="0"
      title="Drag to resize Conversations panel (double-click to reset)"
      @mousedown.prevent="emit('resize-start', $event)"
      @dblclick="emit('resize-reset')"
      @keydown="handleResizerKeydown"
    ></div>
    <div class="conv-sidebar-header">
      <span class="conv-sidebar-title">Conversations</span>
      <div class="conv-sidebar-header-actions">
        <button
          id="chat-new-conversation-btn"
          type="button"
          class="conv-new-btn"
          title="New Conversation"
          aria-label="New Conversation"
          @click="emit('new-conversation')"
        >
          <AppIcon name="plus" size="13" />
          <span>New</span>
        </button>
        <button
          id="chat-sidebar-close-btn"
          type="button"
          class="conv-icon-btn conv-mobile-close"
          title="Collapse Conversations"
          aria-label="Collapse Conversations"
          @click="emit('close')"
        >
          <AppIcon name="chevron-left" size="14" />
        </button>
      </div>
    </div>

    <div class="conv-search-wrap">
      <AppIcon name="search" size="13" class="conv-search-icon" />
      <input
        id="chat-conversation-search"
        v-model="searchQuery"
        type="text"
        class="conv-search-input"
        placeholder="Search conversations..."
        aria-label="Search conversations"
      />
    </div>

    <div class="conv-scroll-area">
      <!-- Pinned Conversations Section -->
      <section
        v-if="pinnedConversations.length > 0"
        id="chat-pinned-list"
        class="conv-section"
        aria-label="Pinned Conversations"
      >
        <div class="conv-section-label">
          <AppIcon name="pin" size="11" />
          <span>Pinned ({{ pinnedConversations.length }})</span>
        </div>

        <div
          v-for="conv in pinnedConversations"
          :key="conv.id"
          :data-conv-id="conv.id"
          class="conv-item"
          :class="{ 'is-active': conv.id === activeConversationId }"
          @click="editingId !== conv.id && emit('select-conversation', conv.id)"
        >
          <template v-if="editingId === conv.id">
            <input
              ref="renameInputRef"
              :id="`conv-rename-input-${conv.id}`"
              v-model="editingTitle"
              type="text"
              class="conv-rename-input"
              aria-label="Conversation title"
              @click.stop
              @keydown.enter.prevent="commitRename(conv.id)"
              @keydown.escape.prevent="cancelRename"
              @blur="commitRename(conv.id)"
            />
          </template>
          <template v-else>
            <div class="conv-item-main">
              <div class="conv-item-title-row">
                <span class="conv-item-title">{{ conv.title }}</span>
                <span class="conv-item-time">{{
                  formatRelativeTime(conv.updatedAt)
                }}</span>
              </div>
              <span
                v-if="
                  layoutPrefs.showConversationPreviews &&
                  conv.lastMessagePreview
                "
                class="conv-item-preview"
              >
                {{ conv.lastMessagePreview }}
              </span>
            </div>

            <div class="conv-item-actions" @click.stop>
              <template v-if="confirmingDeleteId === conv.id">
                <button
                  :id="`confirm-delete-conv-${conv.id}`"
                  type="button"
                  class="conv-confirm-delete-btn"
                  @click="confirmDelete(conv.id)"
                >
                  Delete
                </button>
                <button
                  type="button"
                  class="conv-icon-btn"
                  aria-label="Cancel delete"
                  @click="confirmingDeleteId = null"
                >
                  <AppIcon name="close" size="12" />
                </button>
              </template>
              <template v-else>
                <button
                  :id="`pin-conv-${conv.id}`"
                  type="button"
                  class="conv-icon-btn is-pinned"
                  title="Unpin conversation"
                  aria-label="Unpin conversation"
                  @click="emit('toggle-pin', conv.id)"
                >
                  <AppIcon name="pin" size="12" />
                </button>
                <button
                  :id="`rename-conv-${conv.id}`"
                  type="button"
                  class="conv-icon-btn"
                  title="Rename conversation"
                  aria-label="Rename conversation"
                  @click="startRename(conv)"
                >
                  <AppIcon name="edit" size="12" />
                </button>
                <button
                  :id="`delete-conv-${conv.id}`"
                  type="button"
                  class="conv-icon-btn conv-delete-btn"
                  title="Delete conversation"
                  aria-label="Delete conversation"
                  @click="requestDelete(conv.id)"
                >
                  <AppIcon name="trash" size="12" />
                </button>
              </template>
            </div>
          </template>
        </div>
      </section>

      <!-- All / Recent Conversations Section -->
      <section
        id="chat-conversations-list"
        class="conv-section"
        aria-label="All Conversations"
      >
        <div v-if="pinnedConversations.length > 0" class="conv-section-label">
          <span>Recent</span>
        </div>

        <div v-if="filteredConversations.length === 0" class="conv-empty-hint">
          No matching conversations
        </div>

        <div
          v-for="conv in regularConversations"
          :key="conv.id"
          :data-conv-id="conv.id"
          class="conv-item"
          :class="{ 'is-active': conv.id === activeConversationId }"
          @click="editingId !== conv.id && emit('select-conversation', conv.id)"
        >
          <template v-if="editingId === conv.id">
            <input
              ref="renameInputRef"
              :id="`conv-rename-input-${conv.id}`"
              v-model="editingTitle"
              type="text"
              class="conv-rename-input"
              aria-label="Conversation title"
              @click.stop
              @keydown.enter.prevent="commitRename(conv.id)"
              @keydown.escape.prevent="cancelRename"
              @blur="commitRename(conv.id)"
            />
          </template>
          <template v-else>
            <div class="conv-item-main">
              <div class="conv-item-title-row">
                <span class="conv-item-title">{{ conv.title }}</span>
                <span class="conv-item-time">{{
                  formatRelativeTime(conv.updatedAt)
                }}</span>
              </div>
              <span
                v-if="
                  layoutPrefs.showConversationPreviews &&
                  conv.lastMessagePreview
                "
                class="conv-item-preview"
              >
                {{ conv.lastMessagePreview }}
              </span>
            </div>

            <div class="conv-item-actions" @click.stop>
              <template v-if="confirmingDeleteId === conv.id">
                <button
                  :id="`confirm-delete-conv-${conv.id}`"
                  type="button"
                  class="conv-confirm-delete-btn"
                  @click="confirmDelete(conv.id)"
                >
                  Delete
                </button>
                <button
                  type="button"
                  class="conv-icon-btn"
                  aria-label="Cancel delete"
                  @click="confirmingDeleteId = null"
                >
                  <AppIcon name="close" size="12" />
                </button>
              </template>
              <template v-else>
                <button
                  :id="`pin-conv-${conv.id}`"
                  type="button"
                  class="conv-icon-btn"
                  title="Pin conversation"
                  aria-label="Pin conversation"
                  @click="emit('toggle-pin', conv.id)"
                >
                  <AppIcon name="pin" size="12" />
                </button>
                <button
                  :id="`rename-conv-${conv.id}`"
                  type="button"
                  class="conv-icon-btn"
                  title="Rename conversation"
                  aria-label="Rename conversation"
                  @click="startRename(conv)"
                >
                  <AppIcon name="edit" size="12" />
                </button>
                <button
                  :id="`delete-conv-${conv.id}`"
                  type="button"
                  class="conv-icon-btn conv-delete-btn"
                  title="Delete conversation"
                  aria-label="Delete conversation"
                  @click="requestDelete(conv.id)"
                >
                  <AppIcon name="trash" size="12" />
                </button>
              </template>
            </div>
          </template>
        </div>
      </section>
    </div>

    <!-- Bottom Display & Custom Layout Settings Dock -->
    <footer class="conv-sidebar-footer">
      <div
        v-if="isDisplaySettingsOpen"
        id="chat-display-settings-panel"
        class="display-settings-panel"
        role="region"
        aria-label="Chat Display and Custom Layout Settings"
      >
        <!-- Highlighted Custom Display Studio -->
        <div class="layout-featured-card">
          <div class="featured-card-top">
            <span class="featured-badge">
              <AppIcon name="sparkles" size="11" />
              <span>Custom Display</span>
            </span>
            <span class="featured-mode-label">{{ activeLayoutBadge }}</span>
          </div>

          <div class="preset-pills-row">
            <button
              id="layout-preset-standard-btn"
              type="button"
              class="preset-pill-btn"
              :class="{
                'is-active':
                  !layoutPrefs.centerCodeOnArtifact &&
                  layoutPrefs.moduleOrder.join(',') ===
                    'conversations,chat,sandbox',
              }"
              @click="applyPreset('standard')"
            >
              Side Runner
            </button>
            <button
              id="layout-preset-center-btn"
              type="button"
              class="preset-pill-btn"
              :class="{ 'is-active': layoutPrefs.centerCodeOnArtifact }"
              @click="applyPreset('code-center')"
            >
              Center Runner
            </button>
          </div>

          <label class="setting-switch-row highlight-row">
            <div class="setting-copy">
              <span class="setting-title">Center Code on Code Reply</span>
              <span class="setting-hint"
                >Place compiler in the middle when agent returns code</span
              >
            </div>
            <input
              id="pref-center-code-toggle"
              type="checkbox"
              class="setting-checkbox"
              :checked="layoutPrefs.centerCodeOnArtifact"
              @change="
                updatePref(
                  'centerCodeOnArtifact',
                  ($event.target as HTMLInputElement).checked,
                )
              "
            />
          </label>

          <div class="module-order-section">
            <div class="module-order-header">
              <span>Module Order (Left &rarr; Right)</span>
              <span class="module-order-hint">Drag or step</span>
            </div>
            <div id="chat-module-order-list" class="module-order-list">
              <div
                v-for="(modId, idx) in layoutPrefs.moduleOrder"
                :key="modId"
                :data-module-id="modId"
                class="module-order-chip"
                draggable="true"
                @dragstart="handleModuleDragStart(modId, $event)"
                @dragover.prevent
                @drop.prevent="handleModuleDrop(modId)"
                @dragend="draggingModuleId = null"
              >
                <div class="module-chip-label">
                  <AppIcon name="grip" size="11" class="module-grip" />
                  <AppIcon :name="MODULE_LABELS[modId].icon" size="12" />
                  <span>{{ MODULE_LABELS[modId].label }}</span>
                </div>
                <div class="module-step-btns">
                  <button
                    :id="`move-module-${modId}-left`"
                    type="button"
                    class="step-btn"
                    :disabled="idx === 0"
                    :aria-label="`Move ${MODULE_LABELS[modId].label} left`"
                    @click="stepModule(modId, -1)"
                  >
                    <AppIcon name="chevron-left" size="11" />
                  </button>
                  <button
                    :id="`move-module-${modId}-right`"
                    type="button"
                    class="step-btn"
                    :disabled="idx === layoutPrefs.moduleOrder.length - 1"
                    :aria-label="`Move ${MODULE_LABELS[modId].label} right`"
                    @click="stepModule(modId, 1)"
                  >
                    <AppIcon name="chevron-right" size="11" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Conversation List & General Interface Display Controls -->
        <div class="display-general-section">
          <label class="setting-switch-row">
            <div class="setting-copy">
              <span class="setting-title">Auto-Open Code Runner</span>
              <span class="setting-hint"
                >Open compiler automatically on code reply</span
              >
            </div>
            <input
              id="pref-auto-open-code-toggle"
              type="checkbox"
              class="setting-checkbox"
              :checked="layoutPrefs.autoOpenCodePane"
              @change="
                updatePref(
                  'autoOpenCodePane',
                  ($event.target as HTMLInputElement).checked,
                )
              "
            />
          </label>

          <label class="setting-switch-row">
            <div class="setting-copy">
              <span class="setting-title">Conversation Previews</span>
              <span class="setting-hint">Show snippet line in list</span>
            </div>
            <input
              id="pref-show-previews-toggle"
              type="checkbox"
              class="setting-checkbox"
              :checked="layoutPrefs.showConversationPreviews"
              @change="
                updatePref(
                  'showConversationPreviews',
                  ($event.target as HTMLInputElement).checked,
                )
              "
            />
          </label>

          <label class="setting-switch-row">
            <div class="setting-copy">
              <span class="setting-title">Compact Chat Density</span>
              <span class="setting-hint">Tighter bubble spacing</span>
            </div>
            <input
              id="pref-compact-mode-toggle"
              type="checkbox"
              class="setting-checkbox"
              :checked="layoutPrefs.compactMode"
              @change="
                updatePref(
                  'compactMode',
                  ($event.target as HTMLInputElement).checked,
                )
              "
            />
          </label>

          <button
            id="pref-reset-layout-btn"
            type="button"
            class="reset-layout-btn"
            @click="emit('reset-layout-prefs')"
          >
            <AppIcon name="rotate-ccw" size="11" />
            <span>Reset Layout &amp; Widths</span>
          </button>
        </div>
      </div>

      <button
        id="chat-display-settings-btn"
        type="button"
        class="display-settings-trigger"
        :class="{ 'is-open': isDisplaySettingsOpen }"
        :aria-expanded="isDisplaySettingsOpen"
        aria-controls="chat-display-settings-panel"
        @click="toggleDisplaySettings"
      >
        <div class="trigger-left">
          <AppIcon name="sliders" size="13" />
          <span>Display &amp; Layout</span>
        </div>
        <div class="trigger-right">
          <span class="layout-status-pill">{{ activeLayoutBadge }}</span>
          <AppIcon
            :name="isDisplaySettingsOpen ? 'chevron-down' : 'chevron-right'"
            size="12"
          />
        </div>
      </button>
    </footer>
  </aside>
</template>

<style scoped>
.conv-sidebar {
  position: relative;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--liquid-glass-border);
  padding: 10px 10px 8px;
  gap: 8px;
  min-height: 0;
  min-width: 200px;
  -webkit-app-region: no-drag;
}

.conv-sidebar.resizer-left {
  border-right: none;
  border-left: 1px solid var(--liquid-glass-border);
}

.pane-resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 7px;
  z-index: 25;
  cursor: col-resize;
  transition: background-color var(--transition-fast);
}

.pane-resizer.edge-right {
  right: -3px;
}

.pane-resizer.edge-left {
  left: -3px;
}

.pane-resizer::after {
  content: "";
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 2px;
  height: 36px;
  border-radius: 999px;
  background: transparent;
  transition: background-color var(--transition-fast);
}

.pane-resizer:hover::after,
.pane-resizer:focus-visible::after {
  background: var(--accent-cyan);
}

.conv-sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 4px;
}

.conv-sidebar-title {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text-primary);
  letter-spacing: 0.02em;
}

.conv-sidebar-header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.conv-new-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.09);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.conv-new-btn:hover {
  background: var(--bg-hover);
  border-color: rgba(255, 255, 255, 0.2);
}

.conv-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.conv-search-icon {
  position: absolute;
  left: 9px;
  color: var(--text-muted);
  pointer-events: none;
}

.conv-search-input {
  width: 100%;
  background: var(--glass-input);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-sm);
  padding: 6px 8px 6px 28px;
  font-size: 0.74rem;
  color: var(--text-primary);
  outline: none;
  transition: border-color var(--transition-fast);
}

.conv-search-input:focus {
  border-color: var(--border-focus);
  background: var(--glass-input-focus);
}

.conv-scroll-area {
  flex: 1 1 auto;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding-right: 2px;
}

.conv-section {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.conv-section-label {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 2px 6px;
  font-size: 0.65rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
}

.conv-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 8px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color var(--transition-fast);
  border: 1px solid transparent;
}

.conv-item:hover {
  background: var(--bg-hover);
}

.conv-item.is-active {
  background: var(--bg-selected);
  border-color: var(--liquid-glass-border);
}

.conv-item-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.conv-item-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.conv-item-title {
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.conv-item-time {
  font-size: 0.64rem;
  color: var(--text-muted);
  flex-shrink: 0;
}

.conv-item-preview {
  font-size: 0.68rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.conv-item-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity var(--transition-fast);
  flex-shrink: 0;
}

.conv-item:hover .conv-item-actions,
.conv-item:focus-within .conv-item-actions,
.conv-item.is-active .conv-item-actions {
  opacity: 1;
}

.conv-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 4px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.conv-icon-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-primary);
}

.conv-icon-btn.is-pinned {
  color: #38bdf8;
}

.conv-delete-btn:hover {
  color: #f87171;
}

.conv-confirm-delete-btn {
  border: none;
  border-radius: 4px;
  padding: 2px 6px;
  background: rgba(239, 68, 68, 0.22);
  color: #fca5a5;
  font-size: 0.66rem;
  font-weight: 600;
  cursor: pointer;
}

.conv-rename-input {
  width: 100%;
  background: rgba(0, 0, 0, 0.35);
  border: 1px solid rgba(56, 189, 248, 0.55);
  border-radius: 4px;
  padding: 4px 6px;
  color: var(--text-primary);
  font-size: 0.75rem;
  outline: none;
}

.conv-empty-hint {
  font-size: 0.72rem;
  color: var(--text-muted);
  text-align: center;
  padding: 16px 8px;
}

.conv-mobile-close {
  display: none;
}

.conv-sidebar.is-compact-list .conv-item {
  padding: 6px 8px;
}

/* Bottom Display & Custom Layout Settings Dock */
.conv-sidebar-footer {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--liquid-glass-border);
}

.display-settings-trigger {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--liquid-glass-border);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 0.73rem;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.display-settings-trigger:hover,
.display-settings-trigger.is-open {
  background: var(--bg-hover);
  border-color: var(--btn-info-border);
}

.trigger-left,
.trigger-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.layout-status-pill {
  font-size: 0.62rem;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--btn-info-bg);
  color: var(--btn-info-fg);
  border: 1px solid var(--btn-info-border);
}

.display-settings-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 360px;
  overflow-y: auto;
  padding: 8px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-strong);
  border: 1px solid var(--liquid-glass-border);
  box-shadow: var(--glass-shadow-sm);
}

.layout-featured-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border-radius: var(--radius-sm);
  background: var(--btn-info-bg);
  border: 1px solid var(--btn-info-border);
}

.featured-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.featured-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.66rem;
  font-weight: 700;
  color: var(--btn-info-fg);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.featured-mode-label {
  font-size: 0.64rem;
  font-weight: 600;
  color: var(--text-secondary);
}

.preset-pills-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}

.preset-pill-btn {
  border: 1px solid var(--liquid-glass-border);
  background: var(--bg-surface);
  color: var(--text-secondary);
  border-radius: 5px;
  padding: 4px 6px;
  font-size: 0.68rem;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.preset-pill-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.preset-pill-btn.is-active {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-color: transparent;
}

.setting-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
}

.setting-switch-row.highlight-row {
  padding-top: 2px;
}

.setting-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.setting-title {
  font-size: 0.7rem;
  font-weight: 600;
  color: var(--text-primary);
}

.setting-hint {
  font-size: 0.62rem;
  color: var(--text-muted);
  line-height: 1.3;
}

.setting-checkbox {
  width: 15px;
  height: 15px;
  accent-color: var(--accent-cyan);
  cursor: pointer;
  flex-shrink: 0;
}

.module-order-section {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 4px;
  border-top: 1px solid var(--liquid-glass-border);
}

.module-order-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.64rem;
  font-weight: 700;
  color: var(--text-secondary);
}

.module-order-hint {
  font-weight: 500;
  color: var(--text-muted);
}

.module-order-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.module-order-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 5px;
  background: var(--bg-surface);
  border: 1px solid var(--liquid-glass-border);
  cursor: grab;
}

.module-order-chip:active {
  cursor: grabbing;
}

.module-chip-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.68rem;
  font-weight: 600;
  color: var(--text-primary);
  min-width: 0;
}

.module-grip {
  color: var(--text-muted);
}

.module-step-btns {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.step-btn {
  width: 19px;
  height: 19px;
  border-radius: 4px;
  border: 1px solid var(--liquid-glass-border);
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.step-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.step-btn:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.display-general-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 4px 2px 2px;
}

.reset-layout-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--btn-surface-border);
  background: var(--btn-surface-bg);
  color: var(--btn-surface-text);
  font-size: 0.68rem;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.reset-layout-btn:hover {
  background: var(--btn-surface-hover-bg);
}

@media (max-width: 720px) {
  .conv-sidebar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    z-index: 30;
    background: rgba(15, 17, 22, 0.94);
    backdrop-filter: blur(18px);
  }
  .conv-mobile-close {
    display: inline-flex;
  }
}
</style>
