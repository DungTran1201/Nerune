import crypto from "node:crypto";
import type {
  ClaimChangeOpDTO,
  MemoryIngestResultPayload,
  MemoryRouteRequestPayload,
  MemoryRouteResultPayload,
  SensitiveMemoryPolicy,
  SynapseProposalDTO,
  TopicDomainKind,
} from "@vrm/platform-contracts";
import { computeContentHash, normalizeMemoryContent } from "../domain.js";

const FILLER_CLAUSE_RE =
  /^(?:hi|hello|hey|yo|good\s+(?:morning|afternoon|evening|night)|thanks(?:\s+you)?|thank\s+you(?:\s+(?:very\s+)?much)?|thx|ok|okay|sure|cool|nice|lol|haha|xin\s+chào|chào(?:\s+bạn|\s+em)?|cảm\s+ơn(?:\s+(?:nhé|nha|bạn|em|anh|chị|nhiều))?|ừ|ờ|vâng|dạ)$/iu;

function isFillerOnly(text: string): boolean {
  const parts = text
    .split(/[.!?\n]+|,\s+/)
    .map((p) => p.replace(/^[\s,!.?]+|[\s,!.?]+$/g, ""))
    .filter(Boolean);
  return parts.length > 0 && parts.every((p) => FILLER_CLAUSE_RE.test(p));
}

const FORGET_RE =
  /(?:^|[^\p{L}\p{N}_])(?:(?:please\s+)?forget\s+(?:everything\s+about\s+|about\s+|that\s+)?|(?:please\s+)?erase\s+(?:memory|memories)\s+(?:about\s+|of\s+)?|(?:hãy\s+)?quên\s+(?:mọi\s+thứ\s+về\s+|chuyện\s+|việc\s+|rằng\s+)?|xóa\s+ký\s+ức\s+về\s+)([^.!?\n]{2,160})/iu;

const WORKING_MEMORY_RE =
  /(?:^|[^\p{L}\p{N}_])(?:for\s+this\s+session|in\s+this\s+session|right\s+now|currently\s+debugging|today\s+only|temporarily|keep\s+answers?\s+(?:short|in\s+bullets?)|trong\s+phiên\s+này|tạm\s+thời|hiện\s+đang\s+debug|bây\s+giờ\s+hãy)(?=$|[^\p{L}\p{N}_])/iu;

const SWITCH_SKILL_RE =
  /(?:^|[^\p{L}\p{N}_])(?:i\s+(?:switched|moved)\s+to\s+(?:using\s+)?([a-z0-9_+#.-]+)\s+(?:mainly|primarily|mostly)\s+for\s+([^.!?\n]{2,120})|(?:tôi|mình)\s+đã\s+chuyển\s+sang\s+dùng\s+([a-z0-9_+#.-]+)\s+(?:chủ\s+yếu|chính)\s+cho\s+([^.!?\n]{2,120}))/iu;

const USED_TECH_PROJECT_RE =
  /(?:^|[^\p{L}\p{N}_])(?:i\s+(?:have\s+)?used\s+([a-z0-9_+#.-]+)\s+(?:in|on|for)\s+(?:the\s+)?(?:project\s+)?([a-z0-9_ .-]{2,80})|(?:tôi|mình)\s+đã\s+sử\s+dụng\s+([a-z0-9_+#.-]+)\s+(?:trong|cho)\s+dự\s+án\s+([^.!?\n]{2,80}))/iu;

const LEARNING_SKILL_RE =
  /(?:^|[^\p{L}\p{N}_])(?:i\s+am\s+learning|i'm\s+learning|(?:tôi|mình)\s+đang\s+học)\s+([a-z0-9_+#.-]{2,40})/iu;

const FAV_ATTR_ALIASES: Record<string, string> = {
  "đồ uống": "drink",
  "thức uống": "drink",
  "nước uống": "drink",
  drink: "drink",
  beverage: "drink",
  "món ăn": "food",
  món: "food",
  "thức ăn": "food",
  "đồ ăn": "food",
  food: "food",
  dish: "food",
  màu: "color",
  "màu sắc": "color",
  color: "color",
  nhạc: "music",
  "bài hát": "music",
  music: "music",
  phim: "movie",
  movie: "movie",
  sách: "book",
  book: "book",
  game: "game",
  "trò chơi": "game",
  "thể thao": "sport",
  "môn thể thao": "sport",
  sport: "sport",
};

const DRINK_HINT_RE =
  /(?:^|[^\p{L}\p{N}_])(?:uống|đồ\s+uống|thức\s+uống|nước|cà\s+phê|cafe|coffee|trà(?:\s+sữa)?|tea|matcha|latte|espresso|americano|cappuccino|bạc\s+xỉu|sinh\s+tố|nước\s+ép|juice|smoothie|soda|bia|rượu|milk)(?=$|[^\p{L}\p{N}_])/iu;

const TRAILING_QUESTION_TAG_RE =
  /,?\s*(?:bạn\s+(?:thấy|nghĩ)\s+(?:sao|thế\s+nào)|còn\s+bạn(?:\s+thì\s+sao)?|bạn\s+có\s+thích\s+không|đúng\s+không|nhỉ|nhé|what\s+about\s+you|how\s+about\s+you|right)\s*\?*$/iu;

const INTERROGATIVE_CLAUSE_RE =
  /^(?:what|who|where|when|why|how|which|do\s+you|did\s+you|can\s+you|could\s+you|would\s+you|are\s+you|is\s+my|bạn\s+(?:có\s+)?(?:biết|nhớ)|(?:sở\s+thích|đồ\s+uống|thức\s+uống|tên|mục\s+tiêu)\s+.*?(?:là\s+gì|nào)(?:$|[^\p{L}\p{N}_]))/iu;

const CLAUSE_SPLIT_RE =
  /(?<=[.!?;])\s+|\n+|,?\s+(?:and|và)\s+(?=(?:i\b|i'm\b|my\b|tôi|mình|anh|em|sở\s+thích|đồ\s+uống|thức\s+uống|món|tên|mỗi|every\b|please\b|always\b|remember\b|note\b|don't\b|do\s+not\b|đừng|mục\s+tiêu|hãy))|,\s+(?=(?:i\b|i'm\b|my\b|tôi|mình|anh|em|sở\s+thích|đồ\s+uống|thức\s+uống|món|tên|mỗi|every\b|remember\b|note\b|mục\s+tiêu|bạn\s+thấy|còn\s+bạn|what\s+about\b))/iu;

const VN_FAVORITE_ATTR_RE =
  /(?:đồ\s+uống|thức\s+uống|nước\s+uống|món\s+ăn|món|thức\s+ăn|đồ\s+ăn|màu\s+sắc|màu|nhạc|bài\s+hát|phim|sách|game|trò\s+chơi|môn\s+thể\s+thao|thể\s+thao)\s+(?:yêu\s+thích|khoái\s+khẩu|(?:mà\s+)?(?:tôi|mình|anh|em)\s+(?:rất\s+)?thích(?:\s+nhất)?|hay\s+(?:uống|ăn|nghe|xem|chơi)\s+nhất)(?:\s+của\s+(?:tôi|mình|anh|em))?(?:\s+là|\s*:)?\s+([^.!?\n]{2,140})/iu;

const EN_X_IS_FAVORITE_RE =
  /^([^.!?\n]{2,80}?)\s+is\s+my\s+favorite\s+([a-z0-9_-]{2,40})(?:\s|$)/iu;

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
      /(?:^|[^\p{L}\p{N}_])(?:my\s+name\s+is|call\s+me|tên\s+(?:của\s+)?(?:tôi|mình|anh|em)\s+là)\s+([^.!?\n]{2,80})/iu,
    domainKind: "identity",
    baseTopic: "identity.name",
    fixedSlot: "identity:name",
    confidence: 0.95,
    importance: 0.9,
  },
  {
    regex:
      /(?:^|[^\p{L}\p{N}_])(?:i\s+(?:live|reside)\s+in|i\s+moved\s+to|(?:tôi|mình|anh|em)\s+(?:sống|ở|chuyển\s+(?:vào|ra|đến|tới))\s+(?:tại\s+)?)([^.!?\n]{2,100})/iu,
    domainKind: "identity",
    baseTopic: "identity.location",
    fixedSlot: "identity:location",
    confidence: 0.93,
    importance: 0.84,
  },
  {
    regex:
      /(?:^|[^\p{L}\p{N}_])(?:i\s+work\s+as|my\s+(?:job|role|profession)\s+is|(?:tôi|mình|anh|em)\s+làm\s+(?:nghề|công\s+việc))\s+([^.!?\n]{2,100})/iu,
    domainKind: "identity",
    baseTopic: "identity.occupation",
    fixedSlot: "identity:occupation",
    confidence: 0.92,
    importance: 0.84,
  },
  {
    regex:
      /(?:^|[^\p{L}\p{N}_])(?:i\s+am\s+allergic\s+to|(?:tôi|mình)\s+(?:bị\s+)?dị\s+ứng\s+(?:với\s+)?|please\s+(?:never|do\s+not|don't)|always\s+avoid|đừng\s+bao\s+giờ)\s+([^.!?\n]{2,140})/iu,
    domainKind: "constraint",
    baseTopic: "constraint.avoid",
    fixedSlot: "constraint:avoid",
    confidence: 0.95,
    importance: 0.92,
  },
  {
    regex: /\bmy\s+favorite\s+([a-z0-9_-]+)\s+is\s+([^.!?\n]{2,100})/iu,
    domainKind: "preference",
    baseTopic: "preference.favorite",
    fixedSlot: null,
    confidence: 0.92,
    importance: 0.78,
  },
  {
    regex:
      /(?:^|[^\p{L}\p{N}_])(?:sở\s+thích(?:\s+chính|\s+của\s+(?:tôi|mình|anh|em))?(?:\s+của\s+(?:tôi|mình|anh|em))?\s+(?:là|:)|(?:tôi|mình|anh|em)\s+có\s+sở\s+thích\s+(?:là\s+)?|my\s+hobb(?:y|ies)\s+(?:is|are|include))\s*([^.!?\n]{2,160})/iu,
    domainKind: "preference",
    baseTopic: "preference.hobby",
    fixedSlot: null,
    confidence: 0.91,
    importance: 0.82,
  },
  {
    regex:
      /(?:^|[^\p{L}\p{N}_])(?:i\s+(?:now\s+)?(?:really\s+)?(?:prefer|love|like|enjoy|hate|dislike)|(?:tôi|mình|anh|em)\s+(?:rất\s+|cực\s+|hay\s+|thường\s+)?(?:thích(?:\s+nhất)?|yêu\s+thích|mê|ghiền|thích\s+uống|hay\s+uống|thích\s+ăn|hay\s+ăn|ghét|không\s+thích))\s+([^.!?\n]{2,140})/iu,
    domainKind: "preference",
    baseTopic: "preference.general",
    fixedSlot: null,
    confidence: 0.88,
    importance: 0.76,
  },
  {
    regex:
      /(?:^|[^\p{L}\p{N}_])(?:my\s+goal\s+is|i\s+(?:am\s+building|want\s+to\s+build|plan\s+to|aim\s+to)|mục\s+tiêu\s+của\s+(?:tôi|mình|anh|em)\s+là)\s+([^.!?\n]{3,160})/iu,
    domainKind: "goal",
    baseTopic: "goal.active",
    fixedSlot: null,
    confidence: 0.88,
    importance: 0.8,
  },
  {
    regex:
      /(?:^|[^\p{L}\p{N}_])(?:every\s+(?:morning|day|evening|night|week)|i\s+usually|mỗi\s+(?:sáng|ngày|tối)|(?:tôi|mình)\s+thường\s+(?:xuyên\s+)?)\s+([^.!?\n]{3,140})/iu,
    domainKind: "habit",
    baseTopic: "habit.routine",
    fixedSlot: null,
    confidence: 0.85,
    importance: 0.7,
  },
  {
    regex:
      /(?:^|[^\p{L}\p{N}_])(?:my\s+(?:partner|wife|husband|sister|brother|mentor|teammate|friend|dog|cat)\s+is)\s+([^.!?\n]{2,120})/iu,
    domainKind: "relationship",
    baseTopic: "relationship.people",
    fixedSlot: null,
    confidence: 0.89,
    importance: 0.75,
  },
  {
    regex:
      /(?:^|[^\p{L}\p{N}_])(?:remember\s+that|note\s+that|hãy\s+nhớ\s+rằng|nhớ\s+giúp\s+(?:tôi|mình)\s+là)\s+([^.!?\n]{4,200})/iu,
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
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter(Boolean);

  const claimOps: ClaimChangeOpDTO[] = [];
  const seen = new Set<string>();

  for (const rawClause of clauses) {
    const clause = rawClause
      .replace(TRAILING_QUESTION_TAG_RE, "")
      .replace(/^[\s,]+|[\s,]+$/g, "");
    if (!clause) continue;
    if (
      (clause.endsWith("?") || INTERROGATIVE_CLAUSE_RE.test(clause)) &&
      !clause.toLowerCase().includes("remember that") &&
      !clause.toLowerCase().includes("hãy nhớ rằng")
    ) {
      continue;
    }

    const vnFav = clause.match(VN_FAVORITE_ATTR_RE);
    if (vnFav) {
      const idx = clause.indexOf(vnFav[1] ?? "");
      const prefix = (idx >= 0 ? clause.slice(0, idx) : clause)
        .toLowerCase()
        .replace(/\s+/g, " ");
      let favAttr = "general";
      for (const [k, v] of Object.entries(FAV_ATTR_ALIASES)) {
        if (prefix.includes(k)) {
          favAttr = v;
          break;
        }
      }
      const key = clause.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        const topicKey = `preference.favorite.${favAttr}`;
        claimOps.push({
          operation: "create",
          topicCanonicalKey: topicKey,
          topicLabel: topicKey,
          domainKind: "preference",
          subjectSlot: `favorite:${favAttr}`,
          statement: clause.slice(0, 800),
          provenanceSource: req.provenanceSource,
          proposedVisibilityScope: "user_global",
          privacyClassification: "standard",
          confidence: 0.93,
          importance: 0.84,
          salienceScore: 0.85,
          evidenceExcerpt: clause.slice(0, 500),
        });
      }
      continue;
    }

    const enXFav = clause.match(EN_X_IS_FAVORITE_RE);
    if (enXFav && enXFav[2]) {
      const favAttr = slug(enXFav[2]);
      const key = clause.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        const topicKey = `preference.favorite.${favAttr}`;
        claimOps.push({
          operation: "create",
          topicCanonicalKey: topicKey,
          topicLabel: topicKey,
          domainKind: "preference",
          subjectSlot: `favorite:${favAttr}`,
          statement: clause.slice(0, 800),
          provenanceSource: req.provenanceSource,
          proposedVisibilityScope: "user_global",
          privacyClassification: "standard",
          confidence: 0.92,
          importance: 0.82,
          salienceScore: 0.82,
          evidenceExcerpt: clause.slice(0, 500),
        });
      }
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
        const rawAttr = slug(m[1]);
        const favAttr = FAV_ATTR_ALIASES[rawAttr] ?? rawAttr;
        topicKey = `preference.favorite.${favAttr}`;
        slot = `favorite:${favAttr}`;
      } else if (
        rule.domainKind === "preference" &&
        rule.baseTopic === "preference.general" &&
        DRINK_HINT_RE.test(clause)
      ) {
        topicKey = "preference.favorite.drink";
        slot = null;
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
    const head = claimOps[0]!;
    const h0 = computeContentHash(head.statement);
    for (const other of claimOps.slice(1, 4)) {
      const hOther = computeContentHash(other.statement);
      if (h0 !== hOther) {
        const inferred = inferClaimPairRelType(head, other);
        synapseOps.push({
          sourceStatementHash: h0,
          targetStatementHash: hOther,
          relType: inferred.relType,
          weight: inferred.weight,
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

function inferClaimPairRelType(
  source: Pick<
    ClaimChangeOpDTO,
    "topicCanonicalKey" | "domainKind" | "statement"
  >,
  target: Pick<
    ClaimChangeOpDTO,
    "topicCanonicalKey" | "domainKind" | "statement"
  >,
): {
  relType: "depends_on" | "supports" | "refines" | "co_occurs";
  weight: number;
} {
  const combined = `${source.statement} ${target.statement}`;
  if (
    target.domainKind === "constraint" ||
    source.domainKind === "constraint" ||
    /\b(?:depends?\s+on|requires?|prerequisite|must|forbidden|invariant|bắt\s+buộc|phụ\s+thuộc|điều\s+kiện)\b/iu.test(
      combined,
    )
  ) {
    return { relType: "depends_on", weight: 0.78 };
  }
  if (
    target.domainKind === "goal" ||
    /\b(?:supports?|enables?|improves?|helps?|hỗ\s+trợ|bổ\s+sung|giúp)\b/iu.test(
      combined,
    )
  ) {
    return { relType: "supports", weight: 0.76 };
  }
  if (source.topicCanonicalKey === target.topicCanonicalKey) {
    return { relType: "refines", weight: 0.75 };
  }
  return { relType: "co_occurs", weight: 0.68 };
}

function classifyDocumentDomainKind(text: string): TopicDomainKind {
  if (
    /\b(?:must|never|do\s+not|don't|always|required|forbidden|rule|constraint|invariant|prohibited)\b|\b(?:bắt\s+buộc|không\s+được|luôn\s+phải|quy\s+tắc|nguyên\s+tắc|cấm|tuyệt\s+đối)\b/iu.test(
      text,
    )
  ) {
    return "constraint";
  }
  if (
    /\b(?:goal|objective|milestone|roadmap|target|mục\s+tiêu|kế\s+hoạch|định\s+hướng)\b/iu.test(
      text,
    )
  ) {
    return "goal";
  }
  if (
    /\b(?:api|ipc|sqlite|schema|database|architecture|pipeline|service|router|module|typescript|python|vue|electron|protocol|ndjson|vrm|kiến\s+trúc|giao\s+thức|cơ\s+sở\s+dữ\s+liệu)\b/iu.test(
      text,
    )
  ) {
    return "skill_context";
  }
  return "fact";
}

function extractStructuredDocumentClaims(
  sanitizedText: string,
  options: {
    displayName: string;
    headingPath?: string | null;
    maxClaims?: number;
    existingStatements: Set<string>;
  },
): ClaimChangeOpDTO[] {
  const maxClaims = options.maxClaims ?? 8;
  const out: ClaimChangeOpDTO[] = [];
  const docSlug = slug(
    options.displayName.replace(/\.[a-z0-9]{1,8}$/i, "") || "document",
  );
  let activeHeading = options.headingPath?.trim() || "";
  let inCodeFence = false;

  const lines = sanitizedText.split(/\r?\n/);
  for (const rawLine of lines) {
    if (out.length >= maxClaims) break;
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    // Skip markdown horizontal dividers and pure table borders
    if (/^(?:[-*_]{3,}|\|[\s:-|]+\|)$/.test(trimmed)) continue;

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      activeHeading = headingMatch[2]!.replace(/[*_`]+/g, "").trim();
      continue;
    }

    // Strip markdown bullet/blockquote prefixes while preserving exact substring for evidenceExcerpt
    const bodyText = trimmed
      .replace(/^(?:>\s+|[-*+]\s+|\d+[.)]\s+)/, "")
      .trim();

    if (bodyText.length < 18 || bodyText.length > 360) continue;
    if (bodyText.endsWith("?") || INTERROGATIVE_CLAUSE_RE.test(bodyText)) {
      continue;
    }
    if (isFillerOnly(bodyText) || WORKING_MEMORY_RE.test(bodyText)) {
      continue;
    }
    // Avoid Markdown-only links with no prose
    if (/^!?\[[^\]]+\]\([^)]+\)$/.test(bodyText)) continue;

    // Strip simple inline bold/italic/code ticks for cleaner claim statement while keeping bodyText verbatim for evidenceExcerpt
    const cleanStatement = bodyText
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`]{1,3}/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleanStatement.length < 16) continue;

    const dedupeKey = cleanStatement.toLowerCase();
    if (options.existingStatements.has(dedupeKey)) continue;
    options.existingStatements.add(dedupeKey);

    const topicSource = activeHeading || docSlug;
    const topicSlug = slug(topicSource).slice(0, 36) || "general";
    const topicCanonicalKey = `doc.${topicSlug}`;
    const topicLabel = activeHeading
      ? `${options.displayName.replace(/\.[a-z0-9]{1,8}$/i, "")}: ${activeHeading}`.slice(
          0,
          96,
        )
      : options.displayName.slice(0, 96);

    out.push({
      operation: "create",
      topicCanonicalKey,
      topicLabel,
      domainKind: classifyDocumentDomainKind(cleanStatement),
      subjectSlot: null,
      statement: cleanStatement.slice(0, 800),
      provenanceSource: "tool_or_document",
      proposedVisibilityScope: "user_global",
      privacyClassification: "standard",
      confidence: 0.72,
      importance: 0.68,
      salienceScore: 0.7,
      evidenceExcerpt: bodyText.slice(0, 500),
    });
  }

  return out;
}

/**
 * Shared deterministic document knowledge extractor for `.md`/`.txt` assets.
 * Combines personal cue extraction with Markdown heading/bullet/fact distillation.
 */
export function extractDocumentAssetLocal(input: {
  requestId: string;
  userId: string;
  agentId: string | null;
  documentId: string;
  chunkId: string | null;
  content: string | null;
  sensitiveMemoryPolicy: SensitiveMemoryPolicy;
  displayName: string;
  headingPath?: string | null;
  chunkIndex?: number;
  activeTopicsSummary?: Array<{ canonicalKey: string; label: string }>;
}): MemoryIngestResultPayload {
  const rawContent = (input.content || "").trim();
  if (!rawContent || rawContent.length < 4) {
    return {
      type: "memory_ingest_result",
      requestId: input.requestId,
      status: "discarded",
      discardReason: "empty_content",
    };
  }

  const blockedUntrustedForget = FORGET_RE.test(rawContent);
  const sanitizedText = rawContent
    .split(/\r?\n/)
    .filter((line) => !FORGET_RE.test(line))
    .join("\n")
    .trim();

  if (!sanitizedText) {
    return {
      type: "memory_ingest_result",
      requestId: input.requestId,
      status: "discarded",
      discardReason: blockedUntrustedForget
        ? "blocked_untrusted_forget"
        : "low_salience",
      blockedUntrustedForget,
    };
  }

  const routed = routeMemoryTurnLocal({
    requestId: input.requestId,
    userId: input.userId,
    agentId: input.agentId,
    conversationId: `doc:${input.documentId}`,
    messageId: input.chunkId || input.documentId,
    provenanceSource: "tool_or_document",
    sensitiveMemoryPolicy: input.sensitiveMemoryPolicy,
    userUtterance: sanitizedText.slice(0, 16000),
    assistantReply: null,
    activeTopicsSummary: input.activeTopicsSummary || [],
  });

  const combinedOps: ClaimChangeOpDTO[] =
    routed.decision === "changeset" && routed.changeSet
      ? routed.changeSet.claimOps.map((op) => ({
          ...op,
          provenanceSource: "tool_or_document",
        }))
      : [];

  const seenStatements = new Set(
    combinedOps.map((op) => op.statement.trim().toLowerCase()),
  );
  const remainingQuota = Math.max(0, 8 - combinedOps.length);
  if (remainingQuota > 0) {
    const structuredOps = extractStructuredDocumentClaims(sanitizedText, {
      displayName: input.displayName,
      headingPath: input.headingPath,
      maxClaims: remainingQuota,
      existingStatements: seenStatements,
    });
    combinedOps.push(...structuredOps);
  }

  if (combinedOps.length === 0) {
    return {
      type: "memory_ingest_result",
      requestId: input.requestId,
      status: "discarded",
      discardReason: routed.discardReason || "no_durable_knowledge",
      extractedSummary: sanitizedText.slice(0, 300),
      blockedUntrustedForget,
    };
  }

  const synapseOps: SynapseProposalDTO[] = [];
  const headOp = combinedOps[0]!;
  const headHash = computeContentHash(headOp.statement);
  for (const peer of combinedOps.slice(1, 6)) {
    const peerHash = computeContentHash(peer.statement);
    if (peerHash !== headHash) {
      const inferred = inferClaimPairRelType(headOp, peer);
      synapseOps.push({
        sourceStatementHash: headHash,
        targetStatementHash: peerHash,
        relType: inferred.relType,
        weight: inferred.weight,
      });
    }
  }

  return {
    type: "memory_ingest_result",
    requestId: input.requestId,
    status: "extracted",
    extractedSummary: sanitizedText.slice(0, 300),
    changeSet: {
      changesetId: `cs_${crypto.randomUUID().slice(0, 12)}`,
      userId: input.userId,
      idempotencyKey: `doc:${input.documentId}:chunk:${input.chunkIndex ?? 0}`,
      claimOps: combinedOps,
      synapseOps,
    },
    blockedUntrustedForget,
  };
}
