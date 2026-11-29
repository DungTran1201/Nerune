<script setup lang="ts">
import { ref, computed, nextTick } from "vue";
import type { ConversationSummary } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";

const props = defineProps<{
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  open: boolean;
}>();

const emit = defineEmits<{
  (e: "new-conversation"): void;
  (e: "select-conversation", id: string): void;
  (e: "rename-conversation", id: string, title: string): void;
  (e: "toggle-pin", id: string): void;
  (e: "delete-conversation", id: string): void;
  (e: "close"): void;
}>();

const searchQuery = ref("");
const editingId = ref<string | null>(null);
const editingTitle = ref("");
const confirmingDeleteId = ref<string | null>(null);
const renameInputRef = ref<HTMLInputElement | null>(null);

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
    aria-label="Conversation Manager"
  >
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
              <span v-if="conv.lastMessagePreview" class="conv-item-preview">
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
              <span v-if="conv.lastMessagePreview" class="conv-item-preview">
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
  </aside>
</template>

<style scoped>
.conv-sidebar {
  width: 244px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  background: rgba(14, 16, 20, 0.34);
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  padding: 12px 10px 10px;
  gap: 10px;
  min-height: 0;
  -webkit-app-region: no-drag;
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
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: var(--radius-sm);
  padding: 6px 8px 6px 28px;
  font-size: 0.74rem;
  color: var(--text-primary);
  outline: none;
  transition: border-color var(--transition-fast);
}

.conv-search-input:focus {
  border-color: rgba(255, 255, 255, 0.22);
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
  background: rgba(255, 255, 255, 0.05);
}

.conv-item.is-active {
  background: rgba(255, 255, 255, 0.09);
  border-color: rgba(255, 255, 255, 0.1);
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
