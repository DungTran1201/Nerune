from __future__ import annotations

import re
from typing import Any

FILLER_PATTERNS = re.compile(
    r"^(?:hi|hello|hey|yo|good\s+(?:morning|afternoon|evening|night)|thanks|thank\s+you|ok|okay|cool|nice|xin\s+chào|chào(?:\s+bạn|\s+em)?|cảm\s+ơn|ừ|ờ|vâng)[!.,?\s]*$",
    re.IGNORECASE,
)

EXTRACTION_RULES: list[tuple[re.Pattern[str], str, str, float, float, str | None]] = [
    (
        re.compile(
            r"\b(?:my\s+name\s+is|call\s+me|tên\s+(?:tôi|mình)\s+là)\s+([^.!?\n]{2,80})",
            re.IGNORECASE,
        ),
        "identity",
        "user_stated",
        0.95,
        0.9,
        "identity:name",
    ),
    (
        re.compile(
            r"\b(?:i\s+(?:live|reside)\s+in|i\s+moved\s+to|(?:tôi|mình)\s+(?:sống|ở)\s+tại)\s+([^.!?\n]{2,100})",
            re.IGNORECASE,
        ),
        "identity",
        "user_stated",
        0.92,
        0.82,
        "identity:location",
    ),
    (
        re.compile(
            r"\b(?:i\s+work\s+as|my\s+(?:job|role|profession)\s+is|(?:tôi|mình)\s+làm\s+nghề)\s+([^.!?\n]{2,100})",
            re.IGNORECASE,
        ),
        "identity",
        "user_stated",
        0.92,
        0.84,
        "identity:occupation",
    ),
    (
        re.compile(
            r"\b(?:my\s+favorite\s+([a-z0-9_-]+)\s+is)\s+([^.!?\n]{2,100})",
            re.IGNORECASE,
        ),
        "preference",
        "user_stated",
        0.92,
        0.78,
        None,
    ),
    (
        re.compile(
            r"\b(?:i\s+(?:really\s+)?(?:prefer|love|like|enjoy|hate|dislike)|(?:tôi|mình)\s+(?:rất\s+)?(?:thích|yêu\s+thích|ghét))\s+([^.!?\n]{2,140})",
            re.IGNORECASE,
        ),
        "preference",
        "user_stated",
        0.88,
        0.74,
        None,
    ),
    (
        re.compile(
            r"\b(?:i\s+am\s+allergic\s+to|please\s+(?:never|do\s+not|don't)|always\s+avoid|đừng\s+bao\s+giờ)\s+([^.!?\n]{2,140})",
            re.IGNORECASE,
        ),
        "constraint",
        "user_stated",
        0.94,
        0.92,
        "constraint:avoid",
    ),
    (
        re.compile(
            r"\b(?:my\s+goal\s+is|i\s+(?:am\s+building|want\s+to\s+build|plan\s+to|aim\s+to)|mục\s+tiêu\s+của\s+(?:tôi|mình)\s+là)\s+([^.!?\n]{3,160})",
            re.IGNORECASE,
        ),
        "goal",
        "user_stated",
        0.88,
        0.8,
        None,
    ),
    (
        re.compile(
            r"\b(?:every\s+(?:morning|day|evening|night|week)|i\s+usually|mỗi\s+(?:sáng|ngày|tối))\s+([^.!?\n]{3,140})",
            re.IGNORECASE,
        ),
        "habit",
        "user_stated",
        0.85,
        0.7,
        None,
    ),
    (
        re.compile(
            r"\b(?:my\s+(?:partner|wife|husband|sister|brother|mentor|teammate|friend|dog|cat)\s+is)\s+([^.!?\n]{2,120})",
            re.IGNORECASE,
        ),
        "relationship",
        "user_stated",
        0.89,
        0.75,
        None,
    ),
    (
        re.compile(
            r"\b(?:maybe\s+i\s+(?:should|might|will)|i\s+might\s+try|có\s+lẽ\s+(?:tôi|mình)\s+sẽ)\s+([^.!?\n]{3,140})",
            re.IGNORECASE,
        ),
        "goal",
        "inferred",
        0.62,
        0.52,
        None,
    ),
    (
        re.compile(
            r"\b(?:remember\s+that|note\s+that|hãy\s+nhớ\s+rằng)\s+([^.!?\n]{4,200})",
            re.IGNORECASE,
        ),
        "fact",
        "user_stated",
        0.93,
        0.85,
        None,
    ),
]


def _extract_tags(text: str) -> list[str]:
    words = re.findall(r"[a-zA-ZÀ-ỹ0-9_-]{3,}", text.lower())
    stop = {
        "the",
        "and",
        "for",
        "that",
        "with",
        "this",
        "from",
        "prefer",
        "favorite",
        "always",
        "usually",
        "remember",
        "của",
        "tôi",
        "mình",
        "thích",
        "rằng",
    }
    out: list[str] = []
    for w in words:
        if w not in stop and w not in out:
            out.append(w)
            if len(out) >= 6:
                break
    return out


class MemoryExtractor:
    """
    Stateless conversational memory candidate extractor for the Python AI Sidecar.
    Never writes to disk or promotes AI hypotheses (`inferred`/`candidate`) to `confirmed`.
    """

    def extract_candidates(self, text: str) -> dict[str, Any]:
        cleaned = re.sub(r"\s+", " ", (text or "")).strip()
        if not cleaned or len(cleaned) < 6 or FILLER_PATTERNS.match(cleaned):
            return {"candidates": []}

        clauses = [
            c.strip()
            for c in re.split(r"(?<=[.!?;])\s+|\n+", cleaned)
            if c.strip()
        ]

        candidates: list[dict[str, Any]] = []
        seen_lower: set[str] = set()

        for clause in clauses:
            if clause.endswith("?") and "remember that" not in clause.lower():
                continue

            for regex, category, epistemic, conf, imp, fixed_slot in EXTRACTION_RULES:
                match = regex.search(clause)
                if not match:
                    continue

                stmt = clause.strip()
                norm_key = stmt.lower()
                if norm_key in seen_lower:
                    break
                seen_lower.add(norm_key)

                subject_key = fixed_slot
                if (
                    category == "preference"
                    and "favorite" in norm_key
                    and match.lastindex == 2
                ):
                    slot_noun = re.sub(r"\s+", "_", match.group(1).strip().lower())
                    subject_key = f"favorite:{slot_noun}"

                candidates.append(
                    {
                        "content": stmt[:2000],
                        "summary": stmt[:140],
                        "category": category,
                        "subjectKey": subject_key,
                        "topicTags": _extract_tags(stmt),
                        "epistemicStatus": epistemic,
                        "confidence": conf,
                        "importance": imp,
                    }
                )
                break

        return {"candidates": candidates[:8]}
