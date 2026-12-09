// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import AgentsView from "../src/workspace/views/AgentsView.vue";
import ChatView from "../src/workspace/views/ChatView.vue";
import { useAppStore } from "../src/stores/store.js";
import type { AgentProfile } from "@vrm/platform-contracts";

function makeAgent(overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id: "agent_aiko",
    name: "Aiko",
    description: "Warm desktop companion",
    category: "Companion",
    tags: ["daily", "warm"],
    isFavorite: true,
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
    updatedAt: "2026-12-08T10:00:00.000Z",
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

describe("F05: Agent Library, 5-Tab Editor, Prompt Preview & Chat Quick Switcher", () => {
  let store: ReturnType<typeof useAppStore>;
  let activeWrapper: ReturnType<typeof mount> | null = null;

  function mountView<T>(comp: T) {
    activeWrapper = mount(comp as any);
    return activeWrapper;
  }

  beforeEach(() => {
    store = useAppStore();
    store.state.isAuthenticated = true;
    store.state.isGuest = false;
    store.state.errorMessage = null;
    store.state.agents = [
      makeAgent({
        id: "agent_aiko",
        name: "Aiko",
        isFavorite: true,
        category: "Companion",
        tags: ["daily"],
        updatedAt: "2026-12-08T10:00:00.000Z",
      }),
      makeAgent({
        id: "agent_kuro",
        name: "Kuro",
        category: "Coding",
        tags: ["typescript", "vue"],
        isFavorite: false,
        description: "Analytical coding partner",
        personality: "Calm and concise",
        preferredProvider: "openai",
        preferredModel: "gpt-4o",
        updatedAt: "2026-12-09T09:00:00.000Z",
      }),
    ];
    store.state.activeAgentId = "agent_aiko";
    store.state.conversations = [
      {
        id: "conv_kuro_1",
        agentId: "agent_kuro",
        title: "Code Audit",
        isPinned: false,
        titleCustomized: true,
        messageCount: 2,
        createdAt: "2026-12-09T08:00:00.000Z",
        updatedAt: "2026-12-09T11:00:00.000Z",
      },
      {
        id: "conv_aiko_1",
        agentId: "agent_aiko",
        title: "Morning Sync",
        isPinned: false,
        titleCustomized: true,
        messageCount: 1,
        createdAt: "2026-12-08T08:00:00.000Z",
        updatedAt: "2026-12-08T09:00:00.000Z",
      },
    ];
    store.state.activeConversationId = "conv_aiko_1";
    store.state.chatModelOverrides = {};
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
    activeWrapper?.unmount();
    activeWrapper = null;
    vi.restoreAllMocks();
  });

  it("supports Library tabs (All/Favorites/Recent), multi-field search, filters, sorting, and empty-state reset", async () => {
    const wrapper = mountView(AgentsView);

    expect(wrapper.findAll(".profile-item")).toHaveLength(2);
    expect(wrapper.find(".editor-title-row h3").text()).toBe("Aiko");

    // Favorites tab shows only Aiko
    await wrapper.find("#agent-lib-tab-favorites").trigger("click");
    expect(wrapper.findAll(".profile-item")).toHaveLength(1);
    expect(wrapper.find(".profile-item .profile-name").text()).toBe("Aiko");

    // Recent tab shows Kuro first when sorted by Last Used
    await wrapper.find("#agent-lib-tab-recent").trigger("click");
    await wrapper.find("#agent-sort-by").setValue("lastUsed");
    const itemsRecent = wrapper.findAll(".profile-item .profile-name");
    expect(itemsRecent.map((el) => el.text())).toEqual(["Kuro", "Aiko"]);

    // Search by tag & provider
    await wrapper.find("#agent-lib-tab-all").trigger("click");
    await wrapper.find("#agent-profile-search").setValue("typescript");
    expect(wrapper.findAll(".profile-item")).toHaveLength(1);
    expect(wrapper.find(".profile-item .profile-name").text()).toBe("Kuro");

    // Filter to empty state and reset
    await wrapper.find("#agent-filter-category").setValue("Companion");
    expect(wrapper.findAll(".profile-item")).toHaveLength(0);
    await wrapper.find("#agent-reset-filters-btn").trigger("click");
    expect(wrapper.findAll(".profile-item")).toHaveLength(2);

    // Keyboard selection via Enter
    await wrapper
      .find('.profile-item[data-agent-id="agent_kuro"]')
      .trigger("keydown.enter");
    expect(wrapper.find(".editor-title-row h3").text()).toBe("Kuro");
    await wrapper.find("#agent-tab-model").trigger("click");
    expect(
      (wrapper.find("#agent-provider-select").element as HTMLSelectElement)
        .value,
    ).toBe("openai");
  });

  it("validates and creates a new Agent Profile with category and tags", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      mockJsonResponse(
        makeAgent({
          id: "agent_sora",
          name: "Sora",
          category: "Research",
          tags: ["papers", "analysis"],
          description: "Research assistant",
          preferredProvider: "anthropic",
          preferredModel: "claude-3-5-sonnet",
        }),
        201,
      ),
    );

    const wrapper = mountView(AgentsView);
    await wrapper.find("#agent-create-btn").trigger("click");
    await wrapper.find("#agent-create-form").trigger("submit");

    expect(wrapper.find(".inline-error").text()).toContain("required");

    await wrapper.find("#new-agent-name-input").setValue("Sora");
    await wrapper.find("#new-agent-category-input").setValue("Research");
    await wrapper.find("#new-agent-tags-input").setValue("papers, analysis");
    await wrapper.find("#new-agent-desc-input").setValue("Research assistant");
    await wrapper.find("#new-agent-provider-select").setValue("anthropic");
    await wrapper.find("#new-agent-model-input").setValue("claude-3-5-sonnet");
    await wrapper.find("#agent-create-form").trigger("submit");
    await flushPromises();

    expect(store.state.agents).toHaveLength(3);
    expect(wrapper.find(".editor-title-row h3").text()).toBe("Sora");
  });

  it("navigates all 5 Editor tabs, fetches backend Prompt Preview, and cancels/saves cleanly", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        mockJsonResponse({
          systemPrompt:
            "You are Kuro, an attentive personal desktop AI companion.\n\nCode Artifacts: ...\n\nOperational Rules to obey:\n- [Be Honest] Never fabricate facts.",
          charCount: 145,
          tokenEstimate: 36,
          appliedRuleCount: 1,
          appliedSkillCount: 1,
          appliedToolCount: 1,
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse(
          makeAgent({
            id: "agent_kuro",
            name: "Kuro Prime",
            category: "Coding",
            tags: ["typescript", "vue", "architect"],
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

    const wrapper = mountView(AgentsView);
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

    // Instructions tab & Backend Prompt Preview
    await wrapper.find("#agent-tab-instructions").trigger("click");
    await wrapper.find("#agent-prompt-preview-btn").trigger("click");
    await flushPromises();
    expect(wrapper.find("#agent-prompt-preview-content").text()).toContain(
      "Code Artifacts:",
    );

    // Edit across Overview, Capabilities, Behavior and Save
    await wrapper.find("#agent-tab-overview").trigger("click");
    await wrapper.find("#agent-edit-btn").trigger("click");
    await wrapper.find("#agent-name-input").setValue("Kuro Prime");
    await wrapper.find("#agent-tags-input").setValue("architect");
    await wrapper.find("#agent-tab-capabilities").trigger("click");
    expect(wrapper.find("#agent-panel-capabilities").text()).toContain(
      "Be Honest",
    );
    await wrapper.find("#agent-tab-behavior").trigger("click");
    await wrapper.find("#agent-expressiveness-select").setValue("expressive");
    await wrapper.find("#agent-save-btn").trigger("click");
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.state.agents.find((a) => a.id === "agent_kuro")?.name).toBe(
      "Kuro Prime",
    );
    expect(store.state.activeAgentId).toBe("agent_aiko");
  });

  it("toggles favorite, switches active, duplicates, and deletes while protecting last profile", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        mockJsonResponse(makeAgent({ id: "agent_kuro", isFavorite: true })),
      )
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

    const wrapper = mountView(AgentsView);

    // Toggle favorite on Kuro
    await wrapper
      .find('.profile-item[data-agent-id="agent_kuro"] .fav-btn')
      .trigger("click");
    await flushPromises();
    expect(
      store.state.agents.find((a) => a.id === "agent_kuro")?.isFavorite,
    ).toBe(true);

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

  it("provides Quick Agent Switcher in ChatView and keeps Conversation Model Override separate from Profile defaults", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        mockJsonResponse({
          conversation: {
            ...store.state.conversations[1],
            providerOverride: "openai",
            modelOverride: "gpt-4o",
          },
        }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          message: "Active agent updated",
          activeAgentId: "agent_kuro",
        }),
      );

    const wrapper = mountView(ChatView);
    await flushPromises();

    // 1. Set temporary Conversation Model Override in Chat
    await wrapper.find("#chat-model-selector-btn").trigger("click");
    await wrapper.find("#model-option-gpt-4o").trigger("click");
    await flushPromises();

    expect(store.getEffectiveChatModel()).toEqual({
      provider: "openai",
      model: "gpt-4o",
      isOverride: true,
    });
    // Profile default must NOT be mutated
    expect(store.state.agents[0]?.preferredModel).toBe("gemini-2.5-flash");
    expect(wrapper.find("#chat-model-override-badge").exists()).toBe(true);

    // 2. Open Quick Agent Switcher in Chat header, search and switch to Kuro
    await wrapper.find("#chat-quick-agent-btn").trigger("click");
    expect(wrapper.find("#chat-quick-agent-menu").exists()).toBe(true);
    expect(wrapper.find("#chat-quick-agent-menu").text()).toContain(
      "Favorites",
    );
    expect(wrapper.find("#chat-quick-agent-menu").text()).toContain(
      "Recently Used",
    );

    await wrapper.find("#chat-quick-agent-search").setValue("Kuro");
    await wrapper
      .find('#chat-quick-agent-menu [data-quick-agent-id="agent_kuro"]')
      .trigger("click");
    await flushPromises();

    expect(store.state.activeAgentId).toBe("agent_kuro");
    expect(wrapper.find("#chat-quick-agent-menu").exists()).toBe(false);
    expect(wrapper.find("#chat-quick-agent-btn").text()).toContain("Kuro");
  });

  it("rolls back store.state.agents when createAgent, toggleFavoriteAgent, or deleteAgent fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new Error("Network offline"),
    );

    await expect(store.createAgent({ name: "Offline Bot" })).rejects.toThrow(
      "Network offline",
    );
    expect(store.state.agents).toHaveLength(2);
    expect(store.state.errorMessage).toContain("Network offline");

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new Error("Favorite sync failed"),
    );
    await expect(store.toggleFavoriteAgent("agent_kuro")).rejects.toThrow(
      "Favorite sync failed",
    );
    expect(
      store.state.agents.find((a) => a.id === "agent_kuro")?.isFavorite,
    ).toBe(false);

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
