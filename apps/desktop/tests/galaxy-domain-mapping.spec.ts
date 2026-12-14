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
import {
  parseMarkdownOrTextRule,
  parseMarkdownOrTextSkill,
} from "../src/workspace/galaxy/application/resource-import-parser.js";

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

  it("defaults to Production mode excluding Demo fixtures and preserves Role, per-agent skill bindings, and explicit tool bindings", () => {
    const prodGalaxy = loadAgentGalaxy({
      liveAgents: [
        {
          id: "agent_sec",
          name: "Aegis",
          role: "Security Analyst",
          description: "Audit specialist",
          personality: "Strict",
          conversationalStyle: "Precise",
          systemInstructions: "Verify everything.",
          preferredModel: "gemini-2.5-flash",
          preferredProvider: "gemini",
          associatedSkillIds: ["s_shared"],
          associatedRuleIds: [],
          associatedToolIds: [],
          skillBindings: [
            {
              id: "asb_1",
              agentId: "agent_sec",
              skillId: "s_shared",
              enabled: false,
              priority: 1,
              position: 1,
              createdAt: "2026-12-11T00:00:00.000Z",
              updatedAt: "2026-12-11T00:00:00.000Z",
            },
          ],
          behaviorPreferences: {
            proactiveEngagement: false,
            memoryRetention: true,
            expressiveness: "subtle",
          },
        },
        {
          id: "agent_dev",
          name: "Nova",
          role: "Developer",
          description: "Builder",
          personality: "Pragmatic",
          conversationalStyle: "Concise",
          systemInstructions: "Ship clean code.",
          preferredModel: "gpt-4o",
          preferredProvider: "openai",
          associatedSkillIds: [],
          associatedRuleIds: [],
          associatedToolIds: ["tool_f08"],
          skillBindings: [],
          toolBindings: [
            {
              id: "atb_1",
              agentId: "agent_dev",
              toolId: "tool_f08",
              enabled: true,
              priority: 1,
              confirmationPolicy: "always",
              createdAt: "2026-12-11T00:00:00.000Z",
              updatedAt: "2026-12-11T00:00:00.000Z",
            },
          ],
          behaviorPreferences: {
            proactiveEngagement: true,
            memoryRetention: true,
            expressiveness: "standard",
          },
        },
      ],
      liveSkills: [
        {
          id: "s_shared",
          name: "Threat Modeling",
          category: "Security",
          description: "STRIDE analysis",
          content: "Evaluate threats",
          enabled: true,
        },
      ],
      liveRules: [
        {
          id: "r_global",
          name: "Global Rule",
          content: "Stay accurate",
          scope: "global",
          priority: 1,
          enabled: true,
        },
      ],
      liveTools: [
        {
          id: "tool_f08",
          name: "Memory Recall",
          description: "Recall memories",
          category: "Context",
          permissionLevel: "read-only",
          requiresConfirmation: false,
          enabled: true,
          status: "ready",
          executionSource: "f08-companion",
          handlerAvailable: true,
        },
      ],
    });

    // Production mode by default excludes the 10 Demo Systems
    expect(prodGalaxy.isDemo).toBe(false);
    expect(prodGalaxy.systems).toHaveLength(2);
    expect(prodGalaxy.systems.every((s) => !s.isDemo)).toBe(true);

    const aegisSys = prodGalaxy.systems.find((s) => s.agentId === "agent_sec")!;
    const novaSys = prodGalaxy.systems.find((s) => s.agentId === "agent_dev")!;

    expect(aegisSys.role).toBe("Security Analyst");
    expect(novaSys.role).toBe("Developer");

    // Issue A & B: Aegis has per-agent disabled skill and NO unbound catalog tools leaked
    expect(aegisSys.skillBelt.items).toHaveLength(1);
    expect(aegisSys.skillBelt.items[0]!.enabled).toBe(false);
    expect(aegisSys.resources.tools).toHaveLength(0);
    expect(aegisSys.planets).toHaveLength(0);

    // Issue C: empty associatedSkillIds does NOT auto-bind catalog skills
    expect(novaSys.skillBelt.items).toHaveLength(0);
    expect(novaSys.resources.tools).toHaveLength(1);
    expect(novaSys.resources.tools[0]!.confirmationPolicy).toBe("always");

    // Global rule references shared resourceId across both live systems
    expect(aegisSys.ruleBelt.items.map((r) => r.resourceId)).toEqual([
      "r_global",
    ]);
    expect(novaSys.ruleBelt.items.map((r) => r.resourceId)).toEqual([
      "r_global",
    ]);
  });

  it("parses untrusted Markdown/Text Skills and Rules safely with conflict detection", () => {
    const skill = parseMarkdownOrTextSkill(
      "code-review.md",
      "---\nname: Strict Review\ncategory: QA\ndescription: Checks edge cases\n---\nAlways check null guards.",
    );
    expect(skill.name).toBe("Strict Review");
    expect(skill.category).toBe("QA");
    expect(skill.content).toContain("Always check null guards.");

    const rule = parseMarkdownOrTextRule(
      "security-boundary.md",
      "---\nscope: global\npriority: 2\n---\nNever fabricate outputs.",
      [
        {
          id: "r1",
          name: "security-boundary",
          content: "Existing",
          scope: "global",
          priority: 1,
          enabled: true,
        },
      ],
    );
    expect(rule.scope).toBe("global");
    expect(rule.priority).toBe(2);
    expect(rule.conflicts.length).toBeGreaterThanOrEqual(1);
  });

  it("enforces realistic astronomical Star/Planet/Satellite size ratios and expanded orbital spacing", () => {
    const galaxy = loadAgentGalaxy({ includeDemoSystems: true });
    const sys = galaxy.systems[0]!;
    expect(sys.star.radius).toBeGreaterThanOrEqual(5.0);
    expect(sys.skillBelt.innerRadius).toBeGreaterThanOrEqual(
      sys.star.radius * 2.1,
    );

    const planetRadii = sys.planets.map((p) => p.radius);
    const maxPlanetRadius = Math.max(...planetRadii);
    const minPlanetRadius = Math.min(...planetRadii);
    // Central Star dominates largest planet, and planets vary meaningfully in size
    expect(sys.star.radius).toBeGreaterThan(maxPlanetRadius * 3.5);
    expect(maxPlanetRadius).toBeGreaterThan(minPlanetRadius * 1.4);

    for (const planet of sys.planets) {
      expect(planet.orbit.semiMajorAxis).toBeGreaterThan(
        sys.skillBelt.outerRadius + 3.5,
      );
      expect(planet.orbit.semiMajorAxis).toBeLessThan(sys.ruleBelt.innerRadius);
      for (const sat of planet.tools) {
        expect(sat.radius).toBeLessThan(planet.radius * 0.3);
        expect(sat.orbit.semiMajorAxis).toBeGreaterThanOrEqual(
          planet.radius * 2.7,
        );
      }
    }
    expect(sys.orbit.boundaryRadius).toBeGreaterThan(sys.ruleBelt.outerRadius);
  });
});
