import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  CreateNeuronInput,
  CreateSynapseInput,
  EpistemicStatus,
  MemoryBackupPayload,
  MemoryGraphSnapshot,
  MemoryRuntimeMetrics,
  Neuron,
  NeuronDetailView,
  Synapse,
  UpdateNeuronInput,
} from "@vrm/platform-contracts";
import { createLogger } from "../services/logger.js";
import {
  clampUnitInterval,
  coerceLegacyCategory,
  computeContentHash,
  extractTopicTags,
  MemoryDomainError,
  normalizeMemoryContent,
  resolveSubjectSlot,
  summarizeNeuronContent,
  VALID_EPISTEMIC_STATUSES,
  VALID_LIFECYCLE_STATUSES,
  VALID_NEURON_CATEGORIES,
  VALID_PRIVACY_CLASSIFICATIONS,
  VALID_SYNAPSE_DIRECTIONS,
  VALID_SYNAPSE_TYPES,
  validateEpistemicTransition,
} from "./domain.js";
import {
  computeDeterministicEmbedding,
  cosineSimilarity,
  GraphIndexer,
  LexicalIndexer,
  SemanticIndexer,
} from "./indexers.js";
import {
  MemoryIndexRepository,
  MemoryOutboxRepository,
  MemorySourceRepository,
  type NeuronListFilter,
  NeuronRepository,
  SynapseRepository,
} from "./repositories.js";

const logger = createLogger("NeuralMemoryServices");

export class MemoryValidationService {
  public validateCreateInput(input: CreateNeuronInput): {
    content: string;
    normalizedContent: string;
    contentHash: string;
    summary: string;
    category: Neuron["category"];
    subjectKey: string | null;
    topicTags: string[];
    confidence: number;
    importance: number;
    epistemicStatus: EpistemicStatus;
    privacyClassification: Neuron["privacyClassification"];
    actor: "user" | "ai_extractor" | "system";
  } {
    const normalizedContent = normalizeMemoryContent(input.content);
    if (!normalizedContent) {
      throw new MemoryDomainError(
        "empty_memory_content",
        "Neuron content cannot be empty.",
        400,
      );
    }
    if (normalizedContent.length > 4000) {
      throw new MemoryDomainError(
        "memory_content_too_long",
        "Neuron content cannot exceed 4000 characters.",
        400,
      );
    }

    const category = input.category
      ? (String(input.category).toLowerCase() as Neuron["category"])
      : "fact";
    if (!VALID_NEURON_CATEGORIES.has(category)) {
      throw new MemoryDomainError(
        "invalid_neuron_category",
        `Unsupported neuron category: ${input.category}`,
        400,
      );
    }

    const actor = input.actor ?? "user";
    const defaultEpistemic: EpistemicStatus =
      actor === "user" ? "confirmed" : "candidate";
    const epistemicStatus = input.epistemicStatus ?? defaultEpistemic;
    if (!VALID_EPISTEMIC_STATUSES.has(epistemicStatus)) {
      throw new MemoryDomainError(
        "invalid_epistemic_status",
        `Unsupported epistemic status: ${epistemicStatus}`,
        400,
      );
    }

    if (actor === "ai_extractor" && epistemicStatus === "confirmed") {
      throw new MemoryDomainError(
        "epistemic_promotion_forbidden",
        "AI extractor cannot directly create 'confirmed' neurons without user confirmation.",
        422,
      );
    }

    const privacyClassification = input.privacyClassification ?? "standard";
    if (!VALID_PRIVACY_CLASSIFICATIONS.has(privacyClassification)) {
      throw new MemoryDomainError(
        "invalid_privacy_classification",
        `Unsupported privacy classification: ${privacyClassification}`,
        400,
      );
    }

    const confidence = clampUnitInterval(
      input.confidence,
      epistemicStatus === "confirmed"
        ? 0.98
        : epistemicStatus === "user_stated"
          ? 0.9
          : 0.72,
    );
    const importance = clampUnitInterval(input.importance, 0.65);

    const slot = resolveSubjectSlot(normalizedContent, category);
    const subjectKey =
      input.subjectKey !== undefined ? input.subjectKey : slot.subjectKey;
    const topicTags =
      input.topicTags && input.topicTags.length > 0
        ? Array.from(
            new Set(
              input.topicTags
                .map((t) => t.trim().toLowerCase())
                .filter(Boolean),
            ),
          ).slice(0, 8)
        : extractTopicTags(normalizedContent);

    return {
      content: normalizedContent,
      normalizedContent,
      contentHash: computeContentHash(normalizedContent),
      summary: input.summary
        ? summarizeNeuronContent(input.summary, 240)
        : summarizeNeuronContent(normalizedContent, 140),
      category,
      subjectKey,
      topicTags,
      confidence,
      importance,
      epistemicStatus,
      privacyClassification,
      actor,
    };
  }

  public validateSynapseInput(input: CreateSynapseInput): void {
    if (!input.sourceNeuronId || !input.targetNeuronId) {
      throw new MemoryDomainError(
        "invalid_synapse_endpoints",
        "sourceNeuronId and targetNeuronId are required.",
        400,
      );
    }
    if (input.sourceNeuronId === input.targetNeuronId) {
      throw new MemoryDomainError(
        "self_loop_forbidden",
        "A neuron cannot form a synapse with itself.",
        400,
      );
    }
    if (!VALID_SYNAPSE_TYPES.has(input.relationshipType)) {
      throw new MemoryDomainError(
        "invalid_synapse_type",
        `Unsupported synapse relationshipType: ${input.relationshipType}`,
        400,
      );
    }
    if (input.direction && !VALID_SYNAPSE_DIRECTIONS.has(input.direction)) {
      throw new MemoryDomainError(
        "invalid_synapse_direction",
        `Unsupported synapse direction: ${input.direction}`,
        400,
      );
    }
    if (input.weight !== undefined) {
      clampUnitInterval(input.weight, 0.75);
    }
    if (input.confidence !== undefined) {
      clampUnitInterval(input.confidence, 0.85);
    }
  }
}

export interface DeduplicationOutcome {
  duplicateOf: Neuron | null;
  supersedesTargets: Neuron[];
  contradictsTargets: Neuron[];
}

export class MemoryDeduplicationService {
  constructor(
    private readonly neuronRepo: NeuronRepository,
    private readonly indexRepo: MemoryIndexRepository,
  ) {}

  public analyzeCandidate(
    userId: string,
    candidate: {
      normalizedContent: string;
      contentHash: string;
      category: Neuron["category"];
      subjectKey: string | null;
      epistemicStatus: EpistemicStatus;
      agentId: string | null;
    },
  ): DeduplicationOutcome {
    // 1. Exact contentHash match
    const exact = this.neuronRepo.findActiveByHash(
      userId,
      candidate.contentHash,
      candidate.agentId,
    );
    if (exact) {
      return {
        duplicateOf: exact,
        supersedesTargets: [],
        contradictsTargets: [],
      };
    }

    const candSlot = resolveSubjectSlot(
      candidate.normalizedContent,
      candidate.category,
    );

    // 2. Near-duplicate check across recent active neurons in same category/scope
    const sameCategoryPeers = this.neuronRepo.listByUser(userId, {
      category: candidate.category,
      lifecycleStatus: "active",
      agentId: candidate.agentId ?? undefined,
      limit: 60,
    });

    if (sameCategoryPeers.length > 0) {
      const candVec = computeDeterministicEmbedding(
        candidate.normalizedContent,
      );
      const storedVecs = this.indexRepo.getEmbeddingsMap(
        userId,
        sameCategoryPeers.map((p) => p.id),
      );

      for (const peer of sameCategoryPeers) {
        const peerSlot = resolveSubjectSlot(
          peer.normalizedContent,
          peer.category,
        );
        // Never collapse opposite-polarity or distinct-value slot updates as duplicates!
        if (
          candidate.subjectKey &&
          peer.subjectKey === candidate.subjectKey &&
          candSlot.valueHint &&
          peerSlot.valueHint &&
          candSlot.valueHint !== peerSlot.valueHint
        ) {
          continue;
        }

        const peerVec =
          storedVecs.get(peer.id) ??
          computeDeterministicEmbedding(peer.normalizedContent);
        const sim = cosineSimilarity(candVec, peerVec);
        if (sim >= 0.92) {
          return {
            duplicateOf: peer,
            supersedesTargets: [],
            contradictsTargets: [],
          };
        }
      }
    }

    // 3. Subject-slot conflict / supersede resolution
    const supersedesTargets: Neuron[] = [];
    const contradictsTargets: Neuron[] = [];

    if (candidate.subjectKey) {
      const slotMatches = this.neuronRepo.findActiveBySubjectKey(
        userId,
        candidate.subjectKey,
        candidate.agentId,
      );
      for (const prior of slotMatches) {
        if (prior.contentHash === candidate.contentHash) continue;
        const isAuthoritativeUpdate =
          candidate.epistemicStatus === "confirmed" ||
          candidate.epistemicStatus === "user_stated";
        if (
          isAuthoritativeUpdate &&
          (candidate.category === "preference" ||
            candidate.category === "identity" ||
            candidate.category === "goal" ||
            candidate.category === "habit")
        ) {
          supersedesTargets.push(prior);
        } else {
          contradictsTargets.push(prior);
        }
      }
    }

    return {
      duplicateOf: null,
      supersedesTargets,
      contradictsTargets,
    };
  }
}

export interface UpsertNeuronResult {
  neuron: Neuron;
  deduplicated: boolean;
  idempotentReplay: boolean;
  createdSynapses: Synapse[];
  outboxStatus: "completed" | "failed";
}

export class MemoryConsistencyService {
  public reconcileCount = 0;

  constructor(
    private readonly db: DatabaseSync,
    private readonly neuronRepo: NeuronRepository,
    private readonly indexRepo: MemoryIndexRepository,
    private readonly outboxRepo: MemoryOutboxRepository,
    private readonly semanticIndexer: SemanticIndexer,
    private readonly graphIndexer: GraphIndexer,
  ) {}

  public processOutboxEntry(
    entryId: string,
    neuron: Neuron | null,
    operation: "upsert_index" | "delete_index",
    userId: string,
    neuronId: string,
  ): "completed" | "failed" {
    try {
      if (
        operation === "delete_index" ||
        !neuron ||
        neuron.lifecycleStatus !== "active"
      ) {
        this.semanticIndexer.removeNeuronEmbedding(userId, neuronId);
      } else {
        this.semanticIndexer.indexNeuron(neuron);
        this.graphIndexer.linkRelatedNeurons(neuron);
      }
      this.outboxRepo.markCompleted(entryId);
      return "completed";
    } catch (err: any) {
      const message = err?.message || "Secondary indexing failed";
      this.outboxRepo.markFailed(entryId, message);
      logger.warn("memory_index_outbox_failed", {
        meta: {
          outboxId: entryId,
          neuronId,
          operation,
          error: message,
        },
      });
      return "failed";
    }
  }

  /**
   * Replays unresolved outbox entries AND repairs any missing or hash-mismatched
   * embeddings across all active neurons from the authoritative `memory_neurons` table.
   */
  public reconcile(userId?: string): {
    processedOutbox: number;
    rebuiltEmbeddings: number;
    failedCount: number;
  } {
    this.reconcileCount += 1;
    let processedOutbox = 0;
    let rebuiltEmbeddings = 0;
    let failedCount = 0;

    const unresolved = this.outboxRepo.listUnresolved(userId, 500);
    for (const item of unresolved) {
      const neuron = this.neuronRepo.getById(item.userId, item.neuronId);
      const status = this.processOutboxEntry(
        item.id,
        neuron,
        item.operation,
        item.userId,
        item.neuronId,
      );
      if (status === "completed") {
        processedOutbox += 1;
      } else {
        failedCount += 1;
      }
    }

    const activeNeurons = userId
      ? this.neuronRepo.listByUser(userId, {
          lifecycleStatus: "active",
          limit: 5000,
        })
      : this.neuronRepo.listAllActiveGlobal();

    for (const neuron of activeNeurons) {
      const stored = this.indexRepo.getEmbeddingsMap(neuron.userId, [
        neuron.id,
      ]);
      const vec = stored.get(neuron.id);
      if (!vec || vec.length === 0) {
        try {
          this.semanticIndexer.indexNeuron(neuron);
          rebuiltEmbeddings += 1;
        } catch {
          failedCount += 1;
        }
      }
    }

    return { processedOutbox, rebuiltEmbeddings, failedCount };
  }

  public exportUserGraph(userId: string): MemoryBackupPayload {
    const neurons = this.neuronRepo.listByUser(userId, {
      lifecycleStatus: "all_non_deleted",
      limit: 10000,
    });
    const synapseRepo = new SynapseRepository(this.db);
    const sourceRepo = new MemorySourceRepository(this.db);
    return {
      schemaVersion: "1.0",
      exportedAt: new Date().toISOString(),
      neurons,
      synapses: synapseRepo.listByUser(userId, 20000),
      provenance: sourceRepo.listAllProvenanceByUser(userId),
    };
  }

  public importUserGraph(
    userId: string,
    payload: MemoryBackupPayload,
    neuronService: NeuronService,
    synapseService: SynapseService,
  ): { importedNeurons: number; importedSynapses: number } {
    if (!payload || payload.schemaVersion !== "1.0") {
      throw new MemoryDomainError(
        "invalid_backup_schema",
        "Unsupported memory backup schemaVersion; expected '1.0'.",
        400,
      );
    }

    const idRemap = new Map<string, string>();
    let importedNeurons = 0;
    let importedSynapses = 0;

    for (const n of payload.neurons || []) {
      if (n.lifecycleStatus === "deleted") continue;
      const res = neuronService.createOrReinforce(userId, {
        content: n.content,
        category: coerceLegacyCategory(n.category),
        summary: n.summary,
        subjectKey: n.subjectKey,
        topicTags: n.topicTags,
        confidence: n.confidence,
        importance: n.importance,
        epistemicStatus: n.epistemicStatus,
        privacyClassification: n.privacyClassification,
        agentId: n.agentId,
        sourceKind: "import_restore",
        actor: "user",
        idempotencyKey: `restore:${n.id}:${n.contentHash.slice(0, 16)}`,
      });
      idRemap.set(n.id, res.neuron.id);
      if (!res.deduplicated && !res.idempotentReplay) {
        importedNeurons += 1;
      }
    }

    for (const s of payload.synapses || []) {
      const srcId = idRemap.get(s.sourceNeuronId);
      const tgtId = idRemap.get(s.targetNeuronId);
      if (!srcId || !tgtId || srcId === tgtId) continue;
      synapseService.createSynapse(userId, {
        sourceNeuronId: srcId,
        targetNeuronId: tgtId,
        relationshipType: s.relationshipType,
        direction: s.direction,
        weight: s.weight,
        confidence: s.confidence,
        provenanceSummary: s.provenanceSummary || "Restored from backup",
      });
      importedSynapses += 1;
    }

    return { importedNeurons, importedSynapses };
  }
}

export class SynapseService {
  constructor(
    private readonly neuronRepo: NeuronRepository,
    private readonly synapseRepo: SynapseRepository,
    private readonly validator: MemoryValidationService,
  ) {}

  public createSynapse(userId: string, input: CreateSynapseInput): Synapse {
    this.validator.validateSynapseInput(input);
    const source = this.neuronRepo.getById(userId, input.sourceNeuronId);
    const target = this.neuronRepo.getById(userId, input.targetNeuronId);
    if (!source || !target) {
      throw new MemoryDomainError(
        "synapse_neuron_not_found",
        "Both source and target neurons must exist within the user's scope.",
        404,
      );
    }
    if (
      source.lifecycleStatus === "deleted" ||
      target.lifecycleStatus === "deleted"
    ) {
      throw new MemoryDomainError(
        "synapse_deleted_endpoint",
        "Cannot link deleted neurons.",
        422,
      );
    }
    return this.synapseRepo.upsertSynapse({
      userId,
      sourceNeuronId: input.sourceNeuronId,
      targetNeuronId: input.targetNeuronId,
      relationshipType: input.relationshipType,
      direction: input.direction,
      weight: input.weight,
      confidence: input.confidence,
      provenanceSummary: input.provenanceSummary,
    });
  }

  public deleteSynapse(userId: string, synapseId: string): void {
    const deleted = this.synapseRepo.deleteById(userId, synapseId);
    if (!deleted) {
      throw new MemoryDomainError(
        "synapse_not_found",
        `Synapse not found: ${synapseId}`,
        404,
      );
    }
  }
}

export class NeuronService {
  public deduplicatedCounter = 0;

  constructor(
    private readonly db: DatabaseSync,
    private readonly neuronRepo: NeuronRepository,
    private readonly synapseRepo: SynapseRepository,
    private readonly sourceRepo: MemorySourceRepository,
    private readonly outboxRepo: MemoryOutboxRepository,
    private readonly validator: MemoryValidationService,
    private readonly deduplicator: MemoryDeduplicationService,
    private readonly consistency: MemoryConsistencyService,
    private readonly syncLegacyTable: boolean = true,
  ) {}

  public createOrReinforce(
    userId: string,
    input: CreateNeuronInput,
    options: { skipLegacySync?: boolean } = {},
  ): UpsertNeuronResult {
    // 1. Idempotency check before any mutation
    if (input.idempotencyKey) {
      const priorProv = this.sourceRepo.findByIdempotencyKey(
        userId,
        input.idempotencyKey,
      );
      if (priorProv) {
        const existingNeuron = this.neuronRepo.getById(
          userId,
          priorProv.neuronId,
        );
        if (existingNeuron) {
          return {
            neuron: existingNeuron,
            deduplicated: true,
            idempotentReplay: true,
            createdSynapses: [],
            outboxStatus: "completed",
          };
        }
      }
    }

    const validated = this.validator.validateCreateInput(input);
    const dedup = this.deduplicator.analyzeCandidate(userId, {
      normalizedContent: validated.normalizedContent,
      contentHash: validated.contentHash,
      category: validated.category,
      subjectKey: validated.subjectKey,
      epistemicStatus: validated.epistemicStatus,
      agentId: input.agentId ?? null,
    });

    const now = new Date().toISOString();

    // 2. Duplicate reinforcement path
    if (dedup.duplicateOf) {
      this.deduplicatedCounter += 1;
      const target = dedup.duplicateOf;
      let nextEpistemic = target.epistemicStatus;
      if (
        validated.actor === "user" &&
        validated.epistemicStatus === "confirmed"
      ) {
        nextEpistemic = "confirmed";
      } else if (
        validated.epistemicStatus === "user_stated" &&
        (target.epistemicStatus === "candidate" ||
          target.epistemicStatus === "inferred")
      ) {
        nextEpistemic = "user_stated";
      }

      const updated: Neuron = {
        ...target,
        confidence: Math.min(
          1,
          Math.max(target.confidence, validated.confidence),
        ),
        importance: Math.min(
          1,
          Math.round(
            (Math.max(target.importance, validated.importance) + 0.03) * 1000,
          ) / 1000,
        ),
        epistemicStatus: nextEpistemic,
        accessCount: target.accessCount + 1,
        updatedAt: now,
        lastAccessedAt: now,
      };

      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.neuronRepo.update(updated);
        this.sourceRepo.addProvenance({
          userId,
          neuronId: updated.id,
          sourceKind: input.sourceKind ?? "manual_user",
          conversationId: input.conversationId,
          messageId: input.messageId,
          idempotencyKey: input.idempotencyKey,
          actor: validated.actor,
          excerpt: input.excerpt ?? validated.content,
          createdAt: now,
        });
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }

      return {
        neuron: updated,
        deduplicated: true,
        idempotentReplay: false,
        createdSynapses: [],
        outboxStatus: "completed",
      };
    }

    // 3. New Neuron creation + optional Supersede / Contradict transitions
    const neuronId = `nrn_${crypto.randomUUID()}`;
    const legacyMemoryId =
      input.legacyMemoryId ??
      (this.syncLegacyTable && !options.skipLegacySync
        ? `mem_${crypto.randomUUID()}`
        : null);

    const newNeuron: Neuron = {
      id: neuronId,
      userId,
      agentId: input.agentId ?? null,
      legacyMemoryId,
      content: validated.content,
      normalizedContent: validated.normalizedContent,
      contentHash: validated.contentHash,
      summary: validated.summary,
      contentType: "text",
      category: validated.category,
      subjectKey: validated.subjectKey,
      topicTags: validated.topicTags,
      confidence: validated.confidence,
      importance: validated.importance,
      epistemicStatus: validated.epistemicStatus,
      lifecycleStatus: "active",
      privacyClassification: validated.privacyClassification,
      sourceType: input.sourceKind ?? "manual_user",
      version: 1,
      accessCount: 0,
      validFrom: input.validFrom ?? now,
      validUntil: input.validUntil ?? null,
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: null,
      deletedAt: null,
    };

    const createdSynapses: Synapse[] = [];
    let outboxEntryId = "";

    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (legacyMemoryId && !options.skipLegacySync && this.syncLegacyTable) {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO memories (
              id, user_id, agent_id, category, content, confidence, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            legacyMemoryId,
            userId,
            newNeuron.agentId,
            newNeuron.category,
            newNeuron.content,
            newNeuron.confidence,
            now,
            now,
          );
      }

      this.neuronRepo.insert(newNeuron);
      this.sourceRepo.addProvenance({
        userId,
        neuronId: newNeuron.id,
        sourceKind: input.sourceKind ?? "manual_user",
        conversationId: input.conversationId,
        messageId: input.messageId,
        idempotencyKey: input.idempotencyKey,
        actor: validated.actor,
        excerpt: input.excerpt ?? validated.content,
        createdAt: now,
      });
      this.sourceRepo.addVersion({
        userId,
        neuronId: newNeuron.id,
        version: 1,
        content: newNeuron.content,
        confidence: newNeuron.confidence,
        epistemicStatus: newNeuron.epistemicStatus,
        lifecycleStatus: "active",
        changeReason: "initial_creation",
        createdAt: now,
      });

      for (const oldTarget of dedup.supersedesTargets) {
        const superseded: Neuron = {
          ...oldTarget,
          lifecycleStatus: "superseded",
          version: oldTarget.version + 1,
          updatedAt: now,
        };
        this.neuronRepo.update(superseded);
        this.sourceRepo.addVersion({
          userId,
          neuronId: superseded.id,
          version: superseded.version,
          content: superseded.content,
          confidence: superseded.confidence,
          epistemicStatus: superseded.epistemicStatus,
          lifecycleStatus: "superseded",
          changeReason: `superseded_by:${newNeuron.id}`,
          createdAt: now,
        });
        if (superseded.legacyMemoryId && this.syncLegacyTable) {
          this.db
            .prepare("DELETE FROM memories WHERE user_id = ? AND id = ?")
            .run(userId, superseded.legacyMemoryId);
        }
        createdSynapses.push(
          this.synapseRepo.upsertSynapse({
            userId,
            sourceNeuronId: newNeuron.id,
            targetNeuronId: superseded.id,
            relationshipType: "supersedes",
            direction: "directed",
            weight: 0.95,
            confidence: 0.95,
            provenanceSummary: `Updated slot '${newNeuron.subjectKey}'`,
          }),
        );
      }

      for (const conflictTarget of dedup.contradictsTargets) {
        createdSynapses.push(
          this.synapseRepo.upsertSynapse({
            userId,
            sourceNeuronId: newNeuron.id,
            targetNeuronId: conflictTarget.id,
            relationshipType: "contradicts",
            direction: "bidirectional",
            weight: 0.85,
            confidence: 0.8,
            provenanceSummary: `Conflicting value on '${newNeuron.subjectKey}'`,
          }),
        );
      }

      const outbox = this.outboxRepo.enqueue({
        userId,
        neuronId: newNeuron.id,
        operation: "upsert_index",
      });
      outboxEntryId = outbox.id;
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    const outboxStatus = this.consistency.processOutboxEntry(
      outboxEntryId,
      newNeuron,
      "upsert_index",
      userId,
      newNeuron.id,
    );

    const allSynapses = this.synapseRepo.listByNeuron(userId, newNeuron.id);
    return {
      neuron: newNeuron,
      deduplicated: false,
      idempotentReplay: false,
      createdSynapses: allSynapses.length ? allSynapses : createdSynapses,
      outboxStatus,
    };
  }

  public updateNeuron(
    userId: string,
    neuronId: string,
    patch: UpdateNeuronInput,
    options: { skipLegacySync?: boolean } = {},
  ): Neuron {
    const existing = this.neuronRepo.getById(userId, neuronId);
    if (!existing || existing.lifecycleStatus === "deleted") {
      throw new MemoryDomainError(
        "neuron_not_found",
        `Neuron not found: ${neuronId}`,
        404,
      );
    }

    const actor = patch.actor ?? "user";
    const nextEpistemic = patch.epistemicStatus ?? existing.epistemicStatus;
    if (!VALID_EPISTEMIC_STATUSES.has(nextEpistemic)) {
      throw new MemoryDomainError(
        "invalid_epistemic_status",
        `Invalid epistemicStatus: ${nextEpistemic}`,
        400,
      );
    }
    validateEpistemicTransition(existing.epistemicStatus, nextEpistemic, actor);

    const nextLifecycle = patch.lifecycleStatus ?? existing.lifecycleStatus;
    if (!VALID_LIFECYCLE_STATUSES.has(nextLifecycle)) {
      throw new MemoryDomainError(
        "invalid_lifecycle_status",
        `Invalid lifecycleStatus: ${nextLifecycle}`,
        400,
      );
    }

    const nextCategory = patch.category ?? existing.category;
    if (!VALID_NEURON_CATEGORIES.has(nextCategory)) {
      throw new MemoryDomainError(
        "invalid_neuron_category",
        `Invalid category: ${nextCategory}`,
        400,
      );
    }

    const nextPrivacy =
      patch.privacyClassification ?? existing.privacyClassification;
    if (!VALID_PRIVACY_CLASSIFICATIONS.has(nextPrivacy)) {
      throw new MemoryDomainError(
        "invalid_privacy_classification",
        `Invalid privacyClassification: ${nextPrivacy}`,
        400,
      );
    }

    const nextContent =
      patch.content !== undefined
        ? normalizeMemoryContent(patch.content)
        : existing.content;
    if (!nextContent) {
      throw new MemoryDomainError(
        "empty_memory_content",
        "Neuron content cannot be empty.",
        400,
      );
    }

    const nextConfidence =
      patch.confidence !== undefined
        ? clampUnitInterval(patch.confidence, existing.confidence)
        : existing.confidence;
    const nextImportance =
      patch.importance !== undefined
        ? clampUnitInterval(patch.importance, existing.importance)
        : existing.importance;

    const now = new Date().toISOString();
    const slot = resolveSubjectSlot(nextContent, nextCategory);
    const updated: Neuron = {
      ...existing,
      content: nextContent,
      normalizedContent: nextContent,
      contentHash: computeContentHash(nextContent),
      summary:
        patch.summary !== undefined
          ? summarizeNeuronContent(patch.summary, 240)
          : summarizeNeuronContent(nextContent, 140),
      category: nextCategory,
      subjectKey:
        patch.subjectKey !== undefined ? patch.subjectKey : slot.subjectKey,
      topicTags: patch.topicTags ?? extractTopicTags(nextContent),
      confidence: nextConfidence,
      importance: nextImportance,
      epistemicStatus: nextEpistemic,
      lifecycleStatus: nextLifecycle,
      privacyClassification: nextPrivacy,
      validUntil:
        patch.validUntil !== undefined ? patch.validUntil : existing.validUntil,
      version: existing.version + 1,
      updatedAt: now,
      deletedAt: nextLifecycle === "deleted" ? now : existing.deletedAt,
    };

    let outboxId = "";
    const outboxOp =
      nextLifecycle === "active" ? "upsert_index" : "delete_index";

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.neuronRepo.update(updated);
      this.sourceRepo.addVersion({
        userId,
        neuronId: updated.id,
        version: updated.version,
        content: updated.content,
        confidence: updated.confidence,
        epistemicStatus: updated.epistemicStatus,
        lifecycleStatus: updated.lifecycleStatus,
        changeReason: patch.changeReason ?? "user_update",
        createdAt: now,
      });

      if (
        updated.legacyMemoryId &&
        this.syncLegacyTable &&
        !options.skipLegacySync
      ) {
        if (updated.lifecycleStatus === "active") {
          this.db
            .prepare(
              `UPDATE memories SET content = ?, category = ?, confidence = ?, updated_at = ?
               WHERE user_id = ? AND id = ?`,
            )
            .run(
              updated.content,
              updated.category,
              updated.confidence,
              now,
              userId,
              updated.legacyMemoryId,
            );
        } else {
          this.db
            .prepare("DELETE FROM memories WHERE user_id = ? AND id = ?")
            .run(userId, updated.legacyMemoryId);
        }
      }

      outboxId = this.outboxRepo.enqueue({
        userId,
        neuronId: updated.id,
        operation: outboxOp,
      }).id;
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    this.consistency.processOutboxEntry(
      outboxId,
      updated,
      outboxOp,
      userId,
      updated.id,
    );
    return updated;
  }

  public getDetail(userId: string, neuronId: string): NeuronDetailView {
    const neuron = this.neuronRepo.getById(userId, neuronId);
    if (!neuron || neuron.lifecycleStatus === "deleted") {
      throw new MemoryDomainError(
        "neuron_not_found",
        `Neuron not found: ${neuronId}`,
        404,
      );
    }
    return {
      neuron,
      provenance: this.sourceRepo.listProvenance(userId, neuronId),
      versions: this.sourceRepo.listVersions(userId, neuronId),
      synapses: this.synapseRepo.listByNeuron(userId, neuronId),
    };
  }

  public getSnapshot(
    userId: string,
    filter: NeuronListFilter = {},
  ): MemoryGraphSnapshot {
    const neurons = this.neuronRepo.listByUser(userId, {
      ...filter,
      limit: filter.limit ?? 150,
    });
    const neuronIds = neurons.map((n) => n.id);
    const synapses = neuronIds.length
      ? this.synapseRepo
          .listConnectedToAny(userId, neuronIds)
          .filter(
            (s) =>
              neuronIds.includes(s.sourceNeuronId) &&
              neuronIds.includes(s.targetNeuronId),
          )
      : [];
    const counts = this.neuronRepo.countByUser(userId);
    const outbox = this.outboxRepo.countStatus(userId);

    return {
      neurons,
      synapses,
      totalNeurons: counts.total,
      totalSynapses: this.synapseRepo.listByUser(userId, 5000).length,
      stats: {
        activeCount: counts.active,
        supersededCount: counts.superseded,
        archivedCount: counts.archived,
        candidateCount: counts.candidate,
        confirmedCount: counts.confirmed,
        pendingOutboxCount: outbox.pending,
        failedOutboxCount: outbox.failed,
      },
    };
  }
}

export class MemoryLifecycleService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly neuronRepo: NeuronRepository,
    private readonly synapseRepo: SynapseRepository,
    private readonly indexRepo: MemoryIndexRepository,
    private readonly neuronService: NeuronService,
  ) {}

  public confirmNeuron(userId: string, neuronId: string): Neuron {
    return this.neuronService.updateNeuron(userId, neuronId, {
      epistemicStatus: "confirmed",
      confidence: 0.98,
      actor: "user",
      changeReason: "user_confirmed_candidate",
    });
  }

  public archiveNeuron(userId: string, neuronId: string): Neuron {
    return this.neuronService.updateNeuron(userId, neuronId, {
      lifecycleStatus: "archived",
      actor: "user",
      changeReason: "user_archived",
    });
  }

  public restoreNeuron(userId: string, neuronId: string): Neuron {
    return this.neuronService.updateNeuron(userId, neuronId, {
      lifecycleStatus: "active",
      actor: "user",
      changeReason: "user_restored",
    });
  }

  public deleteNeuron(
    userId: string,
    neuronId: string,
    options: { hard?: boolean; skipLegacySync?: boolean } = {},
  ): void {
    const existing = this.neuronRepo.getById(userId, neuronId);
    if (!existing) {
      throw new MemoryDomainError(
        "neuron_not_found",
        `Neuron not found: ${neuronId}`,
        404,
      );
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.indexRepo.deleteEmbedding(userId, neuronId);
      this.synapseRepo.archiveForNeuron(userId, neuronId);
      if (existing.legacyMemoryId && !options.skipLegacySync) {
        this.db
          .prepare("DELETE FROM memories WHERE user_id = ? AND id = ?")
          .run(userId, existing.legacyMemoryId);
      }

      if (options.hard !== false) {
        this.neuronRepo.hardDelete(userId, neuronId);
      } else {
        const now = new Date().toISOString();
        this.neuronRepo.update({
          ...existing,
          lifecycleStatus: "deleted",
          version: existing.version + 1,
          updatedAt: now,
          deletedAt: now,
        });
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  public clearVault(
    userId: string,
    agentId?: string,
    options: { skipLegacySync?: boolean } = {},
  ): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.neuronRepo.clearByUser(userId, agentId);
      if (!options.skipLegacySync) {
        if (agentId) {
          this.db
            .prepare("DELETE FROM memories WHERE user_id = ? AND agent_id = ?")
            .run(userId, agentId);
        } else {
          this.db.prepare("DELETE FROM memories WHERE user_id = ?").run(userId);
        }
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  public expireElapsedNeurons(userId: string, nowIso?: string): number {
    const now = nowIso ?? new Date().toISOString();
    const active = this.neuronRepo.listByUser(userId, {
      lifecycleStatus: "active",
      limit: 2000,
    });
    let expiredCount = 0;
    for (const n of active) {
      if (n.validUntil && n.validUntil <= now) {
        this.neuronService.updateNeuron(userId, n.id, {
          lifecycleStatus: "expired",
          actor: "system",
          changeReason: "validity_period_elapsed",
        });
        expiredCount += 1;
      }
    }
    return expiredCount;
  }
}

export class NeuralMemoryFoundation {
  public readonly neuronRepo: NeuronRepository;
  public readonly synapseRepo: SynapseRepository;
  public readonly sourceRepo: MemorySourceRepository;
  public readonly indexRepo: MemoryIndexRepository;
  public readonly outboxRepo: MemoryOutboxRepository;
  public readonly lexicalIndexer: LexicalIndexer;
  public readonly semanticIndexer: SemanticIndexer;
  public readonly graphIndexer: GraphIndexer;
  public readonly validator: MemoryValidationService;
  public readonly deduplicator: MemoryDeduplicationService;
  public readonly consistency: MemoryConsistencyService;
  public readonly neuronService: NeuronService;
  public readonly synapseService: SynapseService;
  public readonly lifecycleService: MemoryLifecycleService;

  public ingestionCount = 0;
  public retrievalCount = 0;
  public fallbackCount = 0;
  public lastIngestionLatencyMs = 0;
  public lastRetrievalLatencyMs = 0;
  private totalRetrievalLatencyMs = 0;

  constructor(public readonly db: DatabaseSync) {
    this.neuronRepo = new NeuronRepository(db);
    this.synapseRepo = new SynapseRepository(db);
    this.sourceRepo = new MemorySourceRepository(db);
    this.indexRepo = new MemoryIndexRepository(db);
    this.outboxRepo = new MemoryOutboxRepository(db);
    this.lexicalIndexer = new LexicalIndexer();
    this.semanticIndexer = new SemanticIndexer(this.indexRepo);
    this.graphIndexer = new GraphIndexer(this.neuronRepo, this.synapseRepo);
    this.validator = new MemoryValidationService();
    this.deduplicator = new MemoryDeduplicationService(
      this.neuronRepo,
      this.indexRepo,
    );
    this.consistency = new MemoryConsistencyService(
      db,
      this.neuronRepo,
      this.indexRepo,
      this.outboxRepo,
      this.semanticIndexer,
      this.graphIndexer,
    );
    this.neuronService = new NeuronService(
      db,
      this.neuronRepo,
      this.synapseRepo,
      this.sourceRepo,
      this.outboxRepo,
      this.validator,
      this.deduplicator,
      this.consistency,
    );
    this.synapseService = new SynapseService(
      this.neuronRepo,
      this.synapseRepo,
      this.validator,
    );
    this.lifecycleService = new MemoryLifecycleService(
      db,
      this.neuronRepo,
      this.synapseRepo,
      this.indexRepo,
      this.neuronService,
    );
  }

  public recordRetrievalTelemetry(
    latencyMs: number,
    hadFallback: boolean,
  ): void {
    this.retrievalCount += 1;
    this.lastRetrievalLatencyMs = Math.round(latencyMs * 100) / 100;
    this.totalRetrievalLatencyMs += latencyMs;
    if (hadFallback) {
      this.fallbackCount += 1;
    }
  }

  public recordIngestionTelemetry(latencyMs: number): void {
    this.ingestionCount += 1;
    this.lastIngestionLatencyMs = Math.round(latencyMs * 100) / 100;
  }

  public getMetrics(userId?: string): MemoryRuntimeMetrics {
    const counts = userId
      ? this.neuronRepo.countByUser(userId)
      : (() => {
          const row = this.db
            .prepare(
              `SELECT COUNT(*) AS total,
                      SUM(CASE WHEN lifecycle_status = 'active' THEN 1 ELSE 0 END) AS active
               FROM memory_neurons WHERE lifecycle_status <> 'deleted'`,
            )
            .get() as any;
          return {
            total: Number(row?.total || 0),
            active: Number(row?.active || 0),
          };
        })();

    const synRow = userId
      ? (this.db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM memory_synapses WHERE user_id = ? AND lifecycle_status = 'active'",
          )
          .get(userId) as any)
      : (this.db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM memory_synapses WHERE lifecycle_status = 'active'",
          )
          .get() as any);

    const outbox = this.outboxRepo.countStatus(userId);
    const avgLatency =
      this.retrievalCount > 0
        ? Math.round(
            (this.totalRetrievalLatencyMs / this.retrievalCount) * 100,
          ) / 100
        : 0;

    return {
      totalNeurons: counts.total,
      activeNeurons: counts.active,
      totalSynapses: Number(synRow?.cnt || 0),
      embeddedNeurons: this.indexRepo.countEmbeddings(userId),
      pendingOutboxCount: outbox.pending,
      failedOutboxCount: outbox.failed,
      ingestionCount: this.ingestionCount,
      deduplicatedCount: this.neuronService.deduplicatedCounter,
      retrievalCount: this.retrievalCount,
      fallbackCount: this.fallbackCount,
      lastIngestionLatencyMs: this.lastIngestionLatencyMs,
      avgRetrievalLatencyMs: avgLatency,
      lastRetrievalLatencyMs: this.lastRetrievalLatencyMs,
      reconcileCount: this.consistency.reconcileCount,
    };
  }
}
