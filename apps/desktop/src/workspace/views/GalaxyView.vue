<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { AgentProfile } from "@vrm/platform-contracts";
import GalaxyCanvas from "../components/galaxy/GalaxyCanvas.vue";
import GalaxyHUD from "../components/galaxy/GalaxyHUD.vue";
import GalaxyNavigation from "../components/galaxy/GalaxyNavigation.vue";
import AgentCreationWorkbench from "../components/galaxy/AgentCreationWorkbench.vue";
import StarSystemWorkbench, {
  type SystemWorkbenchTab,
} from "../components/galaxy/StarSystemWorkbench.vue";
import StarSystemRadialMenu, {
  type RadialFanAction,
} from "../components/galaxy/StarSystemRadialMenu.vue";
import AgentProfileInspector from "../components/galaxy/AgentProfileInspector.vue";
import PlanetInspector from "../components/galaxy/PlanetInspector.vue";
import ToolInspector from "../components/galaxy/ToolInspector.vue";
import SkillInspector from "../components/galaxy/SkillInspector.vue";
import RuleInspector from "../components/galaxy/RuleInspector.vue";
import { loadAgentGalaxy } from "../galaxy/application/galaxy-fixture-loader";
import {
  resolveGalaxySelection,
  type GalaxySelection,
} from "../galaxy/application/galaxy-service";
import type {
  GalaxyEngineStateSnapshot,
  GalaxyEnvironmentMode,
  GalaxyPerformanceStats,
  GalaxyQualityLevel,
  GalaxySimulationControls,
  HyperspaceStateSnapshot,
} from "../galaxy/engine/galaxy-types";

const store = useAppStore();

const canvasCompRef = ref<InstanceType<typeof GalaxyCanvas> | null>(null);
const selection = ref<GalaxySelection>({ kind: "overview" });
const inspectorOpen = ref(true);
const showCreateAgentModal = ref(false);
const activeFanTab = ref<RadialFanAction | null>(null);
const workbenchInitialTab = ref<SystemWorkbenchTab>("tools");
const environmentMode = ref<GalaxyEnvironmentMode>("galaxy");
const hyperspaceState = ref<HyperspaceStateSnapshot>({
  active: false,
  locked: false,
  direction: "idle",
  phase: "GALAXY_OVERVIEW",
  phaseLabel: "Galaxy Overview",
  progress: 0,
  targetSystemId: null,
  targetSystemName: null,
  targetAgentName: null,
});

const controls = ref<GalaxySimulationControls>({
  paused: false,
  speedMultiplier: 1.0,
  qualityLevel: "balanced",
  galaxyRotationEnabled: true,
  showSpiralArms: true,
  showNebula: true,
  showStarfield: true,
  showSystemOrbits: false,
  showPlanetOrbits: true,
  showAsteroidBelts: true,
  showLabels: true,
});

const perfStats = ref<GalaxyPerformanceStats>({
  fps: 0,
  cpuFrameMs: 0,
  drawCalls: 0,
  triangles: 0,
  pointsCount: 0,
  instanceCount: 0,
  geometries: 0,
  textures: 0,
  activeLights: 3,
  systemCount: 10,
  lodTierLabel: "LOD 0 · Overview",
  lastTransitionMs: 0,
  gpuTelemetryStatus: "Unavailable (WebGL Renderer Only)",
});

const isDetailExpanded = ref(false);

const galaxy = computed(() =>
  loadAgentGalaxy({
    includeDemoSystems: false,
    liveAgents: store.state.agents,
    liveSkills: store.state.skills,
    liveRules: store.state.rules,
    liveTools: store.state.tools,
    solarisCatalogTools: store.state.solarisTools,
    solarisBindings: store.state.agentSolarisBindings,
  }),
);

const resolved = computed(() =>
  resolveGalaxySelection(galaxy.value, selection.value),
);

const showInspectorDrawer = computed(() => {
  if (hyperspaceState.value.active) return false;
  if (selection.value.kind === "overview") {
    return inspectorOpen.value;
  }
  if (!resolved.value.system) return false;
  if (
    selection.value.kind === "star" ||
    selection.value.kind === "planet" ||
    selection.value.kind === "satellite" ||
    selection.value.kind === "asteroid"
  ) {
    return true;
  }
  return activeFanTab.value !== null;
});

// Keep Focused Agent synchronized with Star System inspection without mutating activeAgentId
watch(
  () => resolved.value.system,
  (sys) => {
    store.setFocusedAgent(sys && !sys.isDemo ? sys.star.profile.id : null);
  },
  { immediate: true },
);

function handleAgentCreated(agent: AgentProfile) {
  showCreateAgentModal.value = false;
  selectSystem(`live_${agent.id}`);
}

function selectOverview() {
  selection.value = { kind: "overview" };
  activeFanTab.value = null;
  isDetailExpanded.value = false;
  workbenchInitialTab.value = "tools";
}

function selectSystem(systemId: string) {
  selection.value = { kind: "system", systemId };
  activeFanTab.value = null;
  isDetailExpanded.value = false;
  inspectorOpen.value = true;
}

function selectStar(systemId: string) {
  selection.value = { kind: "star", systemId };
  activeFanTab.value = "profile";
  workbenchInitialTab.value = "profile";
  isDetailExpanded.value = false;
  inspectorOpen.value = true;
}

function selectPlanet(systemId: string, planetId: string) {
  selection.value = { kind: "planet", systemId, planetId };
  activeFanTab.value = "tools";
  isDetailExpanded.value = false;
  inspectorOpen.value = true;
}

function selectSatellite(
  systemId: string,
  planetId: string,
  satelliteId: string,
) {
  selection.value = { kind: "satellite", systemId, planetId, satelliteId };
  activeFanTab.value = "tools";
  isDetailExpanded.value = false;
  inspectorOpen.value = true;
}

function selectAsteroid(
  systemId: string,
  beltType: "skills" | "rules",
  resourceId: string,
) {
  selection.value = { kind: "asteroid", systemId, beltType, resourceId };
  activeFanTab.value = beltType === "skills" ? "skills" : "rules";
  isDetailExpanded.value = false;
  inspectorOpen.value = true;
}

function handleRadialSelect(action: RadialFanAction) {
  const sys = resolved.value.system;
  if (!sys) return;

  if (action === "profile") {
    if (activeFanTab.value === "profile" && selection.value.kind === "star") {
      closeRadialPanel();
      return;
    }
    selectStar(sys.id);
    return;
  }

  if (activeFanTab.value === action && selection.value.kind === "system") {
    closeRadialPanel();
    return;
  }

  if (selection.value.kind !== "system") {
    selection.value = { kind: "system", systemId: sys.id };
  } else {
    canvasCompRef.value?.focusSystem(sys.id);
  }
  activeFanTab.value = action;
  workbenchInitialTab.value = action;
  isDetailExpanded.value = false;
  inspectorOpen.value = true;
}

function focusActiveSystem() {
  const sys = resolved.value.system;
  if (sys) {
    canvasCompRef.value?.focusSystem(sys.id);
  }
}

function focusActivePlanet(planetId: string) {
  const sys = resolved.value.system;
  if (sys) {
    canvasCompRef.value?.focusPlanet(sys.id, planetId);
  }
}

function focusActiveSatellite(planetId: string, satelliteId: string) {
  const sys = resolved.value.system;
  if (sys) {
    canvasCompRef.value?.focusSatellite(sys.id, planetId, satelliteId);
  }
}

function focusActiveAsteroid(beltType: "skills" | "rules", resourceId: string) {
  const sys = resolved.value.system;
  if (sys) {
    canvasCompRef.value?.focusAsteroid(sys.id, beltType, resourceId);
  }
}

function closeRadialPanel() {
  activeFanTab.value = null;
  isDetailExpanded.value = false;
  const sys = resolved.value.system;
  if (sys) {
    if (selection.value.kind !== "system") {
      selection.value = { kind: "system", systemId: sys.id };
    } else {
      canvasCompRef.value?.focusSystem(sys.id);
    }
  }
}

function handleEngineStateChange(snapshot: GalaxyEngineStateSnapshot) {
  controls.value = { ...snapshot.controls };
  perfStats.value = { ...snapshot.stats };
  environmentMode.value = snapshot.environmentMode;
  hyperspaceState.value = { ...snapshot.hyperspace };
}

function fitGalaxy() {
  selection.value = { kind: "overview" };
  workbenchInitialTab.value = "overview";
  canvasCompRef.value?.fitGalaxy();
}

function skipHyperspace() {
  canvasCompRef.value?.skipHyperspace();
}

function setQualityLevel(level: GalaxyQualityLevel) {
  canvasCompRef.value?.setQualityLevel(level);
}

function navigateArm(systemId: string) {
  selection.value = { kind: "arm", systemId };
  workbenchInitialTab.value = "overview";
}

function togglePause() {
  canvasCompRef.value?.setPaused(!controls.value.paused);
}

function setSpeed(speed: number) {
  canvasCompRef.value?.setSpeedMultiplier(speed);
}

function resetSimulation() {
  canvasCompRef.value?.resetSimulation();
}

function resetCamera() {
  canvasCompRef.value?.resetCamera();
}

function toggleGalaxyRotation() {
  canvasCompRef.value?.setGalaxyRotationEnabled(
    !controls.value.galaxyRotationEnabled,
  );
}

function toggleSpiralArms() {
  canvasCompRef.value?.setShowSpiralArms(!controls.value.showSpiralArms);
}

function toggleNebula() {
  canvasCompRef.value?.setShowNebula(!controls.value.showNebula);
}

function toggleStarfield() {
  canvasCompRef.value?.setShowStarfield(!controls.value.showStarfield);
}

function toggleSystemOrbits() {
  canvasCompRef.value?.setShowSystemOrbits(!controls.value.showSystemOrbits);
}

function toggleOrbits() {
  canvasCompRef.value?.setShowOrbits(!controls.value.showPlanetOrbits);
}

function toggleBelts() {
  canvasCompRef.value?.setShowAsteroidBelts(!controls.value.showAsteroidBelts);
}

function toggleLabels() {
  canvasCompRef.value?.setShowLabels(!controls.value.showLabels);
}

function handleKeyDown(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

  if (e.key === "Escape") {
    if (
      selection.value.kind === "satellite" ||
      selection.value.kind === "planet" ||
      selection.value.kind === "asteroid" ||
      selection.value.kind === "star"
    ) {
      selectSystem(selection.value.systemId);
    } else if (selection.value.kind === "system") {
      selectOverview();
    }
  } else if (e.key.toLowerCase() === "r" && !e.ctrlKey && !e.metaKey) {
    resetCamera();
  } else if (e.key.toLowerCase() === "o" && !e.ctrlKey && !e.metaKey) {
    toggleOrbits();
  } else if (e.key.toLowerCase() === "b" && !e.ctrlKey && !e.metaKey) {
    toggleBelts();
  }
}

onMounted(() => {
  if (typeof window !== "undefined") {
    window.addEventListener("keydown", handleKeyDown);
  }
});

onBeforeUnmount(() => {
  if (typeof window !== "undefined") {
    window.removeEventListener("keydown", handleKeyDown);
  }
});
</script>

<template>
  <div id="agent-galaxy-view" class="galaxy-workbench-shell">
    <!-- Main 3D Galaxy Viewport -->
    <div class="galaxy-viewport-pane">
      <GalaxyCanvas
        ref="canvasCompRef"
        :galaxy="galaxy"
        :selection="selection"
        :inspector-open="inspectorOpen"
        @select-overview="selectOverview"
        @select-system="selectSystem"
        @select-star="selectStar"
        @select-planet="selectPlanet"
        @select-satellite="selectSatellite"
        @select-asteroid="selectAsteroid"
        @state-change="handleEngineStateChange"
      />

      <GalaxyHUD
        :systems="galaxy.systems"
        :selection="selection"
        :environment-mode="environmentMode"
        :hyperspace="hyperspaceState"
        :selected-system="resolved.system"
        :selected-planet="resolved.planet"
        :selected-satellite="resolved.satellite"
        :selected-asteroid="resolved.asteroid"
        :controls="controls"
        :stats="perfStats"
        :inspector-open="inspectorOpen"
        @navigate-overview="selectOverview"
        @navigate-arm="navigateArm"
        @navigate-system="selectSystem"
        @navigate-planet="selectPlanet"
        @fit-galaxy="fitGalaxy"
        @skip-hyperspace="skipHyperspace"
        @toggle-pause="togglePause"
        @set-speed="setSpeed"
        @set-quality="setQualityLevel"
        @reset-simulation="resetSimulation"
        @reset-camera="resetCamera"
        @toggle-galaxy-rotation="toggleGalaxyRotation"
        @toggle-spiral-arms="toggleSpiralArms"
        @toggle-nebula="toggleNebula"
        @toggle-starfield="toggleStarfield"
        @toggle-system-orbits="toggleSystemOrbits"
        @toggle-orbits="toggleOrbits"
        @toggle-belts="toggleBelts"
        @toggle-labels="toggleLabels"
        @toggle-inspector="inspectorOpen = !inspectorOpen"
      />
    </div>

    <!-- Transparent Floating Right Panel (Overview list OR Radial-triggered System Panel) -->
    <aside
      v-if="showInspectorDrawer"
      id="galaxy-inspector-panel"
      class="galaxy-inspector-drawer"
      :class="{
        'in-star-system': selection.kind !== 'overview',
        'detail-expanded': isDetailExpanded,
      }"
      aria-label="Agent Galaxy Inspector"
    >
      <GalaxyNavigation
        v-if="selection.kind === 'overview'"
        :systems="galaxy.systems"
        :active-agent-id="store.state.activeAgentId"
        :focused-agent-id="store.state.focusedAgentId"
        @select-system="selectSystem"
        @open-create-agent="showCreateAgentModal = true"
      />

      <AgentProfileInspector
        v-else-if="selection.kind === 'star' && resolved.system"
        :star="resolved.system.star"
        :system-name="resolved.system.name"
        :role="resolved.system.role"
        closable
        @close="closeRadialPanel"
        @agent-cloned="(id) => selectSystem('live_' + id)"
        @agent-deleted="selectOverview"
        @expanded-change="(v) => (isDetailExpanded = v)"
      />

      <PlanetInspector
        v-else-if="
          selection.kind === 'planet' && resolved.system && resolved.planet
        "
        :planet="resolved.planet"
        :system-id="resolved.system.id"
        :agent-id="
          resolved.system.isDemo ? undefined : resolved.system.star.profile.id
        "
        :is-demo="resolved.system.isDemo"
        @select-satellite="
          (satId) =>
            selectSatellite(resolved.system!.id, resolved.planet!.id, satId)
        "
        @back-to-system="closeRadialPanel"
      />

      <ToolInspector
        v-else-if="
          selection.kind === 'satellite' &&
          resolved.system &&
          resolved.planet &&
          resolved.satellite
        "
        :satellite="resolved.satellite"
        :planet-name="resolved.planet.name"
        :agent-id="
          resolved.system.isDemo ? undefined : resolved.system.star.profile.id
        "
        @back-to-planet="selectPlanet(resolved.system.id, resolved.planet.id)"
        @expanded-change="(v) => (isDetailExpanded = v)"
      />

      <SkillInspector
        v-else-if="
          selection.kind === 'asteroid' &&
          selection.beltType === 'skills' &&
          resolved.system &&
          resolved.asteroid
        "
        :asteroid="resolved.asteroid"
        :agent-id="
          resolved.system.isDemo ? undefined : resolved.system.star.profile.id
        "
        @back-to-system="closeRadialPanel"
        @expanded-change="(v) => (isDetailExpanded = v)"
      />

      <RuleInspector
        v-else-if="
          selection.kind === 'asteroid' &&
          selection.beltType === 'rules' &&
          resolved.system &&
          resolved.asteroid
        "
        :asteroid="resolved.asteroid"
        :agent-name="resolved.system.star.profile.name"
        :agent-id="
          resolved.system.isDemo ? undefined : resolved.system.star.profile.id
        "
        @back-to-system="closeRadialPanel"
        @expanded-change="(v) => (isDetailExpanded = v)"
      />

      <StarSystemWorkbench
        v-else-if="resolved.system && activeFanTab"
        :system="resolved.system"
        :initial-tab="activeFanTab"
        focused-tab-only
        @close="closeRadialPanel"
        @select-star="selectStar(resolved.system!.id)"
        @select-planet="(pId) => selectPlanet(resolved.system!.id, pId)"
        @select-satellite="
          (pId, sId) => selectSatellite(resolved.system!.id, pId, sId)
        "
        @select-asteroid="
          (belt, resId) => selectAsteroid(resolved.system!.id, belt, resId)
        "
        @focus-system="focusActiveSystem"
        @focus-planet="focusActivePlanet"
        @focus-satellite="focusActiveSatellite"
        @focus-asteroid="focusActiveAsteroid"
        @agent-cloned="(id) => selectSystem('live_' + id)"
        @agent-deleted="selectOverview"
        @expanded-change="(v) => (isDetailExpanded = v)"
      />
    </aside>

    <!-- Bottom-Right "+ New Star System" Button (Galaxy Overview Only) -->
    <button
      v-if="selection.kind === 'overview' && !hyperspaceState.active"
      id="galaxy-new-star-system-btn"
      type="button"
      class="new-star-system-fab"
      @click="showCreateAgentModal = true"
    >
      + New Star System
    </button>

    <!-- Bottom-Right Quarter-Circle Radial Fan Menu (Star System Focus Only) -->
    <StarSystemRadialMenu
      v-if="
        selection.kind !== 'overview' &&
        resolved.system &&
        !hyperspaceState.active
      "
      :active-tab="activeFanTab"
      :system-name="resolved.system.name"
      @select-action="handleRadialSelect"
    />

    <AgentCreationWorkbench
      v-if="showCreateAgentModal"
      @close="showCreateAgentModal = false"
      @created="handleAgentCreated"
    />
  </div>
</template>

<style scoped>
.galaxy-workbench-shell {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  overflow: hidden;
  background: #030610;
  color: #f8fafc;
}

.galaxy-viewport-pane {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
}

.galaxy-inspector-drawer {
  position: absolute;
  top: 58px;
  right: 14px;
  bottom: 72px;
  width: 310px;
  max-width: 36vw;
  z-index: 22;
  padding: 6px 4px 16px;
  overflow-y: auto;
  background: transparent;
  border-left: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

.galaxy-inspector-drawer.in-star-system {
  bottom: 248px;
}

.galaxy-inspector-drawer.detail-expanded {
  width: 580px;
  max-width: 54vw;
}

.new-star-system-fab {
  position: absolute;
  bottom: 16px;
  right: 16px;
  z-index: 28;
  padding: 10px 16px;
  border-radius: 999px;
  border: 1px solid rgba(56, 189, 248, 0.65);
  background: rgba(8, 20, 44, 0.35);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #f0f9ff;
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.03em;
  cursor: pointer;
  box-shadow: 0 0 18px rgba(56, 189, 248, 0.25);
  transition:
    transform 0.2s ease,
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    background 0.2s ease;
}

.new-star-system-fab:hover {
  transform: translateY(-2px);
  border-color: rgba(125, 211, 252, 0.95);
  background: rgba(14, 116, 144, 0.32);
  box-shadow: 0 0 26px rgba(56, 189, 248, 0.5);
}
</style>
