import type { CompanionRepository } from "../companion-repository.js";
import type { HttpRequestContext } from "../http/http-helpers.js";
import type { AgentRuntimeResolverService } from "../services/agent-runtime-resolver.service.js";
import { discoverPluginSkills } from "../services/plugin-skills.service.js";

function mapCompanionRouteError(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  const msg = err instanceof Error ? err.message : "Invalid request";
  if (msg.includes("not found") || msg.includes("unauthorized")) {
    return { status: 404, code: "not_found", message: msg };
  }
  if (
    msg.includes("cannot be empty") ||
    msg.includes("Cannot activate archived")
  ) {
    return { status: 400, code: "validation_error", message: msg };
  }
  return { status: 400, code: "companion_operation_failed", message: msg };
}

/**
 * Handles CRUD routes for Agents, Bindings, Effective Config, Versioning, Templates, Skills, Rules, and Memories.
 */
export function handleCompanionCrudRoutes(
  ctx: HttpRequestContext,
  companionRepo: CompanionRepository,
  runtimeResolver?: AgentRuntimeResolverService,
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

  const handleError = (err: unknown): true => {
    const mapped = mapCompanionRouteError(err);
    sendError(mapped.status, mapped.code, mapped.message, rateHeaders);
    return true;
  };

  // Agents
  if (method === "GET" && pathname === "/api/v1/agents") {
    const includeArchived =
      url.searchParams.get("includeArchived") === "1" ||
      url.searchParams.get("includeArchived") === "true";
    const agents = companionRepo.listAgents(userId, { includeArchived });
    const active = companionRepo.getActiveAgent(userId);
    sendJson(200, { agents, activeAgentId: active?.id }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/agents") {
    try {
      const created = companionRepo.createAgent(userId, body || {});
      sendJson(201, created, rateHeaders);
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  // Agent Templates
  if (method === "GET" && pathname === "/api/v1/agent-templates") {
    sendJson(
      200,
      { templates: companionRepo.listAgentTemplates(userId) },
      rateHeaders,
    );
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/agent-templates") {
    try {
      const tpl = companionRepo.createAgentTemplate(userId, body || {});
      sendJson(201, { template: tpl }, rateHeaders);
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  const templateMatch = pathname.match(/^\/api\/v1\/agent-templates\/([^/]+)$/);
  if (method === "DELETE" && templateMatch && templateMatch[1]) {
    const templateId = decodeURIComponent(templateMatch[1]);
    const deleted = companionRepo.deleteAgentTemplate(userId, templateId);
    if (!deleted) {
      sendError(404, "not_found", "Agent template not found", rateHeaders);
      return true;
    }
    sendJson(200, { deleted: true, id: templateId }, rateHeaders);
    return true;
  }

  // Agent Effective Configuration
  const effectiveMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/effective-config$/,
  );
  if (method === "GET" && effectiveMatch && effectiveMatch[1]) {
    const agentId = decodeURIComponent(effectiveMatch[1]);
    if (!runtimeResolver) {
      sendError(
        503,
        "resolver_unavailable",
        "AgentRuntimeResolverService is unavailable",
        rateHeaders,
      );
      return true;
    }
    try {
      const config = runtimeResolver.resolveEffectiveConfiguration(
        userId,
        agentId,
        {
          requestedModel: url.searchParams.get("model") || undefined,
          requestedProvider: url.searchParams.get("provider") || undefined,
        },
      );
      sendJson(200, config, rateHeaders);
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  // Agent Audit Log
  const auditMatch = pathname.match(/^\/api\/v1\/agents\/([^/]+)\/audit$/);
  if (method === "GET" && auditMatch && auditMatch[1]) {
    const agentId = decodeURIComponent(auditMatch[1]);
    const agent = companionRepo.getAgentById(userId, agentId);
    if (!agent) {
      sendError(404, "not_found", "Agent not found", rateHeaders);
      return true;
    }
    const events = companionRepo.listAgentAuditEvents(userId, agentId, 50);
    sendJson(200, { events }, rateHeaders);
    return true;
  }

  // Agent Tool Bindings
  const agentToolsListMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/tools$/,
  );
  if (agentToolsListMatch && agentToolsListMatch[1]) {
    const agentId = decodeURIComponent(agentToolsListMatch[1]);
    try {
      if (method === "GET") {
        const bindings = companionRepo.listAgentToolBindings(userId, agentId);
        sendJson(200, { bindings }, rateHeaders);
        return true;
      }
      if (method === "POST") {
        const toolId = String(body?.toolId || "").trim();
        if (!toolId) {
          sendError(400, "validation_error", "toolId is required", rateHeaders);
          return true;
        }
        const binding = companionRepo.bindToolToAgent(userId, agentId, {
          toolId,
          enabled: body.enabled,
          priority: body.priority,
          confirmationPolicy: body.confirmationPolicy,
        });
        sendJson(
          201,
          { binding, agent: companionRepo.getAgentById(userId, agentId) },
          rateHeaders,
        );
        return true;
      }
    } catch (err) {
      return handleError(err);
    }
  }

  const agentToolItemMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/tools\/([^/]+)$/,
  );
  if (agentToolItemMatch && agentToolItemMatch[1] && agentToolItemMatch[2]) {
    const agentId = decodeURIComponent(agentToolItemMatch[1]);
    const toolId = decodeURIComponent(agentToolItemMatch[2]);
    try {
      if (method === "PATCH") {
        const binding = companionRepo.updateAgentToolBinding(
          userId,
          agentId,
          toolId,
          {
            enabled:
              typeof body?.enabled === "boolean" ? body.enabled : undefined,
            priority:
              typeof body?.priority === "number" ? body.priority : undefined,
            confirmationPolicy:
              body?.confirmationPolicy === "always" ||
              body?.confirmationPolicy === "inherit"
                ? body.confirmationPolicy
                : undefined,
          },
        );
        sendJson(
          200,
          { binding, agent: companionRepo.getAgentById(userId, agentId) },
          rateHeaders,
        );
        return true;
      }
      if (method === "DELETE") {
        const removed = companionRepo.unbindToolFromAgent(
          userId,
          agentId,
          toolId,
        );
        if (!removed) {
          sendError(
            404,
            "not_found",
            "Tool binding not found for this agent",
            rateHeaders,
          );
          return true;
        }
        sendJson(
          200,
          {
            unassigned: true,
            toolId,
            agent: companionRepo.getAgentById(userId, agentId),
          },
          rateHeaders,
        );
        return true;
      }
    } catch (err) {
      return handleError(err);
    }
  }

  // Agent Skill Bindings
  const agentSkillsListMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/skills$/,
  );
  if (agentSkillsListMatch && agentSkillsListMatch[1]) {
    const agentId = decodeURIComponent(agentSkillsListMatch[1]);
    try {
      if (method === "GET") {
        const bindings = companionRepo.listAgentSkillBindings(userId, agentId);
        sendJson(200, { bindings }, rateHeaders);
        return true;
      }
      if (method === "POST") {
        const skillId = String(body?.skillId || "").trim();
        if (!skillId) {
          sendError(
            400,
            "validation_error",
            "skillId is required",
            rateHeaders,
          );
          return true;
        }
        const binding = companionRepo.bindSkillToAgent(userId, agentId, {
          skillId,
          enabled: body.enabled,
          priority: body.priority,
          position: body.position,
          instructionOverride: body.instructionOverride,
        });
        sendJson(
          201,
          { binding, agent: companionRepo.getAgentById(userId, agentId) },
          rateHeaders,
        );
        return true;
      }
    } catch (err) {
      return handleError(err);
    }
  }

  const agentSkillItemMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/skills\/([^/]+)$/,
  );
  if (agentSkillItemMatch && agentSkillItemMatch[1] && agentSkillItemMatch[2]) {
    const agentId = decodeURIComponent(agentSkillItemMatch[1]);
    const skillId = decodeURIComponent(agentSkillItemMatch[2]);
    try {
      if (method === "PATCH") {
        const binding = companionRepo.updateAgentSkillBinding(
          userId,
          agentId,
          skillId,
          {
            enabled:
              typeof body?.enabled === "boolean" ? body.enabled : undefined,
            priority:
              typeof body?.priority === "number" ? body.priority : undefined,
            position:
              typeof body?.position === "number" ? body.position : undefined,
            instructionOverride:
              body?.instructionOverride !== undefined
                ? body.instructionOverride
                : undefined,
          },
        );
        sendJson(
          200,
          { binding, agent: companionRepo.getAgentById(userId, agentId) },
          rateHeaders,
        );
        return true;
      }
      if (method === "DELETE") {
        const removed = companionRepo.unbindSkillFromAgent(
          userId,
          agentId,
          skillId,
        );
        if (!removed) {
          sendError(
            404,
            "not_found",
            "Skill binding not found for this agent",
            rateHeaders,
          );
          return true;
        }
        sendJson(
          200,
          {
            unassigned: true,
            skillId,
            agent: companionRepo.getAgentById(userId, agentId),
          },
          rateHeaders,
        );
        return true;
      }
    } catch (err) {
      return handleError(err);
    }
  }

  // Agent Versions & Rollback
  const versionsMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/versions$/,
  );
  if (versionsMatch && versionsMatch[1]) {
    const agentId = decodeURIComponent(versionsMatch[1]);
    try {
      if (method === "GET") {
        const versions = companionRepo.listAgentConfigVersions(userId, agentId);
        sendJson(200, { versions }, rateHeaders);
        return true;
      }
      if (method === "POST") {
        const version = companionRepo.saveAgentConfigVersion(
          userId,
          agentId,
          typeof body?.label === "string" ? body.label : undefined,
        );
        sendJson(201, { version }, rateHeaders);
        return true;
      }
    } catch (err) {
      return handleError(err);
    }
  }

  const versionRestoreMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/versions\/([^/]+)\/restore$/,
  );
  if (
    method === "POST" &&
    versionRestoreMatch &&
    versionRestoreMatch[1] &&
    versionRestoreMatch[2]
  ) {
    const agentId = decodeURIComponent(versionRestoreMatch[1]);
    const versionId = decodeURIComponent(versionRestoreMatch[2]);
    try {
      const restored = companionRepo.restoreAgentConfigVersion(
        userId,
        agentId,
        versionId,
      );
      sendJson(200, { agent: restored }, rateHeaders);
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  // Agent Clone / Archive / Restore / Active
  const agentCloneMatch = pathname.match(/^\/api\/v1\/agents\/([^/]+)\/clone$/);
  if (method === "POST" && agentCloneMatch && agentCloneMatch[1]) {
    const sourceId = decodeURIComponent(agentCloneMatch[1]);
    try {
      const cloned = companionRepo.cloneAgent(userId, sourceId, {
        name: typeof body?.name === "string" ? body.name : undefined,
      });
      sendJson(201, cloned, rateHeaders);
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  const agentArchiveMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/archive$/,
  );
  if (method === "POST" && agentArchiveMatch && agentArchiveMatch[1]) {
    const targetId = decodeURIComponent(agentArchiveMatch[1]);
    try {
      const archived = companionRepo.archiveAgent(userId, targetId);
      const active = companionRepo.getActiveAgent(userId);
      sendJson(
        200,
        { agent: archived, activeAgentId: active?.id },
        rateHeaders,
      );
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  const agentRestoreMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/restore$/,
  );
  if (method === "POST" && agentRestoreMatch && agentRestoreMatch[1]) {
    const targetId = decodeURIComponent(agentRestoreMatch[1]);
    try {
      const restored = companionRepo.restoreAgent(userId, targetId);
      sendJson(200, { agent: restored }, rateHeaders);
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  const agentActiveMatch = pathname.match(
    /^\/api\/v1\/agents\/([^/]+)\/active$/,
  );
  if (method === "POST" && agentActiveMatch && agentActiveMatch[1]) {
    const targetId = decodeURIComponent(agentActiveMatch[1]);
    try {
      companionRepo.setActiveAgent(userId, targetId);
      sendJson(
        200,
        { message: "Active agent updated", activeAgentId: targetId },
        rateHeaders,
      );
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  const agentMatch = pathname.match(/^\/api\/v1\/agents\/([^/]+)$/);
  if (agentMatch && agentMatch[1]) {
    const agentId = decodeURIComponent(agentMatch[1]);
    try {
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
        sendJson(
          200,
          companionRepo.updateAgent(userId, agentId, body || {}),
          rateHeaders,
        );
        return true;
      }
      if (method === "DELETE") {
        companionRepo.deleteAgent(userId, agentId);
        const active = companionRepo.getActiveAgent(userId);
        sendJson(
          200,
          { message: "Agent deleted", activeAgentId: active?.id },
          rateHeaders,
        );
        return true;
      }
    } catch (err) {
      return handleError(err);
    }
  }

  // Discovered Plugin Skills Catalog
  if (method === "GET" && pathname === "/api/v1/plugins/skills") {
    const existingSkills = companionRepo.listSkills(userId);
    const plugins = discoverPluginSkills({ existingSkills });
    sendJson(200, { plugins }, rateHeaders);
    return true;
  }

  // Skills
  if (method === "GET" && pathname === "/api/v1/skills") {
    sendJson(200, { skills: companionRepo.listSkills(userId) }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/skills/import-batch") {
    try {
      const agentId = String(body?.agentId || "").trim();
      const items = Array.isArray(body?.items) ? body.items : [];
      if (!agentId) {
        sendError(400, "validation_error", "agentId is required", rateHeaders);
        return true;
      }
      if (items.length === 0) {
        sendError(
          400,
          "validation_error",
          "items array must contain at least one skill",
          rateHeaders,
        );
        return true;
      }
      const result = companionRepo.importSkillsBatch(userId, agentId, items);
      sendJson(201, result, rateHeaders);
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/skills") {
    try {
      sendJson(201, companionRepo.createSkill(userId, body || {}), rateHeaders);
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  const skillMatch = pathname.match(/^\/api\/v1\/skills\/([^/]+)$/);
  if (skillMatch && skillMatch[1]) {
    const skillId = decodeURIComponent(skillMatch[1]);
    try {
      if (method === "PATCH") {
        sendJson(
          200,
          companionRepo.updateSkill(userId, skillId, body || {}),
          rateHeaders,
        );
        return true;
      }
      if (method === "DELETE") {
        companionRepo.deleteSkill(userId, skillId);
        sendJson(200, { message: "Skill deleted" }, rateHeaders);
        return true;
      }
    } catch (err) {
      return handleError(err);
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
    try {
      sendJson(201, companionRepo.createRule(userId, body || {}), rateHeaders);
    } catch (err) {
      return handleError(err);
    }
    return true;
  }

  const ruleMatch = pathname.match(/^\/api\/v1\/rules\/([^/]+)$/);
  if (ruleMatch && ruleMatch[1]) {
    const ruleId = decodeURIComponent(ruleMatch[1]);
    try {
      if (method === "PATCH") {
        sendJson(
          200,
          companionRepo.updateRule(userId, ruleId, body || {}),
          rateHeaders,
        );
        return true;
      }
      if (method === "DELETE") {
        companionRepo.deleteRule(userId, ruleId);
        sendJson(200, { message: "Rule deleted" }, rateHeaders);
        return true;
      }
    } catch (err) {
      return handleError(err);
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
