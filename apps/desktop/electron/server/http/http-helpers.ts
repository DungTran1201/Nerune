import type http from "node:http";
import type { UserProfile } from "@vrm/platform-contracts";
import { IngestSecurityError } from "../../main/ingest-grant-registry.js";
import { MemoryDomainError } from "../memory/domain.js";
import { globalRateLimiter } from "../rate-limiter.js";

const MAX_BODY_SIZE = 100 * 1024; // 100 KiB

export interface HttpSessionContext {
  user: UserProfile;
  sessionId: string;
  csrfToken?: string;
}

export interface HttpRequestContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  method: string;
  url: URL;
  pathname: string;
  correlationId: string;
  timestamp: string;
  ipSubnet: string;
  rateHeaders: Record<string, string>;
  body: any;
  sessionToken: string | null;
  sessionUser: HttpSessionContext | null;
  sendJson: (
    statusCode: number,
    data: unknown,
    headers?: Record<string, string>,
  ) => void;
  sendError: (
    statusCode: number,
    code: string,
    message: string,
    headers?: Record<string, string>,
  ) => void;
}

export function isAllowedOrigin(
  origin: string | undefined,
  allowedList: string[],
): boolean {
  if (!origin) return false;
  if (allowedList.includes(origin)) return true;
  const allowsLoopback = allowedList.some(
    (o) => o.includes("localhost") || o.includes("127.0.0.1"),
  );
  if (allowsLoopback) {
    try {
      const parsed = new URL(origin);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
      ) {
        return true;
      }
    } catch {
      // Ignore malformed origin URL
    }
  }
  return false;
}

export function applySecurityAndCorsHeaders(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  correlationId: string,
  allowedOrigins: string[],
): { isPreflight: boolean; originAllowed: boolean } {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Correlation-Id", correlationId);

  const origin = req.headers["origin"];
  const originAllowed = isAllowedOrigin(origin, allowedOrigins);
  if (origin && originAllowed) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-CSRF-Token, X-Correlation-Id, Idempotency-Key",
    );
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PATCH, PUT, DELETE, OPTIONS",
    );
    res.setHeader("Access-Control-Max-Age", "86400");
  }

  return {
    isPreflight: req.method === "OPTIONS",
    originAllowed,
  };
}

export function extractIpSubnet(req: http.IncomingMessage): string {
  const clientIp =
    (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
    req.socket.remoteAddress ||
    "127.0.0.1";
  return clientIp.includes(":")
    ? `${clientIp.slice(0, clientIp.lastIndexOf(":"))}::/48`
    : `${clientIp.slice(0, clientIp.lastIndexOf("."))}.0/24`;
}

export function enforceRateLimit(
  ipSubnet: string,
  pathname: string,
): { allowed: boolean; headers: Record<string, string>; resetSeconds: number } {
  const rateLimitKey = `${ipSubnet}:${pathname}`;
  let limit = 120;
  let windowSec = 60;

  if (
    pathname === "/api/v1/auth/login" ||
    pathname === "/api/v1/auth/desktop-login"
  ) {
    limit = 10;
    windowSec = 900;
  } else if (
    pathname === "/api/v1/auth/register" ||
    pathname === "/api/v1/auth/desktop-register"
  ) {
    limit = 10;
    windowSec = 3600;
  } else if (pathname === "/api/v1/auth/forgot-password") {
    limit = 5;
    windowSec = 900;
  }

  const rateResult = globalRateLimiter.check(rateLimitKey, limit, windowSec);
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(rateResult.limit),
    "X-RateLimit-Remaining": String(rateResult.remaining),
    "X-RateLimit-Reset": String(
      Math.floor(Date.now() / 1000) + rateResult.resetSeconds,
    ),
  };

  return {
    allowed: rateResult.allowed,
    headers,
    resetSeconds: rateResult.resetSeconds,
  };
}

export function readJsonBody(
  req: http.IncomingMessage,
  maxBytes: number = MAX_BODY_SIZE,
): Promise<any> {
  return new Promise((resolve, reject) => {
    let raw = "";
    let bytes = 0;

    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        req.destroy();
        reject(new Error("payload_too_large"));
        return;
      }
      raw += chunk;
    });

    req.on("end", () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });

    req.on("error", reject);
  });
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;

  for (const part of cookieHeader.split(";")) {
    const [name, ...val] = part.trim().split("=");
    if (name && val.length > 0) {
      result[name] = decodeURIComponent(val.join("="));
    }
  }
  return result;
}

export function parseBearerToken(authHeader?: string): string | null {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  return authHeader.slice(7).trim();
}

export function writeSseEvent(
  res: http.ServerResponse,
  event: string,
  data: unknown,
): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

const DOMAIN_ERROR_MAP: Record<
  string,
  { status: number; code: string; message: string }
> = {
  email_already_registered: {
    status: 409,
    code: "registration_failed",
    message:
      "Unable to complete registration. If you already have an account, please sign in.",
  },
  invalid_credentials: {
    status: 401,
    code: "invalid_credentials",
    message: "Invalid email or password",
  },
  invalid_current_password: {
    status: 401,
    code: "invalid_credentials",
    message: "Invalid email or password",
  },
  invalid_or_revoked_token: {
    status: 401,
    code: "invalid_or_revoked_token",
    message: "Invalid or expired session token",
  },
  session_expired: {
    status: 401,
    code: "invalid_or_revoked_token",
    message: "Invalid or expired session token",
  },
  session_not_found: {
    status: 404,
    code: "session_not_found",
    message: "Session not found or already revoked",
  },
  password_too_short: {
    status: 422,
    code: "password_too_short",
    message: "Password must be at least 8 characters long",
  },
  password_too_long: {
    status: 422,
    code: "password_too_long",
    message: "Password must be no more than 128 characters long",
  },
  invalid_email_format: {
    status: 422,
    code: "invalid_email_format",
    message: "Please provide a valid email address",
  },
  invalid_or_expired_token: {
    status: 400,
    code: "invalid_or_expired_token",
    message: "The password reset token is invalid or has expired",
  },
  invalid_confirmation_phrase: {
    status: 400,
    code: "invalid_confirmation_phrase",
    message: 'You must type "DELETE MY ACCOUNT" to confirm deletion',
  },
  account_suspended: {
    status: 403,
    code: "account_suspended",
    message: "Account is suspended. Please contact support.",
  },
};

export function mapDomainError(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  if (err instanceof MemoryDomainError || err instanceof IngestSecurityError) {
    return {
      status: err.httpStatus,
      code: err.code,
      message: err.message,
    };
  }
  const errMsg = err instanceof Error ? err.message : "internal_server_error";
  return (
    DOMAIN_ERROR_MAP[errMsg] || {
      status: 500,
      code: "internal_error",
      message: "An unexpected error occurred. Please try again.",
    }
  );
}
