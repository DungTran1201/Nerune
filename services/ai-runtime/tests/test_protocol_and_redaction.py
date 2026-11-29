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


def test_secret_redaction_and_stderr_isolation(capsys):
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

    log_stderr(
        "info",
        "TestComp",
        "cred_check",
        meta={"apiKey": "AIzaSyTopSecret1234567890abcd"},
    )
    captured = capsys.readouterr()
    assert captured.out == ""
    parsed = json.loads(captured.err.strip())
    assert parsed["meta"]["apiKey"] == "[REDACTED]"
