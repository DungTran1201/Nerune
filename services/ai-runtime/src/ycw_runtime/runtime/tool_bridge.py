from __future__ import annotations

import asyncio

from ..protocol.models import (
    StructuredToolCall,
    ToolCallRequestPayload,
    ToolCallResultPayload,
    ToolError,
)
from ..protocol.ndjson import NdjsonTransport


class ToolBridge:
    """
    Correlates mid-turn `tool_call_request` frames sent from Python to TypeScript
    with async `tool_call_result` responses returned by TypeScript's ToolExecutor.
    """

    def __init__(self, transport: NdjsonTransport) -> None:
        self._transport = transport
        self._pending: dict[tuple[str, str], asyncio.Future[ToolCallResultPayload]] = {}

    async def request_tool_execution(
        self,
        *,
        request_id: str,
        correlation_id: str,
        call: StructuredToolCall,
        confirmed: bool,
        timeout_sec: float = 35.0,
    ) -> ToolCallResultPayload:
        loop = asyncio.get_running_loop()
        key = (request_id, call.callId)
        fut: asyncio.Future[ToolCallResultPayload] = loop.create_future()
        self._pending[key] = fut

        req_payload = ToolCallRequestPayload(
            callId=call.callId,
            toolNameOrId=call.name,
            arguments=call.arguments,
            confirmed=confirmed,
        )

        try:
            await self._transport.emit(
                "tool_call_request",
                request_id,
                correlation_id,
                req_payload.model_dump(mode="json"),
            )
            return await asyncio.wait_for(fut, timeout=timeout_sec)
        except asyncio.TimeoutError:
            return ToolCallResultPayload(
                callId=call.callId,
                toolId=call.name,
                success=False,
                error=ToolError(
                    code="execution_timeout",
                    message="Timed out waiting for TypeScript ToolExecutor result",
                ),
                executionTimeMs=round(timeout_sec * 1000.0, 2),
            )
        finally:
            self._pending.pop(key, None)

    def resolve_tool_result(
        self, request_id: str, payload: ToolCallResultPayload
    ) -> bool:
        fut = self._pending.get((request_id, payload.callId))
        if fut is None or fut.done():
            return False
        fut.set_result(payload)
        return True

    def cancel_for_request(self, request_id: str) -> None:
        for (req_id, _call_id), fut in list(self._pending.items()):
            if req_id == request_id and not fut.done():
                fut.cancel()
