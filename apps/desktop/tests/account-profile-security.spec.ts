import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import http from "node:http";
import { initSchema } from "../electron/server/database.js";
import { createServer } from "../electron/server/server.js";
import { globalRateLimiter } from "../electron/server/rate-limiter.js";

describe("F01 Two-Role Account Profile, Credentials & Recovery Security", () => {
  let db: DatabaseSync;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    process.env.NODE_ENV = "test";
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

  async function registerUser(
    email: string,
    password: string = "SecurePass123!",
    displayName: string = "Test User",
  ) {
    const res = await request("/api/v1/auth/register", {
      method: "POST",
      body: { email, password, displayName },
    });
    expect(res.status).toBe(201);
    const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
    return {
      user: res.body.user,
      cookie,
      csrfToken: res.body.csrfToken as string,
    };
  }

  describe("Migration 008 Upgrade Compatibility", () => {
    it("upgrades a legacy migration-001 database without losing existing user or profile records", () => {
      const legacyDb = new DatabaseSync(":memory:");
      legacyDb.exec(`
        CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          failed_login_attempts INTEGER NOT NULL DEFAULT 0,
          lockout_until TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE user_profiles (
          user_id TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          avatar_url TEXT,
          locale TEXT NOT NULL DEFAULT 'en-US',
          timezone TEXT NOT NULL DEFAULT 'UTC',
          updated_at TEXT NOT NULL,
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          client_type TEXT NOT NULL,
          device_name TEXT NOT NULL,
          ip_subnet TEXT NOT NULL,
          idle_expires_at TEXT NOT NULL,
          absolute_expires_at TEXT NOT NULL,
          revoked_at TEXT,
          created_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL
        );
        CREATE TABLE password_reset_tokens (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          used_at TEXT,
          ip_subnet TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE user_secrets_vault (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          provider TEXT NOT NULL,
          ciphertext TEXT NOT NULL,
          nonce TEXT NOT NULL,
          tag TEXT NOT NULL,
          key_hint TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE audit_logs (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          event_type TEXT NOT NULL,
          status TEXT NOT NULL,
          ip_subnet TEXT NOT NULL,
          user_agent_summary TEXT NOT NULL,
          metadata TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        INSERT INTO schema_migrations VALUES (1, '001_base_auth', '2026-01-01T00:00:00.000Z');
        INSERT INTO users VALUES ('u1', 'legacy@waifu.local', 'hash', 'active', 0, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
        INSERT INTO user_profiles VALUES ('u1', 'Legacy User', NULL, 'en-US', 'UTC', '2026-01-01T00:00:00.000Z');
      `);

      initSchema(legacyDb);

      const profileCols = legacyDb
        .prepare("PRAGMA table_info(user_profiles)")
        .all() as Array<{ name: string }>;
      expect(profileCols.map((c) => c.name)).toEqual(
        expect.arrayContaining([
          "nickname",
          "date_of_birth",
          "pronouns",
          "bio",
          "location",
          "website",
        ]),
      );

      const userCols = legacyDb
        .prepare("PRAGMA table_info(users)")
        .all() as Array<{ name: string }>;
      expect(userCols.map((c) => c.name)).toEqual(
        expect.arrayContaining([
          "phone_number",
          "recovery_key_hash",
          "recovery_key_hint",
          "password_changed_at",
        ]),
      );

      const preserved = legacyDb
        .prepare("SELECT display_name FROM user_profiles WHERE user_id = ?")
        .get("u1") as { display_name: string };
      expect(preserved.display_name).toBe("Legacy User");

      legacyDb.close();
    });
  });

  describe("Role 1 — Personal Profile Management & Boundary", () => {
    it("updates avatar, displayName, nickname, dateOfBirth, pronouns, bio, location, website, timezone, and locale", async () => {
      const { cookie } = await registerUser("role1@example.com");
      const validPngDataUrl =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

      const patchRes = await request("/api/v1/users/me", {
        method: "PATCH",
        cookie,
        body: {
          displayName: "Minh Anh",
          nickname: "Kira",
          avatarUrl: validPngDataUrl,
          dateOfBirth: "2001-05-14",
          pronouns: "She/Her",
          bio: "Building local desktop AI companions.",
          location: "Ho Chi Minh City",
          website: "https://example.com",
          timezone: "Asia/Ho_Chi_Minh",
          locale: "vi-VN",
          // Attempted Role 2 injection must be strictly ignored
          email: "hijack@example.com",
          phoneNumber: "+84999999999",
        },
      });

      expect(patchRes.status).toBe(200);
      expect(patchRes.body.displayName).toBe("Minh Anh");
      expect(patchRes.body.nickname).toBe("Kira");
      expect(patchRes.body.avatarUrl).toBe(validPngDataUrl);
      expect(patchRes.body.dateOfBirth).toBe("2001-05-14");
      expect(patchRes.body.pronouns).toBe("She/Her");
      expect(patchRes.body.bio).toBe("Building local desktop AI companions.");
      expect(patchRes.body.location).toBe("Ho Chi Minh City");
      expect(patchRes.body.website).toBe("https://example.com");
      expect(patchRes.body.timezone).toBe("Asia/Ho_Chi_Minh");
      expect(patchRes.body.locale).toBe("vi-VN");
      // Sensitive credentials remained untouched
      expect(patchRes.body.email).toBe("role1@example.com");
      expect(patchRes.body.phoneNumber).toBeNull();
    });

    it("rejects XSS SVG/JS avatar URLs, future birth dates, and invalid websites", async () => {
      const { cookie } = await registerUser("role1-guard@example.com");

      const svgRes = await request("/api/v1/users/me", {
        method: "PATCH",
        cookie,
        body: { avatarUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
      });
      expect(svgRes.status).toBe(422);
      expect(svgRes.body.error).toBe("invalid_avatar_format");

      const jsRes = await request("/api/v1/users/me", {
        method: "PATCH",
        cookie,
        body: { avatarUrl: "javascript:alert(1)" },
      });
      expect(jsRes.status).toBe(422);

      const dobRes = await request("/api/v1/users/me", {
        method: "PATCH",
        cookie,
        body: { dateOfBirth: "2999-01-01" },
      });
      expect(dobRes.status).toBe(422);
      expect(dobRes.body.error).toBe("invalid_date_of_birth");

      const webRes = await request("/api/v1/users/me", {
        method: "PATCH",
        cookie,
        body: { website: "ftp://invalid.local" },
      });
      expect(webRes.status).toBe(422);
      expect(webRes.body.error).toBe("invalid_website_url");
    });
  });

  describe("Role 2 — Account Credentials, Lockout & Recovery Security", () => {
    it("enforces current password verification for email and phone updates with duplicate protection", async () => {
      const userA = await registerUser("usera.cred@example.com", "PassAlpha1!");
      const userB = await registerUser("userb.cred@example.com", "PassBravo1!");

      // Wrong password rejected on change-email
      const badPwdEmail = await request("/api/v1/users/me/change-email", {
        method: "POST",
        cookie: userA.cookie,
        body: {
          currentPassword: "WrongPassword!",
          newEmail: "newa@example.com",
        },
      });
      expect(badPwdEmail.status).toBe(401);

      // Duplicate email rejected
      const dupEmail = await request("/api/v1/users/me/change-email", {
        method: "POST",
        cookie: userA.cookie,
        body: {
          currentPassword: "PassAlpha1!",
          newEmail: "userb.cred@example.com",
        },
      });
      expect(dupEmail.status).toBe(409);

      // Valid email update succeeds
      const okEmail = await request("/api/v1/users/me/change-email", {
        method: "POST",
        cookie: userA.cookie,
        body: {
          currentPassword: "PassAlpha1!",
          newEmail: "usera.updated@example.com",
        },
      });
      expect(okEmail.status).toBe(200);
      expect(okEmail.body.email).toBe("usera.updated@example.com");

      // Invalid phone format rejected
      const badPhone = await request("/api/v1/users/me/phone", {
        method: "POST",
        cookie: userA.cookie,
        body: { currentPassword: "PassAlpha1!", phoneNumber: "123" },
      });
      expect(badPhone.status).toBe(422);
      expect(badPhone.body.error).toBe("invalid_phone_format");

      // Valid phone update succeeds and normalizes
      const okPhone = await request("/api/v1/users/me/phone", {
        method: "POST",
        cookie: userA.cookie,
        body: {
          currentPassword: "PassAlpha1!",
          phoneNumber: "+84 912-345-678",
        },
      });
      expect(okPhone.status).toBe(200);
      expect(okPhone.body.phoneNumber).toBe("+84912345678");

      // User B cannot claim the same phone number
      const dupPhone = await request("/api/v1/users/me/phone", {
        method: "POST",
        cookie: userB.cookie,
        body: { currentPassword: "PassBravo1!", phoneNumber: "+84912345678" },
      });
      expect(dupPhone.status).toBe(409);
      expect(dupPhone.body.error).toBe("phone_already_in_use");

      // User A removes phone number
      const removePhone = await request("/api/v1/users/me/phone", {
        method: "POST",
        cookie: userA.cookie,
        body: { currentPassword: "PassAlpha1!", phoneNumber: null },
      });
      expect(removePhone.status).toBe(200);
      expect(removePhone.body.phoneNumber).toBeNull();
    });

    it("prevents reusing the same password during change-password", async () => {
      const { cookie } = await registerUser(
        "reuse.guard@example.com",
        "SamePass123!",
      );

      const res = await request("/api/v1/users/me/change-password", {
        method: "POST",
        cookie,
        body: {
          currentPassword: "SamePass123!",
          newPassword: "SamePass123!",
        },
      });
      expect(res.status).toBe(422);
      expect(res.body.error).toBe("password_must_differ");
    });

    it("locks account after 5 consecutive failed logins and unlocks upon Recovery Key reset", async () => {
      const { user, cookie } = await registerUser(
        "lockout@example.com",
        "InitialPass123!",
      );

      // Issue single-use Recovery Key while authenticated
      const issueRes = await request("/api/v1/users/me/recovery-key", {
        method: "POST",
        cookie,
        body: { currentPassword: "InitialPass123!" },
      });
      expect(issueRes.status).toBe(201);
      const recoveryKey = issueRes.body.recoveryKey as string;
      expect(recoveryKey).toMatch(/^YCW-[A-F0-9]{4}(-[A-F0-9]{4}){3}$/);

      // Ensure plaintext recovery key is NEVER stored in DB
      const row = db
        .prepare("SELECT recovery_key_hash FROM users WHERE id = ?")
        .get(user.id) as { recovery_key_hash: string };
      expect(row.recovery_key_hash).toBeTruthy();
      expect(row.recovery_key_hash).not.toContain(recoveryKey);

      // 5 failed logins trigger lockout
      for (let i = 0; i < 5; i++) {
        const failRes = await request("/api/v1/auth/login", {
          method: "POST",
          body: { email: "lockout@example.com", password: "WrongPassword9!" },
        });
        expect(failRes.status).toBe(401);
      }

      // 6th attempt even with correct password is blocked while locked
      const lockedRes = await request("/api/v1/auth/login", {
        method: "POST",
        body: { email: "lockout@example.com", password: "InitialPass123!" },
      });
      expect(lockedRes.status).toBe(429);
      expect(lockedRes.body.error).toBe("account_locked");

      // Wrong recovery key fails cleanly
      const badRecRes = await request("/api/v1/auth/recover-with-key", {
        method: "POST",
        body: {
          email: "lockout@example.com",
          recoveryKey: "YCW-0000-0000-0000-0000",
          newPassword: "RecoveredPass99!",
        },
      });
      expect(badRecRes.status).toBe(401);

      // Valid recovery key resets password, unlocks account, consumes key, and revokes old sessions
      const okRecRes = await request("/api/v1/auth/recover-with-key", {
        method: "POST",
        body: {
          email: "lockout@example.com",
          recoveryKey,
          newPassword: "RecoveredPass99!",
        },
      });
      expect(okRecRes.status).toBe(200);

      // Old session revoked
      const oldMe = await request("/api/v1/users/me", { cookie });
      expect(oldMe.status).toBe(401);

      // Single-use key cannot be reused
      const reuseKeyRes = await request("/api/v1/auth/recover-with-key", {
        method: "POST",
        body: {
          email: "lockout@example.com",
          recoveryKey,
          newPassword: "AnotherPass999!",
        },
      });
      expect(reuseKeyRes.status).toBe(401);

      // Login with new password succeeds & audit trail includes recovery event
      const loginNew = await request("/api/v1/auth/login", {
        method: "POST",
        body: { email: "lockout@example.com", password: "RecoveredPass99!" },
      });
      expect(loginNew.status).toBe(200);
      const newCookie = loginNew.headers.get("set-cookie")!.split(";")[0]!;

      const eventsRes = await request("/api/v1/users/me/security-events", {
        cookie: newCookie,
      });
      expect(eventsRes.status).toBe(200);
      const eventTypes = eventsRes.body.events.map((e: any) => e.eventType);
      expect(eventTypes).toEqual(
        expect.arrayContaining([
          "recovery_key_issued",
          "account_locked",
          "password_reset_failed",
          "password_reset_with_recovery_key",
        ]),
      );
    });

    it("supersedes prior reset tokens and validates optional phone challenge on forgot-password", async () => {
      const { cookie } = await registerUser(
        "supersede@example.com",
        "SupPass123!",
      );

      await request("/api/v1/users/me/phone", {
        method: "POST",
        cookie,
        body: { currentPassword: "SupPass123!", phoneNumber: "+84901234567" },
      });

      // Mismatched phone returns generic 200 without issuing testToken
      const wrongPhoneReset = await request("/api/v1/auth/forgot-password", {
        method: "POST",
        body: { email: "supersede@example.com", phoneNumber: "+84999999999" },
      });
      expect(wrongPhoneReset.status).toBe(200);
      expect(wrongPhoneReset.body.testToken).toBeUndefined();

      // First valid request issues token1
      const req1 = await request("/api/v1/auth/forgot-password", {
        method: "POST",
        body: { email: "supersede@example.com", phoneNumber: "+84901234567" },
      });
      const token1 = req1.body.testToken as string;
      expect(token1).toBeTruthy();

      // Second valid request supersedes token1 with token2
      const req2 = await request("/api/v1/auth/forgot-password", {
        method: "POST",
        body: { email: "supersede@example.com" },
      });
      const token2 = req2.body.testToken as string;
      expect(token2).toBeTruthy();
      expect(token2).not.toBe(token1);

      // token1 must be rejected
      const tryOld = await request("/api/v1/auth/reset-password", {
        method: "POST",
        body: { token: token1, newPassword: "UpdatedPass123!" },
      });
      expect(tryOld.status).toBe(400);

      // token2 succeeds
      const tryNew = await request("/api/v1/auth/reset-password", {
        method: "POST",
        body: { token: token2, newPassword: "UpdatedPass123!" },
      });
      expect(tryNew.status).toBe(200);
    });
  });
});
