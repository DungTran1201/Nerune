import type {
  SolarisCatalogSnapshot,
  SolarisToolDetailSnapshot,
} from "@vrm/platform-contracts";
import type { DirectoryGrantReader } from "../security/directory-grant-service.js";
import type { ToolDefinitionRegistry } from "../infrastructure/tool-definition-registry.js";
import type { ToolLibraryRepository } from "../infrastructure/tool-library-repository.js";
import type { ToolConfigurationService } from "./tool-configuration.service.js";

export class ToolCatalogService {
  constructor(
    private readonly registry: ToolDefinitionRegistry,
    private readonly configService: ToolConfigurationService,
    private readonly repository: ToolLibraryRepository,
    private readonly grantReader: DirectoryGrantReader,
  ) {}

  public getCatalogSnapshot(userId: string): SolarisCatalogSnapshot {
    const categories = this.registry.listCategories();
    const tools = this.registry.listTools();
    const configurations =
      this.configService.listResolvedConfigurations(userId);
    const grants = this.grantReader.listGrants();

    return {
      categories,
      tools,
      configurations,
      grants,
    };
  }

  public getToolDetail(
    userId: string,
    toolId: string,
  ): SolarisToolDetailSnapshot | null {
    const tool = this.registry.getToolDefinition(toolId);
    if (!tool) return null;

    const configuration = this.configService.getResolvedConfiguration(
      userId,
      toolId,
    );
    const recentRuns = this.repository.listTestRuns(userId, toolId, 12);
    const grants = this.grantReader.listGrants();

    return {
      tool,
      configuration,
      recentRuns,
      grants,
    };
  }
}
