<script setup lang="ts">
import { computed } from "vue";
import type { ToolSatelliteDefinition } from "../../galaxy/domain/celestial-body-model";

const props = defineProps<{
  satellite: ToolSatelliteDefinition;
  planetName: string;
}>();

const emit = defineEmits<{
  (e: "back-to-planet"): void;
}>();

const parameterEntries = computed(() => {
  if (!props.satellite.tool.parameters) return [];
  return Object.entries(props.satellite.tool.parameters);
});

const sourceLabel = computed(() => {
  if (props.satellite.tool.source === "f13-solaris") {
    return "SOLARIS Tool Library (Read-Only Adapter)";
  }
  if (props.satellite.tool.source === "f08-companion") {
    return "Companion Tool Registry (F08)";
  }
  return "DEMO Fixture";
});
</script>

<template>
  <div id="galaxy-tool-inspector" class="resource-inspector">
    <div class="top-nav">
      <button
        type="button"
        class="back-link-btn"
        @click="emit('back-to-planet')"
      >
        ← Back to {{ planetName }}
      </button>
    </div>

    <div class="header-block">
      <div class="badges-row">
        <span class="type-badge">MOON / SATELLITE · TOOL</span>
        <span v-if="satellite.tool.isDemo" class="demo-badge">DEMO</span>
      </div>
      <h4>{{ satellite.tool.name }}</h4>
      <p class="desc">{{ satellite.tool.description }}</p>
    </div>

    <div class="notice-banner">
      Read-only inspection mode. Tool execution is disabled in Agent Galaxy
      Demo.
    </div>

    <div class="kv-grid">
      <div class="kv-item">
        <span class="kv-label">Category</span>
        <span class="kv-val">{{ satellite.tool.category }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Permission Level</span>
        <span class="kv-val">{{ satellite.tool.permissionLevel }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Requires Confirmation</span>
        <span class="kv-val">{{
          satellite.tool.requiresConfirmation ? "Yes" : "No"
        }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Status</span>
        <span class="kv-val">{{ satellite.tool.status }}</span>
      </div>
      <div class="kv-item full">
        <span class="kv-label">Origin / Adapter</span>
        <span class="kv-val">{{ sourceLabel }}</span>
      </div>
      <div class="kv-item full">
        <span class="kv-label">Agent Authorization</span>
        <span class="kv-val">{{
          satellite.tool.agentAuthorized
            ? "Bound to Agent"
            : "Catalog Inspection Only (Not Auto-Bound)"
        }}</span>
      </div>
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
      </div>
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
  background: rgba(15, 23, 42, 0.85);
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
  background: rgba(15, 23, 42, 0.68);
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
  background: rgba(15, 23, 42, 0.62);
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
</style>
