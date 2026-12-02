import crypto from "node:crypto";
import type {
  ClaimChangeOpDTO,
  MemoryRouteRequestPayload,
  MemoryRouteResultPayload,
  SynapseProposalDTO,
  TopicDomainKind,
} from "@vrm/platform-contracts";
import { computeContentHash, normalizeMemoryContent } from "../domain.js";

const FILLER_CLAUSE_RE =
  /^(?:hi|hello|hey|yo|good\s+(?:morning|afternoon|evening|night)|thanks(?:\s+you)?|thank\s+you(?:\s+(?:very\s+)?much)?|thx|ok|okay|sure|cool|nice|lol|haha|xin\s+chào|chào(?:\s+bạn|\s+em)?|cảm\s+ơn(?:\s+(?:nhé|nha|bạn|em|anh|chị|nhiều))?|ừ|ờ|vâng|dạ)$/i;

function isFillerOnly(text: string): boolean {
  const parts = text
    .split(/[.!?\n]+|,\s+/)
    .map((p) => p.replace(/^[\s,!.?]+|[\s,!.?]+$/g, ""))
    .filter(Boolean);
  return parts.length > 0 && parts.every((p) => FILLER_CLAUSE_RE.test(p));
}

const FORGET_RE =
  /\b(?:(?:please\s+)?forget\s+(?:everything\s+about\s+|about\s+|that\s+)?|(?:please\s+)?erase\s+(?:memory|memories)\s+(?:about\s+|of\s+)?|(?:hãy\s+)?quên\s+(?:mọi\s+thứ\s+về\s+|chuyện\s+|việc\s+|rằng\s+)?|xóa\s+ký\s+ức\s+về\s+)([^.!?\n]{2,160})/i;

const WORKING_MEMORY_RE =
  /(?:\b(?:for\s+this\s+session|in\s+this\s+session|right\s+now|currently\s+debugging|today\s+only|temporarily|keep\s+answers?\s+(?:short|in\s+bullets?))\b|\b(?:trong\s+phiên\s+này|tạm\s+thời|hiện\s+đang\s+debug|bây\s+giờ\s+hãy)\b)/i;

const SWITCH_SKILL_RE =
  /\b(?:i\s+(?:switched|moved)\s+to\s+(?:using\s+)?([a-z0-9_+#.-]+)\s+(?:mainly|primarily|mostly)\s+for\s+([^.!?\n]{2,120})|(?:tôi|mình)\s+đã\s+chuyển\s+sang\s+dùng\s+([a-z0-9_+#.-]+)\s+(?:chủ\s+yếu|chính)\s+cho\s+([^.!?\n]{2,120}))/i;

const USED_TECH_PROJECT_RE =
  /\b(?:i\s+(?:have\s+)?used\s+([a-z0-9_+#.-]+)\s+(?:in|on|for)\s+(?:the\s+)?(?:project\s+)?([a-z0-9_ .-]{2,80})|(?:tôi|mình)\s+đã\s+sử\s+dụng\s+([a-z0-9_+#.-]+)\s+(?:trong|cho)\s+dự\s+án\s+([^.!?\n]{2,80}))/i;

const LEARNING_SKILL_RE =
  /\b(?:i\s+am\s+learning|i'm\s+learning|(?:tôi|mình)\s+đang\s+học)\s+([a-z0-9_+#.-]{2,40})/i;

const RULE_EXTRACTORS: Array<{
  regex: RegExp;
  domainKind: TopicDomainKind;
  baseTopic: string;
  fixedSlot: string | null;
  confidence: number;
  importance: number;
}> = [
  {
    regex:
      /\b(?:my\s+name\s+is|call\s+me|tên\s+(?:tôi|mình)\s+là)\s+([^.!?\n]{2,80})/i,
    domainKind: "identity",
    baseTopic: "identity.name",
    fixedSlot: "identity:name",
    confidence: 0.95,
    importance: 0.9,
  },
  {
    regex:
      /\b(?:i\s+(?:live|reside)\s+in|i\s+moved\s+to|(?:tôi|mình)\s+(?:sống|ở|chuyển\s+vào)\s+(?:tại\s+)?)([^.!?\n]{2,100})/i,
    domainKind: "identity",
    baseTopic: "identity.location",
    fixedSlot: "identity:location",
    confidence: 0.93,
    importance: 0.84,
  },
  {
    regex:
      /\b(?:i\s+work\s+as|my\s+(?:job|role|profession)\s+is|(?:tôi|mình)\s+làm\s+nghề)\s+([^.!?\n]{2,100})/i,
    domainKind: "identity",
    baseTopic: "identity.occupation",
    fixedSlot: "identity:occupation",
    confidence: 0.92,
    importance: 0.84,
  },
  {
    regex:
      /\b(?:i\s+am\s+allergic\s+to|please\s+(?:never|do\s+not|don't)|always\s+avoid|đừng\s+bao\s+giờ)\s+([^.!?\n]{2,140})/i,
    domainKind: "constraint",
    baseTopic: "constraint.avoid",
    fixedSlot: "constraint:avoid",
    confidence: 0.95,
    importance: 0.92,
  },
  {
    regex: /\bmy\s+favorite\s+([a-z0-9_-]+)\s+is\s+([^.!?\n]{2,100})/i,
    domainKind: "preference",
    baseTopic: "preference.favorite",
    fixedSlot: null,
    confidence: 0.92,
    importance: 0.78,
  },
  {
    regex:
      /\b(?:i\s+(?:now\s+)?(?:really\s+)?(?:prefer|love|like|enjoy|hate|dislike)|(?:tôi|mình)\s+(?:rất\s+)?(?:thích|yêu\s+thích|ghét))\s+([^.!?\n]{2,140})/i,
    domainKind: "preference",
    baseTopic: "preference.general",
    fixedSlot: null,
    confidence: 0.88,
    importance: 0.74,
  },
  {
    regex:
      /\b(?:my\s+goal\s+is|i\s+(?:am\s+building|want\s+to\s+build|plan\s+to|aim\s+to)|mục\s+tiêu\s+của\s+(?:tôi|mình)\s+là)\s+([^.!?\n]{3,160})/i,
    domainKind: "goal",
    baseTopic: "goal.active",
    fixedSlot: null,
    confidence: 0.88,
    importance: 0.8,
  },
  {
    regex:
      /\b(?:every\s+(?:morning|day|evening|night|week)|i\s+usually|mỗi\s+(?:sáng|ngày|tối))\s+([^.!?\n]{3,140})/i,
    domainKind: "habit",
    baseTopic: "habit.routine",
    fixedSlot: null,
    confidence: 0.85,
    importance: 0.7,
  },
  {
    regex:
      /\b(?:my\s+(?:partner|wife|husband|sister|brother|mentor|teammate|friend|dog|cat)\s+is)\s+([^.!?\n]{2,120})/i,
    domainKind: "relationship",
    baseTopic: "relationship.people",
    fixedSlot: null,
    confidence: 0.89,
    importance: 0.75,
  },
  {
    regex:
      /\b(?:remember\s+that|note\s+that|hãy\s+nhớ\s+rằng)\s+([^.!?\n]{4,200})/i,
    domainKind: "fact",
    baseTopic: "fact.noted",
    fixedSlot: null,
    confidence: 0.93,
    importance: 0.85,
  },
];

function slug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^[._]+|[._]+$/g, "");
  return cleaned.slice(0, 48) || "general";
}

/**
 * Deterministic TypeScript fallback Attention Router mirroring Python MemoryAttentionRouter
 * for offline / LocalTSRuntimeGateway / sidecar-crash continuity.
 */
export function routeMemoryTurnLocal(
  req: Omit<MemoryRouteRequestPayload, "type">,
): MemoryRouteResultPayload {
  const cleaned = normalizeMemoryContent(req.userUtterance || "");
  if (!cleaned || cleaned.length < 4 || isFillerOnly(cleaned)) {
    return {
      type: "memory_route_result",
      requestId: req.requestId,
      decision: "discard",
      discardReason: "greeting_filler",
    };
  }

  const forgetMatch = cleaned.match(FORGET_RE);
  if (forgetMatch && forgetMatch[1]) {
    const isHard =
      /\b(?:permanently|forever|hard\s+forget|vĩnh\s+viễn|hoàn\s+toàn)\b/i.test(
        cleaned,
      );
    const targetQuery = forgetMatch[1]
      .trim()
      .replace(
        /\s+(?:permanently|forever|hard\s+forget|vĩnh\s+viễn|hoàn\s+toàn)$/i,
        "",
      )
      .trim();
    return {
      type: "memory_route_result",
      requestId: req.requestId,
      decision: "conversational_forget",
      forgetHint: {
        targetQuery,
        requestedMode: isHard ? "hard" : "soft",
      },
    };
  }

  if (WORKING_MEMORY_RE.test(cleaned)) {
    const scopeKind = /\b(?:today|24h|task|hôm\s+nay)\b/i.test(cleaned)
      ? "task_24h"
      : "session";
    return {
      type: "memory_route_result",
      requestId: req.requestId,
      decision: "working_memory",
      workingMemoryProposals: [
        {
          scopeKind,
          content: cleaned.slice(0, 600),
          salienceScore: 0.78,
          ttlSeconds: scopeKind === "task_24h" ? 86400 : 14400,
        },
      ],
    };
  }

  const clauses = cleaned
    .split(
      /(?<=[.!?;])\s+|\n+|,?\s+(?:and|và)\s+(?=(?:i\b|i'm\b|my\b|tôi\b|mình\b|tên\b|mỗi\b|every\b|please\b|always\b|remember\b|note\b|don't\b|do\s+not\b|đừng\b|mục\s+tiêu\b|hãy\b))/i,
    )
    .map((c) => c.trim())
    .filter(Boolean);

  const claimOps: ClaimChangeOpDTO[] = [];
  const seen = new Set<string>();

  for (const clause of clauses) {
    if (
      clause.endsWith("?") &&
      !clause.toLowerCase().includes("remember that")
    ) {
      continue;
    }

    const sw = clause.match(SWITCH_SKILL_RE);
    if (sw) {
      const tech = (sw[1] || sw[3] || "").trim();
      const focus = (sw[2] || sw[4] || "").trim();
      if (tech && focus) {
        const stmt = `Uses ${tech} primarily for ${focus}`;
        const key = stmt.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          claimOps.push({
            operation: "supersede",
            topicCanonicalKey: `tech.${slug(tech)}`,
            topicLabel: tech,
            domainKind: "skill_context",
            subjectSlot: `skill:${slug(tech)}:primary_use`,
            statement: stmt.slice(0, 800),
            provenanceSource: req.provenanceSource,
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.92,
            importance: 0.82,
            salienceScore: 0.85,
            evidenceExcerpt: clause.slice(0, 500),
          });
        }
        continue;
      }
    }

    const prj = clause.match(USED_TECH_PROJECT_RE);
    if (prj) {
      const tech = (prj[1] || prj[3] || "").trim();
      const project = (prj[2] || prj[4] || "").trim();
      if (tech && project) {
        const stmt = `Used ${tech} in project ${project}`;
        const key = stmt.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          claimOps.push({
            operation: "create",
            topicCanonicalKey: `tech.${slug(tech)}`,
            topicLabel: tech,
            domainKind: "skill_context",
            subjectSlot: `project:${slug(project)}:stack`,
            statement: stmt.slice(0, 800),
            provenanceSource: req.provenanceSource,
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.9,
            importance: 0.78,
            salienceScore: 0.8,
            evidenceExcerpt: clause.slice(0, 500),
          });
        }
        continue;
      }
    }

    const lrn = clause.match(LEARNING_SKILL_RE);
    if (lrn && lrn[1]) {
      const tech = lrn[1].trim();
      const stmt = `Currently learning ${tech}`;
      const key = stmt.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        claimOps.push({
          operation: "create",
          topicCanonicalKey: `tech.${slug(tech)}`,
          topicLabel: tech,
          domainKind: "skill_context",
          subjectSlot: `skill:${slug(tech)}:learning`,
          statement: stmt.slice(0, 800),
          provenanceSource: req.provenanceSource,
          proposedVisibilityScope: "user_global",
          privacyClassification: "standard",
          confidence: 0.89,
          importance: 0.76,
          salienceScore: 0.78,
          evidenceExcerpt: clause.slice(0, 500),
        });
      }
      continue;
    }

    for (const rule of RULE_EXTRACTORS) {
      const m = clause.match(rule.regex);
      if (!m) continue;
      const key = clause.toLowerCase();
      if (seen.has(key)) break;
      seen.add(key);

      let topicKey = rule.baseTopic;
      let slot = rule.fixedSlot;
      if (
        rule.domainKind === "preference" &&
        rule.baseTopic === "preference.favorite" &&
        m[1]
      ) {
        const favAttr = slug(m[1]);
        topicKey = `preference.favorite.${favAttr}`;
        slot = `favorite:${favAttr}`;
      }

      const opKind =
        /\b(?:moved\s+to|now\s+prefer|switched|chuyển\s+vào)\b/i.test(clause)
          ? "supersede"
          : "create";

      claimOps.push({
        operation: opKind,
        topicCanonicalKey: topicKey,
        topicLabel: topicKey,
        domainKind: rule.domainKind,
        subjectSlot: slot,
        statement: clause.slice(0, 800),
        provenanceSource: req.provenanceSource,
        proposedVisibilityScope: "user_global",
        privacyClassification: "standard",
        confidence: rule.confidence,
        importance: rule.importance,
        salienceScore: rule.importance,
        evidenceExcerpt: clause.slice(0, 500),
      });
      break;
    }
  }

  if (claimOps.length === 0) {
    return {
      type: "memory_route_result",
      requestId: req.requestId,
      decision: "discard",
      discardReason: "low_salience",
    };
  }

  const synapseOps: SynapseProposalDTO[] = [];
  if (claimOps.length >= 2) {
    const h0 = computeContentHash(claimOps[0]!.statement);
    for (const other of claimOps.slice(1, 4)) {
      const hOther = computeContentHash(other.statement);
      if (h0 !== hOther) {
        synapseOps.push({
          sourceStatementHash: h0,
          targetStatementHash: hOther,
          relType: "co_occurs",
          weight: 0.68,
        });
      }
    }
  }

  return {
    type: "memory_route_result",
    requestId: req.requestId,
    decision: "changeset",
    changeSet: {
      changesetId: `cs_${crypto.randomUUID().slice(0, 12)}`,
      userId: req.userId,
      idempotencyKey: `turn:${req.messageId}`,
      claimOps,
      synapseOps,
    },
  };
}
