import type { AuthService } from "../auth-service.js";
import type { HttpRequestContext } from "../http/http-helpers.js";

/**
 * Handles public authentication, desktop token exchange, logout, and password reset routes.
 */
export async function handleAuthRoutes(
  ctx: HttpRequestContext,
  authService: AuthService,
): Promise<boolean> {
  const {
    method,
    pathname,
    body,
    ipSubnet,
    rateHeaders,
    sessionToken,
    sessionUser,
    sendJson,
    sendError,
  } = ctx;

  if (method === "POST" && pathname === "/api/v1/auth/register") {
    const result = await authService.register(
      body.email,
      body.password,
      body.displayName,
      ipSubnet,
      "web",
    );
    const cookie = `sid=${result.sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`;
    sendJson(
      201,
      {
        user: result.user,
        sessionToken: result.sessionToken,
        csrfToken: result.csrfToken,
      },
      {
        "Set-Cookie": cookie,
        "X-CSRF-Token": result.csrfToken,
        ...rateHeaders,
      },
    );
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/auth/desktop-register") {
    const result = await authService.desktopRegister(
      body.email,
      body.password,
      body.displayName,
      body.deviceName,
      ipSubnet,
    );
    sendJson(201, result, {
      "X-CSRF-Token": result.csrfToken,
      ...rateHeaders,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/auth/login") {
    const result = await authService.login(
      body.email,
      body.password,
      ipSubnet,
      "web",
    );
    const cookie = `sid=${result.sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`;
    sendJson(
      200,
      {
        user: result.user,
        sessionToken: result.sessionToken,
        csrfToken: result.csrfToken,
      },
      {
        "Set-Cookie": cookie,
        "X-CSRF-Token": result.csrfToken,
        ...rateHeaders,
      },
    );
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/auth/desktop-login") {
    const result = await authService.desktopLogin(
      body.email,
      body.password,
      body.deviceName,
      ipSubnet,
    );
    sendJson(200, result, {
      "X-CSRF-Token": result.csrfToken,
      ...rateHeaders,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/auth/desktop-refresh") {
    if (!body.refreshToken) {
      sendError(400, "missing_refresh_token", "refreshToken is required");
      return true;
    }
    const result = await authService.desktopRefresh(body.refreshToken);
    sendJson(200, result, {
      "X-CSRF-Token": result.csrfToken,
      ...rateHeaders,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/auth/logout") {
    if (sessionToken) {
      authService.logout(sessionToken);
    }
    sendJson(
      200,
      { message: "Session terminated successfully" },
      {
        "Set-Cookie": "sid=; Path=/; Max-Age=0",
        ...rateHeaders,
      },
    );
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/auth/logout-all") {
    if (!sessionUser) {
      sendError(401, "unauthorized", "Authentication required");
      return true;
    }
    authService.logoutAll(sessionUser.user.id);
    sendJson(
      200,
      { message: "All active sessions have been revoked" },
      {
        "Set-Cookie": "sid=; Path=/; Max-Age=0",
        ...rateHeaders,
      },
    );
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/auth/forgot-password") {
    const result = authService.forgotPassword(
      body.email || "",
      ipSubnet,
      typeof body.phoneNumber === "string" ? body.phoneNumber : undefined,
    );
    sendJson(200, result, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/auth/reset-password") {
    if (!body.token || !body.newPassword) {
      sendError(
        400,
        "missing_required_fields",
        "Both token and newPassword are required",
      );
      return true;
    }
    authService.resetPassword(body.token, body.newPassword, ipSubnet);
    sendJson(
      200,
      {
        message:
          "Password updated successfully. Please log in with your new password.",
      },
      rateHeaders,
    );
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/auth/recover-with-key") {
    if (!body.email || !body.recoveryKey || !body.newPassword) {
      sendError(
        400,
        "missing_required_fields",
        "Email, recoveryKey, and newPassword are required",
      );
      return true;
    }
    authService.recoverWithKey(
      body.email,
      body.recoveryKey,
      body.newPassword,
      ipSubnet,
    );
    sendJson(
      200,
      {
        message:
          "Password recovered successfully. All prior sessions were revoked and your single-use Recovery Key has been consumed.",
      },
      rateHeaders,
    );
    return true;
  }

  return false;
}
