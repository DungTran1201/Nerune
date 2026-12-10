<script setup lang="ts">
import { computed, ref } from "vue";
import AppIcon from "../../../components/AppIcon.vue";
import type { GalaxySelection } from "../../galaxy/application/galaxy-service";
import type {
  AsteroidDefinition,
  PlanetDefinition,
  ToolSatelliteDefinition,
} from "../../galaxy/domain/celestial-body-model";
import type { StarSystemDefinition } from "../../galaxy/domain/star-system-model";
import type {
  GalaxyPerformanceStats,
  GalaxySimulationControls,
} from "../../galaxy/engine/galaxy-types";

const props = defineProps<{
  systems: readonly StarSystemDefinition[];
  selection: GalaxySelection;
  selectedSystem: StarSystemDefinition | null;
  selectedPlanet: PlanetDefinition | null;
  selectedSatellite: ToolSatelliteDefinition | null;
  selectedAsteroid: AsteroidDefinition | null;
  controls: GalaxySimulationControls;
  stats: GalaxyPerformanceStats;
  inspectorOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "navigate-overview"): void;
  (e: "navigate-system", systemId: string): void;
  (e: "navigate-planet", systemId: string, planetId: string): void;
  (e: "toggle-pause"): void;
  (e: "set-speed", speed: number): void;
  (e: "reset-simulation"): void;
  (e: "reset-camera"): void;
  (e: "toggle-orbits"): void;
  (e: "toggle-belts"): void;
  (e: "toggle-inspector"): void;
}>();

const showPerfStats = ref(false);
const SPEED_OPTIONS = [0.5, 1, 2];

const selectedSystemId = computed(() =>
  props.selection.kind === "overview" ? "" : props.selection.systemId,
);

function handleSystemSelect(event: Event) {
  const val = (event.target as HTMLSelectElement).value;
  if (!val) {
    emit("navigate-overview");
  } else {
    emit("navigate-system", val);
  }
}
</script>

<template>
  <!-- Top-Left Breadcrumb & System Switcher -->
  <div class="galaxy-hud-top-left">
    <nav
      id="galaxy-breadcrumb"
      class="hud-glass-card breadcrumb-card"
      aria-label="Agent Galaxy Breadcrumb"
    >
      <div class="brand-row">
        <span class="brand-sigil" aria-hidden="true"></span>
        <span class="brand-title">SOLARIS</span>
        <span class="brand-sub">Agent Galaxy</span>
        <span class="demo-tag">DEMO WORKBENCH</span>
      </div>

      <ol class="crumb-list">
        <li>
          <button
            id="galaxy-crumb-overview"
            type="button"
            class="crumb-btn"
            :class="{ current: selection.kind === 'overview' }"
            @click="emit('navigate-overview')"
          >
            Galaxy Overview
          </button>
        </li>

        <li v-if="selectedSystem" class="crumb-item">
          <AppIcon name="chevron-right" size="12" class="crumb-sep" />
          <button
            id="galaxy-crumb-system"
            type="button"
            class="crumb-btn"
            :class="{
              current: selection.kind === 'system' || selection.kind === 'star',
            }"
            @click="emit('navigate-system', selectedSystem.id)"
          >
            {{ selectedSystem.name }}
          </button>
        </li>

        <li v-if="selectedPlanet" class="crumb-item">
          <AppIcon name="chevron-right" size="12" class="crumb-sep" />
          <button
            id="galaxy-crumb-planet"
            type="button"
            class="crumb-btn"
            :class="{ current: selection.kind === 'planet' }"
            @click="
              emit('navigate-planet', selectedSystem!.id, selectedPlanet.id)
            "
          >
            {{ selectedPlanet.name }}
          </button>
        </li>

        <li v-if="selectedSatellite" class="crumb-item">
          <AppIcon name="chevron-right" size="12" class="crumb-sep" />
          <span id="galaxy-crumb-leaf" class="crumb-leaf">
            {{ selectedSatellite.name }}
          </span>
        </li>

        <li v-else-if="selectedAsteroid" class="crumb-item">
          <AppIcon name="chevron-right" size="12" class="crumb-sep" />
          <span id="galaxy-crumb-leaf" class="crumb-leaf">
            {{ selectedAsteroid.name }}
          </span>
        </li>
      </ol>
    </nav>

    <div class="hud-glass-card system-switcher-card">
      <label for="galaxy-system-select" class="switcher-label">System</label>
      <select
        id="galaxy-system-select"
        class="system-select"
        :value="selectedSystemId"
        @change="handleSystemSelect"
      >
        <option value="">All Systems ({{ systems.length }})</option>
        <option v-for="sys in systems" :key="sys.id" :value="sys.id">
          {{ sys.name }} — {{ sys.star.profile.name }}
        </option>
      </select>
    </div>
  </div>

  <!-- Top-Right Inspector Collapse/Expand & Telemetry Pill -->
  <div class="galaxy-hud-top-right">
    <button
      id="galaxy-perf-toggle-btn"
      type="button"
      class="hud-action-btn"
      :class="{ active: showPerfStats }"
      title="Toggle Rendering Telemetry"
      @click="showPerfStats = !showPerfStats"
    >
      <span>{{ stats.fps || 60 }} FPS</span>
      <span class="dot-sep">·</span>
      <span>{{ stats.drawCalls }} DC</span>
    </button>

    <button
      id="galaxy-inspector-toggle-btn"
      type="button"
      class="hud-action-btn"
      :aria-expanded="inspectorOpen"
      @click="emit('toggle-inspector')"
    >
      <AppIcon name="panel" size="14" />
      <span>{{ inspectorOpen ? "Hide Inspector" : "Show Inspector" }}</span>
    </button>
  </div>

  <!-- Optional Compact Performance Telemetry Card -->
  <div
    v-if="showPerfStats"
    id="galaxy-perf-card"
    class="hud-glass-card perf-popover"
  >
    <div class="perf-row">
      <span>Systems</span><strong>{{ stats.systemCount }}</strong>
    </div>
    <div class="perf-row">
      <span>Draw Calls</span><strong>{{ stats.drawCalls }}</strong>
    </div>
    <div class="perf-row">
      <span>Triangles</span><strong>{{ stats.triangles }}</strong>
    </div>
    <div class="perf-row">
      <span>Geometries</span><strong>{{ stats.geometries }}</strong>
    </div>
    <div class="perf-row">
      <span>Textures</span><strong>{{ stats.textures }}</strong>
    </div>
    <div class="perf-row">
      <span>Active Lights</span><strong>{{ stats.activeLights }}</strong>
    </div>
    <div class="perf-row">
      <span>Focus Switch</span><strong>{{ stats.lastTransitionMs }} ms</strong>
    </div>
  </div>

  <!-- Bottom-Left Simulation Controls (Section 7.5) -->
  <div
    id="galaxy-sim-controls"
    class="hud-glass-card galaxy-hud-bottom-left"
    role="toolbar"
    aria-label="Galaxy Simulation Controls"
  >
    <button
      id="galaxy-pause-btn"
      type="button"
      class="hud-ctrl-btn"
      :class="{ active: controls.paused }"
      @click="emit('toggle-pause')"
    >
      {{ controls.paused ? "Resume" : "Pause" }}
    </button>

    <div class="speed-group" role="group" aria-label="Simulation Speed">
      <button
        v-for="spd in SPEED_OPTIONS"
        :key="spd"
        :id="'galaxy-speed-' + spd"
        type="button"
        class="hud-seg-btn"
        :class="{ active: controls.speedMultiplier === spd }"
        @click="emit('set-speed', spd)"
      >
        {{ spd }}x
      </button>
    </div>

    <button
      id="galaxy-reset-sim-btn"
      type="button"
      class="hud-ctrl-btn"
      @click="emit('reset-simulation')"
    >
      Reset Sim
    </button>

    <button
      id="galaxy-toggle-orbits-btn"
      type="button"
      class="hud-ctrl-btn"
      :class="{ active: controls.showOrbits }"
      :aria-pressed="controls.showOrbits"
      @click="emit('toggle-orbits')"
    >
      Orbits
    </button>

    <button
      id="galaxy-toggle-belts-btn"
      type="button"
      class="hud-ctrl-btn"
      :class="{ active: controls.showAsteroidBelts }"
      :aria-pressed="controls.showAsteroidBelts"
      @click="emit('toggle-belts')"
    >
      Belts
    </button>

    <button
      id="galaxy-reset-camera-btn"
      type="button"
      class="hud-ctrl-btn"
      @click="emit('reset-camera')"
    >
      Reset Camera
    </button>
  </div>
</template>

<style scoped>
.hud-glass-card {
  background: rgba(6, 11, 24, 0.78);
  border: 1px solid rgba(148, 163, 184, 0.2);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-radius: 10px;
  color: #f1f5f9;
}

.galaxy-hud-top-left {
  position: absolute;
  top: 14px;
  left: 14px;
  z-index: 20;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;
}

.breadcrumb-card {
  padding: 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.brand-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.brand-sigil {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #38bdf8;
  box-shadow: 0 0 8px rgba(56, 189, 248, 0.9);
}

.brand-title {
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: #e0f2fe;
}

.brand-sub {
  font-size: 0.72rem;
  color: #94a3b8;
}

.demo-tag {
  font-size: 0.6rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.28);
  color: #7dd3fc;
}

.crumb-list {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.crumb-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.crumb-sep {
  color: #64748b;
}

.crumb-btn {
  background: transparent;
  border: none;
  color: #94a3b8;
  font-size: 0.76rem;
  padding: 2px 5px;
  border-radius: 5px;
  cursor: pointer;
}

.crumb-btn:hover {
  color: #f8fafc;
  background: rgba(148, 163, 184, 0.12);
}

.crumb-btn.current,
.crumb-leaf {
  color: #f8fafc;
  font-weight: 600;
  font-size: 0.76rem;
  padding: 2px 5px;
}

.system-switcher-card {
  padding: 7px 10px;
  display: flex;
  align-items: center;
  gap: 7px;
}

.switcher-label {
  font-size: 0.7rem;
  color: #94a3b8;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.system-select {
  background: rgba(15, 23, 42, 0.9);
  border: 1px solid rgba(148, 163, 184, 0.25);
  border-radius: 6px;
  color: #e2e8f0;
  font-size: 0.75rem;
  padding: 4px 8px;
  max-width: 220px;
}

.galaxy-hud-top-right {
  position: absolute;
  top: 14px;
  right: 112px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 8px;
}

.hud-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 11px;
  border-radius: 8px;
  background: rgba(6, 11, 24, 0.8);
  border: 1px solid rgba(148, 163, 184, 0.22);
  color: #e2e8f0;
  font-size: 0.74rem;
  font-weight: 500;
  cursor: pointer;
  backdrop-filter: blur(12px);
}

.hud-action-btn:hover,
.hud-action-btn.active {
  border-color: rgba(56, 189, 248, 0.6);
  color: #f8fafc;
}

.dot-sep {
  color: #64748b;
}

.perf-popover {
  position: absolute;
  top: 56px;
  right: 112px;
  z-index: 25;
  width: 210px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 0.73rem;
}

.perf-row {
  display: flex;
  justify-content: space-between;
  color: #94a3b8;
}

.perf-row strong {
  color: #f1f5f9;
  font-family: var(--font-family-mono);
}

.galaxy-hud-bottom-left {
  position: absolute;
  bottom: 14px;
  left: 14px;
  z-index: 20;
  padding: 6px 8px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.hud-ctrl-btn {
  padding: 5px 10px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: rgba(15, 23, 42, 0.72);
  color: #cbd5e1;
  font-size: 0.72rem;
  font-weight: 500;
  cursor: pointer;
}

.hud-ctrl-btn:hover {
  border-color: rgba(56, 189, 248, 0.5);
  color: #f8fafc;
}

.hud-ctrl-btn.active {
  background: rgba(14, 116, 144, 0.35);
  border-color: rgba(56, 189, 248, 0.65);
  color: #e0f2fe;
}

.speed-group {
  display: inline-flex;
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid rgba(148, 163, 184, 0.22);
}

.hud-seg-btn {
  padding: 5px 8px;
  border: none;
  background: rgba(15, 23, 42, 0.72);
  color: #94a3b8;
  font-size: 0.71rem;
  cursor: pointer;
}

.hud-seg-btn.active {
  background: rgba(56, 189, 248, 0.24);
  color: #f0f9ff;
  font-weight: 600;
}
</style>
