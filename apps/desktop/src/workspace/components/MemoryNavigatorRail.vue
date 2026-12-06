<script setup lang="ts">
import { ref } from "vue";
import type {
  MemoryClaimDTO,
  TopicDomainKind,
  TrustState,
  VisibilityScope,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import type { FlyoutMode } from "../memory/memory-view-constants.js";

export interface PartitionRegionDisplay {
  key: string;
  label: string;
  colorHex: string;
  claims: MemoryClaimDTO[];
}

defineProps<{
  filteredClaimsCount: number;
  partitionRegions: PartitionRegionDisplay[];
  collapsedRegions: Record<string, boolean>;
  selectedClaimId: string | null;
  flyoutMode: FlyoutMode;
  loading: boolean;
  filterDrawerOpen: boolean;
  searchQuery: string;
  trustFilter: TrustState | "all";
  visibilityFilter: VisibilityScope | "all";
  domainFilter: TopicDomainKind | "all";
  claimShortLabel: (claim: MemoryClaimDTO) => string;
}>();

const emit = defineEmits<{
  openIngest: [];
  refresh: [];
  toggleFilterDrawer: [];
  "update:searchQuery": [value: string];
  "update:trustFilter": [value: TrustState | "all"];
  "update:visibilityFilter": [value: VisibilityScope | "all"];
  "update:domainFilter": [value: TopicDomainKind | "all"];
  toggleRegion: [key: string];
  selectClaim: [claimId: string];
  openSettings: [];
}>();

const listContainerRef = ref<HTMLElement | null>(null);

function scrollToClaim(claimId: string) {
  const container = listContainerRef.value;
  if (!container) return;
  const escaped = claimId.replace(/"/g, '\\"');
  const cardEl = container.querySelector<HTMLElement>(
    `[data-claim-id="${escaped}"]`,
  );
  cardEl?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
}

defineExpose({ scrollToClaim });
</script>

<template>
  <aside
    id="right-liquid-glass-rail"
    class="right-liquid-glass"
    aria-label="Neural Memory Navigator"
  >
    <header class="rail-header">
      <div class="rail-title-wrap">
        <AppIcon name="memory" size="18" />
        <div>
          <h2>Memory Neural Space</h2>
          <p class="rail-subtitle">
            {{ filteredClaimsCount }} nodes · {{ partitionRegions.length }}
            zones
          </p>
        </div>
      </div>
      <div class="rail-header-actions">
        <button
          id="open-ingest-drawer-btn"
          type="button"
          :class="[
            'ctrl-btn',
            flyoutMode === 'ingest' ? 'btn-active-tab' : 'btn-surface',
          ]"
          title="Upload .md/.txt Files or Folder into Memory Graph"
          aria-label="Upload Documents or Folder"
          @click="emit('openIngest')"
        >
          <AppIcon name="upload" size="14" />
          <span>Upload</span>
        </button>
        <button
          id="refresh-observatory-btn"
          type="button"
          class="ctrl-btn btn-icon-only"
          :disabled="loading"
          title="Refresh Neural Space"
          aria-label="Refresh Neural Memory Space"
          @click="emit('refresh')"
        >
          <AppIcon name="refresh" size="14" />
        </button>
      </div>
    </header>

    <div class="rail-search-block">
      <div class="search-input-wrap">
        <AppIcon name="search" size="14" class="search-leading-icon" />
        <input
          id="memory-search-input"
          :value="searchQuery"
          type="text"
          class="search-input"
          placeholder="Search claims, topics..."
          aria-label="Search memory claims and topics"
          @input="
            emit(
              'update:searchQuery',
              ($event.target as HTMLInputElement).value,
            )
          "
        />
      </div>
      <button
        id="toggle-filter-btn"
        type="button"
        :class="[
          'ctrl-btn',
          filterDrawerOpen ? 'btn-active-tab' : 'btn-surface',
        ]"
        title="Filter Neural Nodes"
        aria-label="Toggle Neural Filters"
        @click="emit('toggleFilterDrawer')"
      >
        <AppIcon name="filter" size="14" />
        <span>Filter</span>
      </button>
    </div>

    <div
      v-if="filterDrawerOpen"
      id="neural-filter-controls"
      class="filter-panel"
    >
      <select
        id="trust-filter-select"
        :value="trustFilter"
        class="filter-select"
        aria-label="Filter by trust state"
        @change="
          emit(
            'update:trustFilter',
            ($event.target as HTMLSelectElement).value as TrustState | 'all',
          )
        "
      >
        <option value="all">Trust: All</option>
        <option value="corroborated">Corroborated</option>
        <option value="unverified">Unverified</option>
        <option value="contested">Contested</option>
      </select>
      <select
        id="visibility-filter-select"
        :value="visibilityFilter"
        class="filter-select"
        aria-label="Filter by visibility scope"
        @change="
          emit(
            'update:visibilityFilter',
            ($event.target as HTMLSelectElement).value as
              VisibilityScope | 'all',
          )
        "
      >
        <option value="all">Visibility: All</option>
        <option value="user_global">Global</option>
        <option value="agent_scoped">Agent Scoped</option>
        <option value="user_private">Hidden</option>
      </select>
      <select
        id="domain-filter-select"
        :value="domainFilter"
        class="filter-select"
        aria-label="Filter by knowledge type"
        @change="
          emit(
            'update:domainFilter',
            ($event.target as HTMLSelectElement).value as
              TopicDomainKind | 'all',
          )
        "
      >
        <option value="all">Type: All</option>
        <option value="identity">Identity</option>
        <option value="preference">Preference</option>
        <option value="fact">Fact</option>
        <option value="habit">Habit</option>
        <option value="goal">Goal</option>
        <option value="constraint">Constraint</option>
        <option value="relationship">Relationship</option>
        <option value="skill_context">Skill Context</option>
      </select>
    </div>

    <div id="right-neural-list" ref="listContainerRef" class="rail-list-scroll">
      <div v-if="partitionRegions.length === 0" class="empty-mini padded">
        No active claims match your current search/filter criteria.
      </div>

      <section
        v-for="region in partitionRegions"
        :key="region.key"
        class="region-component-group"
      >
        <button
          type="button"
          class="region-group-header"
          @click="emit('toggleRegion', region.key)"
        >
          <span
            class="region-color-dot"
            :style="{ backgroundColor: region.colorHex }"
          />
          <span class="region-group-title">{{ region.label }}</span>
          <span class="region-count-badge">{{ region.claims.length }}</span>
          <AppIcon
            :name="
              collapsedRegions[region.key] ? 'chevron-right' : 'chevron-down'
            "
            size="13"
          />
        </button>

        <div v-if="!collapsedRegions[region.key]" class="region-cards-stack">
          <button
            v-for="claim in region.claims"
            :key="claim.id"
            type="button"
            :data-claim-id="claim.id"
            :class="[
              'neural-list-card',
              {
                selected: selectedClaimId === claim.id,
                hiddenClaim: claim.visibilityScope === 'user_private',
              },
            ]"
            @click="emit('selectClaim', claim.id)"
          >
            <div class="card-top-row">
              <span class="card-short-title">{{ claimShortLabel(claim) }}</span>
              <span :class="['trust-pill', claim.trustState]">
                {{ claim.trustState }}
              </span>
            </div>
            <p class="card-stmt-preview">{{ claim.statement }}</p>
            <div class="card-bottom-row">
              <span>{{ Math.round(claim.confidence * 100) }}% conf</span>
              <span
                v-if="claim.visibilityScope === 'user_private'"
                class="mono"
              >
                <AppIcon name="eye-off" size="11" /> Private
              </span>
            </div>
          </button>
        </div>
      </section>
    </div>

    <footer class="rail-bottom-footer">
      <button
        id="open-graph-settings-btn"
        type="button"
        :class="[
          'ctrl-btn',
          'settings-footer-btn',
          flyoutMode === 'settings' ? 'btn-active-tab' : 'btn-surface',
        ]"
        aria-label="Open Neural Graph and Memory Settings"
        @click="emit('openSettings')"
      >
        <AppIcon name="sliders" size="15" />
        <span>Neural Graph Settings</span>
        <AppIcon name="chevron-left" size="14" class="push-right" />
      </button>
    </footer>
  </aside>
</template>
