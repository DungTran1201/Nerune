from __future__ import annotations

import hashlib
import json
import re
import uuid
from typing import Any

from ..logging_setup import log_stderr
from ..protocol.models import (
    ChatMessageItem,
    MemoryRouteRequestPayload,
    MemoryRouteResultPayload,
)
from ..providers.base import ProviderChatRequest
from ..providers.router import ProviderRouter

_FILLER_CLAUSE_RE = re.compile(
    r"^(?:hi|hello|hey|yo|good\s+(?:morning|afternoon|evening|night)|thanks(?:\s+you)?|thank\s+you(?:\s+(?:very\s+)?much)?|thx|ok|okay|sure|cool|nice|lol|haha|xin\s+chào|chào(?:\s+bạn|\s+em)?|cảm\s+ơn(?:\s+(?:nhé|nha|bạn|em|anh|chị|nhiều))?|ừ|ờ|vâng|dạ)$",
    re.IGNORECASE,
)


def _is_filler_only(text: str) -> bool:
    parts = [
        p.strip(" ,!?.")
        for p in re.split(r"[.!?\n]+|,\s+", text)
        if p.strip(" ,!?.")
    ]
    return bool(parts) and all(_FILLER_CLAUSE_RE.match(p) for p in parts)


_FORGET_RE = re.compile(
    r"\b(?:(?:please\s+)?forget\s+(?:everything\s+about\s+|about\s+|that\s+)?|(?:please\s+)?erase\s+(?:memory|memories)\s+(?:about\s+|of\s+)?|(?:hãy\s+)?quên\s+(?:mọi\s+thứ\s+về\s+|chuyện\s+|việc\s+|rằng\s+)?|xóa\s+ký\s+ức\s+về\s+)([^.!?\n]{2,160})",
    re.IGNORECASE,
)

_WORKING_MEMORY_RE = re.compile(
    r"(?:\b(?:for\s+this\s+session|in\s+this\s+session|right\s+now|currently\s+debugging|today\s+only|temporarily|keep\s+answers?\s+(?:short|in\s+bullets?))\b|\b(?:trong\s+phiên\s+này|tạm\s+thời|hiện\s+đang\s+debug|bây\s+giờ\s+hãy)\b)",
    re.IGNORECASE,
)

_SWITCH_SKILL_RE = re.compile(
    r"\b(?:i\s+(?:switched|moved)\s+to\s+(?:using\s+)?([a-z0-9_+#.-]+)\s+(?:mainly|primarily|mostly)\s+for\s+([^.!?\n]{2,120})|(?:tôi|mình)\s+đã\s+chuyển\s+sang\s+dùng\s+([a-z0-9_+#.-]+)\s+(?:chủ\s+yếu|chính)\s+cho\s+([^.!?\n]{2,120}))",
    re.IGNORECASE,
)

_USED_TECH_PROJECT_RE = re.compile(
    r"\b(?:i\s+(?:have\s+)?used\s+([a-z0-9_+#.-]+)\s+(?:in|on|for)\s+(?:the\s+)?(?:project\s+)?([a-z0-9_ .-]{2,80})|(?:tôi|mình)\s+đã\s+sử\s+dụng\s+([a-z0-9_+#.-]+)\s+(?:trong|cho)\s+dự\s+án\s+([^.!?\n]{2,80}))",
    re.IGNORECASE,
)

_LEARNING_SKILL_RE = re.compile(
    r"\b(?:i\s+am\s+learning|i'm\s+learning|(?:tôi|mình)\s+đang\s+học)\s+([a-z0-9_+#.-]{2,40})",
    re.IGNORECASE,
)

_RULE_EXTRACTORS: list[tuple[re.Pattern[str], str, str, str | None, float, float]] = [
    (
        re.compile(
            r"\b(?:my\s+name\s+is|call\s+me|tên\s+(?:tôi|mình)\s+là)\s+([^.!?\n]{2,80})",
            re.IGNORECASE,
        ),
        "identity",
        "identity.name",
        "identity:name",
        0.95,
        0.9,
    ),
    (
        re.compile(
            r"\b(?:i\s+(?:live|reside)\s+in|i\s+moved\s+to|(?:tôi|mình)\s+(?:sống|ở|chuyển\s+vào)\s+(?:tại\s+)?)([^.!?\n]{2,100})",
            re.IGNORECASE,
        ),
        "identity",
        "identity.location",
        "identity:location",
        0.93,
        0.84,
    ),
    (
        re.compile(
            r"\b(?:i\s+work\s+as|my\s+(?:job|role|profession)\s+is|(?:tôi|mình)\s+làm\s+nghề)\s+([^.!?\n]{2,100})",
            re.IGNORECASE,
        ),
        "identity",
        "identity.occupation",
        "identity:occupation",
        0.92,
        0.84,
    ),
    (
        re.compile(
            r"\b(?:i\s+am\s+allergic\s+to|please\s+(?:never|do\s+not|don't)|always\s+avoid|đừng\s+bao\s+giờ)\s+([^.!?\n]{2,140})",
            re.IGNORECASE,
        ),
        "constraint",
        "constraint.avoid",
        "constraint:avoid",
        0.95,
        0.92,
    ),
    (
        re.compile(
            r"\bmy\s+favorite\s+([a-z0-9_-]+)\s+is\s+([^.!?\n]{2,100})",
            re.IGNORECASE,
        ),
        "preference",
        "preference.favorite",
        None,
        0.92,
        0.78,
    ),
    (
        re.compile(
            r"\b(?:i\s+(?:now\s+)?(?:really\s+)?(?:prefer|love|like|enjoy|hate|dislike)|(?:tôi|mình)\s+(?:rất\s+)?(?:thích|yêu\s+thích|ghét))\s+([^.!?\n]{2,140})",
            re.IGNORECASE,
        ),
        "preference",
        "preference.general",
        None,
        0.88,
        0.74,
    ),
    (
        re.compile(
            r"\b(?:my\s+goal\s+is|i\s+(?:am\s+building|want\s+to\s+build|plan\s+to|aim\s+to)|mục\s+tiêu\s+của\s+(?:tôi|mình)\s+là)\s+([^.!?\n]{3,160})",
            re.IGNORECASE,
        ),
        "goal",
        "goal.active",
        None,
        0.88,
        0.8,
    ),
    (
        re.compile(
            r"\b(?:every\s+(?:morning|day|evening|night|week)|i\s+usually|mỗi\s+(?:sáng|ngày|tối))\s+([^.!?\n]{3,140})",
            re.IGNORECASE,
        ),
        "habit",
        "habit.routine",
        None,
        0.85,
        0.7,
    ),
    (
        re.compile(
            r"\b(?:my\s+(?:partner|wife|husband|sister|brother|mentor|teammate|friend|dog|cat)\s+is)\s+([^.!?\n]{2,120})",
            re.IGNORECASE,
        ),
        "relationship",
        "relationship.people",
        None,
        0.89,
        0.75,
    ),
    (
        re.compile(
            r"\b(?:remember\s+that|note\s+that|hãy\s+nhớ\s+rằng)\s+([^.!?\n]{4,200})",
            re.IGNORECASE,
        ),
        "fact",
        "fact.noted",
        None,
        0.93,
        0.85,
    ),
]


def _sha256_normalized(text: str) -> str:
    norm = re.sub(r"\s+", " ", text).strip().lower()
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()


def _slug(raw: str) -> str:
    cleaned = re.sub(r"[^a-z0-9._-]+", "_", raw.strip().lower()).strip("_.")
    return cleaned[:48] or "general"


class MemoryAttentionRouter:
    """
    Stateless Attention Router & Structured Knowledge Extractor for Python AI Sidecar.
    Proposes discard / working_memory / MemoryChangeSet / forgetHint; never opens SQLite.
    """

    def __init__(self, router: ProviderRouter | None = None) -> None:
        self._router = router

    async def route_turn(self, req: MemoryRouteRequestPayload) -> dict[str, Any]:
        cleaned = re.sub(r"\s+", " ", req.userUtterance or "").strip()
        if not cleaned or len(cleaned) < 4 or _is_filler_only(cleaned):
            return MemoryRouteResultPayload(
                requestId=req.requestId,
                decision="discard",
                discardReason="greeting_filler",
            ).model_dump()

        # Check explicit forget intent early so deterministic guard applies even if LLM is configured
        forget_match = _FORGET_RE.search(cleaned)
        if forget_match:
            target = re.sub(
                r"\s+(?:permanently|forever|hard\s+forget|vĩnh\s+viễn|hoàn\s+toàn)$",
                "",
                forget_match.group(1).strip(),
                flags=re.IGNORECASE,
            ).strip()
            is_hard = bool(
                re.search(
                    r"\b(?:permanently|forever|hard\s+forget|vĩnh\s+viễn|hoàn\s+toàn)\b",
                    cleaned,
                    re.IGNORECASE,
                )
            )
            return MemoryRouteResultPayload(
                requestId=req.requestId,
                decision="conversational_forget",
                forgetHint={
                    "targetQuery": target,
                    "requestedMode": "hard" if is_hard else "soft",
                },
            ).model_dump()

        # Optional LLM-backed structured extraction when provider credentials are passed ephemerally
        if req.llmConfig is not None and self._router is not None:
            try:
                llm_res = await self._route_with_llm(req)
                if llm_res is not None:
                    return llm_res.model_dump()
            except Exception as exc:
                log_stderr(
                    "warn",
                    "MemoryAttentionRouter",
                    "llm_route_fallback",
                    request_id=req.requestId,
                    meta={"error": str(exc)[:200]},
                )

        return self._route_deterministic(req).model_dump()

    async def _route_with_llm(
        self, req: MemoryRouteRequestPayload
    ) -> MemoryRouteResultPayload | None:
        assert req.llmConfig is not None and self._router is not None
        adapter = self._router.get(req.llmConfig.provider)
        topics_hint = ", ".join(
            f"{t.canonicalKey} ({t.label})" for t in req.activeTopicsSummary[:30]
        )
        system_prompt = (
            "You are a stateless MemoryAttentionRouter. Classify the conversation turn into JSON "
            "matching MemoryRouteResult: decision in ['discard','working_memory','changeset','conversational_forget']. "
            "Never fabricate facts; every claimOp MUST quote a verbatim evidenceExcerpt from userUtterance. "
            f"Provenance is fixed to '{req.provenanceSource}'. "
            f"Existing topics to reuse when applicable: [{topics_hint}]. "
            "Return ONLY valid JSON."
        )
        user_payload = json.dumps(
            {
                "userUtterance": req.userUtterance,
                "assistantReply": req.assistantReply,
                "sensitiveMemoryPolicy": req.sensitiveMemoryPolicy,
            },
            ensure_ascii=False,
        )
        resp = await adapter.generate_chat(
            self._router.client,
            req.llmConfig.apiKey,
            ProviderChatRequest(
                model=req.llmConfig.model,
                system_prompt=system_prompt,
                messages=[ChatMessageItem(role="user", content=user_payload)],
                temperature=0.0,
                max_tokens=900,
                timeout_sec=12.0,
                base_url=req.llmConfig.baseUrl,
            ),
            stream=False,
        )
        raw_text = (resp.content or "").strip()
        if raw_text.startswith("```"):
            raw_text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.S)
        data = json.loads(raw_text)
        data["type"] = "memory_route_result"
        data["requestId"] = req.requestId
        if data.get("changeSet"):
            data["changeSet"]["userId"] = req.userId
            data["changeSet"].setdefault("changesetId", f"cs_{uuid.uuid4().hex[:12]}")
            data["changeSet"].setdefault("idempotencyKey", f"turn:{req.messageId}")
            for op in data["changeSet"].get("claimOps", []):
                # Sidecar cannot escalate provenance beyond what TS Control Plane supplied
                op["provenanceSource"] = req.provenanceSource
        return MemoryRouteResultPayload.model_validate(data)

    def _route_deterministic(
        self, req: MemoryRouteRequestPayload
    ) -> MemoryRouteResultPayload:
        cleaned = re.sub(r"\s+", " ", req.userUtterance or "").strip()

        if _WORKING_MEMORY_RE.search(cleaned):
            scope = (
                "task_24h"
                if re.search(r"\b(?:today|24h|task|hôm\s+nay)\b", cleaned, re.IGNORECASE)
                else "session"
            )
            ttl = 86400 if scope == "task_24h" else 14400
            return MemoryRouteResultPayload(
                requestId=req.requestId,
                decision="working_memory",
                workingMemoryProposals=[
                    {
                        "scopeKind": scope,
                        "content": cleaned[:600],
                        "salienceScore": 0.78,
                        "ttlSeconds": ttl,
                    }
                ],
            )

        clauses = [
            c.strip()
            for c in re.split(
                r"(?<=[.!?;])\s+|\n+|,?\s+(?:and|và)\s+(?=(?:i\b|i'm\b|my\b|tôi\b|mình\b|tên\b|mỗi\b|every\b|please\b|always\b|remember\b|note\b|don't\b|do\s+not\b|đừng\b|mục\s+tiêu\b|hãy\b))",
                cleaned,
                flags=re.IGNORECASE,
            )
            if c.strip()
        ]
        claim_ops: list[dict[str, Any]] = []
        synapse_ops: list[dict[str, Any]] = []
        seen_statements: set[str] = set()

        for clause in clauses:
            if clause.endswith("?") and "remember that" not in clause.lower():
                continue

            # 1. Skill switch / primary focus update ("switched to using Python mainly for Data Engineering")
            sw = _SWITCH_SKILL_RE.search(clause)
            if sw:
                tech = (sw.group(1) or sw.group(3) or "").strip()
                focus = (sw.group(2) or sw.group(4) or "").strip()
                if tech and focus:
                    stmt = f"Uses {tech} primarily for {focus}"
                    key = stmt.lower()
                    if key not in seen_statements:
                        seen_statements.add(key)
                        claim_ops.append(
                            {
                                "operation": "supersede",
                                "topicCanonicalKey": f"tech.{_slug(tech)}",
                                "topicLabel": tech,
                                "domainKind": "skill_context",
                                "subjectSlot": f"skill:{_slug(tech)}:primary_use",
                                "statement": stmt[:800],
                                "provenanceSource": req.provenanceSource,
                                "proposedVisibilityScope": "user_global",
                                "privacyClassification": "standard",
                                "confidence": 0.92,
                                "importance": 0.82,
                                "salienceScore": 0.85,
                                "evidenceExcerpt": clause[:500],
                            }
                        )
                    continue

            # 2. Tech used in project ("used Python in MarketStreaming")
            prj = _USED_TECH_PROJECT_RE.search(clause)
            if prj:
                tech = (prj.group(1) or prj.group(3) or "").strip()
                project = (prj.group(2) or prj.group(4) or "").strip()
                if tech and project:
                    stmt = f"Used {tech} in project {project}"
                    key = stmt.lower()
                    if key not in seen_statements:
                        seen_statements.add(key)
                        claim_ops.append(
                            {
                                "operation": "create",
                                "topicCanonicalKey": f"tech.{_slug(tech)}",
                                "topicLabel": tech,
                                "domainKind": "skill_context",
                                "subjectSlot": f"project:{_slug(project)}:stack",
                                "statement": stmt[:800],
                                "provenanceSource": req.provenanceSource,
                                "proposedVisibilityScope": "user_global",
                                "privacyClassification": "standard",
                                "confidence": 0.9,
                                "importance": 0.78,
                                "salienceScore": 0.8,
                                "evidenceExcerpt": clause[:500],
                            }
                        )
                    continue

            # 3. Learning skill ("learning Python")
            lrn = _LEARNING_SKILL_RE.search(clause)
            if lrn:
                tech = lrn.group(1).strip()
                stmt = f"Currently learning {tech}"
                key = stmt.lower()
                if key not in seen_statements:
                    seen_statements.add(key)
                    claim_ops.append(
                        {
                            "operation": "create",
                            "topicCanonicalKey": f"tech.{_slug(tech)}",
                            "topicLabel": tech,
                            "domainKind": "skill_context",
                            "subjectSlot": f"skill:{_slug(tech)}:learning",
                            "statement": stmt[:800],
                            "provenanceSource": req.provenanceSource,
                            "proposedVisibilityScope": "user_global",
                            "privacyClassification": "standard",
                            "confidence": 0.89,
                            "importance": 0.76,
                            "salienceScore": 0.78,
                            "evidenceExcerpt": clause[:500],
                        }
                    )
                continue

            # 4. General structured patterns
            for pat, domain_kind, base_topic, fixed_slot, conf, imp in _RULE_EXTRACTORS:
                m = pat.search(clause)
                if not m:
                    continue
                key = clause.lower()
                if key in seen_statements:
                    break
                seen_statements.add(key)

                topic_key = base_topic
                slot = fixed_slot
                if domain_kind == "preference" and base_topic == "preference.favorite":
                    fav_attr = _slug(m.group(1))
                    topic_key = f"preference.favorite.{fav_attr}"
                    slot = f"favorite:{fav_attr}"

                op_kind = (
                    "supersede"
                    if re.search(
                        r"\b(?:moved\s+to|now\s+prefer|switched|chuyển\s+vào)\b",
                        clause,
                        re.IGNORECASE,
                    )
                    else "create"
                )

                claim_ops.append(
                    {
                        "operation": op_kind,
                        "topicCanonicalKey": topic_key,
                        "topicLabel": topic_key.replace(".", ": ").title(),
                        "domainKind": domain_kind,
                        "subjectSlot": slot,
                        "statement": clause[:800],
                        "provenanceSource": req.provenanceSource,
                        "proposedVisibilityScope": "user_global",
                        "privacyClassification": "standard",
                        "confidence": conf,
                        "importance": imp,
                        "salienceScore": imp,
                        "evidenceExcerpt": clause[:500],
                    }
                )
                break

        if not claim_ops:
            return MemoryRouteResultPayload(
                requestId=req.requestId,
                decision="discard",
                discardReason="low_salience",
            )

        # Link co-extracted claims in the same turn
        if len(claim_ops) >= 2:
            h0 = _sha256_normalized(claim_ops[0]["statement"])
            for other in claim_ops[1:4]:
                h_other = _sha256_normalized(other["statement"])
                if h0 != h_other:
                    synapse_ops.append(
                        {
                            "sourceStatementHash": h0,
                            "targetStatementHash": h_other,
                            "relType": "co_occurs",
                            "weight": 0.68,
                        }
                    )

        return MemoryRouteResultPayload(
            requestId=req.requestId,
            decision="changeset",
            changeSet={
                "changesetId": f"cs_{uuid.uuid4().hex[:12]}",
                "userId": req.userId,
                "idempotencyKey": f"turn:{req.messageId}",
                "claimOps": claim_ops,
                "synapseOps": synapse_ops,
            },
        )
