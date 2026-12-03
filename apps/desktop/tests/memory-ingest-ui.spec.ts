import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { useAppStore } from "@vrm/app-core";
import MemoryView from "../src/workspace/views/MemoryView.vue";
import type {
  IngestionBatchDTO,
  IngestionPreviewResponseDTO,
  SourceDocumentDTO,
} from "@vrm/platform-contracts";

const now = "2026-12-03T12:00:00.000Z";

function makeBatch(
  status: IngestionBatchDTO["status"] = "running",
): IngestionBatchDTO {
  return {
    id: "ibat_ui_1",
    userId: "u1",
    agentId: null,
    sourceMode: "directory",
    rootLabel: "KnowledgeDocs",
    defaultVisibilityScope: "user_global",
    status,
    totalFiles: 2,
    processedFiles: status === "completed" ? 2 : 0,
    skippedFiles: 0,
    failedFiles: 0,
    claimsCreated: status === "completed" ? 4 : 0,
    claimsReinforced: 0,
    errorSummary: null,
    createdAt: now,
    updatedAt: now,
    completedAt: status === "completed" ? now : null,
  };
}

function makeSource(
  id: string,
  name: string,
  status: SourceDocumentDTO["status"] = "indexed",
): SourceDocumentDTO {
  return {
    id,
    userId: "u1",
    batchId: "ibat_ui_1",
    supersedesDocumentId: null,
    relativePath: `docs/${name}`,
    displayName: name,
    mediaKind: "markdown",
    mimeType: "text/markdown",
    byteSize: 512,
    contentSha256: `sha_${id}`,
    status,
    extractedSummary: "Architecture rules and project decisions.",
    errorMessage: null,
    purgeAfterAt: null,
    lastIngestedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

describe("Memory Observatory Document & Folder Ingestion UI", () => {
  const store = useAppStore();
  let origFetch: typeof globalThis.fetch;
  let origDesktopAPI: any;
  let progressCb: ((b: IngestionBatchDTO) => void) | null = null;

  beforeEach(() => {
    origFetch = globalThis.fetch;
    origDesktopAPI = (window as any).desktopAPI;
    progressCb = null;

    store.state.isAuthenticated = true;
    store.state.csrfToken = "csrf_ui_test";
    store.state.sessionToken = "tok_ui_test";
    store.state.agents = [
      {
        id: "agent_aiko",
        name: "Aiko",
        persona: "Helpful",
        preferredProvider: "openai",
        preferredModel: "gpt-4o",
        isActive: true,
        memoryRetention: true,
      } as any,
    ];
    store.state.activeAgentId = "agent_aiko";
    store.state.memoryOverview = {
      profile: {
        userId: "u1",
        globalLearningEnabled: true,
        globalMemoryUsageEnabled: true,
        sensitiveMemoryPolicy: "allow_with_consent",
        softForgetRetentionDays: 30,
        updatedAt: now,
      },
      agentPolicies: [],
      counts: {
        topics: 0,
        activeClaims: 0,
        corroboratedClaims: 0,
        unverifiedClaims: 0,
        contestedClaims: 0,
        retractedClaims: 0,
        softForgottenClaims: 0,
        synapses: 0,
        workingMemoryCount: 0,
        learningEventsCount: 0,
        pendingJobsCount: 0,
        deadLetterJobsCount: 0,
        pendingOutboxCount: 0,
      },
      storageMode: "local_sqlite_wal",
    };
    store.state.memoryTopics = [];
    store.state.memoryObservatoryGraph = {
      topics: [],
      claims: [],
      synapses: [],
      partitionBy: "topic",
      shortLabels: {},
    };
    store.state.memoryLearningLog = {
      events: [],
      workingMemory: [],
      jobStats: {
        pending: 0,
        processing: 0,
        completed: 0,
        failedRetry: 0,
        deadLetter: 0,
      },
    };
    store.state.memoryTrash = [];
    store.state.ingestPreview = null;
    store.state.activeIngestBatch = null;
    store.state.activeIngestDocuments = [];
    store.state.ingestedSources = [];
    store.state.ingestError = null;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    (window as any).desktopAPI = origDesktopAPI;
    vi.restoreAllMocks();
  });

  it("opens Upload Docs drawer, previews folder scan, enforces consent under allow_with_consent, receives IPC completion, and supports Sources Hard Forget", async () => {
    const previewPayload: IngestionPreviewResponseDTO = {
      grantId: "igr_1",
      rootLabel: "KnowledgeDocs",
      totalScanned: 2,
      readyCount: 2,
      duplicateCount: 0,
      updatedCount: 0,
      tombstonedCount: 0,
      skippedCount: 0,
      estimatedJobs: 2,
      requiresExternalConsent: true,
      items: [
        {
          relativePath: "docs/guide.md",
          displayName: "guide.md",
          mediaKind: "markdown",
          mimeType: "text/markdown",
          byteSize: 512,
          contentSha256: "h1",
          disposition: "new",
          estimatedChunks: 1,
        },
        {
          relativePath: "docs/notes.txt",
          displayName: "notes.txt",
          mediaKind: "text",
          mimeType: "text/plain",
          byteSize: 300,
          contentSha256: "h2",
          disposition: "new",
          estimatedChunks: 1,
        },
      ],
    };

    const currentSources: SourceDocumentDTO[] = [
      makeSource("sdoc_1", "guide.md", "indexed"),
    ];
    let currentBatchStatus: IngestionBatchDTO["status"] = "running";

    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes("/api/v1/memory/ingest/preview")) {
        return new Response(JSON.stringify(previewPayload), { status: 200 });
      }
      if (url.includes("/api/v1/memory/ingest/start")) {
        const parsedBody = JSON.parse(String(init?.body || "{}"));
        expect(parsedBody.externalProviderConsentConfirmed).toBe(true);
        currentBatchStatus = "running";
        return new Response(
          JSON.stringify({
            batch: makeBatch("running"),
            documents: [makeSource("sdoc_1", "guide.md", "pending")],
          }),
          { status: 202 },
        );
      }
      if (url.includes("/api/v1/memory/ingest/batches/ibat_ui_1/pause")) {
        currentBatchStatus = "paused";
        return new Response(JSON.stringify({ batch: makeBatch("paused") }), {
          status: 200,
        });
      }
      if (url.includes("/api/v1/memory/ingest/batches/ibat_ui_1/resume")) {
        currentBatchStatus = "running";
        return new Response(JSON.stringify({ batch: makeBatch("running") }), {
          status: 200,
        });
      }
      if (url.includes("/api/v1/memory/ingest/batches/ibat_ui_1/cancel")) {
        currentBatchStatus = "cancelled";
        return new Response(JSON.stringify({ batch: makeBatch("cancelled") }), {
          status: 200,
        });
      }
      if (url.includes("/api/v1/memory/ingest/batches/ibat_ui_1")) {
        return new Response(
          JSON.stringify({
            batch: makeBatch(currentBatchStatus),
            documents: currentSources,
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/v1/memory/sources/sdoc_1/forget")) {
        currentSources.splice(0, currentSources.length);
        return new Response(
          JSON.stringify({
            documentId: "sdoc_1",
            mode: "hard",
            preservedClaimsCount: 0,
            affectedClaimsCount: 1,
            purgedClaimsCount: 1,
            sourceTombstoneId: "stmb_1",
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/v1/memory/sources")) {
        return new Response(JSON.stringify({ sources: currentSources }), {
          status: 200,
        });
      }
      if (url.includes("/api/v1/memory/overview")) {
        return new Response(JSON.stringify(store.state.memoryOverview), {
          status: 200,
        });
      }
      if (url.includes("/api/v1/memory/topics")) {
        return new Response(JSON.stringify({ topics: [] }), { status: 200 });
      }
      if (url.includes("/api/v1/memory/learning-log")) {
        return new Response(JSON.stringify(store.state.memoryLearningLog), {
          status: 200,
        });
      }
      if (url.includes("/api/v1/memory/graph")) {
        return new Response(
          JSON.stringify(store.state.memoryObservatoryGraph),
          { status: 200 },
        );
      }
      if (url.includes("/api/v1/memory/trash")) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      if (url.includes("/api/v1/memory/ingest/batches")) {
        return new Response(JSON.stringify({ batches: [] }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as any;

    (window as any).desktopAPI = {
      ...origDesktopAPI,
      memory: {
        pickIngestFiles: vi.fn(),
        pickIngestDirectory: vi.fn(async () => ({
          canceled: false,
          grantId: "igr_1",
          sourceMode: "directory",
          rootLabel: "KnowledgeDocs",
          files: [],
          skippedCount: 0,
          skippedReasons: {},
        })),
        onIngestionProgress: vi.fn((cb: (b: IngestionBatchDTO) => void) => {
          progressCb = cb;
          return () => {
            progressCb = null;
          };
        }),
      },
    };

    const wrapper = mount(MemoryView);
    await flushPromises();

    // Open Upload Docs drawer
    await wrapper.find("#open-ingest-drawer-btn").trigger("click");
    expect(wrapper.find("#document-ingest-panel").exists()).toBe(true);

    // Pick folder -> Preview renders
    await wrapper.find("#pick-ingest-dir-btn").trigger("click");
    await flushPromises();
    expect(wrapper.find("#ingest-preview-card").exists()).toBe(true);
    expect(wrapper.text()).toContain("guide.md");

    // Start button disabled until explicit cloud consent checked
    const startBtn = wrapper.find("#start-ingest-batch-btn");
    expect((startBtn.element as HTMLButtonElement).disabled).toBe(true);
    await wrapper.find("#ingest-external-consent").setValue(true);
    expect((startBtn.element as HTMLButtonElement).disabled).toBe(false);

    // Start ingestion -> Batch card renders with Pause & Cancel controls
    await startBtn.trigger("click");
    await flushPromises();
    expect(wrapper.find("#ingest-batch-status-card").exists()).toBe(true);
    expect(wrapper.find("#pause-ingest-batch-btn").exists()).toBe(true);
    expect(wrapper.find("#cancel-ingest-batch-btn").exists()).toBe(true);

    // Pause -> Resume transitions batch state cleanly
    await wrapper.find("#pause-ingest-batch-btn").trigger("click");
    await flushPromises();
    expect(wrapper.find("#resume-ingest-batch-btn").exists()).toBe(true);
    await wrapper.find("#resume-ingest-batch-btn").trigger("click");
    await flushPromises();
    expect(wrapper.find("#pause-ingest-batch-btn").exists()).toBe(true);

    // Receive live IPC completion event
    currentBatchStatus = "completed";
    progressCb?.(makeBatch("completed"));
    await flushPromises();
    expect(wrapper.text()).toContain("completed");

    // Open Sources tab in Settings and perform 2-step Hard Forget Source
    await wrapper.find("#open-graph-settings-btn").trigger("click");
    await wrapper.find("#settings-tab-sources").trigger("click");
    await flushPromises();
    expect(wrapper.find("#area-ingested-sources").text()).toContain("guide.md");

    await wrapper.find("#area-ingested-sources .btn-danger").trigger("click");
    await wrapper
      .find("#area-ingested-sources .inline-confirm-btns .btn-danger")
      .trigger("click");
    await flushPromises();
    expect(store.state.ingestedSources.length).toBe(0);
  });
});
