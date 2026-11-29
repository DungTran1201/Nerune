from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from langchain_core.messages import (
    AIMessage,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)

from ..providers.base import format_attachment_text_context, safe_json_object
from .models import (
    ChatAttachmentItem,
    ChatMessageItem,
    StructuredToolCall,
)


def extract_visible_text(content: Any) -> str:
    """Extract user-visible text from LangChain message content while ignoring internal thinking blocks."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and item.get("type") == "text":
                txt = item.get("text")
                if isinstance(txt, str):
                    parts.append(txt)
        return "".join(parts)
    return str(content) if content is not None else ""


def _infer_mime_type(att: ChatAttachmentItem) -> str:
    if att.mimeType and att.mimeType.strip():
        return att.mimeType.strip()
    ext = (att.name.rsplit(".", 1)[-1] if "." in att.name else "").lower()
    if att.kind == "image":
        return {
            "jpg": "image/jpeg",
            "jpeg": "image/jpeg",
            "webp": "image/webp",
            "gif": "image/gif",
            "bmp": "image/bmp",
        }.get(ext, "image/png")
    if att.kind == "audio":
        return {
            "mp3": "audio/mpeg",
            "ogg": "audio/ogg",
            "m4a": "audio/mp4",
            "webm": "audio/webm",
            "flac": "audio/flac",
        }.get(ext, "audio/wav")
    return "application/octet-stream"


def extract_tool_calls_from_ai_message(msg: AIMessage) -> list[StructuredToolCall]:
    sig_map = (
        msg.additional_kwargs.get("__gemini_function_call_thought_signatures__")
        or msg.additional_kwargs.get("thought_signatures")
        or {}
    )
    out: list[StructuredToolCall] = []
    for idx, tc in enumerate(msg.tool_calls or []):
        call_id = str(tc.get("id") or f"gemini_call_{idx}")
        sig = sig_map.get(call_id) if isinstance(sig_map, dict) else None
        out.append(
            StructuredToolCall(
                callId=call_id,
                name=str(tc.get("name") or ""),
                arguments=safe_json_object(tc.get("args")),
                thoughtSignature=str(sig) if sig else None,
            )
        )
    return out


def to_langchain_messages(
    system_prompt: str | None,
    history: Sequence[ChatMessageItem],
) -> list[BaseMessage]:
    """
    Convert YCW protocol chat history into typed LangChain BaseMessage instances
    with null-safe guards, standard multimodal content blocks, and Gemini thoughtSignature keys.
    """
    lc_messages: list[BaseMessage] = []
    if system_prompt:
        lc_messages.append(SystemMessage(content=system_prompt))

    for msg in history:
        attachments = list(msg.attachments or [])

        if msg.role == "system":
            lc_messages.append(SystemMessage(content=msg.content or ""))
            continue

        if msg.role == "tool":
            lc_messages.append(
                ToolMessage(
                    content=msg.content or "",
                    tool_call_id=msg.toolCallId or "tool_call",
                    name=msg.toolName or "tool_action",
                )
            )
            continue

        if msg.role == "assistant":
            safe_tool_calls = list(msg.toolCalls or [])
            tool_calls = [
                {
                    "id": tc.callId,
                    "name": tc.name,
                    "args": tc.arguments,
                    "type": "tool_call",
                }
                for tc in safe_tool_calls
            ]
            thought_sigs = {
                tc.callId: tc.thoughtSignature
                for tc in safe_tool_calls
                if tc.thoughtSignature
            }
            additional_kwargs: dict[str, Any] = {}
            if thought_sigs:
                additional_kwargs["thought_signatures"] = thought_sigs
                additional_kwargs["__gemini_function_call_thought_signatures__"] = (
                    thought_sigs
                )
            if attachments:
                additional_kwargs["attachments"] = [
                    att.model_dump(exclude_none=True) for att in attachments
                ]
            lc_messages.append(
                AIMessage(
                    content=msg.content or "",
                    tool_calls=tool_calls,
                    additional_kwargs=additional_kwargs,
                )
            )
            continue

        # Human message: encode text + URL/text attachment notes + native binary blocks
        att_text = format_attachment_text_context(
            attachments, include_binary_notes=False
        )
        combined_text = "\n\n".join(p for p in [msg.content or "", att_text] if p)
        has_binary = any(
            att.kind in ("image", "audio") and bool(att.dataBase64)
            for att in attachments
        )

        human_kwargs: dict[str, Any] = {}
        if attachments:
            human_kwargs["attachments"] = [
                att.model_dump(exclude_none=True) for att in attachments
            ]
            human_kwargs["raw_text"] = msg.content or ""

        if has_binary:
            blocks: list[dict[str, Any]] = []
            if combined_text:
                blocks.append({"type": "text", "text": combined_text})
            for att in attachments:
                if not att.dataBase64:
                    continue
                mime = _infer_mime_type(att)
                if att.kind == "image":
                    blocks.append(
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:{mime};base64,{att.dataBase64}"},
                        }
                    )
                elif att.kind == "audio":
                    blocks.append(
                        {
                            "type": "media",
                            "mime_type": mime,
                            "data": att.dataBase64,
                        }
                    )
            lc_messages.append(
                HumanMessage(
                    content=blocks or [{"type": "text", "text": ""}],
                    additional_kwargs=human_kwargs,
                )
            )
        else:
            lc_messages.append(
                HumanMessage(
                    content=combined_text,
                    additional_kwargs=human_kwargs,
                )
            )

    return lc_messages


def from_langchain_messages(
    messages: Sequence[BaseMessage],
) -> tuple[str | None, list[ChatMessageItem]]:
    """
    Convert LangChain BaseMessage objects back into (system_prompt, ChatMessageItem list)
    for provider adapters that are not yet migrated to native LangChain integrations.
    """
    system_parts: list[str] = []
    chat_items: list[ChatMessageItem] = []

    for msg in messages:
        text_content = (
            msg.additional_kwargs.get("raw_text")
            if isinstance(msg.additional_kwargs.get("raw_text"), str)
            else extract_visible_text(msg.content)
        )
        raw_atts = msg.additional_kwargs.get("attachments") or []
        attachments = [
            ChatAttachmentItem.model_validate(att)
            for att in raw_atts
            if isinstance(att, dict)
        ]

        if isinstance(msg, SystemMessage):
            if text_content:
                system_parts.append(text_content)
        elif isinstance(msg, ToolMessage):
            chat_items.append(
                ChatMessageItem(
                    role="tool",
                    content=text_content,
                    toolCallId=msg.tool_call_id,
                    toolName=msg.name,
                )
            )
        elif isinstance(msg, AIMessage):
            sig_map = (
                msg.additional_kwargs.get("__gemini_function_call_thought_signatures__")
                or msg.additional_kwargs.get("thought_signatures")
                or {}
            )
            tool_calls: list[StructuredToolCall] = []
            for tc in msg.tool_calls or []:
                call_id = str(tc.get("id") or "")
                tool_calls.append(
                    StructuredToolCall(
                        callId=call_id,
                        name=str(tc.get("name") or ""),
                        arguments=(
                            tc.get("args")
                            if isinstance(tc.get("args"), dict)
                            else {}
                        ),
                        thoughtSignature=(
                            str(sig_map[call_id])
                            if isinstance(sig_map, dict) and sig_map.get(call_id)
                            else None
                        ),
                    )
                )
            chat_items.append(
                ChatMessageItem(
                    role="assistant",
                    content=text_content,
                    attachments=attachments,
                    toolCalls=tool_calls,
                )
            )
        else:
            chat_items.append(
                ChatMessageItem(
                    role="user",
                    content=text_content,
                    attachments=attachments,
                )
            )

    system_prompt = "\n\n".join(system_parts) if system_parts else None
    return system_prompt, chat_items
