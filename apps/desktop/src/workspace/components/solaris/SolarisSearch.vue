<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import type {
  SolarisCategoryDefinition,
  SolarisToolDefinition,
} from "@vrm/platform-contracts";
import AppIcon from "../../../components/AppIcon.vue";

const props = defineProps<{
  open: boolean;
  categories: readonly SolarisCategoryDefinition[];
  tools: readonly SolarisToolDefinition[];
}>();

const emit = defineEmits<{
  (e: "open"): void;
  (e: "close"): void;
  (e: "select-tool", tool: SolarisToolDefinition): void;
}>();

const query = ref("");
const activeIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);

const categoryMap = computed(
  () => new Map(props.categories.map((c) => [c.id, c])),
);

const results = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return props.tools;

  const terms = q.split(/\s+/).filter(Boolean);
  return props.tools.filter((tool) => {
    const cat = categoryMap.value.get(tool.categoryId);
    const haystack = [
      tool.id,
      tool.name,
      tool.shortDescription,
      tool.purpose,
      cat?.displayName ?? "",
      ...tool.capabilities,
      ...tool.tags,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((t) => haystack.includes(t));
  });
});

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      query.value = "";
      activeIndex.value = 0;
      await nextTick();
      inputRef.value?.focus();
    }
  },
);

watch(results, () => {
  activeIndex.value = 0;
});

function handleKeydown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    emit("close");
    return;
  }
  if (e.key === "ArrowDown") {
    e.preventDefault();
    if (results.value.length > 0) {
      activeIndex.value = (activeIndex.value + 1) % results.value.length;
    }
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    if (results.value.length > 0) {
      activeIndex.value =
        (activeIndex.value - 1 + results.value.length) % results.value.length;
    }
  } else if (e.key === "Enter") {
    e.preventDefault();
    const chosen = results.value[activeIndex.value];
    if (chosen) {
      emit("select-tool", chosen);
    }
  }
}
</script>

<template>
  <div class="solaris-search-shell">
    <button
      id="solaris-search-trigger"
      type="button"
      class="search-trigger-btn"
      aria-label="Search Solaris tools and capabilities (Ctrl+K)"
      @click="emit('open')"
    >
      <AppIcon name="search" size="14" />
      <span class="trigger-text">Search capabilities…</span>
      <kbd class="trigger-kbd">Ctrl+K</kbd>
    </button>

    <div
      v-if="open"
      id="solaris-search-backdrop"
      class="search-backdrop"
      @click.self="emit('close')"
    >
      <div
        id="solaris-search-dialog"
        class="search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Global Capability Search"
        @keydown="handleKeydown"
      >
        <div class="search-input-row">
          <AppIcon name="search" size="16" class="search-icon" />
          <input
            ref="inputRef"
            id="solaris-search-input"
            v-model="query"
            type="text"
            class="search-input"
            placeholder="Search tools, capabilities, or formats (e.g. read TXT, cpu, process)…"
            aria-label="Search Solaris tools"
          />
          <button
            id="solaris-search-close"
            type="button"
            class="close-btn"
            aria-label="Close Search"
            @click="emit('close')"
          >
            <AppIcon name="close" size="14" />
          </button>
        </div>

        <ul
          v-if="results.length > 0"
          class="search-results"
          role="listbox"
          aria-label="Matching tools"
        >
          <li
            v-for="(tool, idx) in results"
            :key="tool.id"
            role="option"
            :aria-selected="idx === activeIndex"
          >
            <button
              :id="'solaris-search-result-' + tool.id"
              type="button"
              class="search-result-btn"
              :class="{ active: idx === activeIndex }"
              @click="emit('select-tool', tool)"
              @mouseenter="activeIndex = idx"
            >
              <span
                class="result-dot"
                :style="{ background: tool.satelliteOrbit.colorHex }"
              ></span>
              <span class="result-main">
                <span class="result-title-row">
                  <span class="result-name">{{ tool.name }}</span>
                  <span class="result-cat">
                    {{
                      categoryMap.get(tool.categoryId)?.displayName ||
                      tool.categoryId
                    }}
                  </span>
                </span>
                <span class="result-desc">{{ tool.shortDescription }}</span>
              </span>
            </button>
          </li>
        </ul>

        <div v-else id="solaris-search-empty" class="search-empty">
          No matching registered capabilities found for "{{ query }}".
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.search-trigger-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: 999px;
  background: rgba(8, 13, 28, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.24);
  color: #cbd5e1;
  font-size: 0.76rem;
  backdrop-filter: blur(14px);
}

.search-trigger-btn:hover {
  border-color: rgba(125, 211, 252, 0.55);
  color: #ffffff;
}

.trigger-kbd {
  padding: 1px 6px;
  border-radius: 5px;
  background: rgba(148, 163, 184, 0.16);
  font-family: var(--font-family-mono);
  font-size: 0.67rem;
  color: #94a3b8;
}

.search-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(2, 6, 23, 0.55);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 72px;
}

.search-dialog {
  width: min(540px, calc(100vw - 32px));
  border-radius: 14px;
  background: rgba(9, 14, 30, 0.94);
  border: 1px solid rgba(148, 163, 184, 0.28);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
  overflow: hidden;
  color: #f8fafc;
}

.search-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.18);
}

.search-icon {
  color: #7dd3fc;
}

.search-input {
  flex: 1;
  background: transparent;
  border: none;
  color: #f8fafc;
  font-size: 0.88rem;
  outline: none;
}

.search-input::placeholder {
  color: #64748b;
}

.close-btn {
  padding: 5px;
  border-radius: 6px;
  color: #94a3b8;
}

.close-btn:hover {
  background: rgba(148, 163, 184, 0.14);
  color: #ffffff;
}

.search-results {
  list-style: none;
  margin: 0;
  padding: 6px;
  max-height: 320px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.search-result-btn {
  width: 100%;
  text-align: left;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 9px 10px;
  border-radius: 9px;
  color: #e2e8f0;
}

.search-result-btn.active {
  background: rgba(56, 189, 248, 0.16);
}

.result-dot {
  width: 9px;
  height: 9px;
  margin-top: 5px;
  border-radius: 999px;
  flex-shrink: 0;
}

.result-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.result-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.result-name {
  font-size: 0.84rem;
  font-weight: 700;
  color: #f8fafc;
}

.result-cat {
  font-size: 0.68rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.16);
  color: #93c5fd;
}

.result-desc {
  font-size: 0.76rem;
  color: #94a3b8;
}

.search-empty {
  padding: 20px 16px;
  font-size: 0.82rem;
  color: #94a3b8;
  text-align: center;
}
</style>
