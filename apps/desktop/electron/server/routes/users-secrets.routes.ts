import type { AuthService } from "../auth-service.js";
import type { HttpRequestContext } from "../http/http-helpers.js";

/**
 * Handles authenticated user profile, session listing/revocation, deletion, and AI Key Vault CRUD.
 */
export function handleUserAndSecretsRoutes(
  ctx: HttpRequestContext,
  authService: AuthService,
): boolean {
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

  if (method === "GET" && pathname === "/api/v1/users/me") {
    sendJson(200, authService.getUserProfile(userId), rateHeaders);
    return true;
  }

  if (method === "PATCH" && pathname === "/api/v1/users/me") {
    // Role 1 strict surface: only non-sensitive personal profile attributes
    const allowedUpdates = {
      displayName: body.displayName,
      nickname: body.nickname,
      avatarUrl: body.avatarUrl,
      dateOfBirth: body.dateOfBirth,
      pronouns: body.pronouns,
      bio: body.bio,
      location: body.location,
      website: body.website,
      locale: body.locale,
      timezone: body.timezone,
    };
    sendJson(
      200,
      authService.updateProfile(userId, allowedUpdates, ctx.ipSubnet),
      rateHeaders,
    );
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/users/me/change-email") {
    if (!body.currentPassword || !body.newEmail) {
      sendError(
        400,
        "missing_required_fields",
        "Both currentPassword and newEmail are required",
      );
      return true;
    }
    const updated = authService.changeEmail(
      userId,
      body.currentPassword,
      body.newEmail,
      ctx.ipSubnet,
    );
    sendJson(200, updated, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/users/me/phone") {
    if (!body.currentPassword) {
      sendError(
        400,
        "missing_password_fields",
        "Current password is required to update phone number",
      );
      return true;
    }
    const updated = authService.updatePhoneNumber(
      userId,
      body.currentPassword,
      body.phoneNumber ?? null,
      ctx.ipSubnet,
    );
    sendJson(200, updated, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/users/me/recovery-key") {
    if (!body.currentPassword) {
      sendError(
        400,
        "missing_password_fields",
        "Current password is required to generate a Recovery Key",
      );
      return true;
    }
    const issued = authService.issueRecoveryKey(
      userId,
      body.currentPassword,
      ctx.ipSubnet,
    );
    sendJson(201, issued, rateHeaders);
    return true;
  }

  if (
    method === "POST" &&
    pathname === "/api/v1/users/me/recovery-key/revoke"
  ) {
    if (!body?.currentPassword) {
      sendError(
        400,
        "missing_password_fields",
        "Current password is required to revoke Recovery Key",
      );
      return true;
    }
    const updated = authService.revokeRecoveryKey(
      userId,
      body.currentPassword,
      ctx.ipSubnet,
    );
    sendJson(200, updated, rateHeaders);
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/users/me/security-events") {
    const events = authService.getSecurityEvents(userId, 15);
    sendJson(200, { events }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/users/me/change-password") {
    if (!body.currentPassword || !body.newPassword) {
      sendError(
        400,
        "missing_password_fields",
        "Both currentPassword and newPassword are required",
      );
      return true;
    }
    authService.changePassword(
      userId,
      body.currentPassword,
      body.newPassword,
      body.revokeOtherSessions !== false,
      sessionUser.sessionId,
      ctx.ipSubnet,
    );
    sendJson(200, { message: "Password updated successfully" }, rateHeaders);
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/users/me/sessions") {
    const sessions = authService.getSessions(userId, sessionUser.sessionId);
    sendJson(200, { sessions }, rateHeaders);
    return true;
  }

  const sessionRevokeMatch = pathname.match(
    /^\/api\/v1\/users\/me\/sessions\/([^/]+)$/,
  );
  if (method === "DELETE" && sessionRevokeMatch) {
    const targetSessionId = sessionRevokeMatch[1];
    if (!targetSessionId) {
      sendError(400, "invalid_session_id", "Session ID is required");
      return true;
    }
    authService.revokeSession(userId, targetSessionId);
    sendJson(200, { message: "Session revoked successfully" }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/users/me/delete") {
    authService.deleteAccount(
      userId,
      body.currentPassword || "",
      body.confirmationPhrase || "",
    );
    sendJson(
      200,
      { message: "Account permanently deleted" },
      {
        "Set-Cookie": "sid=; Path=/; Max-Age=0",
        ...rateHeaders,
      },
    );
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/users/me/secrets") {
    sendJson(200, { secrets: authService.getSecrets(userId) }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/users/me/secrets") {
    if (!body.provider || !body.apiKey) {
      sendError(
        400,
        "missing_secret_fields",
        "Both provider and apiKey are required",
      );
      return true;
    }
    const saved = authService.saveSecret(userId, body.provider, body.apiKey);
    sendJson(201, saved, rateHeaders);
    return true;
  }

  const secretDeleteMatch = pathname.match(
    /^\/api\/v1\/users\/me\/secrets\/([^/]+)$/,
  );
  if (method === "DELETE" && secretDeleteMatch) {
    const provider = secretDeleteMatch[1];
    if (!provider) {
      sendError(400, "invalid_provider", "Provider is required");
      return true;
    }
    authService.deleteSecret(userId, provider);
    sendJson(200, { message: "Provider key deleted" }, rateHeaders);
    return true;
  }

  return false;
}
