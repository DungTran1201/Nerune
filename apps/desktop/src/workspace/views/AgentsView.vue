<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { AgentProfile } from "@vrm/platform-contracts";
import AgentProfileList from "../components/AgentProfileList.vue";
import AgentProfileEditor from "../components/AgentProfileEditor.vue";

const store = useAppStore();

const defaultAgent: AgentProfile = {
  id: "agent_aiko",
  name: "Aiko",
  description: "Personal desktop AI companion and attentive daily assistant",
  category: "Companion",
  tags: ["daily", "assistant"],
  isFavorite: true,
  personality: "Warm, perceptive, supportive, and subtly playful",
  conversationalStyle: "Natural, direct, caring, and engaging",
  systemInstructions:
    "You are Aiko, the user's dedicated personal companion on their desktop workspace.",
  preferredModel: "gemini-2.5-flash",
  preferredProvider: "gemini",
  associatedSkillIds: ["skill_daily_briefing"],
  associatedRuleIds: ["rule_concise"],
  associatedToolIds: ["tool_stage_expression"],
  behaviorPreferences: {
    proactiveEngagement: true,
    memoryRetention: true,
    expressiveness: "standard",
  },
};

const agents = computed<AgentProfile[]>(() =>
  store.state.agents.length > 0 ? store.state.agents : [defaultAgent],
);

const lastUsedMap = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {};
  for (const agent of agents.value) {
    if (agent.lastUsedAt) {
      map[agent.id] = agent.lastUsedAt;
    }
  }
  for (const conv of store.state.conversations || []) {
    if (!conv.agentId || !conv.updatedAt) continue;
    const prev = map[conv.agentId];
    if (!prev || conv.updatedAt > prev) {
      map[conv.agentId] = conv.updatedAt;
    }
  }
  return map;
});

const selectedAgentId = ref<string>(
  store.state.activeAgentId || agents.value[0]?.id || defaultAgent.id,
);

const selectedAgent = computed<AgentProfile>(
  () =>
    agents.value.find((a) => a.id === selectedAgentId.value) ||
    agents.value.find((a) => a.id === store.state.activeAgentId) ||
    agents.value[0] ||
    defaultAgent,
);

watch(
  () => agents.value,
  (list) => {
    if (!list.some((a) => a.id === selectedAgentId.value)) {
      selectedAgentId.value =
        store.state.activeAgentId || list[0]?.id || defaultAgent.id;
    }
  },
  { deep: true },
);

const availableModelsByProvider = computed<Record<string, string[]>>(() => {
  const result: Record<string, string[]> = {};
  for (const conn of store.state.modelConnections || []) {
    if (conn.availableModels?.length) {
      result[conn.provider] = [...conn.availableModels];
    }
  }
  return result;
});

const isBusy = ref(false);
const notice = ref<{ type: "success" | "error"; text: string } | null>(null);

function showNotice(type: "success" | "error", text: string) {
  notice.value = { type, text };
  setTimeout(() => {
    if (notice.value?.text === text) {
      notice.value = null;
    }
  }, 3500);
}

async function handleCreate(payload: Partial<AgentProfile>) {
  isBusy.value = true;
  try {
    const created = await store.createAgent(payload);
    selectedAgentId.value = created.id;
    showNotice("success", `Created agent profile "${created.name}".`);
  } catch (err: any) {
    showNotice("error", err?.message || "Failed to create agent profile.");
  } finally {
    isBusy.value = false;
  }
}

async function handleDuplicate(agentId: string) {
  isBusy.value = true;
  try {
    const cloned = await store.duplicateAgent(agentId);
    selectedAgentId.value = cloned.id;
    showNotice("success", `Duplicated profile as "${cloned.name}".`);
  } catch (err: any) {
    showNotice("error", err?.message || "Failed to duplicate agent profile.");
  } finally {
    isBusy.value = false;
  }
}

async function handleToggleFavorite(agentId: string) {
  isBusy.value = true;
  try {
    await store.toggleFavoriteAgent(agentId);
  } catch (err: any) {
    showNotice("error", err?.message || "Failed to update favorite status.");
  } finally {
    isBusy.value = false;
  }
}

async function handleSave(agentId: string, payload: Partial<AgentProfile>) {
  isBusy.value = true;
  try {
    await store.updateAgent(agentId, payload);
    showNotice("success", "Agent configuration updated successfully.");
  } catch (err: any) {
    showNotice(
      "error",
      err?.message || "Failed to update agent configuration.",
    );
  } finally {
    isBusy.value = false;
  }
}

async function handleSetActive(agentId: string) {
  isBusy.value = true;
  try {
    await store.setActiveAgent(agentId);
    const target = agents.value.find((a) => a.id === agentId);
    showNotice(
      "success",
      `Switched active companion to "${target?.name || agentId}".`,
    );
  } catch (err: any) {
    showNotice("error", err?.message || "Failed to switch active agent.");
  } finally {
    isBusy.value = false;
  }
}

async function handleDelete(agentId: string) {
  isBusy.value = true;
  try {
    const target = agents.value.find((a) => a.id === agentId);
    await store.deleteAgent(agentId);
    showNotice("success", `Deleted profile "${target?.name || agentId}".`);
  } catch (err: any) {
    showNotice("error", err?.message || "Failed to delete agent profile.");
  } finally {
    isBusy.value = false;
  }
}
</script>

<template>
  <div class="view-container">
    <div class="section-header">
      <div>
        <h2>Personal AI Agent Profile</h2>
        <p>
          Organize your Agent Library and configure each profile's identity,
          instructions, default model, capabilities, and behavior.
        </p>
      </div>
    </div>

    <div
      v-if="notice"
      :class="notice.type === 'success' ? 'success-notice' : 'error-notice'"
      role="status"
    >
      {{ notice.text }}
    </div>

    <div class="agent-profile-layout">
      <AgentProfileList
        :agents="agents"
        :active-agent-id="store.state.activeAgentId || selectedAgent.id"
        :selected-agent-id="selectedAgent.id"
        :last-used-map="lastUsedMap"
        :busy="isBusy"
        @select="(id) => (selectedAgentId = id)"
        @set-active="handleSetActive"
        @toggle-favorite="handleToggleFavorite"
        @create="handleCreate"
        @duplicate="handleDuplicate"
        @delete="handleDelete"
      />

      <AgentProfileEditor
        :agent="selectedAgent"
        :is-active="
          selectedAgent.id === (store.state.activeAgentId || selectedAgent.id)
        "
        :skills="store.state.skills"
        :rules="store.state.rules"
        :tools="store.state.tools"
        :available-models-by-provider="availableModelsByProvider"
        :request-prompt-preview="store.fetchAgentPromptPreview"
        :busy="isBusy"
        @save="handleSave"
        @set-active="handleSetActive"
        @toggle-favorite="handleToggleFavorite"
        @navigate-tab="(tab) => store.setTab(tab)"
      />
    </div>
  </div>
</template>

<style scoped>
.view-container {
  width: 100%;
  max-width: 1160px;
  margin: 0 auto;
  padding: clamp(20px, 4vw, 36px) clamp(14px, 3vw, 24px);
  box-sizing: border-box;
  min-width: 0;
}

.section-header {
  margin-bottom: 22px;
}

.section-header h2 {
  font-size: clamp(1.35rem, 3vw, 1.8rem);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 6px;
}

.section-header p {
  margin: 0;
  color: var(--text-secondary);
}

.success-notice {
  padding: 12px 16px;
  background: var(--alert-success-bg);
  color: var(--alert-success-text);
  border-radius: var(--radius-md);
  margin-bottom: 18px;
  font-size: 0.85rem;
}

.error-notice {
  padding: 12px 16px;
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
  border-radius: var(--radius-md);
  margin-bottom: 18px;
  font-size: 0.85rem;
}

.agent-profile-layout {
  display: grid;
  grid-template-columns: minmax(280px, 350px) 1fr;
  gap: 20px;
  align-items: start;
}

@media (max-width: 860px) {
  .agent-profile-layout {
    grid-template-columns: 1fr;
  }
}
</style>
