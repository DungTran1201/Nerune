from __future__ import annotations

import argparse
import asyncio
import json
import sys

from . import __version__
from .compute.backend import get_compute_backend
from .runtime.manager import RuntimeManager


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
        info = {
            "status": "ready",
            "runtimeName": "ycw-ai-runtime",
            "runtimeVersion": __version__,
            "pythonVersion": sys.version.split()[0],
            "computeBackend": get_compute_backend().backend_name,
        }
        sys.stdout.write(json.dumps(info) + "\n")
        sys.stdout.flush()
        return 0

    manager = RuntimeManager()
    try:
        asyncio.run(manager.serve())
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(cli_main())
