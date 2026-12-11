import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mount, flushPromises, enableAutoUnmount } from "@vue/test-utils";
import { useAppStore } from "@vrm/app-core";
import App from "../src/workspace/App.vue";
import GalaxyView from "../src/workspace/views/GalaxyView.vue";

describe("Agent Galaxy — Unified Workbench UI, Navigation Consolidation & Inspectors", () => {
  enableAutoUnmount(afterEach);

  let store: ReturnType<typeof useAppStore>;

  beforeEach(() => {
    store = useAppStore();
    store.state.isAuthenticated = true;
    store.state.user = {
      id: "usr_galaxy_tester",
      email: "galaxy@example.com",
      status: "active",
      emailVerified: true,
      emailStatusNotice: "VERIFIED",
      displayName: "Architect",
      avatarUrl: null,
      locale: "en-US",
      timezone: "UTC",
      createdAt: new Date().toISOString(),
    };
  });

  it("replaces Agents, Skills, Rules, and Tools in primary navigation with single Agent Galaxy item", async () => {
    store.setTab("chat");
    const wrapper = mount(App);

    expect(wrapper.find("#nav-tab-galaxy").exists()).toBe(true);
    expect(wrapper.find("#nav-tab-galaxy").text()).toContain("Agent Galaxy");
    expect(wrapper.find("#nav-tab-agents").exists()).toBe(false);
    expect(wrapper.find("#nav-tab-skills").exists()).toBe(false);
    expect(wrapper.find("#nav-tab-rules").exists()).toBe(false);
    expect(wrapper.find("#nav-tab-tools").exists()).toBe(false);

    await wrapper.find("#nav-tab-galaxy").trigger("click");
    expect(store.state.currentTab).toBe("galaxy");
    expect(wrapper.find("#agent-galaxy-view").exists()).toBe(true);
  });

  it("displays Production mode by default and reveals 10 Demo Systems only when Demo Mode is toggled ON", async () => {
    const wrapper = mount(GalaxyView);
    await flushPromises();

    // Production mode defaults Demo Mode OFF
    expect(wrapper.find("#galaxy-overview-inspector").exists()).toBe(true);
    expect(wrapper.find("#galaxy-demo-mode-toggle").text()).toContain("OFF");
    expect(wrapper.find("#galaxy-create-agent-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-overview-search").exists()).toBe(true);
    expect(wrapper.find("#galaxy-overview-filter").exists()).toBe(true);
    const prodSystems = Number(wrapper.find("#galaxy-metric-systems").text());
    expect(prodSystems).toBe(store.state.agents.length);
    expect(
      wrapper.find("#galaxy-fallback-system-sys_researcher").exists(),
    ).toBe(false);

    // Toggle Demo Mode ON
    await wrapper.find("#galaxy-demo-mode-toggle").trigger("click");
    await flushPromises();
    expect(wrapper.find("#galaxy-demo-mode-toggle").text()).toContain("ON");
    const totalSystems = Number(wrapper.find("#galaxy-metric-systems").text());
    expect(totalSystems).toBeGreaterThanOrEqual(10);

    // Fallback spatial overview renders all systems including the 10 demo systems
    expect(
      wrapper.find("#galaxy-fallback-system-sys_researcher").exists(),
    ).toBe(true);
    expect(
      wrapper.find("#galaxy-fallback-system-sys_system_architect").exists(),
    ).toBe(true);

    // 1. Click Star System -> Star System Workbench
    await wrapper
      .find("#galaxy-fallback-system-sys_researcher")
      .trigger("click");
    expect(wrapper.find("#galaxy-system-workbench").exists()).toBe(true);
    expect(wrapper.find("#galaxy-system-workbench").text()).toContain(
      "Researcher System",
    );
    expect(wrapper.find("#galaxy-breadcrumb").text()).toContain(
      "Researcher System",
    );

    // 2. Click Central Star -> Agent Profile Inspector (read-only for DEMO)
    await wrapper.find("#galaxy-fallback-star-sys_researcher").trigger("click");
    expect(wrapper.find("#galaxy-profile-inspector").exists()).toBe(true);
    expect(wrapper.find("#galaxy-profile-inspector").text()).toContain(
      "Lyra (DEMO)",
    );
    // Demo star inspector must remain strictly read-only
    expect(wrapper.find("#galaxy-profile-inspector input").exists()).toBe(
      false,
    );
    expect(wrapper.find("#galaxy-profile-inspector textarea").exists()).toBe(
      false,
    );
    expect(wrapper.find("#galaxy-edit-profile-btn").exists()).toBe(false);

    // 3. Click Planet -> Planet (Tool Category) Inspector
    await wrapper
      .find("#galaxy-fallback-planet-planet_sys_researcher_sources")
      .trigger("click");
    expect(wrapper.find("#galaxy-planet-inspector").exists()).toBe(true);
    expect(wrapper.find("#galaxy-planet-inspector").text()).toContain(
      "Sources",
    );

    // 4. Click Satellite -> Tool Inspector (read-only)
    await wrapper
      .find("#galaxy-fallback-sat-sat_sys_researcher_demo_tool_res_doi_verify")
      .trigger("click");
    expect(wrapper.find("#galaxy-tool-inspector").exists()).toBe(true);
    expect(wrapper.find("#galaxy-tool-inspector").text()).toContain(
      "DOI Metadata Check",
    );
    expect(wrapper.find("#galaxy-tool-inspector").text()).toContain(
      "read-only",
    );

    // 5. Click Inner Belt Skill Asteroid -> Skill Inspector
    await wrapper
      .find("#galaxy-fallback-skill-demo_skill_res_lit_review")
      .trigger("click");
    expect(wrapper.find("#galaxy-skill-inspector").exists()).toBe(true);
    expect(wrapper.find("#galaxy-skill-inspector").text()).toContain(
      "Systematic Literature Sweep",
    );

    // 6. Click Outer Belt Rule Asteroid -> Rule Inspector (Global vs Agent)
    await wrapper
      .find("#galaxy-fallback-rule-demo_rule_global_read_only_boundary")
      .trigger("click");
    expect(wrapper.find("#galaxy-rule-inspector").exists()).toBe(true);
    expect(wrapper.find("#galaxy-rule-inspector").text()).toContain(
      "GLOBAL RULE",
    );

    await wrapper
      .find("#galaxy-fallback-rule-demo_rule_res_primary_sources")
      .trigger("click");
    expect(wrapper.find("#galaxy-rule-inspector").text()).toContain(
      "AGENT RULE",
    );

    // 7. Collapse and expand Inspector without losing selection state
    await wrapper.find("#galaxy-inspector-toggle-btn").trigger("click");
    expect(wrapper.find("#galaxy-inspector-panel").exists()).toBe(false);
    expect(wrapper.find("#galaxy-canvas-container").exists()).toBe(true);

    await wrapper.find("#galaxy-inspector-toggle-btn").trigger("click");
    expect(wrapper.find("#galaxy-inspector-panel").exists()).toBe(true);
    expect(wrapper.find("#galaxy-rule-inspector").exists()).toBe(true);
  });

  it("supports simulation controls, Andromeda layer toggles, and strictly omits forbidden HUD/Demo actions", async () => {
    const wrapper = mount(GalaxyView);
    await flushPromises();
    await wrapper.find("#galaxy-demo-mode-toggle").trigger("click");
    await flushPromises();

    expect(wrapper.find("#galaxy-sim-controls").exists()).toBe(true);
    expect(wrapper.find("#galaxy-fit-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-labels-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-quality-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-pause-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-speed-0\\.25").exists()).toBe(true);
    expect(wrapper.find("#galaxy-reset-sim-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-rotation-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-arms-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-nebula-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-starfield-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-sys-orbits-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-orbits-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-belts-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-reset-camera-btn").exists()).toBe(true);

    // Scoped Local HUD check: selecting a system removes Overview-only layer controls and reveals Return to Galaxy
    await wrapper
      .find("#galaxy-fallback-system-sys_developer")
      .trigger("click");
    expect(wrapper.find("#galaxy-return-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-fit-btn").exists()).toBe(false);
    expect(wrapper.find("#galaxy-toggle-rotation-btn").exists()).toBe(false);
    expect(wrapper.find("#galaxy-toggle-arms-btn").exists()).toBe(false);
    expect(wrapper.find("#galaxy-toggle-orbits-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-belts-btn").exists()).toBe(true);

    await wrapper.find("#galaxy-return-btn").trigger("click");
    expect(wrapper.find("#galaxy-fit-btn").exists()).toBe(true);

    // Honest telemetry card checks
    await wrapper.find("#galaxy-perf-toggle-btn").trigger("click");
    expect(wrapper.find("#galaxy-perf-card").text()).toContain("Unavailable");

    // Forbidden UI actions must not exist
    const text = wrapper.text();
    expect(text).not.toContain("+ New Skill");
    expect(text).not.toContain("+ New Rule");
    expect(text).not.toContain("Create Star System");
    expect(text).not.toContain("Delete Star System");
    expect(text).not.toContain("Upload Skill");
    expect(text).not.toContain("Execute Tool");
  });

  it("dynamically reflects added/removed Skills in live agent system without duplicate asteroids", async () => {
    const wrapper = mount(GalaxyView);
    await flushPromises();
    const liveSysId = `live_${store.state.agents[0]!.id}`;

    await wrapper.find(`#galaxy-fallback-system-${liveSysId}`).trigger("click");
    const beforeCount = store.state.agents[0]!.associatedSkillIds.length;
    expect(wrapper.findAll("[id^='galaxy-fallback-skill-']").length).toBe(
      beforeCount,
    );

    // Add new skill & associate with live agent
    store.state.skills.push({
      id: "skill_dynamic_sync_test",
      name: "Dynamic Sync Skill",
      category: "Test",
      description: "Verifies reactive asteroid addition",
      content: "Test dynamic sync",
      enabled: true,
    });
    store.state.agents[0]!.associatedSkillIds.push("skill_dynamic_sync_test");
    await wrapper.vm.$nextTick();

    expect(
      wrapper.find("#galaxy-fallback-skill-skill_dynamic_sync_test").exists(),
    ).toBe(true);
    expect(wrapper.findAll("[id^='galaxy-fallback-skill-']").length).toBe(
      beforeCount + 1,
    );
  });

  it("opens Agent Creation Workbench modal, previews Effective Config, and separates Focused Agent from Active Default Agent", async () => {
    const secondAgent = {
      ...store.state.agents[0]!,
      id: "agent_second_focus",
      name: "Vega Focused",
      role: "Security Analyst",
      isActive: false,
      associatedSkillIds: [],
      associatedToolIds: [],
      skillBindings: [],
      toolBindings: [],
    };
    store.state.agents.push(secondAgent);
    const originalActive = store.state.activeAgentId;

    const wrapper = mount(GalaxyView);
    await flushPromises();

    // Open Create Agent Modal
    await wrapper.find("#galaxy-create-agent-btn").trigger("click");
    expect(wrapper.find("#agent-creation-workbench").exists()).toBe(true);
    await wrapper.find("#close-create-agent-btn").trigger("click");
    expect(wrapper.find("#agent-creation-workbench").exists()).toBe(false);

    // Search filters live systems
    await wrapper.find("#galaxy-overview-search").setValue("Vega Focused");
    expect(wrapper.find("#galaxy-dir-live_agent_second_focus").exists()).toBe(
      true,
    );

    // Focus second Star System without switching Active Default Agent
    await wrapper.find("#galaxy-dir-live_agent_second_focus").trigger("click");
    await flushPromises();
    expect(store.state.focusedAgentId).toBe("agent_second_focus");
    expect(store.state.activeAgentId).toBe(originalActive);

    // Open Config tab (Effective Config Preview) & Profile edit button
    await wrapper.find("#workbench-tab-effective").trigger("click");
    expect(wrapper.find("#galaxy-effective-config").exists()).toBe(true);
    expect(wrapper.find("#galaxy-effective-config").text()).toContain(
      "Vega Focused",
    );

    await wrapper.find("#workbench-tab-profile").trigger("click");
    expect(wrapper.find("#galaxy-start-chat-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-edit-profile-btn").exists()).toBe(true);
  });
});
