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
 * Serves token-addressed ephemeral HTML/SVG/JS previews to sandboxed iframes.
 * Protected by a 192-bit cryptographic random token and subFrame CSP isolation.
 */
export function handlePublicCodePreviewRoute(
  ctx: HttpRequestContext,
  sandbox: CodeSandboxService,
): boolean {
  const { res, method, pathname, sendError } = ctx;
  const match = pathname.match(
    /^\/api\/v1\/code\/preview\/([a-f0-9]{24,64})$/i,
  );
  if (method !== "GET" || !match || !match[1]) {
    return false;
  }

  const html = sandbox.getPreviewHtml(match[1]);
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

/**
 * Handles authenticated code preview registration/eviction and isolated Python compilation/execution.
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

    try {
      const created = sandbox.createPreview(
        userId,
        rawLang as CodePreviewLanguage,
        code,
      );
      sendJson(200, created, rateHeaders);
    } catch (err: unknown) {
      const errObj =
        err && typeof err === "object"
          ? (err as { status?: number; code?: string; message?: string })
          : {};
      sendError(
        errObj.status || 400,
        errObj.code || "invalid_code_preview",
        errObj.message || "Failed to create code preview",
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
    const allowUnsandboxedExecution = body.allowUnsandboxedExecution === true;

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
      allowUnsandboxedExecution,
    });
    if (result.errorCode === "os_sandbox_unavailable") {
      sendJson(403, result, rateHeaders);
      return true;
    }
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
