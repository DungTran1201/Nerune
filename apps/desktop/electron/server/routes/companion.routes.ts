import type { CompanionRepository } from "../companion-repository.js";
import type { HttpRequestContext } from "../http/http-helpers.js";

/**
 * Handles CRUD routes for Agents, Skills, Rules, and Memories.
 */
export function handleCompanionCrudRoutes(
  ctx: HttpRequestContext,
  companionRepo: CompanionRepository,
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
    sendJson(201, companionRepo.createAgent(userId, body), rateHeaders);
    return true;
  }

  const agentActiveMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/active$/,
  );
  if (method === "POST" && agentActiveMatch && agentActiveMatch[1]) {
    const targetId = agentActiveMatch[1];
    companionRepo.setActiveAgent(userId, targetId);
    sendJson(
      200,
      { message: "Active agent updated", activeAgentId: targetId },
      rateHeaders,
    );
    return true;
  }

  const agentMatch = pathname.match(/^\/api\/v1\/agents\/([^/]+)$/);
  if (agentMatch && agentMatch[1]) {
    const agentId = agentMatch[1];
    if (method === "GET") {
      const agent = companionRepo.getAgentById(userId, agentId);
      if (!agent) {
        sendError(404, "not_found", "Agent not found");
        return true;
      }
      sendJson(200, agent, rateHeaders);
      return true;
    }
    if (method === "PATCH") {
      sendJson(
        200,
        companionRepo.updateAgent(userId, agentId, body),
        rateHeaders,
      );
      return true;
    }
    if (method === "DELETE") {
      companionRepo.deleteAgent(userId, agentId);
      sendJson(200, { message: "Agent deleted" }, rateHeaders);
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

  // Memories
  if (method === "GET" && pathname === "/api/v1/memories") {
    const memories = companionRepo.listMemories(userId, {
      query: url.searchParams.get("q") || undefined,
      category: url.searchParams.get("category") || undefined,
      agentId: url.searchParams.get("agentId") || undefined,
    });
    sendJson(200, { memories }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/memories") {
    sendJson(201, companionRepo.createMemory(userId, body), rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/memories/clear") {
    companionRepo.clearAllMemories(userId, body.agentId);
    sendJson(200, { message: "All memories cleared" }, rateHeaders);
    return true;
  }

  const memoryMatch = pathname.match(/^\/api\/v1\/memories\/([^/]+)$/);
  if (memoryMatch && memoryMatch[1]) {
    const memoryId = memoryMatch[1];
    if (method === "PATCH") {
      sendJson(
        200,
        companionRepo.updateMemory(userId, memoryId, body),
        rateHeaders,
      );
      return true;
    }
    if (method === "DELETE") {
      companionRepo.deleteMemory(userId, memoryId);
      sendJson(200, { message: "Memory deleted" }, rateHeaders);
      return true;
    }
  }

  return false;
}
