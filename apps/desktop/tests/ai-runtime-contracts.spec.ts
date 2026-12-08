import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AI_RUNTIME_PROTOCOL_VERSION } from "@vrm/platform-contracts";
import { redactSensitiveData } from "../electron/server/services/logger.js";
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
});
