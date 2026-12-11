import { SOLARIS_MEMORY_TOOL_DEFINITIONS } from "@vrm/shared";
import type { MemoryDomainError } from "../../../memory/domain.js";
import { redactSensitiveText } from "../../../memory/engine/changeset-validator.service.js";
import type { AutonomousMemoryEngine } from "../../../memory/engine/index.js";
import type { SolarisToolHandlerContext } from "../../infrastructure/tool-definition-registry.js";
import { ToolLibrarySecurityError } from "../../security/file-access-policy.js";

function byId(id: string) {
  const found = SOLARIS_MEMORY_TOOL_DEFINITIONS.find((t) => t.id === id);
  if (!found) {
    throw new Error(`Missing Solaris memory tool definition: ${id}`);
  }
  return found;
}

function requireMemoryEngine(
  ctx: SolarisToolHandlerContext,
): AutonomousMemoryEngine {
  if (!ctx.autonomousMemory) {
    throw new ToolLibrarySecurityError(
      "memory_engine_unavailable",
      "Autonomous Memory Engine is not initialized in this runtime.",
      503,
    );
  }
  return ctx.autonomousMemory;
}

function assertConfirmed(
  ctx: SolarisToolHandlerContext,
  actionName: string,
): void {
  if (ctx.confirmed !== true) {
    throw new ToolLibrarySecurityError(
      "confirmation_required",
      `Action '${actionName}' mutates or ingests knowledge and requires explicit confirmation.`,
      403,
      "Re-run this action after user confirmation is granted.",
    );
  }
}

function wrapMemoryDomainError(err: unknown): never {
  if (err instanceof ToolLibrarySecurityError) {
    throw err;
  }
  if (
    err &&
    typeof err === "object" &&
    "code" in err &&
    typeof (err as MemoryDomainError).code === "string"
  ) {
    const mErr = err as MemoryDomainError;
    throw new ToolLibrarySecurityError(
      mErr.code,
      mErr.message || "Memory operation failed.",
      typeof mErr.httpStatus === "number" ? mErr.httpStatus : 400,
    );
  }
  throw err;
}

function redactSafeText(text: string | null | undefined): string {
  if (!text) return "";
  return redactSensitiveText(text);
}

function isClaimVisibleToAgent(
  claim: {
    lifecycleState: string;
    visibilityScope: string;
    privacyClassification: string;
    learnedByAgentId?: string | null;
  },
  agentId?: string,
  allowSoftForgotten = false,
): boolean {
  if (claim.lifecycleState === "purged") return false;
  if (!allowSoftForgotten && claim.lifecycleState === "soft_forgotten") {
    return false;
  }
  if (claim.visibilityScope === "user_private") return false;
  if (claim.privacyClassification === "restricted") return false;
  if (
    agentId &&
    claim.visibilityScope === "agent_scoped" &&
    claim.learnedByAgentId &&
    claim.learnedByAgentId !== agentId
  ) {
    return false;
  }
  return true;
}

export const SOLARIS_MEMORY_TOOLS = [
  {
    definition: byId("memory_hybrid_search"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const engine = requireMemoryEngine(ctx);
      const query = String(args.query ?? "").trim();
      if (!query) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'query' is required and cannot be empty.",
          400,
        );
      }

      const defaultTopK = Math.max(
        1,
        Math.min(20, Number(config.defaultTopK ?? 6) || 6),
      );
      const maxCapsuleChars = Math.max(
        400,
        Math.min(12000, Number(config.maxCapsuleChars ?? 2400) || 2400),
      );
      const topK = Math.max(
        1,
        Math.min(20, Number(args.topK ?? defaultTopK) || defaultTopK),
      );
      const maxChars = Math.max(
        400,
        Math.min(
          maxCapsuleChars,
          Number(args.maxChars ?? maxCapsuleChars) || maxCapsuleChars,
        ),
      );
      const includeWorkingMemory =
        args.includeWorkingMemory === undefined
          ? true
          : Boolean(args.includeWorkingMemory);

      try {
        const capsule = engine.retrieval.retrieve(ctx.userId, query, {
          agentId: ctx.agentId ?? null,
          conversationId: ctx.conversationId ?? null,
          topK,
          maxChars,
          includeWorkingMemory,
          includeCoreFallback: true,
        });

        const claims = capsule.scoredClaims.map((sc) => ({
          id: sc.claim.id,
          topicId: sc.claim.topicId,
          statement: redactSafeText(sc.claim.statement),
          trustState: sc.claim.trustState,
          visibilityScope: sc.claim.visibilityScope,
          confidence: sc.claim.confidence,
          importance: sc.claim.importance,
          score: sc.scoreBreakdown.finalScore,
          explanation: sc.scoreBreakdown.explanation,
        }));

        return {
          blockedByPolicy: capsule.blockedByPolicy,
          totalReturned: claims.length,
          claims,
          synapseSummaries: capsule.synapseSummaries ?? [],
          conflictWarnings: capsule.conflictWarnings ?? [],
          workingMemoryCount: capsule.workingMemoryEntries?.length ?? 0,
          capsuleText: redactSafeText(capsule.compiledText),
        };
      } catch (err) {
        wrapMemoryDomainError(err);
      }
    },
  },
  {
    definition: byId("memory_topic_explorer"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const engine = requireMemoryEngine(ctx);
      const mode = String(args.mode ?? "topics");
      const maxItems = Math.max(
        5,
        Math.min(100, Number(config.maxItems ?? 50) || 50),
      );
      const limit = Math.max(
        1,
        Math.min(maxItems, Number(args.limit ?? 25) || 25),
      );
      const search = String(args.search ?? "")
        .trim()
        .toLowerCase();

      if (ctx.agentId) {
        const policy = engine.policyService.getEffectivePolicy(
          ctx.userId,
          ctx.agentId,
        );
        if (!policy.effectiveUsage) {
          throw new ToolLibrarySecurityError(
            "memory_policy_disabled",
            "Memory inspection is disabled for this agent by effective Memory Policy.",
            403,
          );
        }
      }

      try {
        if (mode === "topics") {
          let topics = engine.topicClaimRepo.listTopics(ctx.userId, limit);
          if (search) {
            topics = topics.filter(
              (t) =>
                t.label.toLowerCase().includes(search) ||
                t.canonicalKey.toLowerCase().includes(search) ||
                t.domainKind.toLowerCase().includes(search),
            );
          }
          return {
            mode,
            count: topics.length,
            topics: topics.map((t) => ({
              id: t.id,
              canonicalKey: t.canonicalKey,
              label: t.label,
              domainKind: t.domainKind,
              needsConsolidation: t.needsConsolidation,
              updatedAt: t.updatedAt,
            })),
            claims: [],
            synapses: [],
          };
        }

        if (mode === "claims") {
          const topicId =
            typeof args.topicId === "string" && args.topicId.trim()
              ? args.topicId.trim()
              : undefined;
          const rawClaims = engine.topicClaimRepo.listClaims(ctx.userId, {
            topicId,
            query: search || undefined,
            includeUserPrivate: false,
            limit,
          });
          const visibleClaims = rawClaims.filter((c) =>
            isClaimVisibleToAgent(c, ctx.agentId),
          );
          return {
            mode,
            count: visibleClaims.length,
            topics: [],
            claims: visibleClaims.map((c) => ({
              id: c.id,
              topicId: c.topicId,
              statement: redactSafeText(c.statement),
              trustState: c.trustState,
              lifecycleState: c.lifecycleState,
              visibilityScope: c.visibilityScope,
              confidence: c.confidence,
              importance: c.importance,
              provenanceSource: c.provenanceSource,
              updatedAt: c.updatedAt,
            })),
            synapses: [],
          };
        }

        if (mode === "claim_detail") {
          const claimId = String(args.claimId ?? "").trim();
          if (!claimId) {
            throw new ToolLibrarySecurityError(
              "invalid_arguments",
              "Field 'claimId' is required when mode is 'claim_detail'.",
              400,
            );
          }
          const claim = engine.topicClaimRepo.getClaimById(ctx.userId, claimId);
          if (!claim || !isClaimVisibleToAgent(claim, ctx.agentId, true)) {
            throw new ToolLibrarySecurityError(
              "claim_not_found",
              `Claim '${claimId}' was not found or is not accessible to this agent.`,
              404,
            );
          }
          const topic = engine.topicClaimRepo.getTopicById(
            ctx.userId,
            claim.topicId,
          );
          const synapses = engine.synRepo.listByClaim(ctx.userId, claimId);
          const evidence = engine.evVerRepo.listEvidenceByClaim(
            ctx.userId,
            claimId,
          );
          const versions = engine.evVerRepo.listVersionsByClaim(
            ctx.userId,
            claimId,
          );

          return {
            mode,
            count: 1,
            topics: topic ? [topic] : [],
            claims: [
              {
                ...claim,
                statement: redactSafeText(claim.statement),
              },
            ],
            synapses: synapses.slice(0, limit),
            evidence: evidence.slice(0, limit).map((e) => ({
              ...e,
              excerpt: redactSafeText(e.excerpt),
            })),
            versions: versions.slice(0, 15).map((v) => ({
              ...v,
              statementSnapshot: redactSafeText(v.statementSnapshot),
            })),
          };
        }

        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          `Unsupported memory_topic_explorer mode '${mode}'.`,
          400,
        );
      } catch (err) {
        wrapMemoryDomainError(err);
      }
    },
  },
  {
    definition: byId("knowledge_ingest_preview"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const engine = requireMemoryEngine(ctx);
      const grantId = String(args.grantId ?? "").trim();
      if (!grantId) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'grantId' is required.",
          400,
        );
      }
      const maxPreviewItems = Math.max(
        5,
        Math.min(200, Number(config.maxPreviewItems ?? 50) || 50),
      );
      try {
        const preview = await engine.ingestion.previewFromGrant(
          ctx.userId,
          grantId,
        );
        return {
          grantId: preview.grantId,
          rootLabel: preview.rootLabel,
          readyCount: preview.readyCount,
          estimatedJobs: preview.estimatedJobs,
          items: preview.items.slice(0, maxPreviewItems).map((item) => ({
            relativePath: item.relativePath,
            disposition: item.disposition,
            byteSize: item.byteSize,
            estimatedChunks: item.estimatedChunks,
            reason: item.reason ?? null,
          })),
        };
      } catch (err) {
        wrapMemoryDomainError(err);
      }
    },
  },
  {
    definition: byId("knowledge_ingest_manage"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const engine = requireMemoryEngine(ctx);
      const action = String(args.action ?? "list_batches");
      const limit = Math.max(1, Math.min(50, Number(args.limit ?? 15) || 15));

      try {
        if (action === "list_batches") {
          const batches = engine.docRepo.listBatches(ctx.userId, limit);
          return { action, batches, batch: null };
        }

        if (action === "get_batch") {
          const batchId = String(args.batchId ?? "").trim();
          if (!batchId) {
            throw new ToolLibrarySecurityError(
              "invalid_arguments",
              "Field 'batchId' is required for 'get_batch'.",
              400,
            );
          }
          const batch = engine.docRepo.getBatchById(ctx.userId, batchId);
          if (!batch) {
            throw new ToolLibrarySecurityError(
              "batch_not_found",
              `Ingestion batch '${batchId}' was not found.`,
              404,
            );
          }
          const documents = engine.docRepo.listDocumentsByBatch(
            ctx.userId,
            batchId,
          );
          return { action, batch, documents, batches: [batch] };
        }

        if (action === "start_batch") {
          assertConfirmed(ctx, action);
          const grantId = String(args.grantId ?? "").trim();
          if (!grantId) {
            throw new ToolLibrarySecurityError(
              "invalid_arguments",
              "Field 'grantId' is required for 'start_batch'.",
              400,
            );
          }
          if (ctx.agentId) {
            const policy = engine.policyService.getEffectivePolicy(
              ctx.userId,
              ctx.agentId,
            );
            if (!policy.effectiveLearning) {
              throw new ToolLibrarySecurityError(
                "memory_learning_disabled",
                "Memory learning is disabled by effective Memory Policy for this agent.",
                403,
              );
            }
          }
          const defaultScope =
            config.defaultVisibilityScope === "user_global"
              ? "user_global"
              : "agent_scoped";
          const visibilityScope =
            args.visibilityScope === "user_global" ||
            args.visibilityScope === "agent_scoped"
              ? args.visibilityScope
              : defaultScope;

          const result = await engine.ingestion.startBatchFromGrant(
            ctx.userId,
            {
              grantId,
              agentId: ctx.agentId ?? null,
              visibilityScope,
              externalProviderConsentConfirmed: Boolean(
                args.externalProviderConsentConfirmed,
              ),
            },
          );
          return {
            action,
            batch: result.batch,
            documents: result.documents,
            batches: [result.batch],
          };
        }

        if (
          action === "pause_batch" ||
          action === "resume_batch" ||
          action === "cancel_batch"
        ) {
          assertConfirmed(ctx, action);
          const batchId = String(args.batchId ?? "").trim();
          if (!batchId) {
            throw new ToolLibrarySecurityError(
              "invalid_arguments",
              `Field 'batchId' is required for '${action}'.`,
              400,
            );
          }
          const batch =
            action === "pause_batch"
              ? engine.ingestion.pauseBatch(ctx.userId, batchId)
              : action === "resume_batch"
                ? engine.ingestion.resumeBatch(ctx.userId, batchId)
                : engine.ingestion.cancelBatch(ctx.userId, batchId);
          return { action, batch, batches: [batch] };
        }

        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          `Unsupported knowledge_ingest_manage action '${action}'.`,
          400,
        );
      } catch (err) {
        wrapMemoryDomainError(err);
      }
    },
  },
  {
    definition: byId("knowledge_sources_governance"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const engine = requireMemoryEngine(ctx);
      const action = String(args.action ?? "list_sources");
      const limit = Math.max(1, Math.min(100, Number(args.limit ?? 25) || 25));

      try {
        if (action === "list_sources") {
          const sources = engine.docRepo.listDocuments(ctx.userId, { limit });
          return {
            action,
            sources: sources.map((d) => ({
              ...d,
              extractedSummary: redactSafeText(d.extractedSummary),
            })),
            policy: ctx.agentId
              ? engine.policyService.getEffectivePolicy(ctx.userId, ctx.agentId)
              : null,
          };
        }

        if (action === "get_source") {
          const documentId = String(args.documentId ?? "").trim();
          if (!documentId) {
            throw new ToolLibrarySecurityError(
              "invalid_arguments",
              "Field 'documentId' is required for 'get_source'.",
              400,
            );
          }
          const doc = engine.docRepo.getDocumentById(ctx.userId, documentId);
          if (!doc || doc.status === "purged") {
            throw new ToolLibrarySecurityError(
              "source_document_not_found",
              `Source document '${documentId}' was not found.`,
              404,
            );
          }
          const chunks = engine.docRepo.listChunksByDocument(
            ctx.userId,
            documentId,
          );
          return {
            action,
            sources: [
              {
                ...doc,
                extractedSummary: redactSafeText(doc.extractedSummary),
              },
            ],
            chunks: chunks.slice(0, limit).map((ch) => ({
              id: ch.id,
              chunkIndex: ch.chunkIndex,
              sourceLocator: ch.sourceLocator,
              status: ch.status,
              excerpt: redactSafeText(ch.excerptPreview).slice(0, 480),
            })),
            policy: null,
          };
        }

        if (action === "get_policy") {
          const globalProfile = engine.policyService.getGlobalProfile(
            ctx.userId,
          );
          const effectivePolicy = ctx.agentId
            ? engine.policyService.getEffectivePolicy(ctx.userId, ctx.agentId)
            : null;
          return {
            action,
            sources: [],
            policy: {
              globalProfile,
              effectivePolicy,
            },
          };
        }

        if (
          action === "corroborate_claim" ||
          action === "contest_claim" ||
          action === "soft_forget_claim" ||
          action === "restore_claim"
        ) {
          assertConfirmed(ctx, action);
          const claimId = String(args.claimId ?? "").trim();
          if (!claimId) {
            throw new ToolLibrarySecurityError(
              "invalid_arguments",
              `Field 'claimId' is required for '${action}'.`,
              400,
            );
          }
          const existing = engine.topicClaimRepo.getClaimById(
            ctx.userId,
            claimId,
          );
          if (
            !existing ||
            !isClaimVisibleToAgent(existing, ctx.agentId, true)
          ) {
            throw new ToolLibrarySecurityError(
              "claim_not_found",
              `Claim '${claimId}' was not found or is not accessible to this agent.`,
              404,
            );
          }

          let updatedClaim;
          if (action === "corroborate_claim" || action === "contest_claim") {
            const note =
              typeof args.note === "string" && args.note.trim()
                ? args.note.trim().slice(0, 400)
                : undefined;
            updatedClaim = engine.governance.submitFeedback(
              ctx.userId,
              claimId,
              {
                action:
                  action === "corroborate_claim" ? "corroborate" : "contest",
                note,
              },
            );
          } else if (action === "soft_forget_claim") {
            updatedClaim = engine.governance.softForget(ctx.userId, claimId);
          } else {
            updatedClaim = engine.governance.restoreSoftForgotten(
              ctx.userId,
              claimId,
            );
          }

          return {
            action,
            claim: {
              ...updatedClaim,
              statement: redactSafeText(updatedClaim.statement),
            },
            sources: [],
            policy: null,
          };
        }

        if (action === "forget_source") {
          if (config.allowSourceForget === false) {
            throw new ToolLibrarySecurityError(
              "source_forget_disabled",
              "Source forgetting is disabled in this tool's configuration.",
              403,
            );
          }
          assertConfirmed(ctx, action);
          const documentId = String(args.documentId ?? "").trim();
          if (!documentId) {
            throw new ToolLibrarySecurityError(
              "invalid_arguments",
              "Field 'documentId' is required for 'forget_source'.",
              400,
            );
          }
          // Strictly soft-forget from tool interface so retention recovery & tombstones remain intact.
          const forgetResult = engine.governance.forgetSourceDocument(
            ctx.userId,
            documentId,
            { mode: "soft" },
          );
          return {
            action,
            result: forgetResult,
            sources: [],
            policy: null,
          };
        }

        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          `Unsupported knowledge_sources_governance action '${action}'.`,
          400,
        );
      } catch (err) {
        wrapMemoryDomainError(err);
      }
    },
  },
];
