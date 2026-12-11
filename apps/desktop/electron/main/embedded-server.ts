import path from "node:path";
import type { IngestionBatchDTO } from "@vrm/platform-contracts";
import { app } from "electron";
import type { IngestGrantReader } from "./ingest-grant-registry.js";
import type { DirectoryGrantReader } from "../server/tool-library/security/directory-grant-service.js";
import type {
  ScreenCaptureDriver,
  ScreenCaptureService,
} from "../server/tool-library/screen/screen-capture.service.js";

let embeddedAuthServer: import("node:http").Server | null = null;
let embeddedServerDispose: (() => Promise<void>) | null = null;
let embeddedDatabaseClose: (() => void) | null = null;

async function verifyRunningAuthServer(port: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return false;
    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
      version?: string;
    };
    return (
      Boolean(data) &&
      data.status === "healthy" &&
      typeof data.version === "string" &&
      data.version.length > 0
    );
  } catch {
    return false;
  }
}

export async function startEmbeddedAuthServer(options?: {
  ingestGrantReader?: IngestGrantReader;
  toolLibraryGrantReader?: DirectoryGrantReader;
  screenCaptureDriver?: ScreenCaptureDriver;
  screenCaptureService?: ScreenCaptureService;
  onIngestionProgress?: (batch: IngestionBatchDTO) => void;
}): Promise<void> {
  try {
    const { getDatabase, closeDatabase } =
      await import("../server/database.js");
    const { createManagedServer } = await import("../server/server.js");
    const { initMasterKey } = await import("../server/crypto.js");
    await initMasterKey(app.getPath("userData")).catch((err) => {
      console.warn("[Crypto] Master key init:", err.message);
    });
    const db = getDatabase();
    embeddedDatabaseClose = closeDatabase;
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
    const modelsDir = path.join(app.getPath("userData"), "models");
    const managed = createManagedServer({
      db,
      corsOrigins: desktopCorsOrigins,
      ingestGrantReader: options?.ingestGrantReader,
      toolLibraryGrantReader: options?.toolLibraryGrantReader,
      screenCaptureDriver: options?.screenCaptureDriver,
      screenCaptureService: options?.screenCaptureService,
      onIngestionProgress: options?.onIngestionProgress,
      modelsDir,
    });
    const server = managed.server;
    const port = parseInt(process.env["AUTH_PORT"] || "3000", 10);
    await new Promise<void>((resolve) => {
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
        resolve();
      });
      server.on("error", async (err: any) => {
        if (err.code === "EADDRINUSE") {
          console.log(
            `[Desktop Auth Server] Port ${port} in use; verifying running instance...`,
          );
          const isHealthy = await verifyRunningAuthServer(port);
          if (isHealthy) {
            console.log(
              `[Desktop Auth Server] Verified compatible running auth service on port ${port}`,
            );
            process.env["VITE_API_BASE_URL"] = `http://127.0.0.1:${port}`;
            await managed.dispose();
            resolve();
            return;
          }

          console.warn(
            `[Desktop Auth Server] Port ${port} is occupied by an incompatible process. Relocating to dynamic port...`,
          );
          await managed.dispose();
          const fallbackManaged = createManagedServer({
            db,
            corsOrigins: desktopCorsOrigins,
            ingestGrantReader: options?.ingestGrantReader,
            toolLibraryGrantReader: options?.toolLibraryGrantReader,
            screenCaptureDriver: options?.screenCaptureDriver,
            screenCaptureService: options?.screenCaptureService,
            onIngestionProgress: options?.onIngestionProgress,
            modelsDir,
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
            resolve();
          });
          fallbackServer.on("error", (fallbackErr) => {
            console.error(
              "[Desktop Auth Server] Dynamic port allocation failed:",
              fallbackErr,
            );
            resolve();
          });
        } else {
          console.warn("[Desktop Auth Server] Start notice:", err);
          resolve();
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
    } catch {}
    embeddedAuthServer = null;
  }
  if (embeddedDatabaseClose) {
    try {
      embeddedDatabaseClose();
    } catch {}
    embeddedDatabaseClose = null;
  }
}
