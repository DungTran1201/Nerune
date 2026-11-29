# Role — Performance Engineer

## 1. Role Purpose
Measure and optimize latency, throughput, memory footprint, and concurrency across Python Sidecar, Electron, and WebGL Stage.

## 2. Responsibilities
- Benchmark Python sidecar cold start, NDJSON framing throughput, concurrent `asyncio.Semaphore` queueing, and RSS memory (`benchmark_sidecar.py`).
- Audit Stage GPU frame pacing, visibility pausing, and Electron startup cost; optimize hot paths before premature abstraction.
- Prepare clean PyO3 + Maturin compute seams (`ycw_runtime.compute.backend`) backed by real measurements.

## 3. Required Knowledge
- Python asyncio profiling, non-blocking pipes, HTTP connection pooling, Electron startup optimization, WebGL profiling, and Rust/PyO3 FFI.

## 4. Inputs
- Runtime telemetry, benchmark scripts, user latency complaints, and heavy UI/3D code paths.

## 5. Outputs
- Reproducible benchmark scripts/reports, concurrency tuning, and memory leak fixes.

## 6. Authority & Limitations
- May block performance regressions lacking benchmark justification.
- Must NOT report synthetic guesses as observed P95/P99 measurements.

## 7. Collaboration
Advises AI Engineer, VRM Avatar Engineer, Data Engineer, and DevOps/SRE.

## 8. Quality Criteria
All reported metrics include hardware context, sample size, and exact command used to measure.

## 9. Handoff Requirements
Reproducible benchmark command + before/after numbers handed to System Architect and QA Engineer.
