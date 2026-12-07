<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import type { ChatMessage } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import { isSafeHttpUrl, tokenizeMessageLinks } from "../chat/chat-links.js";
import {
  getCodeLanguageLabel,
  parseMessageArtifacts,
  type CodeArtifactBlock,
  type ParsedMessagePart,
} from "../chat/code-artifact-parser.js";
import { tokenizeCodeSyntax } from "../chat/code-syntax-highlighter.js";

const props = defineProps<{
  agentName: string;
  preferredModel: string;
  messages: ChatMessage[];
  chatSending: boolean;
  activeToolStatus: string | null;
  activeArtifactId: string | null;
  copiedMsgId: string | null;
  copiedArtifactId: string | null;
  quickPrompts: string[];
}>();

const emit = defineEmits<{
  toggleModelDropdown: [];
  selectQuickPrompt: [prompt: string];
  copyMessage: [id: string, content: string];
  copyArtifact: [artifact: CodeArtifactBlock];
  openArtifact: [artifact: CodeArtifactBlock, messageId: string];
}>();

const messageContainer = ref<HTMLDivElement | null>(null);

function scrollToBottom() {
  nextTick(() => {
    if (messageContainer.value) {
      messageContainer.value.scrollTop = messageContainer.value.scrollHeight;
    }
  });
}

watch(
  () => props.messages.length,
  () => {
    scrollToBottom();
  },
);

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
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
</script>

<template>
  <div
    ref="messageContainer"
    class="chat-messages"
    role="log"
    aria-live="polite"
  >
    <div class="chat-stream-column">
      <!-- Empty State with Quick Prompts -->
      <div v-if="messages.length === 0" class="chat-empty-state">
        <div class="empty-icon-shield" aria-hidden="true">
          <AppIcon name="chat" size="28" stroke-width="1.5" />
        </div>
        <h2 class="empty-title">Conversation with {{ agentName }}</h2>
        <p class="empty-description">
          Your personal companion is ready. Active model:
          <button
            id="empty-state-model-btn"
            type="button"
            class="model-code-btn"
            title="Click to switch model"
            @click.stop="emit('toggleModelDropdown')"
          >
            <code class="model-code">{{ preferredModel }}</code>
            <AppIcon name="chevron-down" size="11" />
          </button>
        </p>

        <div class="quick-prompts-container">
          <button
            v-for="prompt in quickPrompts"
            :key="prompt"
            class="quick-prompt-chip"
            @click="emit('selectQuickPrompt', prompt)"
          >
            {{ prompt }}
          </button>
        </div>
      </div>

      <!-- Messages List -->
      <div
        v-for="msg in messages"
        :key="msg.id"
        :class="[
          'message-row',
          msg.role === 'user' ? 'user-row' : 'assistant-row',
        ]"
      >
        <div class="message-bubble">
          <div class="message-meta">
            <span class="role-label">{{
              msg.role === "user" ? "You" : agentName
            }}</span>
            <div class="meta-right">
              <span class="time-label">{{ formatTime(msg.timestamp) }}</span>
              <button
                class="copy-msg-btn"
                :title="
                  copiedMsgId === msg.id
                    ? 'Copied to clipboard'
                    : 'Copy message'
                "
                :aria-label="copiedMsgId === msg.id ? 'Copied' : 'Copy message'"
                @click="emit('copyMessage', msg.id, msg.content)"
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
                v-if="att.kind === 'image' && att.dataBase64 && att.mimeType"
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
              v-for="(part, pIdx) in getMessageParts(msg)"
              :key="`${msg.id}_p_${pIdx}`"
            >
              <div
                v-if="part.type === 'code'"
                class="chat-code-card"
                :class="{
                  'is-active-artifact': activeArtifactId === part.artifact.id,
                }"
              >
                <div class="code-card-header">
                  <div class="code-card-meta">
                    <span class="code-card-lang">{{
                      getCodeLanguageLabel(part.artifact.language)
                    }}</span>
                    <span class="code-card-title">{{
                      part.artifact.title
                    }}</span>
                    <span class="code-card-lines"
                      >{{ part.artifact.lineCount }} lines</span
                    >
                  </div>
                  <div class="code-card-actions">
                    <button
                      type="button"
                      class="code-card-btn"
                      :title="
                        copiedArtifactId === part.artifact.id
                          ? 'Copied'
                          : 'Copy code'
                      "
                      @click="emit('copyArtifact', part.artifact)"
                    >
                      <AppIcon
                        :name="
                          copiedArtifactId === part.artifact.id
                            ? 'check'
                            : 'copy'
                        "
                        size="11"
                      />
                      <span>{{
                        copiedArtifactId === part.artifact.id
                          ? "Copied"
                          : "Copy"
                      }}</span>
                    </button>
                    <button
                      type="button"
                      class="code-card-btn code-card-run-btn"
                      :data-artifact-id="part.artifact.id"
                      @click="emit('openArtifact', part.artifact, msg.id)"
                    >
                      <AppIcon
                        :name="part.artifact.isRunnable ? 'play' : 'code'"
                        size="11"
                      />
                      <span>{{
                        activeArtifactId === part.artifact.id
                          ? "Viewing"
                          : part.artifact.isRunnable
                            ? "Open & Run"
                            : "View Code"
                      }}</span>
                    </button>
                  </div>
                </div>
                <pre class="code-card-preview"><code><span
                  v-for="(tok, tIdx) in tokenizeCodeSyntax(part.artifact.code, part.artifact.language)"
                  :key="tIdx"
                  :class="`tok-${tok.type}`"
                >{{ tok.text }}</span></code></pre>
              </div>

              <template v-else>
                <template
                  v-for="(seg, idx) in tokenizeMessageLinks(part.text)"
                  :key="`${msg.id}_t_${pIdx}_${idx}`"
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
              </template>
            </template>
          </div>
        </div>
      </div>

      <!-- Sending / Thinking State -->
      <div v-if="chatSending" class="message-row assistant-row">
        <div class="message-bubble loading-bubble">
          <span class="loading-label">{{
            activeToolStatus || `${agentName} is thinking`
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
</template>
