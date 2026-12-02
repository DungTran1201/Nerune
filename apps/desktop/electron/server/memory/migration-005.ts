import crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ClaimLifecycleState,
  ClaimSynapseRelType,
  PrivacyClassification,
  ProvenanceSource,
  TopicDomainKind,
  TrustState,
} from "@vrm/platform-contracts";
import {
  coerceLegacyCategory,
  computeContentHash,
  extractTopicTags,
  normalizeMemoryContent,
  summarizeNeuronContent,
} from "./domain.js";

export interface Migration005Options {
  dbPath?: string;
  failureInjector?: (stage: string) => void;
}

export interface Migration005Result {
  applied: boolean;
  backupPath: string | null;
  migratedProfiles: number;
  migratedAgentPolicies: number;
  migratedTopics: number;
  migratedClaimsFromNeurons: number;
  migratedClaimsFromOrphanMemories: number;
  migratedEvidence: number;
  migratedVersions: number;
  migratedSynapses: number;
  migratedEmbeddings: number;
  indexedFtsClaims: number;
}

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

const VALID_PRIVACY = new Set<PrivacyClassification>([
  "public_profile",
  "standard",
  "sensitive",
  "restricted",
]);

export function mapLegacyCategoryToDomainKind(
  raw?: string | null,
): TopicDomainKind {
  const cat = coerceLegacyCategory(raw);
  if (cat === "interaction") return "episode";
  if (VALID_DOMAIN_KINDS.has(cat as TopicDomainKind)) {
    return cat as TopicDomainKind;
  }
  return "fact";
}

export function mapLegacySynapseRelType(
  raw?: string | null,
): ClaimSynapseRelType {
  switch (String(raw || "").toLowerCase()) {
    case "supersedes":
      return "temporal_next";
    case "contradicts":
      return "contradicts";
    case "supports":
      return "supports";
    case "derived_from":
    case "part_of":
      return "refines";
    case "depends_on":
      return "depends_on";
    case "related_to":
    case "associated_with":
    default:
      return "co_occurs";
  }
}

export function mapLegacyEpistemicStatus(raw?: string | null): {
  provenanceSource: ProvenanceSource;
  trustState: TrustState;
} {
  const lower = String(raw || "").toLowerCase();
  if (lower === "confirmed" || lower === "user_stated") {
    return { provenanceSource: "user_direct", trustState: "corroborated" };
  }
  return { provenanceSource: "inferred_unverified", trustState: "unverified" };
}

export function mapLegacyLifecycleStatus(
  raw?: string | null,
): ClaimLifecycleState {
  const lower = String(raw || "").toLowerCase();
  if (lower === "superseded") return "superseded";
  if (lower === "archived" || lower === "expired") return "archived";
  return "active";
}

function sanitizeSlugToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 48);
}

function titleCaseSegment(seg: string): string {
  return seg
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Deterministic Topic derivation from legacy Migration 004 neuron metadata.
 * Explicitly avoids `COALESCE(subject_key, category)` mega-topic lumping.
 */
export function deriveTopicFromLegacyNeuron(input: {
  category: string;
  subjectKey: string | null;
  topicTagsJson: string | null;
  contentHash: string;
}): {
  canonicalKey: string;
  label: string;
  domainKind: TopicDomainKind;
  needsConsolidation: boolean;
} {
  const domainKind = mapLegacyCategoryToDomainKind(input.category);

  if (input.subjectKey && input.subjectKey.trim()) {
    const normalized = input.subjectKey
      .trim()
      .toLowerCase()
      .replace(/:/g, ".")
      .replace(/[^a-z0-9._-]+/g, "_")
      .replace(/^\.+|\.+$/g, "");
    if (normalized.length >= 2) {
      const parts = normalized.split(".").filter(Boolean);
      const label = parts.map(titleCaseSegment).join(": ") || domainKind;
      return {
        canonicalKey: normalized,
        label,
        domainKind,
        needsConsolidation: false,
      };
    }
  }

  let tags: string[] = [];
  if (input.topicTagsJson) {
    try {
      const parsed = JSON.parse(input.topicTagsJson);
      if (Array.isArray(parsed)) {
        tags = parsed
          .map((t) => sanitizeSlugToken(String(t)))
          .filter((t) => t.length >= 2);
      }
    } catch {
      tags = [];
    }
  }

  if (tags.length > 0) {
    const tagSlug = tags.slice(0, 2).join("_");
    return {
      canonicalKey: `legacy.${domainKind}.${tagSlug}`,
      label: `${titleCaseSegment(domainKind)}: ${tags.slice(0, 2).map(titleCaseSegment).join(" ")}`,
      domainKind,
      needsConsolidation: true,
    };
  }

  const hashSuffix = (input.contentHash || "00000000").slice(0, 8);
  return {
    canonicalKey: `legacy.${domainKind}.${hashSuffix}`,
    label: `${titleCaseSegment(domainKind)} (${hashSuffix})`,
    domainKind,
    needsConsolidation: true,
  };
}

/**
 * Creates a crash-safe SQLite snapshot via `VACUUM INTO` after truncating WAL frames.
 */
export function createPreMigrationBackup(
  db: DatabaseSync,
  dbPath: string,
): { backupPath: string; integrityOk: boolean } {
  const resolved = path.resolve(dbPath);
  const candidate = `${resolved}.pre-005.bak`;
  const backupPath = fs.existsSync(candidate)
    ? `${resolved}.pre-005.${Date.now()}.bak`
    : candidate;

  db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  const sqlLiteral = backupPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${sqlLiteral}';`);

  const verifyDb = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const row = verifyDb.prepare("PRAGMA integrity_check;").get() as
      { integrity_check?: string } | undefined;
    const ok = row?.integrity_check === "ok";
    if (!ok) {
      throw new Error(
        `Pre-migration backup integrity check failed: ${JSON.stringify(row)}`,
      );
    }
    return { backupPath, integrityOk: true };
  } finally {
    verifyDb.close();
  }
}

function mapProvenanceSourceKind(
  sourceKind?: string | null,
  actor?: string | null,
): ProvenanceSource {
  const sk = String(sourceKind || "").toLowerCase();
  const act = String(actor || "").toLowerCase();
  if (sk === "tool_or_document" || sk.startsWith("tool")) {
    return "tool_or_document";
  }
  if (sk === "model_generated") {
    return "model_generated";
  }
  if (
    act === "ai_extractor" ||
    sk === "system_reconcile" ||
    sk === "inferred_unverified"
  ) {
    return "inferred_unverified";
  }
  return "user_direct";
}

function mapEvidenceActor(
  raw?: string | null,
): "user" | "ai_extractor" | "system" | "migration" {
  const lower = String(raw || "").toLowerCase();
  if (lower === "ai_extractor") return "ai_extractor";
  if (lower === "system") return "system";
  if (lower === "migration") return "migration";
  return "user";
}

export function runMigration005(
  db: DatabaseSync,
  options: Migration005Options = {},
): Migration005Result {
  let backupPath: string | null = null;
  if (
    options.dbPath &&
    options.dbPath !== ":memory:" &&
    fs.existsSync(options.dbPath)
  ) {
    const existingMigrations = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM schema_migrations WHERE version < 5",
      )
      .get() as { cnt: number };
    if (Number(existingMigrations?.cnt || 0) > 0) {
      const bak = createPreMigrationBackup(db, options.dbPath);
      backupPath = bak.backupPath;
    }
  }

  let migratedProfiles = 0;
  let migratedAgentPolicies = 0;
  let migratedTopics = 0;
  let migratedClaimsFromNeurons = 0;
  let migratedClaimsFromOrphanMemories = 0;
  let migratedEvidence = 0;
  let migratedVersions = 0;
  let migratedSynapses = 0;
  let migratedEmbeddings = 0;
  let indexedFtsClaims = 0;

  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_memory_profiles (
        user_id TEXT PRIMARY KEY,
        global_learning_enabled INTEGER NOT NULL DEFAULT 1 CHECK (global_learning_enabled IN (0, 1)),
        global_memory_usage_enabled INTEGER NOT NULL DEFAULT 1 CHECK (global_memory_usage_enabled IN (0, 1)),
        sensitive_memory_policy TEXT NOT NULL DEFAULT 'redact' CHECK (sensitive_memory_policy IN ('block', 'redact', 'allow_with_consent')),
        soft_forget_retention_days INTEGER NOT NULL DEFAULT 30 CHECK (soft_forget_retention_days BETWEEN 1 AND 365),
        graph_preferences_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS agent_memory_policies (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        memory_context_enabled INTEGER NOT NULL DEFAULT 1 CHECK (memory_context_enabled IN (0, 1)),
        memory_learning_enabled INTEGER NOT NULL DEFAULT 1 CHECK (memory_learning_enabled IN (0, 1)),
        default_visibility_scope TEXT NOT NULL DEFAULT 'user_global' CHECK (default_visibility_scope IN ('user_global', 'agent_scoped')),
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, agent_id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_agent_memory_policies_user
        ON agent_memory_policies(user_id, agent_id);

      CREATE TABLE IF NOT EXISTS memory_topics (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        canonical_key TEXT NOT NULL,
        label TEXT NOT NULL,
        domain_kind TEXT NOT NULL CHECK (domain_kind IN ('identity', 'preference', 'fact', 'habit', 'goal', 'constraint', 'relationship', 'skill_context', 'episode')),
        needs_consolidation INTEGER NOT NULL DEFAULT 0 CHECK (needs_consolidation IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, canonical_key),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_topics_user_domain
        ON memory_topics(user_id, domain_kind);

      CREATE TABLE IF NOT EXISTS memory_claims (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        topic_id TEXT NOT NULL,
        learned_by_agent_id TEXT,
        statement TEXT NOT NULL,
        normalized_hash TEXT NOT NULL,
        subject_slot TEXT,
        provenance_source TEXT NOT NULL CHECK (provenance_source IN ('user_direct', 'tool_or_document', 'model_generated', 'inferred_unverified')),
        trust_state TEXT NOT NULL CHECK (trust_state IN ('unverified', 'corroborated', 'contested', 'retracted')),
        lifecycle_state TEXT NOT NULL CHECK (lifecycle_state IN ('active', 'superseded', 'archived', 'soft_forgotten', 'purged')),
        visibility_scope TEXT NOT NULL DEFAULT 'user_global' CHECK (visibility_scope IN ('user_global', 'agent_scoped', 'user_private')),
        privacy_classification TEXT NOT NULL DEFAULT 'standard' CHECK (privacy_classification IN ('public_profile', 'standard', 'sensitive', 'restricted')),
        confidence REAL NOT NULL DEFAULT 0.7 CHECK (confidence BETWEEN 0.0 AND 1.0),
        importance REAL NOT NULL DEFAULT 0.65 CHECK (importance BETWEEN 0.0 AND 1.0),
        salience_score REAL NOT NULL DEFAULT 0.7 CHECK (salience_score BETWEEN 0.0 AND 1.0),
        access_count INTEGER NOT NULL DEFAULT 0,
        valid_from TEXT NOT NULL,
        valid_until TEXT,
        purge_after_at TEXT,
        legacy_neuron_id TEXT UNIQUE,
        legacy_memory_id TEXT UNIQUE,
        last_accessed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(topic_id) REFERENCES memory_topics(id) ON DELETE RESTRICT,
        FOREIGN KEY(learned_by_agent_id) REFERENCES agents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memory_claims_user_lifecycle
        ON memory_claims(user_id, lifecycle_state, visibility_scope);
      CREATE INDEX IF NOT EXISTS idx_memory_claims_user_hash
        ON memory_claims(user_id, normalized_hash);
      CREATE INDEX IF NOT EXISTS idx_memory_claims_user_topic
        ON memory_claims(user_id, topic_id);
      CREATE INDEX IF NOT EXISTS idx_memory_claims_user_slot
        ON memory_claims(user_id, subject_slot);
      CREATE INDEX IF NOT EXISTS idx_memory_claims_purge_after
        ON memory_claims(lifecycle_state, purge_after_at)
        WHERE purge_after_at IS NOT NULL;

      CREATE TABLE IF NOT EXISTS memory_evidence (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        claim_id TEXT NOT NULL,
        conversation_id TEXT,
        message_id TEXT,
        agent_id TEXT,
        provenance_source TEXT NOT NULL CHECK (provenance_source IN ('user_direct', 'tool_or_document', 'model_generated', 'inferred_unverified')),
        source_kind TEXT NOT NULL DEFAULT 'conversation',
        actor TEXT NOT NULL DEFAULT 'user' CHECK (actor IN ('user', 'ai_extractor', 'system', 'migration')),
        idempotency_key TEXT,
        stance TEXT NOT NULL DEFAULT 'supports' CHECK (stance IN ('supports', 'contradicts')),
        excerpt TEXT NOT NULL DEFAULT '',
        trust_delta REAL NOT NULL DEFAULT 0.0,
        captured_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(claim_id) REFERENCES memory_claims(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memory_evidence_claim
        ON memory_evidence(user_id, claim_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_evidence_idem
        ON memory_evidence(user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      CREATE TABLE IF NOT EXISTS memory_claim_versions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        claim_id TEXT NOT NULL,
        version_number INTEGER NOT NULL,
        statement_snapshot TEXT NOT NULL,
        trust_state_snapshot TEXT NOT NULL CHECK (trust_state_snapshot IN ('unverified', 'corroborated', 'contested', 'retracted')),
        lifecycle_state_snapshot TEXT NOT NULL CHECK (lifecycle_state_snapshot IN ('active', 'superseded', 'archived', 'soft_forgotten', 'purged')),
        change_reason TEXT NOT NULL,
        learning_event_id TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(claim_id) REFERENCES memory_claims(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_claim_versions_claim
        ON memory_claim_versions(user_id, claim_id, version_number DESC);

      CREATE TABLE IF NOT EXISTS memory_claim_synapses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        source_claim_id TEXT NOT NULL,
        target_claim_id TEXT NOT NULL,
        rel_type TEXT NOT NULL CHECK (rel_type IN ('supports', 'contradicts', 'refines', 'temporal_next', 'co_occurs', 'depends_on')),
        weight REAL NOT NULL DEFAULT 0.75 CHECK (weight BETWEEN 0.0 AND 1.0),
        evidence_count INTEGER NOT NULL DEFAULT 1,
        auto_generated INTEGER NOT NULL DEFAULT 1 CHECK (auto_generated IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK(source_claim_id <> target_claim_id),
        UNIQUE(user_id, source_claim_id, target_claim_id, rel_type),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(source_claim_id) REFERENCES memory_claims(id) ON DELETE CASCADE,
        FOREIGN KEY(target_claim_id) REFERENCES memory_claims(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_claim_synapses_source
        ON memory_claim_synapses(user_id, source_claim_id);
      CREATE INDEX IF NOT EXISTS idx_memory_claim_synapses_target
        ON memory_claim_synapses(user_id, target_claim_id);

      CREATE TABLE IF NOT EXISTS working_memory_entries (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        agent_id TEXT,
        scope_kind TEXT NOT NULL CHECK (scope_kind IN ('session', 'task_24h')),
        content TEXT NOT NULL,
        normalized_hash TEXT NOT NULL,
        salience_score REAL NOT NULL DEFAULT 0.6 CHECK (salience_score BETWEEN 0.0 AND 1.0),
        ttl_expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_working_memory_conv_ttl
        ON working_memory_entries(user_id, conversation_id, ttl_expires_at);

      CREATE TABLE IF NOT EXISTS memory_learning_jobs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        agent_id TEXT,
        provenance_source TEXT NOT NULL CHECK (provenance_source IN ('user_direct', 'tool_or_document', 'model_generated', 'inferred_unverified')),
        payload_json TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed_retry', 'dead_letter', 'cancelled')),
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        locked_until TEXT,
        next_retry_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memory_learning_jobs_poll
        ON memory_learning_jobs(status, next_retry_at, created_at ASC);

      CREATE TABLE IF NOT EXISTS memory_learning_events (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        job_id TEXT,
        event_type TEXT NOT NULL,
        claim_id TEXT,
        actor_kind TEXT NOT NULL CHECK (actor_kind IN ('router', 'validator', 'user_governance', 'gc_worker', 'migration')),
        provenance_source TEXT,
        summary TEXT NOT NULL,
        redacted_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_learning_events_user_time
        ON memory_learning_events(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS memory_claim_index_outbox (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        claim_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('upsert_index', 'delete_index', 'rebuild_all')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(claim_id) REFERENCES memory_claims(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_claim_outbox_status
        ON memory_claim_index_outbox(status, created_at ASC);

      CREATE TABLE IF NOT EXISTS memory_tombstones (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        claim_id TEXT NOT NULL,
        topic_canonical_key TEXT,
        content_sha256 TEXT NOT NULL,
        reason_kind TEXT NOT NULL CHECK (reason_kind IN ('hard_forget', 'soft_forget_expired', 'conversational_forget')),
        hard_deleted_at TEXT NOT NULL,
        UNIQUE(user_id, claim_id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_tombstones_hash
        ON memory_tombstones(user_id, content_sha256);

      CREATE TABLE IF NOT EXISTS memory_claim_embeddings (
        claim_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        dimensions INTEGER NOT NULL,
        embedding_json TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(claim_id) REFERENCES memory_claims(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_claim_embeddings_user
        ON memory_claim_embeddings(user_id);

      CREATE VIRTUAL TABLE IF NOT EXISTS memory_claims_fts USING fts5(
        claim_id UNINDEXED,
        user_id UNINDEXED,
        topic_label,
        statement,
        subject_slot
      );
    `);

    options.failureInjector?.("after_ddl");

    const now = new Date().toISOString();

    // 1. Seed user_memory_profiles
    const userRows = db.prepare("SELECT id FROM users").all() as Array<{
      id: string;
    }>;
    const insertProfile = db.prepare(`
      INSERT OR IGNORE INTO user_memory_profiles (
        user_id, global_learning_enabled, global_memory_usage_enabled,
        sensitive_memory_policy, soft_forget_retention_days, updated_at
      ) VALUES (?, 1, 1, 'redact', 30, ?)
    `);
    for (const u of userRows) {
      const info = insertProfile.run(u.id, now);
      if (info.changes > 0) migratedProfiles += 1;
    }

    // 2. Seed agent_memory_policies from agents.behavior_preferences
    const agentRows = db
      .prepare("SELECT id, user_id, behavior_preferences FROM agents")
      .all() as Array<{
      id: string;
      user_id: string;
      behavior_preferences: string;
    }>;
    const validAgentIds = new Set(agentRows.map((a) => a.id));
    const insertAgentPolicy = db.prepare(`
      INSERT OR IGNORE INTO agent_memory_policies (
        id, user_id, agent_id, memory_context_enabled, memory_learning_enabled,
        default_visibility_scope, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'user_global', ?)
    `);
    for (const a of agentRows) {
      let memoryRetention = true;
      try {
        const prefs = JSON.parse(a.behavior_preferences || "{}");
        if (prefs && prefs.memoryRetention === false) {
          memoryRetention = false;
        }
      } catch {
        memoryRetention = true;
      }
      const enabledFlag = memoryRetention ? 1 : 0;
      const info = insertAgentPolicy.run(
        `amp_${crypto.randomUUID()}`,
        a.user_id,
        a.id,
        enabledFlag,
        enabledFlag,
        now,
      );
      if (info.changes > 0) migratedAgentPolicies += 1;
    }

    options.failureInjector?.("after_policies");

    // Helper for deterministic topic upsert
    const topicCache = new Map<string, { id: string; label: string }>();
    const existingTopics = db
      .prepare("SELECT id, user_id, canonical_key, label FROM memory_topics")
      .all() as Array<{
      id: string;
      user_id: string;
      canonical_key: string;
      label: string;
    }>;
    for (const t of existingTopics) {
      topicCache.set(`${t.user_id}::${t.canonical_key}`, {
        id: t.id,
        label: t.label,
      });
    }

    const insertTopicStmt = db.prepare(`
      INSERT INTO memory_topics (
        id, user_id, canonical_key, label, domain_kind, needs_consolidation, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const getOrCreateTopic = (
      userId: string,
      spec: {
        canonicalKey: string;
        label: string;
        domainKind: TopicDomainKind;
        needsConsolidation: boolean;
      },
      ts: string,
    ): { id: string; label: string } => {
      const cacheKey = `${userId}::${spec.canonicalKey}`;
      const cached = topicCache.get(cacheKey);
      if (cached) return cached;

      const id = `top_${crypto.randomUUID()}`;
      insertTopicStmt.run(
        id,
        userId,
        spec.canonicalKey,
        spec.label,
        spec.domainKind,
        spec.needsConsolidation ? 1 : 0,
        ts,
        ts,
      );
      const entry = { id, label: spec.label };
      topicCache.set(cacheKey, entry);
      migratedTopics += 1;
      return entry;
    };

    // 3. Migrate non-deleted memory_neurons -> memory_topics + memory_claims (1:1 lossless)
    const neuronRows = db
      .prepare(
        `SELECT * FROM memory_neurons
         WHERE lifecycle_status <> 'deleted'
         ORDER BY created_at ASC`,
      )
      .all() as Array<any>;

    const neuronToClaimMap = new Map<string, string>();
    const existingClaims = db
      .prepare(
        "SELECT id, user_id, normalized_hash, legacy_neuron_id, legacy_memory_id FROM memory_claims",
      )
      .all() as Array<{
      id: string;
      user_id: string;
      normalized_hash: string;
      legacy_neuron_id: string | null;
      legacy_memory_id: string | null;
    }>;
    const claimHashSet = new Set<string>(
      existingClaims.map((c) => `${c.user_id}::${c.normalized_hash}`),
    );
    const migratedLegacyMemoryIds = new Set<string>(
      existingClaims
        .map((c) => c.legacy_memory_id)
        .filter((id): id is string => Boolean(id)),
    );
    for (const c of existingClaims) {
      if (c.legacy_neuron_id) {
        neuronToClaimMap.set(c.legacy_neuron_id, c.id);
      }
    }

    const insertClaimStmt = db.prepare(`
      INSERT INTO memory_claims (
        id, user_id, topic_id, learned_by_agent_id, statement, normalized_hash,
        subject_slot, provenance_source, trust_state, lifecycle_state,
        visibility_scope, privacy_classification, confidence, importance,
        salience_score, access_count, valid_from, valid_until, purge_after_at,
        legacy_neuron_id, legacy_memory_id, last_accessed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
    `);

    const insertFtsStmt = db.prepare(`
      INSERT INTO memory_claims_fts (claim_id, user_id, topic_label, statement, subject_slot)
      VALUES (?, ?, ?, ?, ?)
    `);

    const activeClaimMeta = new Map<
      string,
      {
        userId: string;
        lifecycleState: ClaimLifecycleState;
        contentHash: string;
      }
    >();

    for (const n of neuronRows) {
      if (neuronToClaimMap.has(n.id)) continue;

      const statement = normalizeMemoryContent(
        n.content || n.normalized_content || "",
      );
      if (!statement) continue;
      const normalizedHash = n.content_hash || computeContentHash(statement);
      const topicSpec = deriveTopicFromLegacyNeuron({
        category: n.category,
        subjectKey: n.subject_key ?? null,
        topicTagsJson: n.topic_tags_json ?? null,
        contentHash: normalizedHash,
      });
      const createdAt = n.created_at || now;
      const updatedAt = n.updated_at || createdAt;
      const topic = getOrCreateTopic(n.user_id, topicSpec, createdAt);

      const { provenanceSource, trustState } = mapLegacyEpistemicStatus(
        n.epistemic_status,
      );
      const lifecycleState = mapLegacyLifecycleStatus(n.lifecycle_status);
      const agentId =
        n.agent_id && validAgentIds.has(n.agent_id) ? n.agent_id : null;
      const visibilityScope = agentId ? "agent_scoped" : "user_global";
      const privacyRaw = String(n.privacy_classification || "standard");
      const privacy: PrivacyClassification = VALID_PRIVACY.has(
        privacyRaw as PrivacyClassification,
      )
        ? (privacyRaw as PrivacyClassification)
        : "standard";
      const confidence = Math.max(0, Math.min(1, Number(n.confidence ?? 0.8)));
      const importance = Math.max(0, Math.min(1, Number(n.importance ?? 0.65)));
      const claimId = `clm_${crypto.randomUUID()}`;

      const legacyMemId =
        n.legacy_memory_id && !migratedLegacyMemoryIds.has(n.legacy_memory_id)
          ? n.legacy_memory_id
          : null;

      insertClaimStmt.run(
        claimId,
        n.user_id,
        topic.id,
        agentId,
        statement,
        normalizedHash,
        n.subject_key ?? null,
        provenanceSource,
        trustState,
        lifecycleState,
        visibilityScope,
        privacy,
        confidence,
        importance,
        importance,
        Number(n.access_count || 0),
        n.valid_from || createdAt,
        n.valid_until ?? null,
        n.id,
        legacyMemId,
        n.last_accessed_at ?? null,
        createdAt,
        updatedAt,
      );

      neuronToClaimMap.set(n.id, claimId);
      claimHashSet.add(`${n.user_id}::${normalizedHash}`);
      if (legacyMemId) migratedLegacyMemoryIds.add(legacyMemId);
      migratedClaimsFromNeurons += 1;
      activeClaimMeta.set(claimId, {
        userId: n.user_id,
        lifecycleState,
        contentHash: normalizedHash,
      });

      if (lifecycleState === "active") {
        insertFtsStmt.run(
          claimId,
          n.user_id,
          topic.label,
          statement,
          n.subject_key ?? "",
        );
        indexedFtsClaims += 1;
      }
    }

    options.failureInjector?.("after_claims");

    // 4. Migrate unlinked orphan legacy `memories` rows (deduped by normalized hash)
    const orphanMemories = db
      .prepare(
        `SELECT m.* FROM memories m
         WHERE NOT EXISTS (
           SELECT 1 FROM memory_neurons n WHERE n.legacy_memory_id = m.id
         )
         ORDER BY m.created_at ASC`,
      )
      .all() as Array<any>;

    const insertEvidenceStmt = db.prepare(`
      INSERT INTO memory_evidence (
        id, user_id, claim_id, conversation_id, message_id, agent_id,
        provenance_source, source_kind, actor, idempotency_key, stance,
        excerpt, trust_delta, captured_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'supports', ?, ?, ?)
    `);

    const insertVersionStmt = db.prepare(`
      INSERT INTO memory_claim_versions (
        id, user_id, claim_id, version_number, statement_snapshot,
        trust_state_snapshot, lifecycle_state_snapshot, change_reason,
        learning_event_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
    `);

    for (const m of orphanMemories) {
      if (migratedLegacyMemoryIds.has(m.id)) continue;
      const statement = normalizeMemoryContent(m.content || "");
      if (!statement) continue;
      const normalizedHash = computeContentHash(statement);
      if (claimHashSet.has(`${m.user_id}::${normalizedHash}`)) continue;

      const tags = extractTopicTags(statement, 2);
      const topicSpec = deriveTopicFromLegacyNeuron({
        category: m.category || "fact",
        subjectKey: null,
        topicTagsJson: JSON.stringify(tags),
        contentHash: normalizedHash,
      });
      const createdAt = m.created_at || now;
      const updatedAt = m.updated_at || createdAt;
      const topic = getOrCreateTopic(m.user_id, topicSpec, createdAt);
      const agentId =
        m.agent_id && validAgentIds.has(m.agent_id) ? m.agent_id : null;
      const claimId = `clm_${crypto.randomUUID()}`;
      const conf = Math.max(0, Math.min(1, Number(m.confidence ?? 0.95)));

      insertClaimStmt.run(
        claimId,
        m.user_id,
        topic.id,
        agentId,
        statement,
        normalizedHash,
        null,
        "user_direct",
        "corroborated",
        "active",
        agentId ? "agent_scoped" : "user_global",
        "standard",
        conf,
        0.7,
        0.7,
        0,
        createdAt,
        null,
        null,
        m.id,
        m.last_recalled_at ?? null,
        createdAt,
        updatedAt,
      );

      insertEvidenceStmt.run(
        `evd_${crypto.randomUUID()}`,
        m.user_id,
        claimId,
        null,
        null,
        agentId,
        "user_direct",
        "legacy_migration",
        "migration",
        `mig005:orphan_mem:${m.id}`,
        summarizeNeuronContent(statement, 400),
        0.2,
        createdAt,
      );
      migratedEvidence += 1;

      insertVersionStmt.run(
        `cver_${crypto.randomUUID()}`,
        m.user_id,
        claimId,
        1,
        statement,
        "corroborated",
        "active",
        "legacy_migration_005_orphan_memory",
        createdAt,
      );
      migratedVersions += 1;

      insertFtsStmt.run(claimId, m.user_id, topic.label, statement, "");
      indexedFtsClaims += 1;

      claimHashSet.add(`${m.user_id}::${normalizedHash}`);
      migratedLegacyMemoryIds.add(m.id);
      migratedClaimsFromOrphanMemories += 1;
      activeClaimMeta.set(claimId, {
        userId: m.user_id,
        lifecycleState: "active",
        contentHash: normalizedHash,
      });
    }

    // 5. Migrate memory_provenance -> memory_evidence
    const provRows = db
      .prepare("SELECT * FROM memory_provenance ORDER BY created_at ASC")
      .all() as Array<any>;
    const seenIdemKeys = new Set<string>();
    for (const p of provRows) {
      const claimId = neuronToClaimMap.get(p.neuron_id);
      if (!claimId) continue;
      let idemKey: string | null = p.idempotency_key ?? null;
      if (idemKey) {
        const scoped = `${p.user_id}::${idemKey}`;
        if (seenIdemKeys.has(scoped)) {
          idemKey = null;
        } else {
          seenIdemKeys.add(scoped);
        }
      }
      const provSource = mapProvenanceSourceKind(p.source_kind, p.actor);
      const actor = mapEvidenceActor(p.actor);
      insertEvidenceStmt.run(
        `evd_${crypto.randomUUID()}`,
        p.user_id,
        claimId,
        p.conversation_id ?? null,
        p.message_id ?? null,
        null,
        provSource,
        p.source_kind || "conversation",
        actor,
        idemKey,
        p.excerpt || "",
        provSource === "user_direct" ? 0.25 : 0.1,
        p.created_at || now,
      );
      migratedEvidence += 1;
    }

    // 6. Migrate memory_neuron_versions -> memory_claim_versions
    const verRows = db
      .prepare(
        "SELECT * FROM memory_neuron_versions ORDER BY neuron_id, version ASC",
      )
      .all() as Array<any>;
    for (const v of verRows) {
      const claimId = neuronToClaimMap.get(v.neuron_id);
      if (!claimId) continue;
      const { trustState } = mapLegacyEpistemicStatus(v.epistemic_status);
      const lifecycleState = mapLegacyLifecycleStatus(v.lifecycle_status);
      insertVersionStmt.run(
        `cver_${crypto.randomUUID()}`,
        v.user_id,
        claimId,
        Number(v.version || 1),
        v.content,
        trustState,
        lifecycleState,
        v.change_reason || "legacy_migration_005",
        v.created_at || now,
      );
      migratedVersions += 1;
    }

    // 7. Migrate memory_synapses (004) -> memory_claim_synapses (005)
    const synRows = db
      .prepare(
        `SELECT * FROM memory_synapses
         WHERE lifecycle_status = 'active'
         ORDER BY created_at ASC`,
      )
      .all() as Array<any>;
    const insertSynapseStmt = db.prepare(`
      INSERT OR IGNORE INTO memory_claim_synapses (
        id, user_id, source_claim_id, target_claim_id, rel_type,
        weight, evidence_count, auto_generated, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
    `);
    for (const s of synRows) {
      const srcClaimId = neuronToClaimMap.get(s.source_neuron_id);
      const tgtClaimId = neuronToClaimMap.get(s.target_neuron_id);
      if (!srcClaimId || !tgtClaimId || srcClaimId === tgtClaimId) continue;
      const relType = mapLegacySynapseRelType(s.relationship_type);
      const weight = Math.max(0, Math.min(1, Number(s.weight ?? 0.75)));
      const createdAt = s.created_at || now;
      const updatedAt = s.updated_at || createdAt;
      const info = insertSynapseStmt.run(
        `csyn_${crypto.randomUUID()}`,
        s.user_id,
        srcClaimId,
        tgtClaimId,
        relType,
        weight,
        createdAt,
        updatedAt,
      );
      if (info.changes > 0) migratedSynapses += 1;
    }

    options.failureInjector?.("after_synapses");

    // 8. Migrate memory_embeddings (004) -> memory_claim_embeddings (005)
    const embRows = db
      .prepare("SELECT * FROM memory_embeddings")
      .all() as Array<any>;
    const insertEmbStmt = db.prepare(`
      INSERT OR REPLACE INTO memory_claim_embeddings (
        claim_id, user_id, model_id, dimensions, embedding_json, content_hash, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const embeddedClaimIds = new Set<string>();
    for (const e of embRows) {
      const claimId = neuronToClaimMap.get(e.neuron_id);
      if (!claimId) continue;
      insertEmbStmt.run(
        claimId,
        e.user_id,
        e.model_name || "hashed-bow-128",
        Number(e.dimensions || 128),
        e.vector_json,
        e.content_hash,
        e.updated_at || now,
      );
      embeddedClaimIds.add(claimId);
      migratedEmbeddings += 1;
    }

    // Queue missing embeddings for active migrated claims into memory_claim_index_outbox
    const insertOutboxStmt = db.prepare(`
      INSERT INTO memory_claim_index_outbox (
        id, user_id, claim_id, action, status, attempts, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, 'upsert_index', 'pending', 0, NULL, ?, ?)
    `);
    for (const [claimId, meta] of activeClaimMeta.entries()) {
      if (meta.lifecycleState === "active" && !embeddedClaimIds.has(claimId)) {
        insertOutboxStmt.run(
          `cobx_${crypto.randomUUID()}`,
          meta.userId,
          claimId,
          now,
          now,
        );
      }
    }

    // Record migration audit event per user
    if (migratedClaimsFromNeurons + migratedClaimsFromOrphanMemories > 0) {
      const insertEvent = db.prepare(`
        INSERT INTO memory_learning_events (
          id, user_id, job_id, event_type, claim_id, actor_kind,
          provenance_source, summary, redacted_at, created_at
        ) VALUES (?, ?, NULL, 'consolidated', NULL, 'migration', NULL, ?, NULL, ?)
      `);
      for (const u of userRows) {
        insertEvent.run(
          `mevt_${crypto.randomUUID()}`,
          u.id,
          "Migration 005 initialized local-first Autonomous Memory Engine schema.",
          now,
        );
      }
    }

    // 9. Post-migration integrity checks inside TX before COMMIT
    const fkErrors = db
      .prepare("PRAGMA foreign_key_check;")
      .all() as Array<any>;
    if (fkErrors.length > 0) {
      throw new Error(
        `Migration 005 foreign_key_check failed: ${JSON.stringify(fkErrors.slice(0, 5))}`,
      );
    }
    const integrityRow = db.prepare("PRAGMA integrity_check;").get() as
      { integrity_check?: string } | undefined;
    if (integrityRow?.integrity_check !== "ok") {
      throw new Error(
        `Migration 005 integrity_check failed: ${JSON.stringify(integrityRow)}`,
      );
    }

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(5, "005_autonomous_memory_engine", now);

    db.exec("COMMIT");

    return {
      applied: true,
      backupPath,
      migratedProfiles,
      migratedAgentPolicies,
      migratedTopics,
      migratedClaimsFromNeurons,
      migratedClaimsFromOrphanMemories,
      migratedEvidence,
      migratedVersions,
      migratedSynapses,
      migratedEmbeddings,
      indexedFtsClaims,
    };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
