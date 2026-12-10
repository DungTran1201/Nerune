<script setup lang="ts">
import type { PlanetDefinition } from "../../galaxy/domain/celestial-body-model";

defineProps<{
  planet: PlanetDefinition;
  systemId: string;
}>();

const emit = defineEmits<{
  (e: "select-satellite", satelliteId: string): void;
  (e: "back-to-system"): void;
}>();
</script>

<template>
  <div id="galaxy-planet-inspector" class="planet-inspector">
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
      <div class="type-badge">PLANET · TOOL CATEGORY</div>
      <div class="title-row">
        <span
          class="planet-swatch"
          :style="{ backgroundColor: planet.accentColor }"
        ></span>
        <h4>{{ planet.name }}</h4>
      </div>
      <p class="desc">{{ planet.description }}</p>
    </div>

    <div class="kv-grid">
      <div class="kv-item">
        <span class="kv-label">Semi-Major Axis</span>
        <span class="kv-val mono">{{ planet.orbit.semiMajorAxis }} AU</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Eccentricity</span>
        <span class="kv-val mono">{{ planet.orbit.eccentricity }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Orbital Period</span>
        <span class="kv-val mono">{{ planet.orbit.orbitalPeriod }} s</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Spin Direction</span>
        <span class="kv-val">{{
          planet.rotationDirection === 1 ? "Prograde" : "Retrograde"
        }}</span>
      </div>
    </div>

    <div class="satellites-section">
      <div class="section-title">
        Tool Satellites ({{ planet.tools.length }})
      </div>
      <div v-if="planet.tools.length === 0" class="empty-note">
        No tools bound to this category.
      </div>
      <button
        v-for="sat in planet.tools"
        :key="sat.id"
        :id="'planet-inspector-sat-' + sat.id"
        type="button"
        class="sat-row-btn"
        @click="emit('select-satellite', sat.id)"
      >
        <div class="sat-row-top">
          <span
            class="sat-dot"
            :style="{ backgroundColor: sat.colorHex }"
          ></span>
          <span class="sat-name">{{ sat.name }}</span>
          <span class="perm-pill">{{ sat.tool.permissionLevel }}</span>
        </div>
        <div class="sat-desc">{{ sat.tool.description }}</div>
      </button>
    </div>
  </div>
</template>

<style scoped>
.planet-inspector {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.back-link-btn {
  background: transparent;
  border: none;
  color: #7dd3fc;
  font-size: 0.74rem;
  padding: 0;
  cursor: pointer;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #38bdf8;
  margin-bottom: 4px;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.planet-swatch {
  width: 12px;
  height: 12px;
  border-radius: 999px;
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
  font-size: 0.74rem;
  color: #f8fafc;
  font-weight: 600;
}

.mono {
  font-family: var(--font-family-mono);
}

.satellites-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.section-title {
  font-size: 0.71rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #94a3b8;
}

.empty-note {
  font-size: 0.74rem;
  color: #64748b;
}

.sat-row-btn {
  text-align: left;
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.7);
  border: 1px solid rgba(148, 163, 184, 0.16);
  color: #f1f5f9;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sat-row-btn:hover {
  border-color: rgba(56, 189, 248, 0.6);
}

.sat-row-top {
  display: flex;
  align-items: center;
  gap: 7px;
}

.sat-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
}

.sat-name {
  font-size: 0.78rem;
  font-weight: 600;
  flex: 1;
}

.perm-pill {
  font-size: 0.6rem;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}

.sat-desc {
  font-size: 0.71rem;
  color: #94a3b8;
  line-height: 1.4;
}
</style>
