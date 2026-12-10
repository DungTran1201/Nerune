<script setup lang="ts">
import { ref } from "vue";
import type { SolarisMotionIntensity } from "@vrm/platform-contracts";
import AppIcon from "../../../components/AppIcon.vue";

defineProps<{
  motionIntensity: SolarisMotionIntensity;
  reducedMotion: boolean;
}>();

const emit = defineEmits<{
  (e: "update-motion", intensity: SolarisMotionIntensity): void;
  (e: "reset-camera"): void;
}>();

const helpOpen = ref(false);

const INTENSITY_OPTIONS: Array<{
  value: SolarisMotionIntensity;
  label: string;
}> = [
  { value: "full", label: "Full" },
  { value: "balanced", label: "Balanced" },
  { value: "minimal", label: "Minimal" },
];
</script>

<template>
  <div class="solaris-motion-controls">
    <div
      class="motion-pill-group"
      role="group"
      aria-label="Orbital Motion Intensity"
    >
      <span class="motion-label">Motion</span>
      <button
        v-for="opt in INTENSITY_OPTIONS"
        :key="opt.value"
        :id="'solaris-motion-' + opt.value"
        type="button"
        class="hud-seg-btn"
        :class="{ active: motionIntensity === opt.value }"
        :aria-pressed="motionIntensity === opt.value"
        @click="emit('update-motion', opt.value)"
      >
        {{ opt.label }}
      </button>
      <span
        v-if="reducedMotion"
        class="reduced-badge"
        title="System reduced motion preference is active"
      >
        Reduced
      </span>
    </div>

    <button
      id="solaris-reset-camera-btn"
      type="button"
      class="hud-action-btn"
      title="Reset Camera Framing (R)"
      aria-label="Reset Camera Framing"
      @click="emit('reset-camera')"
    >
      <AppIcon name="compass" size="14" />
      <span>Reset View</span>
    </button>

    <div class="help-anchor">
      <button
        id="solaris-shortcuts-btn"
        type="button"
        class="hud-icon-btn"
        title="Keyboard & Camera Shortcuts"
        aria-label="Keyboard and Camera Shortcuts"
        :aria-expanded="helpOpen"
        @click="helpOpen = !helpOpen"
      >
        <AppIcon name="info" size="14" />
      </button>

      <div
        v-if="helpOpen"
        id="solaris-shortcuts-popover"
        class="shortcuts-popover"
        role="dialog"
        aria-label="Solaris Shortcuts"
      >
        <div class="popover-title">Navigation Controls</div>
        <ul class="shortcut-list">
          <li><span>Drag Canvas</span><kbd>Orbit Camera</kbd></li>
          <li><span>Scroll Wheel</span><kbd>Zoom</kbd></li>
          <li><span>Search Tools</span><kbd>Ctrl + K</kbd></li>
          <li><span>Solar Overview</span><kbd>0</kbd></li>
          <li><span>System / Filesystem</span><kbd>1 / 2</kbd></li>
          <li><span>Reset Camera</span><kbd>R</kbd></li>
          <li><span>Close Overlay</span><kbd>Esc</kbd></li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.solaris-motion-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.motion-pill-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 4px 6px;
  border-radius: 999px;
  background: rgba(8, 13, 28, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.22);
  backdrop-filter: blur(14px);
}

.motion-label {
  font-size: 0.7rem;
  font-weight: 600;
  color: #94a3b8;
  padding: 0 6px 0 4px;
}

.hud-seg-btn {
  padding: 4px 9px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  color: #cbd5e1;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.hud-seg-btn:hover {
  background: rgba(148, 163, 184, 0.16);
  color: #ffffff;
}

.hud-seg-btn.active {
  background: rgba(56, 189, 248, 0.22);
  color: #7dd3fc;
}

.reduced-badge {
  font-size: 0.67rem;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.2);
  color: #fcd34d;
}

.hud-action-btn,
.hud-icon-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 999px;
  background: rgba(8, 13, 28, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.24);
  color: #f1f5f9;
  font-size: 0.74rem;
  font-weight: 600;
  backdrop-filter: blur(14px);
}

.hud-icon-btn {
  padding: 7px;
}

.hud-action-btn:hover,
.hud-icon-btn:hover {
  border-color: rgba(125, 211, 252, 0.6);
  color: #ffffff;
}

.help-anchor {
  position: relative;
}

.shortcuts-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  width: 248px;
  padding: 12px;
  border-radius: 12px;
  background: rgba(9, 14, 30, 0.92);
  border: 1px solid rgba(148, 163, 184, 0.26);
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.55);
  color: #f8fafc;
  z-index: 40;
}

.popover-title {
  font-size: 0.74rem;
  font-weight: 700;
  color: #94a3b8;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  margin-bottom: 8px;
}

.shortcut-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.shortcut-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.76rem;
  color: #e2e8f0;
}

.shortcut-list kbd {
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(148, 163, 184, 0.16);
  border: 1px solid rgba(148, 163, 184, 0.22);
  font-family: var(--font-family-mono);
  font-size: 0.7rem;
  color: #bae6fd;
}
</style>
