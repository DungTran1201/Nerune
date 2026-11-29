import type { AIRuntimeGateway } from "./ai-runtime-gateway.js";
import { RequestRegistry } from "./request-registry.js";
import { createLogger } from "../services/logger.js";

const logger = createLogger("RuntimeLifecycle");

/**
 * Coordinates the active AIRuntimeGateway, RequestRegistry, and clean shutdown.
 */
export class RuntimeLifecycleManager {
  private disposed = false;

  constructor(
    public readonly gateway: AIRuntimeGateway,
    public readonly requestRegistry: RequestRegistry,
  ) {}

  public isDisposed(): boolean {
    return this.disposed;
  }

  public async shutdown(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const aborted = this.requestRegistry.abortAll("SERVER_SHUTDOWN");
    logger.info("runtime_shutting_down", {
      meta: { gateway: this.gateway.name, abortedRequests: aborted },
    });
    await this.gateway.dispose();
  }
}
