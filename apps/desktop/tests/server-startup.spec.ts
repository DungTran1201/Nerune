import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../electron/server/database.js";
import {
  migrateLegacyDatabaseIfNeeded,
  resolveDesktopDatabasePath,
} from "../electron/server/database-path.js";
import { verifyRunningAuthServer } from "../electron/server/health-check.js";
import { createServer } from "../electron/server/server.js";

describe("Embedded Server Startup, Port Conflict & Health Verification (HARD RULE 6)", () => {
  const activeServers: http.Server[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const s = activeServers.pop();
      if (s) {
        await new Promise<void>((resolve) => {
          s.close(() => resolve());
        });
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("verifies health check returns true for authentic YourCustomWaifu service", async () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);
    const validServer = createServer({ db, instanceId: "nonce-123" });
    await new Promise<void>((resolve) => {
      validServer.listen(0, "127.0.0.1", () => resolve());
    });
    activeServers.push(validServer);

    const addr = validServer.address() as { port: number };
    expect(await verifyRunningAuthServer(addr.port)).toBe(true);
    expect(await verifyRunningAuthServer(addr.port, "nonce-123")).toBe(true);
    expect(await verifyRunningAuthServer(addr.port, "wrong-nonce")).toBe(false);
  });

  it("rejects alien process occupying port without valid health contract", async () => {
    // Simulate an alien process (e.g. unrelated dev server or rogue process)
    const alienServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("I am an alien server");
    });
    await new Promise<void>((resolve) => {
      alienServer.listen(0, "127.0.0.1", () => resolve());
    });
    activeServers.push(alienServer);

    const addr = alienServer.address() as { port: number };
    const isHealthy = await verifyRunningAuthServer(addr.port);
    expect(isHealthy).toBe(false);
  });

  it("safely handles alien process returning non-200 on health endpoint", async () => {
    const alienServer = http.createServer((_req, res) => {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });
    await new Promise<void>((resolve) => {
      alienServer.listen(0, "127.0.0.1", () => resolve());
    });
    activeServers.push(alienServer);

    const addr = alienServer.address() as { port: number };
    const isHealthy = await verifyRunningAuthServer(addr.port);
    expect(isHealthy).toBe(false);
  });

  it("allocates dynamic port when primary port is occupied by an alien process", async () => {
    // 1. Occupy a port with an alien server
    const alienServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<h1>Apache/Nginx/Alien Service</h1>");
    });
    await new Promise<void>((resolve) => {
      alienServer.listen(0, "127.0.0.1", () => resolve());
    });
    activeServers.push(alienServer);

    const alienPort = (alienServer.address() as { port: number }).port;

    // 2. Start our auth service targeting the occupied port
    const db = new DatabaseSync(":memory:");
    initSchema(db);
    const candidateServer = createServer({ db });

    let activeBaseUrl = "";

    await new Promise<void>((resolve) => {
      candidateServer.listen(alienPort, "127.0.0.1", () => {
        // Should not reach here because alienPort is occupied
        resolve();
      });

      candidateServer.on("error", async (err: any) => {
        expect(err.code).toBe("EADDRINUSE");

        // Verify occupied port is not our service
        const isHealthy = await verifyRunningAuthServer(alienPort);
        expect(isHealthy).toBe(false);

        // Fallback to dynamic port 0
        const fallbackServer = createServer({ db });
        fallbackServer.listen(0, "127.0.0.1", () => {
          activeServers.push(fallbackServer);
          const fallbackAddr = fallbackServer.address() as { port: number };
          activeBaseUrl = `http://127.0.0.1:${fallbackAddr.port}`;
          resolve();
        });
      });
    });

    expect(activeBaseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(activeBaseUrl).not.toBe(`http://127.0.0.1:${alienPort}`);

    // Verify fallback dynamic server is fully responsive and healthy
    const dynamicPort = parseInt(activeBaseUrl.split(":")[2]!, 10);
    const fallbackHealthy = await verifyRunningAuthServer(dynamicPort);
    expect(fallbackHealthy).toBe(true);
  });

  it("resolves SQLite path prioritizing DATABASE_PATH override, then userDataDir, then fallbackDir", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-dbpath-"));
    tempDirs.push(tmpRoot);

    expect(
      resolveDesktopDatabasePath({
        envDatabasePath: ":memory:",
        userDataDir: path.join(tmpRoot, "userData"),
        fallbackDir: path.join(tmpRoot, "fallback"),
      }),
    ).toBe(":memory:");

    expect(
      resolveDesktopDatabasePath({
        envDatabasePath: path.join(tmpRoot, "custom.db"),
        userDataDir: path.join(tmpRoot, "userData"),
        fallbackDir: path.join(tmpRoot, "fallback"),
      }),
    ).toBe(path.resolve(tmpRoot, "custom.db"));

    expect(
      resolveDesktopDatabasePath({
        userDataDir: path.join(tmpRoot, "userData"),
        fallbackDir: path.join(tmpRoot, "fallback"),
      }),
    ).toBe(path.resolve(tmpRoot, "userData", "vrm.db"));

    expect(
      resolveDesktopDatabasePath({
        fallbackDir: path.join(tmpRoot, "fallback"),
      }),
    ).toBe(path.resolve(tmpRoot, "fallback", "vrm.db"));
  });

  it("migrates legacy WAL SQLite database non-destructively to userData without overwriting existing target", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-dbmig-"));
    tempDirs.push(tmpRoot);

    const legacyDir = path.join(tmpRoot, "dist-electron", "data");
    const userDataDir = path.join(tmpRoot, "userData");
    fs.mkdirSync(legacyDir, { recursive: true });
    const legacyDbPath = path.join(legacyDir, "vrm.db");
    const targetDbPath = path.join(userDataDir, "vrm.db");

    // Seed WAL-backed legacy database with an uncheckpointed write
    const legacyDb = new DatabaseSync(legacyDbPath);
    legacyDb.exec("PRAGMA journal_mode = WAL;");
    initSchema(legacyDb);
    legacyDb
      .prepare(
        `INSERT INTO users (id, email, password_hash, status, failed_login_attempts, created_at, updated_at)
         VALUES ('u1', 'migrated@desktop.local', 'hash', 'active', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    legacyDb.close();

    const first = migrateLegacyDatabaseIfNeeded({
      targetDbPath,
      legacyDbCandidates: [legacyDbPath],
    });
    expect(first.migrated).toBe(true);
    expect(first.reason).toBe("migrated");
    expect(first.sourcePath).toBe(path.resolve(legacyDbPath));
    expect(fs.existsSync(targetDbPath)).toBe(true);
    expect(fs.existsSync(legacyDbPath)).toBe(true);

    const migratedDb = new DatabaseSync(targetDbPath);
    const row = migratedDb
      .prepare("SELECT email FROM users WHERE id = 'u1'")
      .get() as { email: string } | undefined;
    migratedDb.close();
    expect(row?.email).toBe("migrated@desktop.local");

    // Second run must never overwrite existing target database
    const second = migrateLegacyDatabaseIfNeeded({
      targetDbPath,
      legacyDbCandidates: [legacyDbPath],
    });
    expect(second.migrated).toBe(false);
    expect(second.reason).toBe("already_exists");
  });

  it("cleans up temporary migration file when legacy database is corrupted", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-dbbad-"));
    tempDirs.push(tmpRoot);

    const badLegacyPath = path.join(tmpRoot, "legacy.db");
    const targetDbPath = path.join(tmpRoot, "userData", "vrm.db");
    fs.writeFileSync(badLegacyPath, "not-a-valid-sqlite-header");

    expect(() =>
      migrateLegacyDatabaseIfNeeded({
        targetDbPath,
        legacyDbCandidates: [badLegacyPath],
      }),
    ).toThrow();
    expect(fs.existsSync(targetDbPath)).toBe(false);
    const leftoverTmp = fs
      .readdirSync(path.join(tmpRoot, "userData"))
      .filter((f) => f.includes(".migrating."));
    expect(leftoverTmp).toEqual([]);
  });
});
