from __future__ import annotations

from datetime import datetime, timezone
import json
import os
import re
import sys
import time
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
    """Recursively scrub credentials, token patterns, and oversized base64 blobs from log structures."""
    if depth > 6:
        return "[Truncated]"
    if isinstance(value, str):
        scrubbed = value
        for pat in _SECRET_PATTERNS:
            scrubbed = pat.sub("[REDACTED]", scrubbed)
        if len(scrubbed) > 360:
            return f"{scrubbed[:360]}... ({len(scrubbed)} chars)"
        return scrubbed
    if isinstance(value, list):
        return [redact_sensitive(v, depth + 1) for v in value[:20]]
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for k, v in value.items():
            key_lower = str(k).lower()
            if key_lower in _REDACT_KEYS:
                cleaned[str(k)] = "[REDACTED]"
            elif key_lower == "database64" and isinstance(v, str):
                cleaned[str(k)] = f"[base64 omitted: {len(v)} chars]"
            else:
                cleaned[str(k)] = redact_sensitive(v, depth + 1)
        return cleaned
    return value


_ANSI = {
    "reset": "\x1b[0m",
    "dim": "\x1b[90m",
    "bold": "\x1b[1m",
    "cyan": "\x1b[36m",
    "magenta": "\x1b[35m",
    "blue": "\x1b[34m",
    "green": "\x1b[32m",
    "yellow": "\x1b[33m",
    "red_bold": "\x1b[1;31m",
}


def _colors_enabled() -> bool:
    return not os.environ.get("NO_COLOR") and os.environ.get("YCW_LOG_COLOR", "1") != "0"


def _paint(text: str, code: str, enabled: bool) -> str:
    return f"{code}{text}{_ANSI['reset']}" if enabled else text


_LEVEL_WEIGHT = {
    "debug": 10,
    "info": 20,
    "warn": 30,
    "error": 40,
}


def _min_level_weight() -> int:
    lvl = os.environ.get("YCW_LOG_LEVEL", "info").strip().lower()
    return _LEVEL_WEIGHT.get(lvl, 20)


def _round_ms(ms: float) -> int | float:
    if ms < 0:
        return 0
    return round(ms, 1) if ms < 10 else round(ms)


def _short_ts(iso_ts: str) -> str:
    try:
        dt = datetime.fromisoformat(iso_ts).astimezone()
        return dt.strftime("%H:%M:%S.%f")[:12]
    except Exception:
        time_part = iso_ts.split("T", 1)[1] if "T" in iso_ts else iso_ts
        return time_part.replace("+00:00", "").replace("Z", "")[:12]


def _format_compact(value: Any) -> str:
    if value is None or isinstance(value, (bool, int, float)):
        return str(value).lower() if isinstance(value, bool) else str(value)
    if isinstance(value, str):
        return value
    if not isinstance(value, dict):
        return json.dumps(value, ensure_ascii=False)
    if not value:
        return "{}"
    tokens: list[str] = []
    for k, v in value.items():
        if isinstance(v, bool):
            tokens.append(f"{k}={str(v).lower()}")
        elif isinstance(v, (int, float)) or v is None:
            tokens.append(f"{k}={v}")
        elif isinstance(v, str):
            needs_quotes = len(v) == 0 or any(ch.isspace() for ch in v) or "=" in v
            rendered = json.dumps(v, ensure_ascii=False) if needs_quotes else v
            tokens.append(f"{k}={rendered}")
        else:
            tokens.append(f"{k}={json.dumps(v, ensure_ascii=False)}")
    return " ".join(tokens)


def _format_pretty(record: dict[str, Any]) -> str:
    color = _colors_enabled()
    ts = _short_ts(str(record["timestamp"]))
    lvl_raw = str(record["level"]).lower()
    lvl_badge = lvl_raw.upper().ljust(5)
    lvl_color = {
        "error": _ANSI["red_bold"],
        "warn": _ANSI["yellow"],
        "debug": _ANSI["dim"],
    }.get(lvl_raw, _ANSI["green"])

    sys_name = str(record.get("system", "PY-AIRuntime"))
    sys_color = _ANSI["magenta"] if sys_name.startswith("PY-") else _ANSI["cyan"]
    comp = record.get("component", "Runtime")
    svc = f" -> {record['service']}" if record.get("service") else ""
    sys_bracket = f"[{sys_name} | {comp}{svc}]"

    parts = [
        f"step={record['step']}" if record.get("step") else "",
        f"corr={str(record['correlationId'])[:8]}"
        if record.get("correlationId")
        else "",
        f"req={record['requestId']}" if record.get("requestId") else "",
        f"+{record['durationMs']}ms"
        if record.get("durationMs") is not None
        else "",
        f"@{record['elapsedMs']}ms"
        if record.get("elapsedMs") is not None
        else "",
    ]
    ids = " | ".join(p for p in parts if p)
    suffix = f" {_paint(f'({ids})', _ANSI['dim'], color)}" if ids else ""

    header = (
        f"{_paint(f'[{ts}]', _ANSI['dim'], color)} "
        f"{_paint(f'[{lvl_badge}]', lvl_color, color)} "
        f"{_paint(sys_bracket, sys_color, color)} "
        f"{_paint(str(record['event']), _ANSI['bold'], color)}"
        f"{suffix}"
    )

    detail_rows: list[tuple[str, str, str]] = []
    if "input" in record:
        detail_rows.append(("input :", _ANSI["blue"], _format_compact(record["input"])))
    if "output" in record:
        out_val = record["output"]
        is_err = lvl_raw in ("error", "warn") or (
            isinstance(out_val, dict)
            and (
                (isinstance(out_val.get("httpStatus"), int) and out_val["httpStatus"] >= 400)
                or (isinstance(out_val.get("status"), int) and out_val["status"] >= 400)
                or out_val.get("code") is not None
            )
        )
        detail_rows.append(
            (
                "output:",
                _ANSI["red_bold"] if is_err else _ANSI["green"],
                _format_compact(out_val),
            )
        )
    if "meta" in record:
        detail_rows.append(("meta  :", _ANSI["cyan"], _format_compact(record["meta"])))

    lines = [header]
    for idx, (label, label_color, text) in enumerate(detail_rows):
        branch = "  └─ " if idx == len(detail_rows) - 1 else "  ├─ "
        lines.append(
            f"{_paint(branch, _ANSI['dim'], color)}{_paint(label, label_color, color)} {text}"
        )
    return "\n".join(lines) + "\n"


def log_stderr(
    level: str,
    component: str,
    event: str,
    *,
    system: str = "PY-AIRuntime",
    service: str | None = None,
    step: str | None = None,
    request_id: str | None = None,
    correlation_id: str | None = None,
    duration_ms: float | None = None,
    elapsed_ms: float | None = None,
    input_data: Any = None,
    output_data: Any = None,
    meta: dict[str, Any] | None = None,
) -> None:
    """Writes structured redacted logs strictly to stderr (never stdout) in human-readable or JSON format."""
    if _LEVEL_WEIGHT.get(level.lower(), 20) < _min_level_weight():
        return

    record: dict[str, Any] = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "level": level,
        "system": system,
        "component": component,
        "event": event,
    }
    if service:
        record["service"] = service
    if step:
        record["step"] = step
    if request_id:
        record["requestId"] = request_id
    if correlation_id:
        record["correlationId"] = correlation_id
    if duration_ms is not None:
        record["durationMs"] = _round_ms(duration_ms)
    if elapsed_ms is not None:
        record["elapsedMs"] = _round_ms(elapsed_ms)
    if input_data is not None:
        record["input"] = redact_sensitive(input_data)
    if output_data is not None:
        record["output"] = redact_sensitive(output_data)
    if meta:
        record["meta"] = redact_sensitive(meta)

    try:
        out = (
            json.dumps(record, ensure_ascii=False) + "\n"
            if os.environ.get("YCW_LOG_FORMAT") == "json"
            else _format_pretty(record)
        )
        sys.stderr.write(out)
        sys.stderr.flush()
    except Exception:
        pass


class ExecutionTrace:
    """Tracks real-time step-by-step execution flow and exact step durations on stderr."""

    def __init__(
        self,
        component: str,
        *,
        system: str = "PY-AIRuntime",
        request_id: str | None = None,
        correlation_id: str | None = None,
    ) -> None:
        self._component = component
        self._system = system
        self._request_id = request_id
        self._correlation_id = correlation_id
        self._start = time.perf_counter()
        self._last = self._start
        self._step_idx = 0
        self.step_timings: dict[str, int | float] = {}

    def elapsed_ms(self) -> int | float:
        return _round_ms((time.perf_counter() - self._start) * 1000.0)

    def mark(self) -> float:
        self._last = time.perf_counter()
        return self._last

    def step(
        self,
        name: str,
        *,
        event: str = "flow_step",
        level: str = "info",
        service: str | None = None,
        duration_ms: float | None = None,
        input_data: Any = None,
        output_data: Any = None,
        meta: dict[str, Any] | None = None,
    ) -> int | float:
        now = time.perf_counter()
        step_ms = (
            _round_ms(duration_ms)
            if duration_ms is not None
            else _round_ms((now - self._last) * 1000.0)
        )
        self._last = now
        self._step_idx += 1
        self.step_timings[name] = step_ms

        log_stderr(
            level,
            self._component,
            event,
            system=self._system,
            service=service,
            step=f"{self._step_idx}.{name}",
            request_id=self._request_id,
            correlation_id=self._correlation_id,
            duration_ms=step_ms,
            elapsed_ms=_round_ms((now - self._start) * 1000.0),
            input_data=input_data,
            output_data=output_data,
            meta=meta,
        )
        return step_ms
