import { session, shell, type WebContents, type BrowserWindow } from "electron";

export const CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:* blob: data:; frame-src 'self' http://localhost:* http://127.0.0.1:* data: blob:;";

export const SANDBOX_PREVIEW_CSP_HEADER =
  "default-src 'none'; script-src 'unsafe-inline' http://127.0.0.1:* http://localhost:* blob:; style-src 'unsafe-inline' http://127.0.0.1:* http://localhost:*; img-src http://127.0.0.1:* http://localhost:* data: blob:; font-src http://127.0.0.1:* http://localhost:* data:; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self' http://localhost:* http://127.0.0.1:* file:;";

const CODE_PREVIEW_URL_RE =
  /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/api\/v1\/code\/preview\/[a-f0-9]+$/i;

export function isIsolatedCodePreviewRequest(
  url: string,
  resourceType?: string,
): boolean {
  if (!url) return false;
  if (resourceType && resourceType !== "subFrame") return false;
  return CODE_PREVIEW_URL_RE.test(url);
}

function isTrustedLocalAppOrigin(originUrl: string): boolean {
  if (!originUrl) return false;
  try {
    const parsed = new URL(originUrl);
    return (
      parsed.protocol === "file:" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1"
    );
  } catch {
    return false;
  }
}

export function configureSessionSecurity(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const csp = isIsolatedCodePreviewRequest(details.url, details.resourceType)
      ? SANDBOX_PREVIEW_CSP_HEADER
      : CSP_HEADER;
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [csp],
      },
    });
  });

  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin) => {
      if (permission === "media") {
        return isTrustedLocalAppOrigin(requestingOrigin);
      }
      return false;
    },
  );

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      if (
        permission === "media" &&
        isTrustedLocalAppOrigin(webContents.getURL())
      ) {
        callback(true);
        return;
      }
      callback(false);
    },
  );
}

export function enforceWindowSecurity(mainWindow: BrowserWindow): void {
  // 1. Intercept window.open calls
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        // Delegate to OS default external browser
        shell.openExternal(url);
      }
    } catch {
      // Invalid URL rejected
    }
    return { action: "deny" };
  });

  // 2. Prevent arbitrary in-window navigation
  mainWindow.webContents.on("will-navigate", (event, navigationUrl) => {
    try {
      const parsed = new URL(navigationUrl);
      const isLocalhost =
        parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      const isLocalFile = parsed.protocol === "file:";

      if (!isLocalhost && !isLocalFile) {
        event.preventDefault();
        shell.openExternal(navigationUrl);
      }
    } catch {
      event.preventDefault();
    }
  });
}

export function validateIpcSender(
  contents: WebContents,
  windows: (BrowserWindow | null)[] | (BrowserWindow | null),
): boolean {
  if (!contents) return false;
  const list = Array.isArray(windows) ? windows : [windows];
  return list.some(
    (win) => win && !win.isDestroyed() && contents.id === win.webContents.id,
  );
}
