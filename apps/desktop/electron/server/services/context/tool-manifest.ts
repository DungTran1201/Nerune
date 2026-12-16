import type {
  AgentProfile,
  ContextPlan,
  ToolCatalogEntry,
  ToolDefinition,
  ToolManifest,
} from "@vrm/platform-contracts";
import { estimateTokens } from "@vrm/shared";
import type { CompanionRepository } from "../../companion-repository.js";
import type { ToolExecutor } from "../../tool-executor.js";
import type { AgentSolarisBridgeService } from "../../tool-library/application/agent-solaris-bridge.service.js";

export interface RawToolCatalogItem {
  catalog: ToolCatalogEntry;
  parameters: ToolDefinition["parameters"];
  legacyDef?: ToolDefinition;
}

export interface DiscoveredToolCatalog {
  catalog: ToolCatalogEntry[];
  itemsByKey: Map<string, RawToolCatalogItem>;
  orderedItems: RawToolCatalogItem[];
}

/**
 * Stage 1 (Metadata-first): discovers available tool catalog entries without
 * serializing or token-estimating JSON schemas for unselected tools.
 */
export function discoverToolCatalogMetadata(
  companionRepo: CompanionRepository,
  toolExecutor: ToolExecutor,
  solarisBridge: AgentSolarisBridgeService | undefined,
  userId: string,
  agent: AgentProfile,
): DiscoveredToolCatalog {
  const bindings =
    agent.toolBindings && agent.toolBindings.length > 0
      ? agent.toolBindings
      : companionRepo.listAgentToolBindings(userId, agent.id);

  const catalog: ToolCatalogEntry[] = [];
  const orderedItems: RawToolCatalogItem[] = [];
  const itemsByKey = new Map<string, RawToolCatalogItem>();
  const seenCanonical = new Set<string>();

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
      if (seenCanonical.has(canonicalName)) continue;
      seenCanonical.add(canonicalName);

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

      const entry: ToolCatalogEntry = {
        id: tool.id,
        name: tool.name,
        canonicalName,
        description: tool.description,
        category,
        permissionLevel: tool.permissionLevel,
        requiresConfirmation,
        executionSource:
          enriched.executionSource === "f08-companion" ? "builtin" : "custom",
      };
      const item: RawToolCatalogItem = {
        catalog: entry,
        parameters: enriched.parameters || {},
      };
      catalog.push(entry);
      orderedItems.push(item);
      itemsByKey.set(canonicalName.toLowerCase(), item);
      itemsByKey.set(tool.name.toLowerCase(), item);
    }
  }

  if (solarisBridge) {
    const bridged = solarisBridge.resolveAgentTools(userId, agent.id);
    for (const def of bridged.allowedTools) {
      if (seenCanonical.has(def.name)) continue;
      seenCanonical.add(def.name);

      const entry: ToolCatalogEntry = {
        id: def.id,
        name: def.name,
        canonicalName: def.name,
        description: def.description,
        category: def.category,
        permissionLevel: def.permissionLevel,
        requiresConfirmation: def.requiresConfirmation,
        executionSource: "f13-solaris",
      };
      const item: RawToolCatalogItem = {
        catalog: entry,
        parameters: def.parameters || {},
        legacyDef: def,
      };
      catalog.push(entry);
      orderedItems.push(item);
      itemsByKey.set(def.name.toLowerCase(), item);
    }
  }

  return { catalog, itemsByKey, orderedItems };
}

/**
 * Stage 2 (Lazy hydration): materializes full ToolManifest & ToolDefinition
 * with JSON schema token estimation ONLY for the requested item.
 */
export function hydrateToolItem(item: RawToolCatalogItem): {
  manifest: ToolManifest;
  legacyTool: ToolDefinition;
} {
  const { catalog, parameters, legacyDef } = item;
  const schemaObj = {
    name: catalog.canonicalName,
    description: catalog.description,
    parameters,
  };
  const manifest: ToolManifest = {
    catalog,
    schema: {
      name: catalog.canonicalName,
      description: catalog.description,
      parameters,
      schemaTokensEst: estimateTokens(JSON.stringify(schemaObj)),
    },
  };
  const legacyTool: ToolDefinition = legacyDef || {
    id: catalog.id,
    name: catalog.canonicalName,
    description: catalog.description,
    category: catalog.category,
    permissionLevel: catalog.permissionLevel,
    requiresConfirmation: catalog.requiresConfirmation,
    parameters,
  };
  return { manifest, legacyTool };
}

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
  const discovered = discoverToolCatalogMetadata(
    companionRepo,
    toolExecutor,
    solarisBridge,
    userId,
    agent,
  );
  const allowedNames =
    plan?.toolNames !== undefined
      ? new Set(plan.toolNames.map((n) => n.toLowerCase()))
      : null;

  const manifests: ToolManifest[] = [];
  const legacyTools: ToolDefinition[] = [];

  for (const item of discovered.orderedItems) {
    if (
      allowedNames &&
      !allowedNames.has(item.catalog.canonicalName.toLowerCase()) &&
      !allowedNames.has(item.catalog.name.toLowerCase())
    ) {
      continue;
    }
    const hydrated = hydrateToolItem(item);
    manifests.push(hydrated.manifest);
    legacyTools.push(hydrated.legacyTool);
  }

  return { manifests, legacyTools };
}
