import type {
  AgentProfile,
  RuleItem,
  SkillItem,
  ToolExecutionResponse,
  ToolItem,
} from "@vrm/platform-contracts";
import type { StoreActionContext } from "./store-types.js";

/** Creates companion synchronization and Agent, Skill, Rule, Tool CRUD actions. */
export function createCompanionCrudActions(ctx: StoreActionContext) {
  const { state, apiRequest } = ctx;

  async function fetchCompanionData() {
    if (!state.isAuthenticated) return;
    try {
      await ctx.fetchSecrets();

      const [agentsRes, skillsRes, rulesRes, toolsRes, connsRes, convsRes] =
        await Promise.all([
          apiRequest("/api/v1/agents").catch(() => null),
          apiRequest("/api/v1/skills").catch(() => null),
          apiRequest("/api/v1/rules").catch(() => null),
          apiRequest("/api/v1/tools").catch(() => null),
          apiRequest("/api/v1/providers/settings").catch(() => null),
          apiRequest("/api/v1/conversations").catch(() => null),
        ]);

      if (agentsRes?.agents && agentsRes.agents.length > 0) {
        state.agents = agentsRes.agents;
        if (agentsRes.activeAgentId) {
          state.activeAgentId = agentsRes.activeAgentId;
        }
      }
      if (skillsRes?.skills && skillsRes.skills.length > 0) {
        state.skills = skillsRes.skills;
      }
      if (rulesRes?.rules && rulesRes.rules.length > 0) {
        state.rules = rulesRes.rules;
      }
      if (toolsRes?.tools && toolsRes.tools.length > 0) {
        state.tools = toolsRes.tools;
      }
      if (connsRes?.connections && connsRes.connections.length > 0) {
        state.modelConnections = connsRes.connections;
      }
      ctx.fetchModelManagerState(false).catch(() => undefined);
      ctx.fetchMemoryOverview().catch(() => undefined);

      if (convsRes?.conversations && Array.isArray(convsRes.conversations)) {
        state.conversations = convsRes.conversations;
        const targetId =
          state.conversations.find((c) => c.id === state.activeConversationId)
            ?.id ||
          state.conversations[0]?.id ||
          null;
        state.activeConversationId = targetId;
        if (targetId) {
          const msgsRes = await apiRequest(
            `/api/v1/chat/messages?conversationId=${encodeURIComponent(targetId)}`,
          ).catch(() => null);
          if (msgsRes?.messages) {
            state.messages = msgsRes.messages;
          }
        }
      } else {
        const msgsRes = await apiRequest("/api/v1/chat/messages").catch(
          () => null,
        );
        if (msgsRes?.messages && msgsRes.messages.length > 0) {
          state.messages = msgsRes.messages;
        }
      }
    } catch {
      // Non-blocking fallback
    }
  }

  async function updateAgent(agentId: string, partial: Partial<AgentProfile>) {
    const prevAgents = JSON.parse(JSON.stringify(state.agents));
    const target = state.agents.find((a) => a.id === agentId);
    if (target) {
      Object.assign(target, partial);
    }
    try {
      await apiRequest(`/api/v1/agents/${agentId}`, {
        method: "PATCH",
        body: JSON.stringify(partial),
      });
    } catch (err: any) {
      state.agents = prevAgents;
      state.errorMessage =
        err?.message || "Failed to update agent configuration";
      throw err;
    }
  }

  async function setActiveAgent(agentId: string) {
    const prevActive = state.activeAgentId;
    state.activeAgentId = agentId;
    try {
      await apiRequest(`/api/v1/agents/${agentId}/active`, {
        method: "POST",
        body: "{}",
      });
    } catch (err: any) {
      state.activeAgentId = prevActive;
      state.errorMessage = err?.message || "Failed to set active agent";
      throw err;
    }
  }

  async function addSkill(skill: Omit<SkillItem, "id">) {
    const prevSkills = [...state.skills];
    const newSkill: SkillItem = {
      ...skill,
      id: `skill_${Date.now()}`,
    };
    state.skills.push(newSkill);
    try {
      const res = await apiRequest("/api/v1/skills", {
        method: "POST",
        body: JSON.stringify(skill),
      });
      if (res?.id) newSkill.id = res.id;
    } catch (err: any) {
      state.skills = prevSkills;
      state.errorMessage = err?.message || "Failed to add skill";
      throw err;
    }
  }

  async function updateSkill(id: string, partial: Partial<SkillItem>) {
    const prevSkills = JSON.parse(JSON.stringify(state.skills));
    const item = state.skills.find((s) => s.id === id);
    if (item) Object.assign(item, partial);
    try {
      await apiRequest(`/api/v1/skills/${id}`, {
        method: "PATCH",
        body: JSON.stringify(partial),
      });
    } catch (err: any) {
      state.skills = prevSkills;
      state.errorMessage = err?.message || "Failed to update skill";
      throw err;
    }
  }

  async function deleteSkill(id: string) {
    const prevSkills = [...state.skills];
    state.skills = state.skills.filter((s) => s.id !== id);
    try {
      await apiRequest(`/api/v1/skills/${id}`, { method: "DELETE" });
    } catch (err: any) {
      state.skills = prevSkills;
      state.errorMessage = err?.message || "Failed to delete skill";
      throw err;
    }
  }

  async function addRule(rule: Omit<RuleItem, "id">) {
    const prevRules = [...state.rules];
    const newRule: RuleItem = {
      ...rule,
      id: `rule_${Date.now()}`,
    };
    state.rules.push(newRule);
    try {
      const res = await apiRequest("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify(rule),
      });
      if (res?.id) newRule.id = res.id;
    } catch (err: any) {
      state.rules = prevRules;
      state.errorMessage = err?.message || "Failed to add rule";
      throw err;
    }
  }

  async function updateRule(id: string, partial: Partial<RuleItem>) {
    const prevRules = JSON.parse(JSON.stringify(state.rules));
    const item = state.rules.find((r) => r.id === id);
    if (item) Object.assign(item, partial);
    try {
      await apiRequest(`/api/v1/rules/${id}`, {
        method: "PATCH",
        body: JSON.stringify(partial),
      });
    } catch (err: any) {
      state.rules = prevRules;
      state.errorMessage = err?.message || "Failed to update rule";
      throw err;
    }
  }

  async function deleteRule(id: string) {
    const prevRules = [...state.rules];
    state.rules = state.rules.filter((r) => r.id !== id);
    try {
      await apiRequest(`/api/v1/rules/${id}`, { method: "DELETE" });
    } catch (err: any) {
      state.rules = prevRules;
      state.errorMessage = err?.message || "Failed to delete rule";
      throw err;
    }
  }

  async function toggleTool(id: string) {
    const prevTools = JSON.parse(JSON.stringify(state.tools));
    const tool = state.tools.find((t) => t.id === id);
    if (tool) {
      tool.enabled = !tool.enabled;
      try {
        await apiRequest(`/api/v1/tools/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ enabled: tool.enabled }),
        });
      } catch (err: any) {
        state.tools = prevTools;
        state.errorMessage = err?.message || "Failed to toggle tool";
        throw err;
      }
    }
  }

  async function updateTool(id: string, partial: Partial<ToolItem>) {
    const prevTools = JSON.parse(JSON.stringify(state.tools));
    const tool = state.tools.find((t) => t.id === id);
    if (tool) {
      Object.assign(tool, partial);
      try {
        await apiRequest(`/api/v1/tools/${id}`, {
          method: "PATCH",
          body: JSON.stringify(partial),
        });
      } catch (err: any) {
        state.tools = prevTools;
        state.errorMessage = err?.message || "Failed to update tool";
        throw err;
      }
    }
  }

  async function executeTool(
    id: string,
    args: Record<string, unknown> = {},
    confirmed = false,
  ): Promise<ToolExecutionResponse> {
    return (await apiRequest(`/api/v1/tools/${id}/execute`, {
      method: "POST",
      body: JSON.stringify({ args, confirmed }),
    })) as ToolExecutionResponse;
  }

  return {
    fetchCompanionData,
    updateAgent,
    setActiveAgent,
    addSkill,
    updateSkill,
    deleteSkill,
    addRule,
    updateRule,
    deleteRule,
    toggleTool,
    updateTool,
    executeTool,
  };
}
