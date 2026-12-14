import type {
  AgentProfile,
  ContextPlan,
  ToolDefinition,
  ToolManifest,
} from "@vrm/platform-contracts";
import { estimateTokens } from "@vrm/shared";
import type { CompanionRepository } from "../../companion-repository.js";
import type { ToolExecutor } from "../../tool-executor.js";
import type { AgentSolarisBridgeService } from "../../tool-library/application/agent-solaris-bridge.service.js";

/**
 * Separates Tool Catalog metadata from JSON Schema definitions while keeping
 * actual tool execution isolated inside ToolExecutor and AgentSolarisBridgeService.
 */
export function buildToolManifests(
  companionRepo: CompanionRepository,
  toolExecutor: ToolExecutor,
  solarisBridge: AgentSolarisBridgeService | undefined,
  userId: string,
  agent: AgentProfile,
  plan?: ContextPlan,
): { manifests: ToolManifest[]; legacyTools: ToolDefinition[] } {
  const bindings =
    agent.toolBindings && agent.toolBindings.length > 0
      ? agent.toolBindings
      : companionRepo.listAgentToolBindings(userId, agent.id);

  const allowedNames =
    plan?.toolNames !== undefined ? new Set(plan.toolNames) : null;

  const manifests: ToolManifest[] = [];
  const legacyTools: ToolDefinition[] = [];

  if (bindings.length > 0) {
    const toolsById = new Map(
      companionRepo.listTools(userId).map((t) => [t.id, t]),
    );
    const orderedBindings = [...bindings].sort(
      (a, b) => a.priority - b.priority,
    );

    for (const binding of orderedBindings) {
      if (!binding.enabled) continue;
      const tool = toolsById.get(binding.toolId);
      if (!tool || !tool.enabled || tool.status !== "ready") continue;

      const enriched = toolExecutor.enrichToolItem(tool);
      if (!enriched.handlerAvailable) continue;
      if (
        enriched.executionSource === "metadata-only" ||
        enriched.executionSource === "f13-solaris"
      ) {
        continue;
      }

      const canonicalName = toolExecutor.getCanonicalToolName(tool.name);
      if (
        allowedNames &&
        !allowedNames.has(canonicalName) &&
        !allowedNames.has(tool.name)
      ) {
        continue;
      }

      const def =
        toolExecutor.getDefinition(tool.id) ||
        toolExecutor.getDefinition(tool.name);
      const category =
        tool.category === "Presentation" ||
        tool.category === "Context" ||
        tool.category === "System"
          ? tool.category
          : "General";
      const requiresConfirmation =
        Boolean(tool.requiresConfirmation) ||
        Boolean(def?.requiresConfirmation) ||
        binding.confirmationPolicy === "always";
      const parameters = enriched.parameters || {};

      const schemaObj = {
        name: canonicalName,
        description: tool.description,
        parameters,
      };

      manifests.push({
        catalog: {
          id: tool.id,
          name: tool.name,
          canonicalName,
          description: tool.description,
          category,
          permissionLevel: tool.permissionLevel,
          requiresConfirmation,
          executionSource:
            enriched.executionSource === "f08-companion" ? "builtin" : "custom",
        },
        schema: {
          name: canonicalName,
          description: tool.description,
          parameters,
          schemaTokensEst: estimateTokens(JSON.stringify(schemaObj)),
        },
      });

      legacyTools.push({
        id: tool.id,
        name: canonicalName,
        description: tool.description,
        category,
        permissionLevel: tool.permissionLevel,
        requiresConfirmation,
        parameters,
      });
    }
  }

  if (solarisBridge) {
    const bridged = solarisBridge.resolveAgentTools(userId, agent.id);
    const seen = new Set(legacyTools.map((t) => t.name));
    for (const def of bridged.allowedTools) {
      if (seen.has(def.name)) continue;
      if (allowedNames && !allowedNames.has(def.name)) continue;
      seen.add(def.name);

      const parameters = def.parameters || {};
      const schemaObj = {
        name: def.name,
        description: def.description,
        parameters,
      };

      manifests.push({
        catalog: {
          id: def.id,
          name: def.name,
          canonicalName: def.name,
          description: def.description,
          category: def.category,
          permissionLevel: def.permissionLevel,
          requiresConfirmation: def.requiresConfirmation,
          executionSource: "f13-solaris",
        },
        schema: {
          name: def.name,
          description: def.description,
          parameters,
          schemaTokensEst: estimateTokens(JSON.stringify(schemaObj)),
        },
      });

      legacyTools.push(def);
    }
  }

  return { manifests, legacyTools };
}
