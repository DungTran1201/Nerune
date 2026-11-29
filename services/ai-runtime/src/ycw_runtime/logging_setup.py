from __future__ import annotations

from datetime import datetime, timezone
import json
import re
import sys
from typing import Any

_REDACT_KEYS = frozenset(
    {
        "apikey",
        "api_key",
        "authorization",
        "password",
        "secret",
        "token",
        "sessiontoken",
        "refreshtoken",
        "csrftoken",
    }
)

_SECRET_PATTERNS = (
    re.compile(r"sk-[A-Za-z0-9_-]{12,}"),
    re.compile(r"sk-ant-[A-Za-z0-9_-]{12,}"),
    re.compile(r"AIza[0-9A-Za-z_-]{16,}"),
    re.compile(r"Bearer\s+[A-Za-z0-9._-]{12,}", re.IGNORECASE),
)


def redact_sensitive(value: Any, depth: int = 0) -> Any:
    """Recursively scrub credentials and token patterns from log structures."""
    if depth > 6:
        return "[Truncated]"
    if isinstance(value, str):
        scrubbed = value
        for pat in _SECRET_PATTERNS:
            scrubbed = pat.sub("[REDACTED]", scrubbed)
        return scrubbed
    if isinstance(value, list):
        return [redact_sensitive(v, depth + 1) for v in value]
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for k, v in value.items():
            if str(k).lower() in _REDACT_KEYS:
                cleaned[str(k)] = "[REDACTED]"
            else:
                cleaned[str(k)] = redact_sensitive(v, depth + 1)
        return cleaned
    return value


def log_stderr(
    level: str,
    component: str,
    event: str,
    *,
    request_id: str | None = None,
    correlation_id: str | None = None,
    meta: dict[str, Any] | None = None,
) -> None:
    """Writes structured redacted JSON log lines strictly to stderr (never stdout)."""
    record: dict[str, Any] = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "level": level,
        "component": component,
        "event": event,
    }
    if request_id:
        record["requestId"] = request_id
    if correlation_id:
        record["correlationId"] = correlation_id
    if meta:
        record["meta"] = redact_sensitive(meta)

    try:
        sys.stderr.write(json.dumps(record, ensure_ascii=False) + "\n")
        sys.stderr.flush()
    except Exception:
        pass
