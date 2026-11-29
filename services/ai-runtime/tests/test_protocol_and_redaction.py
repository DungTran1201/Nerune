import io
import json
import sys

from ycw_runtime.logging_setup import log_stderr, redact_sensitive
from ycw_runtime.protocol.models import PROTOCOL_VERSION, ProtocolEnvelope


def test_protocol_envelope_defaults():
    env = ProtocolEnvelope(
        type="handshake",
        requestId="req-1",
        correlationId="corr-1",
        payload={"clientName": "test", "maxConcurrentRequests": 4},
    )
    assert env.protocolVersion == PROTOCOL_VERSION
    assert env.type == "handshake"


def test_secret_redaction_and_stderr_isolation(capsys, monkeypatch):
    scrubbed = redact_sensitive(
        {
            "apiKey": "AIzaSyTopSecret1234567890abcd",
            "headers": {"authorization": "Bearer sk-proj-supersecret12345678"},
            "msg": "Leaked sk-ant-api03-secretvalue12345 in text",
        }
    )
    assert scrubbed["apiKey"] == "[REDACTED]"
    assert scrubbed["headers"]["authorization"] == "[REDACTED]"
    assert "sk-ant-api03" not in scrubbed["msg"]
    assert "[REDACTED]" in scrubbed["msg"]

    # Default human-readable log format on stderr (stdout remains empty)
    log_stderr(
        "info",
        "TestComp",
        "cred_check",
        service="GeminiProviderAdapter.generate_chat",
        input_data={"apiKey": "AIzaSyTopSecret1234567890abcd"},
        output_data={"status": 200},
    )
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "[PY-AIRuntime | TestComp -> GeminiProviderAdapter.generate_chat]" in captured.err
    assert "input :" in captured.err
    assert "output:" in captured.err
    assert "AIzaSyTopSecret" not in captured.err
    assert "[REDACTED]" in captured.err

    # Structured JSON log mode via YCW_LOG_FORMAT=json
    monkeypatch.setenv("YCW_LOG_FORMAT", "json")
    log_stderr(
        "info",
        "TestComp",
        "cred_check",
        meta={"apiKey": "AIzaSyTopSecret1234567890abcd"},
    )
    json_cap = capsys.readouterr()
    assert json_cap.out == ""
    parsed = json.loads(json_cap.err.strip())
    assert parsed["meta"]["apiKey"] == "[REDACTED]"
