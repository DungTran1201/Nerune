import { getDatabase, closeDatabase } from "./database.js";
import { createManagedServer } from "./server.js";

const PORT = parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "127.0.0.1";

const db = getDatabase();
const managed = createManagedServer({ db });
const server = managed.server;

server.listen(PORT, HOST, () => {
  console.log(
    `\n================================================================`,
  );
  console.log(
    `[VRM Backend] Control Plane Service is RUNNING on http://${HOST}:${PORT}`,
  );
  console.log(
    `[VRM Backend] Health check endpoint: http://${HOST}:${PORT}/api/v1/health`,
  );
  console.log(
    `[VRM Backend] Registration policy: NO EMAIL VERIFICATION GATE (Active)`,
  );
  console.log(
    `----------------------------------------------------------------`,
  );
  console.log(`[INFO] Server is actively listening for API requests.`);
  console.log(
    `[INFO] KEEP THIS TERMINAL RUNNING (it is supposed to stay open).`,
  );
  console.log(`[INFO] In a NEW terminal, run your client:`);
  console.log(`       - Web Browser:       pnpm dev:web`);
  console.log(`       - Electron Desktop:  pnpm dev:desktop`);
  console.log(
    `================================================================\n`,
  );
});

async function handleShutdown() {
  console.log("\n[VRM Backend] Shutting down gracefully...");
  await managed.dispose();
  closeDatabase();
  console.log("[VRM Backend] Closed HTTP server, runtime, and database.");
  process.exit(0);
}

process.on("SIGINT", () => void handleShutdown());
process.on("SIGTERM", () => void handleShutdown());
