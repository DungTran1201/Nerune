import type {
  AgentProfile,
  ContextPlan,
  SkillItem,
  SkillManifest,
} from "@vrm/platform-contracts";
import { estimateTokens } from "@vrm/shared";
import type { CompanionRepository } from "../../companion-repository.js";

/**
 * Resolves agent skills into SkillManifests, separating lightweight
 * SkillMetadata from SkillContent so future phases can load content on demand.
 */
export function buildSkillManifests(
  companionRepo: CompanionRepository,
  userId: string,
  agent: AgentProfile,
  plan?: ContextPlan,
): { manifests: SkillManifest[]; legacySkills: SkillItem[] } {
  const bindings =
    agent.skillBindings && agent.skillBindings.length > 0
      ? agent.skillBindings
      : companionRepo.listAgentSkillBindings(userId, agent.id);
  if (bindings.length === 0) {
    return { manifests: [], legacySkills: [] };
  }

  const skillsById = new Map(
    companionRepo.listSkills(userId).map((s) => [s.id, s]),
  );
  const orderedBindings = [...bindings].sort(
    (a, b) => a.priority - b.priority || a.position - b.position,
  );
  const allowedIds =
    plan?.skillIds !== undefined ? new Set(plan.skillIds) : null;

  const manifests: SkillManifest[] = [];
  const legacySkills: SkillItem[] = [];

  for (const binding of orderedBindings) {
    if (!binding.enabled) continue;
    const skill = skillsById.get(binding.skillId);
    if (!skill || !skill.enabled || skill.globalLibraryStatus === "archived") {
      continue;
    }
    if (
      allowedIds &&
      !allowedIds.has(skill.id) &&
      !allowedIds.has(skill.name)
    ) {
      continue;
    }

    const effectiveContent = binding.instructionOverride?.trim()
      ? binding.instructionOverride
      : skill.content;

    manifests.push({
      metadata: {
        id: skill.id,
        name: skill.name,
        category: skill.category,
        description: skill.description || "",
        scope: skill.globalLibraryStatus ? "global" : "agent",
        priority: binding.priority,
        contentTokensEst: estimateTokens(effectiveContent),
      },
      state: "loaded",
      loadedSections: ["core_instructions"],
      content: effectiveContent,
      contentLoaded: true,
    });

    legacySkills.push({
      ...skill,
      content: effectiveContent,
    });
  }

  return { manifests, legacySkills };
}
