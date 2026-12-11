import dns from "node:dns/promises";
import net from "node:net";
import {
  isPrivateOrReservedIp,
  validatePublicHttpUrl,
} from "../../services/url-context.service.js";
import { ToolLibrarySecurityError } from "../security/file-access-policy.js";

export type DnsLookupFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

export type SafeFetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface SafeHttpClientOptions {
  dnsLookup?: DnsLookupFn;
  fetchImpl?: SafeFetchFn;
  allowedPorts?: Set<string>;
}

export interface SafeFetchRequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  maxRetries?: number;
  allowedMimePrefixes?: string[];
}

export interface SafeFetchResponse {
  url: string;
  statusCode: number;
  mimeType: string;
  byteLength: number;
  bodyText: string;
  redirectChain: string[];
}

export interface ExtractedWebPage {
  url: string;
  title: string;
  description: string;
  canonicalUrl: string | null;
  language: string | null;
  headings: Array<{ level: number; text: string }>;
  mainText: string;
  links: Array<{ text: string; url: string }>;
  trust: "untrusted_web_content";
}

const DEFAULT_ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);
const DEFAULT_MIME_PREFIXES = [
  "text/html",
  "text/plain",
  "text/markdown",
  "application/json",
  "application/xml",
  "text/xml",
  "application/rss+xml",
  "application/atom+xml",
  "application/xhtml+xml",
];

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

export function sanitizeUntrustedWebText(raw: string, maxChars = 6000): string {
  const cleaned = decodeHtmlEntities(raw)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

export function extractStructuredWebPage(
  url: string,
  rawHtml: string,
  options: {
    maxChars?: number;
    includeLinks?: boolean;
    maxLinks?: number;
  } = {},
): ExtractedWebPage {
  const maxChars = Math.max(200, Math.min(20000, options.maxChars ?? 8000));
  const includeLinks = options.includeLinks !== false;
  const maxLinks = Math.max(1, Math.min(50, options.maxLinks ?? 20));

  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = sanitizeUntrustedWebText(titleMatch?.[1] || "", 200);

  const metaDescMatch =
    rawHtml.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i,
    ) ||
    rawHtml.match(
      /<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["'][^>]*>/i,
    );
  const description = sanitizeUntrustedWebText(metaDescMatch?.[1] || "", 500);

  const canonicalMatch = rawHtml.match(
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([\s\S]*?)["'][^>]*>/i,
  );
  let canonicalUrl: string | null = null;
  if (canonicalMatch?.[1]) {
    try {
      const cand = new URL(canonicalMatch[1].trim(), url);
      if (cand.protocol === "http:" || cand.protocol === "https:") {
        canonicalUrl = cand.toString();
      }
    } catch {
      canonicalUrl = null;
    }
  }

  const langMatch = rawHtml.match(/<html[^>]+lang=["']([^"']+)["']/i);
  const language = langMatch?.[1] ? langMatch[1].trim().slice(0, 24) : null;

  const headings: Array<{ level: number; text: string }> = [];
  const headingRe = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headingRe.exec(rawHtml)) !== null && headings.length < 25) {
    const text = sanitizeUntrustedWebText(
      (hm[2] || "").replace(/<[^>]+>/g, " "),
      180,
    );
    if (text) {
      headings.push({ level: Number(hm[1]), text });
    }
  }

  const links: Array<{ text: string; url: string }> = [];
  if (includeLinks) {
    const seenUrls = new Set<string>();
    const linkRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let lm: RegExpExecArray | null;
    while ((lm = linkRe.exec(rawHtml)) !== null && links.length < maxLinks) {
      try {
        const resolved = new URL((lm[1] || "").trim(), url);
        validatePublicHttpUrl(resolved.toString());
        const normalized = resolved.toString();
        if (seenUrls.has(normalized)) continue;
        seenUrls.add(normalized);
        const anchorText = sanitizeUntrustedWebText(
          (lm[2] || "").replace(/<[^>]+>/g, " "),
          120,
        );
        links.push({
          text: anchorText || resolved.hostname,
          url: normalized,
        });
      } catch {
        // Ignore javascript:, mailto:, relative invalid, or private links
      }
    }
  }

  const stripped = rawHtml
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  const mainText = sanitizeUntrustedWebText(stripped, maxChars);

  return {
    url,
    title: title || new URL(url).hostname,
    description,
    canonicalUrl,
    language,
    headings,
    mainText,
    links,
    trust: "untrusted_web_content",
  };
}

export class SafeHttpClient {
  private readonly dnsLookup: DnsLookupFn;
  private readonly fetchImpl: SafeFetchFn;
  private readonly allowedPorts: Set<string>;

  constructor(options: SafeHttpClientOptions = {}) {
    this.dnsLookup =
      options.dnsLookup ||
      (async (hostname) => {
        const res = await dns.lookup(hostname, { all: true });
        return res.map((r) => ({ address: r.address, family: r.family }));
      });
    this.fetchImpl = options.fetchImpl || ((u, init) => fetch(u, init));
    this.allowedPorts = options.allowedPorts || DEFAULT_ALLOWED_PORTS;
  }

  public async assertSafePublicTarget(rawUrl: string): Promise<URL> {
    let parsed: URL;
    try {
      parsed = validatePublicHttpUrl(rawUrl);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Invalid or restricted URL.";
      const lower = msg.toLowerCase();
      const isSsrf =
        lower.includes("private") ||
        lower.includes("loopback") ||
        lower.includes("blocked") ||
        lower.includes("supported");
      throw new ToolLibrarySecurityError(
        isSsrf ? "ssrf_blocked" : "invalid_url",
        msg,
        403,
        "Provide a valid public http:// or https:// URL.",
      );
    }

    if (parsed.username || parsed.password) {
      throw new ToolLibrarySecurityError(
        "invalid_url",
        "Embedded credentials in URLs are not allowed.",
        400,
      );
    }

    if (!this.allowedPorts.has(parsed.port)) {
      throw new ToolLibrarySecurityError(
        "ssrf_blocked",
        `Port '${parsed.port}' is blocked for external outbound requests.`,
        403,
      );
    }

    if (!net.isIP(parsed.hostname)) {
      let resolved: Array<{ address: string; family: number }> = [];
      try {
        resolved = await this.dnsLookup(parsed.hostname);
      } catch {
        resolved = [];
      }
      if (resolved.length === 0) {
        throw new ToolLibrarySecurityError(
          "dns_resolution_failed",
          `Unable to resolve hostname '${parsed.hostname}'.`,
          502,
        );
      }
      if (resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
        throw new ToolLibrarySecurityError(
          "ssrf_blocked",
          `Hostname '${parsed.hostname}' resolved to a blocked private, loopback, or link-local IP address.`,
          403,
        );
      }
    }

    return parsed;
  }

  public async safeFetch(
    rawUrl: string,
    opts: SafeFetchRequestOptions = {},
  ): Promise<SafeFetchResponse> {
    const timeoutMs = Math.max(1000, Math.min(15000, opts.timeoutMs ?? 8000));
    const maxBytes = Math.max(4096, Math.min(1048576, opts.maxBytes ?? 524288));
    const maxRedirects = Math.max(0, Math.min(3, opts.maxRedirects ?? 3));
    const maxRetries = Math.max(0, Math.min(2, opts.maxRetries ?? 1));
    const allowedMimePrefixes =
      opts.allowedMimePrefixes ?? DEFAULT_MIME_PREFIXES;

    let currentUrl = (await this.assertSafePublicTarget(rawUrl)).toString();
    const redirectChain: string[] = [];

    for (let hop = 0; hop <= maxRedirects; hop++) {
      let res: Response | null = null;
      let lastNetworkError: unknown = null;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          res = await this.fetchImpl(currentUrl, {
            method: opts.method ?? "GET",
            redirect: "manual",
            headers: {
              "User-Agent": "Nerune-Solaris-Agent/1.0",
              Accept:
                "text/html, text/plain, application/json, application/rss+xml, application/xml;q=0.8",
              ...(opts.headers ?? {}),
            },
            ...(opts.body ? { body: opts.body } : {}),
            signal: controller.signal,
          });
          clearTimeout(timer);

          // Retry only transient 502/503/504/429 up to maxRetries
          if (
            (res.status === 429 ||
              res.status === 502 ||
              res.status === 503 ||
              res.status === 504) &&
            attempt < maxRetries
          ) {
            continue;
          }
          break;
        } catch (err) {
          clearTimeout(timer);
          lastNetworkError = err;
          const isAbort =
            err instanceof Error &&
            (err.name === "AbortError" ||
              err.message.toLowerCase().includes("abort"));
          if (attempt >= maxRetries) {
            if (isAbort) {
              throw new ToolLibrarySecurityError(
                "network_timeout",
                `Request timed out after ${timeoutMs}ms.`,
                504,
              );
            }
            throw new ToolLibrarySecurityError(
              "network_error",
              err instanceof Error ? err.message : "Network request failed.",
              502,
            );
          }
        }
      }

      if (!res) {
        throw new ToolLibrarySecurityError(
          "network_error",
          lastNetworkError instanceof Error
            ? lastNetworkError.message
            : "Failed to obtain HTTP response.",
          502,
        );
      }

      // Manual redirect handling with re-validation against SSRF / DNS rebinding
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          throw new ToolLibrarySecurityError(
            "invalid_redirect",
            `Redirect response (${res.status}) missing Location header.`,
            502,
          );
        }
        if (hop >= maxRedirects) {
          throw new ToolLibrarySecurityError(
            "redirect_limit_exceeded",
            `Exceeded maximum redirect hops (${maxRedirects}).`,
            502,
          );
        }
        let nextTarget: URL;
        try {
          nextTarget = new URL(location, currentUrl);
        } catch {
          throw new ToolLibrarySecurityError(
            "invalid_redirect",
            "Malformed redirect URL.",
            502,
          );
        }
        const verified = await this.assertSafePublicTarget(
          nextTarget.toString(),
        );
        redirectChain.push(currentUrl);
        currentUrl = verified.toString();
        continue;
      }

      if (!res.ok) {
        throw new ToolLibrarySecurityError(
          "http_error",
          `Upstream returned HTTP ${res.status} ${res.statusText}.`,
          res.status >= 400 && res.status < 600 ? res.status : 502,
        );
      }

      const rawCt = (res.headers.get("content-type") || "text/plain")
        .split(";")[0]!
        .trim()
        .toLowerCase();
      if (
        allowedMimePrefixes.length > 0 &&
        !allowedMimePrefixes.some((p) => rawCt.startsWith(p))
      ) {
        throw new ToolLibrarySecurityError(
          "unsupported_mime",
          `Blocked non-text/binary MIME type '${rawCt}'.`,
          415,
        );
      }

      const declaredLen = Number(res.headers.get("content-length") || "0");
      if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
        throw new ToolLibrarySecurityError(
          "response_too_large",
          `Declared content length (${declaredLen} bytes) exceeds limit (${maxBytes} bytes).`,
          413,
        );
      }

      const buffer = await readBoundedBody(res, maxBytes);
      return {
        url: currentUrl,
        statusCode: res.status,
        mimeType: rawCt,
        byteLength: buffer.byteLength,
        bodyText: buffer.toString("utf8"),
        redirectChain,
      };
    }

    throw new ToolLibrarySecurityError(
      "redirect_limit_exceeded",
      `Exceeded maximum redirect hops (${maxRedirects}).`,
      502,
    );
  }
}

async function readBoundedBody(
  res: Response,
  maxBytes: number,
): Promise<Buffer> {
  if (!res.body) {
    const text = await res.text();
    const buf = Buffer.from(text, "utf8");
    if (buf.byteLength > maxBytes) {
      throw new ToolLibrarySecurityError(
        "response_too_large",
        `Response exceeded max size limit of ${maxBytes} bytes.`,
        413,
      );
    }
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ToolLibrarySecurityError(
          "response_too_large",
          `Streamed response exceeded max size limit of ${maxBytes} bytes.`,
          413,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks);
}
