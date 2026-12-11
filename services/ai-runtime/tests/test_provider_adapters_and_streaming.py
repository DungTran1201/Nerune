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


def test_gemini_strips_default_from_tool_schema_and_distinguishes_400_from_401() -> None:
    from ycw_runtime.protocol.models import ToolParameterSchema, ToolSpec
    from ycw_runtime.providers.base import ProviderError

    tools = [
        ToolSpec(
            id="t_expr",
            name="avatar_expression",
            description="Change avatar expression",
            parameters={
                "intensity": ToolParameterSchema(
                    type="number",
                    description="Intensity scale",
                    required=False,
                    default=1.0,
                ),
                "extensions": ToolParameterSchema(
                    type="array",
                    description="File extensions",
                    required=False,
                    items=ToolParameterSchema(type="string", description="Extension"),
                ),
                "tags": ToolParameterSchema(
                    type="array",
                    description="Fallback array without explicit items",
                    required=False,
                ),
            },
        )
    ]

    async def run():
        captured_payload: dict = {}
        mode = "ok"

        async def handler(http_req: httpx.Request) -> httpx.Response:
            if http_req.method == "GET":
                return httpx.Response(200, json={"models": []})
            captured_payload.update(json.loads(http_req.read().decode("utf-8")))
            if mode == "bad_schema":
                return httpx.Response(
                    400,
                    json={
                        "error": {
                            "code": 400,
                            "message": "Unknown field in payload",
                            "status": "INVALID_ARGUMENT",
                        }
                    },
                )
            if mode == "bad_key":
                return httpx.Response(
                    400,
                    json={
                        "error": {
                            "code": 400,
                            "message": "API key not valid. Please pass a valid API key.",
                            "status": "INVALID_ARGUMENT",
                        }
                    },
                )
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {"parts": [{"text": "Schema ok"}]},
                            "finishReason": "STOP",
                        }
                    ]
                },
            )

        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        adapter = GeminiProviderAdapter()

        # 1. Empty model name must fail fast (no hardcoded gemini-2.5 fallback)
        try:
            await adapter.generate_chat(
                client,
                "AIzaSyValidTestKey1234",
                ProviderChatRequest(
                    model="",
                    messages=[ChatMessageItem(role="user", content="Hi")],
                ),
                stream=False,
            )
            assert False, "Expected ProviderError on empty model"
        except ProviderError as err:
            assert err.code == "invalid_request"
            assert err.http_status == 400

        # 2. test_connection returns real list without phantom fallback models
        conn = await adapter.test_connection(client, "AIzaSyValidTestKey1234")
        assert conn["success"] is True
        assert conn["availableModels"] == []

        # 3. Verify ChatGoogleGenerativeAI strips 'default' cleanly from functionDeclarations
        res = await adapter.generate_chat(
            client,
            "AIzaSyValidTestKey1234",
            ProviderChatRequest(
                model="gemini-3.5-flash-lite",
                messages=[ChatMessageItem(role="user", content="Hi")],
                tools=tools,
            ),
            stream=False,
        )
        assert res.content == "Schema ok"
        props = captured_payload["tools"][0]["functionDeclarations"][0]["parameters"]["properties"]
        prop = props["intensity"]
        assert "default" not in prop
        assert "1.0" in prop["description"]
        assert props["extensions"]["type"].lower() == "array"
        assert props["extensions"]["items"]["type"].lower() == "string"
        assert props["tags"]["type"].lower() == "array"
        assert props["tags"]["items"]["type"].lower() == "string"

        # 4. Non-auth HTTP 400 INVALID_ARGUMENT must map to 400 invalid_request (NOT 401 provider_auth_error)
        mode = "bad_schema"
        try:
            await adapter.generate_chat(
                client,
                "AIzaSyValidTestKey1234",
                ProviderChatRequest(
                    model="gemini-3.5-flash-lite",
                    messages=[ChatMessageItem(role="user", content="Hi")],
                ),
                stream=False,
            )
            assert False, "Expected ProviderError"
        except ProviderError as err:
            assert err.code == "invalid_request"
            assert err.http_status == 400

        # 5. Actual API key invalid on HTTP 400 still maps to 401 provider_auth_error
        mode = "bad_key"
        try:
            await adapter.generate_chat(
                client,
                "AIzaSyInvalidKey1234",
                ProviderChatRequest(
                    model="gemini-3.5-flash-lite",
                    messages=[ChatMessageItem(role="user", content="Hi")],
                ),
                stream=False,
            )
            assert False, "Expected ProviderError"
        except ProviderError as err:
            assert err.code == "provider_auth_error"
            assert err.http_status == 401

        # 6. [MT-GEM-ERR-429] Quota / rate limit 429 maps cleanly with retryable=True
        from ycw_runtime.providers.gemini import map_gemini_exception

        quota_exc = RuntimeError("RESOURCE_EXHAUSTED: Quota exceeded for requests")
        setattr(quota_exc, "status_code", 429)
        mapped_429 = map_gemini_exception(quota_exc)
        assert mapped_429.code == "rate_limit_exceeded"
        assert mapped_429.http_status == 429
        assert mapped_429.retryable is True

        await client.aclose()

    asyncio.run(run())


def test_gemini_preserves_thought_signature_and_skips_thought_parts():
    async def run():
        seen_turn2_body: dict = {}

        async def handler(request: httpx.Request) -> httpx.Response:
            body_json = json.loads(request.read().decode("utf-8"))
            if "streamGenerateContent" in str(request.url):
                sse_body = (
                    'data: {"candidates":[{"content":{"parts":[{"text":"Internal reasoning","thought":true},{"functionCall":{"name":"avatar_expression","args":{"expression":"happy"}},"thoughtSignature":"c2lnX3h5el85OTk="}]}}]}\n\n'
                ).encode("utf-8")
                return httpx.Response(
                    200, content=sse_body, headers={"content-type": "text/event-stream"}
                )
            seen_turn2_body.update(body_json)
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {"parts": [{"text": "Done!"}]},
                            "finishReason": "STOP",
                        }
                    ]
                },
            )

        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        adapter = GeminiProviderAdapter()
        res = await adapter.generate_chat(
            client,
            "AIzaDummy",
            ProviderChatRequest(
                model="gemini-3.5-flash-lite",
                messages=[ChatMessageItem(role="user", content="hello")],
            ),
            stream=True,
        )

        # Internal thought parts must not leak into user-visible reply text
        assert res.content == ""
        assert len(res.tool_calls) == 1
        assert res.tool_calls[0].thoughtSignature == "c2lnX3h5el85OTk="

        # Turn 2 via ChatGoogleGenerativeAI MUST attach thoughtSignature to the functionCall part
        res2 = await adapter.generate_chat(
            client,
            "AIzaDummy",
            ProviderChatRequest(
                model="gemini-3.5-flash-lite",
                messages=[
                    ChatMessageItem(role="user", content="hello"),
                    ChatMessageItem(
                        role="assistant",
                        content="",
                        toolCalls=res.tool_calls,
                    ),
                    ChatMessageItem(
                        role="tool",
                        toolCallId=res.tool_calls[0].callId,
                        toolName="avatar_expression",
                        content='{"applied": true}',
                    ),
                ],
            ),
            stream=False,
        )
        await client.aclose()

        assert res2.content == "Done!"
        model_parts = seen_turn2_body["contents"][1]["parts"]
        assert model_parts[0]["functionCall"]["name"] == "avatar_expression"
        assert model_parts[0]["thoughtSignature"] == "c2lnX3h5el85OTk="

    asyncio.run(run())


def test_gemini_timeout_classification_and_flash_thinking_budget():
    from ycw_runtime.providers.gemini import GeminiProviderAdapter, map_gemini_exception

    timeout_err = map_gemini_exception(httpx.ReadTimeout("stream timed out"))
    assert timeout_err.code == "provider_timeout"
    assert timeout_err.http_status == 504
    assert timeout_err.retryable is False

    adapter = GeminiProviderAdapter()
    llm_lite, _ = adapter.create_chat_model(
        api_key="AIzaDummyTestKey1234",
        model="gemini-2.5-flash-lite",
    )
    assert llm_lite.thinking_budget == 0

    llm_flash, _ = adapter.create_chat_model(
        api_key="AIzaDummyTestKey1234",
        model="gemini-2.5-flash",
    )
    assert llm_flash.thinking_budget == 1024
