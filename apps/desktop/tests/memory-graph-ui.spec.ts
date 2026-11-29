import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { useAppStore } from "@vrm/app-core";
import MemoryView from "../src/workspace/views/MemoryView.vue";
import type { MemoryGraphSnapshot } from "@vrm/platform-contracts";

function makeSnapshot(): MemoryGraphSnapshot {
  const now = "2026-11-29T10:00:00.000Z";
  return {
    neurons: [
      {
        id: "nrn_1",
        userId: "u1",
        agentId: null,
        legacyMemoryId: "mem_1",
        content: "Prefers concise TypeScript architecture explanations",
        normalizedContent:
          "Prefers concise TypeScript architecture explanations",
        contentHash: "hash_1",
        summary: "Prefers concise TypeScript architecture explanations",
        contentType: "text",
        category: "preference",
        subjectKey: "preference:style",
        topicTags: ["typescript", "architecture"],
        confidence: 0.96,
        importance: 0.85,
        epistemicStatus: "confirmed",
        lifecycleStatus: "active",
        privacyClassification: "standard",
        sourceType: "manual_user",
        version: 1,
        accessCount: 3,
        validFrom: now,
        validUntil: null,
        createdAt: now,
        updatedAt: now,
        lastAccessedAt: now,
        deletedAt: null,
      },
      {
        id: "nrn_2",
        userId: "u1",
        agentId: null,
        legacyMemoryId: null,
        content: "Maybe interested in WebGPU shader experiments",
        normalizedContent: "Maybe interested in WebGPU shader experiments",
        contentHash: "hash_2",
        summary: "Maybe interested in WebGPU shader experiments",
        contentType: "text",
        category: "goal",
        subjectKey: null,
        topicTags: ["webgpu", "shaders"],
        confidence: 0.64,
        importance: 0.6,
        epistemicStatus: "inferred",
        lifecycleStatus: "active",
        privacyClassification: "standard",
        sourceType: "conversation",
        version: 1,
        accessCount: 0,
        validFrom: now,
        validUntil: null,
        createdAt: now,
        updatedAt: now,
        lastAccessedAt: null,
        deletedAt: null,
      },
    ],
    synapses: [
      {
        id: "syn_1",
        userId: "u1",
        sourceNeuronId: "nrn_1",
        targetNeuronId: "nrn_2",
        relationshipType: "related_to",
        direction: "bidirectional",
        weight: 0.75,
        confidence: 0.8,
        provenanceSummary: "Shared graphics engineering context",
        lifecycleStatus: "active",
        createdAt: now,
        updatedAt: now,
      },
    ],
    totalNeurons: 2,
    totalSynapses: 1,
    stats: {
      activeCount: 2,
      supersededCount: 0,
      archivedCount: 0,
      candidateCount: 1,
      confirmedCount: 1,
      pendingOutboxCount: 0,
      failedOutboxCount: 0,
    },
  };
}

describe("P04 (F-MEM-05): Neural Graph Management UI & Provenance Inspector", () => {
  const store = useAppStore();

  beforeEach(() => {
    store.state.isAuthenticated = false; // prevent unmocked network fetch on mount
    store.state.memoryGraph = makeSnapshot();
    store.state.selectedNeuronDetail = null;
    store.state.memoryGraphError = null;
  });

  it("renders Vault List with epistemic pills, switches to Neural Graph SVG, and inspects provenance", async () => {
    const wrapper = mount(MemoryView);

    expect(wrapper.text()).toContain("Active Neurons");
    expect(wrapper.text()).toContain("Unverified Candidates");
    expect(wrapper.findAll(".memory-card")).toHaveLength(2);
    expect(wrapper.text()).toContain("inferred");

    // Switch to Neural Graph view
    await wrapper.find("#tab-neural-graph").trigger("click");
    const graphCanvas = wrapper.find('[data-testid="neural-graph-canvas"]');
    expect(graphCanvas.exists()).toBe(true);
    expect(graphCanvas.findAll(".graph-node-group")).toHaveLength(2);
    expect(graphCanvas.findAll(".graph-edge-group")).toHaveLength(1);

    // Simulate selecting a neuron to inspect provenance & versions
    store.state.selectedNeuronDetail = {
      neuron: store.state.memoryGraph!.neurons[1]!,
      provenance: [
        {
          id: "prv_1",
          userId: "u1",
          neuronId: "nrn_2",
          sourceKind: "conversation",
          conversationId: "conv_1",
          messageId: "msg_1",
          idempotencyKey: "chat_msg:msg_1#0",
          actor: "ai_extractor",
          excerpt: "Maybe interested in WebGPU shader experiments",
          createdAt: "2026-11-29T10:00:00.000Z",
        },
      ],
      versions: [
        {
          id: "ver_1",
          userId: "u1",
          neuronId: "nrn_2",
          version: 1,
          content: "Maybe interested in WebGPU shader experiments",
          confidence: 0.64,
          epistemicStatus: "inferred",
          lifecycleStatus: "active",
          changeReason: "initial_creation",
          createdAt: "2026-11-29T10:00:00.000Z",
        },
      ],
      synapses: store.state.memoryGraph!.synapses,
    };
    await wrapper.vm.$nextTick();

    const inspector = wrapper.find("#neuron-inspector-panel");
    expect(inspector.exists()).toBe(true);
    expect(inspector.text()).toContain("Provenance Lineage (1)");
    expect(inspector.text()).toContain("Connected Synapses (1)");
    expect(inspector.find("#inspector-confirm-btn").exists()).toBe(true);

    // Test filter narrowing in Vault List
    await wrapper.find("#tab-vault-list").trigger("click");
    const search = wrapper.find(".search-input");
    await search.setValue("WebGPU");
    expect(wrapper.findAll(".memory-card")).toHaveLength(1);

    // Require explicit confirmation before Forget deletes a neuron
    await wrapper.find(".delete-btn").trigger("click");
    expect(wrapper.find(".btn-confirm-delete").exists()).toBe(true);
    vi.restoreAllMocks();
  });
});
