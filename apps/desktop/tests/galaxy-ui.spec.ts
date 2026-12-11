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

  it("renders minimal transparent Overview (Search + Filter beside, Star Systems list, New Star System at bottom-right) without Demo or redundant legend/metrics", async () => {
    const wrapper = mount(GalaxyView);
    await flushPromises();

    // Brand header renders "Galaxy" without SOLARIS or Galaxy Overview
    expect(wrapper.find("#galaxy-crumb-overview").text()).toBe("Galaxy");
    expect(wrapper.text()).not.toContain("SOLARIS");
    expect(wrapper.text()).not.toContain("Galaxy Overview");

    // Minimal Overview panel exists without Demo, intro, metrics grid, or color legend
    expect(wrapper.find("#galaxy-overview-inspector").exists()).toBe(true);
    expect(wrapper.find("#galaxy-overview-search").exists()).toBe(true);
    expect(wrapper.find("#galaxy-overview-filter").exists()).toBe(true);
    expect(wrapper.find("#galaxy-new-star-system-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-new-star-system-btn").text()).toContain(
      "New Star System",
    );

    expect(wrapper.find("#galaxy-demo-mode-toggle").exists()).toBe(false);
    expect(wrapper.find("#galaxy-create-agent-btn").exists()).toBe(false);
    expect(wrapper.find("#galaxy-metric-systems").exists()).toBe(false);
    expect(wrapper.find("#galaxy-system-select").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("Andromeda Agent Galaxy");
    expect(wrapper.text()).not.toContain("SOLARIS OBSERVATORY");
    expect(wrapper.text()).not.toContain("Central Star = Agent Profile");
    expect(
      wrapper.find("#galaxy-fallback-system-sys_researcher").exists(),
    ).toBe(false);
    expect(wrapper.find("[id^='galaxy-dir-chat-']").exists()).toBe(false);

    // Click "+ New Star System" -> opens creation modal
    await wrapper.find("#galaxy-new-star-system-btn").trigger("click");
    expect(wrapper.find("#agent-creation-workbench").exists()).toBe(true);
    await wrapper.find("#close-create-agent-btn").trigger("click");
    expect(wrapper.find("#agent-creation-workbench").exists()).toBe(false);
  });

  it("removes legacy Star System sidebar, renders bottom-right quarter-circle radial menu with 5 fan actions, and focuses star on Profile", async () => {
    const liveAgent = store.state.agents[0]!;
    const liveSysId = `live_${liveAgent.id}`;
    const wrapper = mount(GalaxyView);
    await flushPromises();

    // Enter Star System focus
    await wrapper.find(`#galaxy-dir-${liveSysId}`).trigger("click");
    await flushPromises();

    // Breadcrumb shows Galaxy > <AgentName> (without "System")
    expect(wrapper.find("#galaxy-crumb-system").text()).toBe(liveAgent.name);

    // Legacy right sidebar must be gone when initially entering Star System
    expect(wrapper.find("#galaxy-inspector-panel").exists()).toBe(false);
    expect(wrapper.find("#galaxy-system-workbench").exists()).toBe(false);

    // Bottom-right quarter-circle radial trigger is visible
    const trigger = wrapper.find("#galaxy-radial-trigger");
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes("aria-expanded")).toBe("false");

    // Click trigger -> fans out 5 actions: Profile, Tools, Skills, Rules, Config
    await trigger.trigger("click");
    expect(
      wrapper.find("#galaxy-radial-trigger").attributes("aria-expanded"),
    ).toBe("true");
    expect(wrapper.find("#radial-action-profile").text()).toContain("Profile");
    expect(wrapper.find("#radial-action-tools").text()).toContain("Tools");
    expect(wrapper.find("#radial-action-skills").text()).toContain("Skills");
    expect(wrapper.find("#radial-action-rules").text()).toContain("Rules");
    expect(wrapper.find("#radial-action-effective").text()).toContain("Config");

    // Click Profile -> opens compact Column 2 right drawer, Expand opens Column 1 (Instructions & Personality)
    await wrapper.find("#radial-action-profile").trigger("click");
    expect(wrapper.find("#galaxy-inspector-panel").classes()).toContain(
      "in-star-system",
    );
    expect(wrapper.find("#galaxy-inspector-panel").classes()).not.toContain(
      "detail-expanded",
    );
    expect(wrapper.find("#galaxy-profile-inspector").exists()).toBe(true);
    expect(wrapper.find("#galaxy-profile-inspector").text()).toContain(
      liveAgent.name,
    );
    expect(wrapper.find("#galaxy-profile-inspector").text()).not.toContain(
      "Spectral Class",
    );
    expect(wrapper.find("#galaxy-start-chat-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-edit-profile-btn").exists()).toBe(true);

    await wrapper.find("#profile-expand-btn").trigger("click");
    expect(wrapper.find("#galaxy-inspector-panel").classes()).toContain(
      "detail-expanded",
    );
    expect(wrapper.find("#galaxy-profile-inspector").text()).toContain(
      "System Instructions",
    );

    // Click Tools -> shows separated List View first without ToolInspector, then Detail View + Expand
    await wrapper.find("#radial-action-tools").trigger("click");
    expect(wrapper.find("#galaxy-inspector-panel").classes()).not.toContain(
      "detail-expanded",
    );
    expect(wrapper.find("#galaxy-system-workbench").exists()).toBe(true);
    expect(wrapper.find("#workbench-tab-overview").exists()).toBe(false);
    expect(wrapper.find("#workbench-tools-search").exists()).toBe(true);
    expect(wrapper.find("#galaxy-tool-inspector").exists()).toBe(false);

    const firstToolBtn = wrapper.find("[id^='workbench-sat-']");
    if (firstToolBtn.exists()) {
      expect(
        wrapper
          .find(
            ".resource-card-row [id^='workbench-tool-switch-'][role='switch']",
          )
          .exists(),
      ).toBe(true);
      expect(
        wrapper
          .find(".resource-card-row [id^='workbench-tool-remove-']")
          .exists(),
      ).toBe(true);
      await firstToolBtn.trigger("click");
      expect(wrapper.find("#workbench-tools-search").exists()).toBe(false);
      expect(wrapper.find("#galaxy-tool-inspector").exists()).toBe(true);
      await wrapper.find("#tool-expand-btn").trigger("click");
      expect(wrapper.find("#galaxy-inspector-panel").classes()).toContain(
        "detail-expanded",
      );
    }

    // Click Skills -> List View separated from Skill Detail View & Expand
    await wrapper.find("#radial-action-skills").trigger("click");
    expect(wrapper.find("#workbench-skills-search").exists()).toBe(true);
    expect(wrapper.find("#galaxy-skill-inspector").exists()).toBe(false);
    const firstSkillBtn = wrapper.find("[id^='workbench-skill-']");
    if (firstSkillBtn.exists()) {
      expect(
        wrapper
          .find(
            ".resource-card-row [id^='workbench-skill-switch-'][role='switch']",
          )
          .exists(),
      ).toBe(true);
      expect(
        wrapper
          .find(".resource-card-row [id^='workbench-skill-remove-']")
          .exists(),
      ).toBe(true);
      await firstSkillBtn.trigger("click");
      expect(wrapper.find("#workbench-skills-search").exists()).toBe(false);
      expect(wrapper.find("#galaxy-skill-inspector").exists()).toBe(true);
      await wrapper.find("#skill-expand-btn").trigger("click");
      expect(wrapper.find("#galaxy-inspector-panel").classes()).toContain(
        "detail-expanded",
      );
      expect(wrapper.find("#galaxy-skill-inspector").text()).toContain(
        "Skill Content",
      );
    }

    // Click Rules -> List View separated from Rule Detail View & Expand
    await wrapper.find("#radial-action-rules").trigger("click");
    expect(wrapper.find("#workbench-rules-search").exists()).toBe(true);
    expect(wrapper.find("#galaxy-rule-inspector").exists()).toBe(false);
    const firstRuleBtn = wrapper.find("[id^='workbench-rule-']");
    if (firstRuleBtn.exists()) {
      expect(
        wrapper
          .find(
            ".resource-card-row [id^='workbench-rule-switch-'][role='switch']",
          )
          .exists(),
      ).toBe(true);
      expect(
        wrapper
          .find(".resource-card-row [id^='workbench-rule-remove-']")
          .exists(),
      ).toBe(true);
      await firstRuleBtn.trigger("click");
      expect(wrapper.find("#workbench-rules-search").exists()).toBe(false);
      expect(wrapper.find("#galaxy-rule-inspector").exists()).toBe(true);
      await wrapper.find("#rule-expand-btn").trigger("click");
      expect(wrapper.find("#galaxy-inspector-panel").classes()).toContain(
        "detail-expanded",
      );
      expect(wrapper.find("#galaxy-rule-inspector").text()).toContain(
        "Rule Statement",
      );
    }

    // Click Config -> compact Column 2 initially, Expand opens Prompt Preview Column 1
    await wrapper.find("#radial-action-effective").trigger("click");
    expect(wrapper.find("#galaxy-effective-config").exists()).toBe(true);
    expect(wrapper.find("#galaxy-inspector-panel").classes()).not.toContain(
      "detail-expanded",
    );
    await wrapper.find("#effective-expand-btn").trigger("click");
    expect(wrapper.find("#galaxy-inspector-panel").classes()).toContain(
      "detail-expanded",
    );
    expect(wrapper.find("#galaxy-effective-config").text()).toContain(
      "System Prompt Preview",
    );

    // Closing focused panel restores completely clean 3D view + quarter-circle trigger
    await wrapper.find("#workbench-close-panel-btn").trigger("click");
    expect(wrapper.find("#galaxy-inspector-panel").exists()).toBe(false);
    expect(wrapper.find("#galaxy-radial-trigger").exists()).toBe(true);
  });

  it("supports simulation controls, Andromeda layer toggles, and 3D celestial fallback drill-down", async () => {
    const liveSysId = `live_${store.state.agents[0]!.id}`;
    const wrapper = mount(GalaxyView);
    await flushPromises();

    expect(wrapper.find("#galaxy-sim-controls").exists()).toBe(true);
    expect(wrapper.find("#galaxy-fit-btn").exists()).toBe(false);
    expect(
      wrapper.find("#galaxy-sim-controls #galaxy-toggle-labels-btn").exists(),
    ).toBe(true);
    expect(
      wrapper.find("#galaxy-sim-controls #galaxy-quality-btn").exists(),
    ).toBe(true);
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

    // Collapsing bottom simulation bar hides simulation buttons neatly and can re-expand
    await wrapper.find("#galaxy-sim-collapse-btn").trigger("click");
    expect(wrapper.find("#galaxy-pause-btn").exists()).toBe(false);
    expect(wrapper.find("#galaxy-sim-collapse-btn").text()).toContain(
      "Controls",
    );
    await wrapper.find("#galaxy-sim-collapse-btn").trigger("click");
    expect(wrapper.find("#galaxy-pause-btn").exists()).toBe(true);

    // Collapsing overview inspector hides panel without unmounting 3D canvas
    await wrapper.find("#galaxy-inspector-toggle-btn").trigger("click");
    expect(wrapper.find("#galaxy-inspector-panel").exists()).toBe(false);
    expect(wrapper.find("#galaxy-canvas-container").exists()).toBe(true);
    await wrapper.find("#galaxy-inspector-toggle-btn").trigger("click");
    expect(wrapper.find("#galaxy-overview-inspector").exists()).toBe(true);

    // Scoped Local HUD check: selecting a system removes Overview-only layer controls and reveals Return to Galaxy
    await wrapper.find(`#galaxy-fallback-system-${liveSysId}`).trigger("click");
    expect(wrapper.find("#galaxy-return-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-fit-btn").exists()).toBe(false);
    expect(wrapper.find("#galaxy-toggle-rotation-btn").exists()).toBe(false);
    expect(wrapper.find("#galaxy-toggle-arms-btn").exists()).toBe(false);
    expect(wrapper.find("#galaxy-toggle-orbits-btn").exists()).toBe(true);
    expect(wrapper.find("#galaxy-toggle-belts-btn").exists()).toBe(true);

    await wrapper.find("#galaxy-return-btn").trigger("click");
    expect(wrapper.find("#galaxy-return-btn").exists()).toBe(false);

    // Honest telemetry card checks
    await wrapper.find("#galaxy-perf-toggle-btn").trigger("click");
    expect(wrapper.find("#galaxy-perf-card").text()).toContain("Unavailable");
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

  it("filters Star Systems by search and separates Focused Agent from Active Default Agent", async () => {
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

    // Radial menu -> Config opens Effective Config without mutating activeAgentId
    await wrapper.find("#galaxy-radial-trigger").trigger("click");
    await wrapper.find("#radial-action-effective").trigger("click");
    expect(wrapper.find("#galaxy-crumb-system").text()).toBe("Vega Focused");
    expect(wrapper.find("#galaxy-effective-config").exists()).toBe(true);
    await wrapper.find("#effective-expand-btn").trigger("click");
    expect(wrapper.find("#galaxy-effective-config").text()).toContain(
      "Vega Focused",
    );
    expect(store.state.activeAgentId).toBe(originalActive);
  });
});
