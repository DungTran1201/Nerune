<script setup lang="ts">
import { ref, computed, nextTick, watch, onMounted, onUnmounted } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { AIProviderId } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import ChatConversationSidebar from "../components/ChatConversationSidebar.vue";
import { processSelectedFile } from "../chat/attachment-processor.js";

const store = useAppStore();
const messageContainer = ref<HTMLDivElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const copiedMsgId = ref<string | null>(null);

// --- Attachment & Drag-Drop / Link State ---
const isDraggingFiles = ref(false);
const dragDepth = ref(0);
const modelSearchQuery = ref("");

const defaultAgent = {
  id: "agent_aiko",
  name: "Aiko",
  personality: "Warm, perceptive, and supportive",
  preferredModel: "",
  preferredProvider: "gemini" as const,
};

const activeAgent = computed(() => {
  return (
    store.state.agents.find((a) => a.id === store.state.activeAgentId) ||
    store.state.agents[0] ||
    defaultAgent
  );
});

// --- Dynamic Model Selector State ---
const isModelMenuOpen = ref(false);
const modelDropdownRef = ref<HTMLDivElement | null>(null);

const CURATED_PROVIDER_MODELS: Record<
  "gemini" | "openai" | "anthropic",
  string[]
> = {
  gemini: [],
  openai: ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "o3", "o4-mini"],
  anthropic: [
    "claude-3-7-sonnet-latest",
    "claude-3-5-sonnet-20241022",
    "claude-3-5-haiku-20241022",
    "claude-3-5-sonnet",
  ],
};

const modelGroups = computed(() => {
  const cloudGroups = store.state.modelConnections.map((conn) => {
    const provider = conn.provider as AIProviderId;
    const hasKey = store.state.secrets.some((s) => s.provider === provider);
    const live = conn.availableModels || [];
    const curated =
      live.length > 0
        ? []
        : CURATED_PROVIDER_MODELS[
            provider as "gemini" | "openai" | "anthropic"
          ] || [];
    const mergedModels = Array.from(
      new Set([
        ...live,
        ...curated,
        ...(conn.selectedModel ? [conn.selectedModel] : []),
      ]),
    ).filter(Boolean);

    return {
      provider,
      displayName: conn.displayName,
      hasKey,
      statusLabel: hasKey ? "Key Linked" : "No Key",
      models: mergedModels,
      selectedModel: conn.selectedModel,
    };
  });

  const readyLocal = store.state.localModels
    .filter((m) => m.status === "ready")
    .map((m) => m.id);
  const localGroup = {
    provider: "local" as AIProviderId,
    displayName: "Local Offline (Qwen3)",
    hasKey: readyLocal.length > 0,
    statusLabel: readyLocal.length > 0 ? "Offline Ready" : "Not Downloaded",
    models: readyLocal,
    selectedModel: readyLocal[0] || "",
  };

  return readyLocal.length > 0 ? [...cloudGroups, localGroup] : cloudGroups;
});

const filteredModelGroups = computed(() => {
  const q = modelSearchQuery.value.trim().toLowerCase();
  if (!q) return modelGroups.value;
  return modelGroups.value
    .map((group) => ({
      ...group,
      models: group.models.filter(
        (m) =>
          m.toLowerCase().includes(q) ||
          group.displayName.toLowerCase().includes(q) ||
          group.provider.toLowerCase().includes(q),
      ),
    }))
    .filter((g) => g.models.length > 0);
});

const canSendMessage = computed(
  () =>
    !store.state.chatSending &&
    (store.state.chatInput.trim().length > 0 ||
      store.state.pendingAttachments.length > 0),
);

function toggleModelDropdown() {
  isModelMenuOpen.value = !isModelMenuOpen.value;
  if (!isModelMenuOpen.value) {
    modelSearchQuery.value = "";
  }
}

async function ingestFiles(fileList: FileList | File[]) {
  const files = Array.from(fileList);
  for (const file of files) {
    try {
      const att = await processSelectedFile(file);
      store.addChatAttachment(att);
    } catch (err: any) {
      store.state.chatError = err?.message || `Failed to attach ${file.name}`;
    }
  }
}

function triggerFilePicker() {
  fileInputRef.value?.click();
}

async function onFileInputChange(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    await ingestFiles(input.files);
    input.value = "";
  }
}

function handleDragEnter(event: DragEvent) {
  if (!event.dataTransfer?.types?.includes("Files")) return;
  dragDepth.value += 1;
  isDraggingFiles.value = true;
}

function handleDragOver(event: DragEvent) {
  if (event.dataTransfer?.types?.includes("Files")) {
    event.dataTransfer.dropEffect = "copy";
    isDraggingFiles.value = true;
  }
}

function handleDragLeave() {
  dragDepth.value = Math.max(0, dragDepth.value - 1);
  if (dragDepth.value === 0) {
    isDraggingFiles.value = false;
  }
}

async function handleDrop(event: DragEvent) {
  dragDepth.value = 0;
  isDraggingFiles.value = false;
  if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
    await ingestFiles(event.dataTransfer.files);
  }
}

async function handleComposerPaste(event: ClipboardEvent) {
  const items = event.clipboardData?.items;
  if (!items) return;
  const files: File[] = [];
  for (const item of Array.from(items)) {
    if (item.kind === "file") {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  if (files.length > 0) {
    await ingestFiles(files);
  }
}

function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

interface MessageSegment {
  type: "text" | "link";
  text: string;
  href?: string;
}

const INLINE_URL_RE = /(https?:\/\/[^\s<>"'`]+)/gi;

function tokenizeMessageLinks(content: string): MessageSegment[] {
  if (!content) return [];
  const segments: MessageSegment[] = [];
  let lastIndex = 0;
  INLINE_URL_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = INLINE_URL_RE.exec(content)) !== null) {
    const start = match.index;
    const rawUrl = match[0];
    if (start > lastIndex) {
      segments.push({ type: "text", text: content.slice(lastIndex, start) });
    }
    // Strip trailing sentence punctuation cleanly so "(https://x.com)." keeps "." outside link
    const cleaned = rawUrl.replace(/[.,;:!?)\]]+$/, "");
    const trailing = rawUrl.slice(cleaned.length);
    if (isSafeHttpUrl(cleaned)) {
      segments.push({ type: "link", text: cleaned, href: cleaned });
    } else {
      segments.push({ type: "text", text: cleaned });
    }
    if (trailing) {
      segments.push({ type: "text", text: trailing });
    }
    lastIndex = start + rawUrl.length;
  }

  if (lastIndex < content.length) {
    segments.push({ type: "text", text: content.slice(lastIndex) });
  }
  return segments;
}

const detectedPromptUrls = computed(() => {
  const tokens = tokenizeMessageLinks(store.state.chatInput || "");
  return Array.from(
    new Set(
      tokens
        .filter((t): t is MessageSegment & { href: string } =>
          Boolean(t.type === "link" && t.href),
        )
        .map((t) => t.href),
    ),
  ).slice(0, 3);
});

function formatAttachmentBytes(size?: number): string {
  if (!size || size <= 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

async function selectModel(model: string, provider: AIProviderId) {
  isModelMenuOpen.value = false;
  await store.setChatModel(model, provider);
}

function navigateToModelManager() {
  isModelMenuOpen.value = false;
  store.setTab("connections");
}

function onNativeSelectChange(event: Event) {
  const target = event.target as HTMLSelectElement;
  const chosenModel = target.value;
  for (const group of modelGroups.value) {
    if (group.models.includes(chosenModel)) {
      selectModel(chosenModel, group.provider);
      return;
    }
  }
}

function handleClickOutside(event: MouseEvent) {
  if (
    isModelMenuOpen.value &&
    modelDropdownRef.value &&
    !modelDropdownRef.value.contains(event.target as Node)
  ) {
    isModelMenuOpen.value = false;
  }
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && isModelMenuOpen.value) {
    isModelMenuOpen.value = false;
  }
}

onMounted(() => {
  document.addEventListener("click", handleClickOutside);
  document.addEventListener("keydown", handleGlobalKeydown);
});

onUnmounted(() => {
  document.removeEventListener("click", handleClickOutside);
  document.removeEventListener("keydown", handleGlobalKeydown);
});

const quickPrompts = [
  "What tasks should we focus on today?",
  "Review my open objectives and reminders.",
  "Can you help me brainstorm ideas?",
];

function setQuickPrompt(promptText: string) {
  store.state.chatInput = promptText;
  nextTick(() => {
    adjustTextareaHeight();
    textareaRef.value?.focus();
  });
}

function scrollToBottom() {
  nextTick(() => {
    if (messageContainer.value) {
      messageContainer.value.scrollTop = messageContainer.value.scrollHeight;
    }
  });
}

watch(
  () => store.state.messages.length,
  () => {
    scrollToBottom();
  },
);

function adjustTextareaHeight() {
  if (textareaRef.value) {
    textareaRef.value.style.height = "auto";
    const newHeight = Math.min(textareaRef.value.scrollHeight, 160);
    textareaRef.value.style.height = `${Math.max(newHeight, 44)}px`;
  }
}

function handleInput() {
  adjustTextareaHeight();
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (canSendMessage.value) {
      store.sendChatMessage();
      nextTick(() => {
        if (textareaRef.value) {
          textareaRef.value.style.height = "44px";
        }
      });
    }
  }
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

async function copyMessage(id: string, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedMsgId.value = id;
    setTimeout(() => {
      if (copiedMsgId.value === id) {
        copiedMsgId.value = null;
      }
    }, 1800);
  } catch {
    // Clipboard permission fallback
  }
}
</script>

<template>
  <div class="chat-workspace">
    <!-- Left Conversation Manager Menubar -->
    <ChatConversationSidebar
      :conversations="store.state.conversations"
      :active-conversation-id="store.state.activeConversationId"
      :open="store.state.conversationSidebarOpen"
      @new-conversation="store.createConversation()"
      @select-conversation="store.selectConversation"
      @rename-conversation="store.renameConversation"
      @toggle-pin="store.togglePinConversation"
      @delete-conversation="store.deleteConversation"
      @close="store.toggleConversationSidebar(false)"
    />

    <!-- Right Main Conversation Surface (supports drag & drop files) -->
    <div
      class="chat-main-pane"
      @dragenter.prevent="handleDragEnter"
      @dragover.prevent="handleDragOver"
      @dragleave="handleDragLeave"
      @drop.prevent="handleDrop"
    >
      <!-- Drag & Drop Visual Overlay -->
      <div v-if="isDraggingFiles" class="chat-drop-overlay" role="status">
        <div class="chat-drop-card">
          <AppIcon name="paperclip" size="24" />
          <span class="drop-title">Drop files to attach to conversation</span>
          <span class="drop-sub"
            >Supports text, code, documents, images, and audio clips</span
          >
        </div>
      </div>

      <!-- Minimalist Header -->
      <header class="chat-header">
        <div class="header-left">
          <button
            id="chat-sidebar-toggle-btn"
            type="button"
            class="chat-action-btn chat-sidebar-toggle"
            :title="
              store.state.conversationSidebarOpen
                ? 'Hide Conversations'
                : 'Show Conversations'
            "
            aria-label="Toggle Conversations Menubar"
            @click="store.toggleConversationSidebar()"
          >
            <AppIcon name="sidebar" size="15" />
          </button>

          <button
            v-if="!store.state.conversationSidebarOpen"
            id="chat-header-new-btn"
            type="button"
            class="chat-action-btn"
            title="New Conversation"
            aria-label="New Conversation"
            @click="store.createConversation()"
          >
            <AppIcon name="plus" size="14" />
          </button>

          <div class="agent-avatar-badge" aria-hidden="true">
            <AppIcon name="bot" size="15" />
          </div>
          <div class="agent-meta">
            <div class="agent-headline">
              <span class="agent-name">{{ activeAgent.name }}</span>
              <span class="agent-status-dot" title="Active"></span>
            </div>
            <span class="agent-subtitle">{{ activeAgent.personality }}</span>
          </div>

          <!-- Interactive Model Selector -->
          <div ref="modelDropdownRef" class="model-selector-container">
            <button
              id="chat-model-selector-btn"
              type="button"
              class="model-selector-trigger"
              :class="{ 'is-open': isModelMenuOpen }"
              :title="`Active model: ${activeAgent.preferredModel}. Click to switch.`"
              aria-haspopup="listbox"
              :aria-expanded="isModelMenuOpen"
              @click.stop="toggleModelDropdown"
            >
              <span
                class="provider-dot"
                :class="`dot-${activeAgent.preferredProvider || 'gemini'}`"
              ></span>
              <span class="model-name-text">{{
                activeAgent.preferredModel
              }}</span>
              <span
                class="model-chevron"
                :class="{ 'chevron-rotated': isModelMenuOpen }"
              >
                <AppIcon name="chevron-down" size="12" />
              </span>
            </button>

            <!-- Accessible native select for testing & keyboard navigation -->
            <select
              id="chat-model-select"
              class="model-native-select"
              :value="activeAgent.preferredModel"
              aria-label="Select AI Model"
              @change="onNativeSelectChange"
            >
              <optgroup
                v-for="group in modelGroups"
                :key="group.provider"
                :label="`${group.displayName} ${group.hasKey ? '(Key Ready)' : '(No Key)'}`"
              >
                <option v-for="m in group.models" :key="m" :value="m">
                  {{ m }}
                </option>
              </optgroup>
            </select>

            <!-- Custom Floating Dropdown Menu -->
            <transition name="dropdown-fade">
              <div
                v-if="isModelMenuOpen"
                id="chat-model-dropdown-menu"
                class="model-dropdown-menu"
                role="listbox"
                @click.stop
              >
                <div class="dropdown-header">
                  <span class="dropdown-header-title">Active AI Model</span>
                  <span class="dropdown-header-hint">Provider catalog</span>
                </div>

                <div class="dropdown-search-wrap">
                  <AppIcon
                    name="search"
                    size="12"
                    class="dropdown-search-ico"
                  />
                  <input
                    id="chat-model-search-input"
                    v-model="modelSearchQuery"
                    type="text"
                    class="dropdown-search-input"
                    placeholder="Filter models..."
                    aria-label="Filter supported models"
                  />
                </div>

                <div class="dropdown-groups">
                  <div
                    v-for="group in filteredModelGroups"
                    :key="group.provider"
                    class="model-provider-group"
                  >
                    <div class="provider-group-header">
                      <span class="provider-group-name">{{
                        group.displayName
                      }}</span>
                      <span
                        class="provider-key-status"
                        :class="
                          group.hasKey ? 'status-linked' : 'status-unlinked'
                        "
                      >
                        {{ group.statusLabel }}
                      </span>
                    </div>

                    <div class="provider-models-list">
                      <button
                        v-for="m in group.models"
                        :key="m"
                        :id="'model-option-' + m.replace(/\./g, '-')"
                        type="button"
                        class="model-option-btn"
                        :class="{
                          'is-selected': activeAgent.preferredModel === m,
                        }"
                        role="option"
                        :aria-selected="activeAgent.preferredModel === m"
                        @click="selectModel(m, group.provider)"
                      >
                        <div class="model-option-content">
                          <span class="model-id">{{ m }}</span>
                          <span
                            v-if="m.includes('flash') && !m.includes('lite')"
                            class="model-badge badge-recommended"
                            >Recommended</span
                          >
                          <span
                            v-else-if="
                              m.includes('pro') ||
                              m.includes('sonnet') ||
                              m.includes('4o') ||
                              m.includes('4.1') ||
                              m === 'o3'
                            "
                            class="model-badge badge-pro"
                            >Reasoning</span
                          >
                        </div>
                        <AppIcon
                          v-if="activeAgent.preferredModel === m"
                          name="check"
                          size="13"
                          class="check-icon"
                        />
                      </button>
                    </div>
                  </div>
                </div>

                <!-- Footer with Model Manager link -->
                <div class="dropdown-footer">
                  <button
                    id="chat-manage-keys-btn"
                    type="button"
                    class="manage-keys-link"
                    @click="navigateToModelManager"
                  >
                    <AppIcon name="connections" size="13" />
                    <span>Open Model Manager &rarr;</span>
                  </button>
                </div>
              </div>
            </transition>
          </div>
        </div>

        <div class="header-actions">
          <button
            id="chat-clear-history-btn"
            class="chat-action-btn"
            title="Clear Conversation History"
            @click="store.clearChatMessages()"
          >
            <AppIcon name="trash" size="13" />
            <span>Clear History</span>
          </button>
        </div>
      </header>

      <!-- Message Stream Area: max-width centered column -->
      <div
        ref="messageContainer"
        class="chat-messages"
        role="log"
        aria-live="polite"
      >
        <div class="chat-stream-column">
          <!-- Empty State with Quick Prompts -->
          <div
            v-if="store.state.messages.length === 0"
            class="chat-empty-state"
          >
            <div class="empty-icon-shield" aria-hidden="true">
              <AppIcon name="chat" size="28" stroke-width="1.5" />
            </div>
            <h2 class="empty-title">
              Conversation with {{ activeAgent.name }}
            </h2>
            <p class="empty-description">
              Your personal companion is ready. Active model:
              <button
                id="empty-state-model-btn"
                type="button"
                class="model-code-btn"
                title="Click to switch model"
                @click.stop="toggleModelDropdown"
              >
                <code class="model-code">{{ activeAgent.preferredModel }}</code>
                <AppIcon name="chevron-down" size="11" />
              </button>
            </p>

            <div class="quick-prompts-container">
              <button
                v-for="prompt in quickPrompts"
                :key="prompt"
                class="quick-prompt-chip"
                @click="setQuickPrompt(prompt)"
              >
                {{ prompt }}
              </button>
            </div>
          </div>

          <!-- Messages List -->
          <div
            v-for="msg in store.state.messages"
            :key="msg.id"
            :class="[
              'message-row',
              msg.role === 'user' ? 'user-row' : 'assistant-row',
            ]"
          >
            <div class="message-bubble">
              <div class="message-meta">
                <span class="role-label">{{
                  msg.role === "user" ? "You" : activeAgent.name
                }}</span>
                <div class="meta-right">
                  <span class="time-label">{{
                    formatTime(msg.timestamp)
                  }}</span>
                  <button
                    class="copy-msg-btn"
                    :title="
                      copiedMsgId === msg.id
                        ? 'Copied to clipboard'
                        : 'Copy message'
                    "
                    :aria-label="
                      copiedMsgId === msg.id ? 'Copied' : 'Copy message'
                    "
                    @click="copyMessage(msg.id, msg.content)"
                  >
                    <AppIcon
                      :name="copiedMsgId === msg.id ? 'check' : 'copy'"
                      size="13"
                    />
                    <span v-if="copiedMsgId === msg.id" class="copied-label"
                      >Copied</span
                    >
                  </button>
                </div>
              </div>
              <div
                v-if="msg.attachments && msg.attachments.length > 0"
                class="msg-attachments"
              >
                <div
                  v-for="att in msg.attachments"
                  :key="att.id"
                  class="msg-attachment-item"
                >
                  <img
                    v-if="
                      att.kind === 'image' && att.dataBase64 && att.mimeType
                    "
                    :src="`data:${att.mimeType};base64,${att.dataBase64}`"
                    :alt="att.name"
                    class="msg-image-preview"
                  />
                  <div
                    v-else-if="
                      att.kind === 'audio' && att.dataBase64 && att.mimeType
                    "
                    class="msg-audio-wrap"
                  >
                    <div class="msg-att-chip">
                      <AppIcon name="audio" size="12" />
                      <span>{{ att.name }}</span>
                    </div>
                    <audio
                      controls
                      preload="metadata"
                      :src="`data:${att.mimeType};base64,${att.dataBase64}`"
                      class="msg-audio-player"
                    ></audio>
                  </div>
                  <div v-else class="msg-att-chip">
                    <AppIcon
                      :name="
                        att.kind === 'url'
                          ? 'link'
                          : att.kind === 'image'
                            ? 'image'
                            : att.kind === 'audio'
                              ? 'audio'
                              : 'file-text'
                      "
                      size="12"
                    />
                    <span class="att-chip-name">{{ att.name }}</span>
                    <a
                      v-if="att.url && isSafeHttpUrl(att.url)"
                      :href="att.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="att-chip-url chat-inline-link"
                      >{{ att.url }}</a
                    >
                  </div>
                </div>
              </div>
              <div class="message-content">
                <template
                  v-for="(seg, idx) in tokenizeMessageLinks(msg.content)"
                  :key="idx"
                >
                  <a
                    v-if="seg.type === 'link' && seg.href"
                    :href="seg.href"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="chat-inline-link"
                    >{{ seg.text }}</a
                  >
                  <template v-else>{{ seg.text }}</template>
                </template>
              </div>
            </div>
          </div>

          <!-- Sending / Thinking State -->
          <div v-if="store.state.chatSending" class="message-row assistant-row">
            <div class="message-bubble loading-bubble">
              <span class="loading-label">{{
                store.state.activeToolStatus ||
                `${activeAgent.name} is thinking`
              }}</span>
              <div class="typing-dots" aria-hidden="true">
                <span class="typing-dot"></span>
                <span class="typing-dot"></span>
                <span class="typing-dot"></span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Tool Confirmation Prompt (when TypeScript ToolExecutor requires user approval) -->
      <div
        v-if="store.state.pendingToolConfirmations.length > 0"
        class="chat-error-bar tool-confirm-bar"
        role="dialog"
        aria-label="Tool Confirmation Required"
      >
        <div class="error-content">
          <AppIcon name="shield" size="14" />
          <span>
            Tool
            <strong>{{
              store.state.pendingToolConfirmations[0]?.toolName
            }}</strong>
            requires confirmation:
            {{ store.state.pendingToolConfirmations[0]?.reason }}
          </span>
        </div>
        <div class="tool-confirm-actions">
          <button
            id="chat-confirm-tool-btn"
            type="button"
            class="composer-send-btn"
            @click="
              store.confirmToolExecution(
                store.state.pendingToolConfirmations[0]!,
              )
            "
          >
            Allow
          </button>
          <button
            id="chat-dismiss-tool-btn"
            type="button"
            class="error-dismiss-btn"
            aria-label="Dismiss tool confirmation"
            @click="
              store.dismissToolConfirmation(
                store.state.pendingToolConfirmations[0]!.callId,
              )
            "
          >
            <AppIcon name="close" size="13" />
          </button>
        </div>
      </div>

      <!-- Local Fallback Notice Banner -->
      <div
        v-if="store.state.lastFallbackNotice"
        id="chat-fallback-notice"
        class="chat-fallback-bar"
        role="status"
      >
        <span>{{ store.state.lastFallbackNotice }}</span>
        <button
          type="button"
          class="error-dismiss-btn"
          aria-label="Dismiss fallback notice"
          @click="store.state.lastFallbackNotice = null"
        >
          <AppIcon name="close" size="13" />
        </button>
      </div>

      <!-- Error Banner -->
      <div v-if="store.state.chatError" class="chat-error-bar" role="alert">
        <div class="error-content">
          <AppIcon name="alert" size="14" class="error-icon" />
          <span>{{ store.state.chatError }}</span>
        </div>
        <div class="tool-confirm-actions">
          <button
            id="chat-open-model-manager-btn"
            type="button"
            class="composer-send-btn"
            @click="navigateToModelManager"
          >
            Model Manager
          </button>
          <button
            class="error-dismiss-btn"
            title="Dismiss error"
            aria-label="Dismiss error"
            @click="store.state.chatError = null"
          >
            <AppIcon name="close" size="13" />
          </button>
        </div>
      </div>

      <!-- Message Composer: Clean, centered, auto-growing + attachments + inline prompt links -->
      <div class="chat-composer-container">
        <div class="composer-column">
          <div class="composer-box">
            <!-- Inline Detected Prompt URLs -->
            <div
              v-if="detectedPromptUrls.length > 0"
              id="chat-detected-links"
              class="prompt-link-hints"
            >
              <AppIcon name="link" size="12" class="prompt-link-icon" />
              <a
                v-for="href in detectedPromptUrls"
                :key="href"
                :href="href"
                target="_blank"
                rel="noopener noreferrer"
                class="prompt-link-pill chat-inline-link"
                >{{ href }}</a
              >
            </div>

            <!-- Pending Attachment Chips -->
            <div
              v-if="store.state.pendingAttachments.length > 0"
              id="chat-pending-attachments"
              class="pending-attachments-row"
            >
              <div
                v-for="att in store.state.pendingAttachments"
                :key="att.id"
                class="pending-att-chip"
              >
                <AppIcon
                  :name="
                    att.kind === 'url'
                      ? 'link'
                      : att.kind === 'image'
                        ? 'image'
                        : att.kind === 'audio'
                          ? 'audio'
                          : 'file-text'
                  "
                  size="12"
                />
                <span class="pending-att-name">{{ att.name }}</span>
                <span v-if="att.sizeBytes" class="pending-att-size">
                  {{ formatAttachmentBytes(att.sizeBytes) }}
                </span>
                <button
                  type="button"
                  class="pending-att-remove"
                  :aria-label="`Remove ${att.name}`"
                  @click="store.removeChatAttachment(att.id)"
                >
                  <AppIcon name="close" size="11" />
                </button>
              </div>
            </div>

            <textarea
              id="chat-composer-input"
              ref="textareaRef"
              v-model="store.state.chatInput"
              class="composer-textarea"
              rows="1"
              placeholder="Type your message, paste links directly, or drop files... (Enter to send)"
              :disabled="store.state.chatSending"
              @input="handleInput"
              @keydown="handleKeydown"
              @paste="handleComposerPaste"
            ></textarea>

            <input
              id="chat-file-input"
              ref="fileInputRef"
              type="file"
              multiple
              class="hidden-file-input"
              accept="text/*,image/*,audio/*,.md,.json,.csv,.ts,.js,.py,.yaml,.yml,.txt,.log,.wav,.mp3,.ogg,.m4a,.webp,.png,.jpg,.jpeg"
              @change="onFileInputChange"
            />

            <div class="composer-bottom-bar">
              <div class="composer-left-tools">
                <button
                  id="chat-attach-file-btn"
                  type="button"
                  class="composer-tool-btn"
                  title="Attach text, image, or audio file"
                  aria-label="Attach file"
                  :disabled="store.state.chatSending"
                  @click="triggerFilePicker"
                >
                  <AppIcon name="paperclip" size="13" />
                  <span>File</span>
                </button>
                <span class="toolbar-hint">
                  <kbd>Enter</kbd> send &bull; Paste links &amp; drop files
                  anytime
                </span>
              </div>

              <button
                v-if="store.state.chatSending"
                id="chat-cancel-btn"
                type="button"
                class="composer-send-btn composer-cancel-btn"
                aria-label="Stop generation"
                @click="store.cancelChatGeneration()"
              >
                <AppIcon name="close" size="14" />
                <span>Stop</span>
              </button>

              <button
                v-else
                id="chat-send-btn"
                class="composer-send-btn"
                :disabled="!canSendMessage"
                aria-label="Send message"
                @click="store.sendChatMessage()"
              >
                <AppIcon name="send" size="14" />
                <span>Send</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chat-workspace {
  display: flex;
  flex-direction: row;
  height: 100%;
  flex: 1;
  background-color: transparent;
  color: var(--text-primary);
  min-height: 0;
  min-width: 0;
  position: relative;
}

.chat-main-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  min-width: 0;
  min-height: 0;
  position: relative;
}

.chat-drop-overlay {
  position: absolute;
  inset: 10px;
  z-index: 40;
  border-radius: var(--radius-md);
  border: 2px dashed rgba(56, 189, 248, 0.6);
  background: rgba(12, 16, 22, 0.78);
  backdrop-filter: blur(12px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.chat-drop-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: var(--text-primary);
  text-align: center;
}

.drop-title {
  font-size: 0.92rem;
  font-weight: 600;
}

.drop-sub {
  font-size: 0.76rem;
  color: var(--text-muted);
}

.chat-header {
  height: 54px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 104px 0 18px;
  border-bottom: none;
  background: transparent;
  flex-shrink: 0;
  position: relative;
  z-index: 50;
  min-width: 0;
  gap: 8px;
  -webkit-app-region: drag;
}

.chat-header button,
.chat-header .model-selector-container,
.chat-header .model-dropdown-menu {
  -webkit-app-region: no-drag;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1 1 auto;
  overflow: visible;
}

.agent-avatar-badge {
  width: 28px;
  height: 28px;
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  border: none;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-primary);
  flex-shrink: 0;
}

.agent-meta {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
  min-width: 0;
  overflow: hidden;
}

.agent-headline {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.agent-name {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.agent-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-success);
  flex-shrink: 0;
}

.agent-subtitle {
  font-size: 0.72rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Model Selector */
.model-selector-container {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.model-selector-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 3px 9px;
  background: var(--bg-surface);
  border: none;
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.74rem;
  font-family: var(--font-family-mono);
  cursor: pointer;
  transition: all var(--transition-fast);
  user-select: none;
}

.model-selector-trigger:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.model-selector-trigger.is-open {
  box-shadow: 0 0 0 2px rgba(6, 182, 212, 0.2);
  background: var(--bg-hover);
}

.provider-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  display: inline-block;
}

.dot-gemini {
  background: #06b6d4;
  box-shadow: 0 0 6px rgba(6, 182, 212, 0.6);
}

.dot-openai {
  background: #10a37f;
  box-shadow: 0 0 6px rgba(16, 163, 127, 0.6);
}

.dot-anthropic {
  background: #d97706;
  box-shadow: 0 0 6px rgba(217, 119, 6, 0.6);
}

.model-name-text {
  font-size: 0.72rem;
  font-weight: 500;
  letter-spacing: -0.01em;
}

.model-chevron {
  color: var(--text-muted);
  transition: transform var(--transition-fast);
}

.model-chevron.chevron-rotated {
  transform: rotate(180deg);
  color: var(--text-primary);
}

/* Native select for accessibility / automation */
.model-native-select {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
  pointer-events: none;
}

/* Floating Dropdown */
.model-dropdown-menu {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  width: 310px;
  max-width: calc(100vw - 32px);
  max-height: min(420px, calc(100vh - 140px));
  overflow-y: auto;
  background: rgba(18, 22, 29, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-md);
  box-shadow: var(--glass-specular), var(--glass-shadow);
  padding: 10px;
  z-index: 120;
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  animation: dropdownIn 0.15s ease-out;
}

@keyframes dropdownIn {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.dropdown-fade-enter-active,
.dropdown-fade-leave-active {
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}

.dropdown-fade-enter-from,
.dropdown-fade-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

.dropdown-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px 8px;
  margin-bottom: 6px;
}

.dropdown-header-title {
  font-size: 0.76rem;
  font-weight: 700;
  color: var(--text-primary);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.dropdown-header-hint {
  font-size: 0.68rem;
  color: var(--text-muted);
}

.dropdown-groups {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.model-provider-group {
  padding-bottom: 6px;
}

.model-provider-group:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.provider-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 8px;
  margin-bottom: 2px;
}

.provider-group-name {
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-secondary);
}

.provider-key-status {
  font-size: 0.65rem;
  padding: 1px 6px;
  border-radius: 9999px;
  font-weight: 500;
}

.provider-key-status.status-linked {
  background: rgba(16, 185, 129, 0.15);
  color: #10b981;
}

.provider-key-status.status-unlinked {
  background: rgba(239, 68, 68, 0.15);
  color: #ef4444;
}

.provider-models-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.model-option-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: transparent;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  text-align: left;
  transition: all var(--transition-fast);
  font-family: var(--font-family-mono);
}

.model-option-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.model-option-btn.is-selected {
  background: rgba(6, 182, 212, 0.12);
  color: #06b6d4;
  font-weight: 600;
}

.model-option-content {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.model-id {
  font-size: 0.75rem;
  white-space: nowrap;
}

.model-badge {
  font-size: 0.62rem;
  padding: 1px 5px;
  border-radius: 4px;
  font-family: var(--font-family-sans);
  font-weight: 500;
}

.badge-recommended {
  background: rgba(6, 182, 212, 0.18);
  color: #06b6d4;
}

.badge-pro {
  background: rgba(168, 85, 247, 0.18);
  color: #a855f7;
}

.check-icon {
  color: #06b6d4;
  flex-shrink: 0;
}

.dropdown-footer {
  margin-top: 8px;
  padding-top: 8px;
}

.manage-keys-link {
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  border: none;
  color: var(--text-secondary);
  font-size: 0.72rem;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.manage-keys-link:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

/* Empty state clickable model code button */
.model-code-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: transparent;
  border: none;
  cursor: pointer;
  padding: 0;
  vertical-align: middle;
}

.model-code-btn .model-code {
  transition: all var(--transition-fast);
}

.model-code-btn:hover .model-code {
  background: var(--bg-hover);
  color: #06b6d4;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.chat-action-btn {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  font-size: 0.75rem;
  color: var(--text-muted);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.chat-action-btn:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

/* Messages area */
.chat-messages {
  flex: 1 1 auto;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 16px 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}

.chat-stream-column {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 0 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

/* Empty State */
.chat-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 16px;
  text-align: center;
  margin-top: auto;
  margin-bottom: auto;
}

.empty-icon-shield {
  width: 48px;
  height: 48px;
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  border: none;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  margin-bottom: 14px;
}

.empty-title {
  font-size: 1rem;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 6px;
}

.empty-description {
  font-size: 0.825rem;
  color: var(--text-muted);
  margin-bottom: 20px;
}

.model-code {
  font-family: var(--font-family-mono);
  font-size: 0.75rem;
  color: var(--text-secondary);
  background: var(--bg-surface);
  padding: 2px 5px;
  border-radius: 4px;
}

.quick-prompts-container {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  max-width: 580px;
}

.quick-prompt-chip {
  padding: 6px 12px;
  background: var(--bg-surface);
  border: none;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: 0.78rem;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.quick-prompt-chip:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

/* Message Rows */
.message-row {
  display: flex;
  width: 100%;
}

.user-row {
  justify-content: flex-end;
}

.assistant-row {
  justify-content: flex-start;
}

.message-bubble {
  max-width: 82%;
  padding: 11px 15px;
  border-radius: var(--radius-md);
  font-size: 0.85rem;
  line-height: 1.55;
  position: relative;
  border: none;
  box-shadow: var(--glass-specular), var(--glass-shadow-sm);
}

.user-row .message-bubble {
  background: var(--bg-elevated);
  color: var(--text-primary);
}

.assistant-row .message-bubble {
  background: var(--bg-surface);
  color: var(--text-primary);
}

.message-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 4px;
  font-size: 0.72rem;
}

.role-label {
  font-weight: 600;
  color: var(--text-secondary);
}

.meta-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.time-label {
  color: var(--text-muted);
}

.copy-msg-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px;
  background: transparent;
  color: var(--text-muted);
  border-radius: 4px;
  cursor: pointer;
  opacity: 0.5;
  transition: all var(--transition-fast);
}

.message-bubble:hover .copy-msg-btn,
.copy-msg-btn:focus-visible {
  opacity: 1;
}

.copy-msg-btn:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.copied-label {
  font-size: 0.68rem;
  color: var(--accent-success);
}

.message-content {
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
}

/* Loading bubble */
.loading-bubble {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 14px;
}

.loading-label {
  font-size: 0.78rem;
  color: var(--text-muted);
}

.typing-dots {
  display: flex;
  align-items: center;
  gap: 4px;
}

.typing-dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--text-muted);
  animation: pulse 1.2s infinite ease-in-out;
}

.typing-dot:nth-child(2) {
  animation-delay: 0.2s;
}

.typing-dot:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes pulse {
  0%,
  100% {
    opacity: 0.3;
    transform: scale(0.8);
  }
  50% {
    opacity: 1;
    transform: scale(1.1);
  }
}

/* Fallback & Error bar */
.chat-fallback-bar {
  max-width: 820px;
  margin: 0 auto 8px auto;
  width: calc(100% - 32px);
  padding: 7px 12px;
  background: rgba(16, 185, 129, 0.12);
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.78rem;
  color: var(--text-primary);
}

.chat-error-bar {
  max-width: 820px;
  margin: 0 auto 10px auto;
  width: calc(100% - 32px);
  padding: 8px 12px;
  background: rgba(239, 68, 68, 0.12);
  border: none;
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.8rem;
  color: var(--text-primary);
}

.error-content {
  display: flex;
  align-items: center;
  gap: 8px;
}

.error-icon {
  color: var(--accent-danger);
}

.error-dismiss-btn {
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 2px;
  display: flex;
  align-items: center;
}

.error-dismiss-btn:hover {
  color: var(--text-primary);
}

/* Composer */
.chat-composer-container {
  padding: 10px 16px 14px 16px;
  background: transparent;
  flex-shrink: 0;
}

.composer-column {
  max-width: 820px;
  width: 100%;
  min-width: 0;
  margin: 0 auto;
}

.composer-box {
  background: var(--glass-surface-strong);
  border: none;
  border-radius: var(--radius-md);
  box-shadow: var(--glass-specular), var(--glass-shadow-sm);
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition:
    box-shadow var(--transition-fast),
    background-color var(--transition-fast);
}

.composer-box:focus-within {
  background: var(--glass-input-focus);
  box-shadow:
    0 0 0 2px var(--focus-ring),
    var(--glass-shadow-sm);
}

.composer-textarea {
  width: 100%;
  background: transparent;
  border: none;
  outline: none;
  color: var(--text-primary);
  font-family: inherit;
  font-size: 0.85rem;
  line-height: 1.45;
  resize: none;
  min-height: 44px;
  max-height: 160px;
}

.composer-textarea::placeholder {
  color: var(--text-muted);
}

.composer-bottom-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 4px;
  gap: 8px;
}

.toolbar-hint {
  font-size: 0.7rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.toolbar-hint kbd {
  background: var(--bg-elevated);
  border: none;
  border-radius: 3px;
  padding: 1px 4px;
  font-size: 0.65rem;
  color: var(--text-secondary);
}

.composer-send-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border: none;
  border-radius: var(--radius-sm);
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
  transition: all var(--transition-fast);
}

.composer-send-btn:hover:not(:disabled) {
  opacity: 0.9;
}

.composer-send-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.composer-cancel-btn {
  background: rgba(239, 68, 68, 0.16);
  color: var(--danger-text, #ef4444);
}

.dropdown-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
  margin-bottom: 6px;
}

.dropdown-search-ico {
  position: absolute;
  left: 8px;
  color: var(--text-muted);
  pointer-events: none;
}

.dropdown-search-input {
  width: 100%;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-sm);
  padding: 5px 8px 5px 26px;
  font-size: 0.72rem;
  color: var(--text-primary);
  outline: none;
}

.msg-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 6px;
}

.msg-image-preview {
  max-width: 240px;
  max-height: 170px;
  border-radius: var(--radius-sm);
  object-fit: cover;
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.msg-audio-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.msg-audio-player {
  height: 28px;
  max-width: 240px;
}

.msg-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 0.72rem;
  color: var(--text-secondary);
}

.att-chip-url {
  font-size: 0.66rem;
  color: #38bdf8;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-inline-link {
  color: #38bdf8;
  text-decoration: underline;
  text-decoration-color: rgba(56, 189, 248, 0.45);
  text-underline-offset: 2px;
  word-break: break-word;
  transition:
    color 0.14s ease,
    text-decoration-color 0.14s ease;
}

.chat-inline-link:hover {
  color: #7dd3fc;
  text-decoration-color: rgba(125, 211, 252, 0.85);
}

.prompt-link-hints {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.prompt-link-icon {
  color: #38bdf8;
  flex-shrink: 0;
}

.prompt-link-pill {
  font-size: 0.7rem;
  padding: 2px 8px;
  border-radius: var(--radius-xs);
  background: rgba(56, 189, 248, 0.1);
  border: 1px solid rgba(56, 189, 248, 0.25);
  max-width: 280px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pending-attachments-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pending-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(56, 189, 248, 0.12);
  border: 1px solid rgba(56, 189, 248, 0.25);
  font-size: 0.7rem;
  color: var(--text-primary);
}

.pending-att-name {
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pending-att-size {
  font-size: 0.64rem;
  color: var(--text-muted);
}

.pending-att-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 1px;
}

.pending-att-remove:hover {
  color: var(--text-primary);
}

.hidden-file-input {
  display: none;
}

.composer-left-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.composer-tool-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.04);
  color: var(--text-secondary);
  font-size: 0.72rem;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.composer-tool-btn:hover:not(:disabled),
.composer-tool-btn.is-active {
  background: var(--bg-hover);
  color: var(--text-primary);
  border-color: rgba(255, 255, 255, 0.18);
}

.composer-tool-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* Tool confirm bar */
.tool-confirm-bar {
  background: rgba(245, 158, 11, 0.1);
}

.tool-confirm-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* Chat Responsive Media Queries */
@media (max-width: 640px) {
  .agent-subtitle {
    display: none;
  }
  .chat-action-btn span {
    display: none;
  }
  .chat-action-btn {
    padding: 4px;
  }
  .message-bubble {
    max-width: 92%;
  }
}

@media (max-height: 650px) {
  .chat-empty-state {
    padding: 14px 12px;
  }
  .empty-icon-shield {
    width: 34px;
    height: 34px;
    margin-bottom: 8px;
  }
  .empty-title {
    font-size: 0.95rem;
    margin-bottom: 4px;
  }
  .empty-description {
    font-size: 0.78rem;
    margin-bottom: 12px;
  }
  .quick-prompts-container {
    gap: 6px;
  }
  .quick-prompt-chip {
    padding: 4px 8px;
    font-size: 0.75rem;
  }
}
</style>
