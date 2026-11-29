from __future__ import annotations

import asyncio
import json
import re
import time
from typing import TYPE_CHECKING, Any

from ..memory.retriever import MemoryRetriever
from ..protocol.models import (
    ChatMessageItem,
    ChatRequestPayload,
    StructuredToolCall,
    TokenUsage,
    ToolCallResultPayload,
)
from ..protocol.ndjson import NdjsonTransport
from ..providers.base import ProviderChatRequest, ProviderError
from ..providers.router import ProviderRouter
from .context import compose_system_prompt

if TYPE_CHECKING:
    from ..runtime.tool_bridge import ToolBridge

_LEGACY_TOOL_RE = re.compile(r"```tool_call\s*(\{[\s\S]*?\})\s*```")


def _merge_usage(
    acc: TokenUsage | None, nxt: TokenUsage | None
) -> TokenUsage | None:
    if nxt is None:
        return acc
    if acc is None:
        return TokenUsage(
            promptTokens=nxt.promptTokens,
            completionTokens=nxt.completionTokens,
            totalTokens=nxt.totalTokens,
        )
    return TokenUsage(
        promptTokens=(acc.promptTokens or 0) + (nxt.promptTokens or 0),
        completionTokens=(acc.completionTokens or 0)
        + (nxt.completionTokens or 0),
        totalTokens=(acc.totalTokens or 0) + (nxt.totalTokens or 0),
    )


def _extract_legacy_markdown_tool(content: str) -> StructuredToolCall | None:
    match = _LEGACY_TOOL_RE.search(content)
    if not match:
        return None
    try:
        parsed = json.loads(match.group(1))
        tool_name = str(parsed.get("tool") or "").strip()
        if not tool_name:
            return None
        args = parsed.get("args")
        return StructuredToolCall(
            callId=f"legacy_call_{int(time.time() * 1000)}",
            name=tool_name,
            arguments=args if isinstance(args, dict) else {},
        )
    except Exception:
        return None


class AgentRunner:
    """
    Executes multi-turn AI companion workflows:
    memory ranking/compression -> prompt composition -> streaming provider call ->
    bidirectional TypeScript ToolExecutor loop -> normalized completion.
    """

    def __init__(
        self,
        router: ProviderRouter,
        transport: NdjsonTransport,
        tool_bridge: ToolBridge,
        memory_retriever: MemoryRetriever | None = None,
        tool_wait_timeout_sec: float = 35.0,
    ) -> None:
        self._router = router
        self._transport = transport
        self._tool_bridge = tool_bridge
        self._retriever = memory_retriever or MemoryRetriever()
        self._tool_wait_timeout_sec = tool_wait_timeout_sec

    async def run_chat(
        self,
        request_id: str,
        correlation_id: str,
        req: ChatRequestPayload,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        api_key = req.apiKey
        adapter = self._router.get(req.provider)

        memory_summary: str | None = None
        if req.agent.memoryRetention and req.candidateMemories:
            ranked = await self._retriever.rank_and_compress(
                req.userMessage,
                req.candidateMemories,
                top_k=4,
                max_chars=2000,
            )
            memory_summary = ranked["compressedSummary"] or None

        system_prompt = compose_system_prompt(req, memory_summary=memory_summary)
        conversation: list[ChatMessageItem] = list(req.history)
        confirmed_ids = set(req.confirmedToolCallIds)

        delta_seq = 0
        total_usage: TokenUsage | None = None
        final_content = ""
        final_model = req.model
        finish_reason = "stop"
        tool_executions: list[dict[str, Any]] = []
        pending_confirmations: list[dict[str, Any]] = []

        async def _emit_delta(
            text: str | None, usage: TokenUsage | None
        ) -> None:
            nonlocal delta_seq
            if not req.stream:
                return
            if text:
                await self._transport.emit(
                    "chat_delta",
                    request_id,
                    correlation_id,
                    {"sequence": delta_seq, "kind": "text_delta", "text": text},
                )
                delta_seq += 1
            if usage:
                await self._transport.emit(
                    "chat_delta",
                    request_id,
                    correlation_id,
                    {
                        "sequence": delta_seq,
                        "kind": "usage_delta",
                        "usage": usage.model_dump(exclude_none=True),
                    },
                )
                delta_seq += 1

        try:
            for turn in range(req.maxToolTurns + 1):
                provider_req = ProviderChatRequest(
                    model=req.model,
                    messages=conversation,
                    system_prompt=system_prompt,
                    tools=req.tools,
                    temperature=req.temperature,
                    max_tokens=req.maxTokens,
                    timeout_sec=max(1.0, req.timeoutMs / 1000.0),
                    base_url=req.baseUrl,
                )

                response = await adapter.generate_chat(
                    self._router.client,
                    api_key,
                    provider_req,
                    stream=req.stream,
                    on_delta=_emit_delta if req.stream else None,
                )

                final_model = response.model or req.model
                total_usage = _merge_usage(total_usage, response.usage)

                requested_calls = list(response.tool_calls)
                used_legacy_fallback = False
                if not requested_calls and response.content:
                    legacy_call = _extract_legacy_markdown_tool(response.content)
                    if legacy_call is not None:
                        requested_calls = [legacy_call]
                        used_legacy_fallback = True

                if not requested_calls:
                    final_content = response.content
                    if response.finish_reason in ("max_tokens", "length"):
                        finish_reason = "length"
                    else:
                        finish_reason = "stop"
                    break

                if turn >= req.maxToolTurns:
                    final_content = response.content
                    finish_reason = "max_tool_turns"
                    break

                conversation.append(
                    ChatMessageItem(
                        role="assistant",
                        content=response.content,
                        toolCalls=None if used_legacy_fallback else requested_calls,
                    )
                )

                needs_confirmation = False
                any_succeeded = False

                for call in requested_calls:
                    if req.stream:
                        await self._transport.emit(
                            "chat_delta",
                            request_id,
                            correlation_id,
                            {
                                "sequence": delta_seq,
                                "kind": "tool_status",
                                "toolCallId": call.callId,
                                "toolName": call.name,
                                "toolStatus": "executing",
                            },
                        )
                        delta_seq += 1

                    # Delegate tool authorization, schema check, and execution strictly to TypeScript
                    tool_result: ToolCallResultPayload = (
                        await self._tool_bridge.request_tool_execution(
                            request_id=request_id,
                            correlation_id=correlation_id,
                            call=call,
                            confirmed=call.callId in confirmed_ids,
                            timeout_sec=self._tool_wait_timeout_sec,
                        )
                    )

                    summary_entry: dict[str, Any] = {
                        "callId": call.callId,
                        "toolId": tool_result.toolId,
                        "toolName": call.name,
                        "args": call.arguments,
                        "success": tool_result.success,
                    }
                    if tool_result.result is not None:
                        summary_entry["result"] = tool_result.result
                    if tool_result.error is not None:
                        summary_entry["error"] = tool_result.error.model_dump()
                    tool_executions.append(summary_entry)

                    if tool_result.success:
                        any_succeeded = True
                        if req.stream:
                            await self._transport.emit(
                                "chat_delta",
                                request_id,
                                correlation_id,
                                {
                                    "sequence": delta_seq,
                                    "kind": "tool_status",
                                    "toolCallId": call.callId,
                                    "toolName": call.name,
                                    "toolStatus": "completed",
                                },
                            )
                            delta_seq += 1

                        if used_legacy_fallback:
                            conversation.append(
                                ChatMessageItem(
                                    role="user",
                                    content=f"[Tool Execution Result for {call.name}]:\n{json.dumps(tool_result.result)}",
                                )
                            )
                        else:
                            conversation.append(
                                ChatMessageItem(
                                    role="tool",
                                    toolCallId=call.callId,
                                    toolName=call.name,
                                    content=json.dumps(
                                        tool_result.result
                                        if tool_result.result is not None
                                        else {}
                                    ),
                                )
                            )
                    else:
                        err_code = (
                            tool_result.error.code
                            if tool_result.error
                            else "execution_failed"
                        )
                        err_msg = (
                            tool_result.error.message
                            if tool_result.error
                            else "Tool execution halted"
                        )
                        is_confirm = err_code == "confirmation_required"
                        if req.stream:
                            await self._transport.emit(
                                "chat_delta",
                                request_id,
                                correlation_id,
                                {
                                    "sequence": delta_seq,
                                    "kind": "tool_status",
                                    "toolCallId": call.callId,
                                    "toolName": call.name,
                                    "toolStatus": (
                                        "confirmation_required"
                                        if is_confirm
                                        else "failed"
                                    ),
                                },
                            )
                            delta_seq += 1

                        if is_confirm:
                            needs_confirmation = True
                            pending_confirmations.append(
                                {
                                    "callId": call.callId,
                                    "toolId": tool_result.toolId,
                                    "toolName": call.name,
                                    "args": call.arguments,
                                    "reason": err_msg,
                                }
                            )
                        elif not used_legacy_fallback:
                            conversation.append(
                                ChatMessageItem(
                                    role="tool",
                                    toolCallId=call.callId,
                                    toolName=call.name,
                                    content=json.dumps(
                                        {
                                            "error": {
                                                "code": err_code,
                                                "message": err_msg,
                                            }
                                        }
                                    ),
                                )
                            )

                if needs_confirmation and not any_succeeded:
                    finish_reason = "tool_confirmation_required"
                    names = ", ".join(
                        p["toolName"] for p in pending_confirmations
                    )
                    final_content = (
                        response.content
                        or f"Action requires your confirmation before running: {names}."
                    )
                    break

                if used_legacy_fallback and not any_succeeded:
                    first_err = (
                        tool_executions[0].get("error", {}).get("message")
                        if tool_executions
                        else None
                    )
                    final_content = f"{response.content}\n\n[Tool Notice: {first_err or 'Tool execution halted'}]"
                    finish_reason = "stop"
                    break

            latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
            out: dict[str, Any] = {
                "content": final_content,
                "model": final_model,
                "finishReason": finish_reason,
                "toolExecutions": tool_executions,
                "pendingConfirmations": pending_confirmations,
                "latencyMs": latency_ms,
            }
            if total_usage is not None:
                out["usage"] = total_usage.model_dump(exclude_none=True)
            return out
        except asyncio.TimeoutError as exc:
            raise ProviderError(
                "provider_timeout",
                "The AI model provider request timed out",
                http_status=504,
                retryable=True,
            ) from exc
        finally:
            # Drop ephemeral credential reference from local frame immediately
            api_key = ""
            del api_key
