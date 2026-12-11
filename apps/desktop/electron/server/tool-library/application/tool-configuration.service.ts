import type {
  SolarisSchemaField,
  SolarisToolConfiguration,
  SolarisToolDefinition,
} from "@vrm/platform-contracts";
import type { ToolDefinitionRegistry } from "../infrastructure/tool-definition-registry.js";
import type { ToolLibraryRepository } from "../infrastructure/tool-library-repository.js";
import {
  SOLARIS_READABLE_EXTENSION_SET,
  ToolLibrarySecurityError,
} from "../security/file-access-policy.js";

export class ToolConfigurationService {
  constructor(
    private readonly registry: ToolDefinitionRegistry,
    private readonly repository: ToolLibraryRepository,
  ) {}

  public getResolvedConfiguration(
    userId: string,
    toolId: string,
  ): SolarisToolConfiguration {
    const def = this.registry.getToolDefinition(toolId);
    if (!def) {
      throw new ToolLibrarySecurityError(
        "unknown_tool",
        `Unknown Solaris tool '${toolId}'.`,
        404,
      );
    }

    const stored = this.repository.getConfiguration(userId, toolId);
    const mergedValues = {
      ...def.defaultConfig,
      ...(stored?.values ?? {}),
    };

    return {
      toolId,
      userId,
      values: mergedValues,
      schemaVersion: stored?.schemaVersion ?? 1,
      updatedAt: stored?.updatedAt ?? new Date(0).toISOString(),
    };
  }

  public listResolvedConfigurations(
    userId: string,
  ): Record<string, SolarisToolConfiguration> {
    const storedMap = new Map(
      this.repository.listConfigurations(userId).map((c) => [c.toolId, c]),
    );
    const result: Record<string, SolarisToolConfiguration> = {};
    for (const def of this.registry.listTools()) {
      const stored = storedMap.get(def.id);
      result[def.id] = {
        toolId: def.id,
        userId,
        values: {
          ...def.defaultConfig,
          ...(stored?.values ?? {}),
        },
        schemaVersion: stored?.schemaVersion ?? 1,
        updatedAt: stored?.updatedAt ?? new Date(0).toISOString(),
      };
    }
    return result;
  }

  public updateConfiguration(
    userId: string,
    toolId: string,
    incomingValues: Record<string, unknown>,
  ): SolarisToolConfiguration {
    const def = this.registry.getToolDefinition(toolId);
    if (!def) {
      throw new ToolLibrarySecurityError(
        "unknown_tool",
        `Unknown Solaris tool '${toolId}'.`,
        404,
      );
    }

    if (
      !incomingValues ||
      typeof incomingValues !== "object" ||
      Array.isArray(incomingValues)
    ) {
      throw new ToolLibrarySecurityError(
        "invalid_configuration",
        "Configuration payload must be a JSON object.",
        400,
      );
    }

    const sanitized = this.validateAndSanitizeConfig(def, incomingValues);
    return this.repository.upsertConfiguration(userId, toolId, sanitized, 1);
  }

  public resetConfiguration(
    userId: string,
    toolId: string,
  ): SolarisToolConfiguration {
    const def = this.registry.getToolDefinition(toolId);
    if (!def) {
      throw new ToolLibrarySecurityError(
        "unknown_tool",
        `Unknown Solaris tool '${toolId}'.`,
        404,
      );
    }
    this.repository.deleteConfiguration(userId, toolId);
    return this.getResolvedConfiguration(userId, toolId);
  }

  private validateAndSanitizeConfig(
    def: SolarisToolDefinition,
    incoming: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...def.defaultConfig };
    const fieldByKey = new Map<string, SolarisSchemaField>(
      def.configSchema.map((f) => [f.key, f]),
    );

    for (const [key, rawVal] of Object.entries(incoming)) {
      const field = fieldByKey.get(key);
      if (!field) {
        throw new ToolLibrarySecurityError(
          "unknown_config_field",
          `Unsupported configuration field '${key}' for '${def.id}'.`,
          400,
        );
      }

      if (field.type === "boolean") {
        if (typeof rawVal !== "boolean") {
          throw new ToolLibrarySecurityError(
            "invalid_config_value",
            `Configuration '${field.label}' must be a boolean.`,
            400,
          );
        }
        out[key] = rawVal;
      } else if (field.type === "number") {
        if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) {
          throw new ToolLibrarySecurityError(
            "invalid_config_value",
            `Configuration '${field.label}' must be a finite number.`,
            400,
          );
        }
        const min = field.min ?? -Infinity;
        const max = field.max ?? Infinity;
        if (rawVal < min || rawVal > max) {
          throw new ToolLibrarySecurityError(
            "invalid_config_value",
            `Configuration '${field.label}' must be between ${min} and ${max}.`,
            400,
          );
        }
        out[key] = rawVal;
      } else if (field.type === "enum") {
        const strVal = typeof rawVal === "string" ? rawVal : "";
        const allowed = new Set(field.enumOptions?.map((o) => o.value) ?? []);
        if (!allowed.has(strVal)) {
          throw new ToolLibrarySecurityError(
            "invalid_config_value",
            `Configuration '${field.label}' has an invalid option '${strVal}'.`,
            400,
          );
        }
        out[key] = strVal;
      } else if (field.type === "array") {
        if (!Array.isArray(rawVal)) {
          throw new ToolLibrarySecurityError(
            "invalid_config_value",
            `Configuration '${field.label}' must be an array.`,
            400,
          );
        }
        if (key === "allowedExtensions") {
          const filtered = Array.from(
            new Set(
              rawVal
                .map((x) => String(x).trim().toLowerCase().replace(/^\./, ""))
                .filter((ext) => SOLARIS_READABLE_EXTENSION_SET.has(ext)),
            ),
          );
          if (filtered.length === 0) {
            throw new ToolLibrarySecurityError(
              "invalid_config_value",
              "At least one safe text extension must remain allowed.",
              400,
            );
          }
          out[key] = filtered;
        } else {
          out[key] = rawVal.map((x) => String(x).trim()).filter(Boolean);
        }
      } else {
        out[key] = String(rawVal ?? "").trim();
      }
    }

    return out;
  }
}
