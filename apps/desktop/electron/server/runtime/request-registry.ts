import { createLogger } from "../services/logger.js";

const logger = createLogger("RequestRegistry");

export interface TrackedRequest {
  requestId: string;
  userId: string;
  correlationId: string;
  controller: AbortController;
  startedAt: number;
  kind: "chat" | "provider_test" | "memory_rank";
}

export class RequestOverloadedError extends Error {
  constructor(message = "AI runtime concurrency capacity reached") {
    super(message);
    this.name = "RequestOverloadedError";
  }
}

/**
 * Manages concurrent in-flight AI runtime requests, backpressure limits, and per-request cancellation.
 */
export class RequestRegistry {
  private readonly active = new Map<string, TrackedRequest>();
  private totalRequests = 0;
  private failedRequests = 0;
  private queuedCount = 0;
  private readonly maxQueueSize: number;

  constructor(
    private readonly maxConcurrentRequests = 16,
    maxQueueSize = 32,
  ) {
    this.maxQueueSize = maxQueueSize;
  }

  public getStats(): {
    activeRequests: number;
    queuedRequests: number;
    maxConcurrentRequests: number;
    totalRequests: number;
    failedRequests: number;
  } {
    return {
      activeRequests: this.active.size,
      queuedRequests: this.queuedCount,
      maxConcurrentRequests: this.maxConcurrentRequests,
      totalRequests: this.totalRequests,
      failedRequests: this.failedRequests,
    };
  }

  public beginRequest(params: {
    requestId: string;
    userId: string;
    correlationId: string;
    kind: TrackedRequest["kind"];
    parentSignal?: AbortSignal;
    timeoutMs?: number;
  }): {
    controller: AbortController;
    wasTimedOut: () => boolean;
    cleanup: (failed?: boolean) => void;
  } {
    if (this.active.size >= this.maxConcurrentRequests) {
      throw new RequestOverloadedError(
        `AI runtime is at maximum concurrency (${this.maxConcurrentRequests})`,
      );
    }

    this.totalRequests++;
    const controller = new AbortController();
    let timedOut = false;

    const timer =
      params.timeoutMs && params.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort(new Error("PROVIDER_REQUEST_TIMEOUT"));
          }, params.timeoutMs)
        : null;

    const onParentAbort = () => {
      if (!controller.signal.aborted) {
        controller.abort(
          params.parentSignal?.reason || new Error("CLIENT_DISCONNECTED"),
        );
      }
    };
    params.parentSignal?.addEventListener("abort", onParentAbort, {
      once: true,
    });

    this.active.set(params.requestId, {
      requestId: params.requestId,
      userId: params.userId,
      correlationId: params.correlationId,
      controller,
      startedAt: Date.now(),
      kind: params.kind,
    });

    let cleaned = false;
    return {
      controller,
      wasTimedOut: () => timedOut,
      cleanup: (failed = false) => {
        if (cleaned) return;
        cleaned = true;
        if (timer) clearTimeout(timer);
        params.parentSignal?.removeEventListener("abort", onParentAbort);
        this.active.delete(params.requestId);
        if (failed) this.failedRequests++;
      },
    };
  }

  public cancelRequest(
    requestId: string,
    userId: string,
    reason = "USER_CANCELLED",
  ): { found: boolean; cancelled: boolean } {
    const entry = this.active.get(requestId);
    if (!entry) {
      return { found: false, cancelled: false };
    }
    if (entry.userId !== userId) {
      return { found: false, cancelled: false };
    }
    if (!entry.controller.signal.aborted) {
      entry.controller.abort(new Error(reason));
      logger.info("request_cancelled", {
        requestId,
        correlationId: entry.correlationId,
        meta: { reason },
      });
    }
    return { found: true, cancelled: true };
  }

  public abortAll(reason = "RUNTIME_SHUTDOWN"): number {
    let count = 0;
    for (const entry of this.active.values()) {
      if (!entry.controller.signal.aborted) {
        entry.controller.abort(new Error(reason));
        count++;
      }
    }
    this.active.clear();
    return count;
  }

  public canAcceptMore(): boolean {
    return (
      this.active.size < this.maxConcurrentRequests &&
      this.queuedCount < this.maxQueueSize
    );
  }
}
