import type {
  CodeExecutionMode,
  CodePreviewLanguage,
} from "@vrm/platform-contracts";
import type { HttpRequestContext } from "../http/http-helpers.js";
import type { CodeSandboxService } from "../services/code-sandbox.service.js";

const PREVIEW_LANGUAGES = new Set<CodePreviewLanguage>([
  "html",
  "htm",
  "svg",
  "javascript",
  "js",
]);

/**
 * Serves token-addressed ephemeral HTML/SVG/JS previews and session-scoped
 * cached vendor assets to sandboxed iframes.
 */
export async function handlePublicCodePreviewRoute(
  ctx: HttpRequestContext,
  sandbox: CodeSandboxService,
): Promise<boolean> {
  const { res, method, pathname, sendError } = ctx;

  const previewMatch = pathname.match(
    /^\/api\/v1\/code\/preview\/([a-f0-9]{24,64})$/i,
  );
  if (method === "GET" && previewMatch && previewMatch[1]) {
    const html = sandbox.getPreviewHtml(previewMatch[1]);
    if (!html) {
      sendError(404, "preview_not_found", "Code preview expired or not found");
      return true;
    }

    res.removeHeader("X-Frame-Options");
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(html);
    return true;
  }

  const assetMatch = pathname.match(
    /^\/api\/v1\/code\/sessions\/([a-f0-9]{16,64})\/assets\/([a-f0-9]{12,64}\.[a-z0-9]{1,8})$/i,
  );
  if (method === "GET" && assetMatch && assetMatch[1] && assetMatch[2]) {
    const asset = await sandbox.getSessionAsset(assetMatch[1], assetMatch[2]);
    if (!asset) {
      sendError(
        404,
        "asset_not_found",
        "Sandbox session asset expired or not found",
      );
      return true;
    }

    res.removeHeader("X-Frame-Options");
    res.writeHead(200, {
      "Content-Type": asset.contentType,
      "Content-Length": String(asset.bytes.byteLength),
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      // Opaque `null`-origin sandboxed iframes use CORS for <script type="module">
      "Access-Control-Allow-Origin": "*",
    });
    res.end(asset.bytes);
    return true;
  }

  return false;
}

/**
 * Handles authenticated compilation sessions, ephemeral HTML previews, and
 * isolated Python compilation/execution with temporary package resolution.
 */
export async function handleCodeSandboxRoutes(
  ctx: HttpRequestContext,
  sandbox: CodeSandboxService,
): Promise<boolean> {
  const {
    method,
    pathname,
    body,
    rateHeaders,
    sessionUser,
    sendJson,
    sendError,
  } = ctx;
  if (!sessionUser) return false;
  const userId = sessionUser.user.id;

  if (method === "GET" && pathname === "/api/v1/code/sessions") {
    const sessions = await sandbox.listUserSessions(userId);
    sendJson(200, { sessions }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/code/sessions") {
    const sessionId =
      typeof body.sessionId === "string" ? body.sessionId.trim() : undefined;
    const scopeKey =
      typeof body.scopeKey === "string"
        ? body.scopeKey.trim().slice(0, 120)
        : undefined;
    const session = await sandbox.createOrTouchSession(userId, {
      sessionId,
      scopeKey,
    });
    const dto = await sandbox.getSessionDTO(userId, session.sessionId);
    sendJson(200, dto, rateHeaders);
    return true;
  }

  const touchMatch = pathname.match(
    /^\/api\/v1\/code\/sessions\/([a-f0-9]{16,64})\/touch$/i,
  );
  if (method === "POST" && touchMatch && touchMatch[1]) {
    const dto = await sandbox.touchSessionById(userId, touchMatch[1]);
    if (!dto) {
      sendError(
        404,
        "session_not_found",
        "Compilation session expired or not found",
        rateHeaders,
      );
      return true;
    }
    sendJson(200, dto, rateHeaders);
    return true;
  }

  const sessionMatch = pathname.match(
    /^\/api\/v1\/code\/sessions\/([a-f0-9]{16,64})$/i,
  );
  if (sessionMatch && sessionMatch[1]) {
    const targetId = sessionMatch[1];
    if (method === "GET") {
      const dto = await sandbox.getSessionDTO(userId, targetId);
      if (!dto) {
        sendError(
          404,
          "session_not_found",
          "Compilation session expired or not found",
          rateHeaders,
        );
        return true;
      }
      sendJson(200, dto, rateHeaders);
      return true;
    }
    if (method === "DELETE") {
      const deleted = await sandbox.deleteSession(userId, targetId);
      sendJson(200, { deleted }, rateHeaders);
      return true;
    }
  }

  if (method === "POST" && pathname === "/api/v1/code/preview") {
    const rawLang =
      typeof body.language === "string"
        ? body.language.trim().toLowerCase()
        : "";
    const code = typeof body.code === "string" ? body.code : "";
    if (!PREVIEW_LANGUAGES.has(rawLang as CodePreviewLanguage)) {
      sendError(
        400,
        "invalid_code_preview",
        "Preview language must be html, htm, svg, or javascript",
      );
      return true;
    }
    if (!code.trim()) {
      sendError(400, "invalid_code_preview", "Preview code cannot be empty");
      return true;
    }

    const sessionId =
      typeof body.sessionId === "string" ? body.sessionId.trim() : undefined;
    const scopeKey =
      typeof body.scopeKey === "string"
        ? body.scopeKey.trim().slice(0, 120)
        : undefined;
    const autoResolvePackages =
      typeof body.autoResolvePackages === "boolean"
        ? body.autoResolvePackages
        : true;

    try {
      const created = await sandbox.createPreview(
        userId,
        rawLang as CodePreviewLanguage,
        code,
        { sessionId, scopeKey, autoResolvePackages },
      );
      sendJson(200, created, rateHeaders);
    } catch (err: any) {
      sendError(
        err?.status || 400,
        err?.code || "invalid_code_preview",
        err?.message || "Failed to create code preview",
      );
    }
    return true;
  }

  const deleteMatch = pathname.match(
    /^\/api\/v1\/code\/preview\/([a-f0-9]{24,64})$/i,
  );
  if (method === "DELETE" && deleteMatch && deleteMatch[1]) {
    const deleted = sandbox.deletePreview(userId, deleteMatch[1]);
    sendJson(200, { deleted }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/code/execute") {
    const rawLang =
      typeof body.language === "string"
        ? body.language.trim().toLowerCase()
        : "";
    const code = typeof body.code === "string" ? body.code : "";
    const mode: CodeExecutionMode = body.mode === "compile" ? "compile" : "run";
    const timeoutMs =
      typeof body.timeoutMs === "number" ? body.timeoutMs : undefined;
    const sessionId =
      typeof body.sessionId === "string" ? body.sessionId.trim() : undefined;
    const scopeKey =
      typeof body.scopeKey === "string"
        ? body.scopeKey.trim().slice(0, 120)
        : undefined;
    const packages = Array.isArray(body.packages)
      ? body.packages.filter((p: unknown): p is string => typeof p === "string")
      : undefined;
    const autoInstallPackages =
      typeof body.autoInstallPackages === "boolean"
        ? body.autoInstallPackages
        : undefined;

    if (rawLang !== "python" && rawLang !== "py") {
      sendError(
        400,
        "invalid_code_execution",
        "Server execution currently supports python snippets only",
      );
      return true;
    }
    if (!code.trim()) {
      sendError(400, "invalid_code_execution", "Code snippet cannot be empty");
      return true;
    }

    const result = await sandbox.executePython(userId, code, {
      mode,
      timeoutMs,
      sessionId,
      scopeKey,
      packages,
      autoInstallPackages,
    });
    if (result.errorCode === "python_unavailable") {
      sendJson(503, result, rateHeaders);
      return true;
    }
    if (result.errorCode === "payload_too_large") {
      sendJson(413, result, rateHeaders);
      return true;
    }

    sendJson(200, result, rateHeaders);
    return true;
  }

  return false;
}
