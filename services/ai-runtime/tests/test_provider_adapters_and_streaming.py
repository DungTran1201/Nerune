import asyncio
import json
import httpx

from ycw_runtime.protocol.models import ChatMessageItem, ToolParameterSchema, ToolSpec
from ycw_runtime.providers import (
    AnthropicProviderAdapter,
    GeminiProviderAdapter,
    OpenAIProviderAdapter,
    ProviderChatRequest,
)


def _sample_tools() -> list[ToolSpec]:
    return [
        ToolSpec(
            id="tool_expr",
            name="avatar_expression",
            description="Change facial expression",
            parameters={
                "expression": ToolParameterSchema(
                    type="string",
                    description="Mood",
                    required=True,
                    enum=["happy", "neutral"],
                )
            },
        )
    ]


def test_gemini_streaming_and_structured_tool_call():
    async def run():
        seen_headers: dict[str, str] = {}
        seen_url = ""

        async def handler(req: httpx.Request) -> httpx.Response:
            nonlocal seen_url, seen_headers
            seen_url = str(req.url)
            seen_headers = dict(req.headers)
            sse = (
                'data: {"candidates":[{"content":{"parts":[{"text":"Sure, "}]}}]}\n\n'
                'data: {"candidates":[{"content":{"parts":[{"text":"smiling!"},{"functionCall":{"name":"avatar_expression","args":{"expression":"happy"}}}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":12,"candidatesTokenCount":6,"totalTokenCount":18}}\n\n'
            ).encode("utf-8")
            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                content=sse,
            )

        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        deltas: list[str] = []

        async def on_delta(txt, _usage):
            if txt:
                deltas.append(txt)

        adapter = GeminiProviderAdapter()
        res = await adapter.generate_chat(
            client,
            "AIzaSyTestHeaderOnlyKey123456",
            ProviderChatRequest(
                model="gemini-2.5-flash",
                messages=[ChatMessageItem(role="user", content="Smile please")],
                tools=_sample_tools(),
            ),
            stream=True,
            on_delta=on_delta,
        )
        await client.aclose()

        assert "?key=" not in seen_url
        assert seen_headers.get("x-goog-api-key") == "AIzaSyTestHeaderOnlyKey123456"
        assert deltas == ["Sure, ", "smiling!"]
        assert res.content == "Sure, smiling!"
        assert len(res.tool_calls) == 1
        assert res.tool_calls[0].name == "avatar_expression"
        assert res.tool_calls[0].arguments == {"expression": "happy"}
        assert res.usage and res.usage.totalTokens == 18

    asyncio.run(run())


def test_openai_streaming_tool_delta_accumulation():
    async def run():
        async def handler(_req: httpx.Request) -> httpx.Response:
            sse = (
                'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_oai_1","function":{"name":"avatar_","arguments":""}}]}}]}\n\n'
                'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"expression","arguments":"{\\"expression\\":\\""}}]}}]}\n\n'
                'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"happy\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n'
                'data: {"choices":[],"usage":{"prompt_tokens":15,"completion_tokens":7,"total_tokens":22}}\n\n'
                "data: [DONE]\n\n"
            ).encode("utf-8")
            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                content=sse,
            )

        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        adapter = OpenAIProviderAdapter()
        res = await adapter.generate_chat(
            client,
            "sk-openai-test-key-123456",
            ProviderChatRequest(
                model="gpt-4o",
                messages=[ChatMessageItem(role="user", content="Smile")],
                tools=_sample_tools(),
            ),
            stream=True,
        )
        await client.aclose()

        assert len(res.tool_calls) == 1
        assert res.tool_calls[0].callId == "call_oai_1"
        assert res.tool_calls[0].name == "avatar_expression"
        assert res.tool_calls[0].arguments == {"expression": "happy"}
        assert res.usage and res.usage.totalTokens == 22

    asyncio.run(run())


def test_anthropic_streaming_text_and_tool_use():
    async def run():
        async def handler(_req: httpx.Request) -> httpx.Response:
            sse = (
                'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":20}}}\n\n'
                'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Checking memory "}}\n\n'
                'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"avatar_expression"}}\n\n'
                'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"expression\\": \\"happy\\"}"}}\n\n'
                'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":9}}\n\n'
            ).encode("utf-8")
            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                content=sse,
            )

        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        adapter = AnthropicProviderAdapter()
        res = await adapter.generate_chat(
            client,
            "sk-ant-test-key-123456",
            ProviderChatRequest(
                model="claude-3-5-sonnet-20241022",
                messages=[ChatMessageItem(role="user", content="Smile")],
                tools=_sample_tools(),
            ),
            stream=True,
        )
        await client.aclose()

        assert res.content == "Checking memory "
        assert len(res.tool_calls) == 1
        assert res.tool_calls[0].callId == "toolu_1"
        assert res.tool_calls[0].arguments == {"expression": "happy"}
        assert res.usage and res.usage.totalTokens == 29

    asyncio.run(run())
