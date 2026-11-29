import { createRequire } from "node:module";

export type LogLevel = "debug" | "info" | "warn" | "error";

const REDACT_KEYS = new Set([
  "apikey",
  "api_key",
  "authorization",
  "password",
  "currentpassword",
  "newpassword",
  "sessiontoken",
  "refreshtoken",
  "csrftoken",
  "secret",
  "token",
  "decryptedkey",
]);

const SECRET_VALUE_PATTERNS = [
  /sk-[A-Za-z0-9_-]{12,}/g,
  /sk-ant-[A-Za-z0-9_-]{12,}/g,
  /AIza[0-9A-Za-z_-]{16,}/g,
  /Bearer\s+[A-Za-z0-9._-]{12,}/gi,
];

/**
 * Redacts API keys, bearer tokens, and sensitive fields recursively before writing logs.
 */
export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[Truncated]";
  if (typeof value === "string") {
    let scrubbed = value;
    for (const pattern of SECRET_VALUE_PATTERNS) {
      scrubbed = scrubbed.replace(pattern, "[REDACTED]");
    }
    return scrubbed;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (REDACT_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSensitiveData(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  component: string;
  event: string;
  correlationId?: string;
  requestId?: string;
  meta?: Record<string, unknown>;
}

/**
 * Emits structured JSON logs to stderr with automatic secret scrubbing.
 */
export class StructuredLogger {
  constructor(private readonly component: string) {}

  public log(
    level: LogLevel,
    event: string,
    context?: {
      correlationId?: string;
      requestId?: string;
      meta?: Record<string, unknown>;
    },
  ): void {
    // Keep Vitest unit output clean unless explicitly requested or error severity
    if (
      (process.env.NODE_ENV === "test" || process.env.VITEST) &&
      level !== "error" &&
      process.env.YCW_VERBOSE_TEST_LOGS !== "1"
    ) {
      return;
    }

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      component: this.component,
      event,
      ...(context?.correlationId
        ? { correlationId: context.correlationId }
        : {}),
      ...(context?.requestId ? { requestId: context.requestId } : {}),
      ...(context?.meta
        ? {
            meta: redactSensitiveData(context.meta) as Record<string, unknown>,
          }
        : {}),
    };

    try {
      process.stderr.write(`${JSON.stringify(entry)}\n`);
    } catch {
      // Ignore broken stderr pipe on teardown
    }
  }

  public info(
    event: string,
    context?: {
      correlationId?: string;
      requestId?: string;
      meta?: Record<string, unknown>;
    },
  ): void {
    this.log("info", event, context);
  }

  public warn(
    event: string,
    context?: {
      correlationId?: string;
      requestId?: string;
      meta?: Record<string, unknown>;
    },
  ): void {
    this.log("warn", event, context);
  }

  public error(
    event: string,
    context?: {
      correlationId?: string;
      requestId?: string;
      meta?: Record<string, unknown>;
    },
  ): void {
    this.log("error", event, context);
  }
}

export function createLogger(component: string): StructuredLogger {
  return new StructuredLogger(component);
}

// Keep import referenced safely for CJS compatibility if needed
void createRequire;
