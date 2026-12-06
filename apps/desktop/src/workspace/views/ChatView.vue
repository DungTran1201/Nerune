<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { AIProviderId } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import ChatCodeSandboxPane from "../components/ChatCodeSandboxPane.vue";
import ChatComposer from "../components/ChatComposer.vue";
import ChatConversationSidebar from "../components/ChatConversationSidebar.vue";
import ChatMessageList from "../components/ChatMessageList.vue";
import { processSelectedFile } from "../chat/attachment-processor.js";
import {
  SANDBOX_DEFAULT_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
} from "../chat/chat-layout-prefs.js";
import {
  parseMessageArtifacts,
  type CodeArtifactBlock,
  type ParsedMessagePart,
} from "../chat/code-artifact-parser.js";
import { useChatLayoutState } from "../chat/useChatLayoutState.js";

const store = useAppStore();
const composerRef = ref<InstanceType<typeof ChatComposer> | null>(null);
const copiedMsgId = ref<string | null>(null);
const copiedArtifactId = ref<string | null>(null);
const activeCodeArtifact = ref<CodeArtifactBlock | null>(null);
const activeCodeOwnerMsgId = ref<string | null>(null);
const dismissedAutoMessageIds = new Set<string>();
let lastAutoOpenedMsgId: string | null = null;

const {
  layoutPrefs,
  activeResizeTarget,
  moduleOrderIndex,
  isSandboxCentered,
  sidebarResizerSide,
  sandboxResizerSide,
  updateLayoutPrefs,
  resetLayoutPrefs,
  startSidebarResize,
  startSandboxResize,
  stepSidebarWidth,
  stepSandboxWidth,
} = useChatLayoutState(activeCodeArtifact);

const isDraggingFiles = ref(false);
const dragDepth = ref(0);
const isModelMenuOpen = ref(false);

const defaultAgent = {
  id: "agent_aiko",
  name: "Aiko",
  personality: "Warm, perceptive, and supportive",
  preferredModel: "",
  preferredProvider: "gemini" as const,
};

const activeAgent = computed(
  () =>
    store.state.agents.find((a) => a.id === store.state.activeAgentId) ||
    store.state.agents[0] ||
    defaultAgent,
);

const quickPrompts = [
  "What tasks should we focus on today?",
  "Review my open objectives and reminders.",
  "Can you help me brainstorm ideas?",
];

async function ingestFiles(fileList: FileList | File[]) {
  for (const file of Array.from(fileList)) {
    try {
      const att = await processSelectedFile(file);
      store.addChatAttachment(att);
    } catch (err: any) {
      store.state.chatError = err?.message || `Failed to attach ${file.name}`;
    }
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

function setQuickPrompt(promptText: string) {
  store.state.chatInput = promptText;
  composerRef.value?.focusAndResize();
}

async function copyMessage(id: string, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedMsgId.value = id;
    setTimeout(() => {
      if (copiedMsgId.value === id) copiedMsgId.value = null;
    }, 1800);
  } catch {
    // Clipboard permission fallback
  }
}

async function copyCodeArtifact(artifact: CodeArtifactBlock) {
  try {
    await navigator.clipboard.writeText(artifact.code);
    copiedArtifactId.value = artifact.id;
    setTimeout(() => {
      if (copiedArtifactId.value === artifact.id) copiedArtifactId.value = null;
    }, 1600);
  } catch {
    // Clipboard fallback
  }
}

function getMessageParts(msg: {
  id: string;
  role: string;
  content: string;
  status?: string;
}): ParsedMessagePart[] {
  if (msg.role !== "assistant") {
    return msg.content ? [{ type: "text", text: msg.content }] : [];
  }
  return parseMessageArtifacts(msg.content, {
    messageId: msg.id,
    cacheable: msg.status !== "streaming",
  });
}

const latestRunnableArtifact = computed<{
  messageId: string;
  artifact: CodeArtifactBlock;
} | null>(() => {
  for (let i = store.state.messages.length - 1; i >= 0; i -= 1) {
    const msg = store.state.messages[i];
    if (!msg || msg.role !== "assistant" || msg.status === "streaming") {
      continue;
    }
    const parts = getMessageParts(msg);
    for (let j = parts.length - 1; j >= 0; j -= 1) {
      const part = parts[j];
      if (part?.type === "code" && part.artifact.isRunnable) {
        return { messageId: msg.id, artifact: part.artifact };
      }
    }
  }
  return null;
});

function openCodeArtifact(artifact: CodeArtifactBlock, messageId: string) {
  activeCodeArtifact.value = artifact;
  activeCodeOwnerMsgId.value = messageId;
}

function closeCodePane() {
  if (activeCodeOwnerMsgId.value) {
    if (dismissedAutoMessageIds.size > 100) {
      dismissedAutoMessageIds.clear();
    }
    dismissedAutoMessageIds.add(activeCodeOwnerMsgId.value);
  }
  activeCodeArtifact.value = null;
  activeCodeOwnerMsgId.value = null;
}

function toggleCodePane() {
  if (activeCodeArtifact.value) {
    closeCodePane();
    return;
  }
  if (latestRunnableArtifact.value) {
    openCodeArtifact(
      latestRunnableArtifact.value.artifact,
      latestRunnableArtifact.value.messageId,
    );
  }
}

async function selectModel(model: string, provider: AIProviderId) {
  isModelMenuOpen.value = false;
  await store.setChatModel(model, provider);
}

function navigateToModelManager() {
  isModelMenuOpen.value = false;
  store.setTab("connections");
}

watch(
  () => store.state.activeConversationId,
  () => {
    activeCodeArtifact.value = null;
    activeCodeOwnerMsgId.value = null;
    lastAutoOpenedMsgId = null;
    dismissedAutoMessageIds.clear();
  },
);

watch(
  [
    () => store.state.messages.length,
    () => store.state.messages[store.state.messages.length - 1]?.id,
    () => store.state.messages[store.state.messages.length - 1]?.status,
    () => store.state.messages[store.state.messages.length - 1]?.content,
  ],
  () => {
    if (store.state.messages.length === 0) {
      activeCodeArtifact.value = null;
      activeCodeOwnerMsgId.value = null;
      lastAutoOpenedMsgId = null;
      dismissedAutoMessageIds.clear();
      return;
    }

    const latest = store.state.messages[store.state.messages.length - 1];
    if (
      !latest ||
      latest.role !== "assistant" ||
      latest.status === "streaming" ||
      latest.id === lastAutoOpenedMsgId ||
      dismissedAutoMessageIds.has(latest.id) ||
      !layoutPrefs.value.autoOpenCodePane
    ) {
      return;
    }

    const parts = getMessageParts(latest);
    const runnable = parts.filter(
      (p): p is Extract<ParsedMessagePart, { type: "code" }> =>
        p.type === "code" && p.artifact.isComplete && p.artifact.isRunnable,
    );
    if (runnable.length > 0) {
      const target = runnable[runnable.length - 1]!.artifact;
      lastAutoOpenedMsgId = latest.id;
      openCodeArtifact(target, latest.id);
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  activeCodeArtifact.value = null;
  activeCodeOwnerMsgId.value = null;
  dismissedAutoMessageIds.clear();
});
</script>

<template>
  <div
    class="chat-workspace"
    :class="{
      'has-code-pane': activeCodeArtifact !== null,
      'is-code-centered': isSandboxCentered,
      'is-compact': layoutPrefs.compactMode,
      'is-resizing': activeResizeTarget !== null,
    }"
  >
    <header class="chat-header chat-unified-header">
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
      </div>

      <div class="header-actions">
        <button
          v-if="activeCodeArtifact"
          id="chat-center-code-quick-btn"
          type="button"
          class="chat-action-btn"
          :class="{ 'is-active': layoutPrefs.centerCodeOnArtifact }"
          title="Center Code Runner between Conversations and Chat"
          @click="
            updateLayoutPrefs({
              centerCodeOnArtifact: !layoutPrefs.centerCodeOnArtifact,
            })
          "
        >
          <AppIcon name="layers" size="13" />
          <span>{{
            layoutPrefs.centerCodeOnArtifact ? "Centered" : "Center Code"
          }}</span>
        </button>

        <button
          v-if="latestRunnableArtifact || activeCodeArtifact"
          id="chat-code-pane-toggle-btn"
          type="button"
          class="chat-action-btn"
          :class="{ 'is-active': activeCodeArtifact !== null }"
          :title="activeCodeArtifact ? 'Close Code Runner' : 'Open Code Runner'"
          @click="toggleCodePane"
        >
          <AppIcon name="code" size="13" />
          <span>{{ activeCodeArtifact ? "Hide Code" : "Code Runner" }}</span>
        </button>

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

    <div class="chat-panes-stage">
      <ChatConversationSidebar
        :conversations="store.state.conversations"
        :active-conversation-id="store.state.activeConversationId"
        :open="store.state.conversationSidebarOpen"
        :layout-prefs="layoutPrefs"
        :resizer-side="sidebarResizerSide"
        :width-px="layoutPrefs.sidebarWidth"
        :module-order-index="moduleOrderIndex('conversations')"
        @new-conversation="store.createConversation()"
        @select-conversation="store.selectConversation"
        @rename-conversation="store.renameConversation"
        @toggle-pin="store.togglePinConversation"
        @delete-conversation="store.deleteConversation"
        @close="store.toggleConversationSidebar(false)"
        @update-layout-prefs="updateLayoutPrefs"
        @reset-layout-prefs="resetLayoutPrefs"
        @resize-start="startSidebarResize"
        @resize-reset="
          updateLayoutPrefs({ sidebarWidth: SIDEBAR_DEFAULT_WIDTH })
        "
        @resize-step="stepSidebarWidth"
      />

      <div
        class="chat-main-pane"
        :style="{ order: moduleOrderIndex('chat') }"
        @dragenter.prevent="handleDragEnter"
        @dragover.prevent="handleDragOver"
        @dragleave="handleDragLeave"
        @drop.prevent="handleDrop"
      >
        <div v-if="isDraggingFiles" class="chat-drop-overlay" role="status">
          <div class="chat-drop-card">
            <AppIcon name="paperclip" size="24" />
            <span class="drop-title">Drop files to attach to conversation</span>
            <span class="drop-sub"
              >Supports text, code, documents, images, and audio clips</span
            >
          </div>
        </div>

        <ChatMessageList
          :agent-name="activeAgent.name"
          :preferred-model="activeAgent.preferredModel || ''"
          :messages="store.state.messages"
          :chat-sending="store.state.chatSending"
          :active-tool-status="store.state.activeToolStatus"
          :active-artifact-id="activeCodeArtifact?.id || null"
          :copied-msg-id="copiedMsgId"
          :copied-artifact-id="copiedArtifactId"
          :quick-prompts="quickPrompts"
          @toggle-model-dropdown="isModelMenuOpen = !isModelMenuOpen"
          @select-quick-prompt="setQuickPrompt"
          @copy-message="copyMessage"
          @copy-artifact="copyCodeArtifact"
          @open-artifact="openCodeArtifact"
        />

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

        <ChatComposer
          ref="composerRef"
          v-model:chat-input="store.state.chatInput"
          v-model:model-menu-open="isModelMenuOpen"
          :chat-sending="store.state.chatSending"
          :preferred-model="activeAgent.preferredModel || ''"
          :preferred-provider="activeAgent.preferredProvider"
          :pending-attachments="store.state.pendingAttachments"
          :model-connections="store.state.modelConnections"
          :secrets="store.state.secrets"
          :local-models="store.state.localModels"
          @send="store.sendChatMessage()"
          @cancel="store.cancelChatGeneration()"
          @remove-attachment="store.removeChatAttachment"
          @ingest-files="ingestFiles"
          @select-model="selectModel"
          @navigate-to-model-manager="navigateToModelManager"
        />
      </div>

      <ChatCodeSandboxPane
        v-if="activeCodeArtifact"
        :artifact="activeCodeArtifact"
        :authenticated="store.state.isAuthenticated && !store.state.isGuest"
        :width-px="layoutPrefs.sandboxWidth"
        :resizer-side="sandboxResizerSide"
        :module-order-index="moduleOrderIndex('sandbox')"
        :is-centered="isSandboxCentered"
        @close="closeCodePane"
        @resize-start="startSandboxResize"
        @resize-reset="
          updateLayoutPrefs({ sandboxWidth: SANDBOX_DEFAULT_WIDTH })
        "
        @resize-step="stepSandboxWidth"
      />
    </div>
  </div>
</template>

<style src="../chat/chat-view.css"></style>
