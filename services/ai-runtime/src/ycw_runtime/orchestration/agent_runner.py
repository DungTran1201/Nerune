from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import json
import time
from typing import TYPE_CHECKING, Any, TypedDict
import uuid

import httpx

from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    BaseMessage,
    ToolMessage,
)
from langchain_core.runnables import Runnable, RunnableConfig
from langgraph.graph import END, START, StateGraph
from tenacity import (
    AsyncRetrying,
    retry_if_exception,
    stop_after_attempt,
    wait_exponential,
)

from ..logging_setup import ExecutionTrace, log_stderr
from ..memory.retriever import MemoryRetriever
from ..protocol.models import (
    ChatMessageItem,
    ChatRequestPayload,
    StructuredToolCall,
    TokenUsage,
    ToolCallResultPayload,
)
from ..protocol.ndjson import NdjsonTransport
from ..providers.base import ProviderError
from ..providers.gemini import map_gemini_exception
from ..providers.router import ProviderRouter
from .context import (
    compose_system_prompt,
    extract_tool_calls_from_ai_message,
    extract_visible_text,
    to_langchain_messages,
)
from .langchain_adapter import YcwProviderChatModel

if TYPE_CHECKING:
    from ..runtime.tool_bridge import ToolBridge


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
    def _sum_opt(a: int | None, b: int | None) -> int | None:
        if a is None and b is None:
            return None
        return (a or 0) + (b or 0)

    return TokenUsage(
        promptTokens=(acc.promptTokens or 0) + (nxt.promptTokens or 0),
        completionTokens=(acc.completionTokens or 0)
        + (nxt.completionTokens or 0),
        totalTokens=(acc.totalTokens or 0) + (nxt.totalTokens or 0),
        cachedPromptTokens=_sum_opt(acc.cachedPromptTokens, nxt.cachedPromptTokens),
        cacheReadInputTokens=_sum_opt(
            acc.cacheReadInputTokens, nxt.cacheReadInputTokens
        ),
        cacheCreationInputTokens=_sum_opt(
            acc.cacheCreationInputTokens, nxt.cacheCreationInputTokens
        ),
    )


def _normalize_ai_message_tool_ids(ai_msg: AIMessage) -> AIMessage:
    """
    Ensure every tool_call dict inside AIMessage has a non-empty `id` matching
    downstream `ToolMessage.tool_call_id`, preventing Gemini/OpenAI tool-turn mismatches.
    """
    raw_calls = list(ai_msg.tool_calls or [])
    if not raw_calls:
        return ai_msg

    mutated = False
    normalized_calls: list[dict[str, Any]] = []
    for idx, tc in enumerate(raw_calls):
        tc_copy = dict(tc)
        if not tc_copy.get("id"):
            tc_copy["id"] = f"call_{idx}_{uuid.uuid4().hex[:8]}"
            mutated = True
        normalized_calls.append(tc_copy)

    if not mutated:
        return ai_msg

    return AIMessage(
        content=ai_msg.content,
        tool_calls=normalized_calls,
        additional_kwargs=dict(ai_msg.additional_kwargs or {}),
        response_metadata=dict(ai_msg.response_metadata or {}),
        usage_metadata=ai_msg.usage_metadata,
        id=ai_msg.id,
    )


@dataclass
class _GraphRunContext:
    """Ephemeral per-turn runtime dependencies passed into the compiled LangGraph via config."""

    request_id: str
    correlation_id: str
    req: ChatRequestPayload
    model_runnable: Runnable[Any, Any]
    base_llm: Runnable[Any, Any] | None = None
    uses_native_lc_model: bool = False
    delta_seq: int = 0
    total_usage: TokenUsage | None = None
    tool_executions: list[dict[str, Any]] = field(default_factory=list)
    pending_confirmations: list[dict[str, Any]] = field(default_factory=list)
    cleanup_callbacks: list[Any] = field(default_factory=list)
    seen_recall_queries: set[str] = field(default_factory=set)
    recall_exhausted: bool = False
    streamed_text_parts: list[str] = field(default_factory=list)
    trace: ExecutionTrace | None = None
    first_token_logged: bool = False


class AgentGraphState(TypedDict):
    messages: list[BaseMessage]
    turn: int
    max_tool_turns: int
    pending_calls: list[dict[str, Any]]
    needs_confirmation: bool
    any_tool_succeeded: bool
    final_content: str
    final_model: str
    finish_reason: str


class AgentRunner:
    """
    LangGraph + LangChain multi-turn AI companion orchestrator:
    prepare_context (memory rank & prompt) -> call_model (LangChain ChatModel + streaming) ->
    route -> execute_tools (bidirectional TypeScript ToolExecutor mediation) -> finalize.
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
        self._graph = self._compile_graph()

    def _compile_graph(self):
        workflow = StateGraph(AgentGraphState)
        workflow.add_node("prepare_context", self._node_prepare_context)
        workflow.add_node("call_model", self._node_call_model)
        workflow.add_node("execute_tools", self._node_execute_tools)
        workflow.add_node("finalize", self._node_finalize)

        workflow.add_edge(START, "prepare_context")
        workflow.add_edge("prepare_context", "call_model")
        workflow.add_conditional_edges(
            "call_model",
            self._route_after_model,
            {
                "execute_tools": "execute_tools",
                "finalize": "finalize",
            },
        )
        workflow.add_conditional_edges(
            "execute_tools",
            self._route_after_tools,
            {
                "call_model": "call_model",
                "finalize": "finalize",
            },
        )
        workflow.add_edge("finalize", END)
        return workflow.compile()

    async def _emit_delta(
        self,
        ctx: _GraphRunContext,
        text: str | None,
        usage: TokenUsage | None,
    ) -> None:
        if text:
            ctx.streamed_text_parts.append(text)
            if not ctx.first_token_logged and ctx.trace is not None:
                ctx.first_token_logged = True
                ctx.trace.step(
                    "first_token_streamed",
                    service=f"{ctx.req.provider.capitalize()}Stream",
                    duration_ms=ctx.trace.elapsed_ms(),
                    output_data={
                        "ttftMs": ctx.trace.elapsed_ms(),
                        "chunkChars": len(text),
                    },
                )
        if not ctx.req.stream:
            return
        if text:
            await self._transport.emit(
                "chat_delta",
                ctx.request_id,
                ctx.correlation_id,
                {"sequence": ctx.delta_seq, "kind": "text_delta", "text": text},
            )
            ctx.delta_seq += 1
        if usage:
            await self._transport.emit(
                "chat_delta",
                ctx.request_id,
                ctx.correlation_id,
                {
                    "sequence": ctx.delta_seq,
                    "kind": "usage_delta",
                    "usage": usage.model_dump(exclude_none=True),
                },
            )
            ctx.delta_seq += 1

    async def _node_prepare_context(
        self, state: AgentGraphState, config: RunnableConfig
    ) -> dict[str, Any]:
        ctx: _GraphRunContext = config["configurable"]["ctx"]
        req = ctx.req
        t0 = time.perf_counter()
        memory_summary: str | None = None
        mem_rank_ms = 0.0
        if (
            req.agent.memoryRetention
            and req.candidateMemories
            and "<memory_capsule" not in (req.systemPrompt or "")
        ):
            t_mem = time.perf_counter()
            ranked = await self._retriever.rank_and_compress(
                req.userMessage,
                req.candidateMemories,
                top_k=4,
                max_chars=2000,
            )
            mem_rank_ms = (time.perf_counter() - t_mem) * 1000.0
            memory_summary = ranked["compressedSummary"] or None

        system_prompt = compose_system_prompt(req, memory_summary=memory_summary)
        effective_history = list(req.history)
        user_text = (req.userMessage or "").strip()
        if user_text:
            last_msg = effective_history[-1] if effective_history else None
            has_user_msg = any(m.role == "user" for m in effective_history)
            if not has_user_msg or (
                last_msg is not None and last_msg.role == "assistant"
            ):
                effective_history.append(
                    ChatMessageItem(
                        role="user",
                        content=req.userMessage,
                        attachments=list(req.attachments or []),
                    )
                )
        lc_messages = to_langchain_messages(system_prompt, effective_history)
        if ctx.trace is not None:
            ctx.trace.step(
                "langgraph_prepare_context",
                service="LangGraph.prepare_context",
                duration_ms=(time.perf_counter() - t0) * 1000.0,
                output_data={
                    "messages": len(lc_messages),
                    "promptChars": len(system_prompt),
                    "candidateMemories": len(req.candidateMemories),
                    "memRankMs": round(mem_rank_ms),
                },
            )
        return {
            "messages": lc_messages,
            "turn": 0,
            "pending_calls": [],
        }

    async def _invoke_native_lc_runnable(
        self,
        ctx: _GraphRunContext,
        messages: list[BaseMessage],
        runnable_override: Runnable[Any, Any] | None = None,
    ) -> AIMessage:
        target_runnable = runnable_override or ctx.model_runnable
        emitted_text = False

        def _should_retry(exc: BaseException) -> bool:
            mapped = (
                map_gemini_exception(exc)
                if ctx.req.provider == "gemini"
                else exc
            )
            return (
                isinstance(mapped, ProviderError)
                and mapped.retryable
                and not emitted_text
                and mapped.http_status in (429, 500, 502, 503, 504)
            )

        try:
            async for attempt in AsyncRetrying(
                reraise=True,
                stop=stop_after_attempt(2),
                wait=wait_exponential(multiplier=0.2, min=0.2, max=0.8),
                retry=retry_if_exception(_should_retry),
            ):
                with attempt:
                    if ctx.req.stream:
                        merged: AIMessageChunk | None = None
                        streamed_parts: list[str] = []
                        async for chunk in target_runnable.astream(messages):
                            assert isinstance(chunk, AIMessageChunk)
                            merged = chunk if merged is None else merged + chunk
                            delta_text = chunk.text or extract_visible_text(
                                chunk.content
                            )
                            delta_usage: TokenUsage | None = None
                            if chunk.usage_metadata:
                                delta_usage = TokenUsage(
                                    promptTokens=chunk.usage_metadata.get(
                                        "input_tokens"
                                    ),
                                    completionTokens=chunk.usage_metadata.get(
                                        "output_tokens"
                                    ),
                                    totalTokens=chunk.usage_metadata.get(
                                        "total_tokens"
                                    ),
                                )
                            if delta_text:
                                emitted_text = True
                                streamed_parts.append(delta_text)
                            if delta_text or delta_usage is not None:
                                await self._emit_delta(
                                    ctx, delta_text or None, delta_usage
                                )
                        if merged is None:
                            return AIMessage(content="".join(streamed_parts))
                        merged_msg = AIMessage(
                            content=merged.content,
                            tool_calls=merged.tool_calls,
                            additional_kwargs=merged.additional_kwargs,
                            response_metadata=merged.response_metadata,
                            usage_metadata=merged.usage_metadata,
                        )
                        merged_visible = merged_msg.text or extract_visible_text(
                            merged_msg.content
                        )
                        if not merged_visible and streamed_parts:
                            merged_msg = AIMessage(
                                content="".join(streamed_parts),
                                tool_calls=merged.tool_calls,
                                additional_kwargs=merged.additional_kwargs,
                                response_metadata=merged.response_metadata,
                                usage_metadata=merged.usage_metadata,
                            )
                        return merged_msg
                    res = await target_runnable.ainvoke(messages)
                    assert isinstance(res, AIMessage)
                    return res
        except Exception as exc:
            if ctx.req.provider == "gemini":
                raise map_gemini_exception(exc) from exc
            raise

        raise AssertionError("unreachable")

    async def _node_call_model(
        self, state: AgentGraphState, config: RunnableConfig
    ) -> dict[str, Any]:
        ctx: _GraphRunContext = config["configurable"]["ctx"]
        call_started = time.perf_counter()
        turn_num = state["turn"] + 1

        if ctx.uses_native_lc_model:
            ai_msg = await self._invoke_native_lc_runnable(
                ctx, state["messages"]
            )
        else:
            ai_msg = await ctx.model_runnable.ainvoke(state["messages"])
            assert isinstance(ai_msg, AIMessage)

        ai_msg = _normalize_ai_message_tool_ids(ai_msg)
        text_content = ai_msg.text or extract_visible_text(ai_msg.content)

        raw_usage = ai_msg.additional_kwargs.get("usage_raw")
        if isinstance(raw_usage, dict):
            ctx.total_usage = _merge_usage(
                ctx.total_usage, TokenUsage.model_validate(raw_usage)
            )
        elif ai_msg.usage_metadata:
            ctx.total_usage = _merge_usage(
                ctx.total_usage,
                TokenUsage(
                    promptTokens=ai_msg.usage_metadata.get("input_tokens"),
                    completionTokens=ai_msg.usage_metadata.get("output_tokens"),
                    totalTokens=ai_msg.usage_metadata.get("total_tokens"),
                ),
            )

        structured_calls = extract_tool_calls_from_ai_message(ai_msg)
        pending_calls = [
            tc.model_dump(exclude_none=True) for tc in structured_calls
        ]

        # Post-tool turn safety: if model emitted empty text and no tool calls after
        # receiving tool output, retry once without tool bindings so a final reply is synthesized.
        if (
            state["turn"] > 0
            and not pending_calls
            and not text_content.strip()
            and not (state.get("final_content") or "").strip()
            and not ctx.streamed_text_parts
            and ctx.uses_native_lc_model
            and ctx.base_llm is not None
        ):
            fallback_msg = await self._invoke_native_lc_runnable(
                ctx, state["messages"], runnable_override=ctx.base_llm
            )
            text_content = fallback_msg.text or extract_visible_text(
                fallback_msg.content
            )
            ai_msg = fallback_msg

        if ctx.trace is not None:
            ctx.trace.step(
                f"langgraph_model_turn_{turn_num}",
                service=f"{ctx.req.provider.capitalize()}Model",
                duration_ms=(time.perf_counter() - call_started) * 1000.0,
                output_data={
                    "turn": turn_num,
                    "model": str(ai_msg.additional_kwargs.get("model") or state["final_model"]).removeprefix("models/"),
                    "toolCalls": len(pending_calls),
                    "chars": len(text_content),
                },
            )

        model_used = str(
            ai_msg.additional_kwargs.get("model") or state["final_model"]
        ).removeprefix("models/")
        raw_finish = ""
        if ai_msg.additional_kwargs.get("finish_reason"):
            raw_finish = str(ai_msg.additional_kwargs["finish_reason"])
        elif isinstance(ai_msg.response_metadata, dict) and ai_msg.response_metadata.get(
            "finish_reason"
        ):
            raw_finish = str(ai_msg.response_metadata["finish_reason"])

        streamed_joined = "".join(ctx.streamed_text_parts)
        accumulated_content = (
            streamed_joined
            if (ctx.req.stream and len(streamed_joined) > len(text_content))
            else (text_content if text_content.strip() else (state.get("final_content") or streamed_joined))
        )

        if not pending_calls:
            finish_reason = (
                "length" if raw_finish.lower() in ("max_tokens", "length") else "stop"
            )
            return {
                "final_content": accumulated_content,
                "final_model": model_used,
                "finish_reason": finish_reason,
                "pending_calls": [],
            }

        if state["turn"] >= state["max_tool_turns"]:
            return {
                "final_content": accumulated_content,
                "final_model": model_used,
                "finish_reason": "max_tool_turns",
                "pending_calls": [],
            }

        return {
            "messages": [*state["messages"], ai_msg],
            "final_content": accumulated_content,
            "final_model": model_used,
            "pending_calls": pending_calls,
        }

    def _route_after_model(self, state: AgentGraphState) -> str:
        if state["pending_calls"]:
            return "execute_tools"
        return "finalize"

    async def _node_execute_tools(
        self, state: AgentGraphState, config: RunnableConfig
    ) -> dict[str, Any]:
        ctx: _GraphRunContext = config["configurable"]["ctx"]
        req = ctx.req
        tools_started = time.perf_counter()
        confirmed_ids = set(req.confirmedToolCallIds)
        messages = list(state["messages"])
        needs_confirmation = False
        any_succeeded = False

        for raw_call in state["pending_calls"]:
            call = StructuredToolCall.model_validate(raw_call)
            if req.stream:
                await self._transport.emit(
                    "chat_delta",
                    ctx.request_id,
                    ctx.correlation_id,
                    {
                        "sequence": ctx.delta_seq,
                        "kind": "tool_status",
                        "toolCallId": call.callId,
                        "toolName": call.name,
                        "toolStatus": "executing",
                    },
                )
                ctx.delta_seq += 1

            # Short-circuit repeated memory_recall loops if already exhausted or same query
            is_recall_tool = call.name in ("memory_recall", "tool_memory_recall")
            recall_q = str(call.arguments.get("query", "")).strip().lower()
            if is_recall_tool and (
                ctx.recall_exhausted or (recall_q and recall_q in ctx.seen_recall_queries)
            ):
                cached_note = {
                    "query": call.arguments.get("query", ""),
                    "count": 0,
                    "exhausted": True,
                    "memories": [],
                    "note": (
                        "Memory search has already returned all matching & core vault entries for this turn. "
                        "Do not call memory_recall again; reply directly to the user based on retrieved entries or explain honestly if nothing was stored yet."
                    ),
                }
                any_succeeded = True
                messages.append(
                    ToolMessage(
                        tool_call_id=call.callId,
                        name=call.name,
                        content=json.dumps(cached_note),
                    )
                )
                continue

            if is_recall_tool and recall_q:
                ctx.seen_recall_queries.add(recall_q)

            # Delegate tool authorization, schema validation, and execution strictly to TypeScript
            tool_result: ToolCallResultPayload = (
                await self._tool_bridge.request_tool_execution(
                    request_id=ctx.request_id,
                    correlation_id=ctx.correlation_id,
                    call=call,
                    confirmed=call.callId in confirmed_ids,
                    timeout_sec=self._tool_wait_timeout_sec,
                )
            )
            if (
                is_recall_tool
                and tool_result.success
                and isinstance(tool_result.result, dict)
                and tool_result.result.get("exhausted") is True
            ):
                ctx.recall_exhausted = True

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
            ctx.tool_executions.append(summary_entry)

            if tool_result.success:
                any_succeeded = True
                if req.stream:
                    await self._transport.emit(
                        "chat_delta",
                        ctx.request_id,
                        ctx.correlation_id,
                        {
                            "sequence": ctx.delta_seq,
                            "kind": "tool_status",
                            "toolCallId": call.callId,
                            "toolName": call.name,
                            "toolStatus": "completed",
                        },
                    )
                    ctx.delta_seq += 1

                messages.append(
                    ToolMessage(
                        tool_call_id=call.callId,
                        name=call.name,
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
                        ctx.request_id,
                        ctx.correlation_id,
                        {
                            "sequence": ctx.delta_seq,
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
                    ctx.delta_seq += 1

                if is_confirm:
                    needs_confirmation = True
                    ctx.pending_confirmations.append(
                        {
                            "callId": call.callId,
                            "toolId": tool_result.toolId,
                            "toolName": call.name,
                            "args": call.arguments,
                            "reason": err_msg,
                        }
                    )
                else:
                    messages.append(
                        ToolMessage(
                            tool_call_id=call.callId,
                            name=call.name,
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

        updates: dict[str, Any] = {
            "messages": messages,
            "turn": state["turn"] + 1,
            "pending_calls": [],
            "needs_confirmation": needs_confirmation,
            "any_tool_succeeded": any_succeeded,
        }
        if needs_confirmation and not any_succeeded:
            names = ", ".join(p["toolName"] for p in ctx.pending_confirmations)
            updates["finish_reason"] = "tool_confirmation_required"
            updates["final_content"] = (
                state["final_content"]
                or f"Action requires your confirmation before running: {names}."
            )

        if ctx.trace is not None:
            ctx.trace.step(
                f"langgraph_execute_tools_{state['turn'] + 1}",
                service="ToolBridge",
                duration_ms=(time.perf_counter() - tools_started) * 1000.0,
                output_data={
                    "calls": len(state["pending_calls"]),
                    "succeeded": any_succeeded,
                    "needsConfirmation": needs_confirmation,
                },
            )

        return updates

    def _route_after_tools(self, state: AgentGraphState) -> str:
        if state["needs_confirmation"] and not state["any_tool_succeeded"]:
            return "finalize"
        return "call_model"

    async def _node_finalize(
        self, state: AgentGraphState, config: RunnableConfig
    ) -> dict[str, Any]:
        return {}

    async def run_chat(
        self,
        request_id: str,
        correlation_id: str,
        req: ChatRequestPayload,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        adapter = self._router.get(req.provider)
        service_name = f"{req.provider.capitalize()}LangChainAdapter"
        trace = ExecutionTrace(
            "AgentRunner",
            system="PY-AIRuntime",
            request_id=request_id,
            correlation_id=correlation_id,
        )

        log_stderr(
            "info",
            "AgentRunner",
            "langgraph_chat_started",
            system="PY-AIRuntime",
            service=service_name,
            request_id=request_id,
            correlation_id=correlation_id,
            input_data={
                "provider": req.provider,
                "model": req.model,
                "stream": req.stream,
                "turns": len(req.history),
                "tools": len(req.tools),
                "attachments": len(req.attachments),
            },
        )

        ctx: _GraphRunContext | None = None
        cleanup_callbacks: list[Any] = []
        try:
            create_native = getattr(adapter, "create_chat_model", None)
            base_llm: Runnable[Any, Any] | None = None
            if callable(create_native):
                llm, bound_runnable = create_native(
                    api_key=req.apiKey,
                    model=req.model,
                    temperature=req.temperature,
                    max_tokens=req.maxTokens,
                    top_p=req.topP,
                    top_k=req.topK,
                    timeout_sec=max(1.0, req.timeoutMs / 1000.0),
                    base_url=req.baseUrl,
                    streaming=req.stream,
                    client=self._router.client,
                    tools=req.tools,
                )
                base_llm = llm

                async def _close_native() -> None:
                    try:
                        if getattr(llm, "client", None) is not None:
                            await llm.client.aio.aclose()
                            llm.client.close()
                    except Exception:
                        pass

                cleanup_callbacks.append(_close_native)
                uses_native = True
            else:
                # Non-Gemini providers not yet migrated to dedicated LangChain integration packages
                async def _stream_cb(
                    text: str | None, usage: TokenUsage | None
                ) -> None:
                    assert ctx is not None
                    await self._emit_delta(ctx, text, usage)

                ycw_model = YcwProviderChatModel(
                    adapter=adapter,
                    client=self._router.client,
                    api_key=req.apiKey,
                    model_name=req.model,
                    provider_name=req.provider,
                    tools=req.tools,
                    temperature=req.temperature,
                    max_tokens=req.maxTokens,
                    top_p=req.topP,
                    top_k=req.topK,
                    presence_penalty=req.presencePenalty,
                    frequency_penalty=req.frequencyPenalty,
                    repeat_penalty=req.repeatPenalty,
                    context_length=req.contextLength,
                    max_local_threads=req.maxLocalThreads,
                    stable_prompt_prefix=req.stablePromptPrefix,
                    model_path=req.modelPath,
                    timeout_sec=max(1.0, req.timeoutMs / 1000.0),
                    base_url=req.baseUrl,
                    streaming_enabled=req.stream,
                    request_id=request_id,
                    correlation_id=correlation_id,
                    on_delta=_stream_cb if req.stream else None,
                )

                async def _close_ycw() -> None:
                    ycw_model.clear_credentials()

                cleanup_callbacks.append(_close_ycw)
                bound_runnable = ycw_model
                uses_native = False

            ctx = _GraphRunContext(
                request_id=request_id,
                correlation_id=correlation_id,
                req=req,
                model_runnable=bound_runnable,
                base_llm=base_llm,
                uses_native_lc_model=uses_native,
                cleanup_callbacks=cleanup_callbacks,
                trace=trace,
            )

            initial_state: AgentGraphState = {
                "messages": [],
                "turn": 0,
                "max_tool_turns": req.maxToolTurns,
                "pending_calls": [],
                "needs_confirmation": False,
                "any_tool_succeeded": False,
                "final_content": "",
                "final_model": req.model,
                "finish_reason": "stop",
            }
            final_state = await self._graph.ainvoke(
                initial_state,
                config={"configurable": {"ctx": ctx}},
            )

            latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
            out: dict[str, Any] = {
                "content": final_state["final_content"],
                "model": final_state["final_model"],
                "finishReason": final_state["finish_reason"],
                "toolExecutions": ctx.tool_executions,
                "pendingConfirmations": ctx.pending_confirmations,
                "latencyMs": latency_ms,
            }
            if ctx.total_usage is not None:
                out["usage"] = ctx.total_usage.model_dump(exclude_none=True)

            log_stderr(
                "info",
                "AgentRunner",
                "langgraph_chat_completed",
                system="PY-AIRuntime",
                service=service_name,
                request_id=request_id,
                correlation_id=correlation_id,
                duration_ms=latency_ms,
                elapsed_ms=trace.elapsed_ms(),
                output_data={
                    "model": final_state["final_model"],
                    "finish": final_state["finish_reason"],
                    "chars": len(final_state["final_content"]),
                    "tools": len(ctx.tool_executions),
                },
                meta={"stepsMs": trace.step_timings},
            )
            return out
        except ProviderError as exc:
            log_stderr(
                "warn",
                "AgentRunner",
                "langgraph_chat_failed",
                system="PY-AIRuntime",
                service=service_name,
                request_id=request_id,
                correlation_id=correlation_id,
                duration_ms=(time.perf_counter() - started) * 1000.0,
                input_data={"provider": req.provider, "model": req.model},
                output_data={
                    "code": exc.code,
                    "httpStatus": exc.http_status,
                    "errorMessage": exc.message,
                },
            )
            raise
        except (asyncio.TimeoutError, TimeoutError, httpx.TimeoutException) as exc:
            raise ProviderError(
                "provider_timeout",
                "The AI model provider request timed out",
                http_status=504,
                retryable=False,
            ) from exc
        finally:
            for cb in cleanup_callbacks:
                try:
                    await cb()
                except Exception:
                    pass
