<script setup lang="ts">
import { ref, reactive } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { ToolItem, ToolExecutionResponse } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";

const store = useAppStore();

const expandedToolId = ref<string | null>(null);
const executingToolId = ref<string | null>(null);
const toolArgs = reactive<Record<string, Record<string, any>>>({});
const toolConfirmations = reactive<Record<string, boolean>>({});
const toolResults = reactive<Record<string, ToolExecutionResponse>>({});

function getToolArgs(toolId: string): Record<string, any> {
  if (!toolArgs[toolId]) {
    toolArgs[toolId] = {};
  }
  return toolArgs[toolId]!;
}

function initArgsForTool(tool: ToolItem) {
  const current = getToolArgs(tool.id);
  if (tool.parameters) {
    for (const [key, param] of Object.entries(tool.parameters)) {
      if (current[key] === undefined) {
        if (param.default !== undefined) {
          current[key] = param.default;
        } else if (param.enum && param.enum.length > 0) {
          current[key] = param.enum[0];
        } else if (param.type === "number") {
          current[key] = 1.0;
        } else if (param.type === "boolean") {
          current[key] = false;
        } else {
          current[key] = "";
        }
      }
    }
  }
}

function toggleTestDrawer(tool: ToolItem) {
  if (expandedToolId.value === tool.id) {
    expandedToolId.value = null;
  } else {
    initArgsForTool(tool);
    expandedToolId.value = tool.id;
  }
}

async function runToolTest(tool: ToolItem) {
  executingToolId.value = tool.id;
  try {
    const args = toolArgs[tool.id] || {};
    const confirmed = Boolean(toolConfirmations[tool.id]);
    const res = await store.executeTool(tool.id, args, confirmed);
    toolResults[tool.id] = res;
  } catch (err: any) {
    toolResults[tool.id] = {
      success: false,
      toolId: tool.id,
      error: {
        code: "execution_failed",
        message: err.message || "Execution request failed",
      },
      executionTimeMs: 0,
    };
  } finally {
    executingToolId.value = null;
  }
}
</script>

<template>
  <div class="view-container">
    <div class="section-header">
      <div>
        <h2>Agent Tools & Capabilities</h2>
        <p>
          Sandboxed companion capabilities with schema validation, permission
          isolation, and execution telemetry.
        </p>
      </div>
    </div>

    <div class="info-banner">
      <AppIcon name="security" size="16" />
      <p>
        Tools are sandboxed and managed directly by the runtime. Terminal, Git,
        and shell execution tools are strictly prohibited.
      </p>
    </div>

    <div class="tools-grid">
      <div
        v-for="tool in store.state.tools"
        :key="tool.id"
        :id="'tool-card-' + tool.id"
        class="tool-card"
      >
        <div class="tool-header">
          <div class="tool-title-block">
            <span class="tool-category">{{ tool.category }}</span>
            <h4 class="tool-name">{{ tool.name }}</h4>
          </div>

          <label
            class="switch"
            :title="tool.enabled ? 'Disable Tool' : 'Enable Tool'"
          >
            <input
              :id="'tool-toggle-' + tool.id"
              type="checkbox"
              :checked="tool.enabled"
              @change="store.toggleTool(tool.id)"
            />
            <span class="slider"></span>
          </label>
        </div>

        <p class="tool-desc">{{ tool.description }}</p>

        <div class="tool-meta-tags">
          <div class="meta-item">
            <span class="meta-label">Permission:</span>
            <span :class="['perm-badge', tool.permissionLevel]">{{
              tool.permissionLevel
            }}</span>
          </div>

          <div class="meta-item">
            <span class="meta-label">Confirmation:</span>
            <span class="meta-val">{{
              tool.requiresConfirmation ? "Required" : "Auto-permitted"
            }}</span>
          </div>

          <div class="meta-item">
            <span class="meta-label">Status:</span>
            <span class="status-val ready">{{ tool.status }}</span>
          </div>

          <div class="meta-actions">
            <button
              :id="'tool-test-btn-' + tool.id"
              class="test-toggle-btn"
              @click="toggleTestDrawer(tool)"
            >
              <AppIcon name="zap" size="13" />
              <span>{{
                expandedToolId === tool.id ? "Close Test" : "Test Execution"
              }}</span>
            </button>
          </div>
        </div>

        <!-- Interactive Testing Harness -->
        <div
          v-if="expandedToolId === tool.id"
          :id="'tool-test-panel-' + tool.id"
          class="test-panel"
        >
          <div class="test-panel-header">
            <span class="panel-title">Interactive Tool Sandbox</span>
            <span v-if="tool.requiresConfirmation" class="confirm-warning">
              Requires User Confirmation Gate
            </span>
          </div>

          <div
            v-if="tool.parameters && Object.keys(tool.parameters).length > 0"
            class="params-form"
          >
            <div
              v-for="(paramDef, paramKey) in tool.parameters"
              :key="paramKey"
              class="param-row"
            >
              <label class="param-label">
                <span>{{ paramKey }}</span>
                <span v-if="paramDef.required" class="required-star">*</span>
                <span class="param-type-badge">{{ paramDef.type }}</span>
              </label>

              <select
                v-if="paramDef.enum && paramDef.enum.length > 0"
                v-model="getToolArgs(tool.id)[paramKey]"
                :id="'tool-input-' + tool.id + '-' + paramKey"
                class="param-input select-input"
              >
                <option
                  v-for="opt in paramDef.enum"
                  :key="String(opt)"
                  :value="opt"
                >
                  {{ opt }}
                </option>
              </select>

              <input
                v-else-if="paramDef.type === 'number'"
                type="number"
                v-model.number="getToolArgs(tool.id)[paramKey]"
                :id="'tool-input-' + tool.id + '-' + paramKey"
                step="0.1"
                min="0"
                class="param-input number-input"
              />

              <label
                v-else-if="paramDef.type === 'boolean'"
                class="param-checkbox-label"
              >
                <input
                  type="checkbox"
                  v-model="getToolArgs(tool.id)[paramKey]"
                  :id="'tool-input-' + tool.id + '-' + paramKey"
                />
                <span>Enable {{ paramKey }}</span>
              </label>

              <input
                v-else
                type="text"
                v-model="getToolArgs(tool.id)[paramKey]"
                :id="'tool-input-' + tool.id + '-' + paramKey"
                :placeholder="paramDef.description"
                class="param-input text-input"
              />

              <span class="param-hint">{{ paramDef.description }}</span>
            </div>
          </div>

          <div v-else class="no-params-hint">
            This tool does not require additional input parameters.
          </div>

          <div class="confirmation-gate-row">
            <label class="confirm-checkbox-label">
              <input
                type="checkbox"
                v-model="toolConfirmations[tool.id]"
                :id="'tool-confirm-check-' + tool.id"
              />
              <span
                >Explicitly grant user confirmation for this invocation</span
              >
            </label>
          </div>

          <div class="test-panel-actions">
            <button
              :id="'tool-exec-btn-' + tool.id"
              class="exec-btn"
              :disabled="executingToolId === tool.id"
              @click="runToolTest(tool)"
            >
              <AppIcon name="zap" size="14" />
              <span>{{
                executingToolId === tool.id
                  ? "Executing..."
                  : "Execute Tool Now"
              }}</span>
            </button>
          </div>

          <div
            v-if="toolResults[tool.id]"
            :id="'tool-result-' + tool.id"
            class="result-container"
          >
            <div class="result-header">
              <span
                :class="[
                  'result-badge',
                  toolResults[tool.id]?.success
                    ? 'badge-success'
                    : 'badge-error',
                ]"
              >
                {{
                  toolResults[tool.id]?.success
                    ? "Success"
                    : "Failed: " + toolResults[tool.id]?.error?.code
                }}
              </span>
              <span class="latency-metric">
                {{ toolResults[tool.id]?.executionTimeMs }}ms
              </span>
            </div>

            <pre class="result-body">{{
              toolResults[tool.id]?.success
                ? JSON.stringify(toolResults[tool.id]?.result, null, 2)
                : toolResults[tool.id]?.error?.message
            }}</pre>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
