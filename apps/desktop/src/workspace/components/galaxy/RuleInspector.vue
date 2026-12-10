<script setup lang="ts">
import type { AsteroidDefinition } from "../../galaxy/domain/celestial-body-model";

defineProps<{
  asteroid: AsteroidDefinition;
  agentName: string;
}>();

const emit = defineEmits<{
  (e: "back-to-system"): void;
}>();
</script>

<template>
  <div id="galaxy-rule-inspector" class="resource-inspector">
    <div class="top-nav">
      <button
        type="button"
        class="back-link-btn"
        @click="emit('back-to-system')"
      >
        ← Back to Star System
      </button>
    </div>

    <div class="header-block">
      <div class="badges-row">
        <span class="type-badge">OUTER ASTEROID BELT · RULE</span>
        <span
          class="scope-badge"
          :class="asteroid.scope === 'global' ? 'global' : 'agent'"
        >
          {{ asteroid.scope === "global" ? "GLOBAL RULE" : "AGENT RULE" }}
        </span>
        <span v-if="asteroid.isDemo" class="demo-badge">DEMO</span>
      </div>
      <h4>{{ asteroid.name }}</h4>
    </div>

    <div class="kv-grid">
      <div class="kv-item">
        <span class="kv-label">Scope</span>
        <span class="kv-val">{{
          asteroid.scope === "global" ? "Global (All Agents)" : "Agent-Specific"
        }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Priority</span>
        <span class="kv-val mono">P{{ asteroid.priority ?? 1 }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Applicable Agent</span>
        <span class="kv-val">{{
          asteroid.scope === "global"
            ? "All Galaxy Agents"
            : asteroid.applicableAgentId || agentName
        }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Enabled Status</span>
        <span
          class="kv-val"
          :class="asteroid.enabled ? 'status-on' : 'status-off'"
        >
          {{ asteroid.enabled ? "Enabled" : "Disabled" }}
        </span>
      </div>
    </div>

    <div class="field-card">
      <div class="field-label">Rule Statement</div>
      <div class="field-body">{{ asteroid.content }}</div>
    </div>
  </div>
</template>

<style scoped>
.resource-inspector {
  display: flex;
  flex-direction: column;
  gap: 11px;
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
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #fbbf24;
}

.scope-badge {
  font-size: 0.6rem;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
}

.scope-badge.global {
  background: rgba(59, 130, 246, 0.22);
  color: #93c5fd;
  border: 1px solid rgba(96, 165, 250, 0.35);
}

.scope-badge.agent {
  background: rgba(245, 158, 11, 0.18);
  color: #fcd34d;
  border: 1px solid rgba(251, 191, 36, 0.35);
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

.kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.kv-item {
  padding: 8px;
  border-radius: 7px;
  background: rgba(15, 23, 42, 0.68);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.kv-label {
  font-size: 0.65rem;
  color: #94a3b8;
}

.kv-val {
  font-size: 0.73rem;
  color: #f8fafc;
  font-weight: 600;
  word-break: break-word;
}

.status-on {
  color: #34d399;
}

.status-off {
  color: #94a3b8;
}

.mono {
  font-family: var(--font-family-mono);
}

.field-card {
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.62);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field-label {
  font-size: 0.66rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #94a3b8;
}

.field-body {
  font-size: 0.75rem;
  line-height: 1.45;
  color: #e2e8f0;
  white-space: pre-wrap;
}
</style>
