import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuthService } from "../electron/server/auth-service.js";
import { initSchema } from "../electron/server/database.js";
import { computeContentHash } from "../electron/server/memory/domain.js";
import { AutonomousMemoryEngine } from "../electron/server/memory/engine/index.js";

describe("P2 Source Forget & Dual-Tombstone Governance", () => {
  let db: DatabaseSync;
  let auth: AuthService;
  let engine: AutonomousMemoryEngine;
  let userId: string;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    initSchema(db);
    auth = new AuthService(db);
    engine = new AutonomousMemoryEngine(db);
    const { user } = await auth.register(
      "source.forget@example.com",
      "StrongPass123!@#",
      "Minh",
    );
    userId = user.id;
  });

  afterEach(async () => {
    await engine.scheduler.stop(200);
    db.close();
  });

  function seedDocument(name: string, hash: string) {
    const batch = engine.docRepo.createBatch({
      userId,
      sourceMode: "directory",
      rootLabel: "kb",
      totalFiles: 1,
    });
    const doc = engine.docRepo.createSourceDocument({
      userId,
      batchId: batch.id,
      relativePath: name,
      displayName: name,
      mediaKind: "markdown",
      mimeType: "text/markdown",
      byteSize: 128,
      contentSha256: hash,
      status: "indexed",
    });
    const chunk = engine.docRepo.createChunk({
      userId,
      documentId: doc.id,
      chunkIndex: 0,
      chunkSha256: `${hash}_c0`,
      sourceLocator: `${name}#L1-L3`,
      excerptPreview: `Preview for ${name}`,
    });
    return { batch, doc, chunk };
  }

  it("AC-INGEST-02: preserves Claim when forgotten document is removed but user_direct Evidence remains", () => {
    const { doc, chunk } = seedDocument("notes.md", "hash_doc_1");
    const topic = engine.topicClaimRepo.upsertTopic({
      userId,
      canonicalKey: "tech.rust",
      label: "Rust",
      domainKind: "skill_context",
    });
    const stmt = "User builds backend services with Rust";
    const claim = engine.topicClaimRepo.insertClaim({
      userId,
      topicId: topic.id,
      learnedByAgentId: null,
      statement: stmt,
      normalizedHash: computeContentHash(stmt),
      subjectSlot: null,
      provenanceSource: "user_direct",
      trustState: "corroborated",
      lifecycleState: "active",
      visibilityScope: "user_global",
      privacyClassification: "standard",
      confidence: 0.95,
      importance: 0.8,
      salienceScore: 0.85,
      validFrom: new Date().toISOString(),
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId: null,
    });
    engine.evVerRepo.appendEvidence({
      userId,
      claimId: claim.id,
      conversationId: "conv_direct",
      messageId: "msg_direct",
      provenanceSource: "user_direct",
      sourceKind: "conversation",
      actor: "user",
      excerpt: "I build backend services with Rust",
    });
    engine.evVerRepo.appendEvidence({
      userId,
      claimId: claim.id,
      documentId: doc.id,
      chunkId: chunk.id,
      sourceLocator: "notes.md#L1-L3",
      provenanceSource: "tool_or_document",
      sourceKind: "document",
      actor: "ai_extractor",
      excerpt: "Building backend services with Rust",
    });

    const res = engine.governance.forgetSourceDocument(userId, doc.id, {
      mode: "hard",
      confirmIrreversible: true,
    });

    expect(res.mode).toBe("hard");
    expect(res.preservedClaimsCount).toBe(1);
    expect(res.purgedClaimsCount).toBe(0);
    expect(res.sourceTombstoneId).toBeTruthy();

    // Claim must remain active & corroborated, while doc evidence and doc itself are gone
    const afterClaim = engine.topicClaimRepo.getClaimById(userId, claim.id);
    expect(afterClaim?.lifecycleState).toBe("active");
    expect(afterClaim?.trustState).toBe("corroborated");
    const remainingEv = engine.evVerRepo.listEvidenceByClaim(userId, claim.id);
    expect(remainingEv).toHaveLength(1);
    expect(remainingEv[0]?.provenanceSource).toBe("user_direct");
    expect(engine.docRepo.getDocumentById(userId, doc.id)).toBeNull();
    expect(engine.docRepo.isSourceTombstoned(userId, "hash_doc_1")).toBe(true);
    // Claim was NOT claim-tombstoned!
    expect(engine.tombRepo.isTombstonedClaimId(userId, claim.id)).toBe(false);
  });

  it("AC-INGEST-03 & AC-INGEST-04: multi-document Claim survives first forget, purges & tombstones on last forget", () => {
    const { doc: docA, chunk: chkA } = seedDocument("a.md", "hash_a");
    const { doc: docB, chunk: chkB } = seedDocument("b.md", "hash_b");
    const topic = engine.topicClaimRepo.upsertTopic({
      userId,
      canonicalKey: "preference.drink",
      label: "Drink",
      domainKind: "preference",
    });
    const stmt = "User enjoys iced matcha latte";
    const normHash = computeContentHash(stmt);
    const claim = engine.topicClaimRepo.insertClaim({
      userId,
      topicId: topic.id,
      learnedByAgentId: null,
      statement: stmt,
      normalizedHash: normHash,
      subjectSlot: null,
      provenanceSource: "tool_or_document",
      trustState: "unverified",
      lifecycleState: "active",
      visibilityScope: "user_global",
      privacyClassification: "standard",
      confidence: 0.72,
      importance: 0.7,
      salienceScore: 0.72,
      validFrom: new Date().toISOString(),
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId: null,
    });
    engine.topicClaimRepo.upsertFtsEntry({
      claimId: claim.id,
      userId,
      topicLabel: topic.label,
      statement: stmt,
    });
    engine.evVerRepo.appendEvidence({
      userId,
      claimId: claim.id,
      documentId: docA.id,
      chunkId: chkA.id,
      sourceLocator: "a.md#L1-L2",
      provenanceSource: "tool_or_document",
      sourceKind: "document",
      actor: "ai_extractor",
      excerpt: "Enjoys iced matcha latte",
    });
    engine.evVerRepo.appendEvidence({
      userId,
      claimId: claim.id,
      documentId: docB.id,
      chunkId: chkB.id,
      sourceLocator: "b.md#L1-L2",
      provenanceSource: "tool_or_document",
      sourceKind: "document",
      actor: "ai_extractor",
      excerpt: "Always orders iced matcha latte",
    });

    // Forget docA -> Claim survives because docB still supports it
    const resA = engine.governance.forgetSourceDocument(userId, docA.id, {
      mode: "hard",
      confirmIrreversible: true,
    });
    expect(resA.preservedClaimsCount).toBe(1);
    expect(resA.purgedClaimsCount).toBe(0);
    expect(
      engine.topicClaimRepo.getClaimById(userId, claim.id)?.lifecycleState,
    ).toBe("active");

    // Forget docB -> Zero remaining evidence -> Claim purged & Claim Tombstone created
    const resB = engine.governance.forgetSourceDocument(userId, docB.id, {
      mode: "hard",
      confirmIrreversible: true,
    });
    expect(resB.preservedClaimsCount).toBe(0);
    expect(resB.purgedClaimsCount).toBe(1);
    expect(engine.topicClaimRepo.getClaimById(userId, claim.id)).toBeNull();
    expect(engine.tombRepo.isTombstonedHash(userId, normHash)).toBe(true);
    expect(engine.docRepo.isSourceTombstoned(userId, "hash_a")).toBe(true);
    expect(engine.docRepo.isSourceTombstoned(userId, "hash_b")).toBe(true);
  });
});
