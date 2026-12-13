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
import { buildToolManifests } from "./tool-manifest.js";

export interface DynamicToolLoadResult {
  catalog: ToolCatalogEntry[];
  manifests: ToolManifest[];
  loadedTools: ToolDefinition[];
  duplicateLoadCount: number;
  failedLoadCount: number;
  missingTools: string[];
  budgetCappedTools: string[];
  totalSchemaTokensEst: number;
}

/**
 * Separates Tool Catalog (metadata) from Tool Schema Loader (JSON Schemas),
 * loading only schemas selected by TaskPlan + Skill dependencies within budget,
 * and supporting supplemental discovery without bypassing ToolExecutor security.
 */
export class DynamicToolLoaderService {
  public discoverCatalog(
    companionRepo: CompanionRepository,
    toolExecutor: ToolExecutor,
    solarisBridge: AgentSolarisBridgeService | undefined,
    userId: string,
    agent: AgentProfile,
  ): {
    catalog: ToolCatalogEntry[];
    allManifests: ToolManifest[];
    allDefs: ToolDefinition[];
  } {
    const { manifests, legacyTools } = buildToolManifests(
      companionRepo,
      toolExecutor,
      solarisBridge,
      userId,
      agent,
    );
    return {
      catalog: manifests.map((m) => m.catalog),
      allManifests: manifests,
      allDefs: legacyTools,
    };
  }

  public loadSelectedSchemas(
    companionRepo: CompanionRepository,
    toolExecutor: ToolExecutor,
    solarisBridge: AgentSolarisBridgeService | undefined,
    userId: string,
    agent: AgentProfile,
    plan: ContextPlan,
    skillRequiredTools: string[] = [],
    alreadyLoadedNames: Set<string> = new Set(),
  ): DynamicToolLoadResult {
    const { catalog, allManifests, allDefs } = this.discoverCatalog(
      companionRepo,
      toolExecutor,
      solarisBridge,
      userId,
      agent,
    );

    const manifestByName = new Map<string, ToolManifest>();
    const defByName = new Map<string, ToolDefinition>();
    for (let i = 0; i < allManifests.length; i++) {
      const m = allManifests[i]!;
      const d = allDefs[i]!;
      manifestByName.set(m.catalog.canonicalName.toLowerCase(), m);
      manifestByName.set(m.catalog.name.toLowerCase(), m);
      defByName.set(m.catalog.canonicalName.toLowerCase(), d);
      defByName.set(m.catalog.name.toLowerCase(), d);
    }

    const requested =
      plan.toolNames !== undefined
        ? [...plan.toolNames, ...skillRequiredTools]
        : [
            ...allManifests.map((m) => m.catalog.canonicalName),
            ...skillRequiredTools,
          ];

    const maxSchemas = Math.max(0, plan.maxToolSchemas ?? 8);
    const maxCapTokens = plan.maxCapabilityTokens ?? 4096;

    const loadedManifests: ToolManifest[] = [];
    const loadedTools: ToolDefinition[] = [];
    const seen = new Set<string>(alreadyLoadedNames);
    const missingTools: string[] = [];
    const budgetCappedTools: string[] = [];
    let duplicateLoadCount = 0;
    let failedLoadCount = 0;
    let totalSchemaTokensEst = 0;

    for (const rawName of requested) {
      const key = rawName.trim().toLowerCase();
      if (!key) continue;
      const manifest = manifestByName.get(key);
      const def = defByName.get(key);
      if (!manifest || !def) {
        failedLoadCount++;
        missingTools.push(rawName);
        continue;
      }

      const canonical = manifest.catalog.canonicalName;
      if (seen.has(canonical)) {
        duplicateLoadCount++;
        continue;
      }

      const schemaTokens =
        manifest.schema.schemaTokensEst ||
        estimateTokens(JSON.stringify(manifest.schema));

      if (
        loadedTools.length >= maxSchemas ||
        (loadedTools.length > 0 &&
          totalSchemaTokensEst + schemaTokens > maxCapTokens)
      ) {
        budgetCappedTools.push(canonical);
        continue;
      }

      seen.add(canonical);
      loadedManifests.push(manifest);
      loadedTools.push(def);
      totalSchemaTokensEst += schemaTokens;
    }

    return {
      catalog,
      manifests: loadedManifests,
      loadedTools,
      duplicateLoadCount,
      failedLoadCount,
      missingTools,
      budgetCappedTools,
      totalSchemaTokensEst,
    };
  }

  /**
   * Supplemental metadata-based discovery when a task evolves mid-execution
   * and needs tools outside the initial TaskPlan selection.
   */
  public discoverSupplementalToolNames(
    query: string,
    catalog: ToolCatalogEntry[],
    alreadyLoaded: Set<string>,
  ): string[] {
    const words = new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9_\u00C0-\u024F\u1E00-\u1EFF]+/i)
        .filter((w) => w.length >= 3),
    );
    const discovered: string[] = [];
    for (const entry of catalog) {
      if (alreadyLoaded.has(entry.canonicalName)) continue;
      const lower = query.toLowerCase();
      if (
        lower.includes(entry.canonicalName.toLowerCase()) ||
        lower.includes(entry.name.toLowerCase())
      ) {
        discovered.push(entry.canonicalName);
        continue;
      }
      const metaWords =
        `${entry.canonicalName} ${entry.category} ${entry.description}`
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 3);
      if (metaWords.some((w) => words.has(w))) {
        discovered.push(entry.canonicalName);
      }
    }
    return discovered;
  }
}
