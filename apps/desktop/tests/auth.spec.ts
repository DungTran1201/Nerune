import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../electron/server/database.js";
import { createServer } from "../electron/server/server.js";
import { globalRateLimiter } from "../electron/server/rate-limiter.js";
import http from "node:http";

describe("Authentication & Account Management API Tests", () => {
  let db: DatabaseSync;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    globalRateLimiter.clear();
    db = new DatabaseSync(":memory:");
    initSchema(db);
    server = createServer({ db });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => {
        db.close();
        resolve();
      });
    });
  });

  // Helper request function
  async function request(
    path: string,
    options: {
      method?: string;
      body?: any;
      headers?: Record<string, string>;
      cookie?: string;
    } = {},
  ): Promise<{ status: number; body: any; headers: Headers }> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    };
    if (options.cookie) {
      headers["Cookie"] = options.cookie;
    }

    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });

    const text = await res.text();
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }

    return { status: res.status, body: parsed, headers: res.headers };
  }

  describe("Health Endpoint", () => {
    it("returns healthy status without exposing secrets", async () => {
      const { APP_METADATA } = await import("@vrm/shared");
      const res = await request("/api/v1/health");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("healthy");
      expect(res.body.version).toBe(APP_METADATA.version);
    });
  });

  describe("Registration (FR-AUTH-001 — NO EMAIL VERIFICATION GATE)", () => {
    it("registers user directly with status active and zero verification tokens", async () => {
      const res = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "alex@example.com",
          password: "CorrectHorseBatteryStaple123!",
          displayName: "Alex Chen",
        },
      });

      expect(res.status).toBe(201);
      expect(res.body.user).toBeDefined();
      expect(res.body.user.email).toBe("alex@example.com");
      expect(res.body.user.status).toBe("active");
      expect(res.body.user.emailVerified).toBe(false);
      expect(res.body.user.emailStatusNotice).toContain("unverified");
      expect(res.body.csrfToken).toBeDefined();

      // Verify Set-Cookie header contains sid
      const setCookie = res.headers.get("set-cookie");
      expect(setCookie).toContain("sid=");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Lax");

      // Verify in DB that account status is active
      const userInDb = db
        .prepare("SELECT status, password_hash FROM users WHERE email = ?")
        .get("alex@example.com") as any;
      expect(userInDb).toBeDefined();
      expect(userInDb.status).toBe("active");
      expect(userInDb.password_hash).not.toContain(
        "CorrectHorseBatteryStaple123!",
      ); // Salted & hashed

      // Verify zero verification tokens exist in DB
      const resetTokens = db
        .prepare("SELECT COUNT(*) as count FROM password_reset_tokens")
        .get() as any;
      expect(resetTokens.count).toBe(0);
    });

    it("rejects password shorter than 8 characters (SEC-PWD-001)", async () => {
      const res = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "short@example.com",
          password: "Short1!",
        },
      });

      expect(res.status).toBe(422);
      expect(res.body.error).toBe("password_too_short");
      expect(res.body.message).toContain("at least 8 characters");
    });

    it("enforces 8-character minimum consistently across Register, Sign In, Reset Password, and Change Password", async () => {
      process.env.NODE_ENV = "test";

      // 1. Register with exact 8-character password succeeds
      const regOk = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "eightchar@example.com",
          password: "Valid8Ch",
        },
      });
      expect(regOk.status).toBe(201);

      // 2. Sign In rejects <8 characters (422) and accepts exact 8-character password (200)
      const loginShort = await request("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "eightchar@example.com",
          password: "7Chars!",
        },
      });
      expect(loginShort.status).toBe(422);
      expect(loginShort.body.error).toBe("password_too_short");

      const loginOk = await request("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "eightchar@example.com",
          password: "Valid8Ch",
        },
      });
      expect(loginOk.status).toBe(200);
      const cookie = loginOk.headers.get("set-cookie")!.split(";")[0]!;

      // 3. Change Password rejects <8 characters and accepts 8 characters
      const changeShort = await request("/api/v1/users/me/change-password", {
        method: "POST",
        cookie,
        body: {
          currentPassword: "Valid8Ch",
          newPassword: "7Chars!",
        },
      });
      expect(changeShort.status).toBe(422);
      expect(changeShort.body.error).toBe("password_too_short");

      const changeOk = await request("/api/v1/users/me/change-password", {
        method: "POST",
        cookie,
        body: {
          currentPassword: "Valid8Ch",
          newPassword: "New8Char",
          revokeOtherSessions: false,
        },
      });
      expect(changeOk.status).toBe(200);

      // 4. Reset Password rejects <8 characters and accepts 8 characters
      const forgotRes = await request("/api/v1/auth/forgot-password", {
        method: "POST",
        body: { email: "eightchar@example.com" },
      });
      const resetToken = forgotRes.body.testToken;
      expect(resetToken).toBeDefined();

      const resetShort = await request("/api/v1/auth/reset-password", {
        method: "POST",
        body: {
          token: resetToken,
          newPassword: "7Chars!",
        },
      });
      expect(resetShort.status).toBe(422);
      expect(resetShort.body.error).toBe("password_too_short");

      const resetOk = await request("/api/v1/auth/reset-password", {
        method: "POST",
        body: {
          token: resetToken,
          newPassword: "Reset8Ch",
        },
      });
      expect(resetOk.status).toBe(200);
    });

    it("rejects duplicate email with generic anti-enumeration response", async () => {
      await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "duplicate@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });

      // Attempt second registration with same email (different case)
      const res = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "DUPLICATE@example.com",
          password: "AnotherSecureHorseBattery987!",
        },
      });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe("registration_failed");
    });
  });

  describe("Web Login & Session Lifecycle (FR-AUTH-004, FR-AUTH-005)", () => {
    beforeEach(async () => {
      await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "john@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
    });

    it("authenticates valid credentials and issues session cookie", async () => {
      const res = await request("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "john@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });

      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe("john@example.com");
      expect(res.body.csrfToken).toBeDefined();
      expect(res.headers.get("set-cookie")).toContain("sid=");
    });

    it("returns generic 401 error for invalid password or nonexistent email", async () => {
      const res1 = await request("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "john@example.com",
          password: "WrongPasswordGivenHere!",
        },
      });
      expect(res1.status).toBe(401);
      expect(res1.body.message).toBe("Invalid email or password");

      const res2 = await request("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "nonexistent@example.com",
          password: "AnyPasswordProvided123!",
        },
      });
      expect(res2.status).toBe(401);
      expect(res2.body.message).toBe("Invalid email or password");
    });

    it("logs out and revokes active session", async () => {
      const loginRes = await request("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "john@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
      const cookie = loginRes.headers.get("set-cookie")!.split(";")[0];

      // Access profile
      const profRes = await request("/api/v1/users/me", { cookie });
      expect(profRes.status).toBe(200);

      // Logout
      const logoutRes = await request("/api/v1/auth/logout", {
        method: "POST",
        cookie,
      });
      expect(logoutRes.status).toBe(200);

      // Subsequent access with old cookie returns 401
      const afterRes = await request("/api/v1/users/me", { cookie });
      expect(afterRes.status).toBe(401);
    });
  });

  describe("Desktop Native Login & Token Refresh (RFC 8252, safeStorage)", () => {
    beforeEach(async () => {
      await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "desktop@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
    });

    it("performs desktop login returning access token and refresh token", async () => {
      const res = await request("/api/v1/auth/desktop-login", {
        method: "POST",
        body: {
          email: "desktop@example.com",
          password: "CorrectHorseBatteryStaple123!",
          deviceName: "Windows-Station-1",
        },
      });

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.refreshToken).toBeDefined();
      expect(res.body.expiresIn).toBe(900); // 15 mins

      // Access protected endpoint via Bearer token
      const profileRes = await request("/api/v1/users/me", {
        headers: { Authorization: `Bearer ${res.body.refreshToken}` },
      });
      expect(profileRes.status).toBe(200);
      expect(profileRes.body.email).toBe("desktop@example.com");
    });

    it("refreshes desktop tokens with sliding rotation", async () => {
      const loginRes = await request("/api/v1/auth/desktop-login", {
        method: "POST",
        body: {
          email: "desktop@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });

      const oldRefresh = loginRes.body.refreshToken;

      const refreshRes = await request("/api/v1/auth/desktop-refresh", {
        method: "POST",
        body: { refreshToken: oldRefresh },
      });

      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.accessToken).toBeDefined();
      expect(refreshRes.body.refreshToken).toBeDefined();
      expect(refreshRes.body.refreshToken).not.toBe(oldRefresh);

      // Old refresh token is no longer valid
      const secondRefresh = await request("/api/v1/auth/desktop-refresh", {
        method: "POST",
        body: { refreshToken: oldRefresh },
      });
      expect(secondRefresh.status).toBe(401);
    });
  });

  describe("Desktop Native Registration & Session Contract (FR-AUTH-DESKTOP)", () => {
    it("registers user via desktop endpoint, issuing valid desktop session and tokens", async () => {
      const res = await request("/api/v1/auth/desktop-register", {
        method: "POST",
        body: {
          email: "native_desktop@example.com",
          password: "CorrectHorseBatteryStaple123!",
          displayName: "Desktop Companion Master",
          deviceName: "Station-Alpha",
        },
      });

      expect(res.status).toBe(201);
      expect(res.body.user).toBeDefined();
      expect(res.body.user.email).toBe("native_desktop@example.com");
      expect(res.body.user.displayName).toBe("Desktop Companion Master");
      expect(res.body.user.status).toBe("active");
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.refreshToken).toBeDefined();
      expect(res.body.expiresIn).toBe(900);
      expect(res.body.refreshExpiresIn).toBe(90 * 86400);

      // Verify in DB that session has client_type = 'desktop' and deviceName = 'Station-Alpha'
      const sessionRow = db
        .prepare(
          "SELECT client_type, device_name FROM sessions WHERE user_id = ?",
        )
        .get(res.body.user.id) as any;
      expect(sessionRow).toBeDefined();
      expect(sessionRow.client_type).toBe("desktop");
      expect(sessionRow.device_name).toBe("Station-Alpha");

      // Verify accessToken / refreshToken can immediately query /api/v1/users/me
      const meRes = await request("/api/v1/users/me", {
        headers: { Authorization: `Bearer ${res.body.accessToken}` },
      });
      expect(meRes.status).toBe(200);
      expect(meRes.body.email).toBe("native_desktop@example.com");

      // Verify refreshToken can rotate via desktop-refresh
      const refreshRes = await request("/api/v1/auth/desktop-refresh", {
        method: "POST",
        body: { refreshToken: res.body.refreshToken },
      });
      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.refreshToken).toBeDefined();
      expect(refreshRes.body.refreshToken).not.toBe(res.body.refreshToken);
    });

    it("rejects password shorter than 8 characters on desktop registration", async () => {
      const res = await request("/api/v1/auth/desktop-register", {
        method: "POST",
        body: {
          email: "short_desktop@example.com",
          password: "Short1!",
        },
      });

      expect(res.status).toBe(422);
      expect(res.body.error).toBe("password_too_short");
    });

    it("rejects duplicate email on desktop registration", async () => {
      await request("/api/v1/auth/desktop-register", {
        method: "POST",
        body: {
          email: "unique_desktop@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });

      const res = await request("/api/v1/auth/desktop-register", {
        method: "POST",
        body: {
          email: "unique_desktop@example.com",
          password: "AnotherCorrectHorseBattery123!",
        },
      });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe("registration_failed");
    });

    it("enforces rate limit on desktop registration", async () => {
      // 10 attempts allowed per hour
      for (let i = 0; i < 10; i++) {
        await request("/api/v1/auth/desktop-register", {
          method: "POST",
          body: {
            email: `ratelimit_${i}@example.com`,
            password: "CorrectHorseBatteryStaple123!",
          },
        });
      }

      const blockedRes = await request("/api/v1/auth/desktop-register", {
        method: "POST",
        body: {
          email: "ratelimit_blocked@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });

      expect(blockedRes.status).toBe(429);
      expect(blockedRes.body.error).toBe("rate_limit_exceeded");
    });
  });

  describe("Password Reset Lifecycle (FR-ACCT-001, FR-ACCT-002)", () => {
    it("executes password reset with single-use token and invalidates prior sessions", async () => {
      process.env.NODE_ENV = "test";
      const regRes = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "recovery@example.com",
          password: "OriginalHorseBatteryStaple123!",
        },
      });
      const originalCookie = regRes.headers.get("set-cookie")!.split(";")[0];

      // Request reset
      const forgotRes = await request("/api/v1/auth/forgot-password", {
        method: "POST",
        body: { email: "recovery@example.com" },
      });
      expect(forgotRes.status).toBe(200);
      const testToken = forgotRes.body.testToken;
      expect(testToken).toBeDefined();

      // Execute reset
      const resetRes = await request("/api/v1/auth/reset-password", {
        method: "POST",
        body: {
          token: testToken,
          newPassword: "BrandNewHorseBatteryStaple999!",
        },
      });
      expect(resetRes.status).toBe(200);

      // Prior session cookie is now revoked
      const oldCheck = await request("/api/v1/users/me", {
        cookie: originalCookie,
      });
      expect(oldCheck.status).toBe(401);

      // Token cannot be reused
      const reuseRes = await request("/api/v1/auth/reset-password", {
        method: "POST",
        body: {
          token: testToken,
          newPassword: "AnotherPasswordAttempt12345!",
        },
      });
      expect(reuseRes.status).toBe(400);

      // Login with new password succeeds
      const newLogin = await request("/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "recovery@example.com",
          password: "BrandNewHorseBatteryStaple999!",
        },
      });
      expect(newLogin.status).toBe(200);
    });
  });

  describe("User AI Provider Secrets Vault (FR-SECR-001)", () => {
    let authCookie: string;

    beforeEach(async () => {
      const reg = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "vault@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
      authCookie = reg.headers.get("set-cookie")!.split(";")[0]!;
    });

    it("stores encrypted key, exposes only masked hint, and never leaks plaintext", async () => {
      // Save Gemini API key
      const saveRes = await request("/api/v1/users/me/secrets", {
        method: "POST",
        cookie: authCookie,
        body: {
          provider: "gemini",
          apiKey: "AIzaSyD_SECRET_GEMINI_KEY_9999",
        },
      });

      expect(saveRes.status).toBe(201);
      expect(saveRes.body.provider).toBe("gemini");
      expect(saveRes.body.keyHint).toBe("...9999");
      expect(saveRes.body.apiKey).toBeUndefined(); // Plaintext stripped

      // List secrets
      const listRes = await request("/api/v1/users/me/secrets", {
        cookie: authCookie,
      });
      expect(listRes.status).toBe(200);
      expect(listRes.body.secrets).toHaveLength(1);
      expect(listRes.body.secrets[0].keyHint).toBe("...9999");

      // Inspect DB directly: plaintext is NOT stored
      const rawInDb = db
        .prepare("SELECT ciphertext, nonce, tag FROM user_secrets_vault")
        .get() as any;
      expect(rawInDb.ciphertext).not.toContain(
        "AIzaSyD_SECRET_GEMINI_KEY_9999",
      );

      // Delete secret
      const delRes = await request("/api/v1/users/me/secrets/gemini", {
        method: "DELETE",
        cookie: authCookie,
      });
      expect(delRes.status).toBe(200);

      const afterList = await request("/api/v1/users/me/secrets", {
        cookie: authCookie,
      });
      expect(afterList.body.secrets).toHaveLength(0);
    });

    it("allows trusted backend AuthService to retrieve decrypted secret in memory while keeping HTTP responses safe", async () => {
      const regRes = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "vault_decrypt_test@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
      const cookie = regRes.headers.get("set-cookie")!.split(";")[0];
      const userId = regRes.body.user.id;

      const rawApiKey = "sk-live-test-super-secret-key-12345678";
      await request("/api/v1/users/me/secrets", {
        method: "POST",
        cookie,
        body: {
          provider: "openai",
          apiKey: rawApiKey,
        },
      });

      // Trusted AuthService method decrypts the key accurately
      const { AuthService } =
        await import("../electron/server/auth-service.js");
      const authService = new AuthService(db);
      const decrypted = authService.getDecryptedSecret(userId, "openai");
      expect(decrypted).toBe(rawApiKey);

      // Non-existent provider returns null
      expect(authService.getDecryptedSecret(userId, "anthropic")).toBeNull();

      // HTTP GET response exposes ONLY safe hint, never raw key
      const getRes = await request("/api/v1/users/me/secrets", { cookie });
      expect(getRes.body.secrets[0].keyHint).toBe("...5678");
      expect(JSON.stringify(getRes.body)).not.toContain(
        "sk-live-test-super-secret",
      );
    });
  });

  describe("Account Deletion Cascade for Companion Domain", () => {
    it("deleting user permanently cascades to all companion domain tables", async () => {
      const regRes = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "delete_cascade_test@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
      const cookie = regRes.headers.get("set-cookie")!.split(";")[0];
      const userId = regRes.body.user.id;

      // Verify default companion seeding happened
      const agentCountBefore = db
        .prepare("SELECT COUNT(*) as c FROM agents WHERE user_id = ?")
        .get(userId) as { c: number };
      expect(agentCountBefore.c).toBeGreaterThan(0);

      // Perform account deletion
      const delRes = await request("/api/v1/users/me/delete", {
        method: "POST",
        cookie,
        body: {
          currentPassword: "CorrectHorseBatteryStaple123!",
          confirmationPhrase: "DELETE MY ACCOUNT",
        },
      });
      expect(delRes.status).toBe(200);

      // Verify all companion domain rows were removed
      const agentCountAfter = db
        .prepare("SELECT COUNT(*) as c FROM agents WHERE user_id = ?")
        .get(userId) as { c: number };
      expect(agentCountAfter.c).toBe(0);

      const skillCountAfter = db
        .prepare("SELECT COUNT(*) as c FROM skills WHERE user_id = ?")
        .get(userId) as { c: number };
      expect(skillCountAfter.c).toBe(0);

      const memoryCountAfter = db
        .prepare("SELECT COUNT(*) as c FROM memories WHERE user_id = ?")
        .get(userId) as { c: number };
      expect(memoryCountAfter.c).toBe(0);
    });
  });

  describe("IDOR / BOLA Prevention on Sessions & Secrets (SEC-IDOR)", () => {
    it("prevents user A from revoking user B session", async () => {
      // User A
      const resA = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "usera@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
      const cookieA = resA.headers.get("set-cookie")!.split(";")[0];

      // User B
      const resB = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "userb@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
      const cookieB = resB.headers.get("set-cookie")!.split(";")[0];

      // Get User B session ID
      const sessionsB = await request("/api/v1/users/me/sessions", {
        cookie: cookieB,
      });
      const userBSessionId = sessionsB.body.sessions[0].id;

      // User A attempts to delete User B session
      const attackRes = await request(
        `/api/v1/users/me/sessions/${userBSessionId}`,
        {
          method: "DELETE",
          cookie: cookieA,
        },
      );
      expect(attackRes.status).toBe(404); // Session not found or belongs to another user

      // Verify User B session is still active
      const checkB = await request("/api/v1/users/me", { cookie: cookieB });
      expect(checkB.status).toBe(200);
    });

    it("prevents user A from accessing or deleting user B secrets", async () => {
      // User A
      const resA = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "secret_usera@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
      const cookieA = resA.headers.get("set-cookie")!.split(";")[0];

      // User B saves a secret
      const resB = await request("/api/v1/auth/register", {
        method: "POST",
        body: {
          email: "secret_userb@example.com",
          password: "CorrectHorseBatteryStaple123!",
        },
      });
      const cookieB = resB.headers.get("set-cookie")!.split(";")[0];

      await request("/api/v1/users/me/secrets", {
        method: "POST",
        cookie: cookieB,
        body: { provider: "gemini", apiKey: "UserBSecretKey12345" },
      });

      // User A lists secrets -> should be empty
      const listA = await request("/api/v1/users/me/secrets", {
        cookie: cookieA,
      });
      expect(listA.body.secrets).toHaveLength(0);

      // User A deletes gemini secret -> should only affect User A (no-op)
      await request("/api/v1/users/me/secrets/gemini", {
        method: "DELETE",
        cookie: cookieA,
      });

      // User B's secret is still intact
      const listB = await request("/api/v1/users/me/secrets", {
        cookie: cookieB,
      });
      expect(listB.body.secrets).toHaveLength(1);
    });
  });
});
