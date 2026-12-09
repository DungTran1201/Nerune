import { describe, it, expect, beforeEach, afterEach } from "vitest";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { createManagedServer } from "../electron/server/server.js";
import { initMasterKey } from "../electron/server/crypto.js";
import {
  GeminiAdapter,
  ModelProviderRouter,
  OpenAIAdapter,
} from "../electron/server/provider-adapters.js";
import { deriveConversationTitle } from "../electron/server/services/conversation.service.js";
import {
  validatePublicHttpUrl,
  extractReadableTextFromHtml,
  isPrivateOrReservedIp,
} from "../electron/server/services/url-context.service.js";
import ChatView from "../src/workspace/views/ChatView.vue";
import { useAppStore } from "@vrm/app-core";
import { classifyAttachmentKind } from "../src/workspace/chat/attachment-processor.js";

describe("F06 Conversation Manager, Pinning, Multimodal Attachments & Model Catalog", () => {
  enableAutoUnmount(afterEach);

  let db: DatabaseSync;
  let authService: AuthService;
  let repo: CompanionRepository;
  let serverObj: ReturnType<typeof createManagedServer>;
  let apiUrl = "";
  let mockLlmServer: http.Server;
  let mockLlmUrl = "";
  let lastLlmPayload: any = null;
  let userId = "";
  let token = "";

  beforeEach(async () => {
    await initMasterKey();
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
    authService = new AuthService(db);
    repo = new CompanionRepository(db);

    lastLlmPayload = null;
    mockLlmServer = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const raw = Buffer.concat(chunks).toString("utf8");
      lastLlmPayload = raw ? JSON.parse(raw) : null;

      if (
        req.url?.includes("generativelanguage.googleapis.com") ||
        req.url?.includes(":generateContent")
      ) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            candidates: [
              {
                content: { parts: [{ text: "Gemini multimodal response" }] },
                finishReason: "STOP",
              },
            ],
          }),
        );
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: "OpenAI multimodal response",
              },
              finish_reason: "stop",
            },
          ],
        }),
      );
    });

    await new Promise<void>((resolve) => {
      mockLlmServer.listen(0, "127.0.0.1", () => {
        const addr = mockLlmServer.address() as { port: number };
        mockLlmUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    serverObj = createManagedServer({
      db,
      usePythonSidecar: false,
      providerRouter: new ModelProviderRouter([
        new GeminiAdapter(mockLlmUrl),
        new OpenAIAdapter(mockLlmUrl),
      ]),
    });

    await new Promise<void>((resolve) => {
      serverObj.server.listen(0, "127.0.0.1", () => {
        const addr = serverObj.server.address() as { port: number };
        apiUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const reg = await authService.register(
      "conv.tester@desktop.local",
      "Password1234!",
      "Conv Tester",
    );
    userId = reg.user.id;
    token = reg.sessionToken;
    authService.saveSecret(userId, "gemini", "AIzaSyMockGeminiKey12345");
    authService.saveSecret(userId, "openai", "sk-mock-openai-12345678");
  });

  afterEach(async () => {
    await serverObj.dispose();
    await new Promise<void>((resolve) => mockLlmServer.close(() => resolve()));
    db.close();
  });

  it("supports conversation CRUD, pinning order, auto-title from first prompt, and custom rename protection", async () => {
    expect(deriveConversationTitle("  How does electron tray work?  ")).toBe(
      "How does electron tray work?",
    );
    expect(deriveConversationTitle("A".repeat(70), [], 30)).toBe(
      `${"A".repeat(27)}...`,
    );

    // 1. Create two conversations via HTTP REST
    const c1Res = await fetch(`${apiUrl}/api/v1/conversations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({}),
    });
    expect(c1Res.status).toBe(201);
    const { conversation: c1 } = (await c1Res.json()) as any;
    expect(c1.title).toBe("New Conversation");
    expect(c1.isPinned).toBe(false);

    // 2. Ask first question -> auto-title applies to c1
    const chatRes = await fetch(`${apiUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        conversationId: c1.id,
        message: "Explain TypeScript Control Plane architecture cleanly",
      }),
    });
    expect(chatRes.status).toBe(200);
    const chatJson = (await chatRes.json()) as any;
    expect(chatJson.conversation.title).toBe(
      deriveConversationTitle(
        "Explain TypeScript Control Plane architecture cleanly",
      ),
    );

    // 3. Create second conversation & pin it -> moves to top
    const c2Res = await fetch(`${apiUrl}/api/v1/conversations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ title: "Pinned Notes", isPinned: false }),
    });
    const { conversation: c2 } = (await c2Res.json()) as any;

    const patchRes = await fetch(`${apiUrl}/api/v1/conversations/${c2.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ isPinned: true, title: "Pinned Research" }),
    });
    expect(patchRes.status).toBe(200);
    const { conversation: c2Updated } = (await patchRes.json()) as any;
    expect(c2Updated.isPinned).toBe(true);
    expect(c2Updated.title).toBe("Pinned Research");
    expect(c2Updated.titleCustomized).toBe(true);

    // Next chat turn inside c2Updated must NOT overwrite manually renamed title
    await fetch(`${apiUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        conversationId: c2.id,
        message: "Follow-up prompt that should not rename",
      }),
    });

    const listRes = await fetch(`${apiUrl}/api/v1/conversations`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { conversations } = (await listRes.json()) as any;
    expect(conversations[0].id).toBe(c2.id);
    expect(conversations[0].title).toBe("Pinned Research");

    // 4. Delete c1 cascades its messages
    const delRes = await fetch(`${apiUrl}/api/v1/conversations/${c1.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(delRes.status).toBe(200);
    expect(repo.listMessages(userId, c1.id)).toHaveLength(0);
  });

  it("persists and forwards multimodal attachments (text, image, audio, url) to LLM providers", async () => {
    const conv = repo.createConversation(userId, {});

    const res = await fetch(`${apiUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        conversationId: conv.id,
        provider: "gemini",
        model: "gemini-2.5-flash",
        message: "",
        attachments: [
          {
            id: "att_t1",
            kind: "text",
            name: "spec.md",
            mimeType: "text/markdown",
            textContent: "# Architecture Notes",
          },
          {
            id: "att_i1",
            kind: "image",
            name: "diagram.png",
            mimeType: "image/png",
            dataBase64: "iVBORw0KGgo=",
          },
          {
            id: "att_a1",
            kind: "audio",
            name: "voice.mp3",
            mimeType: "audio/mpeg",
            dataBase64: "SUQz",
          },
          {
            id: "att_u1",
            kind: "url",
            name: "Example Docs",
            url: "https://example.com/docs",
            excerpt: "Documentation body text",
          },
        ],
      }),
    });

    expect(res.status).toBe(200);
    const msgs = repo.listMessages(userId, conv.id, 10);
    expect(msgs[0]?.attachments).toHaveLength(4);
    expect(lastLlmPayload?.contents).toBeDefined();
    const lastParts =
      lastLlmPayload.contents[lastLlmPayload.contents.length - 1].parts;
    expect(JSON.stringify(lastParts)).toContain("# Architecture Notes");
    expect(JSON.stringify(lastParts)).toContain("https://example.com/docs");
    expect(
      lastParts.some((p: any) => p.inlineData?.mimeType === "image/png"),
    ).toBe(true);
    expect(
      lastParts.some((p: any) => p.inlineData?.mimeType === "audio/mpeg"),
    ).toBe(true);
  });

  it("blocks private/loopback SSRF URLs and extracts clean HTML text", () => {
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("10.0.0.5")).toBe(true);
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);

    expect(() => validatePublicHttpUrl("http://localhost:3000")).toThrow();
    expect(() => validatePublicHttpUrl("http://127.0.0.1/admin")).toThrow();
    expect(() => validatePublicHttpUrl("file:///etc/passwd")).toThrow();
    expect(validatePublicHttpUrl("https://example.com/guide").hostname).toBe(
      "example.com",
    );

    const parsed = extractReadableTextFromHtml(
      "<html><head><title>My Guide</title><script>alert(1)</script></head><body><h1>Hello</h1><p>World &amp; Friends</p></body></html>",
    );
    expect(parsed.title).toBe("My Guide");
    expect(parsed.excerpt).toBe("Hello World & Friends");
  });

  it("classifies text, image, and audio attachments cleanly in attachment processor", () => {
    expect(
      classifyAttachmentKind({ name: "notes.md", type: "text/markdown" }),
    ).toBe("text");
    expect(
      classifyAttachmentKind({ name: "avatar.webp", type: "image/webp" }),
    ).toBe("image");
    expect(
      classifyAttachmentKind({ name: "voice.ogg", type: "audio/ogg" }),
    ).toBe("audio");
  });

  it("renders Chat Conversation Menubar, Pinned list, Rename/Delete, File/Link attachments & Expanded Model Picker in UI", async () => {
    const store = useAppStore();
    store.state.isAuthenticated = true;
    store.state.isGuest = true;
    store.state.conversationSidebarOpen = true;
    store.state.conversations = [
      {
        id: "conv_ui_1",
        title: "New Conversation",
        isPinned: false,
        titleCustomized: false,
        messageCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    store.state.activeConversationId = "conv_ui_1";
    store.state.messages = [];
    store.state.pendingAttachments = [];
    store.setTab("chat");

    const wrapper = mount(ChatView);
    await wrapper.vm.$nextTick();

    // 1. Conversation Menubar present
    expect(wrapper.find("#chat-conversation-sidebar").exists()).toBe(true);
    expect(wrapper.find("#chat-new-conversation-btn").exists()).toBe(true);

    // 2. Sending a question auto-titles the active conversation
    await wrapper
      .find("#chat-composer-input")
      .setValue("How do I configure VRM eye blink?");
    await wrapper.find("#chat-send-btn").trigger("click");
    await wrapper.vm.$nextTick();
    expect(store.state.conversations[0]?.title).toBe(
      "How do I configure VRM eye blink?",
    );

    // 3. Pin moves conversation into Pinned section (#chat-pinned-list)
    await wrapper.find("#pin-conv-conv_ui_1").trigger("click");
    await wrapper.vm.$nextTick();
    expect(wrapper.find("#chat-pinned-list").exists()).toBe(true);
    expect(wrapper.find("#chat-pinned-list").text()).toContain(
      "How do I configure VRM eye blink?",
    );

    // 4. Inline rename updates title
    await wrapper.find("#rename-conv-conv_ui_1").trigger("click");
    await wrapper.vm.$nextTick();
    const renameInput = wrapper.find("#conv-rename-input-conv_ui_1");
    expect(renameInput.exists()).toBe(true);
    await renameInput.setValue("VRM Blink Setup");
    await renameInput.trigger("keydown.enter");
    await wrapper.vm.$nextTick();
    expect(store.state.conversations[0]?.title).toBe("VRM Blink Setup");

    // 5. Create New Conversation + Delete previous conversation
    await wrapper.find("#chat-new-conversation-btn").trigger("click");
    await wrapper.vm.$nextTick();
    expect(store.state.conversations.length).toBe(2);

    await wrapper.find("#delete-conv-conv_ui_1").trigger("click");
    await wrapper.vm.$nextTick();
    await wrapper.find("#confirm-delete-conv-conv_ui_1").trigger("click");
    await wrapper.vm.$nextTick();
    expect(store.state.conversations.some((c) => c.id === "conv_ui_1")).toBe(
      false,
    );

    // 6. Typing URL directly in prompt shows detected clickable link preview & renders clickable hyperlinks in messages
    await store.cancelChatGeneration();
    await wrapper.vm.$nextTick();
    expect(wrapper.find("#chat-attach-url-btn").exists()).toBe(false);
    expect(wrapper.find("#chat-url-popover").exists()).toBe(false);

    await wrapper
      .find("#chat-composer-input")
      .setValue("Check docs at https://vuejs.org/guide/. Thanks!");
    await wrapper.vm.$nextTick();
    const detectedLink = wrapper.find(
      "#chat-detected-links a.chat-inline-link",
    );
    expect(detectedLink.exists()).toBe(true);
    expect(detectedLink.attributes("href")).toBe("https://vuejs.org/guide/");
    expect(
      (wrapper.find("#chat-send-btn").element as HTMLButtonElement).disabled,
    ).toBe(false);

    store.state.messages.push({
      id: "msg_link_test",
      conversationId: store.state.activeConversationId!,
      role: "user",
      content: "Visit https://vuejs.org/guide/ (safe) and javascript:alert(1)",
      timestamp: new Date().toISOString(),
      status: "complete",
    });
    await wrapper.vm.$nextTick();
    const msgLinks = wrapper.findAll(".message-content a.chat-inline-link");
    expect(msgLinks.length).toBeGreaterThanOrEqual(1);
    expect(
      msgLinks.some((a) => a.attributes("href") === "https://vuejs.org/guide/"),
    ).toBe(true);
    expect(
      msgLinks.some((a) =>
        (a.attributes("href") || "").startsWith("javascript:"),
      ),
    ).toBe(false);

    // 7. Expanded Model Picker renders unclipped and displays live provider models without injecting stale Gemini fallbacks
    store.state.modelConnections = [
      {
        provider: "gemini",
        displayName: "Google Gemini",
        status: "ready",
        selectedModel: "gemini-3.5-flash-lite",
        availableModels: ["gemini-3.5-flash-lite", "gemini-3.5-pro"],
      },
      {
        provider: "openai",
        displayName: "OpenAI GPT",
        status: "not_configured",
        selectedModel: "gpt-4o",
        availableModels: [],
      },
      {
        provider: "anthropic",
        displayName: "Anthropic Claude",
        status: "not_configured",
        selectedModel: "claude-3-5-sonnet-20241022",
        availableModels: [],
      },
    ];
    await wrapper.vm.$nextTick();

    const headerLeftStyle = getComputedStyle(
      wrapper.find(".header-left").element,
    );
    expect(headerLeftStyle.overflow).not.toBe("hidden");

    await wrapper.find("#chat-model-selector-btn").trigger("click");
    await wrapper.vm.$nextTick();
    const menuText = wrapper.find("#chat-model-dropdown-menu").text();
    expect(menuText).toContain("gemini-3.5-pro");
    expect(menuText).not.toContain("gemini-2.5-pro");
    await wrapper.find("#chat-model-search-input").setValue("gpt-4.1");
    await wrapper.vm.$nextTick();
    expect(wrapper.find("#chat-model-dropdown-menu").text()).toContain(
      "gpt-4.1",
    );
    await wrapper.find("#model-option-gpt-4-1").trigger("click");
    await wrapper.vm.$nextTick();
    expect(store.getEffectiveChatModel().model).toBe("gpt-4.1");
    expect(store.getEffectiveChatModel().provider).toBe("openai");
    expect(store.getEffectiveChatModel().isOverride).toBe(true);
    expect(store.state.agents[0]?.preferredModel).toBe("gemini-2.5-flash");
  });
});
