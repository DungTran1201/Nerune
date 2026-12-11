<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  DiscoveredPluginDTO,
  PluginSkillEntryDTO,
  SkillBatchImportItemInput,
} from "@vrm/platform-contracts";
import {
  parseMarkdownOrTextRule,
  parseMarkdownOrTextSkill,
  parseSkillFolderFiles,
  type FolderSkillFileInput,
  type ParsedSkillFolderResult,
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
  (e: "focus-system"): void;
  (e: "focus-planet", planetId: string): void;
  (e: "focus-satellite", planetId: string, satelliteId: string): void;
  (e: "focus-asteroid", beltType: "skills" | "rules", resourceId: string): void;
  (e: "agent-cloned", newAgentId: string): void;
  (e: "agent-deleted"): void;
  (e: "expanded-change", expanded: boolean): void;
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

// Detail View Selection State (null = List View)
const selectedSkillId = ref<string | null>(null);
const selectedRuleId = ref<string | null>(null);
const selectedToolId = ref<string | null>(null);

const selectedSkillAsteroid = computed(() => {
  if (!selectedSkillId.value) return null;
  return (
    props.system.skillBelt.items.find(
      (s) => s.resourceId === selectedSkillId.value,
    ) ?? null
  );
});

const selectedRuleAsteroid = computed(() => {
  if (!selectedRuleId.value) return null;
  return (
    props.system.ruleBelt.items.find(
      (r) => r.resourceId === selectedRuleId.value,
    ) ?? null
  );
});

const selectedToolEntry = computed(() => {
  if (!selectedToolId.value) return null;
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
  return null;
});

// Inline Create / Import / Plugin Panels (Saved agents only)
const showCreateSkill = ref(false);
const showCreateRule = ref(false);
const showPluginBrowser = ref(false);
const pluginLoading = ref(false);
const pluginCatalog = ref<DiscoveredPluginDTO[]>([]);
const pluginSearch = ref("");
const folderImportPreview = ref<ParsedSkillFolderResult | null>(null);
const folderSelectedKeys = ref<string[]>([]);
const folderEnableOnBind = ref(true);
const pendingGlobalRuleDeleteId = ref<string | null>(null);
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
  [() => props.system.id, () => props.initialTab] as const,
  ([, nextTab]) => {
    if (nextTab) activeTab.value = nextTab;
    selectedSkillId.value = null;
    selectedRuleId.value = null;
    selectedToolId.value = null;
    showCreateSkill.value = false;
    showCreateRule.value = false;
    showPluginBrowser.value = false;
    folderImportPreview.value = null;
    folderSelectedKeys.value = [];
    pendingGlobalRuleDeleteId.value = null;
    actionError.value = null;
    actionNotice.value = null;
    emit("expanded-change", false);
  },
);

watch(activeTab, () => {
  selectedSkillId.value = null;
  selectedRuleId.value = null;
  selectedToolId.value = null;
  showCreateSkill.value = false;
  showCreateRule.value = false;
  showPluginBrowser.value = false;
  folderImportPreview.value = null;
  folderSelectedKeys.value = [];
  pendingGlobalRuleDeleteId.value = null;
  emit("expanded-change", false);
});

function openToolDetail(planetId: string, satelliteId: string) {
  selectedToolId.value = satelliteId;
  emit("expanded-change", false);
  emit("focus-satellite", planetId, satelliteId);
}

function closeToolDetail() {
  selectedToolId.value = null;
  emit("expanded-change", false);
  emit("focus-system");
}

function openSkillDetail(resourceId: string) {
  showCreateSkill.value = false;
  showPluginBrowser.value = false;
  folderImportPreview.value = null;
  selectedSkillId.value = resourceId;
  emit("expanded-change", false);
  emit("focus-asteroid", "skills", resourceId);
}

function closeSkillDetail() {
  selectedSkillId.value = null;
  showCreateSkill.value = false;
  showPluginBrowser.value = false;
  folderImportPreview.value = null;
  folderSelectedKeys.value = [];
  emit("expanded-change", false);
  emit("focus-system");
}

function openRuleDetail(resourceId: string) {
  showCreateRule.value = false;
  selectedRuleId.value = resourceId;
  emit("expanded-change", false);
  emit("focus-asteroid", "rules", resourceId);
}

function closeRuleDetail() {
  selectedRuleId.value = null;
  showCreateRule.value = false;
  emit("expanded-change", false);
  emit("focus-system");
}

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

  const f08Items = store.state.tools.map((t) => ({
    id: t.id,
    name: t.name,
    category: String(t.category),
    description: t.description,
    handlerAvailable: t.handlerAvailable,
    permissionLevel: t.permissionLevel,
    sourceBadge: "F08",
  }));

  const solarisItems = store.state.solarisTools.map((s) => ({
    id: s.id,
    name: s.name,
    category:
      s.categoryId === "filesystem"
        ? "Filesystem"
        : s.categoryId === "memory"
          ? "Memory & Knowledge"
          : s.categoryId === "vision"
            ? "Computer Vision"
            : s.categoryId === "screen"
              ? "Screen Understanding"
              : "System",
    description: s.shortDescription,
    handlerAvailable: s.availability === "available",
    permissionLevel:
      s.permissionScope === "scoped-action" ? "user-action" : "read-only",
    sourceBadge: "SOLARIS F13",
  }));

  return [...f08Items, ...solarisItems].filter((t) => {
    if (boundIds.has(t.id)) return false;
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.category.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q) ||
      t.sourceBadge.toLowerCase().includes(q)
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

function isSolarisToolId(toolId: string): boolean {
  return store.state.solarisTools.some((s) => s.id === toolId);
}

async function handleAssignTool(toolId: string) {
  if (props.system.isDemo) return;
  busy.value = true;
  actionError.value = null;
  try {
    const ok = isSolarisToolId(toolId)
      ? await store.assignSolarisToolToAgent(
          props.system.star.profile.id,
          toolId,
          { enabled: true },
        )
      : await store.assignToolToAgent(props.system.star.profile.id, toolId, {
          enabled: true,
        });
    if (!ok) {
      actionError.value =
        store.state.errorMessage || "Failed to assign tool to agent.";
    }
  } catch (err) {
    actionError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to assign tool to agent.";
  } finally {
    busy.value = false;
  }
}

async function handleToggleTool(toolId: string, currentlyEnabled: boolean) {
  if (props.system.isDemo) return;
  busy.value = true;
  actionError.value = null;
  try {
    if (isSolarisToolId(toolId)) {
      await store.updateAgentSolarisToolBinding(
        props.system.star.profile.id,
        toolId,
        { enabled: !currentlyEnabled },
      );
    } else {
      await store.updateAgentToolBinding(props.system.star.profile.id, toolId, {
        enabled: !currentlyEnabled,
      });
    }
  } catch (err) {
    actionError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to update tool binding.";
  } finally {
    busy.value = false;
  }
}

async function handleUnassignTool(toolId: string) {
  if (props.system.isDemo) return;
  busy.value = true;
  actionError.value = null;
  try {
    if (isSolarisToolId(toolId)) {
      await store.unassignSolarisToolFromAgent(
        props.system.star.profile.id,
        toolId,
      );
    } else {
      await store.unassignToolFromAgent(props.system.star.profile.id, toolId);
    }
  } catch (err) {
    actionError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to unassign tool.";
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

const filteredPluginCatalog = computed(() => {
  const q = pluginSearch.value.trim().toLowerCase();
  if (!q) return pluginCatalog.value;
  return pluginCatalog.value
    .map((p) => ({
      ...p,
      skills: p.skills.filter(
        (s) =>
          p.name.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q),
      ),
    }))
    .filter((p) => p.skills.length > 0);
});

function isPluginSkillLinkedToAgent(entry: PluginSkillEntryDTO): boolean {
  const boundIds = new Set(
    props.system.skillBelt.items.map((s) => s.resourceId),
  );
  if (
    entry.alreadyImportedSkillId &&
    boundIds.has(entry.alreadyImportedSkillId)
  ) {
    return true;
  }
  const lowerName = entry.name.trim().toLowerCase();
  return props.system.skillBelt.items.some((ast) => {
    if (ast.name.trim().toLowerCase() !== lowerName) return false;
    return !ast.pluginId || ast.pluginId === entry.pluginId;
  });
}

async function openPluginBrowser() {
  if (props.system.isDemo) return;
  showCreateSkill.value = false;
  folderImportPreview.value = null;
  showPluginBrowser.value = true;
  emit("expanded-change", false);
  actionError.value = null;
  pluginLoading.value = true;
  try {
    pluginCatalog.value = await store.fetchPluginSkillsCatalog();
  } catch (err) {
    actionError.value =
      err instanceof Error ? err.message : "Failed to load plugin catalog.";
  } finally {
    pluginLoading.value = false;
  }
}

async function linkPluginSkillEntries(entries: readonly PluginSkillEntryDTO[]) {
  if (props.system.isDemo || entries.length === 0) return;
  busy.value = true;
  actionError.value = null;
  try {
    const items: SkillBatchImportItemInput[] = entries.map((e) => ({
      name: e.name,
      description: e.description,
      category: e.category,
      content: e.content,
      source: "plugin",
      version: e.version,
      pluginId: e.pluginId,
      pluginName: e.pluginName,
      sourcePath: e.sourcePath,
      enabledForAgent: true,
    }));
    const res = await store.importSkillsBatch(
      props.system.star.profile.id,
      items,
    );
    actionNotice.value = `Linked ${res.boundCount} plugin skill(s) to ${props.system.star.profile.name}.`;
    pluginCatalog.value = await store
      .fetchPluginSkillsCatalog()
      .catch(() => pluginCatalog.value);
  } catch (err) {
    actionError.value =
      err instanceof Error ? err.message : "Failed to link plugin skill(s).";
  } finally {
    busy.value = false;
  }
}

async function linkAllFromPlugin(plugin: DiscoveredPluginDTO) {
  const unlinked = plugin.skills.filter((s) => !isPluginSkillLinkedToAgent(s));
  if (unlinked.length === 0) return;
  await linkPluginSkillEntries(unlinked);
}

async function handleSkillFolderSelected(e: Event) {
  const input = e.target as HTMLInputElement;
  const rawList = input.files ? Array.from(input.files) : [];
  if (rawList.length === 0 || props.system.isDemo) return;

  actionError.value = null;
  actionNotice.value = null;
  try {
    const readInputs: FolderSkillFileInput[] = [];
    for (const file of rawList.slice(0, 200)) {
      const rel =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        file.name;
      const lower = rel.toLowerCase();
      if (
        !lower.endsWith(".md") &&
        !lower.endsWith(".markdown") &&
        !lower.endsWith(".txt") &&
        !lower.endsWith("plugin.json")
      ) {
        continue;
      }
      if (file.size > 1_048_576) {
        readInputs.push({
          relativePath: rel,
          name: file.name,
          size: file.size,
          content: "",
        });
        continue;
      }
      const content = await file.text();
      readInputs.push({
        relativePath: rel,
        name: file.name,
        size: file.size,
        content,
      });
    }

    const parsed = parseSkillFolderFiles(readInputs, store.state.skills);
    if (parsed.items.length === 0) {
      actionError.value =
        "No valid skill files (SKILL.md / .md / .txt) found in selected folder.";
      return;
    }

    showCreateSkill.value = false;
    showPluginBrowser.value = false;
    folderImportPreview.value = parsed;
    folderSelectedKeys.value = parsed.items.map((i) => i.skillKey);
    folderEnableOnBind.value = true;
    emit("expanded-change", false);
  } catch (err) {
    actionError.value =
      err instanceof Error ? err.message : "Failed to inspect folder.";
  } finally {
    input.value = "";
  }
}

function toggleFolderSkillSelection(skillKey: string) {
  if (folderSelectedKeys.value.includes(skillKey)) {
    folderSelectedKeys.value = folderSelectedKeys.value.filter(
      (k) => k !== skillKey,
    );
  } else {
    folderSelectedKeys.value = [...folderSelectedKeys.value, skillKey];
  }
}

async function handleConfirmFolderImport() {
  if (props.system.isDemo || !folderImportPreview.value) return;
  const selected = folderImportPreview.value.items.filter((i) =>
    folderSelectedKeys.value.includes(i.skillKey),
  );
  if (selected.length === 0) {
    actionError.value = "Select at least one skill to import and bind.";
    return;
  }

  busy.value = true;
  actionError.value = null;
  try {
    const items: SkillBatchImportItemInput[] = selected.map((entry) => ({
      name: entry.name,
      description: entry.description,
      category: entry.category,
      content: entry.content,
      source: entry.source,
      version: entry.version,
      pluginId: entry.pluginId,
      pluginName: entry.pluginName,
      sourcePath: entry.relativePath,
      enabledForAgent: folderEnableOnBind.value,
    }));
    const res = await store.importSkillsBatch(
      props.system.star.profile.id,
      items,
    );
    folderImportPreview.value = null;
    folderSelectedKeys.value = [];
    actionNotice.value = `Imported & bound ${res.boundCount} skill(s) to ${props.system.star.profile.name}.`;
  } catch (err) {
    actionError.value =
      err instanceof Error ? err.message : "Folder batch import failed.";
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

async function handleDeleteRule(ruleId: string, scope?: string) {
  if (props.system.isDemo) return;
  actionError.value = null;
  if (scope === "global" && pendingGlobalRuleDeleteId.value !== ruleId) {
    pendingGlobalRuleDeleteId.value = ruleId;
    actionNotice.value =
      "Global rules apply to all agents. Click Del? again inside the card to delete.";
    return;
  }
  busy.value = true;
  try {
    await store.deleteRule(ruleId);
    pendingGlobalRuleDeleteId.value = null;
    actionNotice.value = "Deleted rule from SQLite.";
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
        @expanded-change="(v) => emit('expanded-change', v)"
      />
    </div>

    <!-- 3. Tools Tab (Separate List View & Detail View) -->
    <div v-else-if="activeTab === 'tools'" class="tab-body">
      <ToolInspector
        v-if="selectedToolEntry"
        :satellite="selectedToolEntry.satellite"
        :planet-name="selectedToolEntry.planet.name"
        :agent-id="system.isDemo ? undefined : system.star.profile.id"
        back-label="← Back to Tools"
        @back-to-planet="closeToolDetail"
        @expanded-change="(v) => emit('expanded-change', v)"
      />

      <template v-else>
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
              class="resource-card-row"
              :class="{ disabled: !sat.tool.enabled }"
            >
              <button
                :id="'workbench-sat-' + sat.id"
                type="button"
                class="resource-card-main"
                @click="openToolDetail(planet.id, sat.id)"
              >
                <div class="res-col">
                  <span class="res-title">{{ sat.name }}</span>
                  <div class="res-meta-inline">
                    <span
                      v-if="sat.tool.status === 'not_executable'"
                      class="mini-pill warn"
                    >
                      NOT EXEC
                    </span>
                    <span v-else class="res-sub">{{
                      sat.tool.permissionLevel
                    }}</span>
                  </div>
                </div>
              </button>
              <div v-if="!system.isDemo" class="resource-card-actions">
                <button
                  :id="'workbench-tool-switch-' + sat.tool.id"
                  type="button"
                  role="switch"
                  :aria-checked="sat.tool.enabled"
                  :aria-label="'Toggle ' + sat.name"
                  class="card-switch"
                  :class="{ checked: sat.tool.enabled }"
                  :disabled="busy"
                  :title="
                    sat.tool.enabled ? 'Disable for agent' : 'Enable for agent'
                  "
                  @click.stop="handleToggleTool(sat.tool.id, sat.tool.enabled)"
                >
                  <span class="card-switch-thumb" />
                </button>
                <button
                  :id="'workbench-tool-remove-' + sat.tool.id"
                  type="button"
                  class="card-remove-btn"
                  :disabled="busy"
                  title="Unassign tool"
                  :aria-label="'Unassign ' + sat.name"
                  @click.stop="handleUnassignTool(sat.tool.id)"
                >
                  ✕
                </button>
              </div>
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
                {{ t.category }} · {{ t.sourceBadge }} ·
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
      </template>
    </div>

    <!-- 4. Skills Tab (Separate List View & Detail View) -->
    <div v-else-if="activeTab === 'skills'" class="tab-body">
      <div v-if="showCreateSkill && !system.isDemo" class="create-card">
        <div class="create-header-row">
          <button type="button" class="back-link-btn" @click="closeSkillDetail">
            ← Back to Skills
          </button>
          <span class="block-title">Create &amp; Bind Skill</span>
        </div>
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
        back-label="← Back to Skills"
        @back-to-system="closeSkillDetail"
        @expanded-change="(v) => emit('expanded-change', v)"
      />

      <!-- Folder / Plugin Folder Upload Preview -->
      <div
        v-else-if="folderImportPreview && !system.isDemo"
        id="workbench-folder-import-preview"
        class="create-card"
      >
        <div class="create-header-row">
          <button type="button" class="back-link-btn" @click="closeSkillDetail">
            ← Back to Skills
          </button>
          <span class="block-title">
            {{
              folderImportPreview.mode === "plugin"
                ? "Plugin Package"
                : "Folder Upload"
            }}
          </span>
        </div>

        <div class="import-summary-head">
          <strong>{{ folderImportPreview.folderName }}</strong>
          <span v-if="folderImportPreview.plugin" class="res-sub">
            v{{ folderImportPreview.plugin.version }} ·
            {{ folderImportPreview.items.length }} skill(s)
          </span>
          <span v-else class="res-sub">
            {{ folderImportPreview.items.length }} skill(s) detected
          </span>
          <span v-if="folderImportPreview.skipped.length > 0" class="res-sub">
            ({{ folderImportPreview.skipped.length }} file(s) skipped)
          </span>
        </div>

        <label class="toggle-check-row">
          <input v-model="folderEnableOnBind" type="checkbox" />
          <span>Enable immediately for {{ system.star.profile.name }}</span>
        </label>

        <div class="folder-preview-list">
          <label
            v-for="item in folderImportPreview.items"
            :key="item.skillKey"
            class="folder-preview-item"
          >
            <input
              type="checkbox"
              :checked="folderSelectedKeys.includes(item.skillKey)"
              @change="toggleFolderSkillSelection(item.skillKey)"
            />
            <div class="res-col flex-grow">
              <span class="res-title">{{ item.name }}</span>
              <span class="res-sub">
                {{ item.category }} · {{ item.relativePath }}
              </span>
            </div>
            <span v-if="item.duplicateExistingId" class="mini-pill">
              Exists
            </span>
          </label>
        </div>

        <button
          id="submit-folder-skills-btn"
          type="button"
          class="cta-btn primary"
          :disabled="busy || folderSelectedKeys.length === 0"
          @click="handleConfirmFolderImport"
        >
          Import &amp; Link Selected ({{ folderSelectedKeys.length }})
        </button>
      </div>

      <!-- Plugin Skills Browser -->
      <div
        v-else-if="showPluginBrowser && !system.isDemo"
        id="workbench-plugin-browser"
        class="create-card"
      >
        <div class="create-header-row">
          <button type="button" class="back-link-btn" @click="closeSkillDetail">
            ← Back to Skills
          </button>
          <span class="block-title">Link from Plugin</span>
        </div>

        <div class="filter-row">
          <input
            id="workbench-plugin-search"
            v-model="pluginSearch"
            type="search"
            class="tab-search"
            placeholder="Search plugin or skill..."
            aria-label="Search plugin skills"
          />
          <label
            id="workbench-plugin-folder-label"
            class="inline-tiny-btn file-import-label"
            title="Load a plugin folder with plugin.json / SKILL.md"
          >
            Load Folder
            <input
              id="workbench-plugin-folder-input"
              type="file"
              webkitdirectory
              directory
              multiple
              class="sr-only-input"
              @change="handleSkillFolderSelected"
            />
          </label>
        </div>

        <div v-if="pluginLoading" class="empty-tab-note">
          Scanning workspace &amp; plugin packs...
        </div>
        <div
          v-else-if="filteredPluginCatalog.length === 0"
          class="empty-tab-note"
        >
          No matching plugin skills found. Use "Load Folder" to import any
          plugin directory.
        </div>

        <div
          v-for="plugin in filteredPluginCatalog"
          :key="plugin.pluginId"
          class="plugin-pack-card"
        >
          <div class="plugin-pack-header">
            <div class="res-col flex-grow">
              <span class="res-title">{{ plugin.name }}</span>
              <span class="res-sub">
                v{{ plugin.version }} · {{ plugin.skills.length }} skills
              </span>
            </div>
            <button
              :id="'workbench-link-plugin-all-' + plugin.pluginId"
              type="button"
              class="inline-tiny-btn primary"
              :disabled="
                busy ||
                plugin.skills.every((s) => isPluginSkillLinkedToAgent(s))
              "
              @click="linkAllFromPlugin(plugin)"
            >
              Link All ({{
                plugin.skills.filter((s) => !isPluginSkillLinkedToAgent(s))
                  .length
              }})
            </button>
          </div>

          <div class="plugin-skills-list">
            <div
              v-for="entry in plugin.skills"
              :key="entry.skillKey"
              class="catalog-row"
            >
              <div class="res-col flex-grow">
                <span class="res-title">{{ entry.name }}</span>
                <span class="res-sub">{{ entry.category }}</span>
              </div>
              <button
                :id="'workbench-link-plugin-skill-' + entry.skillKey"
                type="button"
                class="inline-tiny-btn"
                :class="{
                  primary: !isPluginSkillLinkedToAgent(entry),
                }"
                :disabled="busy || isPluginSkillLinkedToAgent(entry)"
                @click="linkPluginSkillEntries([entry])"
              >
                {{ isPluginSkillLinkedToAgent(entry) ? "Linked ✓" : "Link" }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <template v-else>
        <div v-if="!system.isDemo" class="tool-header-actions">
          <input
            id="workbench-skills-search"
            v-model="skillSearch"
            type="search"
            class="tab-search"
            placeholder="Search skills..."
            aria-label="Search skills"
          />
          <div class="inline-action-bar wrap">
            <button
              id="workbench-new-skill-btn"
              type="button"
              class="inline-tiny-btn primary"
              @click="
                showCreateSkill = true;
                showPluginBrowser = false;
                folderImportPreview = null;
                emit('expanded-change', false);
              "
            >
              + Create
            </button>
            <label class="inline-tiny-btn file-import-label">
              Import File
              <input
                type="file"
                accept=".md,.txt,text/markdown,text/plain"
                class="sr-only-input"
                @change="handleSkillFileImport"
              />
            </label>
            <label
              id="workbench-upload-skill-folder-label"
              class="inline-tiny-btn file-import-label"
            >
              Upload Folder
              <input
                id="workbench-upload-skill-folder-input"
                type="file"
                webkitdirectory
                directory
                multiple
                class="sr-only-input"
                @change="handleSkillFolderSelected"
              />
            </label>
            <button
              id="workbench-link-plugin-skills-btn"
              type="button"
              class="inline-tiny-btn primary"
              @click="openPluginBrowser"
            >
              From Plugin
            </button>
          </div>
        </div>

        <div v-if="filteredSkillItems.length === 0" class="empty-tab-note">
          No bound skills yet.
        </div>

        <div
          v-for="ast in filteredSkillItems"
          :key="ast.id"
          class="resource-card-row"
          :class="{ disabled: !ast.enabled }"
        >
          <button
            :id="'workbench-skill-' + ast.resourceId"
            type="button"
            class="resource-card-main"
            @click="openSkillDetail(ast.resourceId)"
          >
            <div class="res-col">
              <span class="res-title">{{ ast.name }}</span>
              <div class="res-meta-inline">
                <span v-if="ast.pluginName" class="mini-pill plugin">
                  PLUGIN
                </span>
                <span class="res-sub">
                  {{ ast.pluginName || ast.category || "General" }}
                </span>
              </div>
            </div>
          </button>
          <div v-if="!system.isDemo" class="resource-card-actions">
            <button
              :id="'workbench-skill-switch-' + ast.resourceId"
              type="button"
              role="switch"
              :aria-checked="ast.enabled"
              :aria-label="'Toggle ' + ast.name"
              class="card-switch"
              :class="{ checked: ast.enabled }"
              :disabled="busy"
              :title="ast.enabled ? 'Disable for agent' : 'Enable for agent'"
              @click.stop="handleToggleSkill(ast.resourceId, ast.enabled)"
            >
              <span class="card-switch-thumb" />
            </button>
            <button
              :id="'workbench-skill-remove-' + ast.resourceId"
              type="button"
              class="card-remove-btn"
              :disabled="busy"
              title="Unassign from this agent"
              :aria-label="'Unassign ' + ast.name"
              @click.stop="handleUnassignSkill(ast.resourceId)"
            >
              ✕
            </button>
          </div>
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
      </template>
    </div>

    <!-- 5. Rules Tab (Separate List View & Detail View) -->
    <div v-else-if="activeTab === 'rules'" class="tab-body">
      <div v-if="showCreateRule && !system.isDemo" class="create-card">
        <div class="create-header-row">
          <button type="button" class="back-link-btn" @click="closeRuleDetail">
            ← Back to Rules
          </button>
          <span class="block-title">Create Rule</span>
        </div>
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
        back-label="← Back to Rules"
        @back-to-system="closeRuleDetail"
        @expanded-change="(v) => emit('expanded-change', v)"
      />

      <template v-else>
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
              @click="
                showCreateRule = true;
                emit('expanded-change', false);
              "
            >
              + Create Rule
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
          class="resource-card-row"
          :class="{ disabled: !ast.enabled }"
        >
          <button
            :id="'workbench-rule-' + ast.resourceId"
            type="button"
            class="resource-card-main"
            @click="openRuleDetail(ast.resourceId)"
          >
            <div class="res-col">
              <span class="res-title">{{ ast.name }}</span>
              <div class="res-meta-inline">
                <span
                  class="mini-pill"
                  :class="ast.scope === 'global' ? 'global' : 'agent'"
                >
                  {{ ast.scope === "global" ? "GLOBAL" : "AGENT" }}
                </span>
                <span class="res-sub">P{{ ast.priority ?? 1 }}</span>
              </div>
            </div>
          </button>
          <div v-if="!system.isDemo" class="resource-card-actions">
            <button
              :id="'workbench-rule-switch-' + ast.resourceId"
              type="button"
              role="switch"
              :aria-checked="ast.enabled"
              :aria-label="'Toggle ' + ast.name"
              class="card-switch"
              :class="{ checked: ast.enabled }"
              :disabled="busy"
              :title="ast.enabled ? 'Disable rule' : 'Enable rule'"
              @click.stop="handleToggleRule(ast.resourceId, ast.enabled)"
            >
              <span class="card-switch-thumb" />
            </button>
            <button
              :id="'workbench-rule-remove-' + ast.resourceId"
              type="button"
              class="card-remove-btn"
              :class="{
                confirming: pendingGlobalRuleDeleteId === ast.resourceId,
              }"
              :disabled="busy"
              :title="
                pendingGlobalRuleDeleteId === ast.resourceId
                  ? 'Click again to delete global rule'
                  : ast.scope === 'global'
                    ? 'Delete global rule'
                    : 'Delete rule'
              "
              :aria-label="'Delete ' + ast.name"
              @click.stop="handleDeleteRule(ast.resourceId, ast.scope)"
            >
              {{ pendingGlobalRuleDeleteId === ast.resourceId ? "Del?" : "✕" }}
            </button>
          </div>
        </div>
      </template>
    </div>

    <!-- 6. Effective Runtime Configuration Tab -->
    <div v-else-if="activeTab === 'effective'" class="tab-body">
      <EffectiveConfigInspector
        :system="system"
        @expanded-change="(v) => emit('expanded-change', v)"
      />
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

.inline-action-bar.wrap {
  flex-wrap: wrap;
}

.flex-grow {
  flex: 1;
  min-width: 0;
}

.mini-pill.plugin {
  background: rgba(168, 85, 247, 0.22);
  color: #e9d5ff;
}

.import-summary-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 0.75rem;
  color: #f8fafc;
}

.toggle-check-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.7rem;
  color: #cbd5e1;
  cursor: pointer;
}

.folder-preview-list,
.plugin-skills-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 240px;
  overflow-y: auto;
  padding-right: 2px;
}

.folder-preview-item {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 7px;
  border-radius: 6px;
  background: rgba(15, 23, 42, 0.48);
  border: 1px solid rgba(148, 163, 184, 0.16);
  cursor: pointer;
  font-size: 0.72rem;
}

.plugin-pack-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.42);
  border: 1px solid rgba(148, 163, 184, 0.18);
}

.plugin-pack-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.resource-card-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 9px;
  background: rgba(15, 23, 42, 0.56);
  border: 1px solid rgba(148, 163, 184, 0.16);
  backdrop-filter: blur(4px);
  transition:
    border-color 0.16s ease,
    background 0.16s ease,
    opacity 0.16s ease;
}

.resource-card-row:hover {
  border-color: rgba(56, 189, 248, 0.48);
  background: rgba(15, 23, 42, 0.72);
}

.resource-card-row.disabled {
  opacity: 0.65;
}

.resource-card-main {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: #e2e8f0;
  font-size: 0.73rem;
  text-align: left;
  cursor: pointer;
}

.res-meta-inline {
  display: flex;
  align-items: center;
  gap: 6px;
}

.resource-card-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
}

.card-switch {
  position: relative;
  width: 32px;
  height: 18px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(15, 23, 42, 0.6);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  transition:
    background 0.18s ease,
    border-color 0.18s ease,
    box-shadow 0.18s ease;
}

.card-switch.checked {
  background: rgba(16, 185, 129, 0.28);
  border-color: rgba(52, 211, 153, 0.75);
  box-shadow: 0 0 10px rgba(16, 185, 129, 0.28);
}

.card-switch:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.card-switch-thumb {
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: #94a3b8;
  transform: translateX(2px);
  transition:
    transform 0.18s ease,
    background 0.18s ease,
    box-shadow 0.18s ease;
}

.card-switch.checked .card-switch-thumb {
  background: #6ee7b7;
  box-shadow: 0 0 6px rgba(110, 231, 183, 0.75);
  transform: translateX(16px);
}

.card-remove-btn {
  min-width: 22px;
  height: 22px;
  padding: 0 5px;
  border-radius: 6px;
  border: 1px solid rgba(239, 68, 68, 0.3);
  background: rgba(239, 68, 68, 0.08);
  color: #fca5a5;
  font-size: 0.68rem;
  font-weight: 600;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.card-remove-btn:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.22);
  border-color: rgba(248, 113, 113, 0.7);
  color: #fee2e2;
}

.card-remove-btn.confirming {
  background: rgba(239, 68, 68, 0.28);
  border-color: rgba(248, 113, 113, 0.85);
  color: #fef2f2;
  font-size: 0.62rem;
}

.card-remove-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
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

.create-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.back-link-btn {
  background: transparent;
  border: none;
  color: #7dd3fc;
  font-size: 0.72rem;
  padding: 0;
  cursor: pointer;
}
</style>
