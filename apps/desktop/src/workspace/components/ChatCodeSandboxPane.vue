<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  CodeExecutionMode,
  CodeExecutionResult,
  CodeMissingLocalImport,
  CodePackageInfo,
  CodePreviewLanguage,
} from "@vrm/platform-contracts";
import { detectMissingLocalImports } from "@vrm/shared";
import AppIcon from "../../components/AppIcon.vue";
import {
  buildClientSandboxHtml,
  getCodeLanguageLabel,
  type CodeArtifactBlock,
} from "../chat/code-artifact-parser.js";
import { tokenizeCodeSyntax } from "../chat/code-syntax-highlighter.js";

interface ConsoleLogEntry {
  id: number;
  level: "log" | "info" | "warn" | "error";
  text: string;
  count: number;
}

const MAX_CONSOLE_LOGS = 100;

const props = withDefaults(
  defineProps<{
    artifact: CodeArtifactBlock;
    authenticated: boolean;
    conversationId?: string;
    widthPx?: number;
    resizerSide?: "left" | "right" | "both";
    moduleOrderIndex?: number;
    isCentered?: boolean;
    isOverlay?: boolean;
    overlayAnchor?: "left" | "right";
    overlayOffsetPx?: number;
    isExpanded?: boolean;
  }>(),
  {
    conversationId: "",
    widthPx: 420,
    resizerSide: "left",
    moduleOrderIndex: 2,
    isCentered: false,
    isOverlay: false,
    overlayAnchor: "right",
    overlayOffsetPx: 0,
    isExpanded: false,
  },
);

const emit = defineEmits<{
  (e: "close"): void;
  (e: "toggle-expand"): void;
  (e: "resize-start", event: MouseEvent, side: "left" | "right"): void;
  (e: "resize-reset"): void;
  (e: "resize-step", deltaPx: number): void;
}>();

const paneInlineStyle = computed(() => {
  const base: Record<string, string | number> = {
    width: `${props.widthPx}px`,
    order: props.moduleOrderIndex,
  };
  if (props.isOverlay) {
    if (props.overlayAnchor === "left") {
      base.left = `${props.overlayOffsetPx}px`;
    } else {
      base.right = `${props.overlayOffsetPx}px`;
    }
  }
  return base;
});

function handleResizerKeydown(
  event: KeyboardEvent,
  side: "left" | "right",
): void {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  const step = event.shiftKey ? 24 : 12;
  const sign = event.key === "ArrowRight" ? 1 : -1;
  emit("resize-step", side === "right" ? sign * step : -sign * step);
}

const store = useAppStore();

const editableCode = ref(props.artifact.code);
const viewMode = ref<"split" | "code" | "output">("split");
const copied = ref(false);
const isRunning = ref(false);
const runningMode = ref<CodeExecutionMode | null>(null);
const highlightLayerRef = ref<HTMLPreElement | null>(null);
const previewIframeRef = ref<HTMLIFrameElement | null>(null);
const previewUrl = ref<string | null>(null);
const fallbackSrcdoc = ref<string | null>(null);
const activePreviewId = ref<string | null>(null);
const consoleLogs = ref<ConsoleLogEntry[]>([]);
const pythonResult = ref<CodeExecutionResult | null>(null);
const runnerError = ref<string | null>(null);
const compileSessionId = ref<string | null>(null);
const sessionExpiresAt = ref<string | null>(null);
const resolvedWebPackages = ref<CodePackageInfo[]>([]);
const missingLocalFiles = ref<CodeMissingLocalImport[]>([]);
const previewWarnings = ref<string[]>([]);
const isResolvingPreview = ref(false);

let logSeq = 0;
let activeExecController: AbortController | null = null;
let previewEpoch = 0;
let lastTouchHeartbeatAt = 0;

const sessionScopeKey = computed(
  () => `conv:${props.conversationId || "default"}`,
);

const highlightedTokens = computed(() =>
  tokenizeCodeSyntax(editableCode.value, props.artifact.language),
);

function syncEditorScroll(event: Event): void {
  const target = event.target as HTMLTextAreaElement | null;
  if (!target || !highlightLayerRef.value) return;
  highlightLayerRef.value.scrollTop = target.scrollTop;
  highlightLayerRef.value.scrollLeft = target.scrollLeft;
}

const languageLabel = computed(() =>
  getCodeLanguageLabel(props.artifact.language),
);
const isHtmlLike = computed(() => props.artifact.previewLanguage !== null);
const isPython = computed(() => props.artifact.language === "python");

const lineCount = computed(() => {
  if (!editableCode.value) return 0;
  return editableCode.value.split("\n").length;
});

const codeBytesLabel = computed(() => {
  const bytes = new TextEncoder().encode(editableCode.value).length;
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
});

const pythonStatusLabel = computed(() => {
  if (isRunning.value) {
    return runningMode.value === "compile"
      ? "Checking Syntax..."
      : "Installing Packages & Running...";
  }
  const res = pythonResult.value;
  if (!res) return "Ready — click Run to execute";
  if (res.errorCode === "python_unavailable") return "Python Unavailable";
  if (res.errorCode === "package_install_failed")
    return "Package Install Failed";
  if (res.timedOut) return `Timed Out (${res.durationMs} ms)`;
  if (res.truncated) return "Output Truncated (64 KB cap)";
  if (!res.compileOk) return "Syntax Error";
  if (res.mode === "compile" && res.ok) return "Syntax OK (Compiled)";
  if (res.ok) return `Exited 0 (${res.durationMs} ms)`;
  return `Exited ${res.exitCode ?? 1} (${res.durationMs} ms)`;
});

const pythonStatusClass = computed(() => {
  if (isRunning.value) return "status-running";
  const res = pythonResult.value;
  if (!res) return "status-idle";
  if (res.ok) return "status-ok";
  return "status-err";
});

function appendConsoleLog(level: ConsoleLogEntry["level"], text: string): void {
  const next = consoleLogs.value;
  const last = next[next.length - 1];
  if (last && last.level === level && last.text === text) {
    last.count += 1;
    return;
  }
  logSeq += 1;
  if (next.length >= MAX_CONSOLE_LOGS) {
    next.shift();
  }
  next.push({ id: logSeq, level, text, count: 1 });
}

function handleSandboxMessage(event: MessageEvent): void {
  if (
    !previewIframeRef.value ||
    event.source !== previewIframeRef.value.contentWindow
  ) {
    return;
  }
  const data = event.data as
    | { source?: string; type?: string; level?: string; text?: string }
    | undefined;
  if (!data || data.source !== "ycw-code-sandbox") return;

  if (data.type === "interaction") {
    const now = Date.now();
    if (
      props.authenticated &&
      compileSessionId.value &&
      now - lastTouchHeartbeatAt >= 45_000
    ) {
      lastTouchHeartbeatAt = now;
      void store.touchCodeSession(compileSessionId.value).then((dto) => {
        if (dto?.expiresAt) sessionExpiresAt.value = dto.expiresAt;
      });
    }
    return;
  }

  const lv =
    data.level === "error" || data.level === "warn" || data.level === "info"
      ? data.level
      : "log";
  appendConsoleLog(lv, String(data.text || ""));
}

async function releaseActivePreview(): Promise<void> {
  const id = activePreviewId.value;
  activePreviewId.value = null;
  previewUrl.value = null;
  fallbackSrcdoc.value = null;
  if (id && props.authenticated) {
    await store.deleteCodePreview(id);
  }
}

function abortActiveExecution(): void {
  if (activeExecController) {
    activeExecController.abort();
    activeExecController = null;
  }
  isRunning.value = false;
  runningMode.value = null;
}

async function renderHtmlPreview(): Promise<void> {
  const previewLang: CodePreviewLanguage | null =
    props.artifact.previewLanguage;
  if (!previewLang) return;

  const epoch = ++previewEpoch;
  runnerError.value = null;
  consoleLogs.value = [];
  resolvedWebPackages.value = [];
  missingLocalFiles.value = [];
  previewWarnings.value = [];
  isResolvingPreview.value = true;

  await releaseActivePreview();
  if (epoch !== previewEpoch) {
    isResolvingPreview.value = false;
    return;
  }

  if (props.authenticated) {
    try {
      const created = await store.createCodePreview(
        previewLang,
        editableCode.value,
        {
          sessionId: compileSessionId.value || undefined,
          scopeKey: sessionScopeKey.value,
          autoResolvePackages: true,
        },
      );
      if (epoch !== previewEpoch) {
        void store.deleteCodePreview(created.previewId);
        return;
      }
      activePreviewId.value = created.previewId;
      previewUrl.value = created.previewUrl;
      compileSessionId.value = created.sessionId;
      sessionExpiresAt.value = created.sessionExpiresAt;
      resolvedWebPackages.value = created.resolvedPackages || [];
      missingLocalFiles.value = created.missingLocalFiles || [];
      previewWarnings.value = created.warnings || [];
      fallbackSrcdoc.value = null;
      isResolvingPreview.value = false;
      return;
    } catch {
      // Fall back to isolated srcdoc if server preview is unavailable
    }
  }

  if (epoch !== previewEpoch) {
    isResolvingPreview.value = false;
    return;
  }
  missingLocalFiles.value = detectMissingLocalImports(editableCode.value);
  previewUrl.value = null;
  fallbackSrcdoc.value = buildClientSandboxHtml(
    previewLang,
    editableCode.value,
  );
  isResolvingPreview.value = false;
}

async function runPython(mode: CodeExecutionMode): Promise<void> {
  if (!isPython.value) return;
  abortActiveExecution();

  const controller = new AbortController();
  activeExecController = controller;
  isRunning.value = true;
  runningMode.value = mode;
  runnerError.value = null;

  try {
    const result = await store.executeCodeSnippet(
      {
        language: "python",
        code: editableCode.value,
        mode,
        sessionId: compileSessionId.value || undefined,
        scopeKey: sessionScopeKey.value,
        autoInstallPackages: mode === "run",
      },
      controller.signal,
    );
    if (activeExecController !== controller) return;
    pythonResult.value = result;
    if (result.sessionId) {
      compileSessionId.value = result.sessionId;
    }
    if (result.sessionExpiresAt) {
      sessionExpiresAt.value = result.sessionExpiresAt;
    }
    if (result.errorCode === "python_unavailable") {
      runnerError.value =
        result.errorMessage || "Python interpreter not found on this host.";
    }
  } catch (err: any) {
    if (err?.name === "AbortError") return;
    runnerError.value = err?.message || "Failed to execute Python snippet.";
  } finally {
    if (activeExecController === controller) {
      activeExecController = null;
      isRunning.value = false;
      runningMode.value = null;
    }
  }
}

async function resetCompileSession(): Promise<void> {
  const sid = compileSessionId.value;
  compileSessionId.value = null;
  sessionExpiresAt.value = null;
  resolvedWebPackages.value = [];
  missingLocalFiles.value = [];
  previewWarnings.value = [];
  if (sid && props.authenticated) {
    await store.deleteCodeSession(sid);
  }
  if (isHtmlLike.value) {
    await renderHtmlPreview();
  } else if (isPython.value && props.authenticated) {
    await runPython("compile");
  }
}

async function runPrimaryAction(): Promise<void> {
  if (isHtmlLike.value) {
    if (viewMode.value === "code") viewMode.value = "split";
    await renderHtmlPreview();
  } else if (isPython.value) {
    if (viewMode.value === "code") viewMode.value = "split";
    await runPython("run");
  }
}

async function copySourceCode(): Promise<void> {
  try {
    await navigator.clipboard.writeText(editableCode.value);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 1600);
  } catch {
    // Ignore clipboard unavailability
  }
}

function resetToOriginal(): void {
  editableCode.value = props.artifact.code;
  if (isHtmlLike.value) {
    void renderHtmlPreview();
  } else if (isPython.value) {
    void runPython("compile");
  }
}

watch(
  () => [props.artifact.id, props.artifact.code],
  () => {
    abortActiveExecution();
    editableCode.value = props.artifact.code;
    consoleLogs.value = [];
    pythonResult.value = null;
    runnerError.value = null;
    viewMode.value = props.artifact.isRunnable ? "split" : "code";

    if (isHtmlLike.value) {
      void renderHtmlPreview();
    } else if (isPython.value && props.authenticated) {
      void runPython("compile");
    } else {
      void releaseActivePreview();
    }
  },
  { immediate: true },
);

onMounted(() => {
  if (typeof window !== "undefined") {
    window.addEventListener("message", handleSandboxMessage);
  }
});

onBeforeUnmount(() => {
  previewEpoch += 1;
  abortActiveExecution();
  void releaseActivePreview();
  consoleLogs.value = [];
  pythonResult.value = null;
  if (typeof window !== "undefined") {
    window.removeEventListener("message", handleSandboxMessage);
  }
});
</script>

<template>
  <aside
    id="chat-code-sandbox-pane"
    class="chat-code-pane"
    :class="{
      'is-centered': isCentered,
      'resizer-right': resizerSide === 'right',
      'is-overlay': isOverlay,
      'is-expanded': isExpanded,
      'anchor-left': isOverlay && overlayAnchor === 'left',
      'anchor-right': isOverlay && overlayAnchor === 'right',
    }"
    :style="paneInlineStyle"
    aria-label="Code Artifact & Live Runner"
  >
    <div
      v-if="resizerSide === 'left' || resizerSide === 'both'"
      id="chat-sandbox-resizer"
      class="pane-resizer edge-left"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize code compiler pane"
      tabindex="0"
      title="Drag to resize Code Runner (double-click to reset)"
      @mousedown.prevent="emit('resize-start', $event, 'left')"
      @dblclick="emit('resize-reset')"
      @keydown="handleResizerKeydown($event, 'left')"
    ></div>

    <div
      v-if="resizerSide === 'right' || resizerSide === 'both'"
      :id="
        resizerSide === 'right'
          ? 'chat-sandbox-resizer'
          : 'chat-sandbox-resizer-right'
      "
      class="pane-resizer edge-right"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize code compiler pane"
      tabindex="0"
      title="Drag to resize Code Runner (double-click to reset)"
      @mousedown.prevent="emit('resize-start', $event, 'right')"
      @dblclick="emit('resize-reset')"
      @keydown="handleResizerKeydown($event, 'right')"
    ></div>
    <header class="code-pane-header">
      <div class="code-pane-title-row">
        <span class="code-lang-pill">{{ languageLabel }}</span>
        <span class="code-pane-title" :title="artifact.title">{{
          artifact.title
        }}</span>
        <span class="code-meta-pill"
          >{{ lineCount }}L &bull; {{ codeBytesLabel }}</span
        >
      </div>

      <div class="code-pane-toolbar">
        <div
          v-if="artifact.isRunnable"
          class="code-view-tabs"
          role="tablist"
          aria-label="Code Pane Layout"
        >
          <button
            id="code-pane-tab-split"
            type="button"
            role="tab"
            :aria-selected="viewMode === 'split'"
            :class="['pane-tab-btn', { 'is-active': viewMode === 'split' }]"
            @click="viewMode = 'split'"
          >
            Split
          </button>
          <button
            id="code-pane-tab-code"
            type="button"
            role="tab"
            :aria-selected="viewMode === 'code'"
            :class="['pane-tab-btn', { 'is-active': viewMode === 'code' }]"
            @click="viewMode = 'code'"
          >
            Code
          </button>
          <button
            id="code-pane-tab-output"
            type="button"
            role="tab"
            :aria-selected="viewMode === 'output'"
            :class="['pane-tab-btn', { 'is-active': viewMode === 'output' }]"
            @click="viewMode = 'output'"
          >
            {{ isHtmlLike ? "Preview" : "Output" }}
          </button>
        </div>

        <div class="code-pane-actions">
          <button
            v-if="isPython"
            id="code-pane-compile-btn"
            type="button"
            class="pane-btn"
            :disabled="isRunning"
            title="Check Python syntax without running"
            @click="runPython('compile')"
          >
            <AppIcon name="check-circle" size="12" />
            <span>Check</span>
          </button>

          <button
            v-if="artifact.isRunnable"
            id="code-pane-run-btn"
            type="button"
            class="pane-btn pane-btn-primary"
            :disabled="isRunning && runningMode === 'run'"
            :title="
              isHtmlLike
                ? 'Compile & refresh live preview'
                : 'Compile & run Python'
            "
            @click="runPrimaryAction"
          >
            <AppIcon :name="isHtmlLike ? 'refresh' : 'play'" size="12" />
            <span>{{
              isRunning && runningMode === "run"
                ? "Running..."
                : isHtmlLike
                  ? "Render"
                  : "Run"
            }}</span>
          </button>

          <button
            v-if="editableCode !== artifact.code"
            id="code-pane-reset-btn"
            type="button"
            class="pane-btn"
            title="Reset edits to agent output"
            @click="resetToOriginal"
          >
            <AppIcon name="rotate-ccw" size="12" />
          </button>

          <button
            id="code-pane-copy-btn"
            type="button"
            class="pane-btn"
            :title="copied ? 'Copied' : 'Copy code'"
            @click="copySourceCode"
          >
            <AppIcon :name="copied ? 'check' : 'copy'" size="12" />
            <span>{{ copied ? "Copied" : "Copy" }}</span>
          </button>

          <button
            id="code-pane-expand-btn"
            type="button"
            class="pane-btn"
            :class="{ 'is-active': isExpanded || isOverlay }"
            :title="
              isExpanded
                ? 'Restore docked width'
                : 'Expand compiler over adjacent chat pane'
            "
            :aria-pressed="isExpanded"
            @click="emit('toggle-expand')"
          >
            <AppIcon :name="isExpanded ? 'minimize' : 'maximize'" size="12" />
            <span>{{ isExpanded ? "Dock" : "Expand" }}</span>
          </button>

          <button
            id="code-pane-close-btn"
            type="button"
            class="pane-btn"
            title="Close code pane (releases preview memory)"
            aria-label="Close code pane"
            @click="emit('close')"
          >
            <AppIcon name="close" size="13" />
          </button>
        </div>
      </div>
    </header>

    <div class="code-pane-body" :class="`mode-${viewMode}`">
      <!-- Editable Source Code Buffer -->
      <section
        v-if="viewMode !== 'output'"
        class="code-editor-section"
        aria-label="Source Code"
      >
        <div class="code-editor-stage">
          <pre
            ref="highlightLayerRef"
            class="code-highlight-layer"
            aria-hidden="true"
          ><code><span
            v-for="(tok, idx) in highlightedTokens"
            :key="idx"
            :class="`tok-${tok.type}`"
          >{{ tok.text }}</span><span v-if="editableCode.endsWith('\n')"> </span></code></pre>
          <textarea
            id="code-pane-source-editor"
            v-model="editableCode"
            class="code-source-textarea"
            spellcheck="false"
            aria-label="Editable code snippet"
            @scroll="syncEditorScroll"
          ></textarea>
        </div>
      </section>

      <!-- Live Execution / Preview Section -->
      <section
        v-if="artifact.isRunnable && viewMode !== 'code'"
        class="code-output-section"
        aria-label="Live Compilation Output"
      >
        <!-- HTML / SVG / JS Isolated Iframe Preview -->
        <template v-if="isHtmlLike">
          <div class="output-subheader">
            <span class="output-title">
              <AppIcon name="eye" size="12" />
              <span>{{
                isResolvingPreview
                  ? "Resolving Packages..."
                  : "Sandboxed Live Preview"
              }}</span>
            </span>
            <div class="output-badges">
              <button
                v-if="compileSessionId"
                id="code-pane-reset-session-btn"
                type="button"
                class="session-reset-btn"
                title="Clear temporary session packages & cache immediately (auto-cleans after idle)"
                @click="resetCompileSession"
              >
                Clear Session
              </button>
              <span class="sandbox-badge">Isolated</span>
            </div>
          </div>

          <div
            v-if="resolvedWebPackages.length > 0 || previewWarnings.length > 0"
            class="session-packages-bar"
          >
            <span
              v-for="pkg in resolvedWebPackages"
              :key="`${pkg.name}-${pkg.status}`"
              :class="['pkg-chip', `pkg-${pkg.status}`]"
              :title="pkg.detail || `${pkg.name} (${pkg.source})`"
            >
              {{ pkg.name }} &bull; {{ pkg.status }}
            </span>
            <span
              v-for="(warn, wIdx) in previewWarnings"
              :key="wIdx"
              class="pkg-chip pkg-failed"
              :title="warn"
            >
              {{ warn }}
            </span>
          </div>

          <div
            v-if="missingLocalFiles.length > 0"
            id="code-pane-missing-imports"
            class="missing-imports-banner"
            role="alert"
          >
            <div class="missing-imports-title">
              Missing Local User Imports ({{ missingLocalFiles.length }})
            </div>
            <ul class="missing-imports-list">
              <li
                v-for="item in missingLocalFiles"
                :key="`${item.kind}-${item.specifier}`"
                class="missing-import-item"
              >
                <code>{{ item.specifier }}</code>
                <span class="missing-kind-pill">{{ item.kind }}</span>
                <span class="missing-hint">{{ item.suggestion }}</span>
              </li>
            </ul>
          </div>

          <div class="iframe-stage">
            <iframe
              v-if="previewUrl || fallbackSrcdoc"
              id="code-pane-html-iframe"
              ref="previewIframeRef"
              class="sandbox-iframe"
              sandbox="allow-scripts"
              :src="previewUrl || undefined"
              :srcdoc="!previewUrl ? fallbackSrcdoc || undefined : undefined"
              title="Isolated HTML Live Preview"
            ></iframe>
          </div>

          <div v-if="consoleLogs.length > 0" class="sandbox-console">
            <div class="console-header">
              <span>Console ({{ consoleLogs.length }})</span>
              <button
                type="button"
                class="console-clear-btn"
                @click="consoleLogs = []"
              >
                Clear
              </button>
            </div>
            <div class="console-lines">
              <div
                v-for="entry in consoleLogs"
                :key="entry.id"
                :class="['console-line', `lv-${entry.level}`]"
              >
                [{{ entry.level }}] {{ entry.text }}
                <span v-if="entry.count > 1" class="console-repeat-badge"
                  >&times;{{ entry.count }}</span
                >
              </div>
            </div>
          </div>
        </template>

        <!-- Python Direct Compile & Execute Output -->
        <template v-else-if="isPython">
          <div class="output-subheader">
            <span class="output-title">
              <AppIcon name="terminal" size="12" />
              <span>Python Runner</span>
            </span>
            <span :class="['py-status-badge', pythonStatusClass]">
              {{ pythonStatusLabel }}
            </span>
          </div>

          <div v-if="runnerError" class="runner-error-banner" role="alert">
            {{ runnerError }}
          </div>

          <div class="py-metrics-row" v-if="pythonResult">
            <span v-if="pythonResult.pythonVersion" class="metric-chip">
              Python {{ pythonResult.pythonVersion }}
            </span>
            <span class="metric-chip">
              Compile: {{ pythonResult.compileOk ? "OK" : "Failed" }}
            </span>
            <span
              v-if="pythonResult.peakMemoryKb !== undefined"
              class="metric-chip"
            >
              Peak Traced RAM: {{ pythonResult.peakMemoryKb }} KB
            </span>
            <span
              v-for="pkg in pythonResult.installedPackages || []"
              :key="`py-pkg-${pkg.name}`"
              :class="['pkg-chip', `pkg-${pkg.status}`]"
            >
              {{ pkg.name }} &bull; {{ pkg.status }}
            </span>
            <span
              v-for="missing in pythonResult.missingPackages || []"
              :key="`py-need-${missing}`"
              class="pkg-chip pkg-pending"
              title="Will install into temporary session on Run"
            >
              Needs: {{ missing }}
            </span>
            <button
              v-if="compileSessionId"
              id="code-pane-reset-session-btn"
              type="button"
              class="session-reset-btn"
              title="Clear temporary Python packages immediately (auto-cleans after idle)"
              @click="resetCompileSession"
            >
              Clear Session
            </button>
          </div>

          <div class="py-output-scroll">
            <div v-if="pythonResult?.stdout" class="py-stream-block">
              <div class="stream-label">stdout</div>
              <pre id="code-pane-py-stdout" class="stream-pre">{{
                pythonResult.stdout
              }}</pre>
            </div>

            <div v-if="pythonResult?.stderr" class="py-stream-block is-err">
              <div class="stream-label">stderr</div>
              <pre id="code-pane-py-stderr" class="stream-pre">{{
                pythonResult.stderr
              }}</pre>
            </div>

            <div
              v-if="
                pythonResult &&
                !pythonResult.stdout &&
                !pythonResult.stderr &&
                !runnerError
              "
              class="py-empty-output"
            >
              {{
                pythonResult.mode === "compile"
                  ? "Syntax check passed cleanly. Click Run to execute."
                  : "Program finished with no output."
              }}
            </div>

            <div v-if="!pythonResult && !runnerError" class="py-empty-output">
              Click <strong>Run</strong> to compile and execute in an isolated
              ephemeral Python process (0 MB idle RAM).
            </div>
          </div>
        </template>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.chat-code-pane {
  position: relative;
  max-width: calc(100% - 12px);
  flex-shrink: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 280px;
  min-height: 0;
  background: var(--glass-surface);
  border-left: 1px solid var(--liquid-glass-border);
  backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-shadow-sm);
}

.chat-code-pane.is-overlay {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 45;
  max-width: calc(100% - 8px);
  box-shadow: -14px 0 36px rgba(0, 0, 0, 0.28);
}

.chat-code-pane.is-overlay.anchor-left {
  box-shadow: 14px 0 36px rgba(0, 0, 0, 0.28);
}

.chat-code-pane.is-expanded {
  max-width: 100%;
}

.pane-btn.is-active {
  background: var(--btn-info-bg);
  border-color: var(--btn-info-border);
  color: var(--btn-info-fg);
}

.chat-code-pane.resizer-right {
  border-left: none;
  border-right: 1px solid var(--liquid-glass-border);
}

.chat-code-pane.is-centered {
  border-left: 1px solid var(--liquid-glass-border);
  border-right: 1px solid var(--liquid-glass-border);
}

.pane-resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 7px;
  z-index: 25;
  cursor: col-resize;
}

.pane-resizer.edge-left {
  left: -3px;
}

.pane-resizer.edge-right {
  right: -3px;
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

.code-pane-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 14px 8px 14px;
  border-bottom: 1px solid var(--liquid-glass-border);
  flex-shrink: 0;
}

.code-pane-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.code-lang-pill {
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--btn-info-bg);
  border: 1px solid var(--btn-info-border);
  color: var(--btn-info-fg);
  flex-shrink: 0;
}

.code-pane-title {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.code-meta-pill {
  font-size: 0.68rem;
  color: var(--text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

.code-pane-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.code-view-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--bg-tertiary);
}

.pane-tab-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 0.7rem;
  font-weight: 500;
  padding: 3px 8px;
  border-radius: 4px;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.pane-tab-btn.is-active {
  background: var(--btn-surface-bg);
  color: var(--text-primary);
  box-shadow: var(--shadow-sm);
}

.code-pane-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
}

.pane-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--btn-surface-border);
  background: var(--btn-surface-bg);
  color: var(--btn-surface-text);
  font-size: 0.72rem;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.pane-btn:hover:not(:disabled) {
  background: var(--btn-surface-hover-bg);
  border-color: var(--btn-surface-hover-border);
}

.pane-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.pane-btn-primary {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-color: transparent;
}

.pane-btn-primary:hover:not(:disabled) {
  opacity: 0.9;
  background: var(--btn-primary-bg);
}

.code-pane-body {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.code-editor-section {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1 1 48%;
  border-bottom: 1px solid var(--liquid-glass-border);
}

.code-pane-body.mode-code .code-editor-section {
  flex: 1 1 100%;
  border-bottom: none;
}

.code-editor-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  background: var(--bg-tertiary);
}

.code-highlight-layer,
.code-source-textarea {
  box-sizing: border-box;
  margin: 0;
  padding: 12px 14px;
  font-family: var(--font-family-mono);
  font-size: 0.76rem;
  line-height: 1.5;
  tab-size: 2;
  letter-spacing: 0;
  word-spacing: 0;
  white-space: pre;
  border: none;
}

.code-highlight-layer {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  color: var(--text-primary);
  z-index: 0;
}

.code-highlight-layer code {
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
}

.code-source-textarea {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  resize: none;
  outline: none;
  overflow: auto;
  background: transparent;
  color: transparent;
  -webkit-text-fill-color: transparent;
  caret-color: var(--text-primary);
}

.code-source-textarea::selection {
  background: rgba(56, 189, 248, 0.28);
}

.tok-plain {
  color: var(--text-primary);
}

.tok-keyword {
  color: var(--syntax-keyword, #c586c0);
  font-weight: 500;
}

.tok-builtin {
  color: var(--syntax-builtin, #4fc1ff);
}

.tok-string {
  color: var(--syntax-string, #ce9178);
}

.tok-comment {
  color: var(--syntax-comment, #6a9955);
  font-style: italic;
}

.tok-number {
  color: var(--syntax-number, #b5cea8);
}

.tok-tag {
  color: var(--syntax-tag, #569cd6);
}

.tok-attr {
  color: var(--syntax-attr, #9cdcfe);
}

.tok-operator {
  color: var(--syntax-operator, #d4d4d4);
}

.code-output-section {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1 1 52%;
  background: var(--bg-secondary);
}

.code-pane-body.mode-output .code-output-section {
  flex: 1 1 100%;
}

.output-subheader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--liquid-glass-border);
  font-size: 0.72rem;
  flex-shrink: 0;
}

.output-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
  color: var(--text-secondary);
}

.sandbox-badge {
  font-size: 0.64rem;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--btn-success-bg);
  border: 1px solid var(--btn-success-border);
  color: var(--btn-success-fg);
  font-weight: 600;
}

.output-badges {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.session-reset-btn {
  border: 1px solid var(--liquid-glass-border);
  background: var(--bg-surface);
  color: var(--text-muted);
  font-size: 0.62rem;
  padding: 1px 6px;
  border-radius: 999px;
  cursor: pointer;
}

.session-reset-btn:hover {
  color: var(--text-primary);
  border-color: var(--accent-cyan);
}

.session-packages-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--liquid-glass-border);
  background: var(--bg-surface);
  flex-shrink: 0;
}

.pkg-chip {
  font-size: 0.64rem;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--bg-tertiary);
  border: 1px solid var(--liquid-glass-border);
  color: var(--text-secondary);
}

.pkg-chip.pkg-installed,
.pkg-chip.pkg-cached {
  background: var(--btn-success-bg);
  border-color: var(--btn-success-border);
  color: var(--btn-success-fg);
}

.pkg-chip.pkg-pending {
  background: var(--btn-info-bg);
  border-color: var(--btn-info-border);
  color: var(--btn-info-fg);
}

.pkg-chip.pkg-failed {
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
}

.missing-imports-banner {
  padding: 7px 10px;
  border-bottom: 1px solid var(--liquid-glass-border);
  background: rgba(245, 158, 11, 0.14);
  color: var(--text-primary);
  font-size: 0.7rem;
  flex-shrink: 0;
}

.missing-imports-title {
  font-weight: 700;
  color: #f59e0b;
  margin-bottom: 4px;
}

.missing-imports-list {
  margin: 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.missing-import-item {
  line-height: 1.35;
}

.missing-kind-pill {
  display: inline-block;
  margin: 0 5px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 0.62rem;
  background: var(--bg-tertiary);
  color: var(--text-muted);
}

.missing-hint {
  color: var(--text-secondary);
}

.iframe-stage {
  flex: 1 1 auto;
  min-height: 140px;
  background: #ffffff;
  position: relative;
  overflow: hidden;
}

.sandbox-iframe {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: none;
  display: block;
  background: #ffffff;
}

.console-repeat-badge {
  display: inline-block;
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--bg-tertiary);
  color: var(--text-muted);
  font-size: 0.62rem;
}

.sandbox-console {
  max-height: 120px;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--liquid-glass-border);
  background: var(--bg-surface);
  flex-shrink: 0;
}

.console-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 3px 10px;
  font-size: 0.66rem;
  font-weight: 600;
  color: var(--text-muted);
}

.console-clear-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 0.66rem;
  cursor: pointer;
}

.console-lines {
  overflow-y: auto;
  padding: 4px 10px 6px 10px;
  font-family: var(--font-family-mono);
  font-size: 0.7rem;
  line-height: 1.4;
}

.console-line.lv-error {
  color: var(--accent-danger);
}

.console-line.lv-warn {
  color: var(--accent-warning);
}

.py-status-badge {
  font-size: 0.66rem;
  padding: 1px 7px;
  border-radius: 999px;
  font-weight: 600;
}

.py-status-badge.status-ok {
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.py-status-badge.status-err {
  background: var(--status-error-bg);
  color: var(--status-error-fg);
}

.py-status-badge.status-running {
  background: var(--btn-info-bg);
  color: var(--btn-info-fg);
}

.py-status-badge.status-idle {
  background: var(--bg-surface);
  color: var(--status-muted-text);
}

.runner-error-banner {
  margin: 8px 12px 0 12px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
  font-size: 0.74rem;
}

.py-metrics-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 12px 0 12px;
}

.metric-chip {
  font-size: 0.66rem;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-surface);
  border: 1px solid var(--liquid-glass-border);
  color: var(--text-secondary);
}

.py-output-scroll {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.py-stream-block {
  border-radius: var(--radius-sm);
  background: var(--bg-tertiary);
  padding: 8px 10px;
}

.py-stream-block.is-err {
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
}

.stream-label {
  font-size: 0.64rem;
  font-weight: 700;
  text-transform: uppercase;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.stream-pre {
  margin: 0;
  font-family: var(--font-family-mono);
  font-size: 0.74rem;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}

.py-empty-output {
  font-size: 0.75rem;
  color: var(--text-muted);
  line-height: 1.45;
}

@media (max-width: 860px) {
  .chat-code-pane {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(92%, 440px);
    z-index: 60;
  }
}
</style>
