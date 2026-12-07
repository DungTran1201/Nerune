<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import type {
  AIProviderId,
  ChatAttachment,
  LocalModelItem,
  ModelConnection,
  ProviderSecretItem,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import {
  formatAttachmentBytes,
  tokenizeMessageLinks,
  type MessageSegment,
} from "../chat/chat-links.js";
import { useChatModelCatalog } from "../chat/useChatModelCatalog.js";

const props = defineProps<{
  chatInput: string;
  chatSending: boolean;
  preferredModel: string;
  preferredProvider?: AIProviderId;
  pendingAttachments: ChatAttachment[];
  modelConnections: ModelConnection[];
  secrets: ProviderSecretItem[];
  localModels: LocalModelItem[];
  modelMenuOpen: boolean;
}>();

const emit = defineEmits<{
  "update:chatInput": [value: string];
  "update:modelMenuOpen": [open: boolean];
  send: [];
  cancel: [];
  removeAttachment: [id: string];
  ingestFiles: [files: FileList | File[]];
  selectModel: [model: string, provider: AIProviderId];
  navigateToModelManager: [];
}>();

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const modelDropdownRef = ref<HTMLDivElement | null>(null);

const { modelSearchQuery, modelGroups, filteredModelGroups } =
  useChatModelCatalog({
    modelConnections: () => props.modelConnections,
    secrets: () => props.secrets,
    localModels: () => props.localModels,
  });

const localInput = computed({
  get: () => props.chatInput,
  set: (value: string) => emit("update:chatInput", value),
});

const canSendMessage = computed(
  () =>
    !props.chatSending &&
    (props.chatInput.trim().length > 0 || props.pendingAttachments.length > 0),
);

const detectedPromptUrls = computed(() => {
  const tokens = tokenizeMessageLinks(props.chatInput || "");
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

function adjustTextareaHeight() {
  if (textareaRef.value) {
    textareaRef.value.style.height = "auto";
    const newHeight = Math.min(textareaRef.value.scrollHeight, 160);
    textareaRef.value.style.height = `${Math.max(newHeight, 44)}px`;
  }
}

function focusAndResize() {
  nextTick(() => {
    adjustTextareaHeight();
    textareaRef.value?.focus();
  });
}

function handleInput() {
  adjustTextareaHeight();
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (canSendMessage.value) {
      emit("send");
      nextTick(() => {
        if (textareaRef.value) {
          textareaRef.value.style.height = "44px";
        }
      });
    }
  }
}

function triggerFilePicker() {
  fileInputRef.value?.click();
}

function onFileInputChange(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    emit("ingestFiles", input.files);
    input.value = "";
  }
}

function handleComposerPaste(event: ClipboardEvent) {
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
    emit("ingestFiles", files);
  }
}

function toggleModelDropdown() {
  const next = !props.modelMenuOpen;
  emit("update:modelMenuOpen", next);
  if (!next) {
    modelSearchQuery.value = "";
  }
}

function chooseModel(model: string, provider: AIProviderId) {
  emit("update:modelMenuOpen", false);
  emit("selectModel", model, provider);
}

function onNativeSelectChange(event: Event) {
  const chosenModel = (event.target as HTMLSelectElement).value;
  for (const group of modelGroups.value) {
    if (group.models.includes(chosenModel)) {
      chooseModel(chosenModel, group.provider);
      return;
    }
  }
}

function handleClickOutside(event: MouseEvent) {
  if (
    props.modelMenuOpen &&
    modelDropdownRef.value &&
    !modelDropdownRef.value.contains(event.target as Node)
  ) {
    emit("update:modelMenuOpen", false);
  }
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && props.modelMenuOpen) {
    emit("update:modelMenuOpen", false);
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

defineExpose({ focusAndResize });
</script>

<template>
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
          v-if="pendingAttachments.length > 0"
          id="chat-pending-attachments"
          class="pending-attachments-row"
        >
          <div
            v-for="att in pendingAttachments"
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
              @click="emit('removeAttachment', att.id)"
            >
              <AppIcon name="close" size="11" />
            </button>
          </div>
        </div>

        <textarea
          id="chat-composer-input"
          ref="textareaRef"
          v-model="localInput"
          class="composer-textarea"
          rows="1"
          placeholder="Type your message, paste links directly, or drop files... (Enter to send)"
          :disabled="chatSending"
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
              :disabled="chatSending"
              @click="triggerFilePicker"
            >
              <AppIcon name="paperclip" size="13" />
              <span>File</span>
            </button>

            <!-- Interactive Model Selector (Composer Bottom Bar) -->
            <div ref="modelDropdownRef" class="model-selector-container">
              <button
                id="chat-model-selector-btn"
                type="button"
                class="model-selector-trigger"
                :class="{ 'is-open': modelMenuOpen }"
                :title="`Active model: ${preferredModel}. Click to switch.`"
                aria-haspopup="listbox"
                :aria-expanded="modelMenuOpen"
                @click.stop="toggleModelDropdown"
              >
                <span
                  class="provider-dot"
                  :class="`dot-${preferredProvider || 'gemini'}`"
                ></span>
                <span class="model-name-text">{{ preferredModel }}</span>
                <span
                  class="model-chevron"
                  :class="{ 'chevron-rotated': modelMenuOpen }"
                >
                  <AppIcon name="chevron-down" size="12" />
                </span>
              </button>

              <select
                id="chat-model-select"
                class="model-native-select"
                :value="preferredModel"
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

              <transition name="dropdown-fade">
                <div
                  v-if="modelMenuOpen"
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
                          :class="{ 'is-selected': preferredModel === m }"
                          role="option"
                          :aria-selected="preferredModel === m"
                          @click="chooseModel(m, group.provider)"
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
                            v-if="preferredModel === m"
                            name="check"
                            size="13"
                            class="check-icon"
                          />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div class="dropdown-footer">
                    <button
                      id="chat-manage-keys-btn"
                      type="button"
                      class="manage-keys-link"
                      @click="
                        emit('update:modelMenuOpen', false);
                        emit('navigateToModelManager');
                      "
                    >
                      <AppIcon name="connections" size="13" />
                      <span>Open Model Manager &rarr;</span>
                    </button>
                  </div>
                </div>
              </transition>
            </div>

            <span class="toolbar-hint">
              <kbd>Enter</kbd> send &bull; Paste links &amp; drop files anytime
            </span>
          </div>

          <button
            v-if="chatSending"
            id="chat-cancel-btn"
            type="button"
            class="composer-send-btn composer-cancel-btn"
            aria-label="Stop generation"
            @click="emit('cancel')"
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
            @click="emit('send')"
          >
            <AppIcon name="send" size="14" />
            <span>Send</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
