import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface ResolveDatabasePathOptions {
  envDatabasePath?: string;
  userDataDir?: string;
  fallbackDir: string;
}

export interface LegacyDbMigrationOptions {
  targetDbPath: string;
  legacyDbCandidates: string[];
}

export interface LegacyDbMigrationResult {
  migrated: boolean;
  reason: "already_exists" | "no_legacy_found" | "migrated" | "in_memory";
  targetPath: string;
  sourcePath?: string;
}

/**
 * Resolves the authoritative SQLite path.
 * Explicit `DATABASE_PATH` wins; otherwise Electron `userData/vrm.db` is used,
 * falling back to `fallbackDir/vrm.db` only for standalone CLI invocations.
 */
export function resolveDesktopDatabasePath(
  options: ResolveDatabasePathOptions,
): string {
  const explicit = options.envDatabasePath?.trim();
  if (explicit) {
    return explicit === ":memory:" ? ":memory:" : path.resolve(explicit);
  }
  const userData = options.userDataDir?.trim();
  if (userData) {
    return path.join(path.resolve(userData), "vrm.db");
  }
  return path.join(path.resolve(options.fallbackDir), "vrm.db");
}

/**
 * Non-destructively migrates an existing pre-P1-03 SQLite database (e.g. from
 * `dist-electron/data/vrm.db`) into `userData/vrm.db` using atomic `VACUUM INTO`
 * so active WAL frames are preserved and partial copies cannot corrupt target.
 */
export function migrateLegacyDatabaseIfNeeded(
  options: LegacyDbMigrationOptions,
): LegacyDbMigrationResult {
  if (options.targetDbPath === ":memory:") {
    return {
      migrated: false,
      reason: "in_memory",
      targetPath: options.targetDbPath,
    };
  }

  const targetPath = path.resolve(options.targetDbPath);
  if (fs.existsSync(targetPath)) {
    return {
      migrated: false,
      reason: "already_exists",
      targetPath,
    };
  }

  const seenCandidates = new Set<string>();
  for (const rawCandidate of options.legacyDbCandidates) {
    if (!rawCandidate || !rawCandidate.trim()) continue;
    const candidatePath = path.resolve(rawCandidate);
    if (candidatePath === targetPath || seenCandidates.has(candidatePath)) {
      continue;
    }
    seenCandidates.add(candidatePath);

    let stat: fs.Stats;
    try {
      stat = fs.statSync(candidatePath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size <= 0) {
      continue;
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const tempTarget = `${targetPath}.migrating.${process.pid}.tmp`;
    fs.rmSync(tempTarget, { force: true });

    let srcDb: DatabaseSync | null = null;
    let verifyDb: DatabaseSync | null = null;
    try {
      srcDb = new DatabaseSync(candidatePath);
      srcDb.exec("PRAGMA busy_timeout = 5000;");
      srcDb.prepare("VACUUM INTO ?").run(tempTarget);
      srcDb.close();
      srcDb = null;

      verifyDb = new DatabaseSync(tempTarget);
      const check = verifyDb.prepare("PRAGMA quick_check(1);").get() as
        { quick_check?: string } | undefined;
      verifyDb.close();
      verifyDb = null;

      if (check?.quick_check !== "ok") {
        throw new Error(
          `Migrated SQLite integrity quick_check failed: ${check?.quick_check ?? "unknown"}`,
        );
      }

      fs.renameSync(tempTarget, targetPath);
      return {
        migrated: true,
        reason: "migrated",
        targetPath,
        sourcePath: candidatePath,
      };
    } catch (err) {
      fs.rmSync(tempTarget, { force: true });
      throw err;
    } finally {
      try {
        srcDb?.close();
      } catch {
        // Ignore close errors during cleanup
      }
      try {
        verifyDb?.close();
      } catch {
        // Ignore close errors during cleanup
      }
    }
  }

  return {
    migrated: false,
    reason: "no_legacy_found",
    targetPath,
  };
}
