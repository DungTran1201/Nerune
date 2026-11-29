import net from "node:net";
import dns from "node:dns/promises";
import type { ChatAttachment } from "@vrm/platform-contracts";

const PRIVATE_HOSTNAME_RE =
  /^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|::1|\[::1\])$/i;

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = ipRaw.replace(/^\[|\]$/g, "").toLowerCase();
  if (!ip) return true;
  if (
    ip === "::1" ||
    ip === "::" ||
    ip.startsWith("fe80:") ||
    ip.startsWith("fc") ||
    ip.startsWith("fd")
  ) {
    return true;
  }
  const v4Mapped = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (net.isIPv4(v4Mapped)) {
    const parts = v4Mapped.split(".").map((n) => Number(n));
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function validatePublicHttpUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported");
  }
  if (!parsed.hostname || PRIVATE_HOSTNAME_RE.test(parsed.hostname)) {
    throw new Error("Local or private network URLs are blocked");
  }
  if (net.isIP(parsed.hostname) && isPrivateOrReservedIp(parsed.hostname)) {
    throw new Error("Private or loopback IP targets are blocked");
  }
  return parsed;
}

export function extractReadableTextFromHtml(
  rawHtml: string,
  maxChars = 6000,
): { title: string; excerpt: string } {
  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || "")
    .replace(/\s+/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim()
    .slice(0, 140);

  const withoutScripts = rawHtml
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ");

  const text = withoutScripts
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

  const excerpt =
    text.length <= maxChars
      ? text
      : `${text.slice(0, maxChars - 3).trimEnd()}...`;
  return { title, excerpt };
}

/**
 * Safely fetches public webpage text/metadata for chat URL attachments with SSRF protections.
 */
export async function fetchWebsiteAttachment(
  rawUrl: string,
  options?: { timeoutMs?: number },
): Promise<ChatAttachment> {
  const parsed = validatePublicHttpUrl(rawUrl);

  // Resolve DNS hostname to reject private/loopback DNS rebinding targets
  if (!net.isIP(parsed.hostname)) {
    const resolved = await dns
      .lookup(parsed.hostname, { all: true })
      .catch(() => []);
    if (resolved.length === 0) {
      throw new Error(`Unable to resolve host: ${parsed.hostname}`);
    }
    if (resolved.some((r) => isPrivateOrReservedIp(r.address))) {
      throw new Error("Resolved host points to a private or loopback IP");
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options?.timeoutMs ?? 8000,
  );

  try {
    const res = await fetch(parsed.toString(), {
      method: "GET",
      redirect: "follow",
      headers: {
        Accept: "text/html, text/plain, application/json, */*;q=0.5",
        "User-Agent": "YourCustomWaifu-Desktop/1.0",
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }

    const mimeType = (res.headers.get("content-type") || "text/plain")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    const rawBody = (await res.text()).slice(0, 120_000);

    let title = parsed.hostname;
    let excerpt = rawBody.trim().slice(0, 6000);
    if (mimeType.includes("html")) {
      const extracted = extractReadableTextFromHtml(rawBody, 6000);
      if (extracted.title) title = extracted.title;
      excerpt = extracted.excerpt;
    }

    return {
      id: `att_url_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: "url",
      name: title || parsed.toString(),
      url: parsed.toString(),
      mimeType,
      sizeBytes: Buffer.byteLength(excerpt, "utf8"),
      excerpt,
    };
  } finally {
    clearTimeout(timer);
  }
}
