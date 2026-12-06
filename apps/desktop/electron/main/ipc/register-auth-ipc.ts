import { app } from "electron";
import fs from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { IPC_CHANNELS, type DiagnosticsInfo } from "@vrm/platform-contracts";
import { APP_METADATA, PASSWORD_POLICY } from "@vrm/shared";
import { isGuestPreviewAllowed } from "../guest-preview.js";
import type { AuthorizedIpcRegister } from "../ipc-handlers.js";

function validateEmailAndPassword(
  credentials: unknown,
  invalidPayloadMessage: string,
): { email: string; password: string; raw: Record<string, unknown> } {
  if (!credentials || typeof credentials !== "object") {
    throw new Error(invalidPayloadMessage);
  }
  const raw = credentials as Record<string, unknown>;
  const email = typeof raw.email === "string" ? raw.email.trim() : "";
  const password = typeof raw.password === "string" ? raw.password : "";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Please enter a valid email address");
  }
  if (!password || password.length < PASSWORD_POLICY.minLength) {
    throw new Error(
      `Password must be at least ${PASSWORD_POLICY.minLength} characters long`,
    );
  }
  if (password.length > PASSWORD_POLICY.maxLength) {
    throw new Error(
      `Password must not exceed ${PASSWORD_POLICY.maxLength} characters`,
    );
  }
  return { email, password, raw };
}

async function persistEncryptedRefreshToken(
  refreshToken: string | undefined,
  logContext: string,
): Promise<void> {
  if (!refreshToken) return;
  try {
    const { safeStorage } = await import("electron");
    const canEncrypt = await safeStorage.isAsyncEncryptionAvailable();
    if (canEncrypt) {
      const encrypted = await safeStorage.encryptStringAsync(refreshToken);
      const credPath = join(app.getPath("userData"), "session.enc");
      await fs.writeFile(credPath, encrypted);
    }
  } catch (persistErr) {
    console.warn(`[Desktop Auth] ${logContext}:`, persistErr);
  }
}

export function registerAuthIpcHandlers(
  handleAuthorized: AuthorizedIpcRegister,
): void {
  handleAuthorized(IPC_CHANNELS.GET_VERSION, () => APP_METADATA.version);

  handleAuthorized(IPC_CHANNELS.GUEST_PREVIEW_AVAILABLE, (): boolean =>
    isGuestPreviewAllowed(
      app.isPackaged,
      process.env["YCW_ENABLE_GUEST_PREVIEW"],
    ),
  );

  handleAuthorized(IPC_CHANNELS.GET_DIAGNOSTICS, (): DiagnosticsInfo => ({
    platform: "electron",
    appVersion: APP_METADATA.version,
    environment: app.isPackaged ? "production" : "development",
    timestamp: new Date().toISOString(),
    capabilities: {
      desktopIntegration: true,
      fileSystemAccess: true,
      nativeMenus: true,
    },
    os: {
      platform: os.platform(),
      arch: os.arch(),
      release: os.release(),
    },
    guestPreviewEnabled: isGuestPreviewAllowed(
      app.isPackaged,
      process.env["YCW_ENABLE_GUEST_PREVIEW"],
    ),
  }));

  handleAuthorized(IPC_CHANNELS.PING, () => "pong:electron-main");

  handleAuthorized(
    IPC_CHANNELS.GET_API_BASE_URL,
    () => process.env["VITE_API_BASE_URL"] || "http://127.0.0.1:3000",
  );

  handleAuthorized(
    IPC_CHANNELS.AUTH_LOGIN,
    async (_event, credentials: unknown) => {
      const { email, password, raw } = validateEmailAndPassword(
        credentials,
        "Invalid login payload",
      );
      const apiBaseUrl =
        process.env["VITE_API_BASE_URL"] || "http://127.0.0.1:3000";
      const res = await fetch(`${apiBaseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          deviceName:
            typeof raw.deviceName === "string" && raw.deviceName.trim()
              ? raw.deviceName
              : os.hostname(),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Login failed");
      }
      const data = await res.json();
      await persistEncryptedRefreshToken(
        data.refreshToken,
        "safeStorage login persist skipped",
      );
      return {
        user: data.user,
        sessionToken: data.accessToken || data.refreshToken,
        csrfToken: data.csrfToken,
      };
    },
  );

  handleAuthorized(
    IPC_CHANNELS.AUTH_REGISTER,
    async (_event, credentials: unknown) => {
      const { email, password, raw } = validateEmailAndPassword(
        credentials,
        "Invalid registration payload",
      );
      const displayName =
        typeof raw.displayName === "string"
          ? raw.displayName.trim()
          : undefined;
      const deviceName =
        typeof raw.deviceName === "string" && raw.deviceName.trim()
          ? raw.deviceName.trim()
          : os.hostname();

      const apiBaseUrl =
        process.env["VITE_API_BASE_URL"] || "http://127.0.0.1:3000";

      let res: Response;
      try {
        res = await fetch(`${apiBaseUrl}/api/v1/auth/desktop-register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            password,
            displayName,
            deviceName,
          }),
        });
      } catch {
        throw new Error(
          "Authentication service is currently unavailable. Please check that the server is running.",
        );
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Registration failed");
      }

      const data = await res.json();
      await persistEncryptedRefreshToken(
        data.refreshToken,
        "Failed to persist secure session",
      );

      return {
        user: data.user,
        sessionToken: data.accessToken || data.refreshToken,
        csrfToken: data.csrfToken,
      };
    },
  );

  handleAuthorized(IPC_CHANNELS.AUTH_LOGOUT, async () => {
    const credPath = join(app.getPath("userData"), "session.enc");
    await fs.unlink(credPath).catch((err) => {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        console.warn("[Desktop Auth] Logout session unlink warning:", err);
      }
    });
  });

  handleAuthorized(IPC_CHANNELS.AUTH_GET_STORED_SESSION, async () => {
    try {
      const credPath = join(app.getPath("userData"), "session.enc");
      const encrypted = await fs.readFile(credPath).catch(() => null);
      if (!encrypted) return null;
      const { safeStorage } = await import("electron");
      const canEncrypt = await safeStorage.isAsyncEncryptionAvailable();
      if (!canEncrypt) return null;
      const decrypted = await safeStorage.decryptStringAsync(encrypted);
      const refreshToken = decrypted.result;
      const apiBaseUrl =
        process.env["VITE_API_BASE_URL"] || "http://127.0.0.1:3000";
      const res = await fetch(`${apiBaseUrl}/api/v1/auth/desktop-refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.refreshToken) {
        const newEnc = await safeStorage.encryptStringAsync(data.refreshToken);
        await fs.writeFile(credPath, newEnc);
      }
      const meRes = await fetch(`${apiBaseUrl}/api/v1/users/me`, {
        headers: {
          Authorization: `Bearer ${data.accessToken || data.refreshToken}`,
        },
      });
      if (!meRes.ok) return null;
      const meData = await meRes.json();
      return {
        user: meData.user || meData,
        sessionToken: data.accessToken || data.refreshToken,
        csrfToken: data.csrfToken,
      };
    } catch (err) {
      console.warn("[Desktop Auth] Stored session restore skipped:", err);
      return null;
    }
  });
}
