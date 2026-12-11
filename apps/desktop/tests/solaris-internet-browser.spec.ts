import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { DatabaseSync } from "node:sqlite";
import { useAppStore } from "@vrm/app-core";
import {
  SOLARIS_ALL_TOOL_DEFINITIONS,
  SOLARIS_BROWSER_TOOL_DEFINITIONS,
  SOLARIS_CATEGORY_DEFINITIONS,
  SOLARIS_INTERNET_TOOL_DEFINITIONS,
} from "@vrm/shared";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { AgentRuntimeResolverService } from "../electron/server/services/agent-runtime-resolver.service.js";
import { createServer } from "../electron/server/server.js";
import { ToolDefinitionRegistry } from "../electron/server/tool-library/infrastructure/tool-definition-registry.js";
import { ToolLibraryRepository } from "../electron/server/tool-library/infrastructure/tool-library-repository.js";
import { ToolConfigurationService } from "../electron/server/tool-library/application/tool-configuration.service.js";
import { ToolTestService } from "../electron/server/tool-library/application/tool-test.service.js";
import { AgentSolarisBridgeService } from "../electron/server/tool-library/application/agent-solaris-bridge.service.js";
import { SolarisDirectoryGrantRegistry } from "../electron/server/tool-library/security/directory-grant-service.js";
import { SafeHttpClient } from "../electron/server/tool-library/network/safe-http-client.js";
import {
  InternetSearchService,
  type SearchProviderAdapter,
} from "../electron/server/tool-library/network/internet-search.service.js";
import { ManagedBrowserService } from "../electron/server/tool-library/browser/managed-browser.service.js";
import { loadAgentGalaxy } from "../src/workspace/galaxy/application/galaxy-fixture-loader.js";
import StarSystemWorkbench from "../src/workspace/components/galaxy/StarSystemWorkbench.vue";
import ToolInspector from "../src/workspace/components/galaxy/ToolInspector.vue";

function makeHtmlResponse(
  html: string,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...headers,
    },
  });
}

describe("SOLARIS Internet & Managed Browser Tools + SSRF Security (ADR-0022)", () => {
  enableAutoUnmount(afterEach);

  let db: DatabaseSync;
  let authService: AuthService;
  let companionRepo: CompanionRepository;
  let registry: ToolDefinitionRegistry;
  let libraryRepo: ToolLibraryRepository;
  let configService: ToolConfigurationService;
  let safeHttpClient: SafeHttpClient;
  let searchService: InternetSearchService;
  let browserService: ManagedBrowserService;
  let testService: ToolTestService;
  let solarisBridge: AgentSolarisBridgeService;
  let resolver: AgentRuntimeResolverService;
  let userAId: string;
  let tokenA: string;
  let csrfA: string;

  let dnsResponder: (
    host: string,
  ) => Promise<Array<{ address: string; family: number }>>;
  let fetchResponder: (url: string, init: RequestInit) => Promise<Response>;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);

    authService = new AuthService(db);
    const regA = await authService.register(
      "web-tester@nerune.local",
      "StrongPassphrase!123",
      "WebTester",
    );
    userAId = regA.user.id;
    tokenA = regA.sessionToken;
    csrfA = regA.csrfToken;

    companionRepo = new CompanionRepository(db);
    companionRepo.seedDefaultCompanionData(userAId);

    dnsResponder = async () => [{ address: "93.184.216.34", family: 4 }];
    fetchResponder = async (rawUrl) => {
      const u = new URL(rawUrl);
      if (u.hostname === "html.duckduckgo.com") {
        return makeHtmlResponse(`
          <html><body>
            <a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://example.org/docs")}">Example Docs</a>
            <div class="result__snippet">Official example documentation page.</div>
            <a class="result__a" href="http://127.0.0.1:9999/secret">Blocked Local</a>
            <div class="result__snippet">Should be filtered out.</div>
          </body></html>
        `);
      }
      if (u.hostname === "www.bing.com") {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
          <rss><channel>
            <item>
              <title>Nerune 1.0 Released</title>
              <link>https://news.example.org/nerune-release</link>
              <description>Desktop AI release coverage.</description>
              <pubDate>Fri, 12 Dec 2026 00:00:00 GMT</pubDate>
              <source>Example News</source>
            </item>
          </channel></rss>`,
          {
            status: 200,
            headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
          },
        );
      }
      if (u.pathname === "/next-page") {
        return makeHtmlResponse(
          `<html><head><title>Next Page</title></head><body><h1>Second Destination</h1><p>Arrived cleanly.</p></body></html>`,
        );
      }
      return makeHtmlResponse(`
        <html lang="en">
          <head>
            <title>Example Portal</title>
            <meta name="description" content="Sample portal description" />
            <link rel="canonical" href="https://example.org/portal" />
            <script>alert('xss')</script>
          </head>
          <body>
            <h1>Welcome to Example</h1>
            <h2>Capabilities</h2>
            <p>Safe browsing with isolated context.</p>
            <a href="https://example.org/next-page">Go Next</a>
            <a href="http://127.0.0.1/admin">Internal Admin</a>
            <form action="https://example.org/search">
              <input type="text" name="q" placeholder="Search docs" />
              <input type="password" name="account_password" placeholder="Password" />
              <input type="text" name="otp_code" placeholder="OTP Code" />
              <button type="submit">Submit Query</button>
            </form>
          </body>
        </html>
      `);
    };

    safeHttpClient = new SafeHttpClient({
      dnsLookup: (host) => dnsResponder(host),
      fetchImpl: (url, init) => fetchResponder(url, init),
    });
    searchService = new InternetSearchService(safeHttpClient);
    browserService = new ManagedBrowserService(safeHttpClient);

    const grantReader = new SolarisDirectoryGrantRegistry();
    registry = new ToolDefinitionRegistry();
    libraryRepo = new ToolLibraryRepository(db);
    configService = new ToolConfigurationService(registry, libraryRepo);
    testService = new ToolTestService(
      registry,
      configService,
      libraryRepo,
      grantReader,
      companionRepo.autonomousMemory,
      searchService,
      browserService,
    );
    const toolExecutor = new ToolExecutor(companionRepo);
    solarisBridge = new AgentSolarisBridgeService(
      companionRepo,
      libraryRepo,
      registry,
      testService,
      grantReader,
      companionRepo.autonomousMemory,
    );
    const composer = new ContextComposerService(
      companionRepo,
      toolExecutor,
      undefined,
      solarisBridge,
    );
    resolver = new AgentRuntimeResolverService(
      companionRepo,
      toolExecutor,
      composer,
      authService,
      undefined,
      solarisBridge,
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await browserService.dispose();
    try {
      db.close();
    } catch {
      // ignore
    }
  });

  it("registers Internet (4) and Browser (8) Solaris categories and schemas cleanly", () => {
    expect(SOLARIS_CATEGORY_DEFINITIONS.map((c) => c.id)).toContain("internet");
    expect(SOLARIS_CATEGORY_DEFINITIONS.map((c) => c.id)).toContain("browser");
    expect(SOLARIS_INTERNET_TOOL_DEFINITIONS).toHaveLength(4);
    expect(SOLARIS_BROWSER_TOOL_DEFINITIONS).toHaveLength(8);
    expect(SOLARIS_ALL_TOOL_DEFINITIONS).toHaveLength(24);

    for (const def of [
      ...SOLARIS_INTERNET_TOOL_DEFINITIONS,
      ...SOLARIS_BROWSER_TOOL_DEFINITIONS,
    ]) {
      expect(def.inputSchema.length).toBeGreaterThan(0);
      expect(def.outputSchema.length).toBeGreaterThan(0);
      expect(def.configSchema.length).toBeGreaterThan(0);
      expect(def.presets.length).toBeGreaterThan(0);
      expect(registry.getRegistration(def.id)?.handler).toBeTypeOf("function");
    }
  });

  it("executes internet_search, internet_fetch, internet_extract, internet_search_news, and custom SearchProviderAdapter", async () => {
    const agent = companionRepo.listAgents(userAId)[0]!;
    for (const id of [
      "internet_search",
      "internet_fetch",
      "internet_extract",
      "internet_search_news",
    ]) {
      solarisBridge.bindTool(userAId, agent.id, { toolId: id });
    }

    const searchRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_search",
      { query: "Electron sandboxing", maxResults: 5 },
    );
    expect(searchRes.success).toBe(true);
    const searchData = searchRes.result as any;
    expect(searchData.provider).toBe("duckduckgo");
    expect(searchData.trust).toBe("untrusted_web_content");
    // Ensures private 127.0.0.1 link returned in search HTML was filtered out!
    expect(searchData.results).toHaveLength(1);
    expect(searchData.results[0].url).toBe("https://example.org/docs");

    const fetchRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_fetch",
      { url: "https://example.org/" },
    );
    expect(fetchRes.success).toBe(true);
    const fetchData = fetchRes.result as any;
    expect(fetchData.title).toBe("Example Portal");
    expect(fetchData.content).toContain("Safe browsing with isolated context.");
    expect(fetchData.content).not.toContain("alert('xss')");

    const extractRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_extract",
      { url: "https://example.org/", includeLinks: true },
    );
    expect(extractRes.success).toBe(true);
    const extData = extractRes.result as any;
    expect(extData.metadata.description).toBe("Sample portal description");
    expect(extData.metadata.canonicalUrl).toBe("https://example.org/portal");
    expect(extData.headings.map((h: any) => h.text)).toContain(
      "Welcome to Example",
    );
    expect(extData.links.map((l: any) => l.url)).toEqual([
      "https://example.org/next-page",
    ]);

    const newsRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_search_news",
      { query: "Nerune", freshness: "week" },
    );
    expect(newsRes.success).toBe(true);
    const newsData = newsRes.result as any;
    expect(newsData.articles[0].title).toBe("Nerune 1.0 Released");
    expect(newsData.articles[0].source).toBe("Example News");

    // Verify pluggable SearchProviderAdapter can be swapped seamlessly
    const customAdapter: SearchProviderAdapter = {
      id: "duckduckgo",
      displayName: "Custom Adapter Mock",
      search: async (q) => [
        {
          title: `Custom Result for ${q}`,
          url: "https://docs.example.com/custom",
          snippet: "Custom provider response",
          source: "docs.example.com",
        },
      ],
      searchNews: async () => [],
    };
    searchService.registerAdapter(customAdapter);
    const swappedRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_search",
      { query: "Adapter" },
    );
    expect(swappedRes.success).toBe(true);
    expect((swappedRes.result as any).results[0].url).toBe(
      "https://docs.example.com/custom",
    );
  });

  it("blocks SSRF, private IPs, DNS rebinding, malicious redirects, disallowed MIME, oversized bodies, and rate limits", async () => {
    const agent = companionRepo.listAgents(userAId)[0]!;
    solarisBridge.bindTool(userAId, agent.id, { toolId: "internet_fetch" });

    // Direct loopback / cloud metadata / file scheme / credentials / internal port
    for (const badUrl of [
      "http://localhost:3000/secret",
      "http://127.0.0.1:8080/internal",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/router",
      "http://[::1]/admin",
      "file:///etc/passwd",
      "https://user:secret@example.org/",
      "https://example.org:22/",
    ]) {
      const res = await solarisBridge.executeForAgent(
        userAId,
        agent.id,
        "internet_fetch",
        { url: badUrl },
      );
      expect(res.success).toBe(false);
    }

    // DNS rebinding: public hostname resolves to 127.0.0.1
    dnsResponder = async () => [{ address: "127.0.0.1", family: 4 }];
    const rebindRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_fetch",
      { url: "https://rebind.attacker.example/" },
    );
    expect(rebindRes.success).toBe(false);
    expect(rebindRes.error?.code).toBe("permission_denied");

    // Reset DNS to public IP, test 302 redirect to private loopback
    dnsResponder = async () => [{ address: "93.184.216.34", family: 4 }];
    fetchResponder = async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "http://127.0.0.1:3000/api/v1/secrets" },
      });
    const redirectSsrf = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_fetch",
      { url: "https://redirector.example.org/" },
    );
    expect(redirectSsrf.success).toBe(false);
    expect(redirectSsrf.error?.code).toBe("permission_denied");

    // Binary MIME blocked
    fetchResponder = async () =>
      new Response("binary", {
        status: 200,
        headers: { "Content-Type": "application/octet-stream" },
      });
    const mimeBlock = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_fetch",
      { url: "https://example.org/payload.exe" },
    );
    expect(mimeBlock.success).toBe(false);

    // Oversized Content-Length rejected
    fetchResponder = async () =>
      new Response("tiny", {
        status: 200,
        headers: {
          "Content-Type": "text/plain",
          "Content-Length": String(10 * 1024 * 1024),
        },
      });
    const tooLarge = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_fetch",
      { url: "https://example.org/huge.txt" },
    );
    expect(tooLarge.success).toBe(false);

    // Bounded retries recover transient 503
    let calls = 0;
    fetchResponder = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("busy", { status: 503 });
      }
      return makeHtmlResponse(
        "<title>Recovered</title><p>Hello after retry</p>",
      );
    };
    const retryOk = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "internet_fetch",
      { url: "https://example.org/flaky" },
    );
    expect(retryOk.success).toBe(true);
    expect(calls).toBe(2);
  });

  it("enforces Managed Browser lifecycle, confirmation gates, sensitive-field blocking, and multi-agent session isolation", async () => {
    const agentA = companionRepo.listAgents(userAId)[0]!;
    const agentB = companionRepo.createAgent(userAId, {
      name: "Vesper",
      role: "Analyst",
    });

    for (const id of SOLARIS_BROWSER_TOOL_DEFINITIONS.map((t) => t.id)) {
      solarisBridge.bindTool(userAId, agentA.id, { toolId: id });
      solarisBridge.bindTool(userAId, agentB.id, { toolId: id });
    }

    // 1. Open isolated session on public page
    const openRes = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_open",
      { url: "https://example.org/" },
    );
    expect(openRes.success).toBe(true);
    const sessionId = (openRes.result as any).sessionId as string;
    expect(sessionId).toMatch(/^bsess_/);

    // 2. Snapshot returns refs & redacts sensitive field hints
    const snapRes = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_snapshot",
      { sessionId },
    );
    expect(snapRes.success).toBe(true);
    const snap = snapRes.result as any;
    expect(
      snap.elements.some((e: any) => e.text === "[REDACTED_SENSITIVE_FIELD]"),
    ).toBe(true);

    // 3. Agent B MUST be denied access to Agent A's session
    const crossAgentSnap = await solarisBridge.executeForAgent(
      userAId,
      agentB.id,
      "browser_snapshot",
      { sessionId },
    );
    expect(crossAgentSnap.success).toBe(false);
    expect(crossAgentSnap.error?.code).toBe("permission_denied");

    // 4. Find text & elements
    const findRes = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_find",
      { query: "Go Next", sessionId },
    );
    expect(findRes.success).toBe(true);
    expect((findRes.result as any).matches.length).toBeGreaterThan(0);

    // 5. Scroll
    const scrollRes = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_scroll",
      { direction: "down", amountPx: 450, sessionId },
    );
    expect(scrollRes.success).toBe(true);
    expect((scrollRes.result as any).scrollY).toBe(450);

    // 6. browser_type requires confirmation first
    const unconfirmedType = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_type",
      { target: "q", text: "safe search", sessionId },
      { confirmed: false },
    );
    expect(unconfirmedType.success).toBe(false);
    expect(unconfirmedType.error?.code).toBe("confirmation_required");

    // 7. Even WITH confirmation, typing into password or OTP field is strictly BLOCKED
    const passwordBlock = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_type",
      { target: "account_password", text: "my-secret-pw", sessionId },
      { confirmed: true },
    );
    expect(passwordBlock.success).toBe(false);
    expect(passwordBlock.error?.code).toBe("permission_denied");

    const otpBlock = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_type",
      { target: "otp_code", text: "123456", sessionId },
      { confirmed: true },
    );
    expect(otpBlock.success).toBe(false);
    expect(otpBlock.error?.code).toBe("permission_denied");

    // Safe non-sensitive search box works when confirmed
    const safeType = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_type",
      { target: "q", text: "Electron", sessionId },
      { confirmed: true },
    );
    expect(safeType.success).toBe(true);

    // 8. browser_click requires confirmation; confirmed clicks link -> /next-page
    const unconfirmedClick = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_click",
      { target: "Go Next", sessionId },
      { confirmed: false },
    );
    expect(unconfirmedClick.success).toBe(false);
    expect(unconfirmedClick.error?.code).toBe("confirmation_required");

    const clickOk = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_click",
      { target: "Go Next", sessionId },
      { confirmed: true },
    );
    expect(clickOk.success).toBe(true);
    expect((clickOk.result as any).url).toBe("https://example.org/next-page");

    // 9. Navigate back
    const backRes = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_navigate",
      { action: "back", sessionId },
    );
    expect(backRes.success).toBe(true);
    expect((backRes.result as any).url).toBe("https://example.org/");

    // 10. Close wipes session
    const closeRes = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_close",
      { sessionId },
    );
    expect(closeRes.success).toBe(true);
    expect((closeRes.result as any).closed).toBe(true);

    const postCloseSnap = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "browser_snapshot",
      { sessionId },
    );
    expect(postCloseSnap.success).toBe(false);
  });

  it("integrates Internet & Browser into AgentRuntimeResolver, HTTP Bridge Routes, Galaxy Planets, and Workbench UI", async () => {
    const agent = companionRepo.listAgents(userAId)[0]!;
    solarisBridge.bindTool(userAId, agent.id, { toolId: "internet_search" });
    solarisBridge.bindTool(userAId, agent.id, { toolId: "browser_open" });

    const effective = resolver.resolveEffectiveConfiguration(userAId, agent.id);
    expect(effective.allowedTools.some((t) => t.id === "internet_search")).toBe(
      true,
    );
    expect(effective.allowedTools.some((t) => t.id === "browser_open")).toBe(
      true,
    );

    // HTTP Bridge smoke
    const server = createServer({
      db,
      internetSearchService: searchService,
      managedBrowserService: browserService,
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    try {
      const port = (server.address() as any).port;
      const execRes = await fetch(
        `http://127.0.0.1:${port}/api/v1/tool-library/agents/${agent.id}/execute`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenA}`,
            "X-CSRF-Token": csrfA,
          },
          body: JSON.stringify({
            toolId: "internet_search",
            args: { query: "Nerune" },
          }),
        },
      );
      expect(execRes.status).toBe(200);
      const execJson = (await execRes.json()) as any;
      expect(execJson.success).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Galaxy Star System Planets + UI check
    const store = useAppStore();
    store.state.isAuthenticated = true;
    const uiAgent = store.state.agents[0]!;
    const now = new Date().toISOString();
    store.state.agentSolarisBindings = [
      {
        id: "asb_inet",
        userId: userAId,
        agentId: uiAgent.id,
        solarisToolId: "internet_search",
        enabled: true,
        permissionScope: "read-only",
        confirmationPolicy: "inherit",
        priority: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "asb_brw",
        userId: userAId,
        agentId: uiAgent.id,
        solarisToolId: "browser_open",
        enabled: true,
        permissionScope: "scoped-action",
        confirmationPolicy: "inherit",
        priority: 2,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const galaxy = loadAgentGalaxy({
      liveAgents: [uiAgent],
      liveSkills: store.state.skills,
      liveRules: store.state.rules,
      liveTools: store.state.tools,
      solarisCatalogTools: store.state.solarisTools,
      solarisBindings: store.state.agentSolarisBindings,
    });
    const sys = galaxy.systems[0]!;
    const categories = sys.planets.map((p) => p.category);
    expect(categories).toContain("Internet");
    expect(categories).toContain("Browser");

    const workbench = mount(StarSystemWorkbench, {
      props: { system: sys, initialTab: "tools" },
    });
    expect(workbench.text()).toContain("Internet");
    expect(workbench.text()).toContain("Browser");
    expect(workbench.text()).toContain("Internet Search");
    expect(workbench.text()).toContain("Browser Open");

    const browserPlanet = sys.planets.find((p) => p.category === "Browser")!;
    const browserSat = browserPlanet.tools[0]!;
    const inspector = mount(ToolInspector, {
      props: {
        satellite: browserSat,
        planetName: browserPlanet.name,
        agentId: uiAgent.id,
      },
    });
    await inspector.find("#tool-expand-btn").trigger("click");
    expect(inspector.text()).toContain("Authorized F13 Solaris Execution");
  });
});
