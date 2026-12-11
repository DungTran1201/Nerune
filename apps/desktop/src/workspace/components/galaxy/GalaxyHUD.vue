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
  GalaxyEnvironmentMode,
  GalaxyPerformanceStats,
  GalaxyQualityLevel,
  GalaxySimulationControls,
  HyperspaceStateSnapshot,
} from "../../galaxy/engine/galaxy-types";

const props = defineProps<{
  systems: readonly StarSystemDefinition[];
  selection: GalaxySelection;
  environmentMode: GalaxyEnvironmentMode;
  hyperspace: HyperspaceStateSnapshot;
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
  (e: "navigate-arm", systemId: string): void;
  (e: "navigate-system", systemId: string): void;
  (e: "navigate-planet", systemId: string, planetId: string): void;
  (e: "fit-galaxy"): void;
  (e: "skip-hyperspace"): void;
  (e: "toggle-pause"): void;
  (e: "set-speed", speed: number): void;
  (e: "set-quality", level: GalaxyQualityLevel): void;
  (e: "reset-simulation"): void;
  (e: "reset-camera"): void;
  (e: "toggle-galaxy-rotation"): void;
  (e: "toggle-spiral-arms"): void;
  (e: "toggle-nebula"): void;
  (e: "toggle-starfield"): void;
  (e: "toggle-system-orbits"): void;
  (e: "toggle-orbits"): void;
  (e: "toggle-belts"): void;
  (e: "toggle-labels"): void;
  (e: "toggle-inspector"): void;
}>();

const showPerfStats = ref(false);
const SPEED_OPTIONS = [0.25, 0.5, 1, 2];
const QUALITY_ORDER: GalaxyQualityLevel[] = [
  "performance",
  "balanced",
  "cinematic",
];

const qualityLabel = computed(() => {
  if (props.controls.qualityLevel === "performance") return "Perf";
  if (props.controls.qualityLevel === "cinematic") return "Cine";
  return "Bal";
});

function cycleQualityLevel() {
  const idx = QUALITY_ORDER.indexOf(props.controls.qualityLevel);
  const next = QUALITY_ORDER[(idx + 1) % QUALITY_ORDER.length]!;
  emit("set-quality", next);
}

const isLocalFocus = computed(
  () =>
    !props.hyperspace.active &&
    (props.environmentMode === "local" ||
      (props.selection.kind !== "overview" && props.selection.kind !== "arm")),
);

const isGalaxyView = computed(
  () => !props.hyperspace.active && !isLocalFocus.value,
);

const hyperspacePercent = computed(() =>
  Math.round(Math.max(0, Math.min(1, props.hyperspace.progress)) * 100),
);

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
  <!-- Unified Non-Overlapping Top HUD Bar -->
  <div class="galaxy-hud-top-bar">
    <div class="galaxy-hud-top-left">
      <nav
        id="galaxy-breadcrumb"
        class="hud-glass-card breadcrumb-card"
        aria-label="Agent Galaxy Breadcrumb"
      >
        <div class="brand-row">
          <span class="brand-sigil" aria-hidden="true"></span>
          <span class="brand-title">SOLARIS</span>
          <span class="brand-sub">Andromeda Agent Galaxy</span>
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
                current:
                  selection.kind === 'system' ||
                  selection.kind === 'arm' ||
                  selection.kind === 'star',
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
          :disabled="hyperspace.locked"
          :value="selectedSystemId"
          @change="handleSystemSelect"
        >
          <option value="">All Systems ({{ systems.length }})</option>
          <option v-for="sys in systems" :key="sys.id" :value="sys.id">
            {{ sys.name }} — {{ sys.star.profile.name }}
          </option>
        </select>

        <button
          v-if="isLocalFocus"
          id="galaxy-return-btn"
          type="button"
          class="hud-inline-btn active"
          title="Return through Hyperspace to Andromeda Overview"
          @click="emit('navigate-overview')"
        >
          Return to Galaxy
        </button>

        <button
          v-if="isGalaxyView"
          id="galaxy-fit-btn"
          type="button"
          class="hud-inline-btn"
          title="Fit Entire Andromeda Galaxy"
          @click="emit('fit-galaxy')"
        >
          Fit Galaxy
        </button>

        <button
          v-if="isGalaxyView && selectedSystem"
          id="galaxy-arm-view-btn"
          type="button"
          class="hud-inline-btn"
          :class="{ active: selection.kind === 'arm' }"
          title="Zoom to Galactic Arm View (LOD 1)"
          @click="emit('navigate-arm', selectedSystem.id)"
        >
          Arm View
        </button>

        <button
          v-if="isGalaxyView"
          id="galaxy-toggle-labels-btn"
          type="button"
          class="hud-inline-btn"
          :class="{ active: controls.showLabels }"
          :aria-pressed="controls.showLabels"
          @click="emit('toggle-labels')"
        >
          Labels
        </button>

        <button
          id="galaxy-quality-btn"
          type="button"
          class="hud-inline-btn"
          title="Cycle Galaxy Render Quality (Perf / Bal / Cine)"
          @click="cycleQualityLevel"
        >
          Quality: {{ qualityLabel }}
        </button>
      </div>
    </div>

    <!-- Top-Right Inspector Collapse/Expand & Honest Telemetry Pill -->
    <div class="galaxy-hud-top-right">
      <button
        id="galaxy-perf-toggle-btn"
        type="button"
        class="hud-action-btn"
        :class="{ active: showPerfStats }"
        title="Toggle Rendering Telemetry"
        @click="showPerfStats = !showPerfStats"
      >
        <span>{{ stats.fps }} FPS</span>
        <span class="dot-sep">·</span>
        <span>{{ stats.cpuFrameMs }} ms</span>
        <span class="dot-sep">·</span>
        <span>{{ stats.drawCalls }} DC</span>
      </button>

      <button
        v-if="!hyperspace.active && !isLocalFocus"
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
  </div>

  <!-- Honest Telemetry Popover -->
  <div
    v-if="showPerfStats"
    id="galaxy-perf-card"
    class="hud-glass-card perf-popover"
  >
    <div class="perf-row">
      <span>LOD Level</span><strong>{{ stats.lodTierLabel }}</strong>
    </div>
    <div class="perf-row">
      <span>Render FPS</span><strong>{{ stats.fps }}</strong>
    </div>
    <div class="perf-row">
      <span>CPU Frame Time</span><strong>{{ stats.cpuFrameMs }} ms</strong>
    </div>
    <div class="perf-row">
      <span>Draw Calls</span><strong>{{ stats.drawCalls }}</strong>
    </div>
    <div class="perf-row">
      <span>Triangles</span><strong>{{ stats.triangles }}</strong>
    </div>
    <div class="perf-row">
      <span>Galaxy Points</span><strong>{{ stats.pointsCount }}</strong>
    </div>
    <div class="perf-row">
      <span>Belt Instances</span><strong>{{ stats.instanceCount }}</strong>
    </div>
    <div class="perf-row">
      <span>Geometries / Tex</span
      ><strong>{{ stats.geometries }} / {{ stats.textures }}</strong>
    </div>
    <div class="perf-row">
      <span>Active Lights</span><strong>{{ stats.activeLights }}</strong>
    </div>
    <div class="perf-row">
      <span>Focus Switch</span><strong>{{ stats.lastTransitionMs }} ms</strong>
    </div>
    <div class="perf-row muted-row">
      <span>GPU Telemetry</span><strong>{{ stats.gpuTelemetryStatus }}</strong>
    </div>
  </div>

  <!-- Corner Hyperspace Flight HUD (unobstructed center streaks) -->
  <div
    v-if="hyperspace.active"
    id="galaxy-hyperspace-hud"
    class="hud-glass-card galaxy-hyperspace-hud"
    role="status"
    aria-live="polite"
  >
    <div class="hs-header">
      <span class="hs-phase-badge">{{ hyperspace.phaseLabel }}</span>
      <span class="hs-pct">{{ hyperspacePercent }}%</span>
    </div>
    <div class="hs-dest">
      <strong>{{ hyperspace.targetSystemName || "Andromeda Overview" }}</strong>
      <span v-if="hyperspace.targetAgentName" class="hs-agent">
        · {{ hyperspace.targetAgentName }}
      </span>
    </div>
    <div class="hs-progress-track">
      <div
        class="hs-progress-fill"
        :style="{ width: hyperspacePercent + '%' }"
      ></div>
    </div>
    <div class="hs-footer">
      <span class="hs-state-code">{{ hyperspace.phase }}</span>
      <button
        id="galaxy-hyperspace-skip-btn"
        type="button"
        class="hud-inline-btn"
        @click="emit('skip-hyperspace')"
      >
        {{ hyperspace.direction === "return" ? "Arrive Galaxy" : "Arrive Now" }}
      </button>
    </div>
  </div>

  <!-- Bottom-Left Simulation & Layer Controls (Scoped cleanly to Galaxy Overview vs Local System) -->
  <div
    v-else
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
      v-if="isGalaxyView"
      id="galaxy-toggle-rotation-btn"
      type="button"
      class="hud-ctrl-btn"
      :class="{ active: controls.galaxyRotationEnabled }"
      :aria-pressed="controls.galaxyRotationEnabled"
      @click="emit('toggle-galaxy-rotation')"
    >
      Galaxy Rotation
    </button>

    <button
      v-if="isGalaxyView"
      id="galaxy-toggle-arms-btn"
      type="button"
      class="hud-ctrl-btn"
      :class="{ active: controls.showSpiralArms }"
      :aria-pressed="controls.showSpiralArms"
      @click="emit('toggle-spiral-arms')"
    >
      Spiral Arms
    </button>

    <button
      v-if="isGalaxyView"
      id="galaxy-toggle-nebula-btn"
      type="button"
      class="hud-ctrl-btn"
      :class="{ active: controls.showNebula }"
      :aria-pressed="controls.showNebula"
      @click="emit('toggle-nebula')"
    >
      Nebula
    </button>

    <button
      v-if="isGalaxyView"
      id="galaxy-toggle-starfield-btn"
      type="button"
      class="hud-ctrl-btn"
      :class="{ active: controls.showStarfield }"
      :aria-pressed="controls.showStarfield"
      @click="emit('toggle-starfield')"
    >
      Starfield
    </button>

    <button
      v-if="isGalaxyView"
      id="galaxy-toggle-sys-orbits-btn"
      type="button"
      class="hud-ctrl-btn"
      :class="{ active: controls.showSystemOrbits }"
      :aria-pressed="controls.showSystemOrbits"
      @click="emit('toggle-system-orbits')"
    >
      System Orbits
    </button>

    <button
      id="galaxy-toggle-orbits-btn"
      type="button"
      class="hud-ctrl-btn"
      :class="{ active: controls.showPlanetOrbits }"
      :aria-pressed="controls.showPlanetOrbits"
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
  background: rgba(5, 10, 22, 0.78);
  border: 1px solid rgba(148, 163, 184, 0.2);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-radius: 10px;
  color: #f1f5f9;
}

.galaxy-hud-top-bar {
  position: absolute;
  top: 12px;
  left: 14px;
  right: 118px;
  z-index: 20;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 8px;
  pointer-events: none;
}

.galaxy-hud-top-left {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;
  pointer-events: auto;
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
  font-size: 0.75rem;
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
  font-size: 0.75rem;
  padding: 2px 5px;
}

.system-switcher-card {
  padding: 6px 9px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.switcher-label {
  font-size: 0.68rem;
  color: #94a3b8;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.system-select {
  background: rgba(15, 23, 42, 0.9);
  border: 1px solid rgba(148, 163, 184, 0.25);
  border-radius: 6px;
  color: #e2e8f0;
  font-size: 0.74rem;
  padding: 4px 8px;
  max-width: 210px;
}

.hud-inline-btn {
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: rgba(15, 23, 42, 0.72);
  color: #cbd5e1;
  font-size: 0.71rem;
  font-weight: 500;
  cursor: pointer;
}

.hud-inline-btn:hover,
.hud-inline-btn.active {
  border-color: rgba(56, 189, 248, 0.65);
  color: #f8fafc;
  background: rgba(14, 116, 144, 0.32);
}

.galaxy-hud-top-right {
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: auto;
  flex-shrink: 0;
}

.hud-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 11px;
  border-radius: 8px;
  background: rgba(5, 10, 22, 0.82);
  border: 1px solid rgba(148, 163, 184, 0.22);
  color: #e2e8f0;
  font-size: 0.73rem;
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
  top: 54px;
  right: 14px;
  z-index: 25;
  width: 256px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 0.72rem;
}

.perf-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: #94a3b8;
}

.perf-row strong {
  color: #f1f5f9;
  font-family: var(--font-family-mono);
  text-align: right;
}

.perf-row.muted-row strong {
  color: #64748b;
  font-size: 0.66rem;
}

.galaxy-hud-bottom-left {
  position: absolute;
  bottom: 14px;
  left: 14px;
  right: 14px;
  max-width: calc(100% - 28px);
  width: fit-content;
  z-index: 20;
  padding: 6px 8px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.hud-ctrl-btn {
  padding: 5px 9px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: rgba(15, 23, 42, 0.72);
  color: #cbd5e1;
  font-size: 0.71rem;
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
  padding: 5px 7px;
  border: none;
  background: rgba(15, 23, 42, 0.72);
  color: #94a3b8;
  font-size: 0.7rem;
  cursor: pointer;
}

.hud-seg-btn.active {
  background: rgba(56, 189, 248, 0.24);
  color: #f0f9ff;
  font-weight: 600;
}

.galaxy-hyperspace-hud {
  position: absolute;
  bottom: 16px;
  left: 16px;
  z-index: 24;
  width: 288px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.hs-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.hs-phase-badge {
  font-size: 0.67rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #7dd3fc;
}

.hs-pct {
  font-size: 0.72rem;
  font-family: var(--font-family-mono);
  color: #e2e8f0;
}

.hs-dest {
  font-size: 0.78rem;
  color: #f8fafc;
}

.hs-agent {
  color: #94a3b8;
  font-size: 0.72rem;
}

.hs-progress-track {
  height: 3px;
  width: 100%;
  background: rgba(148, 163, 184, 0.2);
  border-radius: 999px;
  overflow: hidden;
}

.hs-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #38bdf8, #a5b4fc);
  transition: width 80ms linear;
}

.hs-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.hs-state-code {
  font-size: 0.62rem;
  font-family: var(--font-family-mono);
  color: #64748b;
}
</style>
