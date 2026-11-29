import json
import os
from pathlib import Path
import subprocess
import sys


def _send(proc: subprocess.Popen, frame: dict) -> dict:
    assert proc.stdin is not None and proc.stdout is not None
    proc.stdin.write((json.dumps(frame) + "\n").encode("utf-8"))
    proc.stdin.flush()
    line = proc.stdout.readline().decode("utf-8").strip()
    assert line, "Expected NDJSON response line from sidecar stdout"
    return json.loads(line)


def test_real_sidecar_subprocess_ndjson_roundtrip():
    src_dir = str(Path(__file__).resolve().parents[1] / "src")
    env = dict(os.environ)
    env["PYTHONPATH"] = src_dir

    # 1. CLI --health-check
    hc = subprocess.run(
        [sys.executable, "-m", "ycw_runtime.main", "--health-check"],
        capture_output=True,
        text=True,
        env=env,
        timeout=10,
    )
    assert hc.returncode == 0
    hc_json = json.loads(hc.stdout.strip())
    assert hc_json["status"] == "ready"

    # 2. Long-lived NDJSON sidecar over real Windows stdin/stdout pipes
    proc = subprocess.Popen(
        [sys.executable, "-u", "-m", "ycw_runtime.main"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
    )

    try:
        ack = _send(
            proc,
            {
                "protocolVersion": "1.0",
                "type": "handshake",
                "requestId": "hs-1",
                "correlationId": "corr-hs",
                "timestamp": "2026-11-29T00:00:00Z",
                "payload": {
                    "clientName": "pytest",
                    "clientVersion": "0.1.0",
                    "maxConcurrentRequests": 8,
                },
            },
        )
        assert ack["type"] == "handshake_ack"
        assert "chat_streaming" in ack["payload"]["capabilities"]

        health = _send(
            proc,
            {
                "protocolVersion": "1.0",
                "type": "health_check",
                "requestId": "hc-1",
                "correlationId": "corr-hc",
                "timestamp": "2026-11-29T00:00:00Z",
                "payload": {},
            },
        )
        assert health["type"] == "health_status"
        assert health["payload"]["status"] == "healthy"

        ranked = _send(
            proc,
            {
                "protocolVersion": "1.0",
                "type": "memory_rank_request",
                "requestId": "mr-1",
                "correlationId": "corr-mr",
                "timestamp": "2026-11-29T00:00:00Z",
                "payload": {
                    "query": "coffee",
                    "candidates": [
                        {
                            "id": "m1",
                            "category": "preference",
                            "content": "Loves black coffee",
                            "confidence": 0.9,
                        },
                        {
                            "id": "m2",
                            "category": "fact",
                            "content": "Lives in Tokyo",
                            "confidence": 0.8,
                        },
                    ],
                    "topK": 2,
                    "maxChars": 500,
                },
            },
        )
        assert ranked["type"] == "memory_rank_result"
        assert ranked["payload"]["items"][0]["id"] == "m1"

        shut = _send(
            proc,
            {
                "protocolVersion": "1.0",
                "type": "shutdown",
                "requestId": "sd-1",
                "correlationId": "corr-sd",
                "timestamp": "2026-11-29T00:00:00Z",
                "payload": {},
            },
        )
        assert shut["type"] == "shutdown_ack"
        proc.wait(timeout=5)
        assert proc.returncode == 0
    finally:
        if proc.poll() is None:
            proc.kill()
