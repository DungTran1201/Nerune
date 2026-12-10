import {
  validateGalaxyLayoutUniqueness,
  validateStarSystemClearance,
  type GalaxyDefinition,
  type StarSystemDefinition,
} from "../domain/star-system-model.js";
import { mapBundleToStarSystem } from "../application/agent-resource-mapper.js";
import { DEMO_STAR_SYSTEM_ENTRIES } from "./demo-star-systems.js";

/**
 * Builds the deterministic 10-system Demo Galaxy (all clearly marked DEMO).
 */
export function buildDemoGalaxy(): GalaxyDefinition {
  const total = DEMO_STAR_SYSTEM_ENTRIES.length;
  const systems: StarSystemDefinition[] = DEMO_STAR_SYSTEM_ENTRIES.map(
    (entry, index) =>
      mapBundleToStarSystem({
        bundle: entry.bundle,
        blueprint: entry.blueprint,
        galaxyIndex: index,
        totalSystems: total,
      }),
  );

  for (const sys of systems) {
    const issues = validateStarSystemClearance(sys);
    if (issues.length > 0) {
      throw new Error(
        `Demo StarSystem "${sys.id}" failed spatial validation: ${issues.map((i) => i.message).join("; ")}`,
      );
    }
  }

  const duplicates = validateGalaxyLayoutUniqueness(systems);
  if (duplicates.length > 0) {
    throw new Error(
      `Demo Galaxy layout uniqueness violation: ${duplicates.join("; ")}`,
    );
  }

  return {
    id: "solaris_agent_galaxy_demo",
    name: "SOLARIS — Agent Galaxy",
    isDemo: true,
    systems,
  };
}
