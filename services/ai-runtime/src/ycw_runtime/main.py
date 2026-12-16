from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys

from . import __version__
from .compute.backend import get_compute_backend
from .protocol.ndjson import NdjsonTransport
from .runtime.capabilities import (
    build_advertised_capabilities,
    get_dependency_matrix,
)


def cli_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="ycw-ai-runtime",
        description="YourCustomWaifu Python asyncio AI Runtime Sidecar",
    )
    parser.add_argument(
        "--health-check",
        action="store_true",
        help="Print runtime readiness metadata and exit 0",
    )
    args = parser.parse_args(argv)

    if args.health_check:
        matrix = get_dependency_matrix()
        info = {
            "status": "ready" if matrix["coreReady"] else "degraded",
            "runtimeName": "ycw-ai-runtime",
            "runtimeVersion": __version__,
            "pythonVersion": sys.version.split()[0],
            "computeBackend": get_compute_backend().backend_name,
            "capabilities": build_advertised_capabilities(),
            "dependencies": matrix,
        }
        sys.stdout.write(json.dumps(info) + "\n")
        sys.stdout.flush()
        return 0 if matrix["coreReady"] else 2

    from .runtime.manager import RuntimeManager

    # Isolate raw fd 1 so C/C++ libraries (e.g. llama.cpp / ggml) cannot corrupt NDJSON stdout frames.
    transport: NdjsonTransport | None = None
    try:
        ndjson_fd = os.dup(1)
        os.dup2(2, 1)
        ndjson_out = os.fdopen(ndjson_fd, "wb", buffering=0)
        transport = NdjsonTransport(out_stream=ndjson_out)
    except Exception:
        transport = None

    manager = RuntimeManager(transport=transport)
    try:
        asyncio.run(manager.serve())
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(cli_main())
