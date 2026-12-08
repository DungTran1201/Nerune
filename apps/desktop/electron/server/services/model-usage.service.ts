import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AIProviderId,
  ModelUsageDashboardSnapshot,
  ModelUsageRecord,
  ModelUsageStatus,
  ResourceSaverConfig,
  ResourceSaverMetrics,
  ResourceSaverProfile,
  UsageBreakdownItem,
  UsageTimeBucket,
  UsageTimeWindow,
} from "@vrm/platform-contracts";
import { DEFAULT_RESOURCE_SAVER_CONFIG } from "@vrm/shared";
import type { ResourceSaverService } from "./resource-saver.service.js";

const PROVIDER_DISPLAY_NAMES: Record<AIProviderId, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI GPT",
  anthropic: "Anthropic Claude",
  local: "Local Qwen3",
};

function clampNonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.round(value);
}

function getWindowConfig(window: UsageTimeWindow): {
  durationMs: number;
  bucketCount: number;
  bucketMs: number;
} {
  switch (window) {
    case "1h":
      return {
        durationMs: 60 * 60 * 1000,
        bucketCount: 12,
        bucketMs: 5 * 60 * 1000,
      };
    case "7d":
      return {
        durationMs: 7 * 24 * 60 * 60 * 1000,
        bucketCount: 7,
        bucketMs: 24 * 60 * 60 * 1000,
      };
    case "30d":
      return {
        durationMs: 30 * 24 * 60 * 60 * 1000,
        bucketCount: 15,
        bucketMs: 2 * 24 * 60 * 60 * 1000,
      };
    case "24h":
    default:
      return {
        durationMs: 24 * 60 * 60 * 1000,
        bucketCount: 24,
        bucketMs: 60 * 60 * 1000,
      };
  }
}

function formatBucketLabel(tsMs: number, window: UsageTimeWindow): string {
  const d = new Date(tsMs);
  if (window === "1h" || window === "24h") {
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

export interface RecordUsageInput {
  provider: AIProviderId;
  modelId: string;
  conversationId?: string;
  requestId: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  latencyMs?: number;
  status?: ModelUsageStatus;
  fallbackFromProvider?: AIProviderId;
  fallbackFromModel?: string;
  errorCode?: string;
  resourceSaverMode?: ResourceSaverProfile;
  savedTokensEst?: number;
  createdAt?: string;
}

/**
 * Owns real-time token consumption telemetry, per-request logging,
 * and aggregated Resource Saver savings metrics.
 */
export class ModelUsageService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly resourceSaverService?: ResourceSaverService,
  ) {}

  private hasTables(): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'model_usage_logs'",
      )
      .get();
    return Boolean(row);
  }

  private hasSavingsColumns(): boolean {
    const cols = this.db
      .prepare("PRAGMA table_info(model_usage_logs)")
      .all() as Array<{ name: string }>;
    return (
      cols.some((c) => c.name === "resource_saver_mode") &&
      cols.some((c) => c.name === "saved_tokens_est")
    );
  }

  public recordUsage(
    userId: string,
    input: RecordUsageInput,
  ): ModelUsageRecord {
    const id = `usg_${crypto.randomUUID()}`;
    const promptTokens = clampNonNegInt(input.promptTokens);
    const completionTokens = clampNonNegInt(input.completionTokens);
    const computedTotal = promptTokens + completionTokens;
    const totalTokens =
      typeof input.totalTokens === "number" &&
      Number.isFinite(input.totalTokens) &&
      input.totalTokens > 0
        ? Math.max(computedTotal, Math.round(input.totalTokens))
        : computedTotal;
    const latencyMs = clampNonNegInt(input.latencyMs);
    const status: ModelUsageStatus = input.status || "success";
    const createdAt = input.createdAt || new Date().toISOString();
    const modelId = (input.modelId || "unknown").trim() || "unknown";
    const savedTokensEst = clampNonNegInt(input.savedTokensEst);
    const resourceSaverMode = input.resourceSaverMode;

    if (this.hasTables()) {
      if (this.hasSavingsColumns()) {
        this.db
          .prepare(
            `INSERT INTO model_usage_logs (
              id, user_id, provider, model_id, conversation_id, request_id,
              prompt_tokens, completion_tokens, total_tokens, latency_ms, status,
              fallback_from_provider, fallback_from_model, error_code,
              resource_saver_mode, saved_tokens_est, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            userId,
            input.provider,
            modelId,
            input.conversationId || null,
            input.requestId,
            promptTokens,
            completionTokens,
            totalTokens,
            latencyMs,
            status,
            input.fallbackFromProvider || null,
            input.fallbackFromModel || null,
            input.errorCode || null,
            resourceSaverMode || null,
            savedTokensEst,
            createdAt,
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO model_usage_logs (
              id, user_id, provider, model_id, conversation_id, request_id,
              prompt_tokens, completion_tokens, total_tokens, latency_ms, status,
              fallback_from_provider, fallback_from_model, error_code, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            userId,
            input.provider,
            modelId,
            input.conversationId || null,
            input.requestId,
            promptTokens,
            completionTokens,
            totalTokens,
            latencyMs,
            status,
            input.fallbackFromProvider || null,
            input.fallbackFromModel || null,
            input.errorCode || null,
            createdAt,
          );
      }
    }

    return {
      id,
      provider: input.provider,
      modelId,
      conversationId: input.conversationId,
      requestId: input.requestId,
      promptTokens,
      completionTokens,
      totalTokens,
      latencyMs,
      status,
      fallbackFromProvider: input.fallbackFromProvider,
      fallbackFromModel: input.fallbackFromModel,
      errorCode: input.errorCode,
      resourceSaverMode,
      savedTokensEst,
      createdAt,
    };
  }

  public recordRateLimitEvent(
    userId: string,
    provider: AIProviderId,
    modelId: string,
    requestId: string,
    _errorMessage: string,
    options?: {
      conversationId?: string;
      latencyMs?: number;
      logUsageRow?: boolean;
      nowMs?: number;
    },
  ): void {
    if (!this.hasTables() || options?.logUsageRow === false) return;
    const nowIso = new Date(options?.nowMs ?? Date.now()).toISOString();
    this.recordUsage(userId, {
      provider,
      modelId,
      conversationId: options?.conversationId,
      requestId,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      latencyMs: options?.latencyMs ?? 0,
      status: "rate_limited",
      errorCode: "rate_limit_exceeded",
      createdAt: nowIso,
    });
  }

  public getUsageDashboard(
    userId: string,
    window: UsageTimeWindow = "24h",
    nowMs = Date.now(),
    resourceSaverConfig: ResourceSaverConfig = DEFAULT_RESOURCE_SAVER_CONFIG,
  ): ModelUsageDashboardSnapshot {
    const validWindow: UsageTimeWindow =
      window === "1h" || window === "24h" || window === "7d" || window === "30d"
        ? window
        : "24h";
    const cfg = getWindowConfig(validWindow);
    const windowStartMs = nowMs - cfg.durationMs;
    const windowStartIso = new Date(windowStartMs).toISOString();
    const generatedAt = new Date(nowMs).toISOString();

    const buckets: UsageTimeBucket[] = [];
    for (let i = 0; i < cfg.bucketCount; i++) {
      const bStart = windowStartMs + i * cfg.bucketMs;
      buckets.push({
        bucketStart: new Date(bStart).toISOString(),
        label: formatBucketLabel(bStart, validWindow),
        totalTokens: 0,
        promptTokens: 0,
        completionTokens: 0,
        requestCount: 0,
        byProvider: {},
      });
    }

    const runtimeStats = this.resourceSaverService?.getRuntimeStats(userId) ?? {
      turnsTrimmedCount: 0,
      localModelsUnloaded: 0,
      estimatedRamSavedMb: 0,
    };

    const emptyResourceSaver: ResourceSaverMetrics = {
      enabled: resourceSaverConfig.enabled,
      profile: resourceSaverConfig.profile,
      totalTokensSaved: 0,
      turnsTrimmedCount: runtimeStats.turnsTrimmedCount,
      requestsOptimized: 0,
      localModelsUnloaded: runtimeStats.localModelsUnloaded,
      estimatedRamSavedMb: runtimeStats.estimatedRamSavedMb,
    };

    if (!this.hasTables()) {
      return {
        window: validWindow,
        generatedAt,
        summary: {
          totalTokens: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalRequests: 0,
          avgTokensPerRequest: 0,
          avgLatencyMs: 0,
          fallbackCount: 0,
          rateLimitCount: 0,
          errorCount: 0,
        },
        timeSeries: buckets,
        providerShare: [],
        modelBreakdown: [],
        recentRequests: [],
        resourceSaver: emptyResourceSaver,
      };
    }

    const selectCols = this.hasSavingsColumns()
      ? `id, provider, model_id, conversation_id, request_id,
         prompt_tokens, completion_tokens, total_tokens, latency_ms,
         status, fallback_from_provider, fallback_from_model, error_code,
         resource_saver_mode, saved_tokens_est, created_at`
      : `id, provider, model_id, conversation_id, request_id,
         prompt_tokens, completion_tokens, total_tokens, latency_ms,
         status, fallback_from_provider, fallback_from_model, error_code, created_at`;

    const windowRows = this.db
      .prepare(
        `SELECT ${selectCols}
         FROM model_usage_logs
         WHERE user_id = ? AND created_at >= ?
         ORDER BY created_at DESC`,
      )
      .all(userId, windowStartIso) as Array<Record<string, any>>;

    let totalTokens = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let totalLatencyMs = 0;
    let fallbackCount = 0;
    let rateLimitCount = 0;
    let errorCount = 0;
    let totalTokensSaved = 0;
    let requestsOptimized = 0;

    const providerMap = new Map<
      AIProviderId,
      {
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        requestCount: number;
        lastRequestAt: string | null;
      }
    >();

    const modelMap = new Map<
      string,
      {
        provider: AIProviderId;
        modelId: string;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        requestCount: number;
        lastRequestAt: string | null;
      }
    >();

    for (const r of windowRows) {
      const prov = r.provider as AIProviderId;
      const modelId = String(r.model_id || "unknown");
      const pTok = Number(r.prompt_tokens || 0);
      const cTok = Number(r.completion_tokens || 0);
      const tTok = Number(r.total_tokens || 0);
      const lat = Number(r.latency_ms || 0);
      const st = String(r.status || "success") as ModelUsageStatus;
      const savedEst = Number(r.saved_tokens_est || 0);
      const saverMode = r.resource_saver_mode as
        ResourceSaverProfile | undefined;
      const createdIso = String(r.created_at);

      totalTokens += tTok;
      promptTokens += pTok;
      completionTokens += cTok;
      totalLatencyMs += lat;
      if (st === "fallback") fallbackCount++;
      if (st === "rate_limited") rateLimitCount++;
      if (st === "error") errorCount++;
      if (savedEst > 0) totalTokensSaved += savedEst;
      if (saverMode && saverMode !== "off") requestsOptimized++;

      const rowMs = Date.parse(createdIso);
      if (Number.isFinite(rowMs) && rowMs >= windowStartMs && rowMs <= nowMs) {
        const idx = Math.min(
          cfg.bucketCount - 1,
          Math.max(0, Math.floor((rowMs - windowStartMs) / cfg.bucketMs)),
        );
        const bucket = buckets[idx]!;
        bucket.totalTokens += tTok;
        bucket.promptTokens += pTok;
        bucket.completionTokens += cTok;
        bucket.requestCount += 1;
        bucket.byProvider[prov] = (bucket.byProvider[prov] || 0) + tTok;
      }

      const pEntry = providerMap.get(prov) || {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        requestCount: 0,
        lastRequestAt: null,
      };
      pEntry.promptTokens += pTok;
      pEntry.completionTokens += cTok;
      pEntry.totalTokens += tTok;
      pEntry.requestCount += 1;
      if (!pEntry.lastRequestAt || createdIso > pEntry.lastRequestAt) {
        pEntry.lastRequestAt = createdIso;
      }
      providerMap.set(prov, pEntry);

      const mKey = `${prov}:${modelId}`;
      const mEntry = modelMap.get(mKey) || {
        provider: prov,
        modelId,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        requestCount: 0,
        lastRequestAt: null,
      };
      mEntry.promptTokens += pTok;
      mEntry.completionTokens += cTok;
      mEntry.totalTokens += tTok;
      mEntry.requestCount += 1;
      if (!mEntry.lastRequestAt || createdIso > mEntry.lastRequestAt) {
        mEntry.lastRequestAt = createdIso;
      }
      modelMap.set(mKey, mEntry);
    }

    const totalRequests = windowRows.length;
    const shareDenominator = totalTokens > 0 ? totalTokens : totalRequests || 1;

    const providerShare: UsageBreakdownItem[] = Array.from(
      providerMap.entries(),
    )
      .map(([prov, d]) => ({
        key: prov,
        provider: prov,
        displayName: PROVIDER_DISPLAY_NAMES[prov] || prov,
        promptTokens: d.promptTokens,
        completionTokens: d.completionTokens,
        totalTokens: d.totalTokens,
        requestCount: d.requestCount,
        avgTokensPerRequest:
          d.requestCount > 0 ? Math.round(d.totalTokens / d.requestCount) : 0,
        lastRequestAt: d.lastRequestAt,
        sharePct:
          totalTokens > 0
            ? Math.round((d.totalTokens / shareDenominator) * 1000) / 10
            : Math.round((d.requestCount / shareDenominator) * 1000) / 10,
      }))
      .sort(
        (a, b) =>
          b.totalTokens - a.totalTokens || b.requestCount - a.requestCount,
      );

    const modelBreakdown: UsageBreakdownItem[] = Array.from(modelMap.entries())
      .map(([key, d]) => ({
        key,
        provider: d.provider,
        modelId: d.modelId,
        displayName: `${PROVIDER_DISPLAY_NAMES[d.provider] || d.provider} · ${d.modelId}`,
        promptTokens: d.promptTokens,
        completionTokens: d.completionTokens,
        totalTokens: d.totalTokens,
        requestCount: d.requestCount,
        avgTokensPerRequest:
          d.requestCount > 0 ? Math.round(d.totalTokens / d.requestCount) : 0,
        lastRequestAt: d.lastRequestAt,
        sharePct:
          totalTokens > 0
            ? Math.round((d.totalTokens / shareDenominator) * 1000) / 10
            : Math.round((d.requestCount / shareDenominator) * 1000) / 10,
      }))
      .sort(
        (a, b) =>
          b.totalTokens - a.totalTokens || b.requestCount - a.requestCount,
      );

    const recentRequests: ModelUsageRecord[] = windowRows
      .slice(0, 50)
      .map((r) => ({
        id: r.id,
        provider: r.provider as AIProviderId,
        modelId: r.model_id,
        conversationId: r.conversation_id || undefined,
        requestId: r.request_id,
        promptTokens: Number(r.prompt_tokens || 0),
        completionTokens: Number(r.completion_tokens || 0),
        totalTokens: Number(r.total_tokens || 0),
        latencyMs: Number(r.latency_ms || 0),
        status: (r.status || "success") as ModelUsageStatus,
        fallbackFromProvider: r.fallback_from_provider || undefined,
        fallbackFromModel: r.fallback_from_model || undefined,
        errorCode: r.error_code || undefined,
        resourceSaverMode: r.resource_saver_mode || undefined,
        savedTokensEst: Number(r.saved_tokens_est || 0),
        createdAt: r.created_at,
      }));

    return {
      window: validWindow,
      generatedAt,
      summary: {
        totalTokens,
        promptTokens,
        completionTokens,
        totalRequests,
        avgTokensPerRequest:
          totalRequests > 0 ? Math.round(totalTokens / totalRequests) : 0,
        avgLatencyMs:
          totalRequests > 0 ? Math.round(totalLatencyMs / totalRequests) : 0,
        fallbackCount,
        rateLimitCount,
        errorCount,
      },
      timeSeries: buckets,
      providerShare,
      modelBreakdown,
      recentRequests,
      resourceSaver: {
        enabled: resourceSaverConfig.enabled,
        profile: resourceSaverConfig.profile,
        totalTokensSaved,
        turnsTrimmedCount: runtimeStats.turnsTrimmedCount,
        requestsOptimized,
        localModelsUnloaded: runtimeStats.localModelsUnloaded,
        estimatedRamSavedMb: runtimeStats.estimatedRamSavedMb,
      },
    };
  }
}
