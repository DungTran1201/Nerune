<script setup lang="ts">
import { computed, ref } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { PlanetDefinition } from "../../galaxy/domain/celestial-body-model";

const props = defineProps<{
  planet: PlanetDefinition;
  systemId: string;
  agentId?: string;
  isDemo?: boolean;
}>();

const emit = defineEmits<{
  (e: "select-satellite", satelliteId: string): void;
  (e: "back-to-system"): void;
}>();

const store = useAppStore();
const busyToolId = ref<string | null>(null);
const selectedToolToAssign = ref("");
const actionError = ref<string | null>(null);

const categoryStats = computed(() => {
  const tools = props.planet.tools;
  const bound = tools.length;
  const ready = tools.filter(
    (s) =>
      s.tool.enabled &&
      s.tool.status === "ready" &&
      (s.tool.source === "f08-companion" || s.tool.source === "f13-solaris"),
  ).length;
  const notExecutable = tools.filter(
    (s) =>
      s.tool.status === "not_executable" ||
      (s.tool.source !== "f08-companion" && s.tool.source !== "f13-solaris"),
  ).length;
  const disabled = tools.filter((s) => !s.tool.enabled).length;
  return { bound, ready, notExecutable, disabled };
});

function mapSolarisCategoryName(categoryId: string): string {
  if (categoryId === "filesystem") return "filesystem";
  if (categoryId === "memory") return "memory & knowledge";
  if (categoryId === "vision") return "computer vision";
  if (categoryId === "screen") return "screen understanding";
  return "system";
}

function isSolarisToolId(toolId: string): boolean {
  return store.state.solarisTools.some((s) => s.id === toolId);
}

const unassignedCategoryTools = computed(() => {
  if (props.isDemo || !props.agentId) return [];
  const boundIds = new Set(props.planet.tools.map((s) => s.tool.id));
  const categoryKey = props.planet.category.toLowerCase();
  const f08 = store.state.tools
    .filter(
      (t) => !boundIds.has(t.id) && t.category.toLowerCase() === categoryKey,
    )
    .map((t) => ({
      id: t.id,
      name: t.name,
      handlerAvailable: t.handlerAvailable,
      permissionLevel: t.permissionLevel,
    }));
  const solaris = store.state.solarisTools
    .filter(
      (s) =>
        !boundIds.has(s.id) &&
        mapSolarisCategoryName(s.categoryId) === categoryKey,
    )
    .map((s) => ({
      id: s.id,
      name: `${s.name} [SOLARIS]`,
      handlerAvailable: s.availability === "available",
      permissionLevel:
        s.permissionScope === "scoped-action" ? "user-action" : "read-only",
    }));
  return [...f08, ...solaris];
});

async function handleToggleTool(toolId: string, currentEnabled: boolean) {
  if (props.isDemo || !props.agentId) return;
  actionError.value = null;
  busyToolId.value = toolId;
  try {
    const ok = isSolarisToolId(toolId)
      ? await store.updateAgentSolarisToolBinding(props.agentId, toolId, {
          enabled: !currentEnabled,
        })
      : await store.updateAgentToolBinding(props.agentId, toolId, {
          enabled: !currentEnabled,
        });
    if (!ok) {
      actionError.value =
        store.state.errorMessage || "Failed to update tool binding.";
    }
  } catch (err) {
    actionError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to update tool binding.";
  } finally {
    busyToolId.value = null;
  }
}

async function handleUnassignTool(toolId: string) {
  if (props.isDemo || !props.agentId) return;
  actionError.value = null;
  busyToolId.value = toolId;
  try {
    if (isSolarisToolId(toolId)) {
      await store.unassignSolarisToolFromAgent(props.agentId, toolId);
    } else {
      await store.unassignToolFromAgent(props.agentId, toolId);
    }
  } catch (err) {
    actionError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to unassign tool.";
  } finally {
    busyToolId.value = null;
  }
}

async function handleAssignExisting() {
  if (props.isDemo || !props.agentId || !selectedToolToAssign.value) return;
  actionError.value = null;
  busyToolId.value = selectedToolToAssign.value;
  try {
    const ok = isSolarisToolId(selectedToolToAssign.value)
      ? await store.assignSolarisToolToAgent(
          props.agentId,
          selectedToolToAssign.value,
          { enabled: true },
        )
      : await store.assignToolToAgent(
          props.agentId,
          selectedToolToAssign.value,
          { enabled: true },
        );
    if (!ok) {
      actionError.value =
        store.state.errorMessage || "Failed to assign tool to agent.";
      return;
    }
    selectedToolToAssign.value = "";
  } catch (err) {
    actionError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to assign tool to agent.";
  } finally {
    busyToolId.value = null;
  }
}
</script>

<template>
  <div id="galaxy-planet-inspector" class="planet-inspector">
    <div class="top-nav">
      <button
        type="button"
        class="back-link-btn"
        @click="emit('back-to-system')"
      >
        ← Back to Star System
      </button>
    </div>

    <div class="header-block">
      <div class="type-badge">PLANET · TOOL CATEGORY</div>
      <div class="title-row">
        <span
          class="planet-swatch"
          :style="{ backgroundColor: planet.accentColor }"
        ></span>
        <h4>{{ planet.name }}</h4>
      </div>
      <p class="desc">{{ planet.description }}</p>
    </div>

    <div class="kv-grid">
      <div class="kv-item">
        <span class="kv-label">Bound Tools</span>
        <span class="kv-val mono">{{ categoryStats.bound }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Executable Ready</span>
        <span class="kv-val mono">{{ categoryStats.ready }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Not Executable</span>
        <span class="kv-val mono">{{ categoryStats.notExecutable }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Disabled</span>
        <span class="kv-val mono">{{ categoryStats.disabled }}</span>
      </div>
    </div>

    <div v-if="actionError" class="error-banner" role="alert">
      {{ actionError }}
    </div>

    <div
      v-if="!isDemo && agentId && unassignedCategoryTools.length > 0"
      class="assign-panel"
    >
      <div class="section-title">Assign Existing {{ planet.name }} Tool</div>
      <div class="assign-row">
        <select
          v-model="selectedToolToAssign"
          class="assign-select"
          aria-label="Select tool to assign"
        >
          <option value="">Choose catalog tool...</option>
          <option
            v-for="t in unassignedCategoryTools"
            :key="t.id"
            :value="t.id"
          >
            {{ t.name }} ({{
              t.handlerAvailable === false
                ? "NOT EXECUTABLE"
                : t.permissionLevel
            }})
          </option>
        </select>
        <button
          type="button"
          class="mini-action primary"
          :disabled="!selectedToolToAssign || busyToolId !== null"
          @click="handleAssignExisting"
        >
          Assign
        </button>
      </div>
    </div>

    <div class="satellites-section">
      <div class="section-title">
        Tool Satellites ({{ planet.tools.length }})
      </div>
      <div v-if="planet.tools.length === 0" class="empty-note">
        No tools bound to this category.
      </div>
      <div v-for="sat in planet.tools" :key="sat.id" class="sat-card">
        <button
          :id="'planet-inspector-sat-' + sat.id"
          type="button"
          class="sat-row-btn"
          @click="emit('select-satellite', sat.id)"
        >
          <div class="sat-row-top">
            <span
              class="sat-dot"
              :style="{ backgroundColor: sat.colorHex }"
            ></span>
            <span class="sat-name">{{ sat.name }}</span>
            <span class="perm-pill">{{ sat.tool.permissionLevel }}</span>
            <span
              class="perm-pill"
              :class="
                sat.tool.status === 'ready' && sat.tool.enabled
                  ? 'ready'
                  : 'muted'
              "
            >
              {{
                sat.tool.status === "not_executable"
                  ? "NOT EXECUTABLE"
                  : sat.tool.enabled
                    ? "READY"
                    : "DISABLED"
              }}
            </span>
          </div>
          <div class="sat-desc">{{ sat.tool.description }}</div>
        </button>

        <div v-if="!isDemo && agentId" class="sat-actions">
          <button
            type="button"
            class="mini-action"
            :disabled="busyToolId === sat.tool.id"
            @click="handleToggleTool(sat.tool.id, sat.tool.enabled)"
          >
            {{ sat.tool.enabled ? "Disable" : "Enable" }}
          </button>
          <button
            type="button"
            class="mini-action danger"
            :disabled="busyToolId === sat.tool.id"
            @click="handleUnassignTool(sat.tool.id)"
          >
            Unassign
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.planet-inspector {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.back-link-btn {
  background: transparent;
  border: none;
  color: #7dd3fc;
  font-size: 0.74rem;
  padding: 0;
  cursor: pointer;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #38bdf8;
  margin-bottom: 4px;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.planet-swatch {
  width: 12px;
  height: 12px;
  border-radius: 999px;
}

.header-block h4 {
  margin: 0;
  font-size: 0.96rem;
  color: #f8fafc;
}

.desc {
  margin: 4px 0 0;
  font-size: 0.75rem;
  line-height: 1.45;
  color: #cbd5e1;
}

.kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.kv-item {
  padding: 8px;
  border-radius: 7px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.kv-label {
  font-size: 0.65rem;
  color: #94a3b8;
}

.kv-val {
  font-size: 0.74rem;
  color: #f8fafc;
  font-weight: 600;
}

.mono {
  font-family: var(--font-family-mono);
}

.satellites-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.section-title {
  font-size: 0.71rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #94a3b8;
}

.empty-note {
  font-size: 0.74rem;
  color: #64748b;
}

.sat-row-btn {
  text-align: left;
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.16);
  color: #f1f5f9;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sat-row-btn:hover {
  border-color: rgba(56, 189, 248, 0.6);
}

.sat-row-top {
  display: flex;
  align-items: center;
  gap: 7px;
}

.sat-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
}

.sat-name {
  font-size: 0.78rem;
  font-weight: 600;
  flex: 1;
}

.perm-pill {
  font-size: 0.6rem;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}

.sat-desc {
  font-size: 0.71rem;
  color: #94a3b8;
  line-height: 1.4;
}

.error-banner {
  padding: 7px 9px;
  border-radius: 7px;
  background: rgba(239, 68, 68, 0.16);
  border: 1px solid rgba(239, 68, 68, 0.45);
  color: #fecaca;
  font-size: 0.72rem;
}

.assign-panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px;
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.assign-row {
  display: flex;
  gap: 6px;
}

.assign-select {
  flex: 1;
  min-width: 0;
  padding: 5px 7px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(2, 6, 23, 0.28);
  color: #f8fafc;
  font-size: 0.72rem;
}

.sat-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sat-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.mini-action {
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(2, 6, 23, 0.22);
  color: #e2e8f0;
  font-size: 0.68rem;
  font-weight: 600;
  cursor: pointer;
}

.mini-action.primary {
  border-color: rgba(56, 189, 248, 0.6);
  background: rgba(56, 189, 248, 0.2);
  color: #f0f9ff;
}

.mini-action.danger {
  border-color: rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

.perm-pill.ready {
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
}

.perm-pill.muted {
  background: rgba(245, 158, 11, 0.16);
  color: #fde68a;
}
</style>
