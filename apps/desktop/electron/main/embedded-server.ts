import crypto from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { IngestionBatchDTO } from "@vrm/platform-contracts";
import { app } from "electron";
import {
  migrateLegacyDatabaseIfNeeded,
  resolveDesktopDatabasePath,
} from "../server/database-path.js";
import { verifyRunningAuthServer } from "../server/health-check.js";
import type { IngestGrantReader } from "./ingest-grant-registry.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

let embeddedAuthServer: import("node:http").Server | null = null;
let embeddedServerDispose: (() => Promise<void>) | null = null;
let embeddedDatabaseClose: (() => void) | null = null;

export async function startEmbeddedAuthServer(options?: {
  ingestGrantReader?: IngestGrantReader;
  onIngestionProgress?: (batch: IngestionBatchDTO) => void;
}): Promise<void> {
  try {
    const { getDatabase, closeDatabase } =
      await import("../server/database.js");
    const { createManagedServer } = await import("../server/server.js");
    const { initMasterKey } = await import("../server/crypto.js");
    const userDataDir = app.getPath("userData");
    await initMasterKey(userDataDir).catch((err) => {
      console.warn("[Crypto] Master key init:", err.message);
    });

    const explicitDbPath = process.env["DATABASE_PATH"];
    const targetDbPath = resolveDesktopDatabasePath({
      envDatabasePath: explicitDbPath,
      userDataDir,
      fallbackDir: resolve(__dirname, "../data"),
    });
    if (!explicitDbPath) {
      const legacyMigration = migrateLegacyDatabaseIfNeeded({
        targetDbPath,
        legacyDbCandidates: [
          resolve(__dirname, "../data/vrm.db"),
          resolve(app.getAppPath(), "dist-electron/data/vrm.db"),
          resolve(process.cwd(), "apps/desktop/dist-electron/data/vrm.db"),
        ],
      });
      if (legacyMigration.migrated) {
        console.log(
          `[Desktop Auth Server] Migrated legacy SQLite database from ${legacyMigration.sourcePath} to ${legacyMigration.targetPath}`,
        );
      }
      process.env["DATABASE_PATH"] = targetDbPath;
    }

    const db = getDatabase(targetDbPath);
    embeddedDatabaseClose = closeDatabase;
    const instanceId = crypto.randomBytes(16).toString("hex");
    const desktopCorsOrigins = [
      "http://localhost:5173",
      "http://localhost:4173",
      "http://127.0.0.1:5173",
      "http://127.0.0.1:4173",
      "file://",
      "null",
      "vscode-webview://",
      "https://vrm.app",
      "https://app.vrm.app",
    ];
    const modelsDir = join(userDataDir, "models");
    const managed = createManagedServer({
      db,
      corsOrigins: desktopCorsOrigins,
      ingestGrantReader: options?.ingestGrantReader,
      onIngestionProgress: options?.onIngestionProgress,
      modelsDir,
      instanceId,
    });
    const server = managed.server;
    const port = parseInt(process.env["AUTH_PORT"] || "3000", 10);
    await new Promise<void>((resolveListen) => {
      server.listen(port, "127.0.0.1", () => {
        embeddedAuthServer = server;
        embeddedServerDispose = managed.dispose;
        const addr = server.address() as { port: number };
        const activePort = addr?.port ?? port;
        process.env["VITE_API_BASE_URL"] = `http://127.0.0.1:${activePort}`;
        console.log(
          `[Desktop Auth Server] Listening on http://127.0.0.1:${activePort}`,
        );
        // Warm Python AI sidecar in the background without blocking first window render
        void managed.runtimeLifecycle.gateway.getHealth().catch(() => {});
        resolveListen();
      });
      server.on("error", async (err: any) => {
        if (err.code === "EADDRINUSE") {
          console.log(
            `[Desktop Auth Server] Port ${port} in use; verifying instance identity...`,
          );
          const isOwnInstance = await verifyRunningAuthServer(port, instanceId);
          if (isOwnInstance) {
            console.log(
              `[Desktop Auth Server] Verified matching instance on port ${port}`,
            );
            process.env["VITE_API_BASE_URL"] = `http://127.0.0.1:${port}`;
            await managed.dispose();
            closeDatabase();
            embeddedDatabaseClose = null;
            resolveListen();
            return;
          }

          console.warn(
            `[Desktop Auth Server] Port ${port} is occupied by another process. Relocating to dynamic port...`,
          );
          await managed.dispose();
          const fallbackManaged = createManagedServer({
            db,
            corsOrigins: desktopCorsOrigins,
            ingestGrantReader: options?.ingestGrantReader,
            onIngestionProgress: options?.onIngestionProgress,
            modelsDir,
            instanceId,
          });
          const fallbackServer = fallbackManaged.server;
          fallbackServer.listen(0, "127.0.0.1", () => {
            embeddedAuthServer = fallbackServer;
            embeddedServerDispose = fallbackManaged.dispose;
            const fallbackAddr = fallbackServer.address() as { port: number };
            const fallbackPort = fallbackAddr?.port;
            process.env["VITE_API_BASE_URL"] =
              `http://127.0.0.1:${fallbackPort}`;
            console.log(
              `[Desktop Auth Server] Relocated to dynamic port http://127.0.0.1:${fallbackPort}`,
            );
            void fallbackManaged.runtimeLifecycle.gateway
              .getHealth()
              .catch(() => {});
            resolveListen();
          });
          fallbackServer.on("error", async (fallbackErr) => {
            console.error(
              "[Desktop Auth Server] Dynamic port allocation failed:",
              fallbackErr,
            );
            await fallbackManaged.dispose();
            closeDatabase();
            embeddedDatabaseClose = null;
            resolveListen();
          });
        } else {
          console.warn("[Desktop Auth Server] Start notice:", err);
          await managed.dispose();
          closeDatabase();
          embeddedDatabaseClose = null;
          resolveListen();
        }
      });
    });
  } catch (err) {
    console.warn(
      "[Desktop Auth Server] Could not initialize embedded server:",
      err,
    );
  }
}

export function disposeEmbeddedAuthServer(): void {
  if (embeddedServerDispose) {
    void embeddedServerDispose();
    embeddedServerDispose = null;
    embeddedAuthServer = null;
  } else if (embeddedAuthServer) {
    try {
      embeddedAuthServer.close();
    } catch (err) {
      // Server may already be closed during Electron shutdown
      console.warn("[Desktop Auth Server] Close during dispose:", err);
    }
    embeddedAuthServer = null;
  }
  if (embeddedDatabaseClose) {
    try {
      embeddedDatabaseClose();
    } catch (err) {
      // Database handle may already be closed during shutdown
      console.warn("[Desktop Auth Server] DB close during dispose:", err);
    }
    embeddedDatabaseClose = null;
  }
}
