import type {
  ForgetSourceResponseDTO,
  IngestionBatchDTO,
  IngestionPreviewResponseDTO,
  SourceDocumentDTO,
} from "@vrm/platform-contracts";
import type { StoreActionContext } from "./store-types.js";

/** Creates document ingestion preview, batch control, and source actions. */
export function createMemoryIngestActions(ctx: StoreActionContext) {
  const { state, apiRequest } = ctx;
  let ingestProgressUnsub: (() => void) | null = null;
  let ingestPollTimer: ReturnType<typeof setInterval> | null = null;

  function stopIngestPoll() {
    if (ingestPollTimer) {
      clearInterval(ingestPollTimer);
      ingestPollTimer = null;
    }
  }

  function upsertBatchInList(batch: IngestionBatchDTO) {
    const idx = state.ingestBatches.findIndex((b) => b.id === batch.id);
    if (idx >= 0) {
      state.ingestBatches[idx] = batch;
    } else {
      state.ingestBatches = [batch, ...state.ingestBatches].slice(0, 30);
    }
    if (state.activeIngestBatch?.id === batch.id) {
      state.activeIngestBatch = batch;
    }
  }

  function isTerminalBatchStatus(status: IngestionBatchDTO["status"]): boolean {
    return (
      status === "completed" ||
      status === "completed_with_errors" ||
      status === "cancelled"
    );
  }

  function handleBatchUpdate(batch: IngestionBatchDTO) {
    upsertBatchInList(batch);
    if (isTerminalBatchStatus(batch.status)) {
      stopIngestPoll();
      void refreshIngestBatch(batch.id);
      void loadIngestedSources();
      void ctx.loadObservatoryData();
    }
  }

  function initIngestProgressSync() {
    if (
      !ingestProgressUnsub &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.memory?.onIngestionProgress === "function"
    ) {
      ingestProgressUnsub = window.desktopAPI.memory.onIngestionProgress(
        (batch) => {
          handleBatchUpdate(batch);
        },
      );
    }
  }

  function clearIngestPreview() {
    state.ingestPreview = null;
    state.ingestError = null;
  }

  async function pickAndPreviewIngest(
    mode: "files" | "directory",
  ): Promise<IngestionPreviewResponseDTO | null> {
    state.ingestError = null;
    const memApi =
      typeof window !== "undefined" ? window.desktopAPI?.memory : undefined;
    if (!memApi) {
      state.ingestError =
        "Native file and folder selection requires the Electron desktop runtime.";
      return null;
    }
    state.ingestLoading = true;
    try {
      const grant =
        mode === "directory"
          ? await memApi.pickIngestDirectory()
          : await memApi.pickIngestFiles();
      if (!grant || grant.canceled || !grant.grantId) {
        return null;
      }
      const preview = (await apiRequest("/api/v1/memory/ingest/preview", {
        method: "POST",
        body: JSON.stringify({ grantId: grant.grantId }),
      })) as IngestionPreviewResponseDTO;
      state.ingestPreview = preview;
      return preview;
    } catch (err: any) {
      state.ingestError =
        err?.message || "Failed to scan and preview selection";
      return null;
    } finally {
      state.ingestLoading = false;
    }
  }

  async function startIngestBatch(
    options: {
      agentId?: string | null;
      visibilityScope?: "user_global" | "agent_scoped";
      overrideSourceTombstone?: boolean;
      externalProviderConsentConfirmed?: boolean;
    } = {},
  ): Promise<{
    batch: IngestionBatchDTO;
    documents: SourceDocumentDTO[];
  } | null> {
    if (!state.ingestPreview?.grantId) {
      state.ingestError = "Select files or a folder before starting ingestion.";
      return null;
    }
    initIngestProgressSync();
    state.ingestError = null;
    state.ingestLoading = true;
    try {
      const started = (await apiRequest("/api/v1/memory/ingest/start", {
        method: "POST",
        body: JSON.stringify({
          grantId: state.ingestPreview.grantId,
          agentId: options.agentId ?? null,
          visibilityScope: options.visibilityScope ?? "user_global",
          overrideSourceTombstone: Boolean(options.overrideSourceTombstone),
          externalProviderConsentConfirmed:
            options.externalProviderConsentConfirmed,
        }),
      })) as { batch: IngestionBatchDTO; documents: SourceDocumentDTO[] };

      state.activeIngestBatch = started.batch;
      state.activeIngestDocuments = started.documents || [];
      upsertBatchInList(started.batch);
      state.ingestPreview = null;

      if (isTerminalBatchStatus(started.batch.status)) {
        await Promise.all([loadIngestedSources(), ctx.loadObservatoryData()]);
      } else {
        stopIngestPoll();
        const trackedId = started.batch.id;
        ingestPollTimer = setInterval(() => {
          void refreshIngestBatch(trackedId);
        }, 1200);
      }
      return started;
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to start ingestion batch";
      return null;
    } finally {
      state.ingestLoading = false;
    }
  }

  async function refreshIngestBatch(batchId: string): Promise<void> {
    try {
      const detail = (await apiRequest(
        `/api/v1/memory/ingest/batches/${encodeURIComponent(batchId)}`,
      )) as { batch: IngestionBatchDTO; documents: SourceDocumentDTO[] };
      if (!detail?.batch) return;
      state.activeIngestDocuments = detail.documents || [];
      upsertBatchInList(detail.batch);
      if (isTerminalBatchStatus(detail.batch.status)) {
        stopIngestPoll();
        await Promise.all([loadIngestedSources(), ctx.loadObservatoryData()]);
      }
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to refresh ingestion batch";
    }
  }

  async function pauseIngestBatch(batchId: string): Promise<void> {
    state.ingestError = null;
    try {
      const res = (await apiRequest(
        `/api/v1/memory/ingest/batches/${encodeURIComponent(batchId)}/pause`,
        {
          method: "POST",
          body: "{}",
        },
      )) as { batch: IngestionBatchDTO };
      if (res?.batch) {
        stopIngestPoll();
        upsertBatchInList(res.batch);
        await refreshIngestBatch(batchId);
      }
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to pause ingestion batch";
    }
  }

  async function resumeIngestBatch(batchId: string): Promise<void> {
    state.ingestError = null;
    try {
      const res = (await apiRequest(
        `/api/v1/memory/ingest/batches/${encodeURIComponent(batchId)}/resume`,
        {
          method: "POST",
          body: "{}",
        },
      )) as { batch: IngestionBatchDTO };
      if (res?.batch) {
        upsertBatchInList(res.batch);
        if (isTerminalBatchStatus(res.batch.status)) {
          await Promise.all([loadIngestedSources(), ctx.loadObservatoryData()]);
        } else {
          stopIngestPoll();
          const trackedId = res.batch.id;
          ingestPollTimer = setInterval(() => {
            void refreshIngestBatch(trackedId);
          }, 1200);
        }
      }
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to resume ingestion batch";
    }
  }

  async function cancelIngestBatch(batchId: string): Promise<void> {
    state.ingestError = null;
    try {
      const res = (await apiRequest(
        `/api/v1/memory/ingest/batches/${encodeURIComponent(batchId)}/cancel`,
        {
          method: "POST",
          body: "{}",
        },
      )) as { batch: IngestionBatchDTO };
      if (res?.batch) {
        handleBatchUpdate(res.batch);
      }
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to cancel ingestion batch";
    }
  }

  async function loadIngestBatches(
    limit: number = 20,
  ): Promise<IngestionBatchDTO[]> {
    try {
      const res = (await apiRequest(
        `/api/v1/memory/ingest/batches?limit=${limit}`,
      )) as { batches?: IngestionBatchDTO[] };
      const batches = Array.isArray(res?.batches) ? res.batches : [];
      state.ingestBatches = batches;
      return batches;
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to load ingestion batches";
      return [];
    }
  }

  async function loadIngestedSources(
    includeForgotten: boolean = false,
  ): Promise<SourceDocumentDTO[]> {
    try {
      const res = (await apiRequest(
        `/api/v1/memory/sources?includeForgotten=${includeForgotten ? "true" : "false"}`,
      )) as { sources?: SourceDocumentDTO[] };
      const sources = Array.isArray(res?.sources) ? res.sources : [];
      state.ingestedSources = sources;
      return sources;
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to load memory sources";
      return [];
    }
  }

  async function forgetIngestedSource(
    documentId: string,
    mode: "soft" | "hard",
    confirmIrreversible: boolean = false,
  ): Promise<ForgetSourceResponseDTO | null> {
    state.ingestError = null;
    const prevSources = [...state.ingestedSources];
    try {
      const res = (await apiRequest(
        `/api/v1/memory/sources/${encodeURIComponent(documentId)}/forget`,
        {
          method: "POST",
          body: JSON.stringify({ mode, confirmIrreversible }),
        },
      )) as ForgetSourceResponseDTO;
      await Promise.all([loadIngestedSources(), ctx.loadObservatoryData()]);
      return res;
    } catch (err: any) {
      state.ingestedSources = prevSources;
      state.ingestError = err?.message || "Failed to forget source document";
      throw err;
    }
  }

  return {
    initIngestProgressSync,
    clearIngestPreview,
    pickAndPreviewIngest,
    startIngestBatch,
    refreshIngestBatch,
    pauseIngestBatch,
    resumeIngestBatch,
    cancelIngestBatch,
    loadIngestBatches,
    loadIngestedSources,
    forgetIngestedSource,
  };
}
