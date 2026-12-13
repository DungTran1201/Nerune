import type { DatabaseSync } from "node:sqlite";
import { ContextAssemblerService } from "./context-assembler.service.js";
import { ContextCompressorService } from "./context-compressor.service.js";
import { ContextConfigService } from "./context-config.service.js";
import { ContextSnapshotService } from "./context-snapshot.service.js";
import { ConversationExtractorService } from "./conversation-extractor.service.js";

export * from "./context-assembler.service.js";
export * from "./context-compressor.service.js";
export * from "./context-config.service.js";
export * from "./context-snapshot.service.js";
export * from "./conversation-extractor.service.js";

/**
 * Facade coordinating Context Management configuration, extraction,
 * compression, versioned SQLite snapshots, and token-budgeted assembly.
 */
export class ContextManagementEngine {
  public readonly configs: ContextConfigService;
  public readonly extractor: ConversationExtractorService;
  public readonly compressor: ContextCompressorService;
  public readonly snapshots: ContextSnapshotService;
  public readonly assembler: ContextAssemblerService;

  constructor(db: DatabaseSync) {
    this.configs = new ContextConfigService(db);
    this.extractor = new ConversationExtractorService(db);
    this.compressor = new ContextCompressorService();
    this.snapshots = new ContextSnapshotService(db);
    this.assembler = new ContextAssemblerService(
      this.extractor,
      this.compressor,
      this.snapshots,
    );
  }
}
