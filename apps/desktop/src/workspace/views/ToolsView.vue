<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  SolarisCategoryDefinition,
  SolarisCategoryId,
  SolarisDirectoryGrantDTO,
  SolarisMotionIntensity,
  SolarisToolConfiguration,
  SolarisToolDefinition,
  SolarisToolTestResult,
  SolarisToolTestRun,
} from "@vrm/platform-contracts";
import SolarisCanvas from "../components/solaris/SolarisCanvas.vue";
import SolarisBreadcrumb from "../components/solaris/SolarisBreadcrumb.vue";
import SolarisSearch from "../components/solaris/SolarisSearch.vue";
import SolarisMotionControls from "../components/solaris/SolarisMotionControls.vue";
import PlanetInformation from "../components/solaris/PlanetInformation.vue";
import SatelliteTooltip from "../components/solaris/SatelliteTooltip.vue";
import ToolWorkbenchOverlay from "../components/solaris/ToolWorkbenchOverlay.vue";
import {
  SOLARIS_FALLBACK_CATEGORIES,
  SOLARIS_FALLBACK_TOOLS,
} from "../solaris/catalog/fallback-catalog";
import {
  executeSolarisToolTest,
  fetchSolarisCatalog,
  fetchSolarisToolDetail,
  pickSolarisDirectoryGrant,
  pickSolarisFileGrant,
  resetSolarisToolConfig,
  revokeSolarisGrant,
  saveSolarisToolConfig,
} from "../solaris/application/solaris-service";
import type {
  SolarisEngineStateSnapshot,
  SolarisHoverTarget,
} from "../solaris/engine/types";

const store = useAppStore();

const canvasCompRef = ref<InstanceType<typeof SolarisCanvas> | null>(null);
const categories = ref<SolarisCategoryDefinition[]>([
  ...SOLARIS_FALLBACK_CATEGORIES,
]);
const tools = ref<SolarisToolDefinition[]>([...SOLARIS_FALLBACK_TOOLS]);
const configurations = ref<Record<string, SolarisToolConfiguration>>({});
const grants = ref<SolarisDirectoryGrantDTO[]>([]);
const recentRunsByTool = ref<Record<string, SolarisToolTestRun[]>>({});
const testResultsByTool = ref<Record<string, SolarisToolTestResult | null>>({});

const selectedCategoryId = ref<SolarisCategoryId | null>(null);
const selectedToolId = ref<string | null>(null);
const overlayOpen = ref(false);
const searchOpen = ref(false);
const motionIntensity = ref<SolarisMotionIntensity>("balanced");
const reducedMotion = ref(false);
const hoveredTarget = ref<SolarisHoverTarget | null>(null);

const catalogError = ref<string | null>(null);
const loadingDetail = ref(false);
const savingConfig = ref(false);
const runningTest = ref(false);
const configMessage = ref<string | null>(null);
const configError = ref<string | null>(null);

const lastTriggerElement = ref<HTMLElement | null>(null);

const selectedCategory = computed(
  () => categories.value.find((c) => c.id === selectedCategoryId.value) ?? null,
);

const selectedTool = computed(
  () => tools.value.find((t) => t.id === selectedToolId.value) ?? null,
);

const focusedPlanetTools = computed(() => {
  if (!selectedCategoryId.value) return [];
  return tools.value.filter((t) => t.categoryId === selectedCategoryId.value);
});

const inspectedPlanet = computed(() => {
  if (hoveredTarget.value?.kind === "planet") {
    return (
      categories.value.find((c) => c.id === hoveredTarget.value?.id) ?? null
    );
  }
  if (!overlayOpen.value && selectedCategory.value) {
    return selectedCategory.value;
  }
  return null;
});

const hoveredSatelliteTool = computed(() => {
  if (hoveredTarget.value?.kind !== "tool") return null;
  return tools.value.find((t) => t.id === hoveredTarget.value?.id) ?? null;
});

async function loadCatalog() {
  if (!store.state.isAuthenticated) return;
  catalogError.value = null;
  try {
    const snap = await fetchSolarisCatalog();
    if (snap.categories.length > 0) categories.value = snap.categories;
    if (snap.tools.length > 0) tools.value = snap.tools;
    configurations.value = snap.configurations || {};
    grants.value = snap.grants || [];
  } catch (err: any) {
    catalogError.value =
      err?.message || "Could not refresh Solaris catalog from local server.";
  }
}

async function loadToolDetail(toolId: string) {
  if (!store.state.isAuthenticated) return;
  loadingDetail.value = true;
  try {
    const detail = await fetchSolarisToolDetail(toolId);
    configurations.value = {
      ...configurations.value,
      [toolId]: detail.configuration,
    };
    recentRunsByTool.value = {
      ...recentRunsByTool.value,
      [toolId]: detail.recentRuns,
    };
    grants.value = detail.grants;
  } catch {
    // Keep fallback metadata usable if offline
  } finally {
    loadingDetail.value = false;
  }
}

function navigateOverview() {
  selectedCategoryId.value = null;
  selectedToolId.value = null;
  overlayOpen.value = false;
  configMessage.value = null;
  configError.value = null;
}

function navigateCategory(categoryId: SolarisCategoryId) {
  selectedCategoryId.value = categoryId;
  selectedToolId.value = null;
  overlayOpen.value = false;
  configMessage.value = null;
  configError.value = null;
}

function openToolWorkbench(toolId: string, categoryId: SolarisCategoryId) {
  if (
    typeof document !== "undefined" &&
    document.activeElement instanceof HTMLElement
  ) {
    lastTriggerElement.value = document.activeElement;
  }
  selectedCategoryId.value = categoryId;
  selectedToolId.value = toolId;
  overlayOpen.value = true;
  configMessage.value = null;
  configError.value = null;
  void loadToolDetail(toolId);
}

async function closeWorkbench() {
  overlayOpen.value = false;
  selectedToolId.value = null;
  configMessage.value = null;
  configError.value = null;
  await nextTick();
  lastTriggerElement.value?.focus?.();
}

function handleSearchSelect(tool: SolarisToolDefinition) {
  searchOpen.value = false;
  openToolWorkbench(tool.id, tool.categoryId);
}

function handleEngineStateChange(snapshot: SolarisEngineStateSnapshot) {
  reducedMotion.value = snapshot.reducedMotion;
}

async function handleSaveConfig(values: Record<string, unknown>) {
  if (!selectedTool.value) return;
  savingConfig.value = true;
  configMessage.value = null;
  configError.value = null;
  try {
    const res = await saveSolarisToolConfig(selectedTool.value.id, values);
    configurations.value = {
      ...configurations.value,
      [selectedTool.value.id]: res.configuration,
    };
    configMessage.value = "Configuration saved.";
  } catch (err: any) {
    configError.value = err?.message || "Failed to save configuration.";
  } finally {
    savingConfig.value = false;
  }
}

async function handleResetConfig() {
  if (!selectedTool.value) return;
  savingConfig.value = true;
  configMessage.value = null;
  configError.value = null;
  try {
    const res = await resetSolarisToolConfig(selectedTool.value.id);
    configurations.value = {
      ...configurations.value,
      [selectedTool.value.id]: res.configuration,
    };
    configMessage.value = "Configuration reset to defaults.";
  } catch (err: any) {
    configError.value = err?.message || "Failed to reset configuration.";
  } finally {
    savingConfig.value = false;
  }
}

async function handleRunTest(args: Record<string, unknown>) {
  if (!selectedTool.value) return;
  const toolId = selectedTool.value.id;
  runningTest.value = true;
  try {
    const res = await executeSolarisToolTest(toolId, args);
    testResultsByTool.value = {
      ...testResultsByTool.value,
      [toolId]: res,
    };
    if (res.run) {
      const prev = recentRunsByTool.value[toolId] ?? [];
      recentRunsByTool.value = {
        ...recentRunsByTool.value,
        [toolId]: [res.run, ...prev].slice(0, 12),
      };
    }
  } catch (err: any) {
    testResultsByTool.value = {
      ...testResultsByTool.value,
      [toolId]: {
        success: false,
        toolId,
        durationMs: 0,
        error: {
          code: "request_failed",
          message: err?.message || "Test execution request failed.",
        },
      },
    };
  } finally {
    runningTest.value = false;
  }
}

async function handlePickDirectory() {
  configError.value = null;
  const res = await pickSolarisDirectoryGrant();
  if (res.errorMessage) {
    configError.value = res.errorMessage;
    return;
  }
  if (!res.canceled && res.grant) {
    grants.value = [
      res.grant,
      ...grants.value.filter((g) => g.grantId !== res.grant!.grantId),
    ];
    configMessage.value = `Authorized folder: ${res.grant.label}`;
  }
}

async function handlePickFile() {
  configError.value = null;
  const res = await pickSolarisFileGrant();
  if (res.errorMessage) {
    configError.value = res.errorMessage;
    return;
  }
  if (!res.canceled && res.grant) {
    grants.value = [
      res.grant,
      ...grants.value.filter((g) => g.grantId !== res.grant!.grantId),
    ];
    configMessage.value = `Authorized file: ${res.grant.label}`;
  }
}

async function handleRevokeGrant(grantId: string) {
  try {
    await revokeSolarisGrant(grantId);
    grants.value = grants.value.filter((g) => g.grantId !== grantId);
  } catch (err: any) {
    configError.value = err?.message || "Could not revoke grant.";
  }
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    searchOpen.value = !searchOpen.value;
    return;
  }

  if (e.key === "Escape") {
    if (searchOpen.value) {
      e.preventDefault();
      searchOpen.value = false;
      return;
    }
    if (overlayOpen.value) {
      e.preventDefault();
      void closeWorkbench();
      return;
    }
  }

  const target = e.target as HTMLElement | null;
  const inInput =
    target?.tagName === "INPUT" ||
    target?.tagName === "TEXTAREA" ||
    target?.tagName === "SELECT";
  if (inInput || searchOpen.value) return;

  if (e.key === "0") {
    navigateOverview();
  } else if (e.key === "1" && categories.value[0]) {
    navigateCategory(categories.value[0].id);
  } else if (e.key === "2" && categories.value[1]) {
    navigateCategory(categories.value[1].id);
  } else if (e.key.toLowerCase() === "r") {
    canvasCompRef.value?.resetCamera();
  }
}

onMounted(() => {
  void loadCatalog();
  if (typeof window !== "undefined") {
    window.addEventListener("keydown", handleGlobalKeydown);
  }
});

onBeforeUnmount(() => {
  if (typeof window !== "undefined") {
    window.removeEventListener("keydown", handleGlobalKeydown);
  }
});
</script>

<template>
  <div id="solaris-tool-library" class="solaris-workspace-view">
    <!-- Layer 0 & 1: Full-Bleed 3D Solar System -->
    <div class="solaris-scene-layer">
      <SolarisCanvas
        ref="canvasCompRef"
        :categories="categories"
        :tools="tools"
        :selected-category-id="selectedCategoryId"
        :selected-tool-id="selectedToolId"
        :overlay-open="overlayOpen"
        :motion-intensity="motionIntensity"
        @select-sun="navigateOverview"
        @select-category="navigateCategory"
        @select-tool="openToolWorkbench"
        @hover-change="hoveredTarget = $event"
        @state-change="handleEngineStateChange"
      />
    </div>

    <!-- Layer 3: Minimal Technical HUD -->
    <div class="solaris-hud-top">
      <div class="hud-left-cluster">
        <SolarisBreadcrumb
          :selected-category="selectedCategory"
          :selected-tool="selectedTool"
          @navigate-overview="navigateOverview"
          @navigate-category="
            selectedCategoryId && navigateCategory(selectedCategoryId)
          "
        />
        <SolarisSearch
          :open="searchOpen"
          :categories="categories"
          :tools="tools"
          @open="searchOpen = true"
          @close="searchOpen = false"
          @select-tool="handleSearchSelect"
        />
      </div>

      <SolarisMotionControls
        :motion-intensity="motionIntensity"
        :reduced-motion="reducedMotion"
        @update-motion="motionIntensity = $event"
        @reset-camera="canvasCompRef?.resetCamera()"
      />
    </div>

    <!-- Layer 2: Contextual Planet Info & Satellite Tooltip -->
    <div class="solaris-context-layer">
      <PlanetInformation
        :category="inspectedPlanet"
        :tools="tools"
        :is-focused="
          Boolean(inspectedPlanet && selectedCategoryId === inspectedPlanet.id)
        "
      />
      <div
        v-if="catalogError"
        id="solaris-catalog-error"
        class="hud-error-pill"
      >
        <span>{{ catalogError }}</span>
        <button type="button" class="retry-link" @click="loadCatalog">
          Retry
        </button>
      </div>
    </div>

    <SatelliteTooltip
      v-if="hoveredSatelliteTool && hoveredTarget"
      :tool="hoveredSatelliteTool"
      :x="hoveredTarget.screenX"
      :y="hoveredTarget.screenY"
    />

    <!-- Accessible Bottom-Left Spatial Orbit Bar (Keyboard alternative to raycasting) -->
    <nav
      id="solaris-orbit-dock"
      class="solaris-orbit-dock"
      aria-label="Solaris Celestial Navigation"
    >
      <button
        id="solaris-dock-overview"
        type="button"
        class="orbit-pill"
        :class="{ active: !selectedCategoryId }"
        @click="navigateOverview"
      >
        Sun · Overview
      </button>

      <button
        v-for="cat in categories"
        :key="cat.id"
        :id="'solaris-dock-cat-' + cat.id"
        type="button"
        class="orbit-pill"
        :class="{ active: selectedCategoryId === cat.id }"
        :style="{ '--pill-accent': cat.accentColor }"
        @click="navigateCategory(cat.id)"
      >
        <span class="pill-dot"></span>
        <span>{{ cat.displayName }}</span>
      </button>

      <template v-if="focusedPlanetTools.length > 0">
        <span class="dock-sep" aria-hidden="true">|</span>
        <button
          v-for="tool in focusedPlanetTools"
          :key="tool.id"
          :id="'solaris-dock-tool-' + tool.id"
          type="button"
          class="orbit-pill sat-pill"
          :class="{ active: selectedToolId === tool.id }"
          :style="{ '--pill-accent': tool.satelliteOrbit.colorHex }"
          @click="openToolWorkbench(tool.id, tool.categoryId)"
        >
          <span class="pill-dot"></span>
          <span>{{ tool.name }}</span>
        </button>
      </template>
    </nav>

    <!-- Layer 4: Right-Docked Tool Workbench Overlay -->
    <ToolWorkbenchOverlay
      v-if="overlayOpen && selectedTool"
      :tool="selectedTool"
      :category="selectedCategory"
      :configuration="configurations[selectedTool.id] ?? null"
      :grants="grants"
      :recent-runs="recentRunsByTool[selectedTool.id] ?? []"
      :test-result="testResultsByTool[selectedTool.id] ?? null"
      :loading-detail="loadingDetail"
      :saving-config="savingConfig"
      :running-test="runningTest"
      :config-message="configMessage"
      :config-error="configError"
      @close="closeWorkbench"
      @save-config="handleSaveConfig"
      @reset-config="handleResetConfig"
      @run-test="handleRunTest"
      @pick-directory="handlePickDirectory"
      @pick-file="handlePickFile"
      @revoke-grant="handleRevokeGrant"
    />
  </div>
</template>

<style scoped>
.solaris-workspace-view {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: #040712;
}

.solaris-scene-layer {
  position: absolute;
  inset: 0;
  z-index: 1;
}

.solaris-hud-top {
  position: absolute;
  top: 16px;
  left: 16px;
  right: 112px;
  z-index: 20;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  pointer-events: none;
}

.solaris-hud-top > * {
  pointer-events: auto;
}

.hud-left-cluster {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 10px;
}

.solaris-context-layer {
  position: absolute;
  top: 96px;
  left: 16px;
  z-index: 18;
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}

.hud-error-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: 10px;
  background: rgba(127, 29, 29, 0.85);
  border: 1px solid rgba(248, 113, 113, 0.45);
  color: #fecaca;
  font-size: 0.75rem;
}

.retry-link {
  color: #ffffff;
  font-weight: 700;
  text-decoration: underline;
}

.solaris-orbit-dock {
  position: absolute;
  left: 16px;
  bottom: 16px;
  z-index: 20;
  max-width: calc(100% - 32px);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 12px;
  background: rgba(8, 13, 28, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.22);
  backdrop-filter: blur(14px);
}

.orbit-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  font-size: 0.74rem;
  font-weight: 600;
  color: #cbd5e1;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.orbit-pill:hover {
  background: rgba(148, 163, 184, 0.16);
  color: #ffffff;
}

.orbit-pill.active {
  background: rgba(56, 189, 248, 0.22);
  color: #e0f2fe;
}

.pill-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--pill-accent, #94a3b8);
}

.dock-sep {
  color: rgba(148, 163, 184, 0.45);
  font-size: 0.75rem;
}

@media (max-width: 900px) {
  .solaris-hud-top {
    right: 16px;
  }

  .solaris-context-layer {
    top: 128px;
  }
}
</style>
