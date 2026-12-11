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
import AgentProfileInspector from "../components/galaxy/AgentProfileInspector.vue";
import PlanetInspector from "../components/galaxy/PlanetInspector.vue";
import ToolInspector from "../components/galaxy/ToolInspector.vue";
import SkillInspector from "../components/galaxy/SkillInspector.vue";
import RuleInspector from "../components/galaxy/RuleInspector.vue";
import { loadAgentGalaxy } from "../galaxy/application/galaxy-fixture-loader";
import {
  computeGalaxyOverviewMetrics,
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
const demoMode = ref(false);
const showCreateAgentModal = ref(false);
const workbenchInitialTab = ref<SystemWorkbenchTab>("overview");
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

const galaxy = computed(() =>
  loadAgentGalaxy({
    includeDemoSystems: demoMode.value,
    liveAgents: store.state.agents,
    liveSkills: store.state.skills,
    liveRules: store.state.rules,
    liveTools: store.state.tools,
  }),
);

const metrics = computed(() => computeGalaxyOverviewMetrics(galaxy.value));

const resolved = computed(() =>
  resolveGalaxySelection(galaxy.value, selection.value),
);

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

async function handleStartChatFromOverview(agentId: string) {
  await store.startConversationWithAgent(agentId);
}

function selectOverview() {
  selection.value = { kind: "overview" };
  workbenchInitialTab.value = "overview";
}

function selectSystem(systemId: string) {
  selection.value = { kind: "system", systemId };
  workbenchInitialTab.value = "overview";
  inspectorOpen.value = true;
}

function selectStar(systemId: string) {
  selection.value = { kind: "star", systemId };
  workbenchInitialTab.value = "profile";
  inspectorOpen.value = true;
}

function selectPlanet(systemId: string, planetId: string) {
  selection.value = { kind: "planet", systemId, planetId };
  inspectorOpen.value = true;
}

function selectSatellite(
  systemId: string,
  planetId: string,
  satelliteId: string,
) {
  selection.value = { kind: "satellite", systemId, planetId, satelliteId };
  inspectorOpen.value = true;
}

function selectAsteroid(
  systemId: string,
  beltType: "skills" | "rules",
  resourceId: string,
) {
  selection.value = { kind: "asteroid", systemId, beltType, resourceId };
  inspectorOpen.value = true;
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

    <!-- Collapsible Right-Side Unified Inspector (auto-hidden during active Hyperspace flight) -->
    <aside
      v-if="inspectorOpen && !hyperspaceState.active"
      id="galaxy-inspector-panel"
      class="galaxy-inspector-drawer"
      aria-label="Agent Galaxy Inspector"
    >
      <GalaxyNavigation
        v-if="selection.kind === 'overview'"
        :metrics="metrics"
        :systems="galaxy.systems"
        :active-agent-id="store.state.activeAgentId"
        :focused-agent-id="store.state.focusedAgentId"
        :demo-mode="demoMode"
        @select-system="selectSystem"
        @open-create-agent="showCreateAgentModal = true"
        @toggle-demo-mode="demoMode = !demoMode"
        @start-chat="handleStartChatFromOverview"
      />

      <AgentProfileInspector
        v-else-if="selection.kind === 'star' && resolved.system"
        :star="resolved.system.star"
        :system-name="resolved.system.name"
        :role="resolved.system.role"
        @agent-cloned="(id) => selectSystem('live_' + id)"
        @agent-deleted="selectOverview"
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
        @back-to-system="selectSystem(resolved.system.id)"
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
        @back-to-system="selectSystem(resolved.system.id)"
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
        @back-to-system="selectSystem(resolved.system.id)"
      />

      <StarSystemWorkbench
        v-else-if="resolved.system"
        :system="resolved.system"
        :initial-tab="workbenchInitialTab"
        @select-star="selectStar(resolved.system!.id)"
        @select-planet="(pId) => selectPlanet(resolved.system!.id, pId)"
        @select-satellite="
          (pId, sId) => selectSatellite(resolved.system!.id, pId, sId)
        "
        @select-asteroid="
          (belt, resId) => selectAsteroid(resolved.system!.id, belt, resId)
        "
        @agent-cloned="(id) => selectSystem('live_' + id)"
        @agent-deleted="selectOverview"
      />
    </aside>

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
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
}

.galaxy-inspector-drawer {
  width: 348px;
  max-width: 38vw;
  height: 100%;
  flex-shrink: 0;
  padding: 58px 16px 20px;
  overflow-y: auto;
  background: rgba(6, 11, 24, 0.9);
  border-left: 1px solid rgba(148, 163, 184, 0.18);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
}
</style>
