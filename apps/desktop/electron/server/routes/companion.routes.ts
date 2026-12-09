import type { AgentProfile } from "@vrm/platform-contracts";
import type { CompanionRepository } from "../companion-repository.js";
import type { HttpRequestContext } from "../http/http-helpers.js";
import type { ContextComposerService } from "../services/context-composer.service.js";

/**
 * Handles CRUD routes for Agents, Skills, Rules, and Memories.
 */
export function handleCompanionCrudRoutes(
  ctx: HttpRequestContext,
  companionRepo: CompanionRepository,
  contextComposer?: ContextComposerService,
): boolean {
  const {
    method,
    url,
    pathname,
    body,
    rateHeaders,
    sessionUser,
    sendJson,
    sendError,
  } = ctx;
  if (!sessionUser) return false;
  const userId = sessionUser.user.id;

  // Agents
  if (method === "GET" && pathname === "/api/v1/agents") {
    const agents = companionRepo.listAgents(userId);
    const active = companionRepo.getActiveAgent(userId);
    sendJson(200, { agents, activeAgentId: active?.id }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/agents") {
    try {
      sendJson(201, companionRepo.createAgent(userId, body), rateHeaders);
    } catch (err: any) {
      sendError(
        400,
        "VALIDATION_ERROR",
        err?.message || "Invalid agent profile payload",
        rateHeaders,
      );
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/agents/prompt-preview") {
    const baseAgent =
      typeof body.id === "string" && body.id.trim()
        ? companionRepo.getAgentById(userId, body.id.trim())
        : companionRepo.getActiveAgent(userId);
    const draftAgent: AgentProfile = {
      id:
        typeof body.id === "string" && body.id.trim()
          ? body.id.trim()
          : baseAgent?.id || "agent_preview",
      name:
        typeof body.name === "string"
          ? body.name
          : baseAgent?.name || "Companion",
      description:
        typeof body.description === "string"
          ? body.description
          : baseAgent?.description || "",
      personality:
        typeof body.personality === "string"
          ? body.personality
          : baseAgent?.personality || "",
      conversationalStyle:
        typeof body.conversationalStyle === "string"
          ? body.conversationalStyle
          : baseAgent?.conversationalStyle || "",
      systemInstructions:
        typeof body.systemInstructions === "string"
          ? body.systemInstructions
          : baseAgent?.systemInstructions || "",
      preferredProvider:
        body.preferredProvider || baseAgent?.preferredProvider || "gemini",
      preferredModel:
        typeof body.preferredModel === "string"
          ? body.preferredModel
          : baseAgent?.preferredModel || "gemini-2.5-flash",
      associatedSkillIds: Array.isArray(body.associatedSkillIds)
        ? body.associatedSkillIds
        : baseAgent?.associatedSkillIds || [],
      associatedRuleIds: Array.isArray(body.associatedRuleIds)
        ? body.associatedRuleIds
        : baseAgent?.associatedRuleIds || [],
      associatedToolIds: Array.isArray(body.associatedToolIds)
        ? body.associatedToolIds
        : baseAgent?.associatedToolIds || [],
      behaviorPreferences: body.behaviorPreferences ||
        baseAgent?.behaviorPreferences || {
          proactiveEngagement: true,
          memoryRetention: true,
          expressiveness: "standard",
        },
    };

    if (contextComposer) {
      sendJson(
        200,
        contextComposer.previewSystemPrompt(userId, draftAgent),
        rateHeaders,
      );
      return true;
    }

    const rules = companionRepo
      .listRules(userId, draftAgent.id)
      .filter((r) => r.enabled);
    const skills = companionRepo
      .listSkills(userId)
      .filter((s) => s.enabled && draftAgent.associatedSkillIds.includes(s.id));
    const parts = [
      `You are ${draftAgent.name}, an attentive personal desktop AI companion.`,
      `Personality: ${draftAgent.personality}. Conversational Style: ${draftAgent.conversationalStyle}.`,
    ];
    if (draftAgent.systemInstructions) {
      parts.push(`Instructions: ${draftAgent.systemInstructions}`);
    }
    if (rules.length > 0) {
      parts.push(
        `Operational Rules to obey:\n${rules.map((r) => `- [${r.name}] ${r.content}`).join("\n")}`,
      );
    }
    if (skills.length > 0) {
      parts.push(
        `Active Skills:\n${skills.map((s) => `- [${s.name}] ${s.content}`).join("\n")}`,
      );
    }
    const systemPrompt = parts.join("\n\n");
    sendJson(
      200,
      {
        systemPrompt,
        charCount: systemPrompt.length,
        tokenEstimate: Math.round(systemPrompt.length / 4),
        appliedRuleCount: rules.length,
        appliedSkillCount: skills.length,
        appliedToolCount: draftAgent.associatedToolIds.length,
      },
      rateHeaders,
    );
    return true;
  }

  const agentActiveMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/active$/,
  );
  if (method === "POST" && agentActiveMatch && agentActiveMatch[1]) {
    const targetId = agentActiveMatch[1];
    try {
      companionRepo.setActiveAgent(userId, targetId);
      sendJson(
        200,
        { message: "Active agent updated", activeAgentId: targetId },
        rateHeaders,
      );
    } catch (err: any) {
      sendError(
        404,
        "not_found",
        err?.message || "Agent not found",
        rateHeaders,
      );
    }
    return true;
  }

  const agentMatch = pathname.match(/^\/api\/v1\/agents\/([^/]+)$/);
  if (agentMatch && agentMatch[1]) {
    const agentId = agentMatch[1];
    if (method === "GET") {
      const agent = companionRepo.getAgentById(userId, agentId);
      if (!agent) {
        sendError(404, "not_found", "Agent not found", rateHeaders);
        return true;
      }
      sendJson(200, agent, rateHeaders);
      return true;
    }
    if (method === "PATCH") {
      try {
        sendJson(
          200,
          companionRepo.updateAgent(userId, agentId, body),
          rateHeaders,
        );
      } catch (err: any) {
        const msg = err?.message || "Failed to update agent";
        sendError(
          msg.startsWith("Agent not found") ? 404 : 400,
          msg.startsWith("Agent not found") ? "not_found" : "VALIDATION_ERROR",
          msg,
          rateHeaders,
        );
      }
      return true;
    }
    if (method === "DELETE") {
      try {
        companionRepo.deleteAgent(userId, agentId);
        const active = companionRepo.getActiveAgent(userId);
        sendJson(
          200,
          { message: "Agent deleted", activeAgentId: active?.id },
          rateHeaders,
        );
      } catch (err: any) {
        const msg = err?.message || "Failed to delete agent";
        if (msg.startsWith("Agent not found")) {
          sendError(404, "not_found", msg, rateHeaders);
        } else {
          sendError(400, "LAST_AGENT_PROTECTED", msg, rateHeaders);
        }
      }
      return true;
    }
  }

  // Skills
  if (method === "GET" && pathname === "/api/v1/skills") {
    sendJson(200, { skills: companionRepo.listSkills(userId) }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/skills") {
    sendJson(201, companionRepo.createSkill(userId, body), rateHeaders);
    return true;
  }

  const skillMatch = pathname.match(/^\/api\/v1\/skills\/([^/]+)$/);
  if (skillMatch && skillMatch[1]) {
    const skillId = skillMatch[1];
    if (method === "PATCH") {
      sendJson(
        200,
        companionRepo.updateSkill(userId, skillId, body),
        rateHeaders,
      );
      return true;
    }
    if (method === "DELETE") {
      companionRepo.deleteSkill(userId, skillId);
      sendJson(200, { message: "Skill deleted" }, rateHeaders);
      return true;
    }
  }

  // Rules
  if (method === "GET" && pathname === "/api/v1/rules") {
    const rules = companionRepo.listRules(
      userId,
      url.searchParams.get("agentId") || undefined,
    );
    sendJson(200, { rules }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/rules") {
    sendJson(201, companionRepo.createRule(userId, body), rateHeaders);
    return true;
  }

  const ruleMatch = pathname.match(/^\/api\/v1\/rules\/([^/]+)$/);
  if (ruleMatch && ruleMatch[1]) {
    const ruleId = ruleMatch[1];
    if (method === "PATCH") {
      sendJson(
        200,
        companionRepo.updateRule(userId, ruleId, body),
        rateHeaders,
      );
      return true;
    }
    if (method === "DELETE") {
      companionRepo.deleteRule(userId, ruleId);
      sendJson(200, { message: "Rule deleted" }, rateHeaders);
      return true;
    }
  }

  // Legacy Direct Memory CRUD Routes — permanently frozen (AMEM-09 cutover -> 410 Gone)
  if (
    pathname === "/api/v1/memories" ||
    pathname.startsWith("/api/v1/memories/")
  ) {
    sendError(
      410,
      "MEM_DIRECT_CRUD_DISABLED",
      "Direct memory CRUD endpoints are permanently frozen. Memories are learned autonomously; use /api/v1/memory/* Observatory & Governance APIs.",
      rateHeaders,
    );
    return true;
  }

  return false;
}
