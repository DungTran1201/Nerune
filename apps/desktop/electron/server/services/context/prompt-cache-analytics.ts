import type {
  PromptCacheAnalyticsSummary,
  TokenUsage,
} from "@vrm/platform-contracts";

/**
 * ACCE P05: Aggregates Prompt Caching telemetry strictly from provider-reported
 * fields (`cachedPromptTokens`, `cacheReadInputTokens`, `cacheCreationInputTokens`).
 * Never fabricates cache hits when a provider omits cache metadata.
 */
export class PromptCacheAnalyticsService {
  private totalRequests = 0;
  private requestsWithCacheData = 0;
  private totalPromptTokens = 0;
  private totalCachedPromptTokens = 0;
  private totalCacheReadInputTokens = 0;
  private totalCacheCreationInputTokens = 0;

  public record(usage?: TokenUsage | null): void {
    if (!usage) return;
    this.totalRequests++;
    this.totalPromptTokens += usage.promptTokens || 0;

    const hasCacheFields =
      usage.cachedPromptTokens !== undefined ||
      usage.cacheReadInputTokens !== undefined ||
      usage.cacheCreationInputTokens !== undefined;

    if (hasCacheFields) {
      this.requestsWithCacheData++;
      this.totalCachedPromptTokens += usage.cachedPromptTokens || 0;
      this.totalCacheReadInputTokens += usage.cacheReadInputTokens || 0;
      this.totalCacheCreationInputTokens += usage.cacheCreationInputTokens || 0;
    }
  }

  public getSummary(): PromptCacheAnalyticsSummary {
    const totalRead =
      this.totalCachedPromptTokens + this.totalCacheReadInputTokens;
    const cacheHitRate =
      this.requestsWithCacheData > 0 && this.totalPromptTokens > 0
        ? Number((totalRead / this.totalPromptTokens).toFixed(4))
        : null;

    return {
      totalRequests: this.totalRequests,
      requestsWithCacheData: this.requestsWithCacheData,
      totalPromptTokens: this.totalPromptTokens,
      totalCachedPromptTokens: this.totalCachedPromptTokens,
      totalCacheReadInputTokens: this.totalCacheReadInputTokens,
      totalCacheCreationInputTokens: this.totalCacheCreationInputTokens,
      cacheHitRate,
    };
  }
}
