from dataclasses import dataclass
import os


@dataclass(frozen=True)
class RuntimeConfig:
    """Configuration controlling concurrency, backpressure, and timeouts."""

    max_concurrent_requests: int = 16
    max_queued_requests: int = 32
    default_timeout_ms: int = 180000
    tool_wait_timeout_sec: float = 60.0
    shutdown_grace_sec: float = 3.0

    @classmethod
    def from_env(cls) -> "RuntimeConfig":
        return cls(
            max_concurrent_requests=max(
                1, int(os.environ.get("YCW_MAX_CONCURRENT", "16"))
            ),
            max_queued_requests=max(
                1, int(os.environ.get("YCW_MAX_QUEUE", "32"))
            ),
            default_timeout_ms=max(
                1000, int(os.environ.get("YCW_DEFAULT_TIMEOUT_MS", "180000"))
            ),
            tool_wait_timeout_sec=max(
                1.0, float(os.environ.get("YCW_TOOL_WAIT_TIMEOUT_SEC", "60.0"))
            ),
            shutdown_grace_sec=max(
                0.5, float(os.environ.get("YCW_SHUTDOWN_GRACE_SEC", "3.0"))
            ),
        )
