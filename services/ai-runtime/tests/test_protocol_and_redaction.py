import io
import json
import sys

from ycw_runtime.logging_setup import ExecutionTrace, log_stderr, redact_sensitive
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


def test_execution_trace_step_numbering_and_timings(capsys, monkeypatch):
    monkeypatch.setenv("YCW_LOG_COLOR", "0")
    monkeypatch.delenv("YCW_LOG_FORMAT", raising=False)
    trace = ExecutionTrace(
        "AgentRunner",
        request_id="req-trace-1",
        correlation_id="corr1234abcd",
    )
    d1 = trace.step(
        "prepare_context",
        service="LangGraph.prepare_context",
        output_data={"messages": 2},
    )
    d2 = trace.step(
        "model_call",
        service="LocalModel",
        duration_ms=12.4,
        output_data={"chars": 40},
    )
    assert isinstance(d1, (int, float))
    assert d2 == 12
    assert list(trace.step_timings.keys()) == ["prepare_context", "model_call"]

    cap = capsys.readouterr()
    assert cap.out == ""
    assert "step=1.prepare_context" in cap.err
    assert "step=2.model_call" in cap.err
    assert "+12ms" in cap.err
    assert "corr=corr1234" in cap.err
    assert "req=req-trace-1" in cap.err

    # Verify JSON structured step fields
    monkeypatch.setenv("YCW_LOG_FORMAT", "json")
    trace.step("finalize", service="LangGraph.finalize", duration_ms=3.2)
    json_cap = capsys.readouterr()
    parsed = json.loads(json_cap.err.strip())
    assert parsed["step"] == "3.finalize"
    assert parsed["durationMs"] == 3.2
    assert "elapsedMs" in parsed

