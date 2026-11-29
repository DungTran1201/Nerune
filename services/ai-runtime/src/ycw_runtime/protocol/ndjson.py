from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import os
import sys
import threading
from typing import Any, BinaryIO

try:
    import orjson as _orjson
except Exception:  # pragma: no cover - optional fast serializer
    _orjson = None  # type: ignore

from .models import PROTOCOL_VERSION, MessageType, ProtocolEnvelope


class NdjsonTransport:
    """
    Thread-safe, Windows-compatible async NDJSON reader/writer over binary stdin/stdout streams.
    Uses a daemon line-reader thread for stdin so Windows pipes never block the asyncio event loop.
    """

    def __init__(
        self,
        in_stream: BinaryIO | None = None,
        out_stream: BinaryIO | None = None,
    ) -> None:
        self._in = in_stream or sys.stdin.buffer
        self._out = out_stream or sys.stdout.buffer
        self._write_lock = asyncio.Lock()
        self._closed = False

    async def write_frame(self, envelope: ProtocolEnvelope) -> None:
        payload = envelope.model_dump(mode="json")
        if _orjson is not None:
            line = _orjson.dumps(payload) + b"\n"
        else:
            line = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
        async with self._write_lock:
            if self._closed:
                return
            self._out.write(line)
            self._out.flush()

    async def emit(
        self,
        msg_type: MessageType,
        request_id: str,
        correlation_id: str,
        payload: dict[str, Any] | None = None,
    ) -> None:
        env = ProtocolEnvelope(
            protocolVersion=PROTOCOL_VERSION,
            type=msg_type,
            requestId=request_id,
            correlationId=correlation_id,
            timestamp=datetime.now(timezone.utc).isoformat(),
            payload=payload or {},
        )
        await self.write_frame(env)

    async def iter_lines(self, max_line_bytes: int = 16 * 1024 * 1024):
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[bytes | None] = asyncio.Queue(maxsize=256)

        def _reader_thread() -> None:
            fd: int | None = None
            try:
                fd = self._in.fileno()
            except Exception:
                fd = None

            buf = bytearray()
            try:
                while not self._closed:
                    if fd is not None:
                        chunk = os.read(fd, 8192)
                        if not chunk:
                            if buf:
                                loop.call_soon_threadsafe(
                                    queue.put_nowait, bytes(buf)
                                )
                            loop.call_soon_threadsafe(queue.put_nowait, None)
                            break
                        buf.extend(chunk)
                        while True:
                            nl = buf.find(b"\n")
                            if nl == -1:
                                break
                            line = bytes(buf[: nl + 1])
                            del buf[: nl + 1]
                            loop.call_soon_threadsafe(queue.put_nowait, line)
                    else:
                        raw = self._in.readline(max_line_bytes + 1)
                        if not raw:
                            loop.call_soon_threadsafe(queue.put_nowait, None)
                            break
                        loop.call_soon_threadsafe(queue.put_nowait, raw)
            except Exception:
                try:
                    loop.call_soon_threadsafe(queue.put_nowait, None)
                except Exception:
                    pass

        thread = threading.Thread(
            target=_reader_thread, name="ycw-ndjson-stdin", daemon=True
        )
        thread.start()

        while True:
            raw = await queue.get()
            if raw is None:
                break
            text = raw.decode("utf-8", errors="replace").strip()
            if not text:
                continue
            yield text

    def close(self) -> None:
        self._closed = True
