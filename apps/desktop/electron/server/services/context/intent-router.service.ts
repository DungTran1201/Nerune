import crypto from "node:crypto";
import type {
  IntentCategory,
  MemoryPolicyMode,
  SkillMetadata,
  TaskPlan,
  TaskSubtask,
  ToolCatalogEntry,
} from "@vrm/platform-contracts";

export interface LlmIntentClassificationResult {
  primaryIntent: IntentCategory;
  confidence: number;
  requiredSkillIds?: string[];
  candidateToolIds?: string[];
  memoryPolicy?: MemoryPolicyMode;
  reason?: string;
}

export type LlmIntentClassifier = (input: {
  userMessage: string;
  skillMetadata: SkillMetadata[];
  toolCatalog: ToolCatalogEntry[];
}) => Promise<LlmIntentClassificationResult>;

export interface IntentRoutingInput {
  userMessage: string;
  skillMetadata: SkillMetadata[];
  toolCatalog: ToolCatalogEntry[];
  hasAttachments?: boolean;
  timeoutMs?: number;
  llmClassifier?: LlmIntentClassifier;
}

const CASUAL_RE =
  /^(?:hi|hello|hey|yo|good\s+(?:morning|afternoon|evening|night)|thanks(?:\s+you)?|thank\s+you(?:\s+(?:very\s+)?much)?|thx|ok|okay|sure|cool|nice|lol|haha|xin\s+chào|chào(?:\s+bạn|\s+em|\s+cậu)?(?:\s*,?\s*(?:hôm\s+nay\s+thế\s+nào|bạn\s+khỏe\s+không|khỏe\s+không))?|cảm\s+ơn(?:\s+(?:nhé|nha|bạn|em|anh|chị|nhiều))?|ừ|ờ|vâng|dạ)[!?.~\s]*$/i;

const MEMORY_RE =
  /(?:\b(?:remember|recall|memorize|forget|my\s+favorite|who\s+am\s+i|what\s+do\s+you\s+know\s+about\s+me)\b|(?:^|\s)(?:nhớ|ghi\s+nhớ|quên|sở\s+thích|bạn\s+nhớ\s+gì|tôi\s+thích|mình\s+thích|tên\s+tôi|tên\s+mình)(?=\s|$|[,.!?]))/i;

const ACTION_RE =
  /(?:\b(?:open|click|set|change|play|capture|screenshot|browse|search|fetch|run|execute|create|delete|switch|toggle|show|hide|launch)\b|(?:^|\s)(?:mở|đổi|chụp|chạy|tạo|xóa|tìm\s+kiếm|truy\s+cập|đặt|bật|tắt|chuyển|hiển\s+thị|ẩn)(?=\s|$|[,.!?]))/i;

const SKILL_RE =
  /(?:\b(?:skill|review|refactor|debug|architect|audit|draft|analyze|code)\b|(?:^|\s)(?:kỹ\s+năng|áp\s+dụng|kiểm\s+tra\s+code|phân\s+tích\s+chuyên\s+sâu|thiết\s+kế)(?=\s|$|[,.!?]))/i;

const KNOWLEDGE_RE =
  /(?:\b(?:what|why|how|explain|describe|compare|summarize|define|difference|when)\b|(?:^|\s)(?:là\s+gì|tại\s+sao|như\s+thế\s+nào|giải\s+thích|so\s+sánh|phân\s+tích|tóm\s+tắt|vì\s+sao|khi\s+nào)(?=\s|$|[,.!?])|[?？]$)/i;

const CODE_DOMAIN_RE =
  /(?:\b(?:html|css|js|javascript|typescript|python|three\.?js|webgl|canvas|shader|code|script|widget|component|sql)\b|(?:^|\s)(?:mã\s+nguồn|lập\s+trình|viết\s+code)(?=\s|$|[,.!?]))/i;

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_\u00C0-\u024F\u1E00-\u1EFF]+/i)
    .filter((w) => w.length >= 3);
}

function matchSkillsByMetadata(
  clause: string,
  skills: SkillMetadata[],
): string[] {
  const lower = clause.toLowerCase();
  const words = new Set(tokenizeWords(clause));
  const hasSkillSignal = SKILL_RE.test(clause) || CODE_DOMAIN_RE.test(clause);
  const matched: string[] = [];

  for (const sk of skills) {
    const nameLower = sk.name.toLowerCase();
    const catLower = sk.category.toLowerCase();
    if (
      lower.includes(nameLower) ||
      (catLower.length >= 4 && words.has(catLower))
    ) {
      matched.push(sk.id);
      continue;
    }
    const nameWords = tokenizeWords(sk.name);
    if (hasSkillSignal && nameWords.some((w) => words.has(w))) {
      matched.push(sk.id);
      continue;
    }
    const descWords = tokenizeWords(
      `${sk.name} ${sk.category} ${sk.description}`,
    );
    const hits = descWords.filter((w) => words.has(w)).length;
    if (hits >= 2) {
      matched.push(sk.id);
    }
  }
  return matched;
}

function matchToolsByCatalog(
  clause: string,
  tools: ToolCatalogEntry[],
): string[] {
  const lower = clause.toLowerCase();
  const words = new Set(tokenizeWords(clause));
  const hasAction = ACTION_RE.test(clause);
  const matched: string[] = [];

  for (const t of tools) {
    const canon = t.canonicalName.toLowerCase();
    const nameParts = canon.split(/[_-]+/).filter((p) => p.length >= 3);
    if (lower.includes(canon) || lower.includes(t.name.toLowerCase())) {
      matched.push(t.canonicalName);
      continue;
    }
    const partHits = nameParts.filter((p) => words.has(p)).length;
    if (partHits >= 1 && hasAction) {
      matched.push(t.canonicalName);
      continue;
    }
    if (hasAction) {
      const descWords = tokenizeWords(`${t.category} ${t.description}`);
      const descHits = descWords.filter((w) => words.has(w)).length;
      if (descHits >= 2) {
        matched.push(t.canonicalName);
      }
    }
  }
  return matched;
}

function splitClauses(message: string): string[] {
  const raw = message
    .split(/\n+|[;!?]+|\s+(?:and\s+then|then|rồi|sau\s+đó|và\s+hãy|,\s*và)\s+/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 2);
  return raw.length > 0 ? raw : [message.trim()];
}

function classifyClause(
  clause: string,
  skillMetadata: SkillMetadata[],
  toolCatalog: ToolCatalogEntry[],
): {
  intent: Exclude<IntentCategory, "multi_intent_task">;
  confidence: number;
  requiredSkillIds: string[];
  candidateToolIds: string[];
} {
  const matchedSkills = matchSkillsByMetadata(clause, skillMetadata);
  const matchedTools = matchToolsByCatalog(clause, toolCatalog);

  if (
    CASUAL_RE.test(clause) &&
    matchedSkills.length === 0 &&
    matchedTools.length === 0
  ) {
    return {
      intent: "casual_conversation",
      confidence: 0.95,
      requiredSkillIds: [],
      candidateToolIds: [],
    };
  }

  if (MEMORY_RE.test(clause)) {
    return {
      intent: "memory_related",
      confidence: 0.9,
      requiredSkillIds: matchedSkills,
      candidateToolIds: matchedTools,
    };
  }

  if (matchedTools.length > 0 || ACTION_RE.test(clause)) {
    return {
      intent: "action_request",
      confidence: matchedTools.length > 0 ? 0.9 : 0.78,
      requiredSkillIds: matchedSkills,
      candidateToolIds: matchedTools,
    };
  }

  if (matchedSkills.length > 0 || SKILL_RE.test(clause)) {
    return {
      intent: "skill_assisted_task",
      confidence: matchedSkills.length > 0 ? 0.88 : 0.76,
      requiredSkillIds: matchedSkills,
      candidateToolIds: [],
    };
  }

  if (KNOWLEDGE_RE.test(clause)) {
    return {
      intent: "knowledge_query",
      confidence: 0.82,
      requiredSkillIds: [],
      candidateToolIds: [],
    };
  }

  return {
    intent: "knowledge_query",
    confidence: 0.45,
    requiredSkillIds: [],
    candidateToolIds: [],
  };
}

/**
 * ACCE P02 Intent & Task Router:
 * Deterministic-first classification using lightweight rules + SkillMetadata /
 * ToolCatalogEntry lookup, with optional bounded-timeout LLM fallback and safe fallback.
 */
export class IntentRouterService {
  public async route(input: IntentRoutingInput): Promise<TaskPlan> {
    const planId = `tplan_${crypto.randomUUID().slice(0, 8)}`;
    const text = (input.userMessage || "").trim();

    if (!text) {
      return this.buildSafeFallback(planId, "empty_message", input);
    }

    const clauses = splitClauses(text);
    const classified = clauses.map((c, idx) => ({
      id: `sub_${idx + 1}`,
      order: idx + 1,
      text: c,
      ...classifyClause(c, input.skillMetadata, input.toolCatalog),
    }));

    // Filter out casual greeting clauses if substantive tasks also exist
    const substantive = classified.filter(
      (c) => c.intent !== "casual_conversation",
    );

    if (substantive.length === 0) {
      return {
        planId,
        primaryIntent: "casual_conversation",
        subtasks: [],
        confidence: classified[0]?.confidence ?? 0.95,
        routingSource: "deterministic",
        requiredSkillIds: [],
        candidateToolIds: [],
        memoryPolicy: "skip",
        historyPolicy: { windowSize: 4, allowCompressed: false },
        executionPolicy: { allowTools: false, preserveConfirmationGate: true },
        contextBudget: {
          includeDomainInstructions: false,
          includeToolTextSummary: false,
        },
      };
    }

    const distinctIntents = new Set(substantive.map((s) => s.intent));
    const allSkills = [
      ...new Set(substantive.flatMap((s) => s.requiredSkillIds)),
    ];
    const allTools = [
      ...new Set(substantive.flatMap((s) => s.candidateToolIds)),
    ];
    const avgConfidence =
      substantive.reduce((sum, s) => sum + s.confidence, 0) /
      substantive.length;

    // Multi-intent task
    if (distinctIntents.size >= 2) {
      const subtasks: TaskSubtask[] = substantive.map((s, i) => ({
        id: s.id,
        order: i + 1,
        intent: s.intent,
        text: s.text,
        requiredSkillIds: s.requiredSkillIds,
        candidateToolIds: s.candidateToolIds,
      }));
      const hasMemory = distinctIntents.has("memory_related");
      const hasAction = distinctIntents.has("action_request");
      return {
        planId,
        primaryIntent: "multi_intent_task",
        subtasks,
        confidence: Math.min(0.95, avgConfidence),
        routingSource: "deterministic",
        requiredSkillIds: allSkills,
        candidateToolIds: allTools,
        memoryPolicy: hasMemory ? "full" : "minimal",
        historyPolicy: { windowSize: 12, allowCompressed: true },
        executionPolicy: {
          allowTools: hasAction || allTools.length > 0,
          preserveConfirmationGate: true,
        },
        contextBudget: {
          includeDomainInstructions: CODE_DOMAIN_RE.test(text),
          includeToolTextSummary: hasAction || allTools.length > 0,
        },
      };
    }

    const single = substantive[0]!;
    if (single.confidence >= 0.65) {
      return this.buildPlanForSingleIntent(planId, single.intent, {
        confidence: single.confidence,
        routingSource: "deterministic",
        requiredSkillIds: allSkills,
        candidateToolIds: allTools,
        text,
        hasAttachments: input.hasAttachments,
      });
    }

    // Ambiguous request -> try optional LLM classifier with bounded timeout (clearing timer cleanly)
    if (input.llmClassifier) {
      const timeoutMs = Math.max(200, Math.min(5000, input.timeoutMs ?? 2500));
      let timer: NodeJS.Timeout | undefined;
      try {
        const llmRes = await Promise.race([
          input.llmClassifier({
            userMessage: text,
            skillMetadata: input.skillMetadata,
            toolCatalog: input.toolCatalog,
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error("INTENT_ROUTER_TIMEOUT")),
              timeoutMs,
            );
          }),
        ]);

        if (llmRes && llmRes.confidence >= 0.55) {
          return this.buildPlanForSingleIntent(planId, llmRes.primaryIntent, {
            confidence: llmRes.confidence,
            routingSource: "llm_fallback",
            requiredSkillIds: llmRes.requiredSkillIds || allSkills,
            candidateToolIds: llmRes.candidateToolIds || allTools,
            memoryPolicyOverride: llmRes.memoryPolicy,
            text,
            hasAttachments: input.hasAttachments,
          });
        }
        return this.buildSafeFallback(
          planId,
          llmRes?.reason || "low_llm_confidence",
          input,
        );
      } catch (err: any) {
        return this.buildSafeFallback(
          planId,
          err?.message === "INTENT_ROUTER_TIMEOUT"
            ? "llm_classifier_timeout"
            : "llm_classifier_error",
          input,
        );
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    return this.buildSafeFallback(planId, "ambiguous_low_confidence", input);
  }

  private buildPlanForSingleIntent(
    planId: string,
    intent: IntentCategory,
    opts: {
      confidence: number;
      routingSource: TaskPlan["routingSource"];
      requiredSkillIds: string[];
      candidateToolIds: string[];
      memoryPolicyOverride?: MemoryPolicyMode;
      text: string;
      hasAttachments?: boolean;
    },
  ): TaskPlan {
    const hasCodeDomain =
      CODE_DOMAIN_RE.test(opts.text) || Boolean(opts.hasAttachments);
    const memoryPolicy: MemoryPolicyMode =
      opts.memoryPolicyOverride ??
      (intent === "memory_related"
        ? "full"
        : intent === "casual_conversation"
          ? "skip"
          : "minimal");

    const allowTools =
      intent === "action_request" ||
      intent === "multi_intent_task" ||
      opts.candidateToolIds.length > 0;

    return {
      planId,
      primaryIntent: intent,
      subtasks: [],
      confidence: opts.confidence,
      routingSource: opts.routingSource,
      requiredSkillIds: opts.requiredSkillIds,
      candidateToolIds: opts.candidateToolIds,
      memoryPolicy,
      historyPolicy: {
        windowSize: intent === "casual_conversation" ? 4 : 12,
        allowCompressed: intent !== "casual_conversation",
      },
      executionPolicy: {
        allowTools,
        preserveConfirmationGate: true,
      },
      contextBudget: {
        includeDomainInstructions: hasCodeDomain,
        includeToolTextSummary: allowTools,
      },
    };
  }

  private buildSafeFallback(
    planId: string,
    reason: string,
    input: IntentRoutingInput,
  ): TaskPlan {
    // Prioritize always/core_only skills first and cap fallback sprawl on large catalogs
    const sortedSkills = [...input.skillMetadata].sort((a, b) => {
      const pa =
        a.loadPolicy === "always" ? 0 : a.loadPolicy === "core_only" ? 1 : 2;
      const pb =
        b.loadPolicy === "always" ? 0 : b.loadPolicy === "core_only" ? 1 : 2;
      return pa - pb || a.priority - b.priority;
    });
    const fallbackSkillIds = sortedSkills.slice(0, 8).map((s) => s.id);
    const fallbackToolIds = input.toolCatalog
      .slice(0, 8)
      .map((t) => t.canonicalName);

    return {
      planId,
      primaryIntent: "knowledge_query",
      subtasks: [],
      confidence: 0.4,
      routingSource: "safe_fallback",
      requiredSkillIds: fallbackSkillIds,
      candidateToolIds: fallbackToolIds,
      memoryPolicy: "full",
      historyPolicy: { windowSize: 12, allowCompressed: true },
      executionPolicy: { allowTools: true, preserveConfirmationGate: true },
      contextBudget: {
        includeDomainInstructions: true,
        includeToolTextSummary: true,
      },
      fallbackReason: reason,
    };
  }
}
