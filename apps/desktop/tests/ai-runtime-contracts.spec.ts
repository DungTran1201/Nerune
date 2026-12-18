import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AI_RUNTIME_PROTOCOL_VERSION } from "@vrm/platform-contracts";
import {
  createExecutionTrace,
  createLogger,
  redactSensitiveData,
} from "../electron/server/services/logger.js";
import {
  sanitizeToolFunctionName,
  toToolJsonSchema,
} from "../electron/server/tool-executor.js";

describe("Phase 01 Contracts: AI Runtime Schemas, Sanitization & Secret Redaction", () => {
  const schemaDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../schemas/ai-runtime",
  );

  it("validates all schemas/ai-runtime/*.schema.json parse cleanly and match protocol version", () => {
    const files = [
      "protocol-envelope.schema.json",
      "chat-turn.schema.json",
      "tool-execution.schema.json",
      "memory-retrieval.schema.json",
      "autonomous-memory.schema.json",
      "agent-vision.schema.json",
      "runtime-lifecycle.schema.json",
    ];

    for (const file of files) {
      const fullPath = path.join(schemaDir, file);
      expect(fs.existsSync(fullPath)).toBe(true);
      const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
      expect(parsed.$schema).toContain("json-schema.org/draft/2020-12");
      if (file === "protocol-envelope.schema.json") {
        expect(parsed.properties.protocolVersion.const).toBe(
          AI_RUNTIME_PROTOCOL_VERSION,
        );
        expect(parsed.properties.type.enum).toContain("memory_route_request");
        expect(parsed.properties.type.enum).toContain("memory_route_result");
        expect(parsed.properties.type.enum).toContain("vision_load_model");
        expect(parsed.properties.type.enum).toContain("vision_infer_frame");
        expect(parsed.properties.type.enum).toContain("vision_unload_model");
      }
      if (file === "autonomous-memory.schema.json") {
        expect(parsed.$defs.TrustState.enum).toEqual([
          "unverified",
          "corroborated",
          "contested",
          "retracted",
        ]);
        expect(parsed.$defs.PrivacyClassification.enum).toEqual([
          "public_profile",
          "standard",
          "sensitive",
          "restricted",
        ]);
        expect(parsed.$defs.VisibilityScope.enum).toEqual([
          "user_global",
          "agent_scoped",
          "user_private",
        ]);
      }
    }
  });

  it("normalizes tool function names into provider-safe identifiers and JSON Schemas", () => {
    expect(sanitizeToolFunctionName("Avatar Expression Engine")).toBe(
      "avatar_expression_engine",
    );
    expect(sanitizeToolFunctionName("123-Metric Tool!")).toBe(
      "tool_123-metric_tool",
    );

    const schema = toToolJsonSchema({
      expression: {
        type: "string",
        description: "Target mood",
        required: true,
        enum: ["happy", "neutral"],
      },
      intensity: {
        type: "number",
        description: "Strength",
        default: 0.8,
      },
    });

    expect(schema).toEqual({
      type: "object",
      properties: {
        expression: {
          type: "string",
          description: "Target mood",
          enum: ["happy", "neutral"],
        },
        intensity: {
          type: "number",
          description: "Strength",
          default: 0.8,
        },
      },
      required: ["expression"],
    });
  });

  it("redacts API keys, bearer tokens, and secret keys recursively before logging", () => {
    const scrubbed = redactSensitiveData({
      apiKey: "AIzaSySecretTestKey1234567890abcd",
      nested: {
        authorization: "Bearer sk-proj-supersecret123456789",
        note: "Failed calling with AIzaSyAnotherLeak1234567890 and sk-ant-api03-secret12345",
      },
    }) as any;

    expect(scrubbed.apiKey).toBe("[REDACTED]");
    expect(scrubbed.nested.authorization).toBe("[REDACTED]");
    expect(scrubbed.nested.note).not.toContain("AIzaSy");
    expect(scrubbed.nested.note).not.toContain("sk-ant-api03");
    expect(scrubbed.nested.note).toContain("[REDACTED]");
  });

  it("emits real-time numbered execution flow steps and per-step timings", async () => {
    const prevVerbose = process.env.YCW_VERBOSE_TEST_LOGS;
    const prevColor = process.env.YCW_LOG_COLOR;
    const prevFormat = process.env.YCW_LOG_FORMAT;
    const chunks: string[] = [];
    const origWrite = process.stderr.write.bind(process.stderr);

    process.env.YCW_VERBOSE_TEST_LOGS = "1";
    process.env.YCW_LOG_COLOR = "0";
    delete process.env.YCW_LOG_FORMAT;
    (process.stderr as any).write = (chunk: string | Uint8Array) => {
      chunks.push(
        typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
      );
      return true;
    };

    try {
      const testLogger = createLogger("ChatRoutes");
      const trace = createExecutionTrace(testLogger, {
        correlationId: "corr-99887766",
        requestId: "req-step-1",
      });

      const syncVal = trace.measureSync(
        "intent_routing",
        () => "knowledge_query",
        {
          service: "ContextComposer.routeIntent",
          describeOutput: (intent) => ({ intent }),
        },
      );
      expect(syncVal).toBe("knowledge_query");

      await trace.measureAsync(
        "sidecar_call",
        async () => {
          await new Promise((r) => setTimeout(r, 15));
          return { ok: true };
        },
        {
          service: "PythonSidecarGateway",
          describeOutput: (r) => r,
        },
      );

      const breakdown = trace.getStepBreakdown();
      expect(Object.keys(breakdown)).toEqual([
        "intent_routing",
        "sidecar_call",
      ]);
      expect(breakdown.sidecar_call).toBeGreaterThanOrEqual(5);

      const prettyOut = chunks.join("");
      expect(prettyOut).toContain("step=1.intent_routing");
      expect(prettyOut).toContain("step=2.sidecar_call");
      expect(prettyOut).toContain("corr=corr-998");
      expect(prettyOut).toContain("req=req-step-1");
      expect(prettyOut).toContain("@");

      chunks.length = 0;
      process.env.YCW_LOG_FORMAT = "json";
      trace.step("persist_reply", {
        service: "ConversationService",
        durationMs: 4.3,
        output: { saved: true },
      });
      const jsonLine = JSON.parse(chunks.join("").trim());
      expect(jsonLine.step).toBe("3.persist_reply");
      expect(jsonLine.durationMs).toBe(4.3);
      expect(typeof jsonLine.elapsedMs).toBe("number");
    } finally {
      (process.stderr as any).write = origWrite;
      if (prevVerbose === undefined) delete process.env.YCW_VERBOSE_TEST_LOGS;
      else process.env.YCW_VERBOSE_TEST_LOGS = prevVerbose;
      if (prevColor === undefined) delete process.env.YCW_LOG_COLOR;
      else process.env.YCW_LOG_COLOR = prevColor;
      if (prevFormat === undefined) delete process.env.YCW_LOG_FORMAT;
      else process.env.YCW_LOG_FORMAT = prevFormat;
    }
  });
});
