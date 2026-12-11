import { SOLARIS_BROWSER_TOOL_DEFINITIONS } from "@vrm/shared";
import type { SolarisToolHandlerContext } from "../../infrastructure/tool-definition-registry.js";
import { ToolLibrarySecurityError } from "../../security/file-access-policy.js";
import { ManagedBrowserService } from "../../browser/managed-browser.service.js";
import { SafeHttpClient } from "../../network/safe-http-client.js";

function byId(id: string) {
  const found = SOLARIS_BROWSER_TOOL_DEFINITIONS.find((t) => t.id === id);
  if (!found) {
    throw new Error(`Missing Solaris browser tool definition: ${id}`);
  }
  return found;
}

const fallbackBrowserService = new ManagedBrowserService(new SafeHttpClient());

function resolveBrowserService(
  ctx: SolarisToolHandlerContext,
): ManagedBrowserService {
  return ctx.managedBrowser ?? fallbackBrowserService;
}

function assertBrowserConfirmed(
  ctx: SolarisToolHandlerContext,
  actionName: string,
): void {
  if (ctx.confirmed !== true) {
    throw new ToolLibrarySecurityError(
      "confirmation_required",
      `Browser action '${actionName}' interacts with external webpage state and requires explicit confirmation.`,
      403,
      "Confirm this browser action before execution.",
    );
  }
}

export const SOLARIS_BROWSER_TOOLS = [
  {
    definition: byId("browser_open"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const url = String(args.url ?? "").trim();
      if (!url) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'url' is required.",
          400,
        );
      }
      const svc = resolveBrowserService(ctx);
      const snap = await svc.openSession(ctx.userId, ctx.agentId, url, {
        sessionId:
          typeof args.sessionId === "string" && args.sessionId.trim()
            ? args.sessionId.trim()
            : undefined,
        maxSessionsPerAgent: Number(config.maxSessionsPerAgent ?? 3) || 3,
      });
      return {
        sessionId: snap.sessionId,
        url: snap.url,
        title: snap.title,
        backend: snap.backend,
        elementCount: snap.elements.length,
        trust: snap.trust,
      };
    },
  },
  {
    definition: byId("browser_snapshot"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const svc = resolveBrowserService(ctx);
      const snap = await svc.snapshotSession(ctx.userId, ctx.agentId, {
        sessionId:
          typeof args.sessionId === "string" && args.sessionId.trim()
            ? args.sessionId.trim()
            : undefined,
        maxElements: Number(args.maxElements ?? 30) || 30,
        maxTextChars: Number(config.maxTextChars ?? 4000) || 4000,
      });
      return snap as unknown as Record<string, unknown>;
    },
  },
  {
    definition: byId("browser_find"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const query = String(args.query ?? "").trim();
      if (!query) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'query' is required.",
          400,
        );
      }
      const svc = resolveBrowserService(ctx);
      const maxCeiling = Number(config.maxMatches ?? 20) || 20;
      const limit = Math.min(maxCeiling, Number(args.limit ?? 10) || 10);
      const found = await svc.findInSession(ctx.userId, ctx.agentId, query, {
        sessionId:
          typeof args.sessionId === "string" && args.sessionId.trim()
            ? args.sessionId.trim()
            : undefined,
        limit,
      });
      return {
        query,
        matches: found.matches,
        textSnippets: found.textSnippets,
        trust: "untrusted_web_content",
      };
    },
  },
  {
    definition: byId("browser_click"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const target = String(args.target ?? "").trim();
      if (!target) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'target' is required.",
          400,
        );
      }
      if (config.requireConfirmation !== false) {
        assertBrowserConfirmed(ctx, "browser_click");
      }
      const svc = resolveBrowserService(ctx);
      const res = await svc.clickInSession(ctx.userId, ctx.agentId, target, {
        sessionId:
          typeof args.sessionId === "string" && args.sessionId.trim()
            ? args.sessionId.trim()
            : undefined,
      });
      return {
        clicked: res.clicked,
        url: res.snapshot.url,
        title: res.snapshot.title,
        sessionId: res.snapshot.sessionId,
        trust: res.snapshot.trust,
      };
    },
  },
  {
    definition: byId("browser_type"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const target = String(args.target ?? "").trim();
      if (!target) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'target' is required.",
          400,
        );
      }
      const text = typeof args.text === "string" ? args.text : "";
      assertBrowserConfirmed(ctx, "browser_type");

      const svc = resolveBrowserService(ctx);
      const res = await svc.typeInSession(
        ctx.userId,
        ctx.agentId,
        target,
        text,
        {
          sessionId:
            typeof args.sessionId === "string" && args.sessionId.trim()
              ? args.sessionId.trim()
              : undefined,
          submit: Boolean(args.submit),
          maxInputLength: Number(config.maxInputLength ?? 500) || 500,
        },
      );
      return {
        typed: res.typed,
        element: res.element,
        url: res.snapshot.url,
        title: res.snapshot.title,
        sessionId: res.snapshot.sessionId,
      };
    },
  },
  {
    definition: byId("browser_scroll"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const rawDir = String(args.direction ?? "down");
      const direction =
        rawDir === "up" || rawDir === "top" || rawDir === "bottom"
          ? rawDir
          : "down";
      const amountPx =
        Number(args.amountPx ?? config.defaultAmountPx ?? 600) || 600;
      const svc = resolveBrowserService(ctx);
      return svc.scrollSession(ctx.userId, ctx.agentId, direction, {
        sessionId:
          typeof args.sessionId === "string" && args.sessionId.trim()
            ? args.sessionId.trim()
            : undefined,
        amountPx,
      });
    },
  },
  {
    definition: byId("browser_navigate"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const rawAction = String(args.action ?? "goto");
      const action =
        rawAction === "back" ||
        rawAction === "forward" ||
        rawAction === "reload"
          ? rawAction
          : "goto";
      const svc = resolveBrowserService(ctx);
      const snap = await svc.navigateSession(ctx.userId, ctx.agentId, action, {
        sessionId:
          typeof args.sessionId === "string" && args.sessionId.trim()
            ? args.sessionId.trim()
            : undefined,
        url: typeof args.url === "string" ? args.url.trim() : undefined,
        timeoutMs: Number(config.timeoutMs ?? 10000) || 10000,
      });
      return {
        sessionId: snap.sessionId,
        url: snap.url,
        title: snap.title,
        backend: snap.backend,
        elementCount: snap.elements.length,
        trust: snap.trust,
      };
    },
  },
  {
    definition: byId("browser_close"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const svc = resolveBrowserService(ctx);
      return svc.closeSession(ctx.userId, ctx.agentId, {
        sessionId:
          typeof args.sessionId === "string" && args.sessionId.trim()
            ? args.sessionId.trim()
            : undefined,
        clearStorage: config.clearStorageOnClose !== false,
      });
    },
  },
];
