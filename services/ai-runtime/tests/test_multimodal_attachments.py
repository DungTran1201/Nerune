from __future__ import annotations

import asyncio
import json

import httpx

from ycw_runtime.protocol.models import (
    AgentSpec,
    ChatAttachmentItem,
    ChatMessageItem,
    ChatRequestPayload,
)
from ycw_runtime.providers.anthropic import AnthropicProviderAdapter
from ycw_runtime.providers.base import ProviderChatRequest
from ycw_runtime.providers.gemini import GeminiProviderAdapter
from ycw_runtime.providers.openai import OpenAIProviderAdapter


def _sample_messages() -> list[ChatMessageItem]:
    return [
        ChatMessageItem(
            role="user",
            content="Please analyze these attachments.",
            attachments=[
                ChatAttachmentItem(
                    id="att_txt",
                    kind="text",
                    name="notes.txt",
                    mimeType="text/plain",
                    textContent="Project milestone notes.",
                ),
                ChatAttachmentItem(
                    id="att_img",
                    kind="image",
                    name="preview.png",
                    mimeType="image/png",
                    dataBase64="iVBORw0KGgo=",
                ),
                ChatAttachmentItem(
                    id="att_aud",
                    kind="audio",
                    name="voice.wav",
                    mimeType="audio/wav",
                    sizeBytes=4096,
                    dataBase64="UklGRg==",
                ),
                ChatAttachmentItem(
                    id="att_url",
                    kind="url",
                    name="Docs",
                    url="https://example.com/guide",
                    excerpt="Guide overview content",
                ),
            ],
        )
    ]


def test_attachment_only_chat_request_model_validates() -> None:
    req = ChatRequestPayload(
        provider="gemini",
        model="gemini-2.5-flash",
        apiKey="AIzaSyDummyKey1234",
        userMessage="",
        history=_sample_messages(),
        attachments=_sample_messages()[0].attachments,
        agent=AgentSpec(id="a1", name="Aiko"),
    )
    assert req.userMessage == ""
    assert len(req.attachments) == 4


def test_providers_serialize_multimodal_attachments() -> None:
    msgs = _sample_messages()
    req = ProviderChatRequest(
        model="gemini-3.5-flash-lite",
        messages=msgs,
        system_prompt="sys",
        base_url="http://127.0.0.1:9999",
    )

    async def verify_gemini_via_langchain() -> dict:
        captured: dict = {}

        async def handler(http_req: httpx.Request) -> httpx.Response:
            captured.update(json.loads(http_req.read().decode("utf-8")))
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {"parts": [{"text": "Analyzed!"}]},
                            "finishReason": "STOP",
                        }
                    ]
                },
            )

        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        try:
            res = await GeminiProviderAdapter().generate_chat(
                client, "AIzaSyDummyKey1234", req, stream=False
            )
            assert res.content == "Analyzed!"
        finally:
            await client.aclose()
        return captured

    gemini_payload = asyncio.run(verify_gemini_via_langchain())
    g_parts = gemini_payload["contents"][0]["parts"]
    assert any("Project milestone notes." in p.get("text", "") for p in g_parts)
    assert any(
        (p.get("inlineData") or {}).get("mimeType") == "image/png"
        or (p.get("inlineData") or {}).get("mime_type") == "image/png"
        for p in g_parts
    )
    assert any(
        (p.get("inlineData") or {}).get("mimeType") == "audio/wav"
        or (p.get("inlineData") or {}).get("mime_type") == "audio/wav"
        for p in g_parts
    )

    openai_payload = OpenAIProviderAdapter()._build_payload(req, stream=False)
    o_content = openai_payload["messages"][1]["content"]
    assert isinstance(o_content, list)
    assert any(b.get("type") == "image_url" for b in o_content)
    assert any("Attached Audio File: voice.wav" in b.get("text", "") for b in o_content)

    anthropic_payload = AnthropicProviderAdapter()._build_payload(req, stream=False)
    a_content = anthropic_payload["messages"][0]["content"]
    assert isinstance(a_content, list)
    assert any(b.get("type") == "image" for b in a_content)
    assert any("https://example.com/guide" in b.get("text", "") for b in a_content)


def test_assistant_history_with_null_tool_calls_and_attachments_does_not_crash() -> None:
    """Regression test: assistant history with toolCalls=None and attachments=None must not fail in LangGraph."""
    from ycw_runtime.protocol.models import ProtocolEnvelope
    from ycw_runtime.protocol.ndjson import NdjsonTransport
    from ycw_runtime.providers.router import ProviderRouter
    from ycw_runtime.runtime.manager import RuntimeManager

    class MemTransport(NdjsonTransport):
        def __init__(self) -> None:
            self.frames: list[dict] = []

        async def write_frame(self, envelope) -> None:
            self.frames.append(envelope.model_dump(mode="json"))

    async def run() -> None:
        async def handler(_http_req: httpx.Request) -> httpx.Response:
            sse = (
                'data: {"candidates":[{"content":{"parts":[{"text":"Image and link understood!"}]},"finishReason":"STOP"}]}\n\n'
            ).encode("utf-8")
            return httpx.Response(
                200, headers={"content-type": "text/event-stream"}, content=sse
            )

        t = MemTransport()
        router = ProviderRouter(
            adapters=[GeminiProviderAdapter()],
            client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
        )
        mgr = RuntimeManager(transport=t, router=router)

        img_att = {
            "id": "att_img_1",
            "kind": "image",
            "name": "photo.png",
            "mimeType": "image/png",
            "dataBase64": "iVBORw0KGgo=",
        }
        url_att = {
            "id": "att_url_1",
            "kind": "url",
            "name": "Vue Docs",
            "url": "https://vuejs.org/guide/",
            "excerpt": "Progressive JavaScript Framework",
        }
        env = ProtocolEnvelope(
            type="chat_request",
            requestId="req_mm_reg",
            correlationId="corr_mm_reg",
            payload={
                "provider": "gemini",
                "model": "gemini-3.5-flash-lite",
                "apiKey": "AIzaSyDummyKey1234",
                "userMessage": "Describe this",
                "history": [
                    {
                        "role": "assistant",
                        "content": "Hello! How can I help?",
                        "toolCalls": None,
                        "attachments": None,
                    },
                    {
                        "role": "user",
                        "content": "Describe this",
                        "attachments": [img_att, url_att],
                    },
                ],
                "attachments": [img_att, url_att],
                "agent": {"id": "a1", "name": "Aiko", "memoryRetention": True},
                "stream": True,
            },
        )
        await mgr._run_isolated_request(env)
        await mgr.shutdown()

        assert not any(f["type"] == "error" for f in t.frames), t.frames
        complete = next(f for f in t.frames if f["type"] == "chat_complete")
        assert complete["payload"]["content"] == "Image and link understood!"

    asyncio.run(run())


def test_codec_infers_missing_mime_types_and_coerces_nulls() -> None:
    """[UT-AI-CODEC-02] Ensures omitted mimeType on image/audio files infers valid multimodal blocks safely."""
    from ycw_runtime.protocol.langchain_codec import to_langchain_messages

    msgs = [
        ChatMessageItem(role="assistant", content="Welcome!", toolCalls=None),
        ChatMessageItem(
            role="user",
            content="Check media",
            attachments=[
                ChatAttachmentItem(
                    id="a_img",
                    kind="image",
                    name="snapshot.webp",
                    dataBase64="UklGRg==",
                ),
                ChatAttachmentItem(
                    id="a_aud",
                    kind="audio",
                    name="clip.mp3",
                    dataBase64="SUQz",
                ),
            ],
        ),
    ]
    lc_msgs = to_langchain_messages("sys", msgs)
    assert len(lc_msgs) == 3
    human_blocks = lc_msgs[2].content
    assert isinstance(human_blocks, list)
    assert any(
        b.get("type") == "image_url"
        and str(b.get("image_url", {}).get("url", "")).startswith("data:image/webp;base64,")
        for b in human_blocks
    )
    assert any(
        b.get("type") == "media" and b.get("mime_type") == "audio/mpeg"
        for b in human_blocks
    )
