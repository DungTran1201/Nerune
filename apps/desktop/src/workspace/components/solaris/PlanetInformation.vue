<script setup lang="ts">
import { computed } from "vue";
import type {
  SolarisCategoryDefinition,
  SolarisToolDefinition,
} from "@vrm/platform-contracts";

const props = defineProps<{
  category: SolarisCategoryDefinition | null;
  tools: readonly SolarisToolDefinition[];
  isFocused: boolean;
}>();

const categoryTools = computed(() => {
  if (!props.category) return [];
  return props.tools.filter((t) => t.categoryId === props.category!.id);
});

const availabilitySummary = computed(() => {
  const total = categoryTools.value.length;
  const ready = categoryTools.value.filter(
    (t) => t.availability === "available",
  ).length;
  return `${ready}/${total} Operational`;
});
</script>

<template>
  <aside
    v-if="category"
    id="solaris-planet-info"
    class="planet-info-card"
    :style="{ '--planet-accent': category.accentColor }"
    aria-live="polite"
  >
    <div class="planet-info-head">
      <span class="planet-dot" aria-hidden="true"></span>
      <span class="planet-title">{{ category.displayName }}</span>
      <span class="planet-status-pill">{{
        isFocused ? "Focused" : "Category"
      }}</span>
    </div>
    <p class="planet-desc">{{ category.description }}</p>
    <div class="planet-stats">
      <span>{{ categoryTools.length }} Registered Tools</span>
      <span>·</span>
      <span>{{ availabilitySummary }}</span>
    </div>
  </aside>
</template>

<style scoped>
.planet-info-card {
  max-width: 288px;
  padding: 11px 13px;
  border-radius: 12px;
  background: rgba(8, 13, 28, 0.76);
  border: 1px solid rgba(148, 163, 184, 0.22);
  border-left: 3px solid var(--planet-accent);
  backdrop-filter: blur(14px);
  color: #f8fafc;
  pointer-events: none;
}

.planet-info-head {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 5px;
}

.planet-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--planet-accent);
}

.planet-title {
  font-size: 0.85rem;
  font-weight: 700;
}

.planet-status-pill {
  margin-left: auto;
  font-size: 0.66rem;
  font-weight: 700;
  text-transform: uppercase;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.18);
  color: #bae6fd;
}

.planet-desc {
  font-size: 0.74rem;
  color: #cbd5e1;
  line-height: 1.4;
  margin-bottom: 6px;
}

.planet-stats {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.71rem;
  font-weight: 600;
  color: #94a3b8;
}
</style>
