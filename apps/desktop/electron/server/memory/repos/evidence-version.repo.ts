import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ClaimLifecycleState,
  EvidenceActor,
  EvidenceStance,
  MemoryClaimVersionDTO,
  MemoryEvidenceDTO,
  ProvenanceSource,
  TrustState,
} from "@vrm/platform-contracts";

function mapEvidenceRow(r: any): MemoryEvidenceDTO {
  return {
    id: r.id,
    userId: r.user_id,
    claimId: r.claim_id,
    conversationId: r.conversation_id ?? null,
    messageId: r.message_id ?? null,
    agentId: r.agent_id ?? null,
    documentId: r.document_id ?? null,
    chunkId: r.chunk_id ?? null,
    sourceLocator: r.source_locator ?? null,
    provenanceSource: r.provenance_source as ProvenanceSource,
    sourceKind: r.source_kind,
    actor: r.actor as EvidenceActor,
    idempotencyKey: r.idempotency_key ?? null,
    stance: r.stance as EvidenceStance,
    excerpt: r.excerpt || "",
    trustDelta: Number(r.trust_delta || 0),
    capturedAt: r.captured_at,
  };
}

function mapVersionRow(r: any): MemoryClaimVersionDTO {
  return {
    id: r.id,
    userId: r.user_id,
    claimId: r.claim_id,
    versionNumber: Number(r.version_number),
    statementSnapshot: r.statement_snapshot,
    trustStateSnapshot: r.trust_state_snapshot as TrustState,
    lifecycleStateSnapshot: r.lifecycle_state_snapshot as ClaimLifecycleState,
    changeReason: r.change_reason,
    learningEventId: r.learning_event_id ?? null,
    createdAt: r.created_at,
  };
}

export class EvidenceVersionRepository {
  constructor(private readonly db: DatabaseSync) {}

  public findByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): MemoryEvidenceDTO | null {
    const row = this.db
      .prepare(
        "SELECT * FROM memory_evidence WHERE user_id = ? AND idempotency_key = ?",
      )
      .get(userId, idempotencyKey) as any;
    return row ? mapEvidenceRow(row) : null;
  }

  public appendEvidence(input: {
    userId: string;
    claimId: string;
    conversationId?: string | null;
    messageId?: string | null;
    agentId?: string | null;
    documentId?: string | null;
    chunkId?: string | null;
    sourceLocator?: string | null;
    provenanceSource: ProvenanceSource;
    sourceKind?: string;
    actor: EvidenceActor;
    idempotencyKey?: string | null;
    stance?: EvidenceStance;
    excerpt: string;
    trustDelta?: number;
    capturedAt?: string;
  }): MemoryEvidenceDTO {
    const id = `evd_${crypto.randomUUID()}`;
    const capturedAt = input.capturedAt || new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_evidence (
          id, user_id, claim_id, conversation_id, message_id, agent_id,
          document_id, chunk_id, source_locator,
          provenance_source, source_kind, actor, idempotency_key, stance,
          excerpt, trust_delta, captured_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.claimId,
        input.conversationId ?? null,
        input.messageId ?? null,
        input.agentId ?? null,
        input.documentId ?? null,
        input.chunkId ?? null,
        input.sourceLocator ? input.sourceLocator.slice(0, 240) : null,
        input.provenanceSource,
        input.sourceKind || "conversation",
        input.actor,
        input.idempotencyKey ?? null,
        input.stance ?? "supports",
        input.excerpt.slice(0, 500),
        input.trustDelta ?? 0,
        capturedAt,
      );
    const row = this.db
      .prepare("SELECT * FROM memory_evidence WHERE id = ?")
      .get(id) as any;
    return mapEvidenceRow(row);
  }

  public listEvidenceByDocument(
    userId: string,
    documentId: string,
  ): MemoryEvidenceDTO[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_evidence
         WHERE user_id = ? AND document_id = ?
         ORDER BY captured_at DESC`,
      )
      .all(userId, documentId) as any[];
    return rows.map(mapEvidenceRow);
  }

  public deleteEvidenceByDocument(userId: string, documentId: string): number {
    const info = this.db
      .prepare(
        "DELETE FROM memory_evidence WHERE user_id = ? AND document_id = ?",
      )
      .run(userId, documentId);
    return Number(info.changes || 0);
  }

  public countRemainingEvidenceForClaim(
    userId: string,
    claimId: string,
    excludeDocumentId?: string,
  ): { total: number; hasUserDirect: boolean } {
    const rows = excludeDocumentId
      ? (this.db
          .prepare(
            `SELECT provenance_source FROM memory_evidence
             WHERE user_id = ? AND claim_id = ?
               AND (document_id IS NULL OR document_id <> ?)`,
          )
          .all(userId, claimId, excludeDocumentId) as Array<{
          provenance_source: string;
        }>)
      : (this.db
          .prepare(
            `SELECT provenance_source FROM memory_evidence
             WHERE user_id = ? AND claim_id = ?`,
          )
          .all(userId, claimId) as Array<{ provenance_source: string }>);

    return {
      total: rows.length,
      hasUserDirect: rows.some((r) => r.provenance_source === "user_direct"),
    };
  }

  public listEvidenceByClaim(
    userId: string,
    claimId: string,
  ): MemoryEvidenceDTO[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_evidence
         WHERE user_id = ? AND claim_id = ?
         ORDER BY captured_at DESC`,
      )
      .all(userId, claimId) as any[];
    return rows.map(mapEvidenceRow);
  }

  public appendVersion(input: {
    userId: string;
    claimId: string;
    versionNumber: number;
    statementSnapshot: string;
    trustStateSnapshot: TrustState;
    lifecycleStateSnapshot: ClaimLifecycleState;
    changeReason: string;
    learningEventId?: string | null;
    createdAt?: string;
  }): MemoryClaimVersionDTO {
    const id = `cver_${crypto.randomUUID()}`;
    const createdAt = input.createdAt || new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_claim_versions (
          id, user_id, claim_id, version_number, statement_snapshot,
          trust_state_snapshot, lifecycle_state_snapshot, change_reason,
          learning_event_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.claimId,
        input.versionNumber,
        input.statementSnapshot,
        input.trustStateSnapshot,
        input.lifecycleStateSnapshot,
        input.changeReason,
        input.learningEventId ?? null,
        createdAt,
      );
    const row = this.db
      .prepare("SELECT * FROM memory_claim_versions WHERE id = ?")
      .get(id) as any;
    return mapVersionRow(row);
  }

  public listVersionsByClaim(
    userId: string,
    claimId: string,
  ): MemoryClaimVersionDTO[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_claim_versions
         WHERE user_id = ? AND claim_id = ?
         ORDER BY version_number DESC`,
      )
      .all(userId, claimId) as any[];
    return rows.map(mapVersionRow);
  }
}
