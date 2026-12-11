<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { ToolSatelliteDefinition } from "../../galaxy/domain/celestial-body-model";

const props = defineProps<{
  satellite: ToolSatelliteDefinition;
  planetName: string;
  agentId?: string;
  hideBackLink?: boolean;
  backLabel?: string;
}>();

const emit = defineEmits<{
  (e: "back-to-planet"): void;
  (e: "expanded-change", expanded: boolean): void;
}>();

const expanded = ref(false);

function toggleExpanded() {
  expanded.value = !expanded.value;
  emit("expanded-change", expanded.value);
}

watch(
  () => props.satellite.id,
  () => {
    expanded.value = false;
    emit("expanded-change", false);
  },
);

const store = useAppStore();
const busy = ref(false);
const testRunning = ref(false);
const confirmedExecution = ref(false);
const testResult = ref<string | null>(null);
const actionError = ref<string | null>(null);
const testArgs = reactive<Record<string, string>>({});

const parameterEntries = computed(() => {
  if (!props.satellite.tool.parameters) return [];
  return Object.entries(props.satellite.tool.parameters);
});

watch(
  () => props.satellite.tool.id,
  () => {
    actionError.value = null;
    testResult.value = null;
    confirmedExecution.value = false;
    for (const k of Object.keys(testArgs)) delete testArgs[k];
    for (const [k, schema] of parameterEntries.value) {
      testArgs[k] = schema.default !== undefined ? String(schema.default) : "";
    }
  },
  { immediate: true },
);

const isSolaris = computed(() => props.satellite.tool.source === "f13-solaris");

const solarisDefinition = computed(() =>
  isSolaris.value
    ? (store.state.solarisTools.find((t) => t.id === props.satellite.tool.id) ??
      null)
    : null,
);

const sourceLabel = computed(() => {
  if (props.satellite.tool.source === "f13-solaris") {
    return "SOLARIS F13 Bridge (ADR-0021)";
  }
  if (props.satellite.tool.source === "f08-companion") {
    return "Companion Tool Registry (F08)";
  }
  return "DEMO Fixture";
});

const isNotExecutable = computed(
  () =>
    props.satellite.tool.status === "not_executable" ||
    props.satellite.tool.handlerAvailable === false ||
    (props.satellite.tool.source === "f13-solaris" &&
      !props.satellite.tool.agentAuthorized),
);

const canRunAuthorizedTest = computed(
  () =>
    !props.satellite.tool.isDemo &&
    Boolean(props.agentId) &&
    (props.satellite.tool.source === "f08-companion" ||
      props.satellite.tool.source === "f13-solaris") &&
    props.satellite.tool.handlerAvailable !== false &&
    props.satellite.tool.agentAuthorized &&
    props.satellite.tool.enabled &&
    props.satellite.tool.status === "ready",
);

function applyPreset(args: Record<string, unknown>) {
  for (const [key, val] of Object.entries(args)) {
    testArgs[key] = typeof val === "object" ? JSON.stringify(val) : String(val);
  }
}

const effectiveConfirmationRequired = computed(
  () =>
    props.satellite.tool.requiresConfirmation ||
    props.satellite.tool.confirmationPolicy === "always" ||
    props.satellite.tool.permissionLevel === "system",
);

async function toggleBindingEnabled() {
  if (props.satellite.tool.isDemo || !props.agentId) return;
  actionError.value = null;
  busy.value = true;
  try {
    const ok = isSolaris.value
      ? await store.updateAgentSolarisToolBinding(
          props.agentId,
          props.satellite.tool.id,
          { enabled: !props.satellite.tool.enabled },
        )
      : await store.updateAgentToolBinding(
          props.agentId,
          props.satellite.tool.id,
          { enabled: !props.satellite.tool.enabled },
        );
    if (!ok) {
      actionError.value =
        store.state.errorMessage || "Failed to toggle tool binding.";
    }
  } catch (err) {
    actionError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to toggle tool binding.";
  } finally {
    busy.value = false;
  }
}

async function updateConfirmationPolicy(policy: "inherit" | "always") {
  if (props.satellite.tool.isDemo || !props.agentId) return;
  actionError.value = null;
  busy.value = true;
  try {
    const ok = isSolaris.value
      ? await store.updateAgentSolarisToolBinding(
          props.agentId,
          props.satellite.tool.id,
          { confirmationPolicy: policy },
        )
      : await store.updateAgentToolBinding(
          props.agentId,
          props.satellite.tool.id,
          { confirmationPolicy: policy },
        );
    if (!ok) {
      actionError.value =
        store.state.errorMessage || "Failed to update confirmation policy.";
    }
  } catch (err) {
    actionError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to update confirmation policy.";
  } finally {
    busy.value = false;
  }
}

async function handleUnassign() {
  if (props.satellite.tool.isDemo || !props.agentId) return;
  actionError.value = null;
  busy.value = true;
  try {
    if (isSolaris.value) {
      await store.unassignSolarisToolFromAgent(
        props.agentId,
        props.satellite.tool.id,
      );
    } else {
      await store.unassignToolFromAgent(props.agentId, props.satellite.tool.id);
    }
    emit("back-to-planet");
  } catch (err) {
    actionError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to unassign tool.";
  } finally {
    busy.value = false;
  }
}

async function runAuthorizedTest() {
  if (!canRunAuthorizedTest.value || !props.agentId) return;
  if (effectiveConfirmationRequired.value && !confirmedExecution.value) {
    actionError.value = "Confirmation is required before running this tool.";
    return;
  }
  actionError.value = null;
  testResult.value = null;
  testRunning.value = true;
  try {
    const parsedArgs: Record<string, unknown> = {};
    for (const [k, schema] of parameterEntries.value) {
      const raw = testArgs[k] ?? "";
      if (!raw && !schema.required) continue;
      if (schema.type === "number") parsedArgs[k] = Number(raw);
      else if (schema.type === "boolean") parsedArgs[k] = raw === "true";
      else if (schema.type === "object" || schema.type === "array") {
        parsedArgs[k] = JSON.parse(raw || "{}");
      } else {
        parsedArgs[k] = raw;
      }
    }

    const res = isSolaris.value
      ? await store.executeSolarisToolForAgent(
          props.agentId,
          props.satellite.tool.id,
          parsedArgs,
          { confirmed: confirmedExecution.value },
        )
      : await store.executeTool(
          props.satellite.tool.id,
          parsedArgs,
          confirmedExecution.value,
          { agentId: props.agentId },
        );
    if (!res) {
      actionError.value = store.state.errorMessage || "Tool execution failed.";
      return;
    }
    if (res.success) {
      testResult.value =
        typeof res.result === "string"
          ? res.result
          : JSON.stringify(res.result ?? { ok: true }, null, 2);
    } else {
      actionError.value =
        res.error?.message || "Tool execution denied or failed.";
    }
  } catch (err) {
    actionError.value =
      err instanceof Error ? err.message : "Invalid tool test arguments.";
  } finally {
    testRunning.value = false;
  }
}
</script>

<template>
  <div
    id="galaxy-tool-inspector"
    class="resource-inspector"
    :class="{ expanded }"
  >
    <div class="split-panel">
      <!-- Column 1 (Left, Expanded): Description, Parameters & Test -->
      <div v-if="expanded" class="content-col">
        <div class="content-block">
          <div class="section-title">Description</div>
          <p class="desc">{{ satellite.tool.description }}</p>
        </div>

        <div
          v-if="
            solarisDefinition &&
            solarisDefinition.presets.length > 0 &&
            canRunAuthorizedTest
          "
          class="presets-row"
        >
          <button
            v-for="preset in solarisDefinition.presets"
            :key="preset.id"
            type="button"
            class="preset-chip-btn"
            @click="applyPreset(preset.args)"
          >
            {{ preset.label }}
          </button>
        </div>

        <div v-if="parameterEntries.length > 0" class="params-block">
          <div class="section-title">Parameters</div>
          <div
            v-for="[key, schema] in parameterEntries"
            :key="key"
            class="param-row"
          >
            <div class="param-top">
              <strong class="mono">{{ key }}</strong>
              <span class="param-type">{{ schema.type }}</span>
              <span v-if="schema.required" class="req-badge">required</span>
            </div>
            <div class="param-desc">{{ schema.description }}</div>
            <select
              v-if="
                canRunAuthorizedTest &&
                key === 'grantId' &&
                store.state.solarisGrants.length > 0
              "
              v-model="testArgs[key]"
              class="param-input"
            >
              <option value="">Select authorized grant...</option>
              <option
                v-for="g in store.state.solarisGrants"
                :key="g.grantId"
                :value="g.grantId"
              >
                {{ g.label }} ({{ g.grantId }})
              </option>
            </select>
            <input
              v-else-if="canRunAuthorizedTest"
              v-model="testArgs[key]"
              type="text"
              class="param-input"
              :placeholder="`Test value for ${key}...`"
            />
          </div>
        </div>

        <!-- Authorized Bridge / F08 Test Runner -->
        <div v-if="canRunAuthorizedTest" class="test-runner">
          <div class="section-title">
            {{
              isSolaris
                ? "Authorized F13 Solaris Execution"
                : "Authorized F08 Tool Test"
            }}
          </div>
          <label v-if="effectiveConfirmationRequired" class="confirm-check">
            <input v-model="confirmedExecution" type="checkbox" />
            <span
              >I confirm executing this action under Agent {{ agentId }}</span
            >
          </label>
          <button
            id="tool-test-run-btn"
            type="button"
            class="run-btn"
            :disabled="testRunning"
            @click="runAuthorizedTest"
          >
            {{
              testRunning
                ? "Executing..."
                : isSolaris
                  ? "Run Authorized F13 Tool"
                  : "Run Authorized F08 Test"
            }}
          </button>
          <pre v-if="testResult" class="result-pre">{{ testResult }}</pre>
        </div>
      </div>

      <!-- Column 2 (Right): Compact Summary & Action Controls -->
      <div class="controls-col">
        <div v-if="!hideBackLink" class="top-nav">
          <button
            type="button"
            class="back-link-btn"
            @click="emit('back-to-planet')"
          >
            {{ backLabel || `← Back to ${planetName}` }}
          </button>
        </div>

        <div class="header-block">
          <div class="badges-row">
            <span class="type-badge">TOOL</span>
            <span v-if="satellite.tool.isDemo" class="demo-badge">DEMO</span>
            <span v-else-if="isNotExecutable" class="not-exec-badge"
              >NOT_EXECUTABLE</span
            >
            <span v-else-if="satellite.tool.enabled" class="live-badge"
              >READY</span
            >
            <span v-else class="disabled-badge">DISABLED</span>
          </div>
          <h4>{{ satellite.tool.name }}</h4>
          <div class="meta-line">
            {{ satellite.tool.category }} ·
            {{ satellite.tool.permissionLevel }} ·
            {{
              effectiveConfirmationRequired ? "Confirm required" : "Auto-run"
            }}
          </div>
          <div class="meta-line">
            {{
              satellite.tool.agentAuthorized
                ? satellite.tool.enabled
                  ? "Bound & Enabled"
                  : "Bound (Disabled)"
                : "Catalog Only"
            }}
            · {{ sourceLabel }}
          </div>
        </div>

        <div v-if="satellite.tool.isDemo" class="notice-banner">
          Read-only Demo tool.
        </div>
        <div v-else-if="isNotExecutable" class="warn-banner">
          NOT_EXECUTABLE: Metadata-only or isolated F13 tool.
        </div>
        <div v-if="actionError" class="error-banner" role="alert">
          {{ actionError }}
        </div>

        <button
          id="tool-expand-btn"
          type="button"
          class="expand-btn"
          @click="toggleExpanded"
        >
          {{
            expanded
              ? "Hide Details & Test"
              : canRunAuthorizedTest
                ? "Expand Details & Test"
                : "Expand Description & Params"
          }}
        </button>

        <!-- Per-Agent Binding Controls (Saved Agents Only) -->
        <div
          v-if="
            !satellite.tool.isDemo && agentId && satellite.tool.agentAuthorized
          "
          class="binding-controls"
        >
          <div class="ctrl-row">
            <button
              id="tool-toggle-binding-btn"
              type="button"
              class="ctrl-btn"
              :disabled="busy"
              @click="toggleBindingEnabled"
            >
              {{
                satellite.tool.enabled
                  ? "Disable for Agent"
                  : "Enable for Agent"
              }}
            </button>
            <button
              id="tool-unassign-btn"
              type="button"
              class="ctrl-btn danger"
              :disabled="busy"
              @click="handleUnassign"
            >
              Unassign
            </button>
          </div>
          <div class="policy-row">
            <label for="tool-confirmation-policy">Confirmation Policy</label>
            <select
              id="tool-confirmation-policy"
              :value="satellite.tool.confirmationPolicy || 'inherit'"
              class="policy-select"
              :disabled="busy"
              @change="
                updateConfirmationPolicy(
                  ($event.target as HTMLSelectElement).value as
                    'inherit' | 'always',
                )
              "
            >
              <option value="inherit">Inherit Tool Default</option>
              <option value="always">Always Require Confirmation</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.resource-inspector {
  display: flex;
  flex-direction: column;
}

.split-panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}

.expanded .split-panel {
  grid-template-columns: minmax(0, 1.25fr) minmax(240px, 0.9fr);
  align-items: start;
}

.content-col,
.controls-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.content-block {
  padding: 8px 10px;
  border-radius: 7px;
  background: rgba(2, 6, 23, 0.22);
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.meta-line {
  margin-top: 3px;
  font-size: 0.68rem;
  color: #94a3b8;
  line-height: 1.35;
}

.expand-btn {
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid rgba(56, 189, 248, 0.35);
  background: rgba(56, 189, 248, 0.1);
  color: #bae6fd;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
}

.expand-btn:hover {
  background: rgba(56, 189, 248, 0.18);
}

.back-link-btn {
  background: transparent;
  border: none;
  color: #7dd3fc;
  font-size: 0.74rem;
  padding: 0;
  cursor: pointer;
}

.badges-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #67e8f9;
}

.demo-badge {
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.16);
  color: #7dd3fc;
}

.header-block h4 {
  margin: 0;
  font-size: 0.96rem;
  color: #f8fafc;
}

.desc {
  margin: 4px 0 0;
  font-size: 0.75rem;
  line-height: 1.45;
  color: #cbd5e1;
}

.notice-banner {
  padding: 7px 10px;
  border-radius: 7px;
  background: rgba(2, 6, 23, 0.22);
  border: 1px solid rgba(56, 189, 248, 0.25);
  font-size: 0.7rem;
  color: #94a3b8;
}

.kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.kv-item {
  padding: 8px;
  border-radius: 7px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.kv-item.full {
  grid-column: span 2;
}

.kv-label {
  font-size: 0.65rem;
  color: #94a3b8;
}

.kv-val {
  font-size: 0.74rem;
  color: #f8fafc;
  font-weight: 600;
}

.mono {
  font-family: var(--font-family-mono);
}

.params-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section-title {
  font-size: 0.71rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #94a3b8;
}

.param-row {
  padding: 8px;
  border-radius: 7px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.14);
}

.param-top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.74rem;
  color: #f8fafc;
}

.param-type {
  font-size: 0.65rem;
  color: #7dd3fc;
}

.req-badge {
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(245, 158, 11, 0.18);
  color: #fcd34d;
}

.param-desc {
  margin-top: 3px;
  font-size: 0.7rem;
  color: #94a3b8;
}

.not-exec-badge {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(245, 158, 11, 0.22);
  color: #fde68a;
  font-weight: 700;
}

.live-badge {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(16, 185, 129, 0.2);
  color: #6ee7b7;
  font-weight: 700;
}

.disabled-badge {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.2);
  color: #cbd5e1;
}

.warn-banner {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.35);
  color: #fde68a;
  font-size: 0.72rem;
  line-height: 1.4;
}

.error-banner {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(239, 68, 68, 0.16);
  border: 1px solid rgba(239, 68, 68, 0.45);
  color: #fecaca;
  font-size: 0.72rem;
}

.binding-controls,
.test-runner {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.ctrl-row {
  display: flex;
  gap: 6px;
}

.ctrl-btn,
.run-btn {
  flex: 1;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(2, 6, 23, 0.22);
  color: #e2e8f0;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
}

.ctrl-btn.danger {
  border-color: rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

.run-btn {
  border-color: rgba(56, 189, 248, 0.55);
  background: rgba(56, 189, 248, 0.18);
  color: #f0f9ff;
}

.policy-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.68rem;
  color: #94a3b8;
}

.policy-select,
.param-input {
  width: 100%;
  margin-top: 5px;
  padding: 5px 7px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(2, 6, 23, 0.28);
  color: #f8fafc;
  font-size: 0.72rem;
}

.confirm-check {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 0.71rem;
  color: #fde68a;
}

.result-pre {
  margin: 0;
  padding: 8px;
  border-radius: 6px;
  background: rgba(2, 6, 23, 0.85);
  font-size: 0.69rem;
  color: #a7f3d0;
  white-space: pre-wrap;
  max-height: 150px;
  overflow-y: auto;
}

.presets-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.preset-chip-btn {
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid rgba(14, 165, 233, 0.28);
  background: rgba(14, 165, 233, 0.12);
  color: #7dd3fc;
  font-size: 0.67rem;
  cursor: pointer;
}

.preset-chip-btn:hover {
  background: rgba(14, 165, 233, 0.22);
  color: #f8fafc;
}
</style>
