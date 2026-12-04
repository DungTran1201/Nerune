import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  IngestGrantRegistry,
  IngestSecurityError,
  isBlockedSensitiveFileName,
  isPathContained,
} from "../electron/main/ingest-grant-registry.js";
import {
  isBlockedChatAttachmentName,
  processSelectedFile,
} from "../src/workspace/chat/attachment-processor.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

describe("P1 Document Ingestion Security & Grant Registry", () => {
  it("blocks .env, key, pem, sqlite, and credential filenames in both Scanner and Chat attachment-processor", async () => {
    const blockedNames = [
      ".env",
      ".env.local",
      "prod.env",
      "server.key",
      "cert.pem",
      "id_rsa",
      "vrm.db",
      "local.sqlite",
      "credentials.json",
    ];

    for (const name of blockedNames) {
      expect(isBlockedSensitiveFileName(name)).toBe(true);
    }

    expect(isBlockedChatAttachmentName(".env")).toBe(true);
    expect(isBlockedChatAttachmentName(".env.production")).toBe(true);
    expect(isBlockedChatAttachmentName("notes.md")).toBe(false);

    const envFile = new File(
      ["GEMINI_API_KEY=AIzaSyDummySecretValue123456"],
      ".env",
      {
        type: "text/plain",
      },
    );
    await expect(processSelectedFile(envFile)).rejects.toThrow(/blocked/i);
  });

  it("scans mixed folders safely, filters blocked directories/files, and enforces caps", () => {
    const root = makeTempDir("ycw-ingest-scan-");
    fs.mkdirSync(path.join(root, ".git"), { recursive: true });
    fs.mkdirSync(path.join(root, "node_modules", "pkg"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs"), { recursive: true });

    fs.writeFileSync(path.join(root, ".git", "config.txt"), "git config");
    fs.writeFileSync(
      path.join(root, "node_modules", "pkg", "readme.md"),
      "# ignored",
    );
    fs.writeFileSync(
      path.join(root, ".env"),
      "OPENAI_API_KEY=sk-1234567890abcd",
    );
    fs.writeFileSync(
      path.join(root, "docs", "notes.md"),
      "# Companion Notes\nI love coffee.",
    );
    fs.writeFileSync(
      path.join(root, "docs", "helper.py"),
      "def greet():\n    return 'hi'\n",
    );
    fs.writeFileSync(path.join(root, "docs", "archive.zip"), "binary");

    const registry = new IngestGrantRegistry({ maxTextFileBytes: 1024 * 1024 });
    const grant = registry.createGrantFromDirectory(root);

    expect(grant.canceled).toBe(false);
    expect(grant.grantId).toBeTruthy();

    const ready = grant.files.filter((f) => f.status === "ready");
    expect(ready.map((f) => f.relativePath).sort()).toEqual([
      "docs/helper.py",
      "docs/notes.md",
    ]);
    expect(
      ready.find((f) => f.relativePath === "docs/notes.md")?.mediaKind,
    ).toBe("markdown");
    expect(
      ready.find((f) => f.relativePath === "docs/helper.py")?.mediaKind,
    ).toBe("code");

    const envEntry = grant.files.find((f) => f.displayName === ".env");
    expect(envEntry?.status).toBe("skipped_secret");
    expect(grant.files.some((f) => f.relativePath.includes(".git"))).toBe(
      false,
    );
    expect(
      grant.files.some((f) => f.relativePath.includes("node_modules")),
    ).toBe(false);

    const readBack = registry.readGrantedFile(grant.grantId!, "docs/notes.md");
    expect(readBack.data.toString("utf8")).toContain("I love coffee");
  });

  it("rejects unauthorized paths, expired grants, and post-preview file modification (TOCTOU)", () => {
    const root = makeTempDir("ycw-ingest-toctou-");
    const notePath = path.join(root, "journal.txt");
    fs.writeFileSync(notePath, "Initial safe content");

    const registry = new IngestGrantRegistry({ grantTtlMs: 60_000 });
    const now = 1_700_000_000_000;
    const grant = registry.createGrantFromDirectory(root, now);

    // Path traversal / non-granted path
    expect(() =>
      registry.readGrantedFile(grant.grantId!, "../secret.txt", now + 100),
    ).toThrow(IngestSecurityError);

    // Expired grant
    expect(() =>
      registry.readGrantedFile(grant.grantId!, "journal.txt", now + 120_000),
    ).toThrow(/expired/i);

    // Re-grant and mutate file on disk after preview
    const grant2 = registry.createGrantFromDirectory(root, now);
    fs.writeFileSync(notePath, "Tampered content after preview!");
    expect(() =>
      registry.readGrantedFile(grant2.grantId!, "journal.txt", now + 100),
    ).toThrow(/changed/i);
  });

  it("enforces path containment and rejects symlink escapes when symlinks are supported", () => {
    const root = makeTempDir("ycw-ingest-sym-root-");
    const outside = makeTempDir("ycw-ingest-sym-out-");
    const secretOutside = path.join(outside, "outside.txt");
    fs.writeFileSync(secretOutside, "outside secret");
    fs.writeFileSync(path.join(root, "inside.txt"), "inside safe");

    expect(isPathContained(root, path.join(root, "sub", "a.txt"))).toBe(true);
    expect(isPathContained(root, secretOutside)).toBe(false);

    const linkPath = path.join(root, "escape.txt");
    let symlinkCreated = false;
    try {
      fs.symlinkSync(secretOutside, linkPath);
      symlinkCreated = true;
    } catch {
      // Windows without Developer Mode may disallow symlink creation
    }

    if (symlinkCreated) {
      const registry = new IngestGrantRegistry();
      const grant = registry.createGrantFromDirectory(root);
      expect(grant.files.map((f) => f.relativePath)).toEqual(["inside.txt"]);
      expect(grant.skippedReasons.symlink_escape).toBe(1);
    }
  });
});
