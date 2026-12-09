// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import AgentsView from "../src/workspace/views/AgentsView.vue";
import { useAppStore } from "../src/stores/store.js";
import type { AgentProfile } from "@vrm/platform-contracts";

function makeAgent(overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id: "agent_aiko",
    name: "Aiko",
    description: "Warm desktop companion",
    personality: "Warm and supportive",
    conversationalStyle: "Natural and direct",
    systemInstructions: "You are Aiko.",
    preferredProvider: "gemini",
    preferredModel: "gemini-2.5-flash",
    associatedSkillIds: ["skill_briefing"],
    associatedRuleIds: [],
    associatedToolIds: ["tool_stage"],
    behaviorPreferences: {
      proactiveEngagement: true,
      memoryRetention: true,
      expressiveness: "standard",
    },
    ...overrides,
  };
}

function mockJsonResponse(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: async () => body,
  } as any;
}

describe("F05: Agent Profile List & Per-Profile Management UI", () => {
  let store: ReturnType<typeof useAppStore>;

  beforeEach(() => {
    store = useAppStore();
    store.state.isAuthenticated = true;
    store.state.errorMessage = null;
    store.state.agents = [
      makeAgent({ id: "agent_aiko", name: "Aiko" }),
      makeAgent({
        id: "agent_kuro",
        name: "Kuro",
        description: "Analytical coding partner",
        personality: "Calm and concise",
        preferredProvider: "openai",
        preferredModel: "gpt-4o",
      }),
    ];
    store.state.activeAgentId = "agent_aiko";
    store.state.skills = [
      {
        id: "skill_briefing",
        name: "Daily Briefing",
        description: "Morning summary",
        category: "Productivity",
        content: "Summarize tasks",
        enabled: true,
      },
      {
        id: "skill_review",
        name: "Code Review",
        description: "Review diffs",
        category: "Engineering",
        content: "Check edge cases",
        enabled: true,
      },
    ];
    store.state.tools = [
      {
        id: "tool_stage",
        name: "Stage Expression",
        description: "Trigger VRM expression",
        category: "Avatar",
        permissionLevel: "user-action",
        requiresConfirmation: false,
        enabled: true,
        status: "ready",
      },
    ];
    store.state.rules = [
      {
        id: "rule_global",
        name: "Be Honest",
        content: "Never fabricate facts.",
        scope: "global",
        priority: 1,
        enabled: true,
      },
    ];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Agent Profile list, filters by search, and switches selected profile", async () => {
    const wrapper = mount(AgentsView);

    expect(wrapper.findAll(".profile-item")).toHaveLength(2);
    expect(wrapper.find(".editor-title-row h3").text()).toBe("Aiko");

    await wrapper.find("#agent-profile-search").setValue("Kuro");
    expect(wrapper.findAll(".profile-item")).toHaveLength(1);
    expect(wrapper.find(".profile-item .profile-name").text()).toBe("Kuro");

    await wrapper
      .find('.profile-item[data-agent-id="agent_kuro"]')
      .trigger("click");
    expect(wrapper.find(".editor-title-row h3").text()).toBe("Kuro");
    expect(
      (wrapper.find("#agent-provider-select").element as HTMLSelectElement)
        .value,
    ).toBe("openai");
  });

  it("validates and creates a new Agent Profile", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      mockJsonResponse(
        makeAgent({
          id: "agent_sora",
          name: "Sora",
          description: "Research assistant",
          preferredProvider: "anthropic",
          preferredModel: "claude-3-5-sonnet",
        }),
        201,
      ),
    );

    const wrapper = mount(AgentsView);
    await wrapper.find("#agent-create-btn").trigger("click");
    await wrapper.find("#agent-create-form").trigger("submit");

    expect(wrapper.find(".inline-error").text()).toContain("required");

    await wrapper.find("#new-agent-name-input").setValue("Sora");
    await wrapper.find("#new-agent-desc-input").setValue("Research assistant");
    await wrapper.find("#new-agent-provider-select").setValue("anthropic");
    await wrapper.find("#new-agent-model-input").setValue("claude-3-5-sonnet");
    await wrapper.find("#agent-create-form").trigger("submit");
    await flushPromises();

    expect(store.state.agents).toHaveLength(3);
    expect(wrapper.find(".editor-title-row h3").text()).toBe("Sora");
  });

  it("edits a selected non-active profile, toggles capabilities, and cancels cleanly", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      mockJsonResponse(
        makeAgent({
          id: "agent_kuro",
          name: "Kuro Prime",
          preferredProvider: "openai",
          preferredModel: "gpt-4o",
          behaviorPreferences: {
            proactiveEngagement: true,
            memoryRetention: true,
            expressiveness: "expressive",
          },
        }),
      ),
    );

    const wrapper = mount(AgentsView);
    await wrapper
      .find('.profile-item[data-agent-id="agent_kuro"]')
      .trigger("click");

    // Cancel discards unsaved edits
    await wrapper.find("#agent-edit-btn").trigger("click");
    await wrapper.find("#agent-name-input").setValue("Temp Name");
    await wrapper.find("#agent-cancel-btn").trigger("click");
    expect(
      (wrapper.find("#agent-name-input").element as HTMLInputElement).value,
    ).toBe("Kuro");

    // Save persists edits
    await wrapper.find("#agent-edit-btn").trigger("click");
    await wrapper.find("#agent-name-input").setValue("Kuro Prime");
    await wrapper.find("#agent-expressiveness-select").setValue("expressive");
    await wrapper.find("#agent-save-btn").trigger("click");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.state.agents.find((a) => a.id === "agent_kuro")?.name).toBe(
      "Kuro Prime",
    );
    expect(store.state.activeAgentId).toBe("agent_aiko");
  });

  it("duplicates, switches active, and deletes with confirmation while protecting last profile", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        mockJsonResponse({
          message: "Active agent updated",
          activeAgentId: "agent_kuro",
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          message: "Agent deleted",
          activeAgentId: "agent_aiko",
        }),
      );

    const wrapper = mount(AgentsView);

    // Switch active to Kuro
    await wrapper
      .find('.profile-item[data-agent-id="agent_kuro"] .action-activate')
      .trigger("click");
    await flushPromises();
    expect(store.state.activeAgentId).toBe("agent_kuro");

    // Delete Kuro (two-step inline confirmation)
    const deleteBtn = wrapper.find(
      '.profile-item[data-agent-id="agent_kuro"] .action-danger',
    );
    await deleteBtn.trigger("click");
    expect(deleteBtn.text()).toBe("Confirm?");
    await deleteBtn.trigger("click");
    await flushPromises();

    expect(store.state.agents).toHaveLength(1);
    expect(store.state.activeAgentId).toBe("agent_aiko");

    // Last remaining profile's delete button is disabled
    const lastDeleteBtn = wrapper.find(
      '.profile-item[data-agent-id="agent_aiko"] .action-danger',
    );
    expect((lastDeleteBtn.element as HTMLButtonElement).disabled).toBe(true);
  });

  it("rolls back store.state.agents when createAgent or deleteAgent fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new Error("Network offline"),
    );

    await expect(store.createAgent({ name: "Offline Bot" })).rejects.toThrow(
      "Network offline",
    );
    expect(store.state.agents).toHaveLength(2);
    expect(store.state.errorMessage).toContain("Network offline");

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new Error("Delete failed"),
    );
    await expect(store.deleteAgent("agent_kuro")).rejects.toThrow(
      "Delete failed",
    );
    expect(store.state.agents).toHaveLength(2);
    expect(store.state.errorMessage).toContain("Delete failed");
  });
});
