<script setup lang="ts">
import type { AsteroidDefinition } from "../../galaxy/domain/celestial-body-model";

defineProps<{
  asteroid: AsteroidDefinition;
}>();

const emit = defineEmits<{
  (e: "back-to-system"): void;
}>();
</script>

<template>
  <div id="galaxy-skill-inspector" class="resource-inspector">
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
        <span class="type-badge">INNER ASTEROID BELT · SKILL</span>
        <span v-if="asteroid.isDemo" class="demo-badge">DEMO</span>
      </div>
      <h4>{{ asteroid.name }}</h4>
      <p class="desc">{{ asteroid.description || "—" }}</p>
    </div>

    <div class="kv-grid">
      <div class="kv-item">
        <span class="kv-label">Category</span>
        <span class="kv-val">{{ asteroid.category || "General" }}</span>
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
      <div class="kv-item">
        <span class="kv-label">Orbital Radius</span>
        <span class="kv-val mono">{{ asteroid.orbitalRadius }} AU</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Resource ID</span>
        <span class="kv-val mono">{{ asteroid.resourceId }}</span>
      </div>
    </div>

    <div class="field-card">
      <div class="field-label">Skill Content</div>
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
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #2dd4bf;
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
