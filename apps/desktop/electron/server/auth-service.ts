import type { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import type {
  UserProfile,
  UserSession,
  ProviderSecretItem,
  UpdatePersonalProfileRequest,
  SecurityAuditEventItem,
  RecoveryKeyIssueResponse,
} from "@vrm/platform-contracts";
import { PASSWORD_POLICY } from "@vrm/shared";
import {
  hashPassword,
  verifyPassword,
  generateRandomToken,
  hashToken,
  encryptSecret,
  decryptSecretWithMeta,
} from "./crypto.js";
import { CompanionRepository } from "./companion-repository.js";

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  status: string;
  failed_login_attempts: number;
  lockout_until: string | null;
  phone_number?: string | null;
  recovery_key_hash?: string | null;
  recovery_key_hint?: string | null;
  recovery_key_updated_at?: string | null;
  email_updated_at?: string | null;
  phone_updated_at?: string | null;
  password_changed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProfileRow {
  user_id: string;
  display_name: string;
  nickname?: string | null;
  avatar_url: string | null;
  date_of_birth?: string | null;
  pronouns?: string | null;
  bio?: string | null;
  location?: string | null;
  website?: string | null;
  locale: string;
  timezone: string;
  updated_at: string;
}

export interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  client_type: "web" | "desktop";
  device_name: string;
  ip_subnet: string;
  idle_expires_at: string;
  absolute_expires_at: string;
  revoked_at: string | null;
  created_at: string;
  last_seen_at: string;
}

const MAX_AVATAR_DATA_URL_LENGTH = 700_000;
const MAX_LOCKOUT_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

const EVENT_SUMMARY_MAP: Record<string, string> = {
  profile_updated: "Personal profile information updated",
  email_changed: "Primary account email updated",
  phone_updated: "Recovery phone number updated",
  phone_removed: "Recovery phone number removed",
  password_changed: "Account password updated",
  password_reset_requested: "Password reset requested",
  password_reset_completed: "Password reset completed via reset token",
  password_reset_with_recovery_key: "Password recovered using Recovery Key",
  password_reset_failed: "Failed password recovery verification attempt",
  recovery_key_issued: "Personal Recovery Key generated",
  recovery_key_revoked: "Personal Recovery Key revoked",
  account_locked: "Account temporarily locked due to failed sign-in attempts",
};

export class AuthService {
  constructor(private db: DatabaseSync) {}

  private normalizePhoneNumber(phoneRaw: string): string | null {
    const trimmed = phoneRaw.trim();
    if (!trimmed) return null;
    const compact = trimmed.replace(/[\s\-().]/g, "");
    if (!/^\+?[0-9]{8,15}$/.test(compact)) {
      throw new Error("invalid_phone_format");
    }
    return compact;
  }

  private normalizeRecoveryKey(keyRaw: string): string {
    return keyRaw.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  }

  private recordAuditEvent(
    userId: string | null,
    eventType: string,
    status: "success" | "failure" | "warning",
    ipSubnet: string,
    metadata: Record<string, unknown> = {},
  ): void {
    try {
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, user_id, event_type, status, ip_subnet, user_agent_summary, metadata, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          userId,
          eventType,
          status,
          ipSubnet,
          "desktop-control-plane",
          JSON.stringify(metadata),
          new Date().toISOString(),
        );
    } catch {
      // Do not fail primary auth flow if audit_logs is absent in isolated test DBs
    }
  }

  private deriveCsrfToken(sessionId: string, tokenHash: string): string {
    return crypto
      .createHmac("sha256", tokenHash)
      .update(sessionId)
      .digest("hex")
      .slice(0, 32);
  }

  public async register(
    emailRaw: string,
    passwordRaw: string,
    displayNameRaw?: string,
    ipSubnet: string = "127.0.0.1/32",
    clientType: "web" | "desktop" = "web",
    deviceName?: string,
  ): Promise<{ user: UserProfile; sessionToken: string; csrfToken: string }> {
    const email = emailRaw.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("invalid_email_format");
    }

    if (!passwordRaw || passwordRaw.length < PASSWORD_POLICY.minLength) {
      throw new Error("password_too_short");
    }

    if (passwordRaw.length > PASSWORD_POLICY.maxLength) {
      throw new Error("password_too_long");
    }

    // Check existing email
    const existing = this.db
      .prepare("SELECT id FROM users WHERE email = ?")
      .get(email) as { id: string } | undefined;
    if (existing) {
      // Execute dummy work to equalize timing
      hashPassword(passwordRaw);
      throw new Error("email_already_registered");
    }

    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(passwordRaw);
    const displayName = displayNameRaw?.trim() || email.split("@")[0] || "User";

    this.db.exec("BEGIN TRANSACTION;");
    try {
      this.db
        .prepare(
          "INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(userId, email, passwordHash, "active", now, now);

      this.db
        .prepare(
          "INSERT INTO user_profiles (user_id, display_name, locale, timezone, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(userId, displayName, "en-US", "UTC", now);

      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }

    // Seed initial default companion data (Aiko agent, default skills, rules, tools, conversation)
    try {
      const companionRepo = new CompanionRepository(this.db);
      companionRepo.seedDefaultCompanionData(userId);
    } catch {
      // Ignored if domain tables are absent in an isolated test
    }

    const session = this.createSession(
      userId,
      clientType,
      deviceName || `${clientType}-client`,
      ipSubnet,
    );
    const user = this.getUserProfile(userId);
    if (!user) throw new Error("user_creation_failed");

    return {
      user,
      sessionToken: session.rawToken,
      csrfToken: session.csrfToken,
    };
  }

  public async login(
    emailRaw: string,
    passwordRaw: string,
    ipSubnet: string = "127.0.0.1/32",
    clientType: "web" | "desktop" = "web",
    deviceName: string = "web-browser",
  ): Promise<{ user: UserProfile; sessionToken: string; csrfToken: string }> {
    const email = emailRaw.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("invalid_email_format");
    }
    if (!passwordRaw || passwordRaw.length < PASSWORD_POLICY.minLength) {
      throw new Error("password_too_short");
    }
    if (passwordRaw.length > PASSWORD_POLICY.maxLength) {
      throw new Error("password_too_long");
    }

    const userRow = this.db
      .prepare("SELECT * FROM users WHERE email = ?")
      .get(email) as UserRow | undefined;

    if (!userRow) {
      // Timing attack equalization
      hashPassword(passwordRaw);
      throw new Error("invalid_credentials");
    }

    if (userRow.status !== "active") {
      throw new Error("account_suspended");
    }

    const now = new Date();
    if (userRow.lockout_until && new Date(userRow.lockout_until) > now) {
      throw new Error("account_locked");
    }

    const isMatch = verifyPassword(passwordRaw, userRow.password_hash);
    if (!isMatch) {
      const nextAttempts = (userRow.failed_login_attempts || 0) + 1;
      const shouldLock = nextAttempts >= MAX_LOCKOUT_ATTEMPTS;
      const lockoutUntil = shouldLock
        ? new Date(now.getTime() + LOCKOUT_DURATION_MS).toISOString()
        : null;
      this.db
        .prepare(
          "UPDATE users SET failed_login_attempts = ?, lockout_until = ? WHERE id = ?",
        )
        .run(nextAttempts, lockoutUntil, userRow.id);
      if (shouldLock) {
        this.recordAuditEvent(
          userRow.id,
          "account_locked",
          "warning",
          ipSubnet,
          {
            attempts: nextAttempts,
          },
        );
      }
      throw new Error("invalid_credentials");
    }

    // Reset failed login counter and any expired lockout on success
    this.db
      .prepare(
        "UPDATE users SET failed_login_attempts = 0, lockout_until = NULL WHERE id = ?",
      )
      .run(userRow.id);

    // Ensure companion data exists for existing or legacy users
    try {
      const companionRepo = new CompanionRepository(this.db);
      companionRepo.seedDefaultCompanionData(userRow.id);
    } catch {
      // Ignored
    }

    const session = this.createSession(
      userRow.id,
      clientType,
      deviceName,
      ipSubnet,
    );
    const user = this.getUserProfile(userRow.id);
    if (!user) throw new Error("user_not_found");

    return {
      user,
      sessionToken: session.rawToken,
      csrfToken: session.csrfToken,
    };
  }

  public async desktopRegister(
    emailRaw: string,
    passwordRaw: string,
    displayNameRaw?: string,
    deviceName: string = "Desktop Workstation",
    ipSubnet: string = "127.0.0.1/32",
  ): Promise<{
    accessToken: string;
    sessionToken: string;
    csrfToken: string;
    expiresIn: number;
    refreshToken: string;
    refreshExpiresIn: number;
    user: UserProfile;
  }> {
    const regResult = await this.register(
      emailRaw,
      passwordRaw,
      displayNameRaw,
      ipSubnet,
      "desktop",
      deviceName,
    );

    const refreshToken = regResult.sessionToken;
    const accessToken = regResult.sessionToken;

    return {
      accessToken,
      sessionToken: accessToken,
      csrfToken: regResult.csrfToken,
      expiresIn: 900, // 15 minutes
      refreshToken,
      refreshExpiresIn: 90 * 86400, // 90 days
      user: regResult.user,
    };
  }

  public async desktopLogin(
    emailRaw: string,
    passwordRaw: string,
    deviceName: string = "Desktop Workstation",
    ipSubnet: string = "127.0.0.1/32",
  ): Promise<{
    accessToken: string;
    sessionToken: string;
    csrfToken: string;
    expiresIn: number;
    refreshToken: string;
    refreshExpiresIn: number;
    user: UserProfile;
  }> {
    const loginResult = await this.login(
      emailRaw,
      passwordRaw,
      ipSubnet,
      "desktop",
      deviceName,
    );

    // For desktop: sessionToken acts as the long-lived refresh token and bearer credential
    const refreshToken = loginResult.sessionToken;
    const accessToken = loginResult.sessionToken;

    return {
      accessToken,
      sessionToken: accessToken,
      csrfToken: loginResult.csrfToken,
      expiresIn: 900, // 15 minutes
      refreshToken,
      refreshExpiresIn: 90 * 86400, // 90 days
      user: loginResult.user,
    };
  }

  public async desktopRefresh(refreshToken: string): Promise<{
    accessToken: string;
    csrfToken: string;
    expiresIn: number;
    refreshToken: string;
  }> {
    const tokenHash = hashToken(refreshToken);
    const sessionRow = this.db
      .prepare(
        "SELECT * FROM sessions WHERE token_hash = ? AND revoked_at IS NULL",
      )
      .get(tokenHash) as SessionRow | undefined;

    if (!sessionRow) {
      throw new Error("invalid_or_revoked_token");
    }

    const now = new Date();
    if (new Date(sessionRow.absolute_expires_at) < now) {
      this.db
        .prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?")
        .run(now.toISOString(), sessionRow.id);
      throw new Error("session_expired");
    }

    // Rotate refresh token
    const newRefreshToken = generateRandomToken(32);
    const newTokenHash = hashToken(newRefreshToken);
    const idleExpiry = new Date(Date.now() + 7 * 86400 * 1000).toISOString();

    this.db
      .prepare(
        "UPDATE sessions SET token_hash = ?, idle_expires_at = ?, last_seen_at = ? WHERE id = ?",
      )
      .run(newTokenHash, idleExpiry, now.toISOString(), sessionRow.id);

    return {
      accessToken: newRefreshToken,
      csrfToken: this.deriveCsrfToken(sessionRow.id, newTokenHash),
      expiresIn: 900,
      refreshToken: newRefreshToken,
    };
  }

  public logout(sessionToken: string): void {
    const tokenHash = hashToken(sessionToken);
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?")
      .run(now, tokenHash);
  }

  public logoutAll(userId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
      )
      .run(now, userId);
  }

  public forgotPassword(
    emailRaw: string,
    ipSubnet: string = "127.0.0.1/32",
    phoneNumberRaw?: string,
  ): { message: string; testToken?: string } {
    const email = emailRaw.trim().toLowerCase();
    const userRow = this.db
      .prepare("SELECT id, status, phone_number FROM users WHERE email = ?")
      .get(email) as UserRow | undefined;

    let testToken: string | undefined;

    let phoneMatches = true;
    if (phoneNumberRaw && phoneNumberRaw.trim() && userRow?.phone_number) {
      try {
        const normalizedInput = this.normalizePhoneNumber(phoneNumberRaw);
        phoneMatches = normalizedInput === userRow.phone_number;
      } catch {
        phoneMatches = false;
      }
    }

    if (userRow && userRow.status === "active" && phoneMatches) {
      const rawToken = generateRandomToken(32);
      const tokenHash = hashToken(rawToken);
      const now = new Date();
      const nowIso = now.toISOString();
      const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

      // Supersede any prior unused reset tokens for this account
      this.db
        .prepare(
          "UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
        )
        .run(nowIso, userRow.id);

      this.db
        .prepare(
          "INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, ip_subnet, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(
          crypto.randomUUID(),
          userRow.id,
          tokenHash,
          expiresAt,
          ipSubnet,
          nowIso,
        );

      this.recordAuditEvent(
        userRow.id,
        "password_reset_requested",
        "success",
        ipSubnet,
      );

      testToken = rawToken;
    } else {
      // Timing equalization
      generateRandomToken(32);
    }

    return {
      message:
        "If that email address is in our system, we have dispatched a password reset link to it.",
      testToken: process.env.NODE_ENV === "test" ? testToken : undefined,
    };
  }

  public resetPassword(
    tokenRaw: string,
    newPasswordRaw: string,
    ipSubnet: string = "127.0.0.1/32",
  ): void {
    if (!newPasswordRaw || newPasswordRaw.length < PASSWORD_POLICY.minLength) {
      throw new Error("password_too_short");
    }
    if (newPasswordRaw.length > PASSWORD_POLICY.maxLength) {
      throw new Error("password_too_long");
    }

    const tokenHash = hashToken(tokenRaw);
    const tokenRow = this.db
      .prepare("SELECT * FROM password_reset_tokens WHERE token_hash = ?")
      .get(tokenHash) as
      | {
          id: string;
          user_id: string;
          expires_at: string;
          used_at: string | null;
        }
      | undefined;

    if (!tokenRow || tokenRow.used_at !== null) {
      throw new Error("invalid_or_expired_token");
    }

    const now = new Date();
    const nowIso = now.toISOString();
    if (new Date(tokenRow.expires_at) < now) {
      throw new Error("invalid_or_expired_token");
    }

    const newHash = hashPassword(newPasswordRaw);

    this.db.exec("BEGIN TRANSACTION;");
    try {
      this.db
        .prepare(
          "UPDATE users SET password_hash = ?, password_changed_at = ?, failed_login_attempts = 0, lockout_until = NULL, updated_at = ? WHERE id = ?",
        )
        .run(newHash, nowIso, nowIso, tokenRow.user_id);

      this.db
        .prepare("UPDATE password_reset_tokens SET used_at = ? WHERE id = ?")
        .run(nowIso, tokenRow.id);

      // Invalidate all prior sessions
      this.db
        .prepare(
          "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
        )
        .run(nowIso, tokenRow.user_id);

      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }

    this.recordAuditEvent(
      tokenRow.user_id,
      "password_reset_completed",
      "success",
      ipSubnet,
    );
  }

  public issueRecoveryKey(
    userId: string,
    currentPasswordRaw: string,
    ipSubnet: string = "127.0.0.1/32",
  ): RecoveryKeyIssueResponse {
    const userRow = this.db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(userId) as UserRow | undefined;
    if (!userRow) throw new Error("user_not_found");

    if (!verifyPassword(currentPasswordRaw, userRow.password_hash)) {
      throw new Error("invalid_current_password");
    }

    const rawHex = crypto.randomBytes(8).toString("hex").toUpperCase();
    const formattedKey = `YCW-${rawHex.slice(0, 4)}-${rawHex.slice(4, 8)}-${rawHex.slice(8, 12)}-${rawHex.slice(12, 16)}`;
    const normalizedKey = this.normalizeRecoveryKey(formattedKey);
    const keyHash = hashPassword(normalizedKey);
    const hint = `...${rawHex.slice(12, 16)}`;
    const nowIso = new Date().toISOString();

    this.db
      .prepare(
        "UPDATE users SET recovery_key_hash = ?, recovery_key_hint = ?, recovery_key_updated_at = ?, updated_at = ? WHERE id = ?",
      )
      .run(keyHash, hint, nowIso, nowIso, userId);

    this.recordAuditEvent(userId, "recovery_key_issued", "success", ipSubnet, {
      hint,
    });

    return {
      recoveryKey: formattedKey,
      recoveryKeyHint: hint,
      issuedAt: nowIso,
    };
  }

  public revokeRecoveryKey(
    userId: string,
    currentPasswordRaw: string,
    ipSubnet: string = "127.0.0.1/32",
  ): UserProfile {
    const userRow = this.db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(userId) as UserRow | undefined;
    if (!userRow) throw new Error("user_not_found");

    if (!verifyPassword(currentPasswordRaw, userRow.password_hash)) {
      throw new Error("invalid_current_password");
    }

    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE users SET recovery_key_hash = NULL, recovery_key_hint = NULL, recovery_key_updated_at = ?, updated_at = ? WHERE id = ?",
      )
      .run(nowIso, nowIso, userId);

    this.recordAuditEvent(userId, "recovery_key_revoked", "success", ipSubnet);
    return this.getUserProfile(userId)!;
  }

  public recoverWithKey(
    emailRaw: string,
    recoveryKeyRaw: string,
    newPasswordRaw: string,
    ipSubnet: string = "127.0.0.1/32",
  ): void {
    const email = emailRaw.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("invalid_email_format");
    }
    if (!newPasswordRaw || newPasswordRaw.length < PASSWORD_POLICY.minLength) {
      throw new Error("password_too_short");
    }
    if (newPasswordRaw.length > PASSWORD_POLICY.maxLength) {
      throw new Error("password_too_long");
    }

    const normalizedKey = this.normalizeRecoveryKey(recoveryKeyRaw || "");
    const userRow = this.db
      .prepare("SELECT * FROM users WHERE email = ?")
      .get(email) as UserRow | undefined;

    if (
      !userRow ||
      userRow.status !== "active" ||
      !userRow.recovery_key_hash ||
      !normalizedKey
    ) {
      // Timing equalization
      hashPassword(newPasswordRaw);
      if (userRow) {
        this.recordAuditEvent(
          userRow.id,
          "password_reset_failed",
          "failure",
          ipSubnet,
          { method: "recovery_key" },
        );
      }
      throw new Error("invalid_recovery_credentials");
    }

    if (!verifyPassword(normalizedKey, userRow.recovery_key_hash)) {
      this.recordAuditEvent(
        userRow.id,
        "password_reset_failed",
        "failure",
        ipSubnet,
        { method: "recovery_key" },
      );
      throw new Error("invalid_recovery_credentials");
    }

    const nowIso = new Date().toISOString();
    const newHash = hashPassword(newPasswordRaw);

    this.db.exec("BEGIN TRANSACTION;");
    try {
      // Single-use consumption: invalidate used recovery key, reset lockout, revoke all sessions
      this.db
        .prepare(
          `UPDATE users
           SET password_hash = ?,
               password_changed_at = ?,
               recovery_key_hash = NULL,
               recovery_key_hint = NULL,
               recovery_key_updated_at = ?,
               failed_login_attempts = 0,
               lockout_until = NULL,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(newHash, nowIso, nowIso, nowIso, userRow.id);

      this.db
        .prepare(
          "UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
        )
        .run(nowIso, userRow.id);

      this.db
        .prepare(
          "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
        )
        .run(nowIso, userRow.id);

      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }

    this.recordAuditEvent(
      userRow.id,
      "password_reset_with_recovery_key",
      "success",
      ipSubnet,
    );
  }

  public getUserProfile(userId: string): UserProfile | null {
    const userRow = this.db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(userId) as UserRow | undefined;
    if (!userRow) return null;

    const profileRow = this.db
      .prepare("SELECT * FROM user_profiles WHERE user_id = ?")
      .get(userId) as ProfileRow | undefined;

    return {
      id: userRow.id,
      email: userRow.email,
      status: userRow.status as "active" | "suspended" | "deactivated",
      emailVerified: false,
      emailStatusNotice: "Email address is self-asserted and unverified.",
      displayName: profileRow?.display_name || "User",
      nickname: profileRow?.nickname ?? null,
      avatarUrl: profileRow?.avatar_url || null,
      dateOfBirth: profileRow?.date_of_birth ?? null,
      pronouns: profileRow?.pronouns ?? null,
      bio: profileRow?.bio ?? null,
      location: profileRow?.location ?? null,
      website: profileRow?.website ?? null,
      locale: profileRow?.locale || "en-US",
      timezone: profileRow?.timezone || "UTC",
      phoneNumber: userRow.phone_number ?? null,
      hasRecoveryKey: Boolean(userRow.recovery_key_hash),
      recoveryKeyHint: userRow.recovery_key_hint ?? null,
      passwordChangedAt: userRow.password_changed_at ?? null,
      emailUpdatedAt: userRow.email_updated_at ?? null,
      phoneUpdatedAt: userRow.phone_updated_at ?? null,
      createdAt: userRow.created_at,
    };
  }

  public updateProfile(
    userId: string,
    updates: UpdatePersonalProfileRequest,
    ipSubnet: string = "127.0.0.1/32",
  ): UserProfile {
    const now = new Date().toISOString();
    const current = this.getUserProfile(userId);
    if (!current) throw new Error("user_not_found");

    let displayName = current.displayName;
    if (updates.displayName !== undefined) {
      const trimmed = updates.displayName.trim();
      if (!trimmed || trimmed.length > 64) {
        throw new Error("invalid_display_name");
      }
      displayName = trimmed;
    }

    let nickname = current.nickname ?? null;
    if (updates.nickname !== undefined) {
      const val = updates.nickname === null ? "" : updates.nickname.trim();
      if (val.length > 40) {
        throw new Error("invalid_nickname");
      }
      nickname = val || null;
    }

    let avatarUrl = current.avatarUrl;
    if (updates.avatarUrl !== undefined) {
      if (updates.avatarUrl === null || updates.avatarUrl.trim() === "") {
        avatarUrl = null;
      } else {
        const candidate = updates.avatarUrl.trim();
        if (candidate.startsWith("data:")) {
          if (candidate.length > MAX_AVATAR_DATA_URL_LENGTH) {
            throw new Error("avatar_too_large");
          }
          if (
            !/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
              candidate,
            )
          ) {
            throw new Error("invalid_avatar_format");
          }
          avatarUrl = candidate;
        } else {
          try {
            const parsed = new URL(candidate);
            if (
              (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
              candidate.length > 512
            ) {
              throw new Error("invalid_avatar_format");
            }
            avatarUrl = candidate;
          } catch {
            throw new Error("invalid_avatar_format");
          }
        }
      }
    }

    let dateOfBirth = current.dateOfBirth ?? null;
    if (updates.dateOfBirth !== undefined) {
      const rawDob =
        updates.dateOfBirth === null ? "" : updates.dateOfBirth.trim();
      if (!rawDob) {
        dateOfBirth = null;
      } else {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDob)) {
          throw new Error("invalid_date_of_birth");
        }
        const [y, m, d] = rawDob.split("-").map(Number);
        const parsedDob = new Date(Date.UTC(y!, m! - 1, d!));
        const today = new Date();
        if (
          Number.isNaN(parsedDob.getTime()) ||
          parsedDob.getUTCFullYear() !== y ||
          parsedDob.getUTCMonth() !== m! - 1 ||
          parsedDob.getUTCDate() !== d ||
          y! < 1900 ||
          parsedDob.getTime() > today.getTime()
        ) {
          throw new Error("invalid_date_of_birth");
        }
        dateOfBirth = rawDob;
      }
    }

    let pronouns = current.pronouns ?? null;
    if (updates.pronouns !== undefined) {
      const val = updates.pronouns === null ? "" : updates.pronouns.trim();
      if (val.length > 32) {
        throw new Error("invalid_pronouns");
      }
      pronouns = val || null;
    }

    let bio = current.bio ?? null;
    if (updates.bio !== undefined) {
      const val = updates.bio === null ? "" : updates.bio.trim();
      if (val.length > 500) {
        throw new Error("bio_too_long");
      }
      bio = val || null;
    }

    let location = current.location ?? null;
    if (updates.location !== undefined) {
      const val = updates.location === null ? "" : updates.location.trim();
      if (val.length > 100) {
        throw new Error("location_too_long");
      }
      location = val || null;
    }

    let website = current.website ?? null;
    if (updates.website !== undefined) {
      const val = updates.website === null ? "" : updates.website.trim();
      if (!val) {
        website = null;
      } else {
        try {
          const parsed = new URL(val);
          if (
            (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
            val.length > 200
          ) {
            throw new Error("invalid_website_url");
          }
          website = val;
        } catch {
          throw new Error("invalid_website_url");
        }
      }
    }

    const locale =
      updates.locale !== undefined
        ? updates.locale.trim() || "en-US"
        : current.locale;
    const timezone =
      updates.timezone !== undefined
        ? updates.timezone.trim() || "UTC"
        : current.timezone;

    this.db
      .prepare(
        `UPDATE user_profiles
         SET display_name = ?, nickname = ?, avatar_url = ?, date_of_birth = ?, pronouns = ?, bio = ?, location = ?, website = ?, locale = ?, timezone = ?, updated_at = ?
         WHERE user_id = ?`,
      )
      .run(
        displayName,
        nickname,
        avatarUrl,
        dateOfBirth,
        pronouns,
        bio,
        location,
        website,
        locale,
        timezone,
        now,
        userId,
      );

    this.recordAuditEvent(userId, "profile_updated", "success", ipSubnet);
    return this.getUserProfile(userId)!;
  }

  public changeEmail(
    userId: string,
    currentPasswordRaw: string,
    newEmailRaw: string,
    ipSubnet: string = "127.0.0.1/32",
  ): UserProfile {
    const newEmail = newEmailRaw.trim().toLowerCase();
    if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
      throw new Error("invalid_email_format");
    }

    const userRow = this.db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(userId) as UserRow | undefined;
    if (!userRow) throw new Error("user_not_found");

    if (!verifyPassword(currentPasswordRaw, userRow.password_hash)) {
      throw new Error("invalid_current_password");
    }

    const existing = this.db
      .prepare("SELECT id FROM users WHERE email = ? AND id != ?")
      .get(newEmail, userId) as { id: string } | undefined;
    if (existing) {
      throw new Error("email_already_registered");
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE users SET email = ?, email_updated_at = ?, updated_at = ? WHERE id = ?",
      )
      .run(newEmail, now, now, userId);

    this.recordAuditEvent(userId, "email_changed", "success", ipSubnet);
    return this.getUserProfile(userId)!;
  }

  public updatePhoneNumber(
    userId: string,
    currentPasswordRaw: string,
    phoneNumberRaw: string | null,
    ipSubnet: string = "127.0.0.1/32",
  ): UserProfile {
    const userRow = this.db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(userId) as UserRow | undefined;
    if (!userRow) throw new Error("user_not_found");

    if (!verifyPassword(currentPasswordRaw, userRow.password_hash)) {
      throw new Error("invalid_current_password");
    }

    const normalizedPhone =
      phoneNumberRaw === null
        ? null
        : this.normalizePhoneNumber(phoneNumberRaw);

    if (normalizedPhone) {
      const conflict = this.db
        .prepare("SELECT id FROM users WHERE phone_number = ? AND id != ?")
        .get(normalizedPhone, userId) as { id: string } | undefined;
      if (conflict) {
        throw new Error("phone_already_in_use");
      }
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE users SET phone_number = ?, phone_updated_at = ?, updated_at = ? WHERE id = ?",
      )
      .run(normalizedPhone, now, now, userId);

    this.recordAuditEvent(
      userId,
      normalizedPhone ? "phone_updated" : "phone_removed",
      "success",
      ipSubnet,
    );
    return this.getUserProfile(userId)!;
  }

  public getSecurityEvents(
    userId: string,
    limit: number = 15,
  ): SecurityAuditEventItem[] {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const rows = this.db
      .prepare(
        "SELECT id, event_type, status, ip_subnet, created_at FROM audit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(userId, safeLimit) as Array<{
      id: string;
      event_type: string;
      status: string;
      ip_subnet: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      eventType: r.event_type,
      status: r.status,
      ipSubnet: r.ip_subnet,
      summary: EVENT_SUMMARY_MAP[r.event_type] || r.event_type,
      createdAt: r.created_at,
    }));
  }

  public changePassword(
    userId: string,
    currentPasswordRaw: string,
    newPasswordRaw: string,
    revokeOthers: boolean = true,
    currentSessionId?: string,
    ipSubnet: string = "127.0.0.1/32",
  ): void {
    if (!newPasswordRaw || newPasswordRaw.length < PASSWORD_POLICY.minLength) {
      throw new Error("password_too_short");
    }
    if (newPasswordRaw.length > PASSWORD_POLICY.maxLength) {
      throw new Error("password_too_long");
    }

    const userRow = this.db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(userId) as UserRow | undefined;
    if (!userRow) throw new Error("user_not_found");

    const isMatch = verifyPassword(currentPasswordRaw, userRow.password_hash);
    if (!isMatch) {
      throw new Error("invalid_current_password");
    }

    if (verifyPassword(newPasswordRaw, userRow.password_hash)) {
      throw new Error("password_must_differ");
    }

    const now = new Date().toISOString();
    const newHash = hashPassword(newPasswordRaw);

    this.db.exec("BEGIN TRANSACTION;");
    try {
      this.db
        .prepare(
          "UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?",
        )
        .run(newHash, now, now, userId);

      if (revokeOthers) {
        if (currentSessionId) {
          this.db
            .prepare(
              "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL",
            )
            .run(now, userId, currentSessionId);
        } else {
          this.db
            .prepare(
              "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
            )
            .run(now, userId);
        }
      }

      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }

    this.recordAuditEvent(userId, "password_changed", "success", ipSubnet, {
      revokeOthers,
    });
  }

  public getSessions(userId: string, currentSessionId?: string): UserSession[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC",
      )
      .all(userId) as unknown as SessionRow[];

    return rows.map((r) => ({
      id: r.id,
      clientType: r.client_type,
      deviceName: r.device_name,
      ipSubnet: r.ip_subnet,
      isCurrent: r.id === currentSessionId,
      lastSeenAt: r.last_seen_at,
      createdAt: r.created_at,
    }));
  }

  public revokeSession(userId: string, sessionId: string): void {
    const session = this.db
      .prepare("SELECT user_id FROM sessions WHERE id = ?")
      .get(sessionId) as { user_id: string } | undefined;
    if (!session || session.user_id !== userId) {
      throw new Error("session_not_found");
    }

    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?")
      .run(now, sessionId);
  }

  public deleteAccount(
    userId: string,
    currentPasswordRaw: string,
    confirmationPhrase: string,
  ): void {
    if (confirmationPhrase !== "DELETE MY ACCOUNT") {
      throw new Error("invalid_confirmation_phrase");
    }

    const userRow = this.db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(userId) as UserRow | undefined;
    if (!userRow) throw new Error("user_not_found");

    const isMatch = verifyPassword(currentPasswordRaw, userRow.password_hash);
    if (!isMatch) {
      throw new Error("invalid_current_password");
    }

    // Delete user cascades to profiles, sessions, tokens, secrets
    this.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  }

  public getSecrets(userId: string): ProviderSecretItem[] {
    const rows = this.db
      .prepare(
        "SELECT provider, key_hint, created_at, updated_at FROM user_secrets_vault WHERE user_id = ?",
      )
      .all(userId) as unknown as Array<{
      provider: "gemini" | "openai" | "anthropic";
      key_hint: string;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      provider: r.provider,
      keyHint: r.key_hint,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public saveSecret(
    userId: string,
    provider: "gemini" | "openai" | "anthropic",
    apiKey: string,
  ): ProviderSecretItem {
    if (!apiKey || apiKey.trim().length < 8) {
      throw new Error("invalid_api_key");
    }

    const encrypted = encryptSecret(apiKey.trim());
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    this.db
      .prepare(
        `
        INSERT INTO user_secrets_vault (id, user_id, provider, ciphertext, nonce, tag, key_hint, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, provider) DO UPDATE SET
          ciphertext = excluded.ciphertext,
          nonce = excluded.nonce,
          tag = excluded.tag,
          key_hint = excluded.key_hint,
          updated_at = excluded.updated_at
      `,
      )
      .run(
        id,
        userId,
        provider,
        encrypted.ciphertext,
        encrypted.nonce,
        encrypted.tag,
        encrypted.keyHint,
        now,
        now,
      );

    return {
      provider,
      keyHint: encrypted.keyHint,
      createdAt: now,
      updatedAt: now,
    };
  }

  public deleteSecret(userId: string, provider: string): void {
    this.db
      .prepare(
        "DELETE FROM user_secrets_vault WHERE user_id = ? AND provider = ?",
      )
      .run(userId, provider);
  }

  /**
   * Trusted service method: retrieves decrypted API key in memory for provider execution.
   * NEVER exposed over HTTP endpoints or returned to the Vue renderer.
   */
  public getDecryptedSecret(
    userId: string,
    provider: "gemini" | "openai" | "anthropic" | string,
  ): string | null {
    const row = this.db
      .prepare(
        "SELECT ciphertext, nonce, tag FROM user_secrets_vault WHERE user_id = ? AND provider = ?",
      )
      .get(userId, provider) as
      { ciphertext: string; nonce: string; tag: string } | undefined;

    if (!row) return null;
    try {
      const result = decryptSecretWithMeta(row.ciphertext, row.nonce, row.tag);
      if (
        result.migratedFromLegacy &&
        (provider === "gemini" ||
          provider === "openai" ||
          provider === "anthropic")
      ) {
        try {
          this.saveSecret(userId, provider, result.plaintext);
        } catch {
          // If re-encryption fails, keep existing record intact
        }
      }
      return result.plaintext;
    } catch {
      return null;
    }
  }

  public resolveSession(
    sessionToken: string,
  ): { user: UserProfile; sessionId: string; csrfToken: string } | null {
    const tokenHash = hashToken(sessionToken);
    const sessionRow = this.db
      .prepare(
        "SELECT * FROM sessions WHERE token_hash = ? AND revoked_at IS NULL",
      )
      .get(tokenHash) as SessionRow | undefined;

    if (!sessionRow) return null;

    const now = new Date();
    if (
      new Date(sessionRow.idle_expires_at) < now ||
      new Date(sessionRow.absolute_expires_at) < now
    ) {
      this.db
        .prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?")
        .run(now.toISOString(), sessionRow.id);
      return null;
    }

    // Slide idle window
    const newIdle = new Date(now.getTime() + 24 * 3600 * 1000).toISOString();
    this.db
      .prepare(
        "UPDATE sessions SET last_seen_at = ?, idle_expires_at = ? WHERE id = ?",
      )
      .run(now.toISOString(), newIdle, sessionRow.id);

    const user = this.getUserProfile(sessionRow.user_id);
    if (!user || user.status !== "active") return null;

    return {
      user,
      sessionId: sessionRow.id,
      csrfToken: this.deriveCsrfToken(sessionRow.id, sessionRow.token_hash),
    };
  }

  private createSession(
    userId: string,
    clientType: "web" | "desktop",
    deviceName: string,
    ipSubnet: string,
  ): { rawToken: string; csrfToken: string; sessionId: string } {
    const sessionId = crypto.randomUUID();
    const rawToken = generateRandomToken(32);
    const tokenHash = hashToken(rawToken);
    const csrfToken = this.deriveCsrfToken(sessionId, tokenHash);

    const now = new Date();
    const idleHours = clientType === "desktop" ? 7 * 24 : 24;
    const absDays = clientType === "desktop" ? 90 : 30;

    const idleExpiresAt = new Date(
      now.getTime() + idleHours * 3600 * 1000,
    ).toISOString();
    const absExpiresAt = new Date(
      now.getTime() + absDays * 86400 * 1000,
    ).toISOString();

    this.db
      .prepare(
        `
        INSERT INTO sessions (id, user_id, token_hash, client_type, device_name, ip_subnet, idle_expires_at, absolute_expires_at, created_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        sessionId,
        userId,
        tokenHash,
        clientType,
        deviceName,
        ipSubnet,
        idleExpiresAt,
        absExpiresAt,
        now.toISOString(),
        now.toISOString(),
      );

    return { rawToken, csrfToken, sessionId };
  }
}
