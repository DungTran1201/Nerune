import crypto from "node:crypto";
import type {
  ToolCachePolicy,
  ToolDefinition,
  ToolExecutionResponse,
  ToolOptimizationStats,
} from "@vrm/platform-contracts";
import { estimateTokens } from "@vrm/shared";

interface CacheEntry {
  key: string;
  toolName: string;
  policy: ToolCachePolicy;
  response: ToolExecutionResponse;
  resourceVersion?: string;
  expiresAt: number | null;
  createdAt: number;
}

interface LedgerEntry {
  idempotencyKey: string;
  status: "pending" | "completed" | "failed";
  response?: ToolExecutionResponse;
  updatedAt: number;
}

export interface ProjectionOptions {
  maxBytes?: number;
  page?: number;
  pageSize?: number;
}

const DEFAULT_TTL_MS = 60_000;
const DEFAULT_MAX_PROJECTED_BYTES = 24_000;
const MAX_STORED_REFS = 100;
const MAX_CACHE_ENTRIES = 500;
const MAX_LEDGER_ENTRIES = 500;

function canonicalizeValue(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(canonicalizeValue);
  if (val && typeof val === "object") {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      sorted[k] = canonicalizeValue((val as Record<string, unknown>)[k]);
    }
    return sorted;
  }
  return val;
}

/**
 * ACCE P04: Tool Execution Optimizer
 * Provides SingleFlight deduplication, policy-based Tool Result Cache
 * (NONE | REQUEST | SESSION | TTL), Idempotency Ledger for mutating calls,
 * and structured Tool Result Projection with reference preservation.
 */
export class ToolExecutionOptimizerService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<ToolExecutionResponse>>();
  private readonly inFlightIdempotent = new Map<
    string,
    Promise<ToolExecutionResponse>
  >();
  private readonly ledger = new Map<string, LedgerEntry>();
  private readonly largeResultRefs = new Map<string, unknown>();
  private readonly policyOverrides = new Map<string, ToolCachePolicy>();

  private pruneExpiredCache(now: number): void {
    for (const [k, entry] of this.cache.entries()) {
      if (entry.expiresAt !== null && now > entry.expiresAt) {
        this.cache.delete(k);
      }
    }
    while (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (!oldest) break;
      this.cache.delete(oldest);
    }
  }

  private setLedgerBounded(key: string, entry: LedgerEntry): void {
    if (this.ledger.has(key)) {
      this.ledger.delete(key);
    } else if (this.ledger.size >= MAX_LEDGER_ENTRIES) {
      const oldest = this.ledger.keys().next().value;
      if (oldest) this.ledger.delete(oldest);
    }
    this.ledger.set(key, entry);
  }

  private stats = {
    totalCalls: 0,
    cacheHits: 0,
    cacheMisses: 0,
    singleFlightHits: 0,
    idempotentReplays: 0,
    projectedOutputs: 0,
    totalOriginalBytes: 0,
    totalProjectedBytes: 0,
    estimatedTokensSaved: 0,
  };

  public setToolCachePolicy(toolName: string, policy: ToolCachePolicy): void {
    this.policyOverrides.set(toolName.toLowerCase(), policy);
  }

  public getPolicyForTool(
    toolName: string,
    permissionLevel: ToolDefinition["permissionLevel"],
  ): ToolCachePolicy {
    const override = this.policyOverrides.get(toolName.toLowerCase());
    if (override) return override;
    return permissionLevel === "read-only" ? "TTL" : "NONE";
  }

  public buildKey(params: {
    userId: string;
    agentId?: string;
    conversationId?: string;
    toolId: string;
    args: Record<string, unknown>;
    resourceVersion?: string;
    policy: ToolCachePolicy;
  }): string {
    const canonicalArgs = JSON.stringify(canonicalizeValue(params.args));
    const scopePart =
      params.policy === "REQUEST"
        ? `conv:${params.conversationId || "none"}`
        : params.policy === "SESSION"
          ? `user:${params.userId}:agent:${params.agentId || "none"}`
          : `user:${params.userId}`;
    const raw = `${scopePart}|tool:${params.toolId}|ver:${params.resourceVersion || "latest"}|args:${canonicalArgs}`;
    return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 32);
  }

  public invalidateTool(toolName?: string): number {
    if (!toolName) {
      const count = this.cache.size;
      this.cache.clear();
      return count;
    }
    let removed = 0;
    const target = toolName.toLowerCase();
    for (const [k, entry] of this.cache.entries()) {
      if (entry.toolName.toLowerCase() === target) {
        this.cache.delete(k);
        removed++;
      }
    }
    return removed;
  }

  public getFullResultByRef(refId: string): unknown | undefined {
    return this.largeResultRefs.get(refId);
  }

  public projectResult(
    result: unknown,
    opts?: ProjectionOptions,
  ): {
    projected: unknown;
    wasProjected: boolean;
    originalBytes: number;
    projectedBytes: number;
  } {
    const rawJson = JSON.stringify(result) ?? "";
    const originalBytes = rawJson.length;
    const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_PROJECTED_BYTES;

    if (originalBytes <= maxBytes) {
      return {
        projected: result,
        wasProjected: false,
        originalBytes,
        projectedBytes: originalBytes,
      };
    }

    const refId = `toolref_${crypto.randomUUID().slice(0, 10)}`;
    if (this.largeResultRefs.size >= MAX_STORED_REFS) {
      const oldestKey = this.largeResultRefs.keys().next().value;
      if (oldestKey) this.largeResultRefs.delete(oldestKey);
    }
    this.largeResultRefs.set(refId, result);

    let projected: unknown;
    if (Array.isArray(result)) {
      const pageSize = Math.max(1, opts?.pageSize ?? 20);
      const page = Math.max(1, opts?.page ?? 1);
      const start = (page - 1) * pageSize;
      const slice = result.slice(start, start + pageSize);
      projected = {
        _projected: true,
        fullRefId: refId,
        totalItems: result.length,
        page,
        pageSize,
        hasMore: start + pageSize < result.length,
        items: slice,
      };
    } else if (typeof result === "string") {
      const headLen = Math.floor(maxBytes * 0.65);
      const tailLen = Math.floor(maxBytes * 0.2);
      projected = {
        _projected: true,
        fullRefId: refId,
        originalBytes,
        preview: `${result.slice(0, headLen)}\n... [truncated ${originalBytes - headLen - tailLen} chars; ref=${refId}] ...\n${result.slice(-tailLen)}`,
      };
    } else if (result && typeof result === "object") {
      const out: Record<string, unknown> = {
        _projected: true,
        fullRefId: refId,
        originalBytes,
      };
      let budget = maxBytes - 120;
      for (const [k, v] of Object.entries(result as Record<string, unknown>)) {
        if (Array.isArray(v)) {
          const slice = v.slice(0, 15);
          const sliceJson = JSON.stringify(slice) ?? "";
          if (sliceJson.length <= budget) {
            out[k] = slice;
            budget -= sliceJson.length;
          } else {
            out[k] = slice.slice(0, 3);
            budget = Math.max(0, budget - 256);
          }
          out[`${k}_totalCount`] = v.length;
        } else {
          const s = JSON.stringify(v) ?? "";
          if (s.length <= budget) {
            out[k] = v;
            budget -= s.length;
          } else if (typeof v === "string") {
            out[k] =
              `${v.slice(0, Math.max(80, Math.floor(budget / 2)))}... [truncated]`;
            budget = 0;
          }
        }
      }
      projected = out;
    } else {
      projected = { _projected: true, fullRefId: refId, originalBytes };
    }

    const projectedJson = JSON.stringify(projected) ?? "";
    const projectedBytes = projectedJson.length;
    this.stats.projectedOutputs++;
    this.stats.estimatedTokensSaved += Math.max(
      0,
      estimateTokens(rawJson) - estimateTokens(projectedJson),
    );

    return {
      projected,
      wasProjected: true,
      originalBytes,
      projectedBytes,
    };
  }

  public async executeWithOptimization(
    params: {
      userId: string;
      agentId?: string;
      conversationId?: string;
      toolId: string;
      toolName: string;
      permissionLevel: ToolDefinition["permissionLevel"];
      args: Record<string, unknown>;
      idempotencyKey?: string;
      forceRefresh?: boolean;
      resourceVersion?: string;
    },
    runner: () => Promise<ToolExecutionResponse>,
  ): Promise<ToolExecutionResponse> {
    this.stats.totalCalls++;

    // 1. Idempotency Ledger for side-effecting / explicit idempotent calls
    if (params.idempotencyKey && !params.forceRefresh) {
      const existing = this.ledger.get(params.idempotencyKey);
      if (existing?.status === "completed" && existing.response) {
        this.stats.idempotentReplays++;
        return existing.response;
      }
      const pendingIdemp = this.inFlightIdempotent.get(params.idempotencyKey);
      if (pendingIdemp) {
        this.stats.idempotentReplays++;
        return pendingIdemp;
      }
    }

    const policy = this.getPolicyForTool(
      params.toolName,
      params.permissionLevel,
    );
    const cacheKey = this.buildKey({
      userId: params.userId,
      agentId: params.agentId,
      conversationId: params.conversationId,
      toolId: params.toolId,
      args: params.args,
      resourceVersion: params.resourceVersion,
      policy,
    });

    // 2. Cache lookup (only when policy != NONE and not forceRefresh)
    if (policy !== "NONE" && !params.forceRefresh) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        const expired =
          cached.expiresAt !== null && Date.now() > cached.expiresAt;
        const versionMismatch =
          params.resourceVersion !== undefined &&
          cached.resourceVersion !== params.resourceVersion;
        if (!expired && !versionMismatch) {
          // Promote entry to most-recently-used in LRU order
          this.cache.delete(cacheKey);
          this.cache.set(cacheKey, cached);
          this.stats.cacheHits++;
          return cached.response;
        }
        this.cache.delete(cacheKey);
      }
    }

    this.stats.cacheMisses++;

    // 3. SingleFlight deduplication for concurrent identical read-only calls
    if (policy !== "NONE" && !params.forceRefresh) {
      const active = this.inFlight.get(cacheKey);
      if (active) {
        this.stats.singleFlightHits++;
        return active;
      }
    }

    if (params.idempotencyKey) {
      this.setLedgerBounded(params.idempotencyKey, {
        idempotencyKey: params.idempotencyKey,
        status: "pending",
        updatedAt: Date.now(),
      });
    }

    const execPromise = (async () => {
      try {
        const res = await runner();

        if (res.success && res.result !== undefined) {
          const proj = this.projectResult(res.result);
          this.stats.totalOriginalBytes += proj.originalBytes;
          this.stats.totalProjectedBytes += proj.projectedBytes;
          if (proj.wasProjected) {
            res.result = proj.projected;
          }
        }

        // Only cache safe, successful responses (bounded LRU + expired sweep)
        if (policy !== "NONE" && res.success) {
          const now = Date.now();
          this.pruneExpiredCache(now);
          this.cache.delete(cacheKey);
          this.cache.set(cacheKey, {
            key: cacheKey,
            toolName: params.toolName,
            policy,
            response: res,
            resourceVersion: params.resourceVersion,
            expiresAt: policy === "TTL" ? now + DEFAULT_TTL_MS : null,
            createdAt: now,
          });
        }

        if (params.idempotencyKey) {
          this.setLedgerBounded(params.idempotencyKey, {
            idempotencyKey: params.idempotencyKey,
            status: res.success ? "completed" : "failed",
            response: res.success ? res : undefined,
            updatedAt: Date.now(),
          });
        }

        return res;
      } finally {
        this.inFlight.delete(cacheKey);
        if (params.idempotencyKey) {
          this.inFlightIdempotent.delete(params.idempotencyKey);
        }
      }
    })();

    if (params.idempotencyKey && !params.forceRefresh) {
      this.inFlightIdempotent.set(params.idempotencyKey, execPromise);
    }
    if (policy !== "NONE" && !params.forceRefresh) {
      this.inFlight.set(cacheKey, execPromise);
    }

    return execPromise;
  }

  public getStats(): ToolOptimizationStats {
    const cacheLookups = this.stats.cacheHits + this.stats.cacheMisses;
    return {
      ...this.stats,
      cacheHitRate:
        cacheLookups > 0
          ? Number((this.stats.cacheHits / cacheLookups).toFixed(4))
          : 0,
    };
  }
}
