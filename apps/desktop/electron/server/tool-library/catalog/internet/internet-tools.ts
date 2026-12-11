import { SOLARIS_INTERNET_TOOL_DEFINITIONS } from "@vrm/shared";
import type { SolarisToolHandlerContext } from "../../infrastructure/tool-definition-registry.js";
import { ToolLibrarySecurityError } from "../../security/file-access-policy.js";
import { InternetSearchService } from "../../network/internet-search.service.js";
import {
  extractStructuredWebPage,
  SafeHttpClient,
  sanitizeUntrustedWebText,
} from "../../network/safe-http-client.js";

function byId(id: string) {
  const found = SOLARIS_INTERNET_TOOL_DEFINITIONS.find((t) => t.id === id);
  if (!found) {
    throw new Error(`Missing Solaris internet tool definition: ${id}`);
  }
  return found;
}

const fallbackSearchService = new InternetSearchService(new SafeHttpClient());

function resolveServices(ctx: SolarisToolHandlerContext): {
  searchService: InternetSearchService;
  httpClient: SafeHttpClient;
} {
  const searchService = ctx.internetSearch ?? fallbackSearchService;
  return {
    searchService,
    httpClient: searchService.httpClient,
  };
}

export const SOLARIS_INTERNET_TOOLS = [
  {
    definition: byId("internet_search"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const query = String(args.query ?? "").trim();
      if (!query) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'query' is required and cannot be empty.",
          400,
        );
      }
      const { searchService } = resolveServices(ctx);
      searchService.enforceRateLimit(ctx.userId);

      const providerId =
        typeof config.providerId === "string"
          ? config.providerId
          : "duckduckgo";
      const timeoutMs = Math.max(
        1500,
        Math.min(15000, Number(config.timeoutMs ?? 8000) || 8000),
      );
      const maxResults = Math.max(
        1,
        Math.min(15, Number(args.maxResults ?? 6) || 6),
      );
      const region =
        typeof args.region === "string" && args.region.trim()
          ? args.region.trim()
          : "wt-wt";

      const adapter = searchService.getAdapter(providerId);
      const results = await adapter.search(query, {
        maxResults,
        region,
        timeoutMs,
      });

      return {
        provider: adapter.id,
        query,
        count: results.length,
        trust: "untrusted_web_content",
        results,
      };
    },
  },
  {
    definition: byId("internet_fetch"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const rawUrl = String(args.url ?? "").trim();
      if (!rawUrl) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'url' is required.",
          400,
        );
      }
      const { searchService, httpClient } = resolveServices(ctx);
      searchService.enforceRateLimit(ctx.userId);

      const maxBytes = Math.max(
        16384,
        Math.min(1048576, Number(config.maxBytes ?? 524288) || 524288),
      );
      const timeoutMs = Math.max(
        1500,
        Math.min(15000, Number(config.timeoutMs ?? 8000) || 8000),
      );
      const maxChars = Math.max(
        200,
        Math.min(20000, Number(args.maxChars ?? 6000) || 6000),
      );

      const res = await httpClient.safeFetch(rawUrl, {
        maxBytes,
        timeoutMs,
        maxRedirects: 3,
        maxRetries: 1,
      });

      let title = new URL(res.url).hostname;
      let content: string;
      if (res.mimeType.includes("html")) {
        const extracted = extractStructuredWebPage(res.url, res.bodyText, {
          maxChars,
          includeLinks: false,
        });
        title = extracted.title;
        content = extracted.mainText;
      } else {
        content = sanitizeUntrustedWebText(res.bodyText, maxChars);
      }

      return {
        url: res.url,
        statusCode: res.statusCode,
        mimeType: res.mimeType,
        byteLength: res.byteLength,
        redirectCount: res.redirectChain.length,
        title,
        trust: "untrusted_web_content",
        content,
      };
    },
  },
  {
    definition: byId("internet_extract"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const rawUrl = String(args.url ?? "").trim();
      if (!rawUrl) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'url' is required.",
          400,
        );
      }
      const { searchService, httpClient } = resolveServices(ctx);
      searchService.enforceRateLimit(ctx.userId);

      const timeoutMs = Math.max(
        1500,
        Math.min(15000, Number(config.timeoutMs ?? 9000) || 9000),
      );
      const includeLinks =
        args.includeLinks === undefined ? true : Boolean(args.includeLinks);
      const maxLinks = Math.max(
        1,
        Math.min(50, Number(args.maxLinks ?? 20) || 20),
      );
      const maxChars = Math.max(
        400,
        Math.min(20000, Number(args.maxChars ?? 8000) || 8000),
      );

      const res = await httpClient.safeFetch(rawUrl, {
        maxBytes: 524288,
        timeoutMs,
        maxRedirects: 3,
        maxRetries: 1,
      });

      const extracted = res.mimeType.includes("html")
        ? extractStructuredWebPage(res.url, res.bodyText, {
            maxChars,
            includeLinks,
            maxLinks,
          })
        : {
            url: res.url,
            title: new URL(res.url).hostname,
            description: "",
            canonicalUrl: null,
            language: null,
            headings: [],
            mainText: sanitizeUntrustedWebText(res.bodyText, maxChars),
            links: [],
            trust: "untrusted_web_content" as const,
          };

      return {
        url: extracted.url,
        metadata: {
          title: extracted.title,
          description: extracted.description,
          canonicalUrl: extracted.canonicalUrl,
          language: extracted.language,
        },
        headings: extracted.headings,
        mainText: extracted.mainText,
        links: extracted.links,
        trust: extracted.trust,
      };
    },
  },
  {
    definition: byId("internet_search_news"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const query = String(args.query ?? "").trim();
      if (!query) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'query' is required and cannot be empty.",
          400,
        );
      }
      const { searchService } = resolveServices(ctx);
      searchService.enforceRateLimit(ctx.userId);

      const timeoutMs = Math.max(
        1500,
        Math.min(15000, Number(config.timeoutMs ?? 8000) || 8000),
      );
      const maxResults = Math.max(
        1,
        Math.min(15, Number(args.maxResults ?? 6) || 6),
      );
      const freshnessRaw = String(args.freshness ?? "week");
      const freshness =
        freshnessRaw === "day" ||
        freshnessRaw === "week" ||
        freshnessRaw === "month" ||
        freshnessRaw === "any"
          ? freshnessRaw
          : "week";

      const adapter = searchService.getAdapter("duckduckgo");
      const articles = await adapter.searchNews(query, {
        maxResults,
        freshness,
        timeoutMs,
      });

      return {
        provider: adapter.id,
        freshness,
        count: articles.length,
        trust: "untrusted_web_content",
        articles,
      };
    },
  },
];
