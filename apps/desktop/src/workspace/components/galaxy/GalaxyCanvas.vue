<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { GalaxySelection } from "../../galaxy/application/galaxy-service";
import type { GalaxyDefinition } from "../../galaxy/domain/star-system-model";
import { GalaxyEngine } from "../../galaxy/engine/GalaxyEngine";
import type {
  GalaxyEngineStateSnapshot,
  GalaxyEnvironmentMode,
  GalaxyHoverTarget,
  GalaxyProjectedSystemLabel,
  GalaxyQualityLevel,
  GalaxyViewMode,
} from "../../galaxy/engine/galaxy-types";

const props = defineProps<{
  galaxy: GalaxyDefinition;
  selection: GalaxySelection;
  inspectorOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "select-overview"): void;
  (e: "select-system", systemId: string): void;
  (e: "select-star", systemId: string): void;
  (e: "select-planet", systemId: string, planetId: string): void;
  (
    e: "select-satellite",
    systemId: string,
    planetId: string,
    satelliteId: string,
  ): void;
  (
    e: "select-asteroid",
    systemId: string,
    beltType: "skills" | "rules",
    resourceId: string,
  ): void;
  (e: "hover-change", hover: GalaxyHoverTarget | null): void;
  (e: "state-change", snapshot: GalaxyEngineStateSnapshot): void;
}>();

const containerRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const webglSupported = ref(true);
const projectedLabels = ref<GalaxyProjectedSystemLabel[]>([]);
const currentMode = ref<GalaxyViewMode>("overview");
const environmentMode = ref<GalaxyEnvironmentMode>("galaxy");
const hyperspaceActive = ref(false);
const hovered = ref<GalaxyHoverTarget | null>(null);

let engine: GalaxyEngine | null = null;

const focusedSystem = computed(() => {
  const sel = props.selection;
  if (sel.kind === "overview") return null;
  return props.galaxy.systems.find((s) => s.id === sel.systemId) ?? null;
});

const selectedPlanetId = computed(() => {
  if (
    props.selection.kind === "planet" ||
    props.selection.kind === "satellite"
  ) {
    return props.selection.planetId;
  }
  return null;
});

function syncEngineSelection() {
  if (!engine) return;
  const sel = props.selection;
  if (sel.kind === "overview") {
    engine.selectOverview();
  } else if (sel.kind === "arm") {
    engine.selectArmView(sel.systemId);
  } else if (sel.kind === "system") {
    engine.selectSystem(sel.systemId);
  } else if (sel.kind === "star") {
    engine.selectStar(sel.systemId);
  } else if (sel.kind === "planet") {
    engine.selectPlanet(sel.systemId, sel.planetId);
  } else if (sel.kind === "satellite") {
    engine.selectSatellite(sel.systemId, sel.planetId, sel.satelliteId);
  } else if (sel.kind === "asteroid") {
    engine.selectAsteroid(sel.systemId, sel.beltType, sel.resourceId);
  }
}

watch(
  () => props.galaxy,
  (nextGalaxy) => {
    engine?.syncGalaxyData(nextGalaxy);
  },
);

watch(
  () => props.selection,
  () => {
    syncEngineSelection();
  },
  { deep: true },
);

watch(
  () => props.inspectorOpen,
  (open) => {
    engine?.setInspectorOpen(open);
  },
);

function fitGalaxy() {
  engine?.fitGalaxy();
}

function selectArmView(systemId: string) {
  engine?.selectArmView(systemId);
}

function setPaused(paused: boolean) {
  engine?.setPaused(paused);
}

function setSpeedMultiplier(speed: number) {
  engine?.setSpeedMultiplier(speed);
}

function setQualityLevel(level: GalaxyQualityLevel) {
  engine?.setQualityLevel(level);
}

function skipHyperspace() {
  engine?.skipHyperspace();
}

function setGalaxyRotationEnabled(enabled: boolean) {
  engine?.setGalaxyRotationEnabled(enabled);
}

function setShowSpiralArms(show: boolean) {
  engine?.setShowSpiralArms(show);
}

function setShowNebula(show: boolean) {
  engine?.setShowNebula(show);
}

function setShowStarfield(show: boolean) {
  engine?.setShowStarfield(show);
}

function setShowSystemOrbits(show: boolean) {
  engine?.setShowSystemOrbits(show);
}

function setShowOrbits(show: boolean) {
  engine?.setShowOrbits(show);
}

function setShowAsteroidBelts(show: boolean) {
  engine?.setShowAsteroidBelts(show);
}

function setShowLabels(show: boolean) {
  engine?.setShowLabels(show);
}

function resetSimulation() {
  engine?.resetSimulation();
}

function resetCamera() {
  engine?.resetCamera();
}

function focusSystem(systemId: string) {
  engine?.selectSystem(systemId);
}

function focusStar(systemId: string) {
  engine?.selectStar(systemId);
}

function focusPlanet(systemId: string, planetId: string) {
  engine?.selectPlanet(systemId, planetId);
}

function focusSatellite(
  systemId: string,
  planetId: string,
  satelliteId: string,
) {
  engine?.selectSatellite(systemId, planetId, satelliteId);
}

function focusAsteroid(
  systemId: string,
  beltType: "skills" | "rules",
  resourceId: string,
) {
  engine?.selectAsteroid(systemId, beltType, resourceId);
}

function getEngineState(): GalaxyEngineStateSnapshot | null {
  return engine ? engine.getStateSnapshot() : null;
}

defineExpose({
  fitGalaxy,
  selectArmView,
  focusSystem,
  focusStar,
  focusPlanet,
  focusSatellite,
  focusAsteroid,
  setPaused,
  setSpeedMultiplier,
  setQualityLevel,
  skipHyperspace,
  setGalaxyRotationEnabled,
  setShowSpiralArms,
  setShowNebula,
  setShowStarfield,
  setShowSystemOrbits,
  setShowOrbits,
  setShowAsteroidBelts,
  setShowLabels,
  resetSimulation,
  resetCamera,
  getEngineState,
});

onMounted(() => {
  const container = containerRef.value;
  const canvas = canvasRef.value;
  if (!container || !canvas) return;

  engine = new GalaxyEngine(container, canvas, props.galaxy, {
    onSelectOverview: () => emit("select-overview"),
    onSelectSystem: (systemId) => emit("select-system", systemId),
    onSelectStar: (systemId) => emit("select-star", systemId),
    onSelectPlanet: (systemId, planetId) =>
      emit("select-planet", systemId, planetId),
    onSelectSatellite: (systemId, planetId, satelliteId) =>
      emit("select-satellite", systemId, planetId, satelliteId),
    onSelectAsteroid: (systemId, beltType, resourceId) =>
      emit("select-asteroid", systemId, beltType, resourceId),
    onHoverChange: (h) => {
      hovered.value = h;
      emit("hover-change", h);
    },
    onLabelsUpdate: (labels) => {
      projectedLabels.value = labels;
    },
    onStateChange: (snapshot) => {
      webglSupported.value = snapshot.webglSupported;
      currentMode.value = snapshot.mode;
      environmentMode.value = snapshot.environmentMode;
      hyperspaceActive.value = snapshot.hyperspace.active;
      emit("state-change", snapshot);
    },
    onWebGLUnavailable: () => {
      webglSupported.value = false;
    },
  });

  engine.setInspectorOpen(props.inspectorOpen);
  syncEngineSelection();
});

onBeforeUnmount(() => {
  engine?.dispose();
  engine = null;
});
</script>

<template>
  <div
    ref="containerRef"
    id="galaxy-canvas-container"
    class="galaxy-canvas-stage"
  >
    <canvas
      v-show="webglSupported"
      ref="canvasRef"
      id="galaxy-webgl-canvas"
      class="galaxy-webgl-canvas"
      aria-label="SOLARIS 3D Agent Galaxy Canvas"
    ></canvas>

    <!-- Projected 3D System Name Labels strictly in Galaxy Environment when not in Hyperspace -->
    <div
      v-if="
        webglSupported &&
        environmentMode === 'galaxy' &&
        !hyperspaceActive &&
        (currentMode === 'overview' || currentMode === 'arm')
      "
      class="projected-labels-layer"
      aria-hidden="false"
    >
      <button
        v-for="lbl in projectedLabels"
        v-show="lbl.visible"
        :key="lbl.systemId"
        :id="'galaxy-label-' + lbl.systemId"
        type="button"
        class="galaxy-system-label"
        :class="{ hovered: lbl.isHovered, focused: lbl.isFocused }"
        :style="{ left: lbl.x + 'px', top: lbl.y + 'px' }"
        @click="emit('select-system', lbl.systemId)"
      >
        <span class="lbl-row">
          <span class="lbl-dot"></span>
          <span class="lbl-name">{{ lbl.name }}</span>
        </span>
        <span class="lbl-meta">{{ lbl.agentName }}</span>
      </button>
    </div>

    <!-- Hover Tooltip -->
    <div
      v-if="webglSupported && hovered"
      id="galaxy-hover-tooltip"
      class="galaxy-hover-tooltip"
      :style="{
        left: hovered.screenX + 14 + 'px',
        top: hovered.screenY - 12 + 'px',
      }"
      role="status"
    >
      <div class="tooltip-title">{{ hovered.label }}</div>
      <div v-if="hovered.subLabel" class="tooltip-sub">
        {{ hovered.subLabel }}
      </div>
    </div>

    <!-- Accessible Spatial Fallback when WebGL is unavailable (e.g., jsdom / headless tests) -->
    <div
      v-if="!webglSupported"
      id="galaxy-spatial-fallback"
      class="spatial-fallback"
      role="region"
      aria-label="Agent Galaxy Spatial Fallback"
    >
      <div v-if="selection.kind === 'overview'" class="fallback-galaxy-grid">
        <button
          v-for="sys in galaxy.systems"
          :key="sys.id"
          :id="'galaxy-fallback-system-' + sys.id"
          type="button"
          class="fallback-system-card"
          @click="emit('select-system', sys.id)"
        >
          <div class="sys-card-top">
            <span
              class="star-dot"
              :style="{ backgroundColor: sys.star.colorHex }"
            ></span>
            <span class="sys-card-title">{{ sys.name }}</span>
            <span v-if="sys.isDemo" class="demo-pill">DEMO</span>
          </div>
          <div class="sys-card-agent">{{ sys.star.profile.name }}</div>
          <div class="sys-card-counts">
            {{ sys.planets.length }} Planets ·
            {{ sys.resources.tools.length }} Tools ·
            {{ sys.skillBelt.items.length }} Skills ·
            {{ sys.ruleBelt.items.length }} Rules
          </div>
        </button>
      </div>

      <div v-else-if="focusedSystem" class="fallback-system-detail">
        <div class="fallback-hierarchy-banner">
          <button
            id="galaxy-fallback-overview-btn"
            type="button"
            class="fallback-pill-btn"
            @click="emit('select-overview')"
          >
            Back to Galaxy Overview
          </button>
          <button
            :id="'galaxy-fallback-star-' + focusedSystem.id"
            type="button"
            class="fallback-star-btn"
            @click="emit('select-star', focusedSystem.id)"
          >
            ★ {{ focusedSystem.star.profile.name }} ({{ focusedSystem.name }})
          </button>
        </div>

        <div class="fallback-belts-row">
          <div class="fallback-belt-box">
            <div class="belt-box-title">
              Inner Asteroid Belt — Skills ({{
                focusedSystem.skillBelt.items.length
              }})
            </div>
            <div class="belt-items">
              <button
                v-for="ast in focusedSystem.skillBelt.items"
                :key="ast.id"
                :id="'galaxy-fallback-skill-' + ast.resourceId"
                type="button"
                class="asteroid-chip skill"
                @click="
                  emit(
                    'select-asteroid',
                    focusedSystem.id,
                    'skills',
                    ast.resourceId,
                  )
                "
              >
                {{ ast.name }}
              </button>
            </div>
          </div>

          <div class="fallback-belt-box">
            <div class="belt-box-title">
              Outer Asteroid Belt — Rules ({{
                focusedSystem.ruleBelt.items.length
              }})
            </div>
            <div class="belt-items">
              <button
                v-for="ast in focusedSystem.ruleBelt.items"
                :key="ast.id"
                :id="'galaxy-fallback-rule-' + ast.resourceId"
                type="button"
                class="asteroid-chip rule"
                :class="{ global: ast.scope === 'global' }"
                @click="
                  emit(
                    'select-asteroid',
                    focusedSystem.id,
                    'rules',
                    ast.resourceId,
                  )
                "
              >
                {{ ast.name }}
                <span class="scope-mini">{{
                  ast.scope === "global" ? "GLOBAL" : "AGENT"
                }}</span>
              </button>
            </div>
          </div>
        </div>

        <div class="fallback-planets-row">
          <div
            v-for="planet in focusedSystem.planets"
            :key="planet.id"
            class="fallback-planet-card"
            :class="{ selected: selectedPlanetId === planet.id }"
          >
            <button
              :id="'galaxy-fallback-planet-' + planet.id"
              type="button"
              class="planet-select-btn"
              @click="emit('select-planet', focusedSystem.id, planet.id)"
            >
              <span
                class="planet-orb"
                :style="{ backgroundColor: planet.accentColor }"
              ></span>
              <span>{{ planet.name }}</span>
            </button>
            <div class="satellites-list">
              <button
                v-for="sat in planet.tools"
                :key="sat.id"
                :id="'galaxy-fallback-sat-' + sat.id"
                type="button"
                class="sat-chip"
                @click="
                  emit('select-satellite', focusedSystem.id, planet.id, sat.id)
                "
              >
                ● {{ sat.name }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.galaxy-canvas-stage {
  position: relative;
  width: 100%;
  height: 100%;
  background: radial-gradient(circle at 50% 45%, #091326 0%, #030610 78%);
  overflow: hidden;
  user-select: none;
}

.galaxy-webgl-canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.projected-labels-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
}

.galaxy-system-label {
  position: absolute;
  transform: translate(-50%, -100%);
  pointer-events: auto;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(4, 8, 20, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.22);
  backdrop-filter: blur(6px);
  color: #f1f5f9;
  cursor: pointer;
  transition:
    border-color 150ms ease,
    background-color 150ms ease;
}

.lbl-row {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.galaxy-system-label:hover,
.galaxy-system-label.hovered,
.galaxy-system-label.focused {
  border-color: rgba(56, 189, 248, 0.72);
  background: rgba(12, 22, 46, 0.9);
}

.lbl-dot {
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: #38bdf8;
  box-shadow: 0 0 8px rgba(56, 189, 248, 0.85);
}

.lbl-name {
  font-size: 0.66rem;
  font-weight: 600;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.lbl-meta {
  font-size: 0.58rem;
  color: #94a3b8;
  white-space: nowrap;
}

.galaxy-hover-tooltip {
  position: absolute;
  z-index: 30;
  pointer-events: none;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgba(8, 14, 30, 0.92);
  border: 1px solid rgba(56, 189, 248, 0.45);
  color: #f8fafc;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}

.tooltip-title {
  font-size: 0.76rem;
  font-weight: 600;
}

.tooltip-sub {
  font-size: 0.68rem;
  color: #94a3b8;
}

/* Spatial Fallback for non-WebGL / headless environments */
.spatial-fallback {
  position: absolute;
  inset: 0;
  overflow: auto;
  padding: 96px 24px 86px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  color: #e2e8f0;
}

.fallback-galaxy-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 12px;
}

.fallback-system-card {
  text-align: left;
  padding: 12px 14px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.78);
  border: 1px solid rgba(148, 163, 184, 0.22);
  color: #f1f5f9;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.fallback-system-card:hover {
  border-color: #38bdf8;
}

.sys-card-top {
  display: flex;
  align-items: center;
  gap: 7px;
}

.star-dot {
  width: 10px;
  height: 10px;
  border-radius: 999px;
}

.sys-card-title {
  font-size: 0.82rem;
  font-weight: 600;
  flex: 1;
}

.demo-pill {
  font-size: 0.62rem;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.16);
  color: #7dd3fc;
}

.sys-card-agent {
  font-size: 0.75rem;
  color: #cbd5e1;
}

.sys-card-counts {
  font-size: 0.7rem;
  color: #94a3b8;
}

.fallback-system-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.fallback-hierarchy-banner {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.fallback-pill-btn,
.fallback-star-btn {
  padding: 7px 12px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(15, 23, 42, 0.85);
  color: #f8fafc;
  cursor: pointer;
  font-size: 0.78rem;
  font-weight: 600;
}

.fallback-belts-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px;
}

.fallback-belt-box {
  padding: 12px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.7);
  border: 1px solid rgba(148, 163, 184, 0.2);
}

.belt-box-title {
  font-size: 0.74rem;
  font-weight: 600;
  color: #94a3b8;
  margin-bottom: 8px;
}

.belt-items {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.asteroid-chip {
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid rgba(56, 189, 248, 0.35);
  background: rgba(14, 116, 144, 0.22);
  color: #e0f2fe;
  font-size: 0.7rem;
  cursor: pointer;
}

.asteroid-chip.rule {
  border-color: rgba(245, 158, 11, 0.35);
  background: rgba(120, 53, 15, 0.25);
  color: #fef3c7;
}

.asteroid-chip.rule.global {
  border-color: rgba(96, 165, 250, 0.5);
  background: rgba(30, 58, 138, 0.32);
  color: #dbeafe;
}

.scope-mini {
  margin-left: 4px;
  font-size: 0.6rem;
  opacity: 0.8;
}

.fallback-planets-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
}

.fallback-planet-card {
  padding: 12px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.74);
  border: 1px solid rgba(148, 163, 184, 0.2);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fallback-planet-card.selected {
  border-color: #38bdf8;
}

.planet-select-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  border: none;
  color: #f8fafc;
  font-weight: 600;
  font-size: 0.8rem;
  cursor: pointer;
  padding: 0;
}

.planet-orb {
  width: 12px;
  height: 12px;
  border-radius: 999px;
}

.satellites-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sat-chip {
  text-align: left;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.2);
  background: rgba(30, 41, 59, 0.65);
  color: #cbd5e1;
  font-size: 0.72rem;
  cursor: pointer;
}
</style>
