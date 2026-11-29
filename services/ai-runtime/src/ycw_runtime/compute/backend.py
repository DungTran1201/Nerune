from __future__ import annotations

import math
import re
from typing import Protocol, Sequence

try:
    import numpy as _np  # type: ignore
except Exception:  # pragma: no cover - pure python fallback
    _np = None

try:
    import ycw_native as _rust_native  # type: ignore  # Future PyO3 + Maturin extension
except Exception:
    _rust_native = None

_TOKEN_RE = re.compile(r"[a-z0-9]{2,}", re.IGNORECASE)


class ComputeBackend(Protocol):
    """
    Hot-path compute interface designed for drop-in Rust/PyO3 (`ycw_native`) acceleration via Maturin.
    """

    @property
    def backend_name(self) -> str: ...

    def tokenize(self, text: str) -> list[str]: ...

    def cosine_similarity_batch(
        self, query_vec: Sequence[float], doc_vecs: Sequence[Sequence[float]]
    ) -> list[float]: ...


class PythonNumpyComputeBackend:
    """Default pure-Python / NumPy backend; replaced automatically when `ycw_native` PyO3 wheel is installed."""

    @property
    def backend_name(self) -> str:
        if _rust_native is not None:
            return "pyo3-rust"
        return "numpy" if _np is not None else "pure-python"

    def tokenize(self, text: str) -> list[str]:
        if _rust_native is not None and hasattr(_rust_native, "tokenize"):
            return list(_rust_native.tokenize(text))
        return [t.lower() for t in _TOKEN_RE.findall(text)]

    def cosine_similarity_batch(
        self, query_vec: Sequence[float], doc_vecs: Sequence[Sequence[float]]
    ) -> list[float]:
        if not doc_vecs:
            return []
        if _rust_native is not None and hasattr(
            _rust_native, "cosine_similarity_batch"
        ):
            return list(_rust_native.cosine_similarity_batch(query_vec, doc_vecs))

        if _np is not None:
            q = _np.asarray(query_vec, dtype=_np.float32)
            q_norm = float(_np.linalg.norm(q))
            if q_norm == 0.0:
                return [0.0] * len(doc_vecs)
            docs = _np.asarray(doc_vecs, dtype=_np.float32)
            norms = _np.linalg.norm(docs, axis=1) * q_norm
            dots = docs @ q
            out = _np.where(norms > 0, dots / norms, 0.0)
            return [float(x) for x in out.tolist()]

        q_norm = math.sqrt(sum(x * x for x in query_vec))
        if q_norm == 0.0:
            return [0.0] * len(doc_vecs)
        scores: list[float] = []
        for dv in doc_vecs:
            d_norm = math.sqrt(sum(x * x for x in dv))
            if d_norm == 0.0:
                scores.append(0.0)
            else:
                dot = sum(a * b for a, b in zip(query_vec, dv))
                scores.append(dot / (q_norm * d_norm))
        return scores


_DEFAULT_BACKEND = PythonNumpyComputeBackend()


def get_compute_backend() -> ComputeBackend:
    return _DEFAULT_BACKEND
