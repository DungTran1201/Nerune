import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";

describe("ACCE P04: Tool Execution Optimization (SingleFlight, Cache, Idempotency, Projection)", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let userId: string;
  let agentId: string;
  let readExecCount = 0;
  let writeExecCount = 0;

  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-acce-p04-"));
    db = new DatabaseSync(path.join(tmpDir, "p04.db"));
    initSchema(db);

    repo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(repo);

    userId = "user_p04_test";
    db.prepare(
      `INSERT INTO users (id, email, password_hash, status, created_at, updated_at)
       VALUES (?, 'p04@nerune.local', 'hash', 'active', ?, ?)`,
    ).run(userId, new Date().toISOString(), new Date().toISOString());

    const agent = repo.createAgent(userId, {
      name: "Nerune",
      role: "Companion",
      personality: "Helpful",
      conversationalStyle: "Direct",
      systemInstructions: "",
      preferredProvider: "gemini",
      preferredModel: "gemini-2.5-flash",
    });
    agentId = agent.id;

    // Register a read-only tool with slow async response for SingleFlight & Cache tests
    const readTool = repo.createTool(userId, {
      name: "read_large_dataset",
      description: "Reads a large dataset",
      category: "Context",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      parameters: {},
      enabled: true,
      status: "ready",
    });
    repo.bindToolToAgent(userId, agentId, {
      toolId: readTool.id,
      enabled: true,
    });
    toolExecutor.registerHandler(
      "read_large_dataset",
      {
        id: readTool.id,
        name: "read_large_dataset",
        description: "Reads a large dataset",
        category: "Context",
        permissionLevel: "read-only",
        requiresConfirmation: false,
        parameters: {
          a: { type: "number", description: "param a" },
          b: { type: "number", description: "param b" },
          large: { type: "boolean", description: "return large array" },
        },
      },
      async (args) => {
        readExecCount++;
        await new Promise((r) => setTimeout(r, 30));
        if (args.large) {
          return Array.from({ length: 500 }, (_, i) => ({
            id: i,
            text: `Record item ${i} with payload padding `.repeat(4),
          }));
        }
        return { value: "ok", count: readExecCount };
      },
    );

    // Register a user-action mutating tool for Idempotency Ledger test
    const writeTool = repo.createTool(userId, {
      name: "mutate_setting",
      description: "Mutates a setting",
      category: "System",
      permissionLevel: "user-action",
      requiresConfirmation: false,
      parameters: { mode: { type: "string", description: "target mode" } },
      enabled: true,
      status: "ready",
    });
    repo.bindToolToAgent(userId, agentId, {
      toolId: writeTool.id,
      enabled: true,
    });
    toolExecutor.registerHandler(
      "mutate_setting",
      {
        id: writeTool.id,
        name: "mutate_setting",
        description: "Mutates a setting",
        category: "System",
        permissionLevel: "user-action",
        requiresConfirmation: false,
        parameters: { mode: { type: "string", description: "target mode" } },
      },
      async () => {
        writeExecCount++;
        return { mutated: true, run: writeExecCount };
      },
    );
  });

  afterAll(async () => {
    db?.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it("coalesces concurrent identical read-only calls via SingleFlight and serves subsequent TTL cache hits", async () => {
    readExecCount = 0;

    // Concurrent identical calls -> SingleFlight executes handler once
    const [r1, r2] = await Promise.all([
      toolExecutor.execute(userId, "read_large_dataset", {
        toolId: "read_large_dataset",
        agentId,
        args: { b: 2, a: 1 }, // canonicalized order!
      }),
      toolExecutor.execute(userId, "read_large_dataset", {
        toolId: "read_large_dataset",
        agentId,
        args: { a: 1, b: 2 },
      }),
    ]);
    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);
    expect(readExecCount).toBe(1);

    // Subsequent call -> Cache hit
    const r3 = await toolExecutor.execute(userId, "read_large_dataset", {
      toolId: "read_large_dataset",
      agentId,
      args: { a: 1, b: 2 },
    });
    expect(r3.success).toBe(true);
    expect(readExecCount).toBe(1);

    // Version change invalidates stale cache
    const r4 = await toolExecutor.execute(userId, "read_large_dataset", {
      toolId: "read_large_dataset",
      agentId,
      args: { a: 1, b: 2 },
      resourceVersion: "v2",
    });
    expect(r4.success).toBe(true);
    expect(readExecCount).toBe(2);

    const stats = toolExecutor.getOptimizationStats();
    expect(stats.singleFlightHits).toBeGreaterThanOrEqual(1);
    expect(stats.cacheHits).toBeGreaterThanOrEqual(1);
    expect(stats.cacheHitRate).toBeGreaterThan(0);
  });

  it("enforces Idempotency Ledger on mutating tools without caching non-read-only calls", async () => {
    writeExecCount = 0;

    const first = await toolExecutor.execute(userId, "mutate_setting", {
      toolId: "mutate_setting",
      agentId,
      args: { mode: "dark" },
      idempotencyKey: "idem_key_001",
    });
    const retry = await toolExecutor.execute(userId, "mutate_setting", {
      toolId: "mutate_setting",
      agentId,
      args: { mode: "dark" },
      idempotencyKey: "idem_key_001",
    });

    expect(first.success).toBe(true);
    expect(retry.success).toBe(true);
    expect(writeExecCount).toBe(1);
    expect(toolExecutor.getOptimizationStats().idempotentReplays).toBe(1);
  });

  it("projects >64KB results with pagination and preserves full data via fullRefId", async () => {
    const res = await toolExecutor.execute(userId, "read_large_dataset", {
      toolId: "read_large_dataset",
      agentId,
      args: { large: true },
      forceRefresh: true,
    });
    expect(res.success).toBe(true);
    const projected = res.result as any;
    expect(projected._projected).toBe(true);
    expect(projected.totalItems).toBe(500);
    expect(projected.items).toHaveLength(20);
    expect(projected.hasMore).toBe(true);
    expect(typeof projected.fullRefId).toBe("string");

    const rawFull = toolExecutor.optimizer.getFullResultByRef(
      projected.fullRefId,
    ) as unknown[];
    expect(Array.isArray(rawFull)).toBe(true);
    expect(rawFull).toHaveLength(500);
  });
});
