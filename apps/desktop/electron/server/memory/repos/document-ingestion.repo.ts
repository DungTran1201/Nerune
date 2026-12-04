import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  DocumentChunkDTO,
  IngestionBatchDTO,
  IngestionBatchStatus,
  IngestionMediaKind,
  IngestionSourceMode,
  SourceDocumentDTO,
  SourceDocumentStatus,
  SourceTombstoneDTO,
  VisibilityScope,
} from "@vrm/platform-contracts";

function mapBatchRow(r: any): IngestionBatchDTO {
  return {
    id: r.id,
    userId: r.user_id,
    agentId: r.agent_id ?? null,
    sourceMode: r.source_mode as IngestionSourceMode,
    rootLabel: r.root_label,
    defaultVisibilityScope: r.default_visibility_scope as Exclude<
      VisibilityScope,
      "user_private"
    >,
    status: r.status as IngestionBatchStatus,
    totalFiles: Number(r.total_files || 0),
    processedFiles: Number(r.processed_files || 0),
    skippedFiles: Number(r.skipped_files || 0),
    failedFiles: Number(r.failed_files || 0),
    claimsCreated: Number(r.claims_created || 0),
    claimsReinforced: Number(r.claims_reinforced || 0),
    errorSummary: r.error_summary ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at ?? null,
  };
}

function mapDocumentRow(r: any): SourceDocumentDTO {
  return {
    id: r.id,
    userId: r.user_id,
    batchId: r.batch_id,
    supersedesDocumentId: r.supersedes_document_id ?? null,
    relativePath: r.relative_path,
    displayName: r.display_name,
    mediaKind: r.media_kind as IngestionMediaKind,
    mimeType: r.mime_type,
    byteSize: Number(r.byte_size || 0),
    contentSha256: r.content_sha256,
    status: r.status as SourceDocumentStatus,
    extractedSummary: r.extracted_summary ?? null,
    errorMessage: r.error_message ?? null,
    purgeAfterAt: r.purge_after_at ?? null,
    lastIngestedAt: r.last_ingested_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapChunkRow(r: any): DocumentChunkDTO {
  return {
    id: r.id,
    userId: r.user_id,
    documentId: r.document_id,
    chunkIndex: Number(r.chunk_index || 0),
    chunkSha256: r.chunk_sha256,
    sourceLocator: r.source_locator,
    excerptPreview: r.excerpt_preview || "",
    status: r.status as DocumentChunkDTO["status"],
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapSourceTombstoneRow(r: any): SourceTombstoneDTO {
  return {
    id: r.id,
    userId: r.user_id,
    documentId: r.document_id,
    contentSha256: r.content_sha256,
    relativePathHash: r.relative_path_hash,
    reasonKind: r.reason_kind as SourceTombstoneDTO["reasonKind"],
    hardDeletedAt: r.hard_deleted_at,
  };
}

export function hashRelativePath(relativePath: string): string {
  return crypto
    .createHash("sha256")
    .update(relativePath.trim().toLowerCase(), "utf8")
    .digest("hex");
}

export class DocumentIngestionRepository {
  constructor(private readonly db: DatabaseSync) {}

  public createBatch(input: {
    userId: string;
    agentId?: string | null;
    sourceMode: IngestionSourceMode;
    rootLabel: string;
    defaultVisibilityScope?: Exclude<VisibilityScope, "user_private">;
    totalFiles: number;
    skippedFiles?: number;
  }): IngestionBatchDTO {
    const id = `ibat_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_ingestion_batches (
          id, user_id, agent_id, source_mode, root_label, default_visibility_scope,
          status, total_files, processed_files, skipped_files, failed_files,
          claims_created, claims_reinforced, error_summary, created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, 0, ?, 0, 0, 0, NULL, ?, ?, NULL)`,
      )
      .run(
        id,
        input.userId,
        input.agentId ?? null,
        input.sourceMode,
        input.rootLabel.slice(0, 240),
        input.defaultVisibilityScope ?? "user_global",
        input.totalFiles,
        input.skippedFiles ?? 0,
        now,
        now,
      );
    return this.getBatchById(input.userId, id)!;
  }

  public getBatchById(
    userId: string,
    batchId: string,
  ): IngestionBatchDTO | null {
    const row = this.db
      .prepare(
        "SELECT * FROM memory_ingestion_batches WHERE user_id = ? AND id = ?",
      )
      .get(userId, batchId) as any;
    return row ? mapBatchRow(row) : null;
  }

  public listBatches(userId: string, limit: number = 30): IngestionBatchDTO[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_ingestion_batches
         WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
      )
      .all(userId, limit) as any[];
    return rows.map(mapBatchRow);
  }

  public updateBatch(
    userId: string,
    batchId: string,
    patch: Partial<{
      status: IngestionBatchStatus;
      processedFiles: number;
      skippedFiles: number;
      failedFiles: number;
      claimsCreated: number;
      claimsReinforced: number;
      errorSummary: string | null;
      completedAt: string | null;
    }>,
  ): IngestionBatchDTO | null {
    const existing = this.getBatchById(userId, batchId);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE memory_ingestion_batches
         SET status = ?,
             processed_files = ?,
             skipped_files = ?,
             failed_files = ?,
             claims_created = ?,
             claims_reinforced = ?,
             error_summary = ?,
             completed_at = ?,
             updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        patch.processedFiles ?? existing.processedFiles,
        patch.skippedFiles ?? existing.skippedFiles,
        patch.failedFiles ?? existing.failedFiles,
        patch.claimsCreated ?? existing.claimsCreated,
        patch.claimsReinforced ?? existing.claimsReinforced,
        patch.errorSummary !== undefined
          ? patch.errorSummary
          : existing.errorSummary,
        patch.completedAt !== undefined
          ? patch.completedAt
          : existing.completedAt,
        now,
        userId,
        batchId,
      );
    return this.getBatchById(userId, batchId);
  }

  public createSourceDocument(input: {
    userId: string;
    batchId: string;
    supersedesDocumentId?: string | null;
    relativePath: string;
    displayName: string;
    mediaKind: IngestionMediaKind;
    mimeType: string;
    byteSize: number;
    contentSha256: string;
    status?: SourceDocumentStatus;
    extractedSummary?: string | null;
    errorMessage?: string | null;
  }): SourceDocumentDTO {
    const id = `sdoc_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_source_documents (
          id, user_id, batch_id, supersedes_document_id, relative_path, display_name,
          media_kind, mime_type, byte_size, content_sha256, status,
          extracted_summary, error_message, purge_after_at, last_ingested_at,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.batchId,
        input.supersedesDocumentId ?? null,
        input.relativePath.slice(0, 512),
        input.displayName.slice(0, 200),
        input.mediaKind,
        input.mimeType.slice(0, 120),
        input.byteSize,
        input.contentSha256,
        input.status ?? "pending",
        input.extractedSummary ? input.extractedSummary.slice(0, 2000) : null,
        input.errorMessage ? input.errorMessage.slice(0, 500) : null,
        now,
        now,
      );
    return this.getDocumentById(input.userId, id)!;
  }

  public getDocumentById(
    userId: string,
    documentId: string,
  ): SourceDocumentDTO | null {
    const row = this.db
      .prepare(
        "SELECT * FROM memory_source_documents WHERE user_id = ? AND id = ?",
      )
      .get(userId, documentId) as any;
    return row ? mapDocumentRow(row) : null;
  }

  public listDocumentsByBatch(
    userId: string,
    batchId: string,
  ): SourceDocumentDTO[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_source_documents
         WHERE user_id = ? AND batch_id = ? ORDER BY created_at ASC`,
      )
      .all(userId, batchId) as any[];
    return rows.map(mapDocumentRow);
  }

  public listDocuments(
    userId: string,
    options: { includeForgotten?: boolean; limit?: number } = {},
  ): SourceDocumentDTO[] {
    const limit = Math.max(1, Math.min(500, options.limit ?? 200));
    const rows = options.includeForgotten
      ? (this.db
          .prepare(
            `SELECT * FROM memory_source_documents
             WHERE user_id = ? AND status <> 'purged'
             ORDER BY updated_at DESC LIMIT ?`,
          )
          .all(userId, limit) as any[])
      : (this.db
          .prepare(
            `SELECT * FROM memory_source_documents
             WHERE user_id = ? AND status NOT IN ('soft_forgotten', 'purged')
             ORDER BY updated_at DESC LIMIT ?`,
          )
          .all(userId, limit) as any[]);
    return rows.map(mapDocumentRow);
  }

  public findLatestIndexedByHash(
    userId: string,
    contentSha256: string,
  ): SourceDocumentDTO | null {
    const row = this.db
      .prepare(
        `SELECT * FROM memory_source_documents
         WHERE user_id = ? AND content_sha256 = ? AND status = 'indexed'
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(userId, contentSha256) as any;
    return row ? mapDocumentRow(row) : null;
  }

  public findLatestByRelativePath(
    userId: string,
    relativePath: string,
  ): SourceDocumentDTO | null {
    const row = this.db
      .prepare(
        `SELECT * FROM memory_source_documents
         WHERE user_id = ? AND relative_path = ? AND status NOT IN ('purged', 'skipped_tombstoned')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(userId, relativePath) as any;
    return row ? mapDocumentRow(row) : null;
  }

  public updateDocument(
    userId: string,
    documentId: string,
    patch: Partial<{
      status: SourceDocumentStatus;
      extractedSummary: string | null;
      errorMessage: string | null;
      purgeAfterAt: string | null;
      lastIngestedAt: string | null;
      relativePath: string;
    }>,
  ): SourceDocumentDTO | null {
    const existing = this.getDocumentById(userId, documentId);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE memory_source_documents
         SET status = ?,
             extracted_summary = ?,
             error_message = ?,
             purge_after_at = ?,
             last_ingested_at = ?,
             relative_path = ?,
             updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        patch.extractedSummary !== undefined
          ? patch.extractedSummary
            ? patch.extractedSummary.slice(0, 2000)
            : null
          : existing.extractedSummary,
        patch.errorMessage !== undefined
          ? patch.errorMessage
            ? patch.errorMessage.slice(0, 500)
            : null
          : existing.errorMessage,
        patch.purgeAfterAt !== undefined
          ? patch.purgeAfterAt
          : existing.purgeAfterAt,
        patch.lastIngestedAt !== undefined
          ? patch.lastIngestedAt
          : existing.lastIngestedAt,
        patch.relativePath ?? existing.relativePath,
        now,
        userId,
        documentId,
      );
    return this.getDocumentById(userId, documentId);
  }

  public createChunk(input: {
    userId: string;
    documentId: string;
    chunkIndex: number;
    chunkSha256: string;
    sourceLocator: string;
    excerptPreview: string;
  }): DocumentChunkDTO {
    const id = `dchk_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_document_chunks (
          id, user_id, document_id, chunk_index, chunk_sha256,
          source_locator, excerpt_preview, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.documentId,
        input.chunkIndex,
        input.chunkSha256,
        input.sourceLocator.slice(0, 240),
        input.excerptPreview.slice(0, 500),
        now,
        now,
      );
    const row = this.db
      .prepare("SELECT * FROM memory_document_chunks WHERE id = ?")
      .get(id) as any;
    return mapChunkRow(row);
  }

  public listChunksByDocument(
    userId: string,
    documentId: string,
  ): DocumentChunkDTO[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_document_chunks
         WHERE user_id = ? AND document_id = ?
         ORDER BY chunk_index ASC`,
      )
      .all(userId, documentId) as any[];
    return rows.map(mapChunkRow);
  }

  public updateChunkStatus(
    userId: string,
    chunkId: string,
    status: DocumentChunkDTO["status"],
  ): void {
    this.db
      .prepare(
        `UPDATE memory_document_chunks
         SET status = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(status, new Date().toISOString(), userId, chunkId);
  }

  public recordSourceTombstone(input: {
    userId: string;
    documentId: string;
    contentSha256: string;
    relativePath: string;
    reasonKind: SourceTombstoneDTO["reasonKind"];
  }): SourceTombstoneDTO {
    const id = `stmb_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const pathHash = hashRelativePath(input.relativePath);
    this.db
      .prepare(
        `INSERT OR IGNORE INTO memory_source_tombstones (
          id, user_id, document_id, content_sha256, relative_path_hash, reason_kind, hard_deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.documentId,
        input.contentSha256,
        pathHash,
        input.reasonKind,
        now,
      );
    const row = this.db
      .prepare(
        "SELECT * FROM memory_source_tombstones WHERE user_id = ? AND document_id = ?",
      )
      .get(input.userId, input.documentId) as any;
    return mapSourceTombstoneRow(row);
  }

  public isSourceTombstoned(userId: string, contentSha256: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS found FROM memory_source_tombstones
         WHERE user_id = ? AND content_sha256 = ? LIMIT 1`,
      )
      .get(userId, contentSha256) as { found?: number } | undefined;
    return Boolean(row?.found);
  }

  public clearSourceTombstoneForHash(
    userId: string,
    contentSha256: string,
  ): number {
    const info = this.db
      .prepare(
        `DELETE FROM memory_source_tombstones
         WHERE user_id = ? AND content_sha256 = ?`,
      )
      .run(userId, contentSha256);
    return Number(info.changes || 0);
  }
}
