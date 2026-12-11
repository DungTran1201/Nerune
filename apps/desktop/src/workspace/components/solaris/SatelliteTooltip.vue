<script setup lang="ts">
import { computed } from "vue";
import type { SolarisToolDefinition } from "@vrm/platform-contracts";

const props = defineProps<{
  tool: SolarisToolDefinition | null;
  x: number;
  y: number;
}>();

const clampedStyle = computed(() => {
  const safeX = Math.max(16, Math.min(props.x + 14, 920));
  const safeY = Math.max(70, Math.min(props.y - 12, 560));
  return {
    left: `${safeX}px`,
    top: `${safeY}px`,
  };
});
</script>

<template>
  <div
    v-if="tool"
    id="solaris-satellite-tooltip"
    class="satellite-tooltip"
    :style="clampedStyle"
    role="status"
  >
    <div class="sat-head">
      <span
        class="sat-dot"
        :style="{ background: tool.satelliteOrbit.colorHex }"
      ></span>
      <span class="sat-name">{{ tool.name }}</span>
      <span class="sat-avail">{{ tool.availability }}</span>
    </div>
    <p class="sat-desc">{{ tool.shortDescription }}</p>
  </div>
</template>

<style scoped>
.satellite-tooltip {
  position: absolute;
  z-index: 25;
  max-width: 246px;
  padding: 9px 11px;
  border-radius: 10px;
  background: rgba(8, 13, 28, 0.88);
  border: 1px solid rgba(148, 163, 184, 0.28);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.45);
  color: #f8fafc;
  pointer-events: none;
}

.sat-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.sat-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
}

.sat-name {
  font-size: 0.8rem;
  font-weight: 700;
}

.sat-avail {
  margin-left: auto;
  font-size: 0.65rem;
  font-weight: 700;
  text-transform: uppercase;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.2);
  color: #6ee7b7;
}

.sat-desc {
  font-size: 0.72rem;
  color: #cbd5e1;
  line-height: 1.35;
}
</style>
