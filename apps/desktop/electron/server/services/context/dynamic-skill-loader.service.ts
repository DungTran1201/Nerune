import type {
  AgentProfile,
  ContextPlan,
  SkillItem,
  SkillLoadPolicy,
  SkillManifest,
  SkillMetadata,
  SkillSectionKind,
  SkillSections,
} from "@vrm/platform-contracts";
import { estimateTokens } from "@vrm/shared";
import type { CompanionRepository } from "../../companion-repository.js";

export interface SkillFrontmatterMeta {
  tags?: string[];
  dependencies?: string[];
  requiredTools?: string[];
  loadPolicy?: SkillLoadPolicy;
  version?: string;
}

export interface DynamicSkillLoadResult {
  availableMetadata: SkillMetadata[];
  manifests: SkillManifest[];
  loadedSkills: SkillItem[];
  requiredTools: string[];
  duplicateLoadCount: number;
  failedLoadCount: number;
  missingSkills: string[];
  totalTokensEst: number;
}

const SECTION_HEADING_MAP: Array<{ kind: SkillSectionKind; re: RegExp }> = [
  { kind: "overview", re: /^#{1,3}\s*(overview|summary|intro|giới\s+thiệu)/i },
  {
    kind: "core_instructions",
    re: /^#{1,3}\s*(core\s*instructions?|instructions?|guidelines?|chỉ\s+dẫn|quy\s+tắc)/i,
  },
  { kind: "workflow", re: /^#{1,3}\s*(workflow|steps|process|quy\s+trình)/i },
  { kind: "examples", re: /^#{1,3}\s*(examples?|ví\s+dụ)/i },
  {
    kind: "references",
    re: /^#{1,3}\s*(references?|docs|tài\s+liệu\s+tham\s+khảo)/i,
  },
];

/**
 * Extracts lightweight metadata directives (deps, tools, tags, policy, version)
 * from optional HTML/YAML-style header lines without requiring external YAML parsers.
 */
export function parseSkillDirectives(content: string): SkillFrontmatterMeta {
  const meta: SkillFrontmatterMeta = {};
  const lines = content.split(/\r?\n/).slice(0, 16);
  for (const line of lines) {
    const m = line.match(
      /^(?:<!--\s*)?(?:@|)?(dependencies|requiredTools|tags|loadPolicy|version)\s*:\s*(.+?)(?:\s*-->)?$/i,
    );
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const val = m[2]!.trim();
    const list = val
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (key === "dependencies") meta.dependencies = list;
    else if (key === "requiredtools") meta.requiredTools = list;
    else if (key === "tags") meta.tags = list;
    else if (
      key === "loadpolicy" &&
      (val === "on_demand" || val === "always" || val === "core_only")
    ) {
      meta.loadPolicy = val;
    } else if (key === "version") meta.version = val;
  }
  return meta;
}

/**
 * Splits Skill content into independently loadable sections:
 * Overview, Core Instructions, Workflow, Examples, References.
 */
export function parseSkillSections(content: string): SkillSections {
  const buckets: Record<SkillSectionKind, string[]> = {
    overview: [],
    core_instructions: [],
    workflow: [],
    examples: [],
    references: [],
  };
  let current: SkillSectionKind = "core_instructions";

  for (const line of content.split(/\r?\n/)) {
    const matched = SECTION_HEADING_MAP.find((h) => h.re.test(line.trim()));
    if (matched) {
      current = matched.kind;
      continue;
    }
    buckets[current].push(line);
  }

  const joinClean = (arr: string[]) => arr.join("\n").trim();
  const core = joinClean(buckets.core_instructions);
  const overview = joinClean(buckets.overview);
  const workflow = joinClean(buckets.workflow);
  const examples = joinClean(buckets.examples);
  const references = joinClean(buckets.references);

  return {
    ...(overview ? { overview } : {}),
    coreInstructions: core || overview || content.trim(),
    ...(workflow ? { workflow } : {}),
    ...(examples ? { examples } : {}),
    ...(references ? { references } : {}),
  };
}

export interface DiscoveredSkillsBundle {
  metadataList: SkillMetadata[];
  rawById: Map<
    string,
    { skill: SkillItem; effectiveContent: string; priority: number }
  >;
}

/**
 * Manages the 3-stage Skill lifecycle: Available -> Selected -> Loaded,
 * with dependency topological resolution, deduplication, loadPolicy enforcement,
 * and cross-skill section budgeting.
 */
export class DynamicSkillLoaderService {
  public discoverAvailableSkills(
    companionRepo: CompanionRepository,
    userId: string,
    agent: AgentProfile,
  ): DiscoveredSkillsBundle {
    const bindings =
      agent.skillBindings && agent.skillBindings.length > 0
        ? agent.skillBindings
        : companionRepo.listAgentSkillBindings(userId, agent.id);
    if (bindings.length === 0) {
      return { metadataList: [], rawById: new Map() };
    }

    const skillsById = new Map(
      companionRepo.listSkills(userId).map((s) => [s.id, s]),
    );
    const orderedBindings = [...bindings].sort(
      (a, b) => a.priority - b.priority || a.position - b.position,
    );

    const metadataList: SkillMetadata[] = [];
    const rawById = new Map<
      string,
      { skill: SkillItem; effectiveContent: string; priority: number }
    >();

    for (const binding of orderedBindings) {
      if (!binding.enabled) continue;
      const skill = skillsById.get(binding.skillId);
      if (
        !skill ||
        !skill.enabled ||
        skill.globalLibraryStatus === "archived"
      ) {
        continue;
      }
      const effectiveContent = binding.instructionOverride?.trim()
        ? binding.instructionOverride
        : skill.content;
      // Fast header-only directive scan (first 16 lines) and lightweight O(1) length-based token estimate
      const directives = parseSkillDirectives(effectiveContent);
      const tokensEst = Math.max(1, Math.ceil(effectiveContent.length / 4));

      metadataList.push({
        id: skill.id,
        name: skill.name,
        category: skill.category,
        description: skill.description || "",
        scope: skill.globalLibraryStatus ? "global" : "agent",
        priority: binding.priority,
        contentTokensEst: tokensEst,
        tags: directives.tags,
        loadPolicy: directives.loadPolicy || "on_demand",
        version: directives.version || "1.0",
        dependencies: directives.dependencies || [],
        requiredTools: directives.requiredTools || [],
        estimatedTokenBudget: tokensEst,
      });

      rawById.set(skill.id, {
        skill: { ...skill, content: effectiveContent },
        effectiveContent,
        priority: binding.priority,
      });
    }

    return { metadataList, rawById };
  }

  public loadSelectedSkills(
    companionRepo: CompanionRepository,
    userId: string,
    agent: AgentProfile,
    plan: ContextPlan,
    preDiscovered?: DiscoveredSkillsBundle,
  ): DynamicSkillLoadResult {
    const { metadataList, rawById } =
      preDiscovered ||
      this.discoverAvailableSkills(companionRepo, userId, agent);

    const metaById = new Map(metadataList.map((m) => [m.id, m]));
    const metaByName = new Map(
      metadataList.map((m) => [m.name.toLowerCase(), m]),
    );

    // Honor loadPolicy: "always" skills are included alongside requested keys unless budget excludes them
    const alwaysIds = metadataList
      .filter((m) => m.loadPolicy === "always")
      .map((m) => m.id);

    // If plan.skillIds is undefined, preserve legacy behavior (load all available)
    const requestedKeys =
      plan.skillIds !== undefined
        ? [...alwaysIds, ...plan.skillIds]
        : metadataList.map((m) => m.id);

    const orderedIds: string[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const missingSkills: string[] = [];
    let duplicateLoadCount = 0;
    let failedLoadCount = 0;

    const visit = (key: string, isExplicitRequest: boolean) => {
      const meta = metaById.get(key) || metaByName.get(key.toLowerCase());
      if (!meta) {
        failedLoadCount++;
        missingSkills.push(key);
        return;
      }
      if (visited.has(meta.id)) {
        if (isExplicitRequest) duplicateLoadCount++;
        return;
      }
      if (visiting.has(meta.id)) {
        // Cycle guard
        return;
      }
      visiting.add(meta.id);
      for (const dep of meta.dependencies || []) {
        visit(dep, false);
      }
      visiting.delete(meta.id);
      visited.add(meta.id);
      orderedIds.push(meta.id);
    };

    for (const key of requestedKeys) {
      visit(key, true);
    }

    const desiredSections: SkillSectionKind[] = plan.includeSkillSections || [
      "overview",
      "core_instructions",
    ];
    const maxCapTokens = plan.maxCapabilityTokens ?? 4096;

    const manifests: SkillManifest[] = [];
    const loadedSkills: SkillItem[] = [];
    const requiredTools = new Set<string>();
    let totalTokensEst = 0;

    for (const id of orderedIds) {
      const meta = metaById.get(id)!;
      const raw = rawById.get(id)!;
      const sections = parseSkillSections(raw.effectiveContent);

      const loadedSections: SkillSectionKind[] = [];
      const assembledParts: string[] = [];

      // Always prioritize core_instructions first, then overview, then optional sections
      const priorityOrder: SkillSectionKind[] = [
        "core_instructions",
        "overview",
        "workflow",
        "examples",
        "references",
      ];

      const effectiveDesiredSections: SkillSectionKind[] =
        meta.loadPolicy === "core_only" && !plan.includeSkillSections
          ? ["core_instructions"]
          : desiredSections;

      for (const secKind of priorityOrder) {
        if (
          secKind !== "core_instructions" &&
          !effectiveDesiredSections.includes(secKind)
        ) {
          continue;
        }
        const text =
          secKind === "core_instructions"
            ? sections.coreInstructions
            : secKind === "overview"
              ? sections.overview
              : secKind === "workflow"
                ? sections.workflow
                : secKind === "examples"
                  ? sections.examples
                  : sections.references;
        if (!text) continue;

        const secTokens = estimateTokens(text);
        if (
          (loadedSkills.length > 0 || loadedSections.length > 0) &&
          totalTokensEst + secTokens > maxCapTokens
        ) {
          continue;
        }
        assembledParts.push(text);
        loadedSections.push(secKind);
        totalTokensEst += secTokens;
      }

      if (loadedSections.length === 0) {
        continue;
      }

      const finalContent = assembledParts.join("\n\n");
      for (const reqTool of meta.requiredTools || []) {
        requiredTools.add(reqTool);
      }

      manifests.push({
        metadata: {
          ...meta,
          contentTokensEst: estimateTokens(finalContent),
        },
        state: "loaded",
        loadedSections,
        sections,
        content: finalContent,
        contentLoaded: true,
      });

      loadedSkills.push({
        ...raw.skill,
        content: finalContent,
      });
    }

    return {
      availableMetadata: metadataList,
      manifests,
      loadedSkills,
      requiredTools: [...requiredTools],
      duplicateLoadCount,
      failedLoadCount,
      missingSkills,
      totalTokensEst,
    };
  }
}
