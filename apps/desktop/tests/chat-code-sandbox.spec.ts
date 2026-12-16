import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { createManagedServer } from "../electron/server/server.js";
import { initMasterKey } from "../electron/server/crypto.js";
import {
  CodeSandboxService,
  MAX_PYTHON_OUTPUT_BYTES,
} from "../electron/server/services/code-sandbox.service.js";
import {
  clearArtifactParserCache,
  getArtifactParserCacheSize,
  parseMessageArtifacts,
} from "../src/workspace/chat/code-artifact-parser.js";
import { tokenizeCodeSyntax } from "../src/workspace/chat/code-syntax-highlighter.js";
import {
  CHAT_LAYOUT_STORAGE_KEY,
  clampSandboxWidth,
  clampSidebarWidth,
  computeEffectiveModuleOrder,
  DEFAULT_CHAT_LAYOUT_PREFS,
  moveChatModule,
  normalizeModuleOrder,
  reorderChatModuleTo,
} from "../src/workspace/chat/chat-layout-prefs.js";
import ChatView from "../src/workspace/views/ChatView.vue";
import { useAppStore } from "@vrm/app-core";

function flushPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 25));
}

describe("F06 Chat Code Artifact Side Pane, Direct Compilation & Memory Budget", () => {
  enableAutoUnmount(afterEach);

  let db: DatabaseSync;
  let authService: AuthService;
  let serverObj: ReturnType<typeof createManagedServer>;
  let apiUrl = "";
  let token = "";

  beforeEach(async () => {
    clearArtifactParserCache();
    await initMasterKey();
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
    authService = new AuthService(db);

    serverObj = createManagedServer({
      db,
      usePythonSidecar: false,
    });
    await new Promise<void>((resolve) => {
      serverObj.server.listen(0, "127.0.0.1", () => {
        const addr = serverObj.server.address() as { port: number };
        apiUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const reg = await authService.register(
      "sandbox.tester@desktop.local",
      "Password1234!",
      "Sandbox Tester",
    );
    token = reg.sessionToken;
  });

  afterEach(async () => {
    clearArtifactParserCache();
    await serverObj.dispose();
    db.close();
  });

  describe("Markdown Code Artifact Parser & Bounded LRU Cache", () => {
    it("parses fenced html, python, and prose blocks while marking unclosed streaming fences incomplete", () => {
      const msg = [
        "Here is an interactive card:",
        "```html",
        "<h1>Hello</h1>",
        "```",
        "And Python:",
        "```py",
        "print(2 + 2)",
        "```",
      ].join("\n");

      const parts = parseMessageArtifacts(msg, { messageId: "m1" });
      expect(parts).toHaveLength(4);
      expect(parts[0]).toEqual({
        type: "text",
        text: "Here is an interactive card:\n",
      });
      expect(parts[1]?.type).toBe("code");
      if (parts[1]?.type === "code") {
        expect(parts[1].artifact.language).toBe("html");
        expect(parts[1].artifact.isComplete).toBe(true);
        expect(parts[1].artifact.isRunnable).toBe(true);
        expect(parts[1].artifact.previewLanguage).toBe("html");
      }
      if (parts[3]?.type === "code") {
        expect(parts[3].artifact.language).toBe("python");
        expect(parts[3].artifact.isComplete).toBe(true);
        expect(parts[3].artifact.isRunnable).toBe(true);
        expect(parts[3].artifact.previewLanguage).toBeNull();
      }

      const streaming = parseMessageArtifacts("```python\nprint(1)", {
        messageId: "m2",
        cacheable: false,
      });
      expect(streaming[0]?.type).toBe("code");
      if (streaming[0]?.type === "code") {
        expect(streaming[0].artifact.isComplete).toBe(false);
      }
    });

    it("caps parser cache at 200 entries to prevent unbounded RAM growth", () => {
      for (let i = 0; i < 240; i += 1) {
        parseMessageArtifacts(`\`\`\`python\nprint(${i})\n\`\`\``, {
          messageId: `msg_${i}`,
        });
      }
      expect(getArtifactParserCacheSize()).toBeLessThanOrEqual(200);
    });
  });

  describe("Backend Ephemeral HTML Preview & Isolated Python Runner", () => {
    it("enforces auth, size limit, single-preview-per-user eviction, and DELETE cleanup", async () => {
      const unauth = await fetch(`${apiUrl}/api/v1/code/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: "html", code: "<b>Hi</b>" }),
      });
      expect(unauth.status).toBe(401);

      const tooBig = await fetch(`${apiUrl}/api/v1/code/preview`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          language: "html",
          code: "x".repeat(130 * 1024),
        }),
      });
      expect(tooBig.status).toBe(413);

      const firstRes = await fetch(`${apiUrl}/api/v1/code/preview`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          language: "html",
          code: "<div id='app'>First</div>",
        }),
      });
      expect(firstRes.status).toBe(200);
      const first = (await firstRes.json()) as any;
      expect(first.previewPath).toMatch(
        /^\/api\/v1\/code\/preview\/[a-f0-9]+$/,
      );

      const secondRes = await fetch(`${apiUrl}/api/v1/code/preview`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          language: "html",
          code: "<div id='app'>Second</div>",
        }),
      });
      expect(secondRes.status).toBe(200);
      const second = (await secondRes.json()) as any;

      // First preview must be evicted from RAM immediately for the same user
      const firstFetch = await fetch(`${apiUrl}${first.previewPath}`);
      expect(firstFetch.status).toBe(404);

      const secondFetch = await fetch(`${apiUrl}${second.previewPath}`);
      expect(secondFetch.status).toBe(200);
      expect(secondFetch.headers.get("cache-control")).toContain("no-store");
      expect(secondFetch.headers.get("x-content-type-options")).toBe("nosniff");
      expect(secondFetch.headers.get("x-frame-options")).toBeNull();
      const html = await secondFetch.text();
      expect(html).toContain("<div id='app'>Second</div>");

      // Explicit DELETE releases preview memory immediately
      const delRes = await fetch(`${apiUrl}${second.previewPath}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(delRes.status).toBe(200);
      const afterDel = await fetch(`${apiUrl}${second.previewPath}`);
      expect(afterDel.status).toBe(404);
    });

    it("compiles and executes Python in isolated ephemeral processes with env scrub, timeout kill, and 64KB cap", async () => {
      const sandbox = new CodeSandboxService();
      const pyBin = await sandbox.resolvePythonBinary();
      if (!pyBin) {
        // Skip only if host truly lacks Python 3
        sandbox.dispose();
        return;
      }

      process.env["YCW_TEST_SECRET_DO_NOT_LEAK"] = "super_secret_token_999";

      try {
        // 1. Compile-only mode checks syntax without running side effects
        const compileOkRes = await sandbox.executePython(
          "u1",
          'print("SHOULD_NOT_PRINT")\nx = 1 + 2',
          { mode: "compile" },
        );
        expect(compileOkRes.ok).toBe(true);
        expect(compileOkRes.compileOk).toBe(true);
        expect(compileOkRes.stdout).toBe("");

        // 2. Syntax error caught during compile
        const syntaxErrRes = await sandbox.executePython(
          "u1",
          "def broken(:\n  pass",
          { mode: "compile" },
        );
        expect(syntaxErrRes.ok).toBe(false);
        expect(syntaxErrRes.compileOk).toBe(false);
        expect(syntaxErrRes.exitCode).toBe(2);
        expect(syntaxErrRes.stderr).toContain("SyntaxError");

        // 3. Direct run executes cleanly, scrubs env, and handles input() EOF
        const runRes = await sandbox.executePython(
          "u1",
          [
            "import os",
            'print("sum=", 21 * 2)',
            'print("secret_present=", "YCW_TEST_SECRET_DO_NOT_LEAK" in os.environ)',
            "try:",
            "    input()",
            "except EOFError:",
            '    print("eof_ok")',
          ].join("\n"),
          { mode: "run" },
        );
        expect(runRes.ok).toBe(true);
        expect(runRes.compileOk).toBe(true);
        expect(runRes.stdout).toContain("sum= 42");
        expect(runRes.stdout).toContain("secret_present= False");
        expect(runRes.stdout).toContain("eof_ok");
        expect(runRes.peakMemoryKb).toBeTypeOf("number");

        // 4. Infinite loop is killed within timeoutMs
        const timeoutRes = await sandbox.executePython(
          "u1",
          "while True:\n    pass",
          { mode: "run", timeoutMs: 500 },
        );
        expect(timeoutRes.ok).toBe(false);
        expect(timeoutRes.timedOut).toBe(true);

        // 5. Huge stdout is capped at 64 KB
        const capRes = await sandbox.executePython(
          "u1",
          'print("A" * 180000)',
          { mode: "run", timeoutMs: 3000 },
        );
        expect(capRes.ok).toBe(false);
        expect(capRes.truncated).toBe(true);
        expect(Buffer.byteLength(capRes.stdout, "utf8")).toBeLessThanOrEqual(
          MAX_PYTHON_OUTPUT_BYTES,
        );

        // 6. HTTP route /api/v1/code/execute end-to-end
        const httpExec = await fetch(`${apiUrl}/api/v1/code/execute`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            language: "python",
            mode: "run",
            code: 'print("hello from http sandbox")',
          }),
        });
        expect(httpExec.status).toBe(200);
        const execJson = (await httpExec.json()) as any;
        expect(execJson.ok).toBe(true);
        expect(execJson.stdout).toContain("hello from http sandbox");
      } finally {
        delete process.env["YCW_TEST_SECRET_DO_NOT_LEAK"];
        sandbox.dispose();
      }
    });
  });

  describe("Vue ChatView & ChatCodeSandboxPane Integration", () => {
    it("auto-opens right-side code pane on completed HTML/Python reply, keeps iframe sandboxed, runs Python, and cleans up on close", async () => {
      (window as any).VITE_API_BASE_URL = apiUrl;
      const store = useAppStore();
      store.state.isAuthenticated = true;
      store.state.isGuest = false;
      store.state.sessionToken = token;
      store.state.activeConversationId = "conv_sandbox_ui";
      store.state.messages = [];

      const wrapper = mount(ChatView);
      expect(wrapper.find("#chat-code-sandbox-pane").exists()).toBe(false);

      // Streaming incomplete message should NOT prematurely open the pane
      store.state.messages.push({
        id: "msg_stream_1",
        conversationId: "conv_sandbox_ui",
        role: "assistant",
        content: "Here is a widget:\n```html\n<button>Click</button>",
        timestamp: new Date().toISOString(),
        status: "streaming",
      });
      await nextTick();
      expect(wrapper.find("#chat-code-sandbox-pane").exists()).toBe(false);

      // Once message finishes streaming with complete HTML fence, right-side pane opens automatically
      store.state.messages[0]!.content =
        "Here is a widget:\n```html\n<button id='demo'>Click</button>\n```";
      store.state.messages[0]!.status = "complete";
      await nextTick();
      await flushPromises();

      expect(wrapper.find("#chat-code-sandbox-pane").exists()).toBe(true);
      for (let i = 0; i < 50; i += 1) {
        if (wrapper.find("#code-pane-html-iframe").exists()) break;
        await new Promise((r) => setTimeout(r, 40));
        await nextTick();
      }
      const iframe = wrapper.find("#code-pane-html-iframe");
      expect(iframe.exists()).toBe(true);
      expect(iframe.attributes("sandbox")).toBe("allow-scripts");
      expect(iframe.attributes("sandbox")).not.toContain("allow-same-origin");

      // Closing pane unmounts iframe/pane and prevents immediate auto-reopen for same message
      await wrapper.find("#code-pane-close-btn").trigger("click");
      await nextTick();
      expect(wrapper.find("#chat-code-sandbox-pane").exists()).toBe(false);

      // New assistant message with Python snippet auto-opens and allows direct compilation/execution
      store.state.messages.push({
        id: "msg_py_2",
        conversationId: "conv_sandbox_ui",
        role: "assistant",
        content:
          "Try this Python snippet:\n```python\nprint('compiled ok: 7*6 =', 7*6)\n```",
        timestamp: new Date().toISOString(),
        status: "complete",
      });
      await nextTick();
      await flushPromises();

      expect(wrapper.find("#chat-code-sandbox-pane").exists()).toBe(true);
      const editor = wrapper.find("#code-pane-source-editor");
      expect((editor.element as HTMLTextAreaElement).value).toContain(
        "compiled ok: 7*6 =",
      );

      // User edits code directly and clicks Run
      await editor.setValue("print('edited_output_99')");
      await wrapper.find("#code-pane-run-btn").trigger("click");
      for (let i = 0; i < 120; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
        await nextTick();
        if (wrapper.find("#code-pane-py-stdout").exists()) break;
      }

      const stdoutEl = wrapper.find("#code-pane-py-stdout");
      expect(stdoutEl.exists()).toBe(true);
      expect(stdoutEl.text()).toContain("edited_output_99");

      // Switching conversation closes code pane and frees preview memory
      store.state.activeConversationId = "conv_other";
      await nextTick();
      expect(wrapper.find("#chat-code-sandbox-pane").exists()).toBe(false);
    });

    it("preserves streamed assistant reply in reactive store and ChatView even if SSE done payload carries empty content", async () => {
      const http = await import("node:http");
      const sseServer = http.createServer((req, res) => {
        if (req.url === "/api/v1/chat/stream" && req.method === "POST") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
          });
          res.write(
            `event: delta\ndata: ${JSON.stringify({ kind: "text_delta", text: "Biểu đồ:\n```html\n<div>Streamed Flow</div>\n```" })}\n\n`,
          );
          res.write(
            `event: done\ndata: ${JSON.stringify({
              message: {
                id: "msg_done_empty",
                role: "assistant",
                content: "",
                timestamp: new Date().toISOString(),
                status: "complete",
              },
            })}\n\n`,
          );
          res.end();
          return;
        }
        res.writeHead(404);
        res.end();
      });

      await new Promise<void>((resolve) =>
        sseServer.listen(0, "127.0.0.1", () => resolve()),
      );
      const ssePort = (sseServer.address() as { port: number }).port;
      (window as any).VITE_API_BASE_URL = `http://127.0.0.1:${ssePort}`;

      try {
        const store = useAppStore();
        store.state.isAuthenticated = true;
        store.state.isGuest = false;
        store.state.sessionToken = token;
        store.state.activeConversationId = "conv_sse_preserve";
        store.state.conversations = [
          {
            id: "conv_sse_preserve",
            title: "SSE Preserve",
            isPinned: false,
            titleCustomized: true,
            messageCount: 0,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ];
        store.state.messages = [];

        const wrapper = mount(ChatView);
        store.state.chatInput = "Draw HTML diagram";
        await store.sendChatMessage();
        await nextTick();
        await flushPromises();

        const lastMsg = store.state.messages[store.state.messages.length - 1];
        expect(lastMsg?.role).toBe("assistant");
        expect(lastMsg?.status).toBe("complete");
        expect(lastMsg?.content).toContain("<div>Streamed Flow</div>");
        expect(wrapper.find(".chat-code-card").exists()).toBe(true);
        expect(wrapper.find("#chat-code-sandbox-pane").exists()).toBe(true);
      } finally {
        await new Promise<void>((resolve) => sseServer.close(() => resolve()));
      }
    });
  });

  describe("Unified Header, Custom Display Studio, Module Reordering & Edge Drag Resizing", () => {
    beforeEach(() => {
      if (typeof window.localStorage === "undefined") {
        const mem = new Map<string, string>();
        const storageMock = {
          getItem: (k: string) => mem.get(k) ?? null,
          setItem: (k: string, v: string) => {
            mem.set(k, String(v));
          },
          removeItem: (k: string) => {
            mem.delete(k);
          },
          clear: () => mem.clear(),
          key: (i: number) => Array.from(mem.keys())[i] ?? null,
          get length() {
            return mem.size;
          },
        } as Storage;
        Object.defineProperty(window, "localStorage", {
          value: storageMock,
          configurable: true,
        });
        Object.defineProperty(globalThis, "localStorage", {
          value: storageMock,
          configurable: true,
        });
      }
      window.localStorage.removeItem(CHAT_LAYOUT_STORAGE_KEY);
    });

    it("normalizes module order, centers sandbox on code when enabled, and clamps pane widths", () => {
      expect(normalizeModuleOrder(["sandbox", "sandbox", "invalid"])).toEqual([
        "sandbox",
        "conversations",
        "chat",
      ]);
      expect(
        moveChatModule(["conversations", "chat", "sandbox"], "sandbox", -1),
      ).toEqual(["conversations", "sandbox", "chat"]);
      expect(
        reorderChatModuleTo(
          ["conversations", "chat", "sandbox"],
          "sandbox",
          "conversations",
        ),
      ).toEqual(["sandbox", "conversations", "chat"]);
      expect(
        computeEffectiveModuleOrder(
          { ...DEFAULT_CHAT_LAYOUT_PREFS, centerCodeOnArtifact: true },
          true,
        ),
      ).toEqual(["conversations", "sandbox", "chat"]);
      expect(clampSidebarWidth(50)).toBe(200);
      expect(clampSidebarWidth(900)).toBe(440);
      expect(clampSandboxWidth(120)).toBe(280);
      expect(clampSandboxWidth(1100)).toBe(1100);
      expect(clampSandboxWidth(2000)).toBe(1400);
    });

    it("renders unified header above all modules, supports bottom Display Studio customization, auto-center code, and horizontal edge drag-resize", async () => {
      (window as any).VITE_API_BASE_URL = apiUrl;
      const store = useAppStore();
      store.state.isAuthenticated = true;
      store.state.isGuest = false;
      store.state.sessionToken = token;
      store.state.conversationSidebarOpen = true;
      store.state.activeConversationId = "conv_layout_ui";
      store.state.conversations = [
        {
          id: "conv_layout_ui",
          title: "Layout Thread",
          isPinned: false,
          titleCustomized: true,
          messageCount: 1,
          lastMessagePreview: "Preview snippet text",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ];
      store.state.messages = [
        {
          id: "msg_html_layout",
          conversationId: "conv_layout_ui",
          role: "assistant",
          content: "```html\n<div>Layout Test</div>\n```",
          timestamp: new Date().toISOString(),
          status: "complete",
        },
      ];

      const wrapper = mount(ChatView);
      await nextTick();
      await flushPromises();

      // 1. Unified header sits at top of .chat-workspace above .chat-panes-stage containing all 3 modules
      const workspaceChildren = Array.from(
        wrapper.find(".chat-workspace").element.children,
      );
      expect(
        workspaceChildren[0]?.classList.contains("chat-unified-header"),
      ).toBe(true);
      expect(workspaceChildren[1]?.classList.contains("chat-panes-stage")).toBe(
        true,
      );
      expect(
        wrapper.find(".chat-panes-stage #chat-conversation-sidebar").exists(),
      ).toBe(true);
      expect(wrapper.find(".chat-panes-stage .chat-main-pane").exists()).toBe(
        true,
      );
      expect(
        wrapper.find(".chat-panes-stage #chat-code-sandbox-pane").exists(),
      ).toBe(true);

      // 2. Open bottom-of-sidebar Display & Layout Studio
      expect(wrapper.find("#chat-display-settings-panel").exists()).toBe(false);
      await wrapper.find("#chat-display-settings-btn").trigger("click");
      await nextTick();
      expect(wrapper.find("#chat-display-settings-panel").exists()).toBe(true);

      // 3. Enable Center Code on Code Reply -> sandbox moves to center (order: 1)
      await wrapper.find("#pref-center-code-toggle").setValue(true);
      await nextTick();
      expect(wrapper.find(".chat-workspace").classes()).toContain(
        "is-code-centered",
      );
      expect(
        (wrapper.find("#chat-conversation-sidebar").element as HTMLElement)
          .style.order,
      ).toBe("0");
      expect(
        (wrapper.find("#chat-code-sandbox-pane").element as HTMLElement).style
          .order,
      ).toBe("1");
      expect(
        (wrapper.find(".chat-main-pane").element as HTMLElement).style.order,
      ).toBe("2");

      // 4. Toggle Conversation Previews off & Compact Mode on
      expect(wrapper.find(".conv-item-preview").exists()).toBe(true);
      await wrapper.find("#pref-show-previews-toggle").setValue(false);
      await wrapper.find("#pref-compact-mode-toggle").setValue(true);
      await nextTick();
      expect(wrapper.find(".conv-item-preview").exists()).toBe(false);
      expect(wrapper.find(".chat-workspace").classes()).toContain("is-compact");

      // 5. Reorder modules using step arrows (move conversations right)
      await wrapper.find("#pref-center-code-toggle").setValue(false);
      await nextTick();
      await wrapper.find("#move-module-conversations-right").trigger("click");
      await nextTick();
      expect(
        (wrapper.find(".chat-main-pane").element as HTMLElement).style.order,
      ).toBe("0");
      expect(
        (wrapper.find("#chat-conversation-sidebar").element as HTMLElement)
          .style.order,
      ).toBe("1");

      // 6. Horizontal edge drag-to-resize on Sidebar and Code Runner borders
      await wrapper.find("#pref-reset-layout-btn").trigger("click");
      await nextTick();

      const sidebarResizer = wrapper.find("#chat-sidebar-resizer");
      await sidebarResizer.trigger("mousedown", { clientX: 248 });
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 328 }));
      window.dispatchEvent(new MouseEvent("mouseup"));
      await nextTick();
      expect(
        (wrapper.find("#chat-conversation-sidebar").element as HTMLElement)
          .style.width,
      ).toBe("328px");

      // Double-click resets sidebar width back to 248px
      await sidebarResizer.trigger("dblclick");
      await nextTick();
      expect(
        (wrapper.find("#chat-conversation-sidebar").element as HTMLElement)
          .style.width,
      ).toBe("248px");

      const sandboxResizer = wrapper.find("#chat-sandbox-resizer");
      await sandboxResizer.trigger("mousedown", { clientX: 600 });
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 500 }));
      window.dispatchEvent(new MouseEvent("mouseup"));
      await nextTick();
      expect(
        (wrapper.find("#chat-code-sandbox-pane").element as HTMLElement).style
          .width,
      ).toBe("520px");
      expect(wrapper.find("#chat-code-sandbox-pane").classes()).toContain(
        "is-overlay",
      );

      // Dragging wider past old 760px cap works smoothly (e.g. +400px -> 920px)
      await sandboxResizer.trigger("mousedown", { clientX: 600 });
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 200 }));
      window.dispatchEvent(new MouseEvent("mouseup"));
      await nextTick();
      expect(
        (wrapper.find("#chat-code-sandbox-pane").element as HTMLElement).style
          .width,
      ).toBe("920px");

      // Expand / Dock button toggles overlay expansion cleanly
      await wrapper
        .find("#chat-code-sandbox-pane #code-pane-expand-btn")
        .trigger("click");
      await nextTick();
      expect(wrapper.find("#chat-code-sandbox-pane").classes()).toContain(
        "is-expanded",
      );
      await wrapper
        .find("#chat-code-sandbox-pane #code-pane-expand-btn")
        .trigger("click");
      await nextTick();
      expect(wrapper.find("#chat-code-sandbox-pane").classes()).not.toContain(
        "is-expanded",
      );
    });

    it("executes Vietnamese UTF-8 Python programs without surrogate UnicodeEncodeError", async () => {
      const sandbox = new CodeSandboxService();
      const pyBin = await sandbox.resolvePythonBinary();
      if (!pyBin) {
        sandbox.dispose();
        return;
      }

      try {
        const vietnamesePy = [
          "# Thiết lập chuỗi xử lý: Basic -> Technical -> Manager",
          "def handle(request):",
          '    if request == "câu hỏi":',
          '        return "BasicSupport: Đã giải đáp câu hỏi của bạn."',
          '    if request == "lỗi kỹ thuật":',
          '        return "TechnicalSupport: Đã sửa lỗi kỹ thuật cho bạn."',
          '    return "Manager: Đã xử lý khiếu nại."',
          "",
          'for item in ["câu hỏi", "lỗi kỹ thuật", "khiếu nại"]:',
          "    print(handle(item))",
        ].join("\n");

        const compileRes = await sandbox.executePython("u1", vietnamesePy, {
          mode: "compile",
        });
        expect(compileRes.ok).toBe(true);
        expect(compileRes.compileOk).toBe(true);

        const runRes = await sandbox.executePython("u1", vietnamesePy, {
          mode: "run",
        });
        expect(runRes.ok).toBe(true);
        expect(runRes.compileOk).toBe(true);
        expect(runRes.exitCode).toBe(0);
        expect(runRes.stderr).toBe("");
        expect(runRes.stdout).toContain(
          "BasicSupport: Đã giải đáp câu hỏi của bạn.",
        );
        expect(runRes.stdout).toContain(
          "TechnicalSupport: Đã sửa lỗi kỹ thuật cho bạn.",
        );
        expect(runRes.stdout).toContain("Manager: Đã xử lý khiếu nại.");
      } finally {
        sandbox.dispose();
      }
    });

    it("renders IDE syntax highlighting tokens in Code Runner & inline cards, and places Model Selector inside chat composer", async () => {
      const pyTokens = tokenizeCodeSyntax(
        '# comment\ndef demo(x):\n    return print("câu hỏi", 42)\n',
        "python",
      );
      expect(
        pyTokens.some((t) => t.type === "comment" && t.text === "# comment"),
      ).toBe(true);
      expect(
        pyTokens.some((t) => t.type === "keyword" && t.text === "def"),
      ).toBe(true);
      expect(
        pyTokens.some((t) => t.type === "keyword" && t.text === "return"),
      ).toBe(true);
      expect(
        pyTokens.some((t) => t.type === "builtin" && t.text === "print"),
      ).toBe(true);
      expect(
        pyTokens.some((t) => t.type === "string" && t.text === '"câu hỏi"'),
      ).toBe(true);
      expect(pyTokens.some((t) => t.type === "number" && t.text === "42")).toBe(
        true,
      );

      const htmlTokens = tokenizeCodeSyntax(
        '<div class="hero">Hi</div>',
        "html",
      );
      expect(
        htmlTokens.some((t) => t.type === "tag" && t.text === "<div"),
      ).toBe(true);
      expect(
        htmlTokens.some((t) => t.type === "attr" && t.text === "class"),
      ).toBe(true);

      (window as any).VITE_API_BASE_URL = apiUrl;
      const store = useAppStore();
      store.state.isAuthenticated = true;
      store.state.isGuest = false;
      store.state.sessionToken = token;
      store.state.activeConversationId = "conv_syntax_model";
      store.state.messages = [
        {
          id: "msg_py_syntax",
          conversationId: "conv_syntax_model",
          role: "assistant",
          content:
            '```python\n# Handler\nclass Handler:\n    def run(self):\n        return "ok"\n```',
          timestamp: new Date().toISOString(),
          status: "complete",
        },
      ];

      const wrapper = mount(ChatView);
      await nextTick();
      await flushPromises();

      // Syntax highlighting spans exist in both inline code card & Code Runner overlay
      expect(
        wrapper.find(".code-card-preview .tok-keyword").text().trim(),
      ).toBe("class");
      expect(
        wrapper
          .find("#chat-code-sandbox-pane .code-highlight-layer .tok-comment")
          .text(),
      ).toContain("# Handler");
      expect(
        wrapper
          .findAll("#chat-code-sandbox-pane .code-highlight-layer .tok-keyword")
          .map((n) => n.text()),
      ).toContain("def");

      // Model selector lives inside composer bottom bar, NOT inside .chat-unified-header
      expect(
        wrapper.find(".chat-unified-header #chat-model-selector-btn").exists(),
      ).toBe(false);
      expect(
        wrapper
          .find(
            ".chat-composer-container .composer-bottom-bar #chat-model-selector-btn",
          )
          .exists(),
      ).toBe(true);

      await wrapper.find("#chat-model-selector-btn").trigger("click");
      await nextTick();
      expect(
        wrapper.find(".composer-bottom-bar #chat-model-dropdown-menu").exists(),
      ).toBe(true);
    });
  });
});
