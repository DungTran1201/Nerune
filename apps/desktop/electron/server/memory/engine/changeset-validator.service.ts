import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ClaimChangeOpDTO,
  ClaimSynapseRelType,
  MemoryChangeSetDTO,
  MemoryClaimDTO,
  MemorySynapseDTO,
  PrivacyClassification,
  ProvenanceSource,
  SensitiveMemoryPolicy,
  SynapseProposalDTO,
  TopicDomainKind,
  TrustState,
  VisibilityScope,
} from "@vrm/platform-contracts";
import {
  clampUnitInterval,
  computeContentHash,
  MemoryDomainError,
  normalizeMemoryContent,
  sanitizeForMemoryCapsule,
} from "../domain.js";
import type { ClaimSynapseRepository } from "../repos/claim-synapse.repo.js";
import type { EvidenceVersionRepository } from "../repos/evidence-version.repo.js";
import type { LearningJobRepository } from "../repos/learning-job.repo.js";
import type { TombstoneRepository } from "../repos/tombstone.repo.js";
import type { TopicClaimRepository } from "../repos/topic-claim.repo.js";
import type { MemoryPolicyService } from "./memory-policy.service.js";

const SECRET_OR_CREDENTIAL_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/,
  /\bsk-ant-[A-Za-z0-9_-]{12,}\b/,
  /\bAIza[0-9A-Za-z_-]{16,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{12,}\b/i,
  /\b(?:password|passphrase|pin\s*code|secret\s*key)\s*(?:is|=|:)\s*\S+/i,
];

const SENSITIVE_PII_PATTERNS: RegExp[] = [
  /\b\d{3}-\d{2}-\d{4}\b/, // SSN-like
  /\b(?:\d[ -]*?){13,16}\b/, // Card-like digit run
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  /\b(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?){2}\d{4}\b/,
];

const VALID_PROVENANCE = new Set<ProvenanceSource>([
  "user_direct",
  "tool_or_document",
  "model_generated",
  "inferred_unverified",
]);

const VALID_PRIVACY = new Set<PrivacyClassification>([
  "public_profile",
  "standard",
  "sensitive",
  "restricted",
]);

const VALID_DOMAIN_KINDS = new Set<TopicDomainKind>([
  "identity",
  "preference",
  "fact",
  "habit",
  "goal",
  "constraint",
  "relationship",
  "skill_context",
  "episode",
]);

const VALID_SYNAPSE_REL = new Set<ClaimSynapseRelType>([
  "supports",
  "contradicts",
  "refines",
  "temporal_next",
  "co_occurs",
  "depends_on",
]);

export function detectSensitiveContent(text: string): {
  hasRawCredential: boolean;
  hasSensitivePii: boolean;
} {
  return {
    hasRawCredential: SECRET_OR_CREDENTIAL_PATTERNS.some((re) => re.test(text)),
    hasSensitivePii: SENSITIVE_PII_PATTERNS.some((re) => re.test(text)),
  };
}

export function redactSensitiveText(text: string): string {
  let out = text;
  for (const re of SECRET_OR_CREDENTIAL_PATTERNS) {
    out = out.replace(
      new RegExp(re.source, re.flags.includes("i") ? "gi" : "g"),
      "[REDACTED_SECRET]",
    );
  }
  for (const re of SENSITIVE_PII_PATTERNS) {
    out = out.replace(
      new RegExp(re.source, re.flags.includes("i") ? "gi" : "g"),
      "[REDACTED_PII]",
    );
  }
  return out;
}

export function capTrustForProvenance(
  provenance: ProvenanceSource,
  requested?: TrustState,
): TrustState {
  if (provenance === "user_direct") {
    return requested === "contested" || requested === "retracted"
      ? requested
      : "corroborated";
  }
  // BR-MEM-07: Non-user_direct sources can never self-promote to corroborated
  if (requested === "contested" || requested === "retracted") {
    return requested;
  }
  return "unverified";
}

export interface ValidatedClaimOp {
  op: ClaimChangeOpDTO;
  statement: string;
  normalizedHash: string;
  topicCanonicalKey: string;
  topicLabel: string;
  domainKind: TopicDomainKind;
  provenanceSource: ProvenanceSource;
  trustState: TrustState;
  visibilityScope: Exclude<VisibilityScope, "user_private">;
  privacyClassification: PrivacyClassification;
  confidence: number;
  importance: number;
  salienceScore: number;
  evidenceExcerpt: string;
}

export interface ChangeSetCommitPlan {
  changesetId: string;
  userId: string;
  idempotencyKey: string;
  acceptedOps: ValidatedClaimOp[];
  rejectedReasons: string[];
  tombstonedCount: number;
  synapseOps: SynapseProposalDTO[];
}

export interface CommittedChangeSetResult {
  changesetId: string;
  idempotentReplay: boolean;
  claims: MemoryClaimDTO[];
  synapses: MemorySynapseDTO[];
  rejectedReasons: string[];
  tombstonedCount: number;
}

/**
 * Sole durable gate authorized to validate and commit MemoryChangeSet proposals to SQLite.
 */
export class ChangeSetValidator {
  constructor(
    private readonly db: DatabaseSync,
    private readonly topicClaimRepo: TopicClaimRepository,
    private readonly evVerRepo: EvidenceVersionRepository,
    private readonly synRepo: ClaimSynapseRepository,
    private readonly jobRepo: LearningJobRepository,
    private readonly tombRepo: TombstoneRepository,
    private readonly policyService: MemoryPolicyService,
  ) {}

  public validate(
    userId: string,
    changeSet: MemoryChangeSetDTO,
    options: {
      agentId?: string | null;
      jobId?: string | null;
      defaultVisibilityScope?: Exclude<VisibilityScope, "user_private">;
      sensitiveMemoryPolicy?: SensitiveMemoryPolicy;
      sourceUtterance?: string | null;
      extractedSummary?: string | null;
    } = {},
  ): ChangeSetCommitPlan {
    if (!changeSet || typeof changeSet !== "object") {
      throw new MemoryDomainError(
        "invalid_changeset",
        "MemoryChangeSet payload must be an object.",
        400,
      );
    }
    if (changeSet.userId !== userId) {
      throw new MemoryDomainError(
        "changeset_user_mismatch",
        "MemoryChangeSet userId does not match authenticated job owner.",
        403,
      );
    }
    if (!changeSet.idempotencyKey || !changeSet.idempotencyKey.trim()) {
      throw new MemoryDomainError(
        "missing_idempotency_key",
        "MemoryChangeSet requires a non-empty idempotencyKey.",
        400,
      );
    }

    const eff = this.policyService.getEffectivePolicy(userId, options.agentId);
    const sensitivePolicy =
      options.sensitiveMemoryPolicy ?? eff.sensitiveMemoryPolicy;
    const defaultScope =
      options.defaultVisibilityScope ?? eff.defaultVisibilityScope;

    const acceptedOps: ValidatedClaimOp[] = [];
    const rejectedReasons: string[] = [];
    let tombstonedCount = 0;

    for (const op of changeSet.claimOps || []) {
      const rawStatement = normalizeMemoryContent(op.statement);
      if (rawStatement.length < 3 || rawStatement.length > 800) {
        rejectedReasons.push("statement_length_out_of_bounds");
        continue;
      }

      const injCheck = sanitizeForMemoryCapsule(rawStatement);
      if (injCheck.injectionDetected) {
        rejectedReasons.push("prompt_injection_pattern_rejected");
        this.jobRepo.recordEvent({
          userId,
          jobId: options.jobId ?? null,
          eventType: "validation_rejected",
          actorKind: "validator",
          provenanceSource: op.provenanceSource,
          summary:
            "Rejected claim proposal containing control-delimiter escape.",
        });
        continue;
      }

      const rawExcerpt = normalizeMemoryContent(op.evidenceExcerpt);
      if (!rawExcerpt) {
        rejectedReasons.push("missing_evidence_excerpt");
        continue;
      }

      const excerptInjCheck = sanitizeForMemoryCapsule(rawExcerpt);
      if (excerptInjCheck.injectionDetected) {
        rejectedReasons.push("prompt_injection_pattern_rejected");
        this.jobRepo.recordEvent({
          userId,
          jobId: options.jobId ?? null,
          eventType: "validation_rejected",
          actorKind: "validator",
          provenanceSource: op.provenanceSource,
          summary:
            "Rejected claim proposal with delimiter escape inside evidenceExcerpt.",
        });
        continue;
      }

      const groundingBasis = [
        options.sourceUtterance || "",
        options.extractedSummary || "",
      ]
        .filter(Boolean)
        .join("\n");
      const redactedBasis = redactSensitiveText(
        normalizeMemoryContent(groundingBasis),
      ).toLowerCase();
      const redactedExcerptSample = redactSensitiveText(rawExcerpt)
        .slice(0, 24)
        .toLowerCase();
      const rawExcerptSample = rawExcerpt.slice(0, 24).toLowerCase();
      if (
        groundingBasis &&
        rawExcerpt.length >= 6 &&
        !normalizeMemoryContent(groundingBasis)
          .toLowerCase()
          .includes(rawExcerptSample) &&
        !redactedBasis.includes(redactedExcerptSample) &&
        op.provenanceSource !== "user_direct"
      ) {
        // Non-user sources must supply grounded excerpt present in input or extracted summary
        rejectedReasons.push("ungrounded_evidence_excerpt");
        continue;
      }

      if (!VALID_PROVENANCE.has(op.provenanceSource)) {
        rejectedReasons.push("invalid_provenance_source");
        continue;
      }

      const privacy = VALID_PRIVACY.has(op.privacyClassification)
        ? op.privacyClassification
        : "standard";

      const sens = detectSensitiveContent(rawStatement);
      const excerptSens = detectSensitiveContent(rawExcerpt);
      if (
        sens.hasRawCredential ||
        excerptSens.hasRawCredential ||
        privacy === "restricted"
      ) {
        rejectedReasons.push("restricted_secret_blocked");
        this.jobRepo.recordEvent({
          userId,
          jobId: options.jobId ?? null,
          eventType: "validation_rejected",
          actorKind: "validator",
          provenanceSource: op.provenanceSource,
          summary:
            "Blocked raw credential or restricted secret from memory storage.",
        });
        continue;
      }

      let finalStatement = rawStatement;
      let finalExcerpt = rawExcerpt;
      const hasSensitivePii =
        sens.hasSensitivePii || excerptSens.hasSensitivePii;
      if (
        (hasSensitivePii || privacy === "sensitive") &&
        sensitivePolicy === "block"
      ) {
        rejectedReasons.push("sensitive_policy_blocked");
        continue;
      }
      if (
        (hasSensitivePii || privacy === "sensitive") &&
        sensitivePolicy === "redact"
      ) {
        finalStatement = redactSensitiveText(rawStatement);
        finalExcerpt = redactSensitiveText(rawExcerpt);
      }

      const normalizedHash = computeContentHash(finalStatement);
      if (this.tombRepo.isTombstonedHash(userId, normalizedHash)) {
        tombstonedCount += 1;
        this.jobRepo.recordEvent({
          userId,
          jobId: options.jobId ?? null,
          eventType: "blocked_by_tombstone",
          actorKind: "validator",
          provenanceSource: op.provenanceSource,
          summary: "Suppressed resurrection of hard-forgotten claim.",
        });
        continue;
      }

      const topicKey = op.topicCanonicalKey
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, "_")
        .replace(/^_+|_+$/g, "");
      if (topicKey.length < 2) {
        rejectedReasons.push("invalid_topic_canonical_key");
        continue;
      }

      const domainKind: TopicDomainKind =
        op.domainKind && VALID_DOMAIN_KINDS.has(op.domainKind)
          ? op.domainKind
          : "fact";

      const visibilityScope: Exclude<VisibilityScope, "user_private"> =
        op.proposedVisibilityScope === "agent_scoped"
          ? "agent_scoped"
          : defaultScope;

      acceptedOps.push({
        op,
        statement: finalStatement,
        normalizedHash,
        topicCanonicalKey: topicKey,
        topicLabel: normalizeMemoryContent(op.topicLabel || topicKey),
        domainKind,
        provenanceSource: op.provenanceSource,
        trustState: capTrustForProvenance(op.provenanceSource),
        visibilityScope,
        privacyClassification: privacy,
        confidence: clampUnitInterval(op.confidence, 0.72),
        importance: clampUnitInterval(op.importance, 0.65),
        salienceScore: clampUnitInterval(op.salienceScore, 0.7),
        evidenceExcerpt: finalExcerpt.slice(0, 500),
      });
    }

    const validSynapseOps = (changeSet.synapseOps || []).filter(
      (s) =>
        s &&
        s.sourceStatementHash &&
        s.targetStatementHash &&
        s.sourceStatementHash !== s.targetStatementHash &&
        VALID_SYNAPSE_REL.has(s.relType),
    );

    return {
      changesetId: changeSet.changesetId,
      userId,
      idempotencyKey: changeSet.idempotencyKey,
      acceptedOps,
      rejectedReasons,
      tombstonedCount,
      synapseOps: validSynapseOps,
    };
  }

  /**
   * Commits a pre-validated ChangeSet plan atomically inside SQLite `BEGIN IMMEDIATE`.
   */
  public commitPlan(
    plan: ChangeSetCommitPlan,
    context: {
      conversationId?: string | null;
      messageId?: string | null;
      agentId?: string | null;
      jobId?: string | null;
      documentId?: string | null;
      chunkId?: string | null;
      sourceLocator?: string | null;
      sourceKind?: string | null;
      manageTransaction?: boolean;
    } = {},
  ): CommittedChangeSetResult {
    const existingEvidence = this.evVerRepo.findByIdempotencyKey(
      plan.userId,
      `${plan.idempotencyKey}#0`,
    );
    if (existingEvidence) {
      const existingClaim = this.topicClaimRepo.getClaimById(
        plan.userId,
        existingEvidence.claimId,
      );
      return {
        changesetId: plan.changesetId,
        idempotentReplay: true,
        claims: existingClaim ? [existingClaim] : [],
        synapses: [],
        rejectedReasons: plan.rejectedReasons,
        tombstonedCount: plan.tombstonedCount,
      };
    }

    const claims: MemoryClaimDTO[] = [];
    const synapses: MemorySynapseDTO[] = [];
    const statementHashToClaimId = new Map<string, string>();
    const now = new Date().toISOString();

    const manageTx = context.manageTransaction !== false;
    if (manageTx) {
      this.db.exec("BEGIN IMMEDIATE");
    }
    try {
      for (let i = 0; i < plan.acceptedOps.length; i++) {
        const item = plan.acceptedOps[i]!;
        const perOpIdem = `${plan.idempotencyKey}#${i}`;
        const topic = this.topicClaimRepo.upsertTopic({
          userId: plan.userId,
          canonicalKey: item.topicCanonicalKey,
          label: item.topicLabel,
          domainKind: item.domainKind,
        });

        const claim = this.topicClaimRepo.insertClaim({
          userId: plan.userId,
          topicId: topic.id,
          learnedByAgentId: context.agentId ?? null,
          statement: item.statement,
          normalizedHash: item.normalizedHash,
          subjectSlot: item.op.subjectSlot ?? null,
          provenanceSource: item.provenanceSource,
          trustState: item.trustState,
          lifecycleState: "active",
          visibilityScope: item.visibilityScope,
          privacyClassification: item.privacyClassification,
          confidence: item.confidence,
          importance: item.importance,
          salienceScore: item.salienceScore,
          validFrom: now,
          validUntil: item.op.validUntil ?? null,
          purgeAfterAt: null,
          legacyNeuronId: null,
          legacyMemoryId: null,
          createdAt: now,
          updatedAt: now,
        });

        this.evVerRepo.appendEvidence({
          userId: plan.userId,
          claimId: claim.id,
          conversationId: context.conversationId ?? null,
          messageId: context.messageId ?? null,
          agentId: context.agentId ?? null,
          documentId: context.documentId ?? null,
          chunkId: context.chunkId ?? null,
          sourceLocator: context.sourceLocator ?? null,
          provenanceSource: item.provenanceSource,
          sourceKind:
            context.sourceKind ||
            (item.provenanceSource === "tool_or_document"
              ? "document"
              : "conversation"),
          actor:
            item.provenanceSource === "user_direct" ? "user" : "ai_extractor",
          idempotencyKey: perOpIdem,
          stance: "supports",
          excerpt: item.evidenceExcerpt,
          trustDelta: item.provenanceSource === "user_direct" ? 0.25 : 0.1,
          capturedAt: now,
        });

        const evt = this.jobRepo.recordEvent({
          userId: plan.userId,
          jobId: context.jobId ?? null,
          eventType: "learned",
          claimId: claim.id,
          actorKind: "validator",
          provenanceSource: item.provenanceSource,
          summary: `Learned claim under topic ${topic.canonicalKey}`,
        });

        this.evVerRepo.appendVersion({
          userId: plan.userId,
          claimId: claim.id,
          versionNumber: 1,
          statementSnapshot: claim.statement,
          trustStateSnapshot: claim.trustState,
          lifecycleStateSnapshot: claim.lifecycleState,
          changeReason: `changeset:${plan.changesetId}`,
          learningEventId: evt.id,
          createdAt: now,
        });

        this.topicClaimRepo.upsertFtsEntry({
          claimId: claim.id,
          userId: plan.userId,
          topicLabel: topic.label,
          statement: claim.statement,
          subjectSlot: claim.subjectSlot,
        });

        this.jobRepo.enqueueIndexOutbox({
          userId: plan.userId,
          claimId: claim.id,
          action: "upsert_index",
        });

        claims.push(claim);
        statementHashToClaimId.set(item.normalizedHash, claim.id);
        statementHashToClaimId.set(
          crypto.createHash("sha256").update(item.statement).digest("hex"),
          claim.id,
        );
      }

      for (const synProp of plan.synapseOps) {
        const srcId = statementHashToClaimId.get(synProp.sourceStatementHash);
        const tgtId = statementHashToClaimId.get(synProp.targetStatementHash);
        if (!srcId || !tgtId || srcId === tgtId) continue;
        synapses.push(
          this.synRepo.upsertSynapse({
            userId: plan.userId,
            sourceClaimId: srcId,
            targetClaimId: tgtId,
            relType: synProp.relType,
            weight: synProp.weight,
            autoGenerated: true,
          }),
        );
      }

      if (manageTx) {
        this.db.exec("COMMIT");
      }
    } catch (err) {
      if (manageTx) {
        this.db.exec("ROLLBACK");
      }
      throw err;
    }

    return {
      changesetId: plan.changesetId,
      idempotentReplay: false,
      claims,
      synapses,
      rejectedReasons: plan.rejectedReasons,
      tombstonedCount: plan.tombstonedCount,
    };
  }
}
