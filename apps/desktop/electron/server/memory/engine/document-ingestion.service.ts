import crypto from "node:crypto";
import type {
  ChatAttachment,
  IngestionBatchDTO,
  IngestionPreviewItemDTO,
  IngestionPreviewResponseDTO,
  IngestionSourceKind,
  SensitiveMemoryPolicy,
  SourceDocumentDTO,
  VisibilityScope,
} from "@vrm/platform-contracts";
import type { IngestGrantReader } from "../../../main/ingest-grant-registry.js";
import { MemoryDomainError, normalizeMemoryContent } from "../domain.js";
import type { DocumentIngestionRepository } from "../repos/document-ingestion.repo.js";
import type { LearningJobRepository } from "../repos/learning-job.repo.js";
import {
  detectSensitiveContent,
  redactSensitiveText,
} from "./changeset-validator.service.js";
import type { LearningJobScheduler } from "./learning-job-scheduler.service.js";
import type { MemoryPolicyService } from "./memory-policy.service.js";

export interface TextChunkSlice {
  chunkIndex: number;
  content: string;
  chunkSha256: string;
  sourceLocator: string;
  headingPath: string | null;
  excerptPreview: string;
}

const DEFAULT_CHUNK_MAX_CHARS = 5500;
const DEFAULT_CHUNK_OVERLAP_CHARS = 300;
const MAX_CHUNKS_PER_FILE = 40;

export function chunkTextDocument(
  rawText: string,
  relativePath: string,
  mediaKind: "markdown" | "text",
  options: {
    maxChunkChars?: number;
    overlapChars?: number;
    maxChunks?: number;
  } = {},
): TextChunkSlice[] {
  const maxChars = options.maxChunkChars ?? DEFAULT_CHUNK_MAX_CHARS;
  const overlap = Math.min(
    Math.floor(maxChars / 4),
    options.overlapChars ?? DEFAULT_CHUNK_OVERLAP_CHARS,
  );
  const maxChunks = options.maxChunks ?? MAX_CHUNKS_PER_FILE;

  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  interface SectionBlock {
    headingPath: string | null;
    startLine: number;
    endLine: number;
    text: string;
  }

  const sections: SectionBlock[] = [];
  const headingStack: Array<{ level: number; title: string }> = [];
  let currentStart = 1;
  let currentLines: string[] = [];
  let currentHeading: string | null = null;

  const flushSection = (endLine: number) => {
    const joined = currentLines.join("\n").trim();
    if (joined) {
      sections.push({
        headingPath: currentHeading,
        startLine: currentStart,
        endLine: Math.max(currentStart, endLine),
        text: joined,
      });
    }
    currentLines = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i]!;
    const headingMatch =
      mediaKind === "markdown" ? line.match(/^(#{1,3})\s+(.+)$/) : null;
    if (headingMatch) {
      flushSection(lineNo - 1);
      const level = headingMatch[1]!.length;
      const title = headingMatch[2]!.trim();
      while (
        headingStack.length > 0 &&
        headingStack[headingStack.length - 1]!.level >= level
      ) {
        headingStack.pop();
      }
      headingStack.push({ level, title });
      currentHeading = headingStack.map((h) => h.title).join(" > ");
      currentStart = lineNo;
    }
    currentLines.push(line);
  }
  flushSection(lines.length);

  if (sections.length === 0) {
    return [];
  }

  const chunks: TextChunkSlice[] = [];
  for (const sec of sections) {
    if (chunks.length >= maxChunks) break;
    if (sec.text.length <= maxChars) {
      const idx = chunks.length;
      const locator = `${relativePath}#L${sec.startLine}-L${sec.endLine}${
        sec.headingPath ? ` (${sec.headingPath})` : ""
      }`;
      chunks.push({
        chunkIndex: idx,
        content: sec.text,
        chunkSha256: crypto
          .createHash("sha256")
          .update(sec.text, "utf8")
          .digest("hex"),
        sourceLocator: locator,
        headingPath: sec.headingPath,
        excerptPreview: normalizeMemoryContent(sec.text).slice(0, 360),
      });
      continue;
    }

    // Split oversized section on sliding window
    let cursor = 0;
    let subPart = 1;
    while (cursor < sec.text.length && chunks.length < maxChunks) {
      const sliceEnd = Math.min(sec.text.length, cursor + maxChars);
      const partText = sec.text.slice(cursor, sliceEnd).trim();
      if (partText) {
        const idx = chunks.length;
        const locator = `${relativePath}#L${sec.startLine}-L${sec.endLine} (part ${subPart}${
          sec.headingPath ? `: ${sec.headingPath}` : ""
        })`;
        chunks.push({
          chunkIndex: idx,
          content: partText,
          chunkSha256: crypto
            .createHash("sha256")
            .update(partText, "utf8")
            .digest("hex"),
          sourceLocator: locator,
          headingPath: sec.headingPath,
          excerptPreview: normalizeMemoryContent(partText).slice(0, 360),
        });
        subPart += 1;
      }
      if (sliceEnd >= sec.text.length) break;
      cursor = Math.max(cursor + 1, sliceEnd - overlap);
    }
  }

  return chunks;
}

export class DocumentIngestionService {
  private grantReader?: IngestGrantReader;
  private progressListener?: (batch: IngestionBatchDTO) => void;

  constructor(
    private readonly docRepo: DocumentIngestionRepository,
    private readonly jobRepo: LearningJobRepository,
    private readonly policyService: MemoryPolicyService,
    private readonly scheduler: LearningJobScheduler,
    grantReader?: IngestGrantReader,
    progressListener?: (batch: IngestionBatchDTO) => void,
  ) {
    this.grantReader = grantReader;
    this.progressListener = progressListener;
  }

  public setGrantReader(reader?: IngestGrantReader): void {
    this.grantReader = reader;
  }

  public setProgressListener(
    listener?: (batch: IngestionBatchDTO) => void,
  ): void {
    this.progressListener = listener;
  }

  private emitProgress(batch: IngestionBatchDTO | null): void {
    if (batch && this.progressListener) {
      try {
        this.progressListener(batch);
      } catch {
        // Progress listeners are best-effort notifications
      }
    }
  }

  public previewFromGrant(
    userId: string,
    grantId: string,
  ): IngestionPreviewResponseDTO {
    if (!this.grantReader) {
      throw new MemoryDomainError(
        "ingest_grant_reader_unavailable",
        "Desktop file grant reader is only available in the Electron desktop runtime.",
        400,
      );
    }
    const grant = this.grantReader.getGrantSummary(grantId);
    if (!grant || grant.canceled || !grant.grantId) {
      throw new MemoryDomainError(
        "ingest_grant_not_found",
        "Ingestion selection grant not found or expired.",
        404,
      );
    }

    const profile = this.policyService.getGlobalProfile(userId);
    const items: IngestionPreviewItemDTO[] = [];
    let readyCount = 0;
    let duplicateCount = 0;
    let updatedCount = 0;
    let tombstonedCount = 0;
    let skippedCount = grant.skippedCount;
    let estimatedJobs = 0;

    for (const file of grant.files) {
      if (file.status !== "ready") {
        items.push({
          relativePath: file.relativePath,
          displayName: file.displayName,
          mediaKind: file.mediaKind,
          mimeType: file.mimeType,
          byteSize: file.byteSize,
          contentSha256: file.contentSha256,
          disposition: "skipped",
          estimatedChunks: 0,
          reason: file.reason || file.status,
        });
        continue;
      }

      if (this.docRepo.isSourceTombstoned(userId, file.contentSha256)) {
        tombstonedCount += 1;
        items.push({
          relativePath: file.relativePath,
          displayName: file.displayName,
          mediaKind: file.mediaKind,
          mimeType: file.mimeType,
          byteSize: file.byteSize,
          contentSha256: file.contentSha256,
          disposition: "tombstoned",
          estimatedChunks: 0,
          reason: "Previously hard-forgotten source document",
        });
        continue;
      }

      const byHash = this.docRepo.findLatestIndexedByHash(
        userId,
        file.contentSha256,
      );
      if (byHash) {
        if (byHash.relativePath === file.relativePath) {
          duplicateCount += 1;
          items.push({
            relativePath: file.relativePath,
            displayName: file.displayName,
            mediaKind: file.mediaKind,
            mimeType: file.mimeType,
            byteSize: file.byteSize,
            contentSha256: file.contentSha256,
            disposition: "duplicate",
            estimatedChunks: 0,
            reason: "Already indexed with identical content",
          });
        } else {
          readyCount += 1;
          items.push({
            relativePath: file.relativePath,
            displayName: file.displayName,
            mediaKind: file.mediaKind,
            mimeType: file.mimeType,
            byteSize: file.byteSize,
            contentSha256: file.contentSha256,
            disposition: "renamed",
            estimatedChunks: 0,
            reason: `Matches indexed content at '${byHash.relativePath}'`,
          });
        }
        continue;
      }

      const byPath = this.docRepo.findLatestByRelativePath(
        userId,
        file.relativePath,
      );
      if (byPath && byPath.contentSha256 !== file.contentSha256) {
        updatedCount += 1;
        const est =
          file.mediaKind === "markdown" || file.mediaKind === "text"
            ? Math.max(1, Math.min(40, Math.ceil(file.byteSize / 5000)))
            : 1;
        estimatedJobs += est;
        items.push({
          relativePath: file.relativePath,
          displayName: file.displayName,
          mediaKind: file.mediaKind,
          mimeType: file.mimeType,
          byteSize: file.byteSize,
          contentSha256: file.contentSha256,
          disposition: "updated",
          estimatedChunks: est,
          reason: "Content changed since last import",
        });
        continue;
      }

      if (file.mediaKind !== "markdown" && file.mediaKind !== "text") {
        skippedCount += 1;
        items.push({
          relativePath: file.relativePath,
          displayName: file.displayName,
          mediaKind: file.mediaKind,
          mimeType: file.mimeType,
          byteSize: file.byteSize,
          contentSha256: file.contentSha256,
          disposition: "skipped",
          estimatedChunks: 0,
          reason: `Media kind '${file.mediaKind}' scheduled for P4 multimodal/AST phase`,
        });
        continue;
      }

      readyCount += 1;
      const est = Math.max(1, Math.min(40, Math.ceil(file.byteSize / 5000)));
      estimatedJobs += est;
      items.push({
        relativePath: file.relativePath,
        displayName: file.displayName,
        mediaKind: file.mediaKind,
        mimeType: file.mimeType,
        byteSize: file.byteSize,
        contentSha256: file.contentSha256,
        disposition: "new",
        estimatedChunks: est,
      });
    }

    return {
      grantId,
      rootLabel: grant.rootLabel || "Selected Files",
      totalScanned: grant.files.length,
      readyCount,
      duplicateCount,
      updatedCount,
      tombstonedCount,
      skippedCount,
      estimatedJobs,
      requiresExternalConsent:
        profile.sensitiveMemoryPolicy === "allow_with_consent" ||
        estimatedJobs > 0,
      items,
    };
  }

  public startBatchFromGrant(
    userId: string,
    input: {
      grantId: string;
      agentId?: string | null;
      visibilityScope?: Exclude<VisibilityScope, "user_private">;
      overrideSourceTombstone?: boolean;
      externalProviderConsentConfirmed?: boolean;
    },
  ): { batch: IngestionBatchDTO; documents: SourceDocumentDTO[] } {
    if (!this.grantReader) {
      throw new MemoryDomainError(
        "ingest_grant_reader_unavailable",
        "Desktop file grant reader is only available in the Electron desktop runtime.",
        400,
      );
    }

    const eff = this.policyService.getEffectivePolicy(userId, input.agentId);
    if (!eff.effectiveLearning) {
      throw new MemoryDomainError(
        "learning_policy_disabled",
        "Memory learning is currently disabled by user or agent policy.",
        403,
      );
    }

    if (
      eff.sensitiveMemoryPolicy === "allow_with_consent" &&
      !input.externalProviderConsentConfirmed
    ) {
      throw new MemoryDomainError(
        "external_consent_required",
        "Explicit externalProviderConsentConfirmed=true is required under allow_with_consent policy.",
        400,
      );
    }

    const grant = this.grantReader.getGrantSummary(input.grantId);
    if (!grant || grant.canceled || !grant.grantId) {
      throw new MemoryDomainError(
        "ingest_grant_not_found",
        "Ingestion selection grant not found or expired.",
        404,
      );
    }

    const readySummaries = grant.files.filter((f) => f.status === "ready");
    const batch = this.docRepo.createBatch({
      userId,
      agentId: input.agentId ?? null,
      sourceMode: grant.sourceMode ?? "directory",
      rootLabel: grant.rootLabel || "Selected Files",
      defaultVisibilityScope:
        input.visibilityScope ?? eff.defaultVisibilityScope,
      totalFiles: readySummaries.length,
      skippedFiles: grant.skippedCount,
    });

    const documents: SourceDocumentDTO[] = [];
    let enqueuedAny = false;
    let skippedCount = grant.skippedCount;
    let processedImmediate = 0;

    for (const summary of readySummaries) {
      if (this.docRepo.isSourceTombstoned(userId, summary.contentSha256)) {
        if (!input.overrideSourceTombstone) {
          skippedCount += 1;
          const skippedDoc = this.docRepo.createSourceDocument({
            userId,
            batchId: batch.id,
            relativePath: summary.relativePath,
            displayName: summary.displayName,
            mediaKind: summary.mediaKind,
            mimeType: summary.mimeType,
            byteSize: summary.byteSize,
            contentSha256: summary.contentSha256,
            status: "skipped_tombstoned",
            errorMessage: "Blocked by Source Tombstone",
          });
          documents.push(skippedDoc);
          this.jobRepo.recordEvent({
            userId,
            eventType: "blocked_source_tombstone",
            actorKind: "validator",
            provenanceSource: "tool_or_document",
            summary: `Blocked re-import of forgotten source '${summary.displayName}'`,
          });
          continue;
        }
        this.docRepo.clearSourceTombstoneForHash(userId, summary.contentSha256);
      }

      const existingSameHash = this.docRepo.findLatestIndexedByHash(
        userId,
        summary.contentSha256,
      );
      if (existingSameHash) {
        if (existingSameHash.relativePath === summary.relativePath) {
          skippedCount += 1;
          documents.push(
            this.docRepo.createSourceDocument({
              userId,
              batchId: batch.id,
              relativePath: summary.relativePath,
              displayName: summary.displayName,
              mediaKind: summary.mediaKind,
              mimeType: summary.mimeType,
              byteSize: summary.byteSize,
              contentSha256: summary.contentSha256,
              status: "skipped_duplicate",
            }),
          );
        } else {
          // Renamed/copied file with identical indexed content: record location without re-calling LLM
          processedImmediate += 1;
          const renamedDoc = this.docRepo.createSourceDocument({
            userId,
            batchId: batch.id,
            supersedesDocumentId: existingSameHash.id,
            relativePath: summary.relativePath,
            displayName: summary.displayName,
            mediaKind: summary.mediaKind,
            mimeType: summary.mimeType,
            byteSize: summary.byteSize,
            contentSha256: summary.contentSha256,
            status: "indexed",
            extractedSummary: existingSameHash.extractedSummary,
          });
          this.docRepo.updateDocument(userId, renamedDoc.id, {
            lastIngestedAt: new Date().toISOString(),
          });
          documents.push(this.docRepo.getDocumentById(userId, renamedDoc.id)!);
        }
        continue;
      }

      if (summary.mediaKind !== "markdown" && summary.mediaKind !== "text") {
        skippedCount += 1;
        documents.push(
          this.docRepo.createSourceDocument({
            userId,
            batchId: batch.id,
            relativePath: summary.relativePath,
            displayName: summary.displayName,
            mediaKind: summary.mediaKind,
            mimeType: summary.mimeType,
            byteSize: summary.byteSize,
            contentSha256: summary.contentSha256,
            status: "skipped_unsupported",
            errorMessage: `Media kind '${summary.mediaKind}' awaits P4 multimodal/AST implementation`,
          }),
        );
        continue;
      }

      // Read file securely through TOCTOU-checked grant reader
      const fileData = this.grantReader.readGrantedFile(
        input.grantId,
        summary.relativePath,
      );
      const rawText = fileData.data.toString("utf8");

      const res = this.enqueuePreparedTextDocument({
        userId,
        agentId: input.agentId ?? null,
        batchId: batch.id,
        relativePath: summary.relativePath,
        displayName: summary.displayName,
        mediaKind: summary.mediaKind,
        mimeType: summary.mimeType,
        byteSize: summary.byteSize,
        contentSha256: summary.contentSha256,
        rawText,
        sensitiveMemoryPolicy: eff.sensitiveMemoryPolicy,
        allowExternalProvider: Boolean(
          input.externalProviderConsentConfirmed ?? true,
        ),
        idempotencyPrefix: `doc`,
      });
      if (res.enqueued) enqueuedAny = true;
      if (res.skipped) skippedCount += 1;
      if (res.processedImmediate) processedImmediate += 1;
      documents.push(res.document);
    }

    const updatedBatch = this.docRepo.updateBatch(userId, batch.id, {
      status: enqueuedAny ? "running" : "completed",
      processedFiles: processedImmediate,
      skippedFiles: skippedCount,
      completedAt: enqueuedAny ? null : new Date().toISOString(),
    })!;
    this.emitProgress(updatedBatch);

    if (enqueuedAny) {
      setImmediate(() => {
        void this.scheduler.drainOnce();
      });
    }

    return { batch: updatedBatch, documents };
  }

  /**
   * Routes chat-attached markdown/text/URL documents through the same chunking,
   * validation, and provenance pipeline as Observatory document uploads.
   */
  public ingestChatAttachments(
    userId: string,
    input: {
      agentId?: string | null;
      conversationId: string;
      messageId: string;
      attachments: ChatAttachment[];
      incognito?: boolean;
      visibilityScope?: Exclude<VisibilityScope, "user_private">;
    },
  ): { batch: IngestionBatchDTO | null; documents: SourceDocumentDTO[] } {
    const eff = this.policyService.getEffectivePolicy(userId, input.agentId, {
      incognito: input.incognito,
    });
    if (!eff.effectiveLearning) {
      return { batch: null, documents: [] };
    }

    const textCandidates = input.attachments
      .map((att, index) => ({
        att,
        index,
        rawText: (att.textContent || att.excerpt || "").trim(),
      }))
      .filter(
        (item) =>
          (item.att.kind === "text" || item.att.kind === "url") &&
          item.rawText.length > 0,
      );

    if (textCandidates.length === 0) {
      return { batch: null, documents: [] };
    }

    const firstLabel = textCandidates[0]!.att.name;
    const rootLabel =
      textCandidates.length === 1
        ? firstLabel
        : `${firstLabel} (+${textCandidates.length - 1})`;

    const batch = this.docRepo.createBatch({
      userId,
      agentId: input.agentId ?? null,
      sourceMode: "chat_attachment",
      rootLabel: rootLabel.slice(0, 160),
      defaultVisibilityScope:
        input.visibilityScope ?? eff.defaultVisibilityScope,
      totalFiles: textCandidates.length,
      skippedFiles: 0,
    });

    const documents: SourceDocumentDTO[] = [];
    let enqueuedAny = false;
    let skippedCount = 0;
    let processedImmediate = 0;

    for (const item of textCandidates) {
      const lowerName = item.att.name.toLowerCase();
      const mime = (item.att.mimeType || "text/plain").toLowerCase();
      const mediaKind: "markdown" | "text" =
        lowerName.endsWith(".md") ||
        lowerName.endsWith(".markdown") ||
        mime.includes("markdown")
          ? "markdown"
          : "text";
      const safeName =
        item.att.name.replace(/[/\\:*?"<>|]+/g, "_").slice(0, 140) ||
        `attachment_${item.index}.txt`;
      const relativePath = `chat/${input.conversationId}/${safeName}`;
      const contentSha256 = crypto
        .createHash("sha256")
        .update(item.rawText, "utf8")
        .digest("hex");

      if (this.docRepo.isSourceTombstoned(userId, contentSha256)) {
        skippedCount += 1;
        const skippedDoc = this.docRepo.createSourceDocument({
          userId,
          batchId: batch.id,
          relativePath,
          displayName: item.att.name,
          mediaKind,
          mimeType: item.att.mimeType || "text/plain",
          byteSize:
            item.att.sizeBytes ?? Buffer.byteLength(item.rawText, "utf8"),
          contentSha256,
          status: "skipped_tombstoned",
          errorMessage: "Blocked by Source Tombstone",
        });
        documents.push(skippedDoc);
        this.jobRepo.recordEvent({
          userId,
          eventType: "blocked_source_tombstone",
          actorKind: "validator",
          provenanceSource: "tool_or_document",
          summary: `Blocked re-import of forgotten chat document '${item.att.name}'`,
        });
        continue;
      }

      const existingSameHash = this.docRepo.findLatestIndexedByHash(
        userId,
        contentSha256,
      );
      if (existingSameHash) {
        skippedCount += 1;
        documents.push(
          this.docRepo.createSourceDocument({
            userId,
            batchId: batch.id,
            relativePath,
            displayName: item.att.name,
            mediaKind,
            mimeType: item.att.mimeType || "text/plain",
            byteSize:
              item.att.sizeBytes ?? Buffer.byteLength(item.rawText, "utf8"),
            contentSha256,
            status: "skipped_duplicate",
          }),
        );
        continue;
      }

      const res = this.enqueuePreparedTextDocument({
        userId,
        agentId: input.agentId ?? null,
        batchId: batch.id,
        relativePath,
        displayName: item.att.name,
        mediaKind,
        mimeType:
          item.att.mimeType ||
          (mediaKind === "markdown" ? "text/markdown" : "text/plain"),
        byteSize: item.att.sizeBytes ?? Buffer.byteLength(item.rawText, "utf8"),
        contentSha256,
        rawText: item.rawText,
        sensitiveMemoryPolicy: eff.sensitiveMemoryPolicy,
        allowExternalProvider: true,
        idempotencyPrefix: `chat:${input.messageId}:att:${item.index}`,
      });
      if (res.enqueued) enqueuedAny = true;
      if (res.skipped) skippedCount += 1;
      if (res.processedImmediate) processedImmediate += 1;
      documents.push(res.document);
    }

    const updatedBatch = this.docRepo.updateBatch(userId, batch.id, {
      status: enqueuedAny ? "running" : "completed",
      processedFiles: processedImmediate,
      skippedFiles: skippedCount,
      completedAt: enqueuedAny ? null : new Date().toISOString(),
    })!;
    this.emitProgress(updatedBatch);

    if (enqueuedAny) {
      setImmediate(() => {
        void this.scheduler.drainOnce();
      });
    }

    return { batch: updatedBatch, documents };
  }

  private enqueuePreparedTextDocument(input: {
    userId: string;
    agentId: string | null;
    batchId: string;
    relativePath: string;
    displayName: string;
    mediaKind: "markdown" | "text";
    mimeType: string;
    byteSize: number;
    contentSha256: string;
    rawText: string;
    sensitiveMemoryPolicy: SensitiveMemoryPolicy;
    allowExternalProvider: boolean;
    idempotencyPrefix: string;
  }): {
    document: SourceDocumentDTO;
    enqueued: boolean;
    skipped: boolean;
    processedImmediate: boolean;
  } {
    const sens = detectSensitiveContent(input.rawText);
    if (
      sens.hasRawCredential ||
      (sens.hasSensitivePii && input.sensitiveMemoryPolicy === "block")
    ) {
      const secretDoc = this.docRepo.createSourceDocument({
        userId: input.userId,
        batchId: input.batchId,
        relativePath: input.relativePath,
        displayName: input.displayName,
        mediaKind: input.mediaKind,
        mimeType: input.mimeType,
        byteSize: input.byteSize,
        contentSha256: input.contentSha256,
        status: "skipped_secret",
        errorMessage: sens.hasRawCredential
          ? "Blocked raw credential detected in document"
          : "Blocked PII under sensitiveMemoryPolicy='block'",
      });
      this.jobRepo.recordEvent({
        userId: input.userId,
        eventType: "ingest_skipped_secret",
        actorKind: "validator",
        provenanceSource: "tool_or_document",
        summary: `Skipped '${input.displayName}' due to secret/sensitive policy`,
      });
      return {
        document: secretDoc,
        enqueued: false,
        skipped: true,
        processedImmediate: false,
      };
    }

    const safeText = redactSensitiveText(input.rawText);
    const previousAtPath = this.docRepo.findLatestByRelativePath(
      input.userId,
      input.relativePath,
    );

    const doc = this.docRepo.createSourceDocument({
      userId: input.userId,
      batchId: input.batchId,
      supersedesDocumentId: previousAtPath?.id ?? null,
      relativePath: input.relativePath,
      displayName: input.displayName,
      mediaKind: input.mediaKind,
      mimeType: input.mimeType,
      byteSize: input.byteSize,
      contentSha256: input.contentSha256,
      status: "pending",
    });

    const chunks = chunkTextDocument(
      safeText,
      input.relativePath,
      input.mediaKind,
    );
    if (chunks.length === 0) {
      this.docRepo.updateDocument(input.userId, doc.id, {
        status: "indexed",
        extractedSummary: "Empty or whitespace-only document.",
        lastIngestedAt: new Date().toISOString(),
      });
      return {
        document: this.docRepo.getDocumentById(input.userId, doc.id)!,
        enqueued: false,
        skipped: false,
        processedImmediate: true,
      };
    }

    let enqueued = false;
    const sourceKind: IngestionSourceKind =
      input.mediaKind === "markdown" ? "markdown" : "text";
    for (const ch of chunks) {
      const chunkRow = this.docRepo.createChunk({
        userId: input.userId,
        documentId: doc.id,
        chunkIndex: ch.chunkIndex,
        chunkSha256: ch.chunkSha256,
        sourceLocator: ch.sourceLocator,
        excerptPreview: ch.excerptPreview,
      });
      const payloadJson = JSON.stringify({
        sourceKind,
        content: ch.content,
        allowExternalProvider: input.allowExternalProvider,
        metadata: {
          displayName: doc.displayName,
          relativePath: doc.relativePath,
          locator: ch.sourceLocator,
          headingPath: ch.headingPath,
          totalChunks: chunks.length,
          chunkIndex: ch.chunkIndex,
        },
      });
      const { created } = this.jobRepo.enqueueJob({
        userId: input.userId,
        agentId: input.agentId,
        jobKind: "document_chunk",
        priority: 50,
        batchId: input.batchId,
        documentId: doc.id,
        chunkId: chunkRow.id,
        provenanceSource: "tool_or_document",
        payloadJson,
        idempotencyKey: `${input.idempotencyPrefix}:${doc.id}:chunk:${ch.chunkIndex}:${ch.chunkSha256}`,
      });
      if (created) enqueued = true;
    }

    return {
      document: doc,
      enqueued,
      skipped: false,
      processedImmediate: false,
    };
  }

  public pauseBatch(userId: string, batchId: string): IngestionBatchDTO {
    const batch = this.docRepo.getBatchById(userId, batchId);
    if (!batch) {
      throw new MemoryDomainError(
        "ingest_batch_not_found",
        `Ingestion batch not found: ${batchId}`,
        404,
      );
    }
    if (batch.status === "paused") {
      return batch;
    }
    if (batch.status !== "queued" && batch.status !== "running") {
      throw new MemoryDomainError(
        "ingest_batch_not_pausable",
        `Cannot pause batch in '${batch.status}' state.`,
        409,
      );
    }

    const pausedCount = this.jobRepo.pauseJobsForBatch(userId, batchId);
    const updated = this.docRepo.updateBatch(userId, batchId, {
      status: "paused",
      errorSummary: `Paused by user (${pausedCount} pending job(s) paused)`,
    })!;
    this.emitProgress(updated);

    this.jobRepo.recordEvent({
      userId,
      eventType: "ingest_paused",
      actorKind: "user_governance",
      provenanceSource: "user_direct",
      summary: `Paused ingestion batch '${batch.rootLabel}' (${pausedCount} job(s))`,
    });

    return updated;
  }

  public resumeBatch(userId: string, batchId: string): IngestionBatchDTO {
    const batch = this.docRepo.getBatchById(userId, batchId);
    if (!batch) {
      throw new MemoryDomainError(
        "ingest_batch_not_found",
        `Ingestion batch not found: ${batchId}`,
        404,
      );
    }
    if (batch.status === "running" || batch.status === "queued") {
      return batch;
    }
    if (batch.status !== "paused") {
      throw new MemoryDomainError(
        "ingest_batch_not_paused",
        `Only paused ingestion batches can be resumed (current status: '${batch.status}').`,
        409,
      );
    }

    const resumedCount = this.jobRepo.resumeJobsForBatch(userId, batchId);
    const docs = this.docRepo.listDocumentsByBatch(userId, batchId);
    const hasUnfinishedDocs = docs.some(
      (d) => d.status === "pending" || d.status === "processing",
    );
    const hasWork = resumedCount > 0 || hasUnfinishedDocs;

    const updated = this.docRepo.updateBatch(userId, batchId, {
      status: hasWork ? "running" : "completed",
      errorSummary: null,
      completedAt: hasWork ? null : new Date().toISOString(),
    })!;
    this.emitProgress(updated);

    this.jobRepo.recordEvent({
      userId,
      eventType: "ingest_resumed",
      actorKind: "user_governance",
      provenanceSource: "user_direct",
      summary: `Resumed ingestion batch '${batch.rootLabel}' (${resumedCount} job(s))`,
    });

    if (resumedCount > 0) {
      setImmediate(() => {
        void this.scheduler.drainOnce();
      });
    }

    return updated;
  }

  public cancelBatch(userId: string, batchId: string): IngestionBatchDTO {
    const batch = this.docRepo.getBatchById(userId, batchId);
    if (!batch) {
      throw new MemoryDomainError(
        "ingest_batch_not_found",
        `Ingestion batch not found: ${batchId}`,
        404,
      );
    }

    const cancelledPending = this.jobRepo.cancelJobsForBatch(userId, batchId);
    this.scheduler.cancelActiveBatchJobs(batchId);

    const now = new Date().toISOString();
    const docs = this.docRepo.listDocumentsByBatch(userId, batchId);
    for (const d of docs) {
      if (d.status === "pending" || d.status === "processing") {
        this.docRepo.updateDocument(userId, d.id, {
          status: "failed",
          errorMessage: "Cancelled by user",
        });
      }
    }

    const updated = this.docRepo.updateBatch(userId, batchId, {
      status: "cancelled",
      completedAt: now,
      errorSummary: `Cancelled by user (${cancelledPending} pending job(s) cancelled)`,
    })!;
    this.emitProgress(updated);

    this.jobRepo.recordEvent({
      userId,
      eventType: "ingest_cancelled",
      actorKind: "user_governance",
      provenanceSource: "user_direct",
      summary: `Cancelled ingestion batch '${batch.rootLabel}'`,
    });

    return updated;
  }
}
