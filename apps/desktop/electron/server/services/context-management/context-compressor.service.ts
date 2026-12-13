import crypto from "node:crypto";
import type {
  ContextItemCategory,
  ContextManagementConfig,
  ContextSnapshotItem,
  StructuredContextPayload,
} from "@vrm/platform-contracts";
import type { ExtractedMessage } from "./conversation-extractor.service.js";

const MAX_ITEMS_PER_CATEGORY = 24;
const MAX_ITEM_TEXT_CHARS = 240;

const CONSTRAINT_PATTERNS = [
  /\b(must not|mustn't|never|do not|don't|cannot|can't|forbidden|prohibited|only allow|only use|limit|budget|require[sd]?|mandatory|strictly)\b/i,
  /(không được|tuyệt đối|bắt buộc|giới hạn|chỉ được|không bao giờ|cấm)/i,
];

const GOAL_PATTERNS = [
  /\b(goal|objective|aim|want to|need to|trying to|build|implement|create|fix|solve|design|deploy|migrate)\b/i,
  /(mục tiêu|cần phải|muốn|xây dựng|triển khai|khắc phục|thiết kế|giải quyết)/i,
];

const DECISION_PATTERNS = [
  /\b(decided|decision|we will|let's use|chose|chosen|selected|approved|agreed|confirmed|going with)\b/i,
  /(quyết định|chốt|thống nhất|đã chọn|sẽ dùng|sẽ sử dụng|đồng ý)/i,
];

const FACT_PATTERNS = [
  /([a-zA-Z0-9_.-]+\.(ts|tsx|js|vue|py|sql|json|md|yml|yaml)|\/api\/[a-zA-Z0-9_/-]+|\bv\d+\.\d+(\.\d+)?\b|\b\d+\s?(ms|s|kb|mb|gb|tokens?|steps?)\b)/i,
  /\b(is|are|uses|runs on|hosted on|port|version|schema|table|endpoint)\b/i,
  /(là|đang dùng|chạy trên|phiên bản|bảng|cổng)/i,
];

function splitCandidateClauses(content: string): string[] {
  const cleaned = content
    .replace(/```[\s\S]*?```/g, " [code block] ")
    .replace(/\r\n/g, "\n");
  const rawParts = cleaned.split(/\n+|(?<=[.!?。])\s+/);
  const out: string[] = [];
  for (const part of rawParts) {
    const trimmed = part.replace(/^[-*•\d.)\s]+/, "").trim();
    if (trimmed.length >= 8) {
      out.push(
        trimmed.length > MAX_ITEM_TEXT_CHARS
          ? `${trimmed.slice(0, MAX_ITEM_TEXT_CHARS - 3).trimEnd()}...`
          : trimmed,
      );
    }
  }
  return out;
}

function normalizeForDedup(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function classifyClause(
  clause: string,
  role: ExtractedMessage["role"],
): { category: ContextItemCategory; importance: number } | null {
  if (CONSTRAINT_PATTERNS.some((re) => re.test(clause))) {
    return {
      category: "constraint",
      importance: role === "user" ? 0.95 : 0.85,
    };
  }
  if (DECISION_PATTERNS.some((re) => re.test(clause))) {
    return { category: "decision", importance: 0.9 };
  }
  if (GOAL_PATTERNS.some((re) => re.test(clause))) {
    return { category: "goal", importance: role === "user" ? 0.9 : 0.75 };
  }
  if (FACT_PATTERNS.some((re) => re.test(clause))) {
    return { category: "fact", importance: 0.7 };
  }
  return null;
}

function mergeItemLists(
  existing: ContextSnapshotItem[],
  incoming: ContextSnapshotItem[],
): ContextSnapshotItem[] {
  const byKey = new Map<string, ContextSnapshotItem>();
  for (const item of existing) {
    byKey.set(normalizeForDedup(item.text), {
      ...item,
      sourceMessageIds: [...new Set(item.sourceMessageIds)],
    });
  }
  for (const item of incoming) {
    const key = normalizeForDedup(item.text);
    const prev = byKey.get(key);
    if (prev) {
      prev.sourceMessageIds = [
        ...new Set([...prev.sourceMessageIds, ...item.sourceMessageIds]),
      ];
      prev.importance = Math.min(
        1,
        Math.max(prev.importance, item.importance) + 0.03,
      );
      prev.updatedAt = item.updatedAt;
    } else {
      byKey.set(key, {
        ...item,
        sourceMessageIds: [...new Set(item.sourceMessageIds)],
      });
    }
  }
  return [...byKey.values()]
    .sort(
      (a, b) =>
        b.importance - a.importance || b.updatedAt.localeCompare(a.updatedAt),
    )
    .slice(0, MAX_ITEMS_PER_CATEGORY);
}

export function emptyStructuredContext(): StructuredContextPayload {
  return {
    goals: [],
    decisions: [],
    constraints: [],
    facts: [],
    summary: "",
  };
}

/**
 * Extracts and compresses conversation messages into a StructuredContextPayload
 * with traceable `sourceMessageIds`.
 */
export class ContextCompressorService {
  public computeConfigHash(config: ContextManagementConfig): string {
    const keyMaterial = JSON.stringify({
      steps: config.conversationSteps,
      strategy: config.compressionStrategy,
      goals: config.preserveGoals,
      decisions: config.preserveDecisions,
      constraints: config.preserveConstraints,
      facts: config.preserveFacts,
    });
    return crypto
      .createHash("sha256")
      .update(keyMaterial)
      .digest("hex")
      .slice(0, 16);
  }

  public compressMessages(
    messages: ExtractedMessage[],
    config: ContextManagementConfig,
    baseContext?: StructuredContextPayload,
  ): {
    structuredContext: StructuredContextPayload;
    compressedText: string;
    sourceMessageIds: string[];
  } {
    const base = baseContext || emptyStructuredContext();
    const incoming: Record<ContextItemCategory, ContextSnapshotItem[]> = {
      goal: [],
      decision: [],
      constraint: [],
      fact: [],
    };

    const sourceIds = new Set<string>();
    for (const msg of messages) {
      if (msg.role === "system") continue;
      const clauses = splitCandidateClauses(msg.content);
      let matchedForMsg = false;

      for (const clause of clauses) {
        const classified = classifyClause(clause, msg.role);
        if (!classified) continue;

        if (classified.category === "goal" && !config.preserveGoals) continue;
        if (classified.category === "decision" && !config.preserveDecisions)
          continue;
        if (classified.category === "constraint" && !config.preserveConstraints)
          continue;
        if (classified.category === "fact" && !config.preserveFacts) continue;

        incoming[classified.category].push({
          category: classified.category,
          text: clause,
          sourceMessageIds: [msg.id],
          importance: classified.importance,
          updatedAt: msg.createdAt,
        });
        sourceIds.add(msg.id);
        matchedForMsg = true;
      }

      // Preserve high-signal short user turns as facts if nothing else matched and preserveFacts is on
      if (
        !matchedForMsg &&
        msg.role === "user" &&
        config.preserveFacts &&
        clauses.length > 0
      ) {
        incoming.fact.push({
          category: "fact",
          text: clauses[0]!,
          sourceMessageIds: [msg.id],
          importance: 0.55,
          updatedAt: msg.createdAt,
        });
        sourceIds.add(msg.id);
      }
    }

    const structuredContext: StructuredContextPayload = {
      goals: config.preserveGoals
        ? mergeItemLists(base.goals, incoming.goal)
        : [],
      decisions: config.preserveDecisions
        ? mergeItemLists(base.decisions, incoming.decision)
        : [],
      constraints: config.preserveConstraints
        ? mergeItemLists(base.constraints, incoming.constraint)
        : [],
      facts: config.preserveFacts
        ? mergeItemLists(base.facts, incoming.fact)
        : [],
      summary: this.buildSummary(messages, base.summary),
    };

    const allSourceIds = new Set<string>(sourceIds);
    for (const cat of [
      structuredContext.constraints,
      structuredContext.goals,
      structuredContext.decisions,
      structuredContext.facts,
    ]) {
      for (const item of cat) {
        for (const sid of item.sourceMessageIds) {
          allSourceIds.add(sid);
        }
      }
    }

    const compressedText = this.formatStructuredText(structuredContext, config);
    return {
      structuredContext,
      compressedText,
      sourceMessageIds: [...allSourceIds],
    };
  }

  private buildSummary(
    messages: ExtractedMessage[],
    previousSummary: string,
  ): string {
    const userTurns = messages.filter((m) => m.role === "user");
    const lastUser = userTurns[userTurns.length - 1];
    const latestSnippet = lastUser
      ? lastUser.content.replace(/\s+/g, " ").trim().slice(0, 140)
      : "";
    if (!latestSnippet) return previousSummary;
    if (!previousSummary) return `Latest focus: ${latestSnippet}`;
    return `Latest focus: ${latestSnippet}`;
  }

  public formatStructuredText(
    structured: StructuredContextPayload,
    config: ContextManagementConfig,
  ): string {
    const sections: string[] = [];
    const formatList = (title: string, items: ContextSnapshotItem[]) => {
      if (items.length === 0) return;
      const lines = items.map(
        (it) =>
          `- ${it.text} [src:${it.sourceMessageIds.slice(0, 3).join(",")}]`,
      );
      sections.push(`[${title}]\n${lines.join("\n")}`);
    };

    if (config.preserveConstraints)
      formatList("Constraints", structured.constraints);
    if (config.preserveGoals) formatList("Goals", structured.goals);
    if (config.preserveDecisions) formatList("Decisions", structured.decisions);
    if (config.preserveFacts) formatList("Facts", structured.facts);
    if (structured.summary) sections.push(`[Summary]\n${structured.summary}`);

    return sections.join("\n\n");
  }
}
