import { describe, it, expect } from "vitest";
import { SOLARIS_ALL_TOOL_DEFINITIONS } from "@vrm/shared";
import {
  validateGalaxyLayoutUniqueness,
  validateGalaxySpatialDistribution,
  validateStarSystemClearance,
} from "../src/workspace/galaxy/domain/star-system-model.js";
import { buildDemoGalaxy } from "../src/workspace/galaxy/catalog/demo-galaxy.js";
import { loadAgentGalaxy } from "../src/workspace/galaxy/application/galaxy-fixture-loader.js";
import {
  adaptF08ToolToGalaxy,
  adaptF13SolarisToolToGalaxy,
  buildLiveAgentBundle,
} from "../src/workspace/galaxy/application/agent-resource-mapper.js";
import { computeGalaxyOverviewMetrics } from "../src/workspace/galaxy/application/galaxy-service.js";

describe("Agent Galaxy — Domain Model, Resource Mapping & 10 Star System Fixtures", () => {
  it("builds at least 10 distinct DEMO Star Systems with valid astronomical containment", () => {
    const galaxy = buildDemoGalaxy();
    expect(galaxy.isDemo).toBe(true);
    expect(galaxy.systems.length).toBeGreaterThanOrEqual(10);

    const systemNames = galaxy.systems.map((s) => s.name);
    expect(systemNames).toEqual(
      expect.arrayContaining([
        "Researcher System",
        "Developer System",
        "Data Engineer System",
        "AI Engineer System",
        "Security Analyst System",
        "DevOps Engineer System",
        "Business Analyst System",
        "QA Engineer System",
        "Technical Writer System",
        "System Architect System",
      ]),
    );

    for (const sys of galaxy.systems) {
      expect(sys.isDemo).toBe(true);
      expect(sys.star.isDemo).toBe(true);
      expect(sys.star.profile.id).toBe(sys.agentId);
      expect(sys.planets.length).toBeGreaterThanOrEqual(3);
      expect(sys.skillBelt.items.length).toBeGreaterThan(0);
      expect(sys.ruleBelt.items.length).toBeGreaterThan(0);

      const issues = validateStarSystemClearance(sys);
      expect(issues).toEqual([]);
    }
  });

  it("ensures every Star System has a unique layoutSignature (no clones)", () => {
    const galaxy = buildDemoGalaxy();
    const duplicates = validateGalaxyLayoutUniqueness(galaxy.systems);
    expect(duplicates).toEqual([]);

    const planetCounts = new Set(galaxy.systems.map((s) => s.planets.length));
    expect(planetCounts.size).toBeGreaterThanOrEqual(3);

    const skillPatterns = new Set(
      galaxy.systems.map((s) => s.skillBelt.layoutPattern),
    );
    expect(skillPatterns.size).toBeGreaterThanOrEqual(3);
  });

  it("distinguishes Global Rules from Agent-Specific Rules and avoids duplicate bindings", () => {
    const galaxy = buildDemoGalaxy();
    for (const sys of galaxy.systems) {
      const globalRules = sys.ruleBelt.items.filter(
        (r) => r.scope === "global",
      );
      const agentRules = sys.ruleBelt.items.filter((r) => r.scope === "agent");

      expect(globalRules.length).toBeGreaterThanOrEqual(1);
      expect(agentRules.length).toBeGreaterThanOrEqual(1);

      for (const ar of agentRules) {
        expect(ar.applicableAgentId).toBe(sys.agentId);
      }
      for (const gr of globalRules) {
        expect(gr.applicableAgentId).toBeUndefined();
      }

      // No duplicate IDs across tools, skills, or rules
      const skillIds = sys.skillBelt.items.map((i) => i.resourceId);
      expect(new Set(skillIds).size).toBe(skillIds.length);

      const ruleIds = sys.ruleBelt.items.map((i) => i.resourceId);
      expect(new Set(ruleIds).size).toBe(ruleIds.length);

      const satToolIds = sys.planets.flatMap((p) =>
        p.tools.map((t) => t.toolId),
      );
      expect(new Set(satToolIds).size).toBe(satToolIds.length);
    }
  });

  it("keeps F08 and F13 SOLARIS tool subsystems separated via read-only adapters", () => {
    const agent = {
      id: "agent_test",
      name: "Test Companion",
      description: "Test",
      personality: "Calm",
      conversationalStyle: "Direct",
      systemInstructions: "Test",
      preferredModel: "gemini-2.5-flash",
      preferredProvider: "gemini" as const,
      associatedSkillIds: ["s1"],
      associatedRuleIds: ["r1"],
      associatedToolIds: ["tool_f08_1"],
      behaviorPreferences: {
        proactiveEngagement: true,
        memoryRetention: true,
        expressiveness: "standard" as const,
      },
    };

    const f08Adapted = adaptF08ToolToGalaxy(
      {
        id: "tool_f08_1",
        name: "Stage Expression",
        description: "Test",
        category: "Presentation",
        permissionLevel: "user-action",
        requiresConfirmation: false,
        enabled: true,
        status: "ready",
      },
      agent,
    );
    expect(f08Adapted.source).toBe("f08-companion");
    expect(f08Adapted.agentAuthorized).toBe(true);

    const solarisSample = SOLARIS_ALL_TOOL_DEFINITIONS[0]!;
    const f13Adapted = adaptF13SolarisToolToGalaxy(solarisSample, agent);
    expect(f13Adapted.source).toBe("f13-solaris");
    // F13 SOLARIS tools must never be auto-authorized for agent execution
    expect(f13Adapted.agentAuthorized).toBe(false);

    const bundle = buildLiveAgentBundle({
      agent,
      skills: [
        {
          id: "s1",
          name: "Skill 1",
          category: "General",
          description: "Desc",
          content: "Do something",
          enabled: true,
        },
      ],
      rules: [
        {
          id: "r_global",
          name: "Global Rule",
          content: "All agents obey",
          scope: "global",
          priority: 1,
          enabled: true,
        },
        {
          id: "r_other_agent",
          name: "Other Agent Rule",
          content: "Only another agent",
          scope: "agent",
          applicableAgentId: "someone_else",
          priority: 2,
          enabled: true,
        },
      ],
      tools: [f08Adapted],
      solarisTools: [solarisSample],
    });

    // Global rule included; unrelated agent-specific rule excluded
    expect(bundle.rules.map((r) => r.id)).toEqual(["r_global"]);
  });

  it("computes live galaxy overview metrics without hardcoded values", () => {
    const galaxy = loadAgentGalaxy({ includeDemoSystems: true });
    const metrics = computeGalaxyOverviewMetrics(galaxy);

    expect(metrics.totalSystems).toBe(10);
    expect(metrics.totalAgents).toBe(10);
    expect(metrics.demoSystems).toBe(10);
    expect(metrics.liveSystems).toBe(0);
    expect(metrics.totalPlanets).toBeGreaterThanOrEqual(30);
    expect(metrics.totalTools).toBeGreaterThanOrEqual(90);
    expect(metrics.totalSkills).toBeGreaterThanOrEqual(40);
    expect(metrics.totalRules).toBeGreaterThanOrEqual(50);
  });

  it("distributes all 11 Star Systems across Andromeda spiral arms with safe spacing and differential omega", () => {
    const galaxy = loadAgentGalaxy({
      includeDemoSystems: true,
      liveAgents: [
        {
          id: "agent_aiko",
          name: "Aiko",
          description: "Personal companion",
          personality: "Warm",
          conversationalStyle: "Natural",
          systemInstructions: "Help",
          preferredModel: "gemini-2.5-flash",
          preferredProvider: "gemini",
          associatedSkillIds: [],
          associatedRuleIds: [],
          associatedToolIds: [],
          behaviorPreferences: {
            proactiveEngagement: true,
            memoryRetention: true,
            expressiveness: "standard",
          },
        },
      ],
    });

    expect(galaxy.systems).toHaveLength(11);
    const spatial = validateGalaxySpatialDistribution(galaxy);
    expect(spatial.spacingIssues).toEqual([]);
    expect(spatial.outOfBoundsSystems).toEqual([]);

    // Verify inner systems have higher differential angular velocity than outer systems
    const sortedByRadius = [...galaxy.systems].sort(
      (a, b) =>
        a.orbit.placement.galacticRadius - b.orbit.placement.galacticRadius,
    );
    const inner = sortedByRadius[0]!;
    const outer = sortedByRadius[sortedByRadius.length - 1]!;
    expect(inner.orbit.placement.galacticRadius).toBeLessThan(
      outer.orbit.placement.galacticRadius,
    );
    expect(inner.orbit.placement.angularVelocity).toBeGreaterThan(
      outer.orbit.placement.angularVelocity,
    );
  });
});
