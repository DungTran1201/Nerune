import type { DatabaseSync } from "node:sqlite";
import type { IngestionBatchDTO } from "@vrm/platform-contracts";
import type { IngestGrantReader } from "../../../main/ingest-grant-registry.js";
import type { AIRuntimeGateway } from "../../runtime/ai-runtime-gateway.js";
import {
  ClaimSynapseRepository,
  DocumentIngestionRepository,
  EvidenceVersionRepository,
  LearningJobRepository,
  MemoryPolicyRepository,
  TombstoneRepository,
  TopicClaimRepository,
  WorkingMemoryRepository,
} from "../repos/index.js";
import { AutonomousRetrievalService } from "./autonomous-retrieval.service.js";
import { ChangeSetValidator } from "./changeset-validator.service.js";
import { DocumentIngestionService } from "./document-ingestion.service.js";
import {
  LearningJobScheduler,
  type EphemeralLlmConfigResolver,
} from "./learning-job-scheduler.service.js";
import { LocalIndexWorker } from "./local-index-worker.service.js";
import { MemoryGovernanceService } from "./memory-governance.service.js";
import { MemoryIntegrationService } from "./memory-integration.service.js";
import { MemoryPolicyService } from "./memory-policy.service.js";
import { WorkingMemoryService } from "./working-memory.service.js";

export * from "./autonomous-retrieval.service.js";
export * from "./memory-policy.service.js";
export * from "./changeset-validator.service.js";
export * from "./document-ingestion.service.js";
export * from "./memory-governance.service.js";
export * from "./local-attention-router.js";
export * from "./working-memory.service.js";
export * from "./local-index-worker.service.js";
export * from "./memory-integration.service.js";
export * from "./learning-job-scheduler.service.js";
export * from "./graph-projection.js";

/**
 * Modular facade composing the Local-First Autonomous Memory Engine services
 * on top of TypeScript-owned SQLite (`vrm.db`).
 */
export class AutonomousMemoryEngine {
  public readonly policyRepo: MemoryPolicyRepository;
  public readonly topicClaimRepo: TopicClaimRepository;
  public readonly evVerRepo: EvidenceVersionRepository;
  public readonly synRepo: ClaimSynapseRepository;
  public readonly wmRepo: WorkingMemoryRepository;
  public readonly jobRepo: LearningJobRepository;
  public readonly tombRepo: TombstoneRepository;
  public readonly docRepo: DocumentIngestionRepository;

  public readonly policyService: MemoryPolicyService;
  public readonly validator: ChangeSetValidator;
  public readonly governance: MemoryGovernanceService;
  public readonly workingMemory: WorkingMemoryService;
  public readonly retrieval: AutonomousRetrievalService;
  public readonly indexWorker: LocalIndexWorker;
  public readonly integration: MemoryIntegrationService;
  public readonly scheduler: LearningJobScheduler;
  public readonly ingestion: DocumentIngestionService;

  constructor(
    public readonly db: DatabaseSync,
    options: {
      isFileBacked?: boolean;
      runtimeGateway?: AIRuntimeGateway;
      ingestGrantReader?: IngestGrantReader;
    } = {},
  ) {
    this.policyRepo = new MemoryPolicyRepository(db);
    this.topicClaimRepo = new TopicClaimRepository(db);
    this.evVerRepo = new EvidenceVersionRepository(db);
    this.synRepo = new ClaimSynapseRepository(db);
    this.wmRepo = new WorkingMemoryRepository(db);
    this.jobRepo = new LearningJobRepository(db);
    this.tombRepo = new TombstoneRepository(db);
    this.docRepo = new DocumentIngestionRepository(db);

    this.policyService = new MemoryPolicyService(this.policyRepo);
    this.validator = new ChangeSetValidator(
      db,
      this.topicClaimRepo,
      this.evVerRepo,
      this.synRepo,
      this.jobRepo,
      this.tombRepo,
      this.policyService,
    );
    this.governance = new MemoryGovernanceService(
      db,
      this.topicClaimRepo,
      this.evVerRepo,
      this.synRepo,
      this.wmRepo,
      this.jobRepo,
      this.tombRepo,
      this.policyService,
      { isFileBacked: options.isFileBacked, docRepo: this.docRepo },
    );
    this.workingMemory = new WorkingMemoryService(
      db,
      this.wmRepo,
      this.jobRepo,
    );
    this.retrieval = new AutonomousRetrievalService(
      db,
      this.topicClaimRepo,
      this.synRepo,
      this.policyService,
      this.workingMemory,
    );
    this.indexWorker = new LocalIndexWorker(
      db,
      this.topicClaimRepo,
      this.jobRepo,
    );
    const invalidateUserTree = (userId: string) => {
      this.retrieval.invalidateTopicCache(userId);
    };
    this.governance.setTopicTreeChangeListener(invalidateUserTree);
    this.indexWorker.setIndexChangeListener((claimId) => {
      this.retrieval.invalidateClaim(claimId);
    });
    this.indexWorker.setTopicTreeChangeListener(invalidateUserTree);
    this.integration = new MemoryIntegrationService(
      db,
      this.topicClaimRepo,
      this.evVerRepo,
      this.synRepo,
      this.jobRepo,
      this.validator,
      this.indexWorker,
    );
    this.integration.setTopicTreeChangeListener(invalidateUserTree);
    this.scheduler = new LearningJobScheduler(
      this.jobRepo,
      this.topicClaimRepo,
      this.policyService,
      this.workingMemory,
      this.integration,
      this.governance,
      options.runtimeGateway,
      undefined,
      this.docRepo,
    );
    this.scheduler.setTopicTreeChangeListener(invalidateUserTree);
    this.ingestion = new DocumentIngestionService(
      this.docRepo,
      this.jobRepo,
      this.policyService,
      this.scheduler,
      options.ingestGrantReader,
    );
  }

  public setRuntimeGateway(gateway?: AIRuntimeGateway): void {
    this.scheduler.setRuntimeGateway(gateway);
  }

  public setIngestGrantReader(reader?: IngestGrantReader): void {
    this.ingestion.setGrantReader(reader);
  }

  public setIngestionProgressListener(
    listener?: (batch: IngestionBatchDTO) => void,
  ): void {
    this.scheduler.setProgressListener(listener);
    this.ingestion.setProgressListener(listener);
  }

  public setLlmConfigResolver(resolver?: EphemeralLlmConfigResolver): void {
    this.scheduler.setLlmConfigResolver(resolver);
  }

  public async stop(): Promise<void> {
    await this.scheduler.stop();
    this.workingMemory.stop();
  }
}
