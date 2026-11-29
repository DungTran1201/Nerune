from __future__ import annotations

from typing import Any

from ..compute.backend import ComputeBackend, get_compute_backend
from ..protocol.models import CandidateMemory
from .embeddings import EmbeddingProvider, HashedBoWEmbeddingProvider


class MemoryRetriever:
    """
    Hybrid memory retrieval and token/char-budgeted context compression operating strictly
    on candidate items forwarded from TypeScript's SQLite repository.
    """

    def __init__(
        self,
        embedder: EmbeddingProvider | None = None,
        compute: ComputeBackend | None = None,
    ) -> None:
        self._compute = compute or get_compute_backend()
        self._embedder = embedder or HashedBoWEmbeddingProvider(
            compute=self._compute
        )

    async def rank_and_compress(
        self,
        query: str,
        candidates: list[CandidateMemory],
        top_k: int = 4,
        max_chars: int = 2000,
    ) -> dict[str, Any]:
        if not candidates:
            return {
                "items": [],
                "compressedSummary": "",
                "strategy": "hybrid",
            }

        query_tokens = set(self._compute.tokenize(query))
        vectors = await self._embedder.embed_texts(
            [query] + [c.content for c in candidates]
        )
        query_vec = vectors[0]
        doc_vecs = vectors[1:]
        sem_scores = self._compute.cosine_similarity_batch(query_vec, doc_vecs)

        scored: list[dict[str, Any]] = []
        for idx, cand in enumerate(candidates):
            doc_tokens = set(self._compute.tokenize(cand.content))
            if query_tokens:
                overlap = len(query_tokens & doc_tokens) / max(1, len(query_tokens))
            else:
                overlap = 0.0
            sem = max(0.0, sem_scores[idx] if idx < len(sem_scores) else 0.0)
            conf = max(0.0, min(1.0, cand.confidence))
            # Hybrid weighted score combining lexical precision + vector similarity + confidence
            score = round(0.45 * overlap + 0.45 * sem + 0.10 * conf, 4)
            scored.append(
                {
                    "id": cand.id,
                    "category": cand.category,
                    "content": cand.content,
                    "score": score,
                    "strategy": "hybrid",
                }
            )

        scored.sort(key=lambda item: item["score"], reverse=True)
        selected = [
            item
            for item in scored[:top_k]
            if not query_tokens or item["score"] > 0.08
        ]
        if not selected and not query_tokens:
            selected = scored[:top_k]

        lines: list[str] = []
        used_chars = 0
        for item in selected:
            line = f"- ({item['category']}) {item['content']}"
            added = len(line) + (1 if lines else 0)
            if used_chars + added > max_chars:
                break
            lines.append(line)
            used_chars += added

        return {
            "items": selected,
            "compressedSummary": "\n".join(lines),
            "strategy": "hybrid",
        }
