import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_METADATA } from "@vrm/shared";
import type { HttpRequestContext } from "../http/http-helpers.js";

/**
 * Handles landing status, unauthenticated health check, and default VRM asset streaming.
 */
export function handleHealthAndAssetsRoute(ctx: HttpRequestContext): boolean {
  const { req, res, method, pathname, timestamp, sendJson, sendError } = ctx;

  if (method === "GET" && pathname === "/") {
    const acceptsHtml = req.headers["accept"]?.includes("text/html");
    if (acceptsHtml) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>VRM Backend Service</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0a0e17; color: #f9fafb; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { background: #111827; border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 32px; max-width: 520px; box-shadow: 0 8px 32px rgba(0,0,0,0.4); text-align: center; }
    h1 { color: #06b6d4; font-size: 1.5rem; margin-top: 0; }
    p { color: #9ca3af; line-height: 1.6; }
    .status { display: inline-block; background: rgba(16,185,129,0.15); color: #10b981; padding: 4px 12px; border-radius: 9999px; font-weight: 600; font-size: 0.85rem; margin-bottom: 16px; }
    .btn { display: inline-block; background: #06b6d4; color: #000; font-weight: 600; text-decoration: none; padding: 10px 20px; border-radius: 6px; margin: 8px; }
    .btn-secondary { background: #1f2937; color: #f9fafb; border: 1px solid rgba(255,255,255,0.1); }
  </style>
</head>
<body>
  <div class="card">
    <div class="status">● Backend API Server Running</div>
    <h1>VRM Identity & Auth Service</h1>
    <p>The backend REST API and SQLite relational database are active on port 3000.</p>
    <div>
      <a class="btn" href="http://localhost:5173" target="_blank">Open Web Client (Port 5173) &rarr;</a>
      <a class="btn btn-secondary" href="/api/v1/health">Check /api/v1/health</a>
    </div>
  </div>
</body>
</html>`);
      return true;
    }

    sendJson(200, {
      service: "VRM Identity & Auth Platform",
      status: "online",
      version: APP_METADATA.version,
      timestamp,
      healthCheck: "/api/v1/health",
      webClientUrl: "http://localhost:5173",
    });
    return true;
  }

  if (
    method === "GET" &&
    (pathname === "/api/v1/health" || pathname === "/health")
  ) {
    sendJson(200, {
      status: "healthy",
      version: APP_METADATA.version,
      timestamp,
    });
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/assets/default-vrm") {
    const routeDir = dirname(fileURLToPath(import.meta.url));
    const resourcesDir =
      typeof (process as { resourcesPath?: string }).resourcesPath === "string"
        ? (process as { resourcesPath: string }).resourcesPath
        : null;
    const vrmCandidates = [
      ...(resourcesDir
        ? [join(resourcesDir, "sample-vrm/AvatarSample_B.vrm")]
        : []),
      join(routeDir, "../../../assets/sample-vrm/AvatarSample_B.vrm"),
      join(routeDir, "../../assets/sample-vrm/AvatarSample_B.vrm"),
      join(process.cwd(), "assets/sample-vrm/AvatarSample_B.vrm"),
      join(process.cwd(), "apps/desktop/assets/sample-vrm/AvatarSample_B.vrm"),
    ];
    const foundPath = vrmCandidates.find((p) => {
      try {
        const st = fs.statSync(p);
        return st.isFile() && st.size > 1024 && st.size <= 35 * 1024 * 1024;
      } catch {
        return false;
      }
    });

    if (!foundPath) {
      sendError(404, "asset_not_found", "Default VRM asset not found");
      return true;
    }

    const stat = fs.statSync(foundPath);
    res.writeHead(200, {
      "Content-Type": "model/gltf-binary",
      "Content-Length": String(stat.size),
      "Cache-Control": "public, max-age=86400",
    });
    const stream = fs.createReadStream(foundPath);
    stream.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      res.end();
    });
    stream.pipe(res);
    return true;
  }

  return false;
}
