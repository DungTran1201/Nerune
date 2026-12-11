import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { ToolDefinitionRegistry } from "../electron/server/tool-library/infrastructure/tool-definition-registry.js";
import { ToolLibraryRepository } from "../electron/server/tool-library/infrastructure/tool-library-repository.js";
import { ToolConfigurationService } from "../electron/server/tool-library/application/tool-configuration.service.js";
import { ToolTestService } from "../electron/server/tool-library/application/tool-test.service.js";
import { SolarisDirectoryGrantRegistry } from "../electron/server/tool-library/security/directory-grant-service.js";

describe("F13 Solaris: Filesystem Tool Security & Read-Only Controls", () => {
  let db: DatabaseSync;
  let userId: string;
  let tempRoot: string;
  let outsideRoot: string;
  let grantRegistry: SolarisDirectoryGrantRegistry;
  let testService: ToolTestService;
  let configService: ToolConfigurationService;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    initSchema(db);
    const authService = new AuthService(db);
    const reg = await authService.register(
      "fsguard@example.com",
      "VeryStrongPassphrase123!",
      "FS Guard",
    );
    userId = reg.user.id;

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "solaris-fs-root-"));
    outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), "solaris-fs-out-"));

    fs.mkdirSync(path.join(tempRoot, "docs", "nested"), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, ".git"), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, "node_modules", "pkg"), {
      recursive: true,
    });

    fs.writeFileSync(
      path.join(tempRoot, "readme.txt"),
      "Line 1: Solaris safe text\nLine 2: Searchable token SOLARIS_OK\nLine 3: End",
      "utf8",
    );
    fs.writeFileSync(
      path.join(tempRoot, "docs", "nested", "guide.md"),
      "# Guide\nDetails here.",
      "utf8",
    );
    fs.writeFileSync(path.join(tempRoot, ".env"), "SECRET=do_not_leak", "utf8");
    fs.writeFileSync(path.join(tempRoot, "secret.pem"), "PRIVATE KEY", "utf8");
    fs.writeFileSync(
      path.join(tempRoot, ".git", "config"),
      "[core]\nrepositoryformatversion = 0",
      "utf8",
    );
    fs.writeFileSync(
      path.join(tempRoot, "binary.bin"),
      Buffer.from([0x00, 0x01, 0x02, 0xff]),
    );
    fs.writeFileSync(
      path.join(tempRoot, "large.txt"),
      "A".repeat(40 * 1024),
      "utf8",
    );
    fs.writeFileSync(
      path.join(outsideRoot, "outside-secret.txt"),
      "OUTSIDE_ROOT_DATA",
      "utf8",
    );

    grantRegistry = new SolarisDirectoryGrantRegistry();
    const registry = new ToolDefinitionRegistry();
    const repo = new ToolLibraryRepository(db);
    configService = new ToolConfigurationService(registry, repo);
    testService = new ToolTestService(
      registry,
      configService,
      repo,
      grantRegistry,
    );
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
    fs.rmSync(outsideRoot, { recursive: true, force: true });
  });

  it("rejects ungranted arbitrary paths and blocks system protected roots", async () => {
    const ungranted = await testService.executeTest(userId, "file_reader", {
      grantId: tempRoot,
      relativePath: "readme.txt",
    });
    expect(ungranted.success).toBe(false);
    expect(ungranted.error?.code).toBe("path_not_granted");

    const systemProtected =
      process.platform === "win32" ? "C:\\Windows" : "/etc";
    const sysGrant = grantRegistry.grantDirectory(systemProtected);
    expect(sysGrant.errorCode).toBe("sensitive_path_blocked");
    expect(sysGrant.grant).toBeUndefined();
  });

  it("blocks path traversal (../), absolute path injection, and null bytes", async () => {
    const grantRes = grantRegistry.grantDirectory(tempRoot);
    const grantId = grantRes.grant!.grantId;

    const traversal = await testService.executeTest(userId, "file_reader", {
      grantId,
      relativePath: "../outside-secret.txt",
    });
    expect(traversal.success).toBe(false);
    expect(traversal.error?.code).toBe("path_traversal_blocked");

    const absAttempt = await testService.executeTest(userId, "file_reader", {
      grantId,
      relativePath: path.join(outsideRoot, "outside-secret.txt"),
    });
    expect(absAttempt.success).toBe(false);
    expect(absAttempt.error?.code).toBe("path_traversal_blocked");

    const nullAttempt = await testService.executeTest(userId, "file_reader", {
      grantId,
      relativePath: "readme.txt\0.png",
    });
    expect(nullAttempt.success).toBe(false);
    expect(nullAttempt.error?.code).toBe("invalid_path_syntax");
  });

  it("filters out sensitive directories (.git, node_modules) and sensitive files (.env, .pem) in directory_explorer", async () => {
    const grantId = grantRegistry.grantDirectory(tempRoot).grant!.grantId;

    const res = await testService.executeTest(userId, "directory_explorer", {
      grantId,
      maxDepth: 3,
      maxEntries: 100,
    });

    expect(res.success).toBe(true);
    const entries = (res.output as any).entries as Array<{
      relativePath: string;
    }>;
    const paths = entries.map((e) => e.relativePath);
    expect(paths).toContain("readme.txt");
    expect(paths).toContain("docs/nested/guide.md");
    expect(paths.some((p) => p.includes(".git"))).toBe(false);
    expect(paths.some((p) => p.includes("node_modules"))).toBe(false);
    expect(paths.some((p) => p.includes(".env"))).toBe(false);
    expect(paths.some((p) => p.includes("secret.pem"))).toBe(false);
  });

  it("blocks direct reads of sensitive files, unsupported extensions, binary content, and oversized files", async () => {
    const grantId = grantRegistry.grantDirectory(tempRoot).grant!.grantId;

    const envRead = await testService.executeTest(userId, "file_reader", {
      grantId,
      relativePath: ".env",
    });
    expect(envRead.success).toBe(false);
    expect(envRead.error?.code).toBe("sensitive_path_blocked");

    const binRead = await testService.executeTest(userId, "file_reader", {
      grantId,
      relativePath: "binary.bin",
    });
    expect(binRead.success).toBe(false);
    expect(binRead.error?.code).toBe("unsupported_extension");

    configService.updateConfiguration(userId, "file_reader", {
      maxFileSizeKb: 16,
    });
    const largeRead = await testService.executeTest(userId, "file_reader", {
      grantId,
      relativePath: "large.txt",
    });
    expect(largeRead.success).toBe(false);
    expect(largeRead.error?.code).toBe("file_size_limit_exceeded");
  });

  it("detects and blocks symlink escapes when symlink creation is permitted", async () => {
    const grantId = grantRegistry.grantDirectory(tempRoot).grant!.grantId;
    const symlinkTarget = path.join(outsideRoot, "outside-secret.txt");
    const linkPath = path.join(tempRoot, "escape-link.txt");

    let created = false;
    try {
      fs.symlinkSync(symlinkTarget, linkPath, "file");
      created = true;
    } catch {
      created = false;
    }

    if (created) {
      const res = await testService.executeTest(userId, "file_reader", {
        grantId,
        relativePath: "escape-link.txt",
      });
      expect(res.success).toBe(false);
      expect(res.error?.code).toBe("symlink_escape");
    }
  });

  it("executes directory_explorer, file_search, file_metadata, and file_reader cleanly on authorized files", async () => {
    const grantId = grantRegistry.grantDirectory(tempRoot).grant!.grantId;

    const searchRes = await testService.executeTest(userId, "file_search", {
      grantId,
      contentQuery: "SOLARIS_OK",
      extensions: ["txt"],
      maxResults: 10,
    });
    expect(searchRes.success).toBe(true);
    expect((searchRes.output as any).matchCount).toBe(1);

    const metaRes = await testService.executeTest(userId, "file_metadata", {
      grantId,
      relativePath: "readme.txt",
      includeSha256: true,
    });
    expect(metaRes.success).toBe(true);
    expect((metaRes.output as any).sha256).toMatch(/^[a-f0-9]{64}$/);

    const readRes = await testService.executeTest(userId, "file_reader", {
      grantId,
      relativePath: "readme.txt",
      startLine: 1,
      maxLines: 2,
    });
    expect(readRes.success).toBe(true);
    expect((readRes.output as any).returnedLines).toBe(2);
    expect((readRes.output as any).truncated).toBe(true);
    expect((readRes.output as any).content).toContain("Solaris safe text");
  });
});
