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
 * Scrubs secret patterns from a single raw string without mutating ANSI styling or structure.
 */
export function scrubTextSecrets(text: string): string {
  let scrubbed = text;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, "[REDACTED]");
  }
  return scrubbed;
}

/**
 * Redacts API keys, bearer tokens, sensitive fields, and truncates huge strings/base64 payloads before logging.
 */
export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[Truncated]";
  if (typeof value === "string") {
    const scrubbed = scrubTextSecrets(value);
    if (scrubbed.length > 260) {
      return `${scrubbed.slice(0, 260)}... (${scrubbed.length} chars)`;
    }
    return scrubbed;
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, 20)
      .map((item) => redactSensitiveData(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const lower = k.toLowerCase();
      if (REDACT_KEYS.has(lower)) {
        out[k] = "[REDACTED]";
      } else if (lower === "database64" && typeof v === "string") {
        out[k] = `[base64 omitted: ${v.length} chars]`;
      } else {
        out[k] = redactSensitiveData(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export interface LogContext {
  system?: string;
  service?: string;
  step?: string;
  correlationId?: string;
  requestId?: string;
  durationMs?: number;
  elapsedMs?: number;
  input?: Record<string, unknown> | unknown;
  output?: Record<string, unknown> | unknown;
  meta?: Record<string, unknown>;
}

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  system: string;
  component: string;
  service?: string;
  step?: string;
  event: string;
  correlationId?: string;
  requestId?: string;
  durationMs?: number;
  elapsedMs?: number;
  input?: unknown;
  output?: unknown;
  meta?: Record<string, unknown>;
}

const LOG_LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function getMinLogLevelWeight(): number {
  const raw = (process.env.YCW_LOG_LEVEL || "info").trim().toLowerCase();
  if (raw in LOG_LEVEL_WEIGHT) {
    return LOG_LEVEL_WEIGHT[raw as LogLevel];
  }
  return LOG_LEVEL_WEIGHT.info;
}

function roundMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return ms < 10 ? Number(ms.toFixed(1)) : Math.round(ms);
}

const ANSI = {
  reset: "\x1b[0m",
  dim: "\x1b[90m",
  bold: "\x1b[1m",
  cyan: "\x1b[36m",
  magenta: "\x1b[35m",
  blue: "\x1b[34m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  redBold: "\x1b[1;31m",
} as const;

function colorsEnabled(): boolean {
  return !process.env.NO_COLOR && process.env.YCW_LOG_COLOR !== "0";
}

function paint(text: string, code: string, enabled: boolean): string {
  return enabled ? `${code}${text}${ANSI.reset}` : text;
}

function formatReadableTimestamp(iso: string): string {
  const d = new Date(iso);
  if (!Number.isNaN(d.getTime())) {
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    const mmm = String(d.getMilliseconds()).padStart(3, "0");
    return `${hh}:${mm}:${ss}.${mmm}`;
  }
  const timePart = iso.includes("T") ? iso.split("T")[1] || iso : iso;
  return timePart.replace("Z", "");
}

function formatCompactPayload(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  if (typeof value === "string") return value;
  if (typeof value !== "object" || Array.isArray(value)) {
    return JSON.stringify(value);
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return "{}";
  return entries
    .map(([k, v]) => {
      if (v === null || v === undefined) return `${k}=${String(v)}`;
      if (typeof v === "string") {
        const quoted =
          v.length === 0 || /\s/.test(v) || v.includes("=")
            ? JSON.stringify(v)
            : v;
        return `${k}=${quoted}`;
      }
      if (typeof v === "number" || typeof v === "boolean") {
        return `${k}=${String(v)}`;
      }
      return `${k}=${JSON.stringify(v)}`;
    })
    .join(" ");
}

function formatPrettyLog(entry: LogEntry): string {
  const color = colorsEnabled();
  const lvlRaw = entry.level.toUpperCase().padEnd(5, " ");
  const lvlColor =
    entry.level === "error"
      ? ANSI.redBold
      : entry.level === "warn"
        ? ANSI.yellow
        : entry.level === "debug"
          ? ANSI.dim
          : ANSI.green;
  const sysColor = entry.system.startsWith("PY-") ? ANSI.magenta : ANSI.cyan;
  const svc = entry.service ? ` -> ${entry.service}` : "";
  const sysBracket = `[${entry.system} | ${entry.component}${svc}]`;

  const ids = [
    entry.step ? `step=${entry.step}` : "",
    entry.correlationId ? `corr=${entry.correlationId.slice(0, 8)}` : "",
    entry.requestId ? `req=${entry.requestId}` : "",
    typeof entry.durationMs === "number" ? `+${entry.durationMs}ms` : "",
    typeof entry.elapsedMs === "number" ? `@${entry.elapsedMs}ms` : "",
  ]
    .filter(Boolean)
    .join(" | ");
  const suffix = ids ? ` ${paint(`(${ids})`, ANSI.dim, color)}` : "";

  const header = `${paint(`[${formatReadableTimestamp(entry.timestamp)}]`, ANSI.dim, color)} ${paint(`[${lvlRaw}]`, lvlColor, color)} ${paint(sysBracket, sysColor, color)} ${paint(entry.event, ANSI.bold, color)}${suffix}`;

  const detailRows: Array<{ label: string; labelColor: string; text: string }> =
    [];
  if (entry.input !== undefined) {
    detailRows.push({
      label: "input :",
      labelColor: ANSI.blue,
      text: formatCompactPayload(entry.input),
    });
  }
  if (entry.output !== undefined) {
    const outObj =
      entry.output && typeof entry.output === "object"
        ? (entry.output as Record<string, unknown>)
        : undefined;
    const isErrOut =
      entry.level === "error" ||
      entry.level === "warn" ||
      (outObj &&
        ((typeof outObj.status === "number" && outObj.status >= 400) ||
          (typeof outObj.httpStatus === "number" && outObj.httpStatus >= 400) ||
          outObj.code !== undefined));
    detailRows.push({
      label: "output:",
      labelColor: isErrOut ? ANSI.redBold : ANSI.green,
      text: formatCompactPayload(entry.output),
    });
  }
  if (entry.meta !== undefined) {
    detailRows.push({
      label: "meta  :",
      labelColor: ANSI.cyan,
      text: formatCompactPayload(entry.meta),
    });
  }

  const lines = [header];
  detailRows.forEach((row, idx) => {
    const branch = idx === detailRows.length - 1 ? "  └─ " : "  ├─ ";
    lines.push(
      `${paint(branch, ANSI.dim, color)}${paint(row.label, row.labelColor, color)} ${row.text}`,
    );
  });
  return `${lines.join("\n")}\n`;
}

/**
 * Emits human-readable (or JSON via YCW_LOG_FORMAT=json) redacted logs to stderr.
 */
export class StructuredLogger {
  constructor(
    private readonly component: string,
    private readonly defaultSystem = "TS-ControlPlane",
  ) {}

  public log(level: LogLevel, event: string, context?: LogContext): void {
    // Keep Vitest unit output clean unless explicitly requested or error severity
    if (
      (process.env.NODE_ENV === "test" || process.env.VITEST) &&
      level !== "error" &&
      process.env.YCW_VERBOSE_TEST_LOGS !== "1"
    ) {
      return;
    }

    if (LOG_LEVEL_WEIGHT[level] < getMinLogLevelWeight()) {
      return;
    }

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      system: context?.system || this.defaultSystem,
      component: this.component,
      ...(context?.service ? { service: context.service } : {}),
      ...(context?.step ? { step: context.step } : {}),
      event,
      ...(context?.correlationId
        ? { correlationId: context.correlationId }
        : {}),
      ...(context?.requestId ? { requestId: context.requestId } : {}),
      ...(typeof context?.durationMs === "number"
        ? { durationMs: roundMs(context.durationMs) }
        : {}),
      ...(typeof context?.elapsedMs === "number"
        ? { elapsedMs: roundMs(context.elapsedMs) }
        : {}),
      ...(context?.input !== undefined
        ? { input: redactSensitiveData(context.input) }
        : {}),
      ...(context?.output !== undefined
        ? { output: redactSensitiveData(context.output) }
        : {}),
      ...(context?.meta
        ? {
            meta: redactSensitiveData(context.meta) as Record<string, unknown>,
          }
        : {}),
    };

    try {
      const formatted =
        process.env.YCW_LOG_FORMAT === "json"
          ? `${JSON.stringify(entry)}\n`
          : formatPrettyLog(entry);
      process.stderr.write(formatted);
    } catch {
      // Ignore broken stderr pipe on teardown
    }
  }

  public debug(event: string, context?: LogContext): void {
    this.log("debug", event, context);
  }

  public info(event: string, context?: LogContext): void {
    this.log("info", event, context);
  }

  public warn(event: string, context?: LogContext): void {
    this.log("warn", event, context);
  }

  public error(event: string, context?: LogContext): void {
    this.log("error", event, context);
  }
}

export function createLogger(
  component: string,
  defaultSystem = "TS-ControlPlane",
): StructuredLogger {
  return new StructuredLogger(component, defaultSystem);
}

/**
 * Tracks real-time step-by-step execution flow and exact per-step timings
 * inside a request or background workflow.
 */
export class ExecutionFlowTracer {
  private readonly flowStart = performance.now();
  private lastMark = this.flowStart;
  private stepCount = 0;
  private readonly stepTimings: Record<string, number> = {};

  constructor(
    private readonly log: StructuredLogger,
    private readonly baseContext: Pick<
      LogContext,
      "system" | "correlationId" | "requestId"
    > = {},
  ) {}

  public elapsedMs(): number {
    return roundMs(performance.now() - this.flowStart);
  }

  public step(
    name: string,
    options?: {
      event?: string;
      service?: string;
      level?: LogLevel;
      durationMs?: number;
      input?: LogContext["input"];
      output?: LogContext["output"];
      meta?: Record<string, unknown>;
    },
  ): number {
    const now = performance.now();
    const stepMs =
      typeof options?.durationMs === "number"
        ? roundMs(options.durationMs)
        : roundMs(now - this.lastMark);
    this.lastMark = now;
    this.stepCount += 1;
    this.stepTimings[name] = stepMs;

    this.log.log(options?.level ?? "info", options?.event ?? "flow_step", {
      ...this.baseContext,
      service: options?.service,
      step: `${this.stepCount}.${name}`,
      durationMs: stepMs,
      elapsedMs: roundMs(now - this.flowStart),
      ...(options?.input !== undefined ? { input: options.input } : {}),
      ...(options?.output !== undefined ? { output: options.output } : {}),
      ...(options?.meta !== undefined ? { meta: options.meta } : {}),
    });
    return stepMs;
  }

  public measureSync<T>(
    name: string,
    fn: () => T,
    options?: {
      service?: string;
      input?: LogContext["input"];
      describeOutput?: (result: T) => LogContext["output"];
      meta?: Record<string, unknown>;
    },
  ): T {
    const t0 = performance.now();
    try {
      const result = fn();
      this.step(name, {
        service: options?.service,
        durationMs: performance.now() - t0,
        input: options?.input,
        output: options?.describeOutput
          ? options.describeOutput(result)
          : undefined,
        meta: options?.meta,
      });
      return result;
    } catch (err: any) {
      this.step(name, {
        event: "flow_step_failed",
        level: "warn",
        service: options?.service,
        durationMs: performance.now() - t0,
        input: options?.input,
        output: { error: err?.message || String(err) },
        meta: options?.meta,
      });
      throw err;
    }
  }

  public async measureAsync<T>(
    name: string,
    fn: () => Promise<T>,
    options?: {
      service?: string;
      input?: LogContext["input"];
      describeOutput?: (result: T) => LogContext["output"];
      meta?: Record<string, unknown>;
    },
  ): Promise<T> {
    const t0 = performance.now();
    try {
      const result = await fn();
      this.step(name, {
        service: options?.service,
        durationMs: performance.now() - t0,
        input: options?.input,
        output: options?.describeOutput
          ? options.describeOutput(result)
          : undefined,
        meta: options?.meta,
      });
      return result;
    } catch (err: any) {
      this.step(name, {
        event: "flow_step_failed",
        level: "warn",
        service: options?.service,
        durationMs: performance.now() - t0,
        input: options?.input,
        output: { error: err?.message || String(err) },
        meta: options?.meta,
      });
      throw err;
    }
  }

  public getStepBreakdown(): Record<string, number> {
    return { ...this.stepTimings };
  }
}

export function createExecutionTrace(
  log: StructuredLogger,
  baseContext?: Pick<LogContext, "system" | "correlationId" | "requestId">,
): ExecutionFlowTracer {
  return new ExecutionFlowTracer(log, baseContext);
}

// Keep import referenced safely for CJS compatibility if needed
void createRequire;
