import asyncio
import json

from ycw_runtime.memory.retriever import MemoryRetriever
from ycw_runtime.orchestration.agent_runner import AgentRunner
from ycw_runtime.protocol.models import (
    AgentSpec,
    CandidateMemory,
    ChatMessageItem,
    ChatRequestPayload,
    StructuredToolCall,
    TokenUsage,
    ToolCallResultPayload,
    ToolError,
    ToolSpec,
)
from ycw_runtime.protocol.ndjson import NdjsonTransport
from ycw_runtime.providers.base import ProviderAdapter, ProviderChatRequest, ProviderChatResponse
from ycw_runtime.providers.router import ProviderRouter
from ycw_runtime.runtime.tool_bridge import ToolBridge


class RecordingTransport(NdjsonTransport):
    def __init__(self) -> None:
        self.emitted: list[dict] = []

    async def write_frame(self, envelope) -> None:
        self.emitted.append(envelope.model_dump(mode="json"))


class TwoTurnToolAdapter(ProviderAdapter):
    provider = "gemini"

    def __init__(self) -> None:
        self.turn = 0
        self.captured_requests: list[ProviderChatRequest] = []

    async def test_connection(self, client, api_key, *, base_url=None, timeout_sec=15.0):
        return {"success": True, "availableModels": ["gemini-2.5-flash"]}

    async def generate_chat(
        self, client, api_key, request, *, stream=True, on_delta=None
    ) -> ProviderChatResponse:
        self.captured_requests.append(request)
        self.turn += 1
        if self.turn == 1:
            return ProviderChatResponse(
                content="",
                model=request.model,
                tool_calls=[
                    StructuredToolCall(
                        callId="call_expr_1",
                        name="avatar_expression",
                        arguments={"expression": "happy"},
                        thoughtSignature="sig_langgraph_roundtrip",
                    )
                ],
                usage=TokenUsage(promptTokens=10, completionTokens=5, totalTokens=15),
            )
        if on_delta and stream:
            await on_delta("Expression updated!", None)
        return ProviderChatResponse(
            content="Expression updated!",
            model=request.model,
            finish_reason="stop",
            usage=TokenUsage(promptTokens=20, completionTokens=5, totalTokens=25),
        )


def test_memory_hybrid_ranking_and_compression():
    async def run():
        retriever = MemoryRetriever()
        cands = [
            CandidateMemory(
                id="m1",
                category="preference",
                content="User loves dark roast espresso coffee every morning",
                confidence=0.95,
            ),
            CandidateMemory(
                id="m2",
                category="fact",
                content="User plays classical piano on weekends",
                confidence=0.8,
            ),
            CandidateMemory(
                id="m3",
                category="habit",
                content="User prefers minimal desktop notifications during focus sessions",
                confidence=0.9,
            ),
        ]
        res = await retriever.rank_and_compress(
            "What coffee do I drink?", cands, top_k=2, max_chars=120
        )
        assert res["strategy"] == "hybrid"
        assert len(res["items"]) >= 1
        assert res["items"][0]["id"] == "m1"
        assert len(res["compressedSummary"]) <= 120

    asyncio.run(run())


def test_agent_runner_tool_loop_with_typescript_confirmation():
    async def run():
        transport = RecordingTransport()
        tool_bridge = ToolBridge(transport)
        adapter = TwoTurnToolAdapter()
        router = ProviderRouter(adapters=[adapter])
        runner = AgentRunner(router, transport, tool_bridge)

        async def simulate_ts_tool_handler():
            while not any(m["type"] == "tool_call_request" for m in transport.emitted):
                await asyncio.sleep(0.005)
            tool_req = next(
                m for m in transport.emitted if m["type"] == "tool_call_request"
            )
            tool_bridge.resolve_tool_result(
                tool_req["requestId"],
                ToolCallResultPayload(
                    callId=tool_req["payload"]["callId"],
                    toolId="tool_stage_expression",
                    success=True,
                    result={"applied": True, "expression": "happy"},
                    executionTimeMs=1.5,
                ),
            )

        req_payload = ChatRequestPayload(
            provider="gemini",
            model="gemini-2.5-flash",
            apiKey="AIzaSyDummyKeyNeverSaved123",
            userMessage="Please smile about my coffee",
            history=[ChatMessageItem(role="user", content="Please smile about my coffee")],
            agent=AgentSpec(id="a1", name="Aiko"),
            candidateMemories=[
                CandidateMemory(
                    id="m1",
                    category="preference",
                    content="User loves espresso coffee",
                    confidence=0.9,
                )
            ],
            tools=[ToolSpec(id="tool_stage_expression", name="avatar_expression")],
            stream=True,
        )

        responder = asyncio.create_task(simulate_ts_tool_handler())
        out = await runner.run_chat("req-loop-1", "corr-loop-1", req_payload)
        await responder
        await router.aclose()

        assert out["finishReason"] == "stop"
        assert out["content"] == "Expression updated!"
        assert out["usage"]["totalTokens"] == 40
        assert len(out["toolExecutions"]) == 1
        assert out["toolExecutions"][0]["success"] is True
        assert "espresso coffee" in adapter.captured_requests[0].system_prompt
        # Verify LangGraph + LangChain round-trip preserved Gemini thoughtSignature on Turn 2
        turn2_assistant = next(
            m for m in adapter.captured_requests[1].messages if m.role == "assistant"
        )
        assert turn2_assistant.toolCalls[0].thoughtSignature == "sig_langgraph_roundtrip"

        # Now verify confirmation_required pauses cleanly instead of forcing execution
        transport2 = RecordingTransport()
        bridge2 = ToolBridge(transport2)
        adapter2 = TwoTurnToolAdapter()
        router2 = ProviderRouter(adapters=[adapter2])
        runner2 = AgentRunner(router2, transport2, bridge2)

        async def reject_unconfirmed():
            while not any(m["type"] == "tool_call_request" for m in transport2.emitted):
                await asyncio.sleep(0.005)
            tr = next(m for m in transport2.emitted if m["type"] == "tool_call_request")
            bridge2.resolve_tool_result(
                tr["requestId"],
                ToolCallResultPayload(
                    callId=tr["payload"]["callId"],
                    toolId="tool_stage_expression",
                    success=False,
                    error=ToolError(
                        code="confirmation_required",
                        message="Needs user approval",
                    ),
                ),
            )

        responder2 = asyncio.create_task(reject_unconfirmed())
        out2 = await runner2.run_chat("req-loop-2", "corr-loop-2", req_payload)
        await responder2
        await router2.aclose()

        assert out2["finishReason"] == "tool_confirmation_required"
        assert len(out2["pendingConfirmations"]) == 1

    asyncio.run(run())
