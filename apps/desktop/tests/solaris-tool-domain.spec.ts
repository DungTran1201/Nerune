import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { createServer } from "../electron/server/server.js";
import { ToolDefinitionRegistry } from "../electron/server/tool-library/infrastructure/tool-definition-registry.js";
import { ToolLibraryRepository } from "../electron/server/tool-library/infrastructure/tool-library-repository.js";
import { ToolConfigurationService } from "../electron/server/tool-library/application/tool-configuration.service.js";
import { ToolTestService } from "../electron/server/tool-library/application/tool-test.service.js";
import { SolarisDirectoryGrantRegistry } from "../electron/server/tool-library/security/directory-grant-service.js";

describe("F13 Solaris: Tool Catalog Domain, Migration 013, System Tools & Legacy Preservation", () => {
  let db: DatabaseSync;
  let authService: AuthService;
  let userId: string;
  let sessionToken: string;
  let csrfToken: string;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    initSchema(db);
    authService = new AuthService(db);
    const reg = await authService.register(
      "solaris@example.com",
      "VeryStrongPassphrase123!",
      "Solaris Tester",
    );
    userId = reg.user.id;
    sessionToken = reg.sessionToken;
    csrfToken = reg.csrfToken;
  });

  afterEach(() => {
    db.close();
  });

  it("registers system-managed System, Filesystem, Memory, Vision and Screen categories without empty placeholder categories", () => {
    const registry = new ToolDefinitionRegistry();
    const categories = registry.listCategories();
    expect(categories.map((c) => c.id)).toEqual([
      "system",
      "filesystem",
      "memory",
      "vision",
      "screen",
    ]);

    const tools = registry.listTools();
    expect(tools).toHaveLength(22);
    expect(registry.listToolsByCategory("system").map((t) => t.id)).toEqual([
      "system_info",
      "resource_monitor",
      "process_inspector",
    ]);
    expect(registry.listToolsByCategory("filesystem").map((t) => t.id)).toEqual(
      ["directory_explorer", "file_search", "file_metadata", "file_reader"],
    );
    expect(registry.listToolsByCategory("memory").map((t) => t.id)).toEqual([
      "memory_hybrid_search",
      "memory_topic_explorer",
      "knowledge_ingest_preview",
      "knowledge_ingest_manage",
      "knowledge_sources_governance",
    ]);
    expect(registry.listToolsByCategory("vision").map((t) => t.id)).toEqual([
      "vision_detect_objects",
      "vision_segment_image",
      "vision_estimate_pose",
      "vision_analyze_image",
      "vision_read_text",
    ]);
    expect(registry.listToolsByCategory("screen").map((t) => t.id)).toEqual([
      "screen_capture",
      "screen_read_text",
      "screen_detect_elements",
      "screen_understand",
      "screen_compare",
    ]);
  });

  it("preserves legacy F08 ToolExecutor, tools table, and agent_tools associations unchanged", async () => {
    const companionRepo = new CompanionRepository(db);
    const legacyExecutor = new ToolExecutor(companionRepo);
    const legacyTools = companionRepo.listTools(userId);
    expect(legacyTools.length).toBeGreaterThanOrEqual(3);

    const activeAgent = companionRepo.getActiveAgent(userId);
    expect(activeAgent?.associatedToolIds.length).toBeGreaterThanOrEqual(1);

    const diagTool = legacyTools.find((t) => t.name.includes("Diagnostics"))!;
    const legacyRes = await legacyExecutor.execute(userId, diagTool.id, {
      toolId: diagTool.id,
      args: { detail: "summary" },
    });
    expect(legacyRes.success).toBe(true);
  });

  it("validates configuration updates, blocks unsafe extension injection, and resets cleanly", () => {
    const registry = new ToolDefinitionRegistry();
    const repo = new ToolLibraryRepository(db);
    const configService = new ToolConfigurationService(registry, repo);

    const updated = configService.updateConfiguration(userId, "file_reader", {
      maxFileSizeKb: 128,
      allowedExtensions: ["md", "txt", "exe", ".pem"],
    });

    expect(updated.values.maxFileSizeKb).toBe(128);
    expect(updated.values.allowedExtensions).toEqual(["md", "txt"]);

    expect(() =>
      configService.updateConfiguration(userId, "file_reader", {
        maxFileSizeKb: 999999,
      }),
    ).toThrow(/between/i);

    const reset = configService.resetConfiguration(userId, "file_reader");
    expect(reset.values.maxFileSizeKb).toBe(512);
  });

  it("executes real System tools and records sanitized test history in Migration 013", async () => {
    const registry = new ToolDefinitionRegistry();
    const repo = new ToolLibraryRepository(db);
    const configService = new ToolConfigurationService(registry, repo);
    const grants = new SolarisDirectoryGrantRegistry();
    const testService = new ToolTestService(
      registry,
      configService,
      repo,
      grants,
    );

    const sysInfo = await testService.executeTest(userId, "system_info", {
      section: "all",
      includeHardwareProbe: true,
    });
    expect(sysInfo.success).toBe(true);
    expect((sysInfo.output as any).os.platform).toBe(process.platform);
    expect((sysInfo.output as any).cpu.logicalCores).toBeGreaterThanOrEqual(1);

    const resMon = await testService.executeTest(userId, "resource_monitor", {
      sampleWindowMs: 60,
      includeDisk: true,
      includeGpu: false,
    });
    expect(resMon.success).toBe(true);
    expect((resMon.output as any).ram.totalMb).toBeGreaterThan(0);
    expect((resMon.output as any).gpu.detected).toBe(false);

    const procRes = await testService.executeTest(userId, "process_inspector", {
      limit: 5,
      sortBy: "memory",
    });
    expect(procRes.success).toBe(true);
    expect((procRes.output as any).count).toBeGreaterThanOrEqual(1);

    const unknown = await testService.executeTest(userId, "does_not_exist", {});
    expect(unknown.success).toBe(false);
    expect(unknown.error?.code).toBe("unknown_tool");

    const history = repo.listTestRuns(userId, "system_info");
    expect(history).toHaveLength(1);
    expect(history[0]?.status).toBe("success");
  });

  it("serves isolated /api/v1/tool-library/* routes with auth and CSRF enforcement", async () => {
    const server = createServer({ db });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const unauth = await fetch(`${baseUrl}/api/v1/tool-library/catalog`);
      expect(unauth.status).toBe(401);

      const catRes = await fetch(`${baseUrl}/api/v1/tool-library/catalog`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      expect(catRes.status).toBe(200);
      const catalog = (await catRes.json()) as any;
      expect(catalog.categories).toHaveLength(5);
      expect(catalog.tools).toHaveLength(22);

      // Missing CSRF on mutation must be rejected with 403
      const noCsrf = await fetch(
        `${baseUrl}/api/v1/tool-library/tools/system_info/test`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${sessionToken}`,
          },
          body: JSON.stringify({ args: { section: "os" } }),
        },
      );
      expect(noCsrf.status).toBe(403);

      const testRes = await fetch(
        `${baseUrl}/api/v1/tool-library/tools/system_info/test`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${sessionToken}`,
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify({ args: { section: "os" } }),
        },
      );
      expect(testRes.status).toBe(200);
      const testJson = (await testRes.json()) as any;
      expect(testJson.success).toBe(true);
      expect(testJson.output.os.platform).toBe(process.platform);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
