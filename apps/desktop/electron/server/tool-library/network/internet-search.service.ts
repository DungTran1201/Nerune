import { ToolLibrarySecurityError } from "../security/file-access-policy.js";
import {
  SafeHttpClient,
  sanitizeUntrustedWebText,
} from "./safe-http-client.js";

export interface InternetSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  source: string;
  publishedAt?: string;
}

export interface InternetSearchQueryOptions {
  maxResults: number;
  region?: string;
  freshness?: "day" | "week" | "month" | "any";
  timeoutMs: number;
}

export interface SearchProviderAdapter {
  readonly id: string;
  readonly displayName: string;
  search(
    query: string,
    options: InternetSearchQueryOptions,
  ): Promise<InternetSearchResultItem[]>;
  searchNews(
    query: string,
    options: InternetSearchQueryOptions,
  ): Promise<InternetSearchResultItem[]>;
}

function unwrapDuckDuckGoRedirect(rawHref: string): string {
  const trimmed = rawHref.trim();
  if (!trimmed) return "";
  try {
    const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
    const parsed = new URL(normalized, "https://html.duckduckgo.com");
    if (
      parsed.hostname.includes("duckduckgo.com") &&
      parsed.pathname.startsWith("/l/")
    ) {
      const target = parsed.searchParams.get("uddg");
      if (target) return decodeURIComponent(target);
    }
    return parsed.toString();
  } catch {
    return "";
  }
}

export function parseDuckDuckGoHtmlResults(
  html: string,
  maxResults: number,
): InternetSearchResultItem[] {
  const items: InternetSearchResultItem[] = [];
  const seen = new Set<string>();

  const anchorRe =
    /<a\b[^>]*class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRe =
    /<a\b[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/a>|<div\b[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;

  const snippets: string[] = [];
  let sm: RegExpExecArray | null;
  while ((sm = snippetRe.exec(html)) !== null) {
    snippets.push(
      sanitizeUntrustedWebText(
        (sm[1] || sm[2] || "").replace(/<[^>]+>/g, " "),
        360,
      ),
    );
  }

  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = anchorRe.exec(html)) !== null && items.length < maxResults) {
    const rawHref = match[1] || "";
    const resolvedUrl = unwrapDuckDuckGoRedirect(rawHref);
    const title = sanitizeUntrustedWebText(
      (match[2] || "").replace(/<[^>]+>/g, " "),
      180,
    );
    const snippet = snippets[idx] || "";
    idx += 1;
    if (!resolvedUrl || !title || seen.has(resolvedUrl)) continue;
    try {
      const parsed = new URL(resolvedUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      seen.add(parsed.toString());
      items.push({
        title,
        url: parsed.toString(),
        snippet,
        source: parsed.hostname,
      });
    } catch {
      // skip invalid urls
    }
  }

  return items;
}

export function parseRssNewsItems(
  xml: string,
  maxResults: number,
): InternetSearchResultItem[] {
  const items: InternetSearchResultItem[] = [];
  const seen = new Set<string>();
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let im: RegExpExecArray | null;

  while ((im = itemRe.exec(xml)) !== null && items.length < maxResults) {
    const block = im[1] || "";
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "";
    const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "";
    const rawDesc =
      block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || "";
    const rawPub = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "";
    const rawSource =
      block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || "";

    const cleanUrlRaw = rawLink.replace(/<!\[CDATA\[|\]\]>/g, "").trim();
    const title = sanitizeUntrustedWebText(
      rawTitle.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " "),
      200,
    );
    const snippet = sanitizeUntrustedWebText(
      rawDesc.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " "),
      360,
    );
    if (!cleanUrlRaw || !title) continue;
    try {
      const u = new URL(cleanUrlRaw);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      const finalUrl = u.toString();
      if (seen.has(finalUrl)) continue;
      seen.add(finalUrl);
      items.push({
        title,
        url: finalUrl,
        snippet,
        source:
          sanitizeUntrustedWebText(rawSource.replace(/<[^>]+>/g, " "), 80) ||
          u.hostname,
        ...(rawPub.trim() ? { publishedAt: rawPub.trim() } : {}),
      });
    } catch {
      // skip invalid URLs
    }
  }

  return items;
}

export class DuckDuckGoSearchAdapter implements SearchProviderAdapter {
  public readonly id = "duckduckgo";
  public readonly displayName = "DuckDuckGo Web & Bing News RSS";

  constructor(private readonly httpClient: SafeHttpClient) {}

  public async search(
    query: string,
    options: InternetSearchQueryOptions,
  ): Promise<InternetSearchResultItem[]> {
    const params = new URLSearchParams({
      q: query,
      kl: options.region || "wt-wt",
    });
    const url = `https://html.duckduckgo.com/html/?${params.toString()}`;
    const res = await this.httpClient.safeFetch(url, {
      timeoutMs: options.timeoutMs,
      maxBytes: 512 * 1024,
      maxRedirects: 2,
      maxRetries: 1,
    });
    const parsed = parseDuckDuckGoHtmlResults(res.bodyText, options.maxResults);
    const validated: InternetSearchResultItem[] = [];
    for (const hit of parsed) {
      try {
        await this.httpClient.assertSafePublicTarget(hit.url);
        validated.push(hit);
      } catch {
        // Filter out any non-public links returned inside HTML results
      }
    }
    return validated;
  }

  public async searchNews(
    query: string,
    options: InternetSearchQueryOptions,
  ): Promise<InternetSearchResultItem[]> {
    const freshnessSuffix =
      options.freshness === "day"
        ? " when:1d"
        : options.freshness === "week"
          ? " when:7d"
          : options.freshness === "month"
            ? " when:30d"
            : "";
    const params = new URLSearchParams({
      q: `${query}${freshnessSuffix}`.trim(),
      format: "rss",
    });
    const url = `https://www.bing.com/news/search?${params.toString()}`;
    const res = await this.httpClient.safeFetch(url, {
      timeoutMs: options.timeoutMs,
      maxBytes: 512 * 1024,
      maxRedirects: 2,
      maxRetries: 1,
    });
    const parsed = parseRssNewsItems(res.bodyText, options.maxResults);
    const validated: InternetSearchResultItem[] = [];
    for (const hit of parsed) {
      try {
        await this.httpClient.assertSafePublicTarget(hit.url);
        validated.push(hit);
      } catch {
        // Filter unsafe links
      }
    }
    return validated;
  }
}

export class InternetSearchService {
  private readonly adapters = new Map<string, SearchProviderAdapter>();
  private readonly requestTimestampsByUser = new Map<string, number[]>();
  private readonly maxRequestsPerMinute: number;

  constructor(
    public readonly httpClient: SafeHttpClient = new SafeHttpClient(),
    options: {
      adapters?: SearchProviderAdapter[];
      maxRequestsPerMinute?: number;
    } = {},
  ) {
    this.maxRequestsPerMinute = options.maxRequestsPerMinute ?? 30;
    const defaultAdapter = new DuckDuckGoSearchAdapter(this.httpClient);
    this.adapters.set(defaultAdapter.id, defaultAdapter);
    if (options.adapters) {
      for (const adapter of options.adapters) {
        this.adapters.set(adapter.id, adapter);
      }
    }
  }

  public registerAdapter(adapter: SearchProviderAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  public getAdapter(providerId?: string): SearchProviderAdapter {
    const targetId = (providerId || "duckduckgo").trim().toLowerCase();
    const adapter =
      this.adapters.get(targetId) || this.adapters.get("duckduckgo");
    if (!adapter) {
      throw new ToolLibrarySecurityError(
        "search_provider_unavailable",
        `Search provider '${targetId}' is not registered.`,
        503,
      );
    }
    return adapter;
  }

  public enforceRateLimit(userId: string): void {
    const now = Date.now();
    const windowStart = now - 60_000;
    const existing = (this.requestTimestampsByUser.get(userId) || []).filter(
      (ts) => ts > windowStart,
    );
    if (existing.length >= this.maxRequestsPerMinute) {
      throw new ToolLibrarySecurityError(
        "rate_limit_exceeded",
        `Internet tool rate limit exceeded (${this.maxRequestsPerMinute} requests/min).`,
        429,
      );
    }
    existing.push(now);
    this.requestTimestampsByUser.set(userId, existing);
  }
}
