<script setup lang="ts">
import { computed, ref } from "vue";
import type { SystemWorkbenchTab } from "./StarSystemWorkbench.vue";

export type RadialFanAction = Exclude<SystemWorkbenchTab, "overview">;

const props = defineProps<{
  activeTab: RadialFanAction | null;
  systemName: string;
}>();

const emit = defineEmits<{
  (e: "select-action", action: RadialFanAction): void;
}>();

const isOpen = ref(false);
const hoveredId = ref<RadialFanAction | null>(null);

interface FanItemSpec {
  id: RadialFanAction;
  label: string;
  accent: string;
  glow: string;
  shortGlyph: string;
}

const FAN_ITEMS: FanItemSpec[] = [
  {
    id: "profile",
    label: "Profile",
    accent: "#fde047",
    glow: "rgba(253, 224, 71, 0.72)",
    shortGlyph: "★",
  },
  {
    id: "tools",
    label: "Tools",
    accent: "#38bdf8",
    glow: "rgba(56, 189, 248, 0.75)",
    shortGlyph: "◈",
  },
  {
    id: "skills",
    label: "Skills",
    accent: "#2dd4bf",
    glow: "rgba(45, 212, 191, 0.72)",
    shortGlyph: "❖",
  },
  {
    id: "rules",
    label: "Rules",
    accent: "#fb923c",
    glow: "rgba(251, 146, 60, 0.72)",
    shortGlyph: "⚖",
  },
  {
    id: "effective",
    label: "Config",
    accent: "#a78bfa",
    glow: "rgba(167, 139, 250, 0.75)",
    shortGlyph: "⚙",
  },
];

const ORIGIN = 280;
const INNER_R = 92;
const OUTER_R = 236;
const LABEL_R = 166;

function polarFromBottomRight(radius: number, degFromLeft: number) {
  const rad = (degFromLeft * Math.PI) / 180;
  return {
    x: ORIGIN - radius * Math.cos(rad),
    y: ORIGIN - radius * Math.sin(rad),
    dxNorm: -Math.cos(rad),
    dyNorm: -Math.sin(rad),
  };
}

function buildSectorPath(startDeg: number, endDeg: number): string {
  const pOut1 = polarFromBottomRight(OUTER_R, startDeg);
  const pOut2 = polarFromBottomRight(OUTER_R, endDeg);
  const pIn2 = polarFromBottomRight(INNER_R, endDeg);
  const pIn1 = polarFromBottomRight(INNER_R, startDeg);
  return [
    `M ${pOut1.x.toFixed(2)} ${pOut1.y.toFixed(2)}`,
    `A ${OUTER_R} ${OUTER_R} 0 0 1 ${pOut2.x.toFixed(2)} ${pOut2.y.toFixed(2)}`,
    `L ${pIn2.x.toFixed(2)} ${pIn2.y.toFixed(2)}`,
    `A ${INNER_R} ${INNER_R} 0 0 0 ${pIn1.x.toFixed(2)} ${pIn1.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

const wings = computed(() => {
  const minDeg = 3.5;
  const maxDeg = 86.5;
  const gapDeg = 2.2;
  const sliceSpan =
    (maxDeg - minDeg - gapDeg * (FAN_ITEMS.length - 1)) / FAN_ITEMS.length;

  // Map index 0 (Profile) at top-most wing near vertical axis down to Config near horizontal axis
  return FAN_ITEMS.map((item, idx) => {
    const reverseIdx = FAN_ITEMS.length - 1 - idx;
    const startDeg = minDeg + reverseIdx * (sliceSpan + gapDeg);
    const endDeg = startDeg + sliceSpan;
    const midDeg = (startDeg + endDeg) / 2;
    const labelPos = polarFromBottomRight(LABEL_R, midDeg);
    return {
      ...item,
      idx,
      path: buildSectorPath(startDeg, endDeg),
      labelX: labelPos.x,
      labelY: labelPos.y,
      dxNorm: labelPos.dxNorm,
      dyNorm: labelPos.dyNorm,
    };
  });
});

function toggleFan() {
  isOpen.value = !isOpen.value;
}

function handleActionClick(id: RadialFanAction) {
  emit("select-action", id);
}

function wingTransform(wing: (typeof wings.value)[number]): string {
  if (!isOpen.value) {
    return "rotate(-74deg) scale(0.18)";
  }
  const isHovered = hoveredId.value === wing.id;
  const isSelected = props.activeTab === wing.id;
  const lift = isHovered ? 13 : isSelected ? 5 : 0;
  const scale = isHovered ? 1.045 : 1;
  const tx = (wing.dxNorm * lift).toFixed(2);
  const ty = (wing.dyNorm * lift).toFixed(2);
  return `translate(${tx}px, ${ty}px) scale(${scale})`;
}

function labelStyle(wing: (typeof wings.value)[number]) {
  const isHovered = hoveredId.value === wing.id;
  const isSelected = props.activeTab === wing.id;
  const lift = isHovered ? 13 : isSelected ? 5 : 0;
  const scale = isHovered ? 1.08 : 1;
  return {
    left: `${wing.labelX}px`,
    top: `${wing.labelY}px`,
    opacity: isOpen.value ? 1 : 0,
    pointerEvents: isOpen.value ? ("auto" as const) : ("none" as const),
    transitionDelay: isOpen.value ? `${wing.idx * 38}ms` : "0ms",
    transform: isOpen.value
      ? `translate(-50%, -50%) translate(${(wing.dxNorm * lift).toFixed(2)}px, ${(wing.dyNorm * lift).toFixed(2)}px) scale(${scale})`
      : `translate(-50%, -50%) translate(${(-wing.dxNorm * 40).toFixed(2)}px, ${(-wing.dyNorm * 40).toFixed(2)}px) scale(0.4)`,
    color: isHovered || isSelected ? wing.accent : "#f8fafc",
    textShadow:
      isHovered || isSelected
        ? `0 0 12px ${wing.glow}, 0 1px 4px rgba(0,0,0,0.95)`
        : "0 1px 4px rgba(0,0,0,0.95)",
  };
}
</script>

<template>
  <div
    id="galaxy-radial-menu"
    class="radial-dock"
    :class="{ open: isOpen }"
    aria-label="Star System Radial Fan Menu"
  >
    <!-- 5 Fan Wing Sectors SVG -->
    <svg
      class="fan-svg"
      viewBox="0 0 280 280"
      width="280"
      height="280"
      aria-hidden="true"
    >
      <defs>
        <filter id="fan-glow" x="-35%" y="-35%" width="170%" height="170%">
          <feGaussianBlur stdDeviation="4.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <g
        v-for="wing in wings"
        :key="'slice-' + wing.id"
        class="fan-wing-group"
        :style="{
          transform: wingTransform(wing),
          opacity: isOpen ? 1 : 0,
          transitionDelay: isOpen ? `${wing.idx * 36}ms` : '0ms',
          filter:
            hoveredId === wing.id || activeTab === wing.id
              ? `drop-shadow(0 0 12px ${wing.glow})`
              : 'none',
        }"
        @mouseenter="hoveredId = wing.id"
        @mouseleave="hoveredId = null"
        @click="handleActionClick(wing.id)"
      >
        <path
          :d="wing.path"
          class="fan-wing-path"
          :style="{
            fill:
              hoveredId === wing.id
                ? 'rgba(15, 23, 42, 0.56)'
                : activeTab === wing.id
                  ? 'rgba(15, 23, 42, 0.44)'
                  : 'rgba(6, 12, 26, 0.24)',
            stroke:
              hoveredId === wing.id || activeTab === wing.id
                ? wing.accent
                : 'rgba(148, 163, 184, 0.34)',
            strokeWidth: hoveredId === wing.id ? 1.8 : 1.1,
          }"
        />
      </g>
    </svg>

    <!-- Accessible Interactive Fan Wing Buttons -->
    <button
      v-for="wing in wings"
      :key="'btn-' + wing.id"
      :id="'radial-action-' + wing.id"
      type="button"
      class="fan-label-btn"
      :aria-label="wing.label"
      :aria-pressed="activeTab === wing.id"
      :style="labelStyle(wing)"
      @mouseenter="hoveredId = wing.id"
      @mouseleave="hoveredId = null"
      @focus="hoveredId = wing.id"
      @blur="hoveredId = null"
      @click="handleActionClick(wing.id)"
    >
      <span class="wing-glyph" :style="{ color: wing.accent }">{{
        wing.shortGlyph
      }}</span>
      <span class="wing-label">{{ wing.label }}</span>
    </button>

    <!-- Quarter-Circle Corner Trigger (Bottom-Right) -->
    <button
      id="galaxy-radial-trigger"
      type="button"
      class="quarter-circle-trigger"
      :class="{ open: isOpen }"
      :aria-expanded="isOpen"
      :title="`Toggle ${systemName} Radial Menu`"
      @click="toggleFan"
    >
      <span class="trigger-ring" aria-hidden="true"></span>
      <span class="trigger-core" aria-hidden="true">
        <span class="core-dot"></span>
        <span class="core-label">{{ isOpen ? "✕" : "MENU" }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.radial-dock {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 280px;
  height: 280px;
  z-index: 30;
  pointer-events: none;
  overflow: visible;
}

.fan-svg {
  position: absolute;
  inset: 0;
  overflow: visible;
  pointer-events: none;
}

.fan-wing-group {
  transform-origin: 280px 280px;
  cursor: pointer;
  pointer-events: none;
  transition:
    transform 0.34s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.24s ease,
    filter 0.2s ease;
}

.radial-dock.open .fan-wing-group {
  pointer-events: auto;
}

.fan-wing-path {
  transition:
    fill 0.2s ease,
    stroke 0.2s ease,
    stroke-width 0.2s ease;
}

.fan-label-btn {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  background: transparent;
  border: none;
  padding: 6px 8px;
  cursor: pointer;
  transition:
    transform 0.34s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.24s ease,
    color 0.18s ease,
    text-shadow 0.2s ease;
}

.fan-label-btn:focus-visible {
  outline: none;
}

.wing-glyph {
  font-size: 0.88rem;
  line-height: 1;
}

.wing-label {
  font-size: 0.67rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

/* 1/4 Circle Corner Trigger anchored strictly at bottom-right */
.quarter-circle-trigger {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 82px;
  height: 82px;
  border: none;
  border-top-left-radius: 100%;
  border-top: 1.5px solid rgba(56, 189, 248, 0.65);
  border-left: 1.5px solid rgba(56, 189, 248, 0.65);
  background: radial-gradient(
    circle at 100% 100%,
    rgba(56, 189, 248, 0.32) 0%,
    rgba(15, 23, 42, 0.26) 65%,
    rgba(2, 6, 23, 0.12) 100%
  );
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #e0f2fe;
  cursor: pointer;
  pointer-events: auto;
  box-shadow: -4px -4px 20px rgba(56, 189, 248, 0.2);
  transition:
    transform 0.25s cubic-bezier(0.22, 1, 0.36, 1),
    border-color 0.22s ease,
    box-shadow 0.25s ease,
    background 0.25s ease;
}

.quarter-circle-trigger:hover {
  transform: scale(1.06);
  border-color: rgba(125, 211, 252, 0.95);
  box-shadow: -6px -6px 28px rgba(56, 189, 248, 0.45);
  background: radial-gradient(
    circle at 100% 100%,
    rgba(56, 189, 248, 0.48) 0%,
    rgba(15, 23, 42, 0.38) 68%,
    rgba(2, 6, 23, 0.16) 100%
  );
}

.quarter-circle-trigger.open {
  border-color: rgba(253, 224, 71, 0.8);
  box-shadow: -6px -6px 26px rgba(253, 224, 71, 0.32);
}

.trigger-ring {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 56px;
  height: 56px;
  border-top-left-radius: 100%;
  border-top: 1px dashed rgba(186, 230, 253, 0.4);
  border-left: 1px dashed rgba(186, 230, 253, 0.4);
  pointer-events: none;
}

.trigger-core {
  position: absolute;
  bottom: 14px;
  right: 12px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
}

.core-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #38bdf8;
  box-shadow: 0 0 10px rgba(56, 189, 248, 0.95);
}

.quarter-circle-trigger.open .core-dot {
  background: #fde047;
  box-shadow: 0 0 10px rgba(253, 224, 71, 0.95);
}

.core-label {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #f8fafc;
}
</style>
