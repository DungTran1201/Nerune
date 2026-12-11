import type {
  SolarisCategoryDefinition,
  SolarisCategoryId,
  SolarisToolDefinition,
} from "@vrm/platform-contracts";
import type { DirectoryGrantReader } from "../security/directory-grant-service.js";
import type { AutonomousMemoryEngine } from "../../memory/engine/index.js";
import type { InternetSearchService } from "../network/internet-search.service.js";
import type { ManagedBrowserService } from "../browser/managed-browser.service.js";
import { SOLARIS_SYSTEM_CATEGORIES } from "../catalog/categories.js";
import { SOLARIS_SYSTEM_TOOLS } from "../catalog/system/system-tools.js";
import { SOLARIS_FILESYSTEM_TOOLS } from "../catalog/filesystem/filesystem-tools.js";
import { SOLARIS_MEMORY_TOOLS } from "../catalog/memory/memory-tools.js";
import { SOLARIS_INTERNET_TOOLS } from "../catalog/internet/internet-tools.js";
import { SOLARIS_BROWSER_TOOLS } from "../catalog/browser/browser-tools.js";

export interface SolarisToolHandlerContext {
  userId: string;
  tool: SolarisToolDefinition;
  grantReader: DirectoryGrantReader;
  autonomousMemory?: AutonomousMemoryEngine;
  internetSearch?: InternetSearchService;
  managedBrowser?: ManagedBrowserService;
  agentId?: string;
  conversationId?: string;
  confirmed?: boolean;
}

export type SolarisToolHandler = (
  args: Record<string, unknown>,
  config: Record<string, unknown>,
  context: SolarisToolHandlerContext,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

export interface SolarisToolRegistration {
  definition: SolarisToolDefinition;
  handler: SolarisToolHandler;
}

export class ToolDefinitionRegistry {
  private readonly categories = new Map<
    SolarisCategoryId,
    SolarisCategoryDefinition
  >();
  private readonly tools = new Map<string, SolarisToolRegistration>();

  constructor() {
    for (const cat of SOLARIS_SYSTEM_CATEGORIES) {
      this.categories.set(cat.id, cat);
    }
    for (const reg of [
      ...SOLARIS_SYSTEM_TOOLS,
      ...SOLARIS_FILESYSTEM_TOOLS,
      ...SOLARIS_MEMORY_TOOLS,
      ...SOLARIS_INTERNET_TOOLS,
      ...SOLARIS_BROWSER_TOOLS,
    ]) {
      this.tools.set(reg.definition.id, reg);
    }
  }

  public listCategories(): SolarisCategoryDefinition[] {
    const counts = new Map<SolarisCategoryId, number>();
    for (const reg of this.tools.values()) {
      const catId = reg.definition.categoryId;
      counts.set(catId, (counts.get(catId) ?? 0) + 1);
    }
    // Never expose empty placeholder categories without registered tools
    return Array.from(this.categories.values()).filter(
      (cat) => (counts.get(cat.id) ?? 0) > 0,
    );
  }

  public getCategory(
    categoryId: SolarisCategoryId,
  ): SolarisCategoryDefinition | null {
    return this.categories.get(categoryId) ?? null;
  }

  public listTools(): SolarisToolDefinition[] {
    return Array.from(this.tools.values()).map((r) => r.definition);
  }

  public listToolsByCategory(
    categoryId: SolarisCategoryId,
  ): SolarisToolDefinition[] {
    return this.listTools().filter((t) => t.categoryId === categoryId);
  }

  public getToolDefinition(toolId: string): SolarisToolDefinition | null {
    return this.tools.get(toolId)?.definition ?? null;
  }

  public getRegistration(toolId: string): SolarisToolRegistration | null {
    return this.tools.get(toolId) ?? null;
  }
}
