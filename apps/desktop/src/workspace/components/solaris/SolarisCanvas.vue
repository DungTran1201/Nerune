<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type {
  SolarisCategoryDefinition,
  SolarisCategoryId,
  SolarisMotionIntensity,
  SolarisToolDefinition,
} from "@vrm/platform-contracts";
import { SolarisEngine } from "../../solaris/engine/SolarisEngine";
import type {
  SolarisEngineStateSnapshot,
  SolarisHoverTarget,
} from "../../solaris/engine/types";

const props = defineProps<{
  categories: readonly SolarisCategoryDefinition[];
  tools: readonly SolarisToolDefinition[];
  selectedCategoryId: SolarisCategoryId | null;
  selectedToolId: string | null;
  overlayOpen: boolean;
  motionIntensity: SolarisMotionIntensity;
}>();

const emit = defineEmits<{
  (e: "select-sun"): void;
  (e: "select-category", categoryId: SolarisCategoryId): void;
  (e: "select-tool", toolId: string, categoryId: SolarisCategoryId): void;
  (e: "hover-change", target: SolarisHoverTarget | null): void;
  (e: "state-change", snapshot: SolarisEngineStateSnapshot): void;
}>();

const containerRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const webglSupported = ref(true);

let engine: SolarisEngine | null = null;

const focusedPlanetSatellites = computed(() => {
  if (!props.selectedCategoryId) return [];
  return props.tools.filter((t) => t.categoryId === props.selectedCategoryId);
});

function syncEngineFromProps() {
  if (!engine) return;
  if (props.selectedToolId && props.selectedCategoryId) {
    engine.selectTool(props.selectedToolId, props.selectedCategoryId);
    engine.setOverlayOpen(props.overlayOpen);
  } else if (props.selectedCategoryId) {
    engine.selectCategory(props.selectedCategoryId);
  } else {
    engine.selectSun();
  }
}

watch(
  () => [props.categories, props.tools] as const,
  ([cats, tools]) => {
    engine?.updateCatalogData({
      categories: [...cats],
      tools: [...tools],
    });
  },
);

watch(
  () => [props.selectedCategoryId, props.selectedToolId, props.overlayOpen],
  () => {
    syncEngineFromProps();
  },
);

watch(
  () => props.motionIntensity,
  (val) => {
    engine?.setMotionIntensity(val);
  },
);

function resetCamera() {
  engine?.resetCamera();
}

function getEngineState(): SolarisEngineStateSnapshot | null {
  return engine ? engine.getStateSnapshot() : null;
}

defineExpose({
  resetCamera,
  getEngineState,
});

onMounted(() => {
  const container = containerRef.value;
  const canvas = canvasRef.value;
  if (!container || !canvas) return;

  engine = new SolarisEngine(
    container,
    canvas,
    {
      categories: [...props.categories],
      tools: [...props.tools],
    },
    {
      onSelectSun: () => emit("select-sun"),
      onSelectCategory: (catId) => emit("select-category", catId),
      onSelectTool: (toolId, catId) => emit("select-tool", toolId, catId),
      onHoverChange: (hover) => emit("hover-change", hover),
      onStateChange: (snapshot) => {
        webglSupported.value = snapshot.webglSupported;
        emit("state-change", snapshot);
      },
      onWebGLUnavailable: () => {
        webglSupported.value = false;
      },
    },
  );
  engine.setMotionIntensity(props.motionIntensity);
  syncEngineFromProps();
});

onBeforeUnmount(() => {
  engine?.dispose();
  engine = null;
});
</script>

<template>
  <div
    ref="containerRef"
    id="solaris-canvas-container"
    class="solaris-canvas-stage"
    :class="{ 'overlay-shifted': overlayOpen }"
  >
    <canvas
      v-show="webglSupported"
      ref="canvasRef"
      id="solaris-webgl-canvas"
      class="solaris-webgl-canvas"
      aria-label="Solaris 3D Solar System Tool Canvas"
    ></canvas>

    <!-- Accessible Spatial Orbital Fallback when WebGL is unavailable (e.g. headless/software test) -->
    <div
      v-if="!webglSupported"
      id="solaris-spatial-fallback"
      class="spatial-fallback"
      role="region"
      aria-label="Solaris Spatial Orbital Map"
    >
      <div class="fallback-starfield" aria-hidden="true"></div>

      <div class="fallback-orbit-stage">
        <button
          id="solaris-fallback-sun"
          type="button"
          class="celestial-sun"
          :class="{ active: !selectedCategoryId }"
          title="Return to Solar Overview"
          aria-label="Solaris Sun Hub — Return to Solar Overview"
          @click="emit('select-sun')"
          @mouseenter="
            emit('hover-change', {
              kind: 'sun',
              id: 'sun',
              screenX: 180,
              screenY: 160,
            })
          "
          @mouseleave="emit('hover-change', null)"
        >
          <span class="sun-core"></span>
          <span class="celestial-tag">SOLARIS HUB</span>
        </button>

        <div class="fallback-planets-row">
          <div
            v-for="cat in categories"
            :key="cat.id"
            class="fallback-planet-cluster"
            :class="{
              focused: selectedCategoryId === cat.id,
              dimmed:
                selectedCategoryId !== null && selectedCategoryId !== cat.id,
            }"
          >
            <button
              :id="'solaris-planet-' + cat.id"
              type="button"
              class="celestial-planet-btn"
              :style="{ '--planet-accent': cat.accentColor }"
              :aria-label="`Category planet ${cat.displayName}`"
              :aria-pressed="selectedCategoryId === cat.id"
              @click="emit('select-category', cat.id)"
              @mouseenter="
                emit('hover-change', {
                  kind: 'planet',
                  id: cat.id,
                  categoryId: cat.id,
                  screenX: 260,
                  screenY: 220,
                })
              "
              @mouseleave="emit('hover-change', null)"
            >
              <span class="planet-orb"></span>
              <span
                class="planet-ring"
                v-if="cat.planetPresentation.hasRings"
              ></span>
              <span class="celestial-tag">{{ cat.displayName }}</span>
            </button>

            <!-- Satellites strictly rendered ONLY for the focused planet -->
            <div
              v-if="selectedCategoryId === cat.id"
              :id="'solaris-satellites-' + cat.id"
              class="fallback-satellites-ring"
            >
              <button
                v-for="tool in focusedPlanetSatellites"
                :key="tool.id"
                :id="'solaris-satellite-' + tool.id"
                type="button"
                class="celestial-satellite-btn"
                :class="{ selected: selectedToolId === tool.id }"
                :style="{ '--sat-accent': tool.satelliteOrbit.colorHex }"
                :aria-label="`Tool satellite ${tool.name}`"
                @click="emit('select-tool', tool.id, cat.id)"
                @mouseenter="
                  emit('hover-change', {
                    kind: 'tool',
                    id: tool.id,
                    categoryId: cat.id,
                    screenX: 320,
                    screenY: 260,
                  })
                "
                @mouseleave="emit('hover-change', null)"
              >
                <span class="sat-orb"></span>
                <span class="sat-label">{{ tool.name }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.solaris-canvas-stage {
  position: relative;
  width: 100%;
  height: 100%;
  background: radial-gradient(
    ellipse at 42% 48%,
    #0b1530 0%,
    #050a18 58%,
    #03060f 100%
  );
  overflow: hidden;
  user-select: none;
}

.solaris-webgl-canvas {
  display: block;
  width: 100%;
  height: 100%;
  outline: none;
}

.spatial-fallback {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 64px 24px;
  transition: padding-right 260ms ease;
}

.solaris-canvas-stage.overlay-shifted .spatial-fallback {
  padding-right: clamp(320px, 38%, 500px);
}

.fallback-starfield {
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(1px 1px at 14% 22%, rgba(226, 232, 240, 0.7), transparent),
    radial-gradient(
      1.5px 1.5px at 78% 18%,
      rgba(186, 230, 253, 0.65),
      transparent
    ),
    radial-gradient(1px 1px at 36% 74%, rgba(254, 243, 199, 0.6), transparent),
    radial-gradient(
      1.2px 1.2px at 66% 68%,
      rgba(226, 232, 240, 0.55),
      transparent
    ),
    radial-gradient(1px 1px at 90% 48%, rgba(199, 210, 254, 0.6), transparent);
  pointer-events: none;
}

.fallback-orbit-stage {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28px;
  z-index: 2;
}

.celestial-sun {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  background: transparent;
  color: #fef3c7;
  cursor: pointer;
}

.sun-core {
  width: 68px;
  height: 68px;
  border-radius: 999px;
  background: radial-gradient(circle at 35% 35%, #fef3c7, #f59e0b 65%, #c2410c);
  box-shadow: 0 0 36px rgba(245, 158, 11, 0.48);
  transition: transform 200ms ease;
}

.celestial-sun:hover .sun-core,
.celestial-sun.active .sun-core {
  transform: scale(1.06);
}

.fallback-planets-row {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  flex-wrap: wrap;
  gap: 36px;
}

.fallback-planet-cluster {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  transition: opacity 220ms ease;
}

.fallback-planet-cluster.dimmed {
  opacity: 0.45;
}

.celestial-planet-btn {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 16px;
  background: rgba(15, 23, 42, 0.48);
  border: 1px solid rgba(148, 163, 184, 0.2);
  color: #f8fafc;
}

.celestial-planet-btn:hover,
.fallback-planet-cluster.focused .celestial-planet-btn {
  border-color: var(--planet-accent);
  box-shadow: 0 0 24px rgba(56, 189, 248, 0.18);
}

.planet-orb {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  background: radial-gradient(
    circle at 32% 32%,
    #e0f2fe 0%,
    var(--planet-accent) 55%,
    #0f172a 100%
  );
}

.planet-ring {
  position: absolute;
  top: 26px;
  width: 68px;
  height: 16px;
  border-radius: 999px;
  border: 1.5px solid rgba(147, 197, 253, 0.55);
  transform: rotate(-14deg);
  pointer-events: none;
}

.celestial-tag {
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.fallback-satellites-ring {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  max-width: 420px;
}

.celestial-satellite-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.75);
  border: 1px solid rgba(148, 163, 184, 0.28);
  color: #f1f5f9;
  font-size: 0.78rem;
  font-weight: 600;
}

.celestial-satellite-btn:hover,
.celestial-satellite-btn.selected {
  border-color: var(--sat-accent);
  background: rgba(30, 41, 59, 0.92);
}

.sat-orb {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  background: var(--sat-accent);
}
</style>
