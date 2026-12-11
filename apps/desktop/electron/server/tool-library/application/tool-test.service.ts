import type {
  SolarisSchemaField,
  SolarisToolDefinition,
  SolarisToolTestResult,
} from "@vrm/platform-contracts";
import type { AutonomousMemoryEngine } from "../../memory/engine/index.js";
import type { F12VisionAdapterService } from "../vision/f12-vision-adapter.service.js";
import type { OcrService } from "../vision/ocr.service.js";
import type { ScreenCaptureService } from "../screen/screen-capture.service.js";
import type { DirectoryGrantReader } from "../security/directory-grant-service.js";
import { ToolLibrarySecurityError } from "../security/file-access-policy.js";
import type { ToolDefinitionRegistry } from "../infrastructure/tool-definition-registry.js";
import type { ToolLibraryRepository } from "../infrastructure/tool-library-repository.js";
import type { ToolConfigurationService } from "./tool-configuration.service.js";

const DEFAULT_EXEC_TIMEOUT_MS = 5000;
const MAX_OUTPUT_BYTES = 128 * 1024;

export interface SolarisToolExecutionExtras {
  agentId?: string;
  conversationId?: string;
  confirmed?: boolean;
}

export class ToolTestService {
  constructor(
    private readonly registry: ToolDefinitionRegistry,
    private readonly configService: ToolConfigurationService,
    private readonly repository: ToolLibraryRepository,
    private readonly grantReader: DirectoryGrantReader,
    private readonly autonomousMemory?: AutonomousMemoryEngine,
    private readonly f12Vision?: F12VisionAdapterService,
    private readonly ocrService?: OcrService,
    private readonly screenCapture?: ScreenCaptureService,
  ) {}

  public async executeTest(
    userId: string,
    toolId: string,
    rawArgs: Record<string, unknown> = {},
    extras?: SolarisToolExecutionExtras,
  ): Promise<SolarisToolTestResult> {
    const startedAt = Date.now();
    const reg = this.registry.getRegistration(toolId);

    if (!reg) {
      return {
        success: false,
        toolId,
        durationMs: Date.now() - startedAt,
        error: {
          code: "unknown_tool",
          message: `Tool '${toolId}' is not registered in the Solaris Tool Catalog.`,
        },
      };
    }

    const args =
      rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
        ? rawArgs
        : {};
    const inputSummary = this.summarizeInput(args);

    try {
      const validatedArgs = this.validateInputs(reg.definition, args);
      const config = this.configService.getResolvedConfiguration(
        userId,
        toolId,
      );

      const timeoutMs =
        reg.definition.categoryId === "vision" ||
        reg.definition.categoryId === "screen"
          ? 16000
          : DEFAULT_EXEC_TIMEOUT_MS;
      const executionPromise = Promise.resolve(
        reg.handler(validatedArgs, config.values, {
          userId,
          tool: reg.definition,
          grantReader: this.grantReader,
          autonomousMemory: this.autonomousMemory,
          f12Vision: this.f12Vision,
          ocrService: this.ocrService,
          screenCapture: this.screenCapture,
          agentId: extras?.agentId,
          conversationId: extras?.conversationId,
          confirmed: extras?.confirmed,
        }),
      );

      let timer: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new ToolLibrarySecurityError(
              "execution_timeout",
              `Tool execution timed out after ${timeoutMs}ms.`,
              504,
            ),
          );
        }, timeoutMs);
      });

      const output = await Promise.race([
        executionPromise,
        timeoutPromise,
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });

      const serialized = JSON.stringify(output);
      if (
        serialized &&
        Buffer.byteLength(serialized, "utf8") > MAX_OUTPUT_BYTES
      ) {
        throw new ToolLibrarySecurityError(
          "output_size_exceeded",
          `Tool output exceeded maximum ${Math.round(MAX_OUTPUT_BYTES / 1024)} KB boundary.`,
          413,
          "Narrow the line limit, depth, or result cap before re-running.",
        );
      }

      const durationMs = Math.max(0, Date.now() - startedAt);
      const run = this.repository.recordTestRun({
        userId,
        toolId,
        status: "success",
        durationMs,
        inputSummary,
        resultSummary: this.summarizeOutput(output),
      });

      return {
        success: true,
        toolId,
        durationMs,
        output,
        run,
      };
    } catch (err) {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const code =
        err instanceof ToolLibrarySecurityError ? err.code : "execution_failed";
      const message =
        err instanceof ToolLibrarySecurityError
          ? err.message
          : "Tool execution encountered an unexpected runtime failure.";
      const remediation =
        err instanceof ToolLibrarySecurityError ? err.remediation : undefined;

      const run = this.repository.recordTestRun({
        userId,
        toolId,
        status: "error",
        durationMs,
        inputSummary,
        resultSummary: {},
        errorCode: code,
        errorMessage: message,
      });

      return {
        success: false,
        toolId,
        durationMs,
        error: {
          code,
          message,
          ...(remediation ? { remediation } : {}),
        },
        run,
      };
    }
  }

  private validateInputs(
    def: SolarisToolDefinition,
    args: Record<string, unknown>,
  ): Record<string, unknown> {
    const clean: Record<string, unknown> = {};

    for (const field of def.inputSchema) {
      const raw = args[field.key];
      const isMissing =
        raw === undefined ||
        raw === null ||
        (typeof raw === "string" && raw.trim() === "" && field.required);

      if (isMissing) {
        if (field.required) {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Missing required field '${field.label}'.`,
            400,
            field.uiHint?.helperText,
          );
        }
        if (field.defaultValue !== undefined) {
          clean[field.key] = field.defaultValue;
        }
        continue;
      }

      clean[field.key] = this.validateSingleField(field, raw);
    }

    return clean;
  }

  private validateSingleField(
    field: SolarisSchemaField,
    raw: unknown,
  ): unknown {
    switch (field.type) {
      case "string":
      case "file_path":
      case "directory_path": {
        if (typeof raw !== "string") {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Field '${field.label}' must be a string.`,
            400,
          );
        }
        return raw;
      }
      case "number": {
        const num = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isFinite(num)) {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Field '${field.label}' must be a valid number.`,
            400,
          );
        }
        if (field.min !== undefined && num < field.min) {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Field '${field.label}' must be >= ${field.min}.`,
            400,
          );
        }
        if (field.max !== undefined && num > field.max) {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Field '${field.label}' must be <= ${field.max}.`,
            400,
          );
        }
        return num;
      }
      case "boolean": {
        if (typeof raw !== "boolean") {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Field '${field.label}' must be a boolean.`,
            400,
          );
        }
        return raw;
      }
      case "enum": {
        if (typeof raw !== "string") {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Field '${field.label}' must be a string option.`,
            400,
          );
        }
        const allowed = new Set(field.enumOptions?.map((o) => o.value) ?? []);
        if (allowed.size > 0 && !allowed.has(raw)) {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Field '${field.label}' must be one of: ${Array.from(allowed).join(", ")}.`,
            400,
          );
        }
        return raw;
      }
      case "array": {
        if (!Array.isArray(raw)) {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Field '${field.label}' must be a list.`,
            400,
          );
        }
        return raw
          .slice(0, 50)
          .map((item) => String(item).trim())
          .filter(Boolean);
      }
      case "object": {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          throw new ToolLibrarySecurityError(
            "invalid_arguments",
            `Field '${field.label}' must be an object.`,
            400,
          );
        }
        return raw;
      }
    }
  }

  private summarizeInput(
    args: Record<string, unknown>,
  ): Record<string, unknown> {
    const summary: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(args)) {
      if (
        (key === "imageBase64" ||
          key === "imageBase64A" ||
          key === "imageBase64B") &&
        typeof val === "string"
      ) {
        summary[`${key}Bytes`] = Buffer.byteLength(val, "utf8");
        continue;
      }
      if (typeof val === "string") {
        summary[key] = val.length > 96 ? `${val.slice(0, 93)}...` : val;
      } else if (Array.isArray(val)) {
        summary[key] = val.slice(0, 10);
      } else if (typeof val === "number" || typeof val === "boolean") {
        summary[key] = val;
      }
    }
    return summary;
  }

  private summarizeOutput(
    output: Record<string, unknown>,
  ): Record<string, unknown> {
    const summary: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(output)) {
      // Never persist full file contents, memory capsules, images, or OCR screen text in SQLite test run history
      if (
        (key === "content" ||
          key === "capsuleText" ||
          key === "imageBase64" ||
          key === "ocrText" ||
          key === "text" ||
          key === "textSummary") &&
        typeof val === "string"
      ) {
        summary[`${key}PreviewChars`] = val.length;
        continue;
      }
      if (Array.isArray(val)) {
        summary[`${key}Count`] = val.length;
        continue;
      }
      if (typeof val === "string") {
        summary[key] = val.length > 120 ? `${val.slice(0, 117)}...` : val;
      } else if (
        typeof val === "number" ||
        typeof val === "boolean" ||
        val === null
      ) {
        summary[key] = val;
      } else if (val && typeof val === "object") {
        summary[key] = Object.keys(val as Record<string, unknown>);
      }
    }
    return summary;
  }
}
