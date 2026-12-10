<script setup lang="ts">
import { computed } from "vue";
import type { SolarisToolTestResult } from "@vrm/platform-contracts";
import AppIcon from "../../../components/AppIcon.vue";

const props = defineProps<{
  result: SolarisToolTestResult;
}>();

const outputEntries = computed(() => {
  if (!props.result.output) return [];
  return Object.entries(props.result.output);
});

function isPrimitive(val: unknown): boolean {
  return (
    val === null ||
    typeof val === "string" ||
    typeof val === "number" ||
    typeof val === "boolean"
  );
}

function isObjectRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function isObjectArray(val: unknown): val is Array<Record<string, unknown>> {
  return (
    Array.isArray(val) &&
    val.length > 0 &&
    typeof val[0] === "object" &&
    val[0] !== null
  );
}

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}
</script>

<template>
  <div
    id="solaris-test-result"
    class="result-shell"
    :class="result.success ? 'is-success' : 'is-error'"
  >
    <div class="result-banner">
      <div class="status-group">
        <AppIcon :name="result.success ? 'check-circle' : 'alert'" size="15" />
        <span class="status-text">
          {{
            result.success
              ? "Execution Succeeded"
              : `Failed (${result.error?.code || "error"})`
          }}
        </span>
      </div>
      <span class="duration-chip">{{ result.durationMs }} ms</span>
    </div>

    <div v-if="!result.success && result.error" class="error-detail-box">
      <p class="error-msg">{{ result.error.message }}</p>
      <p v-if="result.error.remediation" class="error-remediation">
        {{ result.error.remediation }}
      </p>
    </div>

    <div v-else-if="outputEntries.length > 0" class="structured-output">
      <!-- Scalar summary pills -->
      <div class="scalar-grid">
        <template v-for="[key, val] in outputEntries" :key="key">
          <div v-if="isPrimitive(val) && key !== 'content'" class="scalar-item">
            <span class="scalar-key">{{ key }}</span>
            <span class="scalar-val">{{ formatCell(val) }}</span>
          </div>
        </template>
      </div>

      <!-- Code / File Text Content -->
      <div
        v-if="typeof result.output?.content === 'string'"
        class="file-content-panel"
      >
        <div class="section-caption">File Content Preview</div>
        <pre class="file-content-pre">{{ result.output.content }}</pre>
      </div>

      <!-- Nested Subsystem Sections -->
      <template v-for="[key, val] in outputEntries" :key="'obj-' + key">
        <div v-if="isObjectRecord(val)" class="subsystem-card">
          <div class="section-caption">{{ key }}</div>
          <dl class="kv-list">
            <div
              v-for="[subK, subV] in Object.entries(val)"
              :key="subK"
              class="kv-row"
            >
              <dt>{{ subK }}</dt>
              <dd>{{ formatCell(subV) }}</dd>
            </div>
          </dl>
        </div>
      </template>

      <!-- Tabular Arrays (Processes, Directory Entries, Search Matches) -->
      <template v-for="[key, val] in outputEntries" :key="'arr-' + key">
        <div v-if="isObjectArray(val)" class="table-section">
          <div class="section-caption">{{ key }} ({{ val.length }})</div>
          <div class="table-scroll">
            <table class="structured-table">
              <thead>
                <tr>
                  <th v-for="col in Object.keys(val[0]!)" :key="col">
                    {{ col }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, rIdx) in val" :key="rIdx">
                  <td v-for="col in Object.keys(val[0]!)" :key="col">
                    {{ formatCell(row[col]) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.result-shell {
  border-radius: var(--radius-md);
  border: 1px solid var(--liquid-glass-border);
  background: var(--bg-surface);
  overflow: hidden;
}

.result-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 12px;
  font-size: 0.78rem;
  font-weight: 700;
}

.result-shell.is-success .result-banner {
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.result-shell.is-error .result-banner {
  background: var(--status-error-bg);
  color: var(--status-error-fg);
}

.status-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.duration-chip {
  font-family: var(--font-family-mono);
  font-size: 0.72rem;
}

.error-detail-box {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.error-msg {
  font-size: 0.8rem;
  color: var(--text-primary);
}

.error-remediation {
  font-size: 0.74rem;
  color: var(--text-muted);
}

.structured-output {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.scalar-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 6px;
}

.scalar-item {
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  border: 1px solid var(--liquid-glass-border);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.scalar-key {
  font-size: 0.67rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
}

.scalar-val {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text-primary);
  word-break: break-word;
}

.subsystem-card,
.file-content-panel,
.table-section {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  border: 1px solid var(--liquid-glass-border);
}

.section-caption {
  font-size: 0.7rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  margin-bottom: 6px;
}

.kv-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.kv-row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 0.76rem;
}

.kv-row dt {
  color: var(--text-secondary);
}

.kv-row dd {
  color: var(--text-primary);
  font-family: var(--font-family-mono);
  text-align: right;
  word-break: break-word;
}

.file-content-pre {
  margin: 0;
  max-height: 220px;
  overflow: auto;
  font-family: var(--font-family-mono);
  font-size: 0.73rem;
  line-height: 1.45;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-word;
}

.table-scroll {
  overflow-x: auto;
  max-height: 220px;
}

.structured-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.73rem;
}

.structured-table th,
.structured-table td {
  text-align: left;
  padding: 5px 6px;
  border-bottom: 1px solid var(--liquid-glass-border);
  white-space: nowrap;
}

.structured-table th {
  color: var(--text-muted);
  font-weight: 700;
}

.structured-table td {
  color: var(--text-primary);
  font-family: var(--font-family-mono);
}
</style>
