import type {
  SolarisCategoryDefinition,
  SolarisToolDefinition,
} from "@vrm/platform-contracts";
import {
  SOLARIS_ALL_TOOL_DEFINITIONS,
  SOLARIS_CATEGORY_DEFINITIONS,
} from "@vrm/shared";

export const SOLARIS_FALLBACK_CATEGORIES: readonly SolarisCategoryDefinition[] =
  SOLARIS_CATEGORY_DEFINITIONS;

export const SOLARIS_FALLBACK_TOOLS: readonly SolarisToolDefinition[] =
  SOLARIS_ALL_TOOL_DEFINITIONS;
