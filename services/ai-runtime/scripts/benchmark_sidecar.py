"""Measures real cold start, NDJSON roundtrip P50/P95/P99, concurrent throughput, CPU, and RSS of ycw_runtime."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys
import time


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    k = (len(sorted_vals) - 1) * pct
    f = int(k)
    c = min(f + 1, len(sorted_vals) - 1)
    if f == c:
        return sorted_vals[f]
    return sorted_vals[f] + (sorted_vals[c] - sorted_vals[f]) * (k - f)


async def run_benchmark() -> dict:
    src_dir = str(Path(__file__).resolve().parents[1] / "src")
    env = dict(os.environ)
    env["PYTHONPATH"] = src_dir

    # 1. Measure cold start (spawn -> handshake_ack)
    t_spawn = time.perf_counter()
    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        "-u",
        "-m",
        "ycw_runtime.main",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=env,
    )
    assert proc.stdin and proc.stdout

    hs_frame = (
        json.dumps(
            {
                "protocolVersion": "1.0",
                "type": "handshake",
                "requestId": "bench-hs",
                "correlationId": "corr-hs",
                "timestamp": "2026-11-29T00:00:00Z",
                "payload": {
                    "clientName": "benchmark",
                    "clientVersion": "0.1.0",
                    "maxConcurrentRequests": 16,
                },
            }
        )
        + "\n"
    ).encode("utf-8")
    proc.stdin.write(hs_frame)
    await proc.stdin.drain()
    ack_line = await proc.stdout.readline()
    cold_start_ms = round((time.perf_counter() - t_spawn) * 1000.0, 2)
    ack = json.loads(ack_line.decode("utf-8"))
    assert ack["type"] == "handshake_ack"

    # 2. Measure 100 sequential memory_rank_request roundtrips (includes Pydantic validation + hybrid vector scoring)
    sample_candidates = [
        {
            "id": f"m{i}",
            "category": "preference",
            "content": f"User note number {i} about coffee espresso music TypeScript desktop setup",
            "confidence": 0.9,
        }
        for i in range(25)
    ]

    seq_latencies: list[float] = []
    for idx in range(100):
        t0 = time.perf_counter()
        frame = (
            json.dumps(
                {
                    "protocolVersion": "1.0",
                    "type": "memory_rank_request",
                    "requestId": f"seq-{idx}",
                    "correlationId": f"corr-seq-{idx}",
                    "timestamp": "2026-11-29T00:00:00Z",
                    "payload": {
                        "query": "espresso coffee desktop",
                        "candidates": sample_candidates,
                        "topK": 4,
                        "maxChars": 1500,
                    },
                }
            )
            + "\n"
        ).encode("utf-8")
        proc.stdin.write(frame)
        await proc.stdin.drain()
        line = await proc.stdout.readline()
        resp = json.loads(line.decode("utf-8"))
        assert resp["type"] == "memory_rank_result"
        seq_latencies.append((time.perf_counter() - t0) * 1000.0)

    # 3. Measure concurrent burst (120 requests dispatched cleanly with pipelined stdin/stdout)
    in_flight: dict[str, float] = {}
    conc_latencies: list[float] = []
    t_burst_start = time.perf_counter()
    total_burst = 120

    async def _reader():
        received = 0
        while received < total_burst:
            raw = await proc.stdout.readline()
            msg = json.loads(raw.decode("utf-8"))
            rid = msg["requestId"]
            if rid in in_flight:
                conc_latencies.append((time.perf_counter() - in_flight.pop(rid)) * 1000.0)
                received += 1

    reader_task = asyncio.create_task(_reader())
    for idx in range(total_burst):
        rid = f"burst-{idx}"
        in_flight[rid] = time.perf_counter()
        proc.stdin.write(
            (
                json.dumps(
                    {
                        "protocolVersion": "1.0",
                        "type": "memory_rank_request",
                        "requestId": rid,
                        "correlationId": f"corr-{rid}",
                        "timestamp": "2026-11-29T00:00:00Z",
                        "payload": {
                            "query": "espresso coffee music",
                            "candidates": sample_candidates,
                            "topK": 4,
                            "maxChars": 1500,
                        },
                    }
                )
                + "\n"
            ).encode("utf-8")
        )
    await proc.stdin.drain()
    await reader_task
    burst_elapsed_s = time.perf_counter() - t_burst_start

    # 4. Query sidecar health for live RSS MB & CPU %
    proc.stdin.write(
        (
            json.dumps(
                {
                    "protocolVersion": "1.0",
                    "type": "health_check",
                    "requestId": "bench-hc",
                    "correlationId": "corr-hc",
                    "timestamp": "2026-11-29T00:00:00Z",
                    "payload": {},
                }
            )
            + "\n"
        ).encode("utf-8")
    )
    await proc.stdin.drain()
    hc_resp = json.loads((await proc.stdout.readline()).decode("utf-8"))

    # 5. Graceful shutdown
    proc.stdin.write(
        (
            json.dumps(
                {
                    "protocolVersion": "1.0",
                    "type": "shutdown",
                    "requestId": "bench-sd",
                    "correlationId": "corr-sd",
                    "timestamp": "2026-11-29T00:00:00Z",
                    "payload": {},
                }
            )
            + "\n"
        ).encode("utf-8")
    )
    await proc.stdin.drain()
    await proc.stdout.readline()
    await proc.wait()

    seq_sorted = sorted(seq_latencies)
    conc_sorted = sorted(conc_latencies)
    return {
        "pythonVersion": ack["payload"]["pythonVersion"],
        "coldStartMs": cold_start_ms,
        "sequentialCount": len(seq_latencies),
        "sequentialAvgMs": round(statistics.mean(seq_latencies), 3),
        "sequentialP50Ms": round(_percentile(seq_sorted, 0.50), 3),
        "sequentialP95Ms": round(_percentile(seq_sorted, 0.95), 3),
        "sequentialP99Ms": round(_percentile(seq_sorted, 0.99), 3),
        "concurrentBurstCount": total_burst,
        "concurrentThroughputReqPerSec": round(total_burst / burst_elapsed_s, 1),
        "concurrentP50Ms": round(_percentile(conc_sorted, 0.50), 3),
        "concurrentP95Ms": round(_percentile(conc_sorted, 0.95), 3),
        "concurrentP99Ms": round(_percentile(conc_sorted, 0.99), 3),
        "sidecarRssMb": hc_resp["payload"].get("rssMb", 0),
        "sidecarCpuPercent": hc_resp["payload"].get("cpuPercent", 0),
    }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(run_benchmark()), indent=2))
