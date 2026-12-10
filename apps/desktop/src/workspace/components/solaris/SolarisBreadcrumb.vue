<script setup lang="ts">
import type {
  SolarisCategoryDefinition,
  SolarisToolDefinition,
} from "@vrm/platform-contracts";
import AppIcon from "../../../components/AppIcon.vue";

defineProps<{
  selectedCategory: SolarisCategoryDefinition | null;
  selectedTool: SolarisToolDefinition | null;
}>();

const emit = defineEmits<{
  (e: "navigate-overview"): void;
  (e: "navigate-category"): void;
}>();
</script>

<template>
  <nav
    id="solaris-breadcrumb"
    class="solaris-breadcrumb"
    aria-label="Solaris Navigation Breadcrumb"
  >
    <div class="solaris-brand-row">
      <span class="solaris-sigil" aria-hidden="true"></span>
      <span class="solaris-brand-title">SOLARIS</span>
      <span class="solaris-brand-sub">Tool Observatory</span>
    </div>

    <ol class="crumb-trail">
      <li>
        <button
          id="solaris-crumb-overview"
          type="button"
          class="crumb-btn"
          :class="{ current: !selectedCategory }"
          :aria-current="!selectedCategory ? 'location' : undefined"
          @click="emit('navigate-overview')"
        >
          Solar System
        </button>
      </li>

      <li v-if="selectedCategory" class="crumb-item">
        <AppIcon name="chevron-right" size="12" class="crumb-sep" />
        <button
          id="solaris-crumb-category"
          type="button"
          class="crumb-btn"
          :class="{ current: selectedCategory && !selectedTool }"
          :aria-current="
            selectedCategory && !selectedTool ? 'location' : undefined
          "
          @click="emit('navigate-category')"
        >
          {{ selectedCategory.displayName }}
        </button>
      </li>

      <li v-if="selectedTool" class="crumb-item">
        <AppIcon name="chevron-right" size="12" class="crumb-sep" />
        <span
          id="solaris-crumb-tool"
          class="crumb-leaf"
          aria-current="location"
        >
          {{ selectedTool.name }}
        </span>
      </li>
    </ol>
  </nav>
</template>

<style scoped>
.solaris-breadcrumb {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 9px 13px;
  border-radius: 12px;
  background: rgba(8, 13, 28, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.22);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: #f8fafc;
}

.solaris-brand-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.solaris-sigil {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: radial-gradient(circle, #fef3c7, #f59e0b);
  box-shadow: 0 0 10px rgba(251, 191, 36, 0.75);
}

.solaris-brand-title {
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.14em;
  color: #fef3c7;
}

.solaris-brand-sub {
  font-size: 0.69rem;
  color: #94a3b8;
}

.crumb-trail {
  list-style: none;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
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
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 0.78rem;
  font-weight: 600;
  color: #cbd5e1;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.crumb-btn:hover {
  background: rgba(148, 163, 184, 0.16);
  color: #ffffff;
}

.crumb-btn.current,
.crumb-leaf {
  padding: 2px 6px;
  font-size: 0.78rem;
  font-weight: 700;
  color: #7dd3fc;
}
</style>
