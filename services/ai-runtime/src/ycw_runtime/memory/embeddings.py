from __future__ import annotations

import hashlib
import math
from typing import Protocol, Sequence

from ..compute.backend import ComputeBackend, get_compute_backend


class EmbeddingProvider(Protocol):
    """Extensible embedding interface supporting local hash, ONNX Runtime, or API embeddings."""

    @property
    def name(self) -> str: ...

    async def embed_texts(self, texts: Sequence[str]) -> list[list[float]]: ...


class HashedBoWEmbeddingProvider:
    """
    Zero-dependency, offline deterministic projection into fixed-dimension unit vectors
    using unigram + character trigram hashing so synonyms/morphology overlap smoothly.
    """

    def __init__(
        self, dims: int = 128, compute: ComputeBackend | None = None
    ) -> None:
        self._dims = dims
        self._compute = compute or get_compute_backend()

    @property
    def name(self) -> str:
        return f"hashed-bow-{self._dims}"

    def _embed_one(self, text: str) -> list[float]:
        vec = [0.0] * self._dims
        tokens = self._compute.tokenize(text)
        features: list[tuple[str, float]] = []
        for tok in tokens:
            features.append((f"w:{tok}", 1.5))
            if len(tok) >= 3:
                for i in range(len(tok) - 2):
                    features.append((f"c:{tok[i:i+3]}", 0.5))

        for feat, weight in features:
            digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=4).digest()
            idx = int.from_bytes(digest, "little") % self._dims
            vec[idx] += weight

        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0.0:
            vec = [v / norm for v in vec]
        return vec

    async def embed_texts(self, texts: Sequence[str]) -> list[list[float]]:
        return [self._embed_one(t) for t in texts]
