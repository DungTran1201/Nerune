<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import {
  parseMarkdownOrTextRule,
  parseMarkdownOrTextSkill,
} from "../../galaxy/application/resource-import-parser";
import type { StarSystemDefinition } from "../../galaxy/domain/star-system-model";
import AgentProfileInspector from "./AgentProfileInspector.vue";
import EffectiveConfigInspector from "./EffectiveConfigInspector.vue";
import RuleInspector from "./RuleInspector.vue";
import SkillInspector from "./SkillInspector.vue";
import ToolInspector from "./ToolInspector.vue";

export type SystemWorkbenchTab =
  "overview" | "profile" | "tools" | "skills" | "rules" | "effective";

const props = defineProps<{
  system: StarSystemDefinition;
  initialTab?: SystemWorkbenchTab;
  focusedTabOnly?: boolean;
}>();

const emit = defineEmits<{
  (e: "select-star"): void;
  (e: "select-planet", planetId: string): void;
  (e: "select-satellite", planetId: string, satelliteId: string): void;
  (
    e: "select-asteroid",
    beltType: "skills" | "rules",
    resourceId: string,
  ): void;
  (e: "agent-cloned", newAgentId: string): void;
  (e: "agent-deleted"): void;
  (e: "close"): void;
}>();

const store = useAppStore();
const activeTab = ref<SystemWorkbenchTab>(props.initialTab ?? "overview");
const busy = ref(false);
const actionError = ref<string | null>(null);
const actionNotice = ref<string | null>(null);

// Search & Filters
const toolSearch = ref("");
const skillSearch = ref("");
const ruleSearch = ref("");
const ruleScopeFilter = ref<"all" | "global" | "agent">("all");

// 2-Column Content Selection State
const selectedSkillId = ref<string | null>(null);
const selectedRuleId = ref<string | null>(null);
const selectedToolId = ref<string | null>(null);

const selectedSkillAsteroid = computed(() => {
  const list = props.system.skillBelt.items;
  if (!list.length) return null;
  return (
    list.find((s) => s.resourceId === selectedSkillId.value) ?? list[0] ?? null
  );
});

const selectedRuleAsteroid = computed(() => {
  const list = props.system.ruleBelt.items;
  if (!list.length) return null;
  return (
    list.find((r) => r.resourceId === selectedRuleId.value) ?? list[0] ?? null
  );
});

const selectedToolEntry = computed(() => {
  for (const p of props.system.planets) {
    for (const sat of p.tools) {
      if (
        sat.id === selectedToolId.value ||
        sat.tool.id === selectedToolId.value
      ) {
        return { planet: p, satellite: sat };
      }
    }
  }
  const firstPlanet = props.system.planets.find((p) => p.tools.length > 0);
  if (!firstPlanet || !firstPlanet.tools[0]) return null;
  return { planet: firstPlanet, satellite: firstPlanet.tools[0] };
});

// Inline Create / Import Panels (Saved agents only)
const showCreateSkill = ref(false);
const showCreateRule = ref(false);
const skillImportPreview = ref<string | null>(null);
const ruleImportPreview = ref<string | null>(null);

const newSkill = reactive({
  name: "",
  category: "General",
  description: "",
  content: "",
});

const newRule = reactive({
  name: "",
  scope: "agent" as "global" | "agent",
  priority: 1,
  content: "",
});

watch(
  () => [props.system.id, props.initialTab] as const,
  ([, nextTab]) => {
    if (nextTab) activeTab.value = nextTab;
    actionError.value = null;
    actionNotice.value = null;
  },
);

const TABS: Array<{ id: SystemWorkbenchTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "profile", label: "Profile" },
  { id: "tools", label: "Tools" },
  { id: "skills", label: "Skills" },
  { id: "rules", label: "Rules" },
  { id: "effective", label: "Config" },
];

const isActiveDefault = computed(
  () =>
    !props.system.isDemo &&
    store.state.activeAgentId === props.system.star.profile.id,
);

const filteredPlanets = computed(() => {
  const q = toolSearch.value.trim().toLowerCase();
  if (!q) return props.system.planets;
  return props.system.planets
    .map((p) => ({
      ...p,
      tools: p.tools.filter(
        (sat) =>
          sat.name.toLowerCase().includes(q) ||
          sat.tool.description.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q),
      ),
    }))
    .filter((p) => p.tools.length > 0);
});

const unassignedTools = computed(() => {
  if (props.system.isDemo) return [];
  const boundIds = new Set(props.system.resources.tools.map((t) => t.id));
  const q = toolSearch.value.trim().toLowerCase();
  return store.state.tools.filter((t) => {
    if (boundIds.has(t.id)) return false;
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.category.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q)
    );
  });
});

const filteredSkillItems = computed(() => {
  const q = skillSearch.value.trim().toLowerCase();
  if (!q) return props.system.skillBelt.items;
  return props.system.skillBelt.items.filter(
    (s) =>
      s.name.toLowerCase().includes(q) ||
      (s.category || "").toLowerCase().includes(q) ||
      s.content.toLowerCase().includes(q),
  );
});

const unassignedSkills = computed(() => {
  if (props.system.isDemo) return [];
  const boundIds = new Set(
    props.system.skillBelt.items.map((s) => s.resourceId),
  );
  const q = skillSearch.value.trim().toLowerCase();
  return store.state.skills.filter((s) => {
    if (boundIds.has(s.id)) return false;
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q)
    );
  });
});

const filteredRuleItems = computed(() => {
  const q = ruleSearch.value.trim().toLowerCase();
  return props.system.ruleBelt.items.filter((r) => {
    if (ruleScopeFilter.value === "global" && r.scope !== "global") {
      return false;
    }
    if (ruleScopeFilter.value === "agent" && r.scope === "global") {
      return false;
    }
    if (!q) return true;
    return (
      r.name.toLowerCase().includes(q) || r.content.toLowerCase().includes(q)
    );
  });
});

const duplicateRuleWarning = computed(() => {
  const n = newRule.name.trim().toLowerCase();
  if (!n) return null;
  const dup = store.state.rules.find((r) => r.name.trim().toLowerCase() === n);
  return dup
    ? `Rule "${dup.name}" already exists (${dup.scope}). Confirm whether you want another entry.`
    : null;
});

async function handleStartChat() {
  if (props.system.isDemo) return;
  actionError.value = null;
  const ok = await store.startConversationWithAgent(
    props.system.star.profile.id,
  );
  if (!ok) {
    actionError.value =
      store.state.errorMessage || "Failed to start conversation.";
  }
}

async function handleSetActiveDefault() {
  if (props.system.isDemo) return;
  await store.setActiveAgent(props.system.star.profile.id);
  actionNotice.value = `${props.system.star.profile.name} set as Active Default Agent.`;
}

async function handleAssignTool(toolId: string) {
  if (props.system.isDemo) return;
  busy.value = true;
  actionError.value = null;
  try {
    const ok = await store.assignToolToAgent(
      props.system.star.profile.id,
      toolId,
      { enabled: true },
    );
    if (!ok) {
      actionError.value =
        store.state.errorMessage || "Failed to assign tool to agent.";
    }
  } finally {
    busy.value = false;
  }
}

async function handleToggleTool(toolId: string, currentlyEnabled: boolean) {
  if (props.system.isDemo) return;
  busy.value = true;
  actionError.value = null;
  try {
    await store.updateAgentToolBinding(props.system.star.profile.id, toolId, {
      enabled: !currentlyEnabled,
    });
  } finally {
    busy.value = false;
  }
}

async function handleUnassignTool(toolId: string) {
  if (props.system.isDemo) return;
  busy.value = true;
  actionError.value = null;
  try {
    await store.unassignToolFromAgent(props.system.star.profile.id, toolId);
  } finally {
    busy.value = false;
  }
}

async function handleAssignSkill(skillId: string) {
  if (props.system.isDemo) return;
  busy.value = true;
  actionError.value = null;
  try {
    const ok = await store.assignSkillToAgent(
      props.system.star.profile.id,
      skillId,
      { enabled: true },
    );
    if (!ok) {
      actionError.value =
        store.state.errorMessage || "Failed to assign skill to agent.";
    }
  } finally {
    busy.value = false;
  }
}

async function handleToggleSkill(skillId: string, currentlyEnabled: boolean) {
  if (props.system.isDemo) return;
  busy.value = true;
  actionError.value = null;
  try {
    await store.updateAgentSkillBinding(props.system.star.profile.id, skillId, {
      enabled: !currentlyEnabled,
    });
  } finally {
    busy.value = false;
  }
}

async function handleUnassignSkill(skillId: string) {
  if (props.system.isDemo) return;
  busy.value = true;
  actionError.value = null;
  try {
    await store.unassignSkillFromAgent(props.system.star.profile.id, skillId);
  } finally {
    busy.value = false;
  }
}

async function handleSkillFileImport(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const text = await file.text();
  const parsed = parseMarkdownOrTextSkill(file.name, text);
  newSkill.name = parsed.name;
  newSkill.category = parsed.category;
  newSkill.description = parsed.description;
  newSkill.content = parsed.content;
  skillImportPreview.value = `Parsed ${file.name} (${parsed.warnings.length ? parsed.warnings.join("; ") : "ready"})`;
  showCreateSkill.value = true;
}

async function handleCreateAndBindSkill() {
  if (props.system.isDemo) return;
  if (!newSkill.name.trim() || !newSkill.content.trim()) {
    actionError.value = "Skill name and content are required.";
    return;
  }
  busy.value = true;
  actionError.value = null;
  try {
    await store.addSkill({
      name: newSkill.name.trim(),
      category: newSkill.category.trim() || "General",
      description: newSkill.description.trim(),
      content: newSkill.content.trim(),
      enabled: true,
    });
    const created = store.state.skills.find(
      (s) => s.name.trim().toLowerCase() === newSkill.name.trim().toLowerCase(),
    );
    if (created) {
      await store.assignSkillToAgent(props.system.star.profile.id, created.id, {
        enabled: true,
      });
    }
    newSkill.name = "";
    newSkill.description = "";
    newSkill.content = "";
    skillImportPreview.value = null;
    showCreateSkill.value = false;
    actionNotice.value = "Created skill and bound to this agent.";
  } finally {
    busy.value = false;
  }
}

async function handleRuleFileImport(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const text = await file.text();
  const parsed = parseMarkdownOrTextRule(
    file.name,
    text,
    store.state.rules,
    "agent",
  );
  newRule.name = parsed.name;
  newRule.scope = parsed.scope;
  newRule.priority = parsed.priority;
  newRule.content = parsed.content;
  ruleImportPreview.value = `Parsed ${file.name} (${parsed.warnings.length ? parsed.warnings.join("; ") : "ready"})`;
  showCreateRule.value = true;
}

async function handleCreateRule() {
  if (props.system.isDemo) return;
  if (!newRule.name.trim() || !newRule.content.trim()) {
    actionError.value = "Rule name and statement are required.";
    return;
  }
  busy.value = true;
  actionError.value = null;
  try {
    await store.addRule({
      name: newRule.name.trim(),
      content: newRule.content.trim(),
      scope: newRule.scope,
      applicableAgentId:
        newRule.scope === "agent" ? props.system.star.profile.id : undefined,
      priority: Math.max(1, Number(newRule.priority) || 1),
      enabled: true,
    });
    newRule.name = "";
    newRule.content = "";
    ruleImportPreview.value = null;
    showCreateRule.value = false;
    actionNotice.value = "Saved rule to SQLite.";
  } finally {
    busy.value = false;
  }
}

async function handleToggleRule(ruleId: string, currentlyEnabled: boolean) {
  if (props.system.isDemo) return;
  busy.value = true;
  try {
    await store.updateRule(ruleId, { enabled: !currentlyEnabled });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div id="galaxy-system-workbench" class="system-workbench">
    <div v-if="focusedTabOnly" class="radial-panel-topbar">
      <div class="radial-panel-title-wrap">
        <span class="type-badge">{{
          TABS.find((t) => t.id === activeTab)?.label?.toUpperCase() || "PANEL"
        }}</span>
        <span class="radial-sys-title">{{ system.star.profile.name }}</span>
      </div>
      <div class="radial-top-actions">
        <button
          v-if="!system.isDemo"
          id="workbench-start-chat-btn"
          type="button"
          class="inline-tiny-btn primary"
          @click="handleStartChat"
        >
          Chat
        </button>
        <button
          id="workbench-close-panel-btn"
          type="button"
          class="inline-tiny-btn"
          aria-label="Close panel"
          @click="emit('close')"
        >
          ✕
        </button>
      </div>
    </div>

    <div v-else class="system-header">
      <div class="badges-row">
        <span class="type-badge">STAR SYSTEM</span>
        <span v-if="system.isDemo" class="demo-badge">DEMO</span>
        <span v-else class="live-badge">SAVED</span>
        <span v-if="isActiveDefault" class="active-badge">ACTIVE DEFAULT</span>
      </div>
      <h3>{{ system.name }}</h3>
      <div class="agent-sub">
        {{ system.star.profile.name }} · {{ system.role }}
      </div>
      <div v-if="!system.isDemo" class="header-cta-row">
        <button
          id="workbench-start-chat-btn"
          type="button"
          class="cta-btn primary"
          @click="handleStartChat"
        >
          Start Conversation
        </button>
        <button
          v-if="!isActiveDefault"
          id="workbench-set-active-btn"
          type="button"
          class="cta-btn"
          @click="handleSetActiveDefault"
        >
          Set Active
        </button>
      </div>
    </div>

    <div v-if="actionError" class="error-banner" role="alert">
      {{ actionError }}
    </div>
    <div v-if="actionNotice" class="notice-banner">
      {{ actionNotice }}
    </div>

    <div
      v-if="!focusedTabOnly"
      class="tab-bar"
      role="tablist"
      aria-label="Star System Sections"
    >
      <button
        v-for="tab in TABS"
        :key="tab.id"
        :id="'workbench-tab-' + tab.id"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        class="tab-btn"
        :class="{ active: activeTab === tab.id }"
        @click="activeTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- 1. Overview Tab -->
    <div v-if="activeTab === 'overview'" class="tab-body">
      <p class="sys-desc">{{ system.star.profile.description }}</p>

      <div class="counts-grid">
        <div class="count-tile">
          <span>Planets</span>
          <strong>{{ system.planets.length }}</strong>
        </div>
        <div class="count-tile">
          <span>Tools</span>
          <strong>{{ system.resources.tools.length }}</strong>
        </div>
        <div class="count-tile">
          <span>Skills</span>
          <strong>{{ system.skillBelt.items.length }}</strong>
        </div>
        <div class="count-tile">
          <span>Rules</span>
          <strong>{{ system.ruleBelt.items.length }}</strong>
        </div>
      </div>

      <button
        id="workbench-focus-star-btn"
        type="button"
        class="focus-star-btn"
        @click="emit('select-star')"
      >
        Inspect Central Star ({{ system.star.profile.name }})
      </button>

      <div class="planet-list-block">
        <div class="block-title">Planetary Tool Categories</div>
        <button
          v-for="planet in system.planets"
          :key="planet.id"
          :id="'workbench-planet-' + planet.id"
          type="button"
          class="planet-row-btn"
          @click="emit('select-planet', planet.id)"
        >
          <span
            class="planet-dot"
            :style="{ backgroundColor: planet.accentColor }"
          ></span>
          <span class="planet-name">{{ planet.name }}</span>
          <span class="planet-meta">{{ planet.tools.length }} tools</span>
        </button>
      </div>

      <div class="meta-footnote">
        <span>Layout: {{ system.layoutType }}</span>
        <span class="mono">Seed #{{ system.seed }}</span>
      </div>
    </div>

    <!-- 2. Profile Tab -->
    <div v-else-if="activeTab === 'profile'" class="tab-body">
      <AgentProfileInspector
        :star="system.star"
        :system-name="system.name"
        :role="system.role"
        @agent-cloned="(id) => emit('agent-cloned', id)"
        @agent-deleted="emit('agent-deleted')"
      />
    </div>

    <!-- 3. Tools Tab (2-Column Layout) -->
    <div v-else-if="activeTab === 'tools'" class="workbench-two-col">
      <div class="wb-col-left">
        <input
          id="workbench-tools-search"
          v-model="toolSearch"
          type="search"
          class="tab-search"
          placeholder="Search bound or catalog tools..."
          aria-label="Search tools"
        />

        <div v-if="filteredPlanets.length === 0" class="empty-tab-note">
          No bound tools yet. Assign from catalog below.
        </div>

        <div
          v-for="planet in filteredPlanets"
          :key="planet.id"
          class="category-group"
        >
          <button
            type="button"
            class="cat-header-btn"
            @click="emit('select-planet', planet.id)"
          >
            <span
              class="planet-dot"
              :style="{ backgroundColor: planet.accentColor }"
            ></span>
            <span>{{ planet.name }}</span>
            <span class="cat-count">{{ planet.tools.length }}</span>
          </button>

          <div class="sat-mini-list">
            <div
              v-for="sat in planet.tools"
              :key="sat.id"
              class="bound-item-row"
            >
              <button
                :id="'workbench-sat-' + sat.id"
                type="button"
                class="resource-row-btn flex-grow"
                :class="{
                  selected: selectedToolEntry?.satellite.id === sat.id,
                }"
                @click="selectedToolId = sat.id"
              >
                <span class="res-title">{{ sat.name }}</span>
                <span
                  class="mini-pill"
                  :class="
                    sat.tool.status === 'not_executable'
                      ? 'warn'
                      : sat.tool.enabled
                        ? 'on'
                        : 'off'
                  "
                >
                  {{
                    sat.tool.status === "not_executable"
                      ? "NOT EXEC"
                      : sat.tool.enabled
                        ? sat.tool.permissionLevel
                        : "OFF"
                  }}
                </span>
              </button>
              <button
                v-if="!system.isDemo"
                type="button"
                class="inline-tiny-btn"
                :disabled="busy"
                :title="
                  sat.tool.enabled ? 'Disable for agent' : 'Enable for agent'
                "
                @click="handleToggleTool(sat.tool.id, sat.tool.enabled)"
              >
                {{ sat.tool.enabled ? "On" : "Off" }}
              </button>
              <button
                v-if="!system.isDemo"
                type="button"
                class="inline-tiny-btn danger"
                :disabled="busy"
                title="Unassign tool"
                @click="handleUnassignTool(sat.tool.id)"
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        <div v-if="!system.isDemo" class="catalog-box">
          <div class="block-title">Catalog ({{ unassignedTools.length }})</div>
          <div v-if="unassignedTools.length === 0" class="empty-tab-note">
            All matching tools assigned.
          </div>
          <div v-for="t in unassignedTools" :key="t.id" class="catalog-row">
            <div class="res-col">
              <span class="res-title">{{ t.name }}</span>
              <span class="res-sub">
                {{ t.category }} ·
                {{
                  t.handlerAvailable === false
                    ? "NOT EXECUTABLE"
                    : t.permissionLevel
                }}
              </span>
            </div>
            <button
              :id="'workbench-assign-tool-' + t.id"
              type="button"
              class="inline-tiny-btn primary"
              :disabled="busy"
              @click="handleAssignTool(t.id)"
            >
              Assign
            </button>
          </div>
        </div>
      </div>

      <!-- Tools Right Column: Selected Tool Content & Execution -->
      <div class="wb-col-right">
        <ToolInspector
          v-if="selectedToolEntry"
          :satellite="selectedToolEntry.satellite"
          :planet-name="selectedToolEntry.planet.name"
          :agent-id="system.isDemo ? undefined : system.star.profile.id"
          hide-back-link
        />
        <div v-else class="empty-right-card">
          Select or assign a tool to inspect details, permissions, and F08 test
          execution.
        </div>
      </div>
    </div>

    <!-- 4. Skills Tab (2-Column Layout) -->
    <div v-else-if="activeTab === 'skills'" class="workbench-two-col">
      <div class="wb-col-left">
        <div v-if="!system.isDemo" class="tool-header-actions">
          <input
            id="workbench-skills-search"
            v-model="skillSearch"
            type="search"
            class="tab-search"
            placeholder="Search skills..."
            aria-label="Search skills"
          />
          <div class="inline-action-bar">
            <button
              id="workbench-new-skill-btn"
              type="button"
              class="inline-tiny-btn primary"
              @click="showCreateSkill = !showCreateSkill"
            >
              {{ showCreateSkill ? "Cancel New" : "+ Create Skill" }}
            </button>
            <label class="inline-tiny-btn file-import-label">
              Import .md/.txt
              <input
                type="file"
                accept=".md,.txt,text/markdown,text/plain"
                class="sr-only-input"
                @change="handleSkillFileImport"
              />
            </label>
          </div>
        </div>

        <div v-if="filteredSkillItems.length === 0" class="empty-tab-note">
          No bound skills yet.
        </div>

        <div
          v-for="ast in filteredSkillItems"
          :key="ast.id"
          class="bound-item-row"
        >
          <button
            :id="'workbench-skill-' + ast.resourceId"
            type="button"
            class="resource-row-btn flex-grow"
            :class="{
              selected:
                !showCreateSkill &&
                selectedSkillAsteroid?.resourceId === ast.resourceId,
            }"
            @click="
              showCreateSkill = false;
              selectedSkillId = ast.resourceId;
            "
          >
            <div class="res-col">
              <span class="res-title">{{ ast.name }}</span>
              <span class="res-sub">{{ ast.category || "General" }}</span>
            </div>
            <span class="mini-pill" :class="ast.enabled ? 'on' : 'off'">
              {{ ast.enabled ? "On" : "Off" }}
            </span>
          </button>
          <button
            v-if="!system.isDemo"
            :id="'workbench-skill-toggle-' + ast.resourceId"
            type="button"
            class="inline-tiny-btn"
            :disabled="busy"
            @click="handleToggleSkill(ast.resourceId, ast.enabled)"
          >
            {{ ast.enabled ? "Off" : "On" }}
          </button>
          <button
            v-if="!system.isDemo"
            :id="'workbench-skill-unassign-' + ast.resourceId"
            type="button"
            class="inline-tiny-btn danger"
            :disabled="busy"
            title="Unassign from this agent"
            @click="handleUnassignSkill(ast.resourceId)"
          >
            ✕
          </button>
        </div>

        <div v-if="!system.isDemo" class="catalog-box">
          <div class="block-title">Catalog ({{ unassignedSkills.length }})</div>
          <div v-if="unassignedSkills.length === 0" class="empty-tab-note">
            All matching skills assigned.
          </div>
          <div v-for="sk in unassignedSkills" :key="sk.id" class="catalog-row">
            <div class="res-col">
              <span class="res-title">{{ sk.name }}</span>
              <span class="res-sub">{{ sk.category }}</span>
            </div>
            <button
              :id="'workbench-assign-skill-' + sk.id"
              type="button"
              class="inline-tiny-btn primary"
              :disabled="busy"
              @click="handleAssignSkill(sk.id)"
            >
              Assign
            </button>
          </div>
        </div>
      </div>

      <!-- Skills Right Column: Dedicated to Skill Content or Creation -->
      <div class="wb-col-right">
        <div v-if="showCreateSkill && !system.isDemo" class="create-card">
          <div class="block-title">Create &amp; Bind Skill</div>
          <div v-if="skillImportPreview" class="import-note">
            {{ skillImportPreview }}
          </div>
          <input
            id="new-skill-name"
            v-model="newSkill.name"
            type="text"
            class="tab-search"
            placeholder="Skill name *"
          />
          <input
            v-model="newSkill.category"
            type="text"
            class="tab-search"
            placeholder="Category (e.g. Engineering)"
          />
          <input
            v-model="newSkill.description"
            type="text"
            class="tab-search"
            placeholder="Short description"
          />
          <textarea
            id="new-skill-content"
            v-model="newSkill.content"
            rows="6"
            class="tab-textarea"
            placeholder="Skill instructions content *"
          />
          <button
            id="submit-new-skill-btn"
            type="button"
            class="cta-btn primary"
            :disabled="busy"
            @click="handleCreateAndBindSkill"
          >
            Save Skill &amp; Bind
          </button>
        </div>

        <SkillInspector
          v-else-if="selectedSkillAsteroid"
          :asteroid="selectedSkillAsteroid"
          :agent-id="system.isDemo ? undefined : system.star.profile.id"
          hide-back-link
        />

        <div v-else class="empty-right-card">
          Select a bound skill or click "+ Create Skill" to view and edit Skill
          Content.
        </div>
      </div>
    </div>

    <!-- 5. Rules Tab (2-Column Layout) -->
    <div v-else-if="activeTab === 'rules'" class="workbench-two-col">
      <div class="wb-col-left">
        <div v-if="!system.isDemo" class="tool-header-actions">
          <div class="filter-row">
            <input
              id="workbench-rules-search"
              v-model="ruleSearch"
              type="search"
              class="tab-search"
              placeholder="Search rules..."
              aria-label="Search rules"
            />
            <select
              v-model="ruleScopeFilter"
              class="scope-select"
              aria-label="Filter rules by scope"
            >
              <option value="all">All</option>
              <option value="global">Global</option>
              <option value="agent">Agent</option>
            </select>
          </div>
          <div class="inline-action-bar">
            <button
              id="workbench-new-rule-btn"
              type="button"
              class="inline-tiny-btn primary"
              @click="showCreateRule = !showCreateRule"
            >
              {{ showCreateRule ? "Cancel New" : "+ Create Rule" }}
            </button>
            <label class="inline-tiny-btn file-import-label">
              Import .md/.txt
              <input
                type="file"
                accept=".md,.txt,text/markdown,text/plain"
                class="sr-only-input"
                @change="handleRuleFileImport"
              />
            </label>
          </div>
        </div>

        <div v-if="filteredRuleItems.length === 0" class="empty-tab-note">
          No rules match filter.
        </div>

        <div
          v-for="ast in filteredRuleItems"
          :key="ast.id"
          class="bound-item-row"
        >
          <button
            :id="'workbench-rule-' + ast.resourceId"
            type="button"
            class="resource-row-btn flex-grow"
            :class="{
              selected:
                !showCreateRule &&
                selectedRuleAsteroid?.resourceId === ast.resourceId,
            }"
            @click="
              showCreateRule = false;
              selectedRuleId = ast.resourceId;
            "
          >
            <div class="res-col">
              <span class="res-title">{{ ast.name }}</span>
              <span class="res-sub">
                {{ ast.scope === "global" ? "Global" : "Agent" }} · P{{
                  ast.priority ?? 1
                }}
              </span>
            </div>
            <span
              class="mini-pill"
              :class="ast.scope === 'global' ? 'global' : 'agent'"
            >
              {{ ast.scope === "global" ? "GLOBAL" : "AGENT" }}
            </span>
          </button>
          <button
            v-if="!system.isDemo"
            type="button"
            class="inline-tiny-btn"
            :disabled="busy"
            @click="handleToggleRule(ast.resourceId, ast.enabled)"
          >
            {{ ast.enabled ? "On" : "Off" }}
          </button>
        </div>
      </div>

      <!-- Rules Right Column: Dedicated to Rule Statement or Creation -->
      <div class="wb-col-right">
        <div v-if="showCreateRule && !system.isDemo" class="create-card">
          <div class="block-title">Create Rule</div>
          <div v-if="ruleImportPreview" class="import-note">
            {{ ruleImportPreview }}
          </div>
          <div v-if="duplicateRuleWarning" class="warn-inline-box">
            {{ duplicateRuleWarning }}
          </div>
          <input
            id="new-rule-name"
            v-model="newRule.name"
            type="text"
            class="tab-search"
            placeholder="Rule name *"
          />
          <div class="filter-row">
            <select v-model="newRule.scope" class="scope-select">
              <option value="agent">
                Agent ({{ system.star.profile.name }})
              </option>
              <option value="global">Global (All Agents)</option>
            </select>
            <input
              v-model.number="newRule.priority"
              type="number"
              min="1"
              class="priority-input"
              aria-label="Priority"
            />
          </div>
          <textarea
            id="new-rule-content"
            v-model="newRule.content"
            rows="6"
            class="tab-textarea"
            placeholder="Rule instruction for LLM *"
          />
          <button
            id="submit-new-rule-btn"
            type="button"
            class="cta-btn primary"
            :disabled="busy"
            @click="handleCreateRule"
          >
            Save Rule
          </button>
        </div>

        <RuleInspector
          v-else-if="selectedRuleAsteroid"
          :asteroid="selectedRuleAsteroid"
          :agent-name="system.star.profile.name"
          :agent-id="system.isDemo ? undefined : system.star.profile.id"
          hide-back-link
        />

        <div v-else class="empty-right-card">
          Select a rule or click "+ Create Rule" to view and edit Rule
          Statement.
        </div>
      </div>
    </div>

    <!-- 6. Effective Runtime Configuration Tab -->
    <div v-else-if="activeTab === 'effective'" class="tab-body">
      <EffectiveConfigInspector :system="system" />
    </div>
  </div>
</template>

<style scoped>
.system-workbench {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.badges-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 3px;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #38bdf8;
}

.demo-badge {
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.16);
  color: #7dd3fc;
}

.live-badge {
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
}

.system-header h3 {
  margin: 0;
  font-size: 1rem;
  color: #f8fafc;
}

.agent-sub {
  margin-top: 2px;
  font-size: 0.74rem;
  color: #94a3b8;
}

.tab-bar {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.8);
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.tab-btn {
  padding: 5px 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #94a3b8;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
}

.tab-btn.active {
  background: rgba(56, 189, 248, 0.22);
  color: #f0f9ff;
}

.tab-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sys-desc {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.45;
  color: #cbd5e1;
}

.counts-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.count-tile {
  padding: 7px 6px;
  border-radius: 7px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  font-size: 0.65rem;
  color: #94a3b8;
}

.count-tile strong {
  font-size: 0.9rem;
  color: #f8fafc;
  font-family: var(--font-family-mono);
}

.focus-star-btn {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid rgba(253, 224, 71, 0.35);
  background: rgba(250, 204, 21, 0.1);
  color: #fef08a;
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
}

.focus-star-btn:hover {
  background: rgba(250, 204, 21, 0.18);
}

.planet-list-block,
.category-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.block-title {
  font-size: 0.69rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #94a3b8;
}

.planet-row-btn,
.cat-header-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.7);
  border: 1px solid rgba(148, 163, 184, 0.16);
  color: #f1f5f9;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}

.planet-row-btn:hover,
.cat-header-btn:hover {
  border-color: rgba(56, 189, 248, 0.55);
}

.planet-dot {
  width: 9px;
  height: 9px;
  border-radius: 999px;
}

.planet-name {
  flex: 1;
  text-align: left;
}

.planet-meta,
.cat-count {
  font-size: 0.69rem;
  color: #94a3b8;
  font-family: var(--font-family-mono);
}

.sat-mini-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-left: 10px;
}

.resource-row-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  padding: 7px 9px;
  border-radius: 7px;
  background: rgba(15, 23, 42, 0.62);
  border: 1px solid rgba(148, 163, 184, 0.14);
  color: #e2e8f0;
  font-size: 0.73rem;
  cursor: pointer;
}

.resource-row-btn:hover {
  border-color: rgba(56, 189, 248, 0.55);
}

.res-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.res-title {
  font-weight: 600;
  color: #f8fafc;
}

.res-sub {
  font-size: 0.67rem;
  color: #94a3b8;
}

.mini-pill {
  font-size: 0.6rem;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
  flex-shrink: 0;
}

.mini-pill.off {
  opacity: 0.6;
}

.mini-pill.global {
  background: rgba(59, 130, 246, 0.22);
  color: #93c5fd;
}

.mini-pill.agent {
  background: rgba(245, 158, 11, 0.18);
  color: #fcd34d;
}

.belt-summary {
  font-size: 0.72rem;
  color: #94a3b8;
}

.belt-summary strong {
  color: #e2e8f0;
}

.meta-footnote {
  display: flex;
  justify-content: space-between;
  font-size: 0.67rem;
  color: #64748b;
  padding-top: 4px;
}

.mono {
  font-family: var(--font-family-mono);
}

.active-badge {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(250, 204, 21, 0.22);
  color: #fde047;
  font-weight: 700;
}

.header-cta-row {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}

.cta-btn {
  flex: 1;
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(15, 23, 42, 0.82);
  color: #e2e8f0;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
}

.cta-btn.primary {
  border-color: rgba(56, 189, 248, 0.6);
  background: rgba(56, 189, 248, 0.2);
  color: #f0f9ff;
}

.error-banner {
  padding: 7px 9px;
  border-radius: 7px;
  background: rgba(239, 68, 68, 0.16);
  border: 1px solid rgba(239, 68, 68, 0.45);
  color: #fecaca;
  font-size: 0.72rem;
}

.notice-banner {
  padding: 7px 9px;
  border-radius: 7px;
  background: rgba(16, 185, 129, 0.14);
  border: 1px solid rgba(16, 185, 129, 0.35);
  color: #a7f3d0;
  font-size: 0.72rem;
}

.tab-search,
.tab-textarea,
.scope-select,
.priority-input {
  width: 100%;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(2, 6, 23, 0.22);
  color: #f8fafc;
  font-size: 0.72rem;
  backdrop-filter: blur(4px);
}

.filter-row {
  display: flex;
  gap: 5px;
}

.scope-select {
  flex: 0 0 auto;
  width: auto;
}

.priority-input {
  width: 66px;
}

.tool-header-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.inline-action-bar {
  display: flex;
  gap: 6px;
}

.bound-item-row {
  display: flex;
  align-items: center;
  gap: 5px;
}

.flex-grow {
  flex: 1;
  min-width: 0;
}

.inline-tiny-btn {
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(2, 6, 23, 0.22);
  color: #e2e8f0;
  font-size: 0.67rem;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}

.inline-tiny-btn.primary {
  border-color: rgba(56, 189, 248, 0.55);
  background: rgba(56, 189, 248, 0.16);
  color: #e0f2fe;
}

.inline-tiny-btn.danger {
  border-color: rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

.file-import-label {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.sr-only-input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.create-card,
.catalog-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px;
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.2);
}

.catalog-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  background: transparent;
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.radial-panel-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.2);
}

.radial-panel-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.radial-sys-title {
  font-size: 0.84rem;
  font-weight: 600;
  color: #f8fafc;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.radial-top-actions {
  display: flex;
  align-items: center;
  gap: 5px;
}

.empty-tab-note,
.import-note {
  font-size: 0.71rem;
  color: #94a3b8;
}

.warn-inline-box {
  padding: 5px 8px;
  border-radius: 6px;
  background: rgba(245, 158, 11, 0.15);
  color: #fde68a;
  font-size: 0.69rem;
}

.mini-pill.on {
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
}

.mini-pill.warn {
  background: rgba(245, 158, 11, 0.2);
  color: #fde68a;
}

.workbench-two-col {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.15fr);
  gap: 10px;
  align-items: start;
}

.wb-col-left,
.wb-col-right {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  max-height: 360px;
  overflow-y: auto;
  padding-right: 2px;
}

.resource-row-btn.selected {
  border-color: rgba(56, 189, 248, 0.8);
  background: rgba(56, 189, 248, 0.12);
}

.empty-right-card {
  padding: 14px 12px;
  border-radius: 8px;
  border: 1px dashed rgba(148, 163, 184, 0.25);
  background: rgba(2, 6, 23, 0.16);
  font-size: 0.72rem;
  color: #94a3b8;
  line-height: 1.45;
}
</style>
