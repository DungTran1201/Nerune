import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AIProviderId,
  ModelQuotaLimitConfig,
  ModelUsageDashboardSnapshot,
  ModelUsageRecord,
  ModelUsageStatus,
  QuotaAlertItem,
  UsageBreakdownItem,
  UsageTimeBucket,
  UsageTimeWindow,
} from "@vrm/platform-contracts";
import { sanitizeQuotaThresholds } from "@vrm/shared";
import { scrubTextSecrets } from "./logger.js";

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
  createdAt?: string;
}

export interface UpsertQuotaInput {
  provider: AIProviderId;
  modelId?: string;
  dailyTokenLimit?: number | null;
  monthlyTokenLimit?: number | null;
  dailyRequestLimit?: number | null;
  warningThresholdPct?: number;
  clearCooldown?: boolean;
}

/**
 * Owns real-time token consumption telemetry, per-request logging,
 * provider/model quota thresholds, and proactive quota warning evaluation.
 */
export class ModelUsageService {
  constructor(private readonly db: DatabaseSync) {}

  private hasTables(): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'model_usage_logs'",
      )
      .get();
    return Boolean(row);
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

    if (this.hasTables()) {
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
      createdAt,
    };
  }

  public recordRateLimitEvent(
    userId: string,
    provider: AIProviderId,
    modelId: string,
    requestId: string,
    errorMessage: string,
    options?: {
      conversationId?: string;
      latencyMs?: number;
      cooldownSeconds?: number;
      logUsageRow?: boolean;
      nowMs?: number;
    },
  ): void {
    if (!this.hasTables()) return;
    const nowMs = options?.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const cooldownSecs = Math.max(
      15,
      Math.min(3600, options?.cooldownSeconds ?? 120),
    );
    const cooldownUntil = new Date(nowMs + cooldownSecs * 1000).toISOString();
    const safeErr = scrubTextSecrets(
      errorMessage || "Rate limit exceeded",
    ).slice(0, 280);

    if (options?.logUsageRow !== false) {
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

    // Update provider-wide quota cooldown state (preserving any existing limits)
    const targetModelKey = "*";
    const id = `umq_${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO user_model_quotas (
          id, user_id, provider, model_id, daily_token_limit, monthly_token_limit,
          daily_request_limit, warning_threshold_pct, last_rate_limited_at,
          cooldown_until, last_quota_error, updated_at
        ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, 80, ?, ?, ?, ?)
        ON CONFLICT(user_id, provider, model_id) DO UPDATE SET
          last_rate_limited_at = excluded.last_rate_limited_at,
          cooldown_until = excluded.cooldown_until,
          last_quota_error = excluded.last_quota_error,
          updated_at = excluded.updated_at`,
      )
      .run(
        id,
        userId,
        provider,
        targetModelKey,
        nowIso,
        cooldownUntil,
        safeErr,
        nowIso,
      );
  }

  public upsertQuotaConfig(
    userId: string,
    input: UpsertQuotaInput,
  ): ModelQuotaLimitConfig {
    const modelId = (input.modelId || "*").trim() || "*";
    const sanitized = sanitizeQuotaThresholds({
      dailyTokenLimit: input.dailyTokenLimit,
      monthlyTokenLimit: input.monthlyTokenLimit,
      dailyRequestLimit: input.dailyRequestLimit,
      warningThresholdPct: input.warningThresholdPct,
    });
    const nowIso = new Date().toISOString();

    if (this.hasTables()) {
      const id = `umq_${crypto.randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO user_model_quotas (
            id, user_id, provider, model_id, daily_token_limit, monthly_token_limit,
            daily_request_limit, warning_threshold_pct, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, provider, model_id) DO UPDATE SET
            daily_token_limit = excluded.daily_token_limit,
            monthly_token_limit = excluded.monthly_token_limit,
            daily_request_limit = excluded.daily_request_limit,
            warning_threshold_pct = excluded.warning_threshold_pct,
            cooldown_until = CASE WHEN ? = 1 THEN NULL ELSE user_model_quotas.cooldown_until END,
            last_quota_error = CASE WHEN ? = 1 THEN NULL ELSE user_model_quotas.last_quota_error END,
            updated_at = excluded.updated_at`,
        )
        .run(
          id,
          userId,
          input.provider,
          modelId,
          sanitized.dailyTokenLimit,
          sanitized.monthlyTokenLimit,
          sanitized.dailyRequestLimit,
          sanitized.warningThresholdPct,
          nowIso,
          input.clearCooldown ? 1 : 0,
          input.clearCooldown ? 1 : 0,
        );
    }

    const all = this.listQuotaConfigs(userId);
    return (
      all.find(
        (q) => q.provider === input.provider && q.modelId === modelId,
      ) || {
        provider: input.provider,
        modelId,
        ...sanitized,
        lastRateLimitedAt: null,
        cooldownUntil: null,
        lastQuotaError: null,
        updatedAt: nowIso,
      }
    );
  }

  public deleteQuotaConfig(
    userId: string,
    provider: AIProviderId,
    modelId = "*",
  ): boolean {
    if (!this.hasTables()) return false;
    const cleanModel = modelId.trim() || "*";
    const res = this.db
      .prepare(
        "DELETE FROM user_model_quotas WHERE user_id = ? AND provider = ? AND model_id = ?",
      )
      .run(userId, provider, cleanModel);
    return Number(res.changes || 0) > 0;
  }

  public listQuotaConfigs(userId: string): ModelQuotaLimitConfig[] {
    if (!this.hasTables()) return [];
    const rows = this.db
      .prepare(
        `SELECT provider, model_id, daily_token_limit, monthly_token_limit,
                daily_request_limit, warning_threshold_pct, last_rate_limited_at,
                cooldown_until, last_quota_error, updated_at
         FROM user_model_quotas WHERE user_id = ? ORDER BY provider ASC, model_id ASC`,
      )
      .all(userId) as Array<Record<string, any>>;

    return rows.map((r) => ({
      provider: r.provider as AIProviderId,
      modelId: r.model_id,
      dailyTokenLimit:
        typeof r.daily_token_limit === "number" ? r.daily_token_limit : null,
      monthlyTokenLimit:
        typeof r.monthly_token_limit === "number"
          ? r.monthly_token_limit
          : null,
      dailyRequestLimit:
        typeof r.daily_request_limit === "number"
          ? r.daily_request_limit
          : null,
      warningThresholdPct: Number(r.warning_threshold_pct || 80),
      lastRateLimitedAt: r.last_rate_limited_at || null,
      cooldownUntil: r.cooldown_until || null,
      lastQuotaError: r.last_quota_error || null,
      updatedAt: r.updated_at,
    }));
  }

  public getUsageDashboard(
    userId: string,
    window: UsageTimeWindow = "24h",
    nowMs = Date.now(),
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
        quotas: [],
        alerts: [],
      };
    }

    const windowRows = this.db
      .prepare(
        `SELECT id, provider, model_id, conversation_id, request_id,
                prompt_tokens, completion_tokens, total_tokens, latency_ms,
                status, fallback_from_provider, fallback_from_model, error_code, created_at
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
      const createdIso = String(r.created_at);

      totalTokens += tTok;
      promptTokens += pTok;
      completionTokens += cTok;
      totalLatencyMs += lat;
      if (st === "fallback") fallbackCount++;
      if (st === "rate_limited") rateLimitCount++;
      if (st === "error") errorCount++;

      // Bucket assignment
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

      // Provider breakdown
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

      // Model breakdown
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
        createdAt: r.created_at,
      }));

    const quotas = this.listQuotaConfigs(userId);
    const alerts = this.evaluateQuotaAlerts(userId, quotas, nowMs);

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
      quotas,
      alerts,
    };
  }

  private evaluateQuotaAlerts(
    userId: string,
    quotas: ModelQuotaLimitConfig[],
    nowMs: number,
  ): QuotaAlertItem[] {
    const alerts: QuotaAlertItem[] = [];
    const nowDate = new Date(nowMs);
    const dayStartIso = new Date(
      Date.UTC(
        nowDate.getUTCFullYear(),
        nowDate.getUTCMonth(),
        nowDate.getUTCDate(),
      ),
    ).toISOString();
    const monthStartIso = new Date(
      Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1),
    ).toISOString();

    for (const quota of quotas) {
      const provName = PROVIDER_DISPLAY_NAMES[quota.provider] || quota.provider;
      const scopeLabel =
        quota.modelId === "*" ? provName : `${provName} (${quota.modelId})`;

      if (quota.cooldownUntil) {
        const cooldownMs = Date.parse(quota.cooldownUntil);
        if (Number.isFinite(cooldownMs) && cooldownMs > nowMs) {
          const remainingSecs = Math.max(
            1,
            Math.ceil((cooldownMs - nowMs) / 1000),
          );
          alerts.push({
            id: `alert_cd_${quota.provider}_${quota.modelId}`,
            provider: quota.provider,
            modelId: quota.modelId,
            severity: "cooldown",
            kind: "rate_limit_cooldown",
            percentUsed: 100,
            used: 0,
            limit: null,
            cooldownUntil: quota.cooldownUntil,
            message: `${scopeLabel} hit provider rate limit (HTTP 429). Cooldown active (~${remainingSecs}s remaining).`,
            recommendedAction:
              "Rotate API key, wait for cooldown expiry, or use Local Qwen3 fallback.",
          });
        }
      }

      const isAllModels = quota.modelId === "*";
      const dailyRow = isAllModels
        ? (this.db
            .prepare(
              `SELECT COALESCE(SUM(total_tokens), 0) AS tokens, COUNT(*) AS reqs
               FROM model_usage_logs WHERE user_id = ? AND provider = ? AND created_at >= ?`,
            )
            .get(userId, quota.provider, dayStartIso) as {
            tokens: number;
            reqs: number;
          })
        : (this.db
            .prepare(
              `SELECT COALESCE(SUM(total_tokens), 0) AS tokens, COUNT(*) AS reqs
               FROM model_usage_logs WHERE user_id = ? AND provider = ? AND model_id = ? AND created_at >= ?`,
            )
            .get(userId, quota.provider, quota.modelId, dayStartIso) as {
            tokens: number;
            reqs: number;
          });

      const monthlyRow = isAllModels
        ? (this.db
            .prepare(
              `SELECT COALESCE(SUM(total_tokens), 0) AS tokens
               FROM model_usage_logs WHERE user_id = ? AND provider = ? AND created_at >= ?`,
            )
            .get(userId, quota.provider, monthStartIso) as { tokens: number })
        : (this.db
            .prepare(
              `SELECT COALESCE(SUM(total_tokens), 0) AS tokens
               FROM model_usage_logs WHERE user_id = ? AND provider = ? AND model_id = ? AND created_at >= ?`,
            )
            .get(userId, quota.provider, quota.modelId, monthStartIso) as {
            tokens: number;
          });

      const dailyTokens = Number(dailyRow?.tokens || 0);
      const dailyReqs = Number(dailyRow?.reqs || 0);
      const monthlyTokens = Number(monthlyRow?.tokens || 0);
      const warnPct = quota.warningThresholdPct || 80;

      const checkThreshold = (
        kind: QuotaAlertItem["kind"],
        used: number,
        limit: number | null,
        unitLabel: string,
      ) => {
        if (!limit || limit <= 0) return;
        const pct = Math.round((used / limit) * 100);
        if (pct < warnPct) return;
        const severity = pct >= 95 ? "critical" : "warning";
        const stateText =
          pct >= 100
            ? `exceeded (${pct}% of ${limit.toLocaleString()} ${unitLabel})`
            : `approaching limit (${pct}% — ${used.toLocaleString()} / ${limit.toLocaleString()} ${unitLabel})`;
        alerts.push({
          id: `alert_${kind}_${quota.provider}_${quota.modelId}`,
          provider: quota.provider,
          modelId: quota.modelId,
          severity,
          kind,
          percentUsed: pct,
          used,
          limit,
          message: `${scopeLabel} ${kind.replace("_", " ")} ${stateText}.`,
          recommendedAction:
            pct >= 100
              ? "Switch active model to Local Qwen3 or raise/rotate quota."
              : "Monitor usage or enable Automatic Local Fallback.",
        });
      };

      checkThreshold(
        "daily_tokens",
        dailyTokens,
        quota.dailyTokenLimit,
        "tokens/day",
      );
      checkThreshold(
        "monthly_tokens",
        monthlyTokens,
        quota.monthlyTokenLimit,
        "tokens/month",
      );
      checkThreshold(
        "daily_requests",
        dailyReqs,
        quota.dailyRequestLimit,
        "requests/day",
      );
    }

    const severityRank: Record<QuotaAlertItem["severity"], number> = {
      cooldown: 0,
      critical: 1,
      warning: 2,
    };
    return alerts.sort(
      (a, b) =>
        severityRank[a.severity] - severityRank[b.severity] ||
        (b.percentUsed ?? 0) - (a.percentUsed ?? 0),
    );
  }
}
