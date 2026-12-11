import crypto from "node:crypto";
import { ToolLibrarySecurityError } from "../security/file-access-policy.js";
import {
  SafeHttpClient,
  sanitizeUntrustedWebText,
} from "../network/safe-http-client.js";

export interface BrowserElementRef {
  ref: string;
  tag: string;
  role: string;
  text: string;
  href?: string;
  inputType?: string;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  sensitive?: boolean;
}

export interface BrowserPageSnapshot {
  sessionId: string;
  url: string;
  title: string;
  scrollY: number;
  elements: BrowserElementRef[];
  textPreview: string;
  backend: "electron-chromium" | "managed-http-dom";
  trust: "untrusted_web_content";
}

export interface ManagedBrowserBackend {
  readonly backendKind: "electron-chromium" | "managed-http-dom";
  open(
    sessionId: string,
    url: string,
    timeoutMs: number,
  ): Promise<BrowserPageSnapshot>;
  navigate(
    sessionId: string,
    action: "goto" | "back" | "forward" | "reload",
    url: string | undefined,
    timeoutMs: number,
  ): Promise<BrowserPageSnapshot>;
  snapshot(
    sessionId: string,
    options: { maxElements: number; maxTextChars: number },
  ): Promise<BrowserPageSnapshot>;
  find(
    sessionId: string,
    query: string,
    limit: number,
  ): Promise<{
    matches: BrowserElementRef[];
    textSnippets: string[];
  }>;
  click(
    sessionId: string,
    target: string,
    timeoutMs: number,
  ): Promise<{
    clicked: BrowserElementRef;
    snapshot: BrowserPageSnapshot;
  }>;
  typeText(
    sessionId: string,
    target: string,
    text: string,
    options: { submit: boolean; timeoutMs: number },
  ): Promise<{
    typed: boolean;
    element: BrowserElementRef;
    snapshot: BrowserPageSnapshot;
  }>;
  scroll(
    sessionId: string,
    direction: "down" | "up" | "top" | "bottom",
    amountPx: number,
  ): Promise<{ scrollY: number; url: string }>;
  close(sessionId: string, clearStorage: boolean): Promise<void>;
}

const SENSITIVE_FIELD_RE =
  /(pass(word|code|phrase|wd)?|secret|cvv|cvc|card[-_\s]?num(ber)?|credit[-_\s]?card|otp|mfa|pin[-_\s]?code|token|api[-_\s]?key|bearer)/i;

export function isSensitiveBrowserField(
  el: Pick<
    BrowserElementRef,
    "inputType" | "name" | "placeholder" | "text" | "role"
  >,
): boolean {
  if ((el.inputType || "").toLowerCase() === "password") return true;
  const hay = [el.name, el.placeholder, el.text, el.role]
    .filter(Boolean)
    .join(" ");
  return SENSITIVE_FIELD_RE.test(hay);
}

interface HttpDomSessionState {
  sessionId: string;
  history: Array<{ url: string; html: string; title: string; scrollY: number }>;
  historyIndex: number;
  elements: BrowserElementRef[];
  formValues: Map<string, string>;
  cookies: Map<string, string>;
}

function parseAttr(attrText: string, name: string): string {
  const re = new RegExp(
    `${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  );
  const m = attrText.match(re);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
}

export function extractInteractiveElements(
  html: string,
  baseUrl: string,
  maxElements = 80,
): BrowserElementRef[] {
  const elements: BrowserElementRef[] = [];
  const tagRe =
    /<(a|button|input|textarea|select)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/gi;

  let m: RegExpExecArray | null;
  let counter = 1;
  while ((m = tagRe.exec(html)) !== null && elements.length < maxElements) {
    const tag = (m[1] || "").toLowerCase();
    const attrs = m[2] || "";
    const inner = sanitizeUntrustedWebText(
      (m[3] || "").replace(/<[^>]+>/g, " "),
      120,
    );
    const inputType =
      tag === "input"
        ? parseAttr(attrs, "type").toLowerCase() || "text"
        : undefined;
    if (tag === "input" && inputType === "hidden") continue;

    const name =
      parseAttr(attrs, "name") || parseAttr(attrs, "id") || undefined;
    const placeholder = parseAttr(attrs, "placeholder") || undefined;
    const ariaLabel = parseAttr(attrs, "aria-label") || undefined;
    const disabled = /\bdisabled\b/i.test(attrs);

    let href: string | undefined;
    if (tag === "a") {
      const rawHref = parseAttr(attrs, "href");
      if (rawHref) {
        try {
          const resolved = new URL(rawHref, baseUrl);
          if (resolved.protocol === "http:" || resolved.protocol === "https:") {
            href = resolved.toString();
          }
        } catch {
          href = undefined;
        }
      }
    }

    const labelText =
      inner ||
      ariaLabel ||
      parseAttr(attrs, "value") ||
      placeholder ||
      name ||
      tag;
    const role =
      tag === "a"
        ? "link"
        : tag === "button" || inputType === "submit" || inputType === "button"
          ? "button"
          : tag === "select"
            ? "combobox"
            : "textbox";

    const sensitive = isSensitiveBrowserField({
      inputType,
      name,
      placeholder,
      text: labelText,
      role,
    });

    elements.push({
      ref: `@e${counter}`,
      tag,
      role,
      text: sensitive ? "[REDACTED_SENSITIVE_FIELD]" : labelText,
      href,
      inputType,
      name,
      placeholder: sensitive ? undefined : placeholder,
      disabled,
      sensitive,
    });
    counter += 1;
  }

  return elements;
}

function buildSnapshotFromHtml(
  state: HttpDomSessionState,
  maxElements: number,
  maxTextChars: number,
): BrowserPageSnapshot {
  const current = state.history[state.historyIndex]!;
  state.elements = extractInteractiveElements(
    current.html,
    current.url,
    Math.max(maxElements, 60),
  );
  const prose = current.html
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  return {
    sessionId: state.sessionId,
    url: current.url,
    title: current.title,
    scrollY: current.scrollY,
    elements: state.elements.slice(0, maxElements),
    textPreview: sanitizeUntrustedWebText(prose, maxTextChars),
    backend: "managed-http-dom",
    trust: "untrusted_web_content",
  };
}

export class ManagedHttpDomBackend implements ManagedBrowserBackend {
  public readonly backendKind = "managed-http-dom" as const;
  private readonly sessions = new Map<string, HttpDomSessionState>();

  constructor(private readonly httpClient: SafeHttpClient) {}

  private requireState(sessionId: string): HttpDomSessionState {
    const state = this.sessions.get(sessionId);
    if (!state) {
      throw new ToolLibrarySecurityError(
        "browser_session_not_found",
        `Browser session '${sessionId}' does not exist or has closed.`,
        404,
      );
    }
    return state;
  }

  private async fetchPage(
    state: HttpDomSessionState,
    rawUrl: string,
    timeoutMs: number,
  ): Promise<{ url: string; html: string; title: string }> {
    const cookieHeader = Array.from(state.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    const res = await this.httpClient.safeFetch(rawUrl, {
      timeoutMs,
      maxBytes: 512 * 1024,
      maxRedirects: 3,
      maxRetries: 1,
      headers: cookieHeader ? { Cookie: cookieHeader } : undefined,
    });
    const titleMatch = res.bodyText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title =
      sanitizeUntrustedWebText(titleMatch?.[1] || "", 180) ||
      new URL(res.url).hostname;
    return { url: res.url, html: res.bodyText, title };
  }

  public async open(
    sessionId: string,
    url: string,
    timeoutMs: number,
  ): Promise<BrowserPageSnapshot> {
    const state: HttpDomSessionState = {
      sessionId,
      history: [],
      historyIndex: -1,
      elements: [],
      formValues: new Map(),
      cookies: new Map(),
    };
    const loaded = await this.fetchPage(state, url, timeoutMs);
    state.history.push({ ...loaded, scrollY: 0 });
    state.historyIndex = 0;
    this.sessions.set(sessionId, state);
    return buildSnapshotFromHtml(state, 30, 4000);
  }

  public async navigate(
    sessionId: string,
    action: "goto" | "back" | "forward" | "reload",
    url: string | undefined,
    timeoutMs: number,
  ): Promise<BrowserPageSnapshot> {
    const state = this.requireState(sessionId);
    if (action === "goto") {
      if (!url) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'url' is required when action is 'goto'.",
          400,
        );
      }
      const loaded = await this.fetchPage(state, url, timeoutMs);
      state.history = state.history.slice(0, state.historyIndex + 1);
      state.history.push({ ...loaded, scrollY: 0 });
      state.historyIndex = state.history.length - 1;
    } else if (action === "back") {
      if (state.historyIndex > 0) {
        state.historyIndex -= 1;
        await this.httpClient.assertSafePublicTarget(
          state.history[state.historyIndex]!.url,
        );
      }
    } else if (action === "forward") {
      if (state.historyIndex < state.history.length - 1) {
        state.historyIndex += 1;
        await this.httpClient.assertSafePublicTarget(
          state.history[state.historyIndex]!.url,
        );
      }
    } else if (action === "reload") {
      const currentUrl = state.history[state.historyIndex]!.url;
      const loaded = await this.fetchPage(state, currentUrl, timeoutMs);
      state.history[state.historyIndex] = { ...loaded, scrollY: 0 };
    }

    return buildSnapshotFromHtml(state, 30, 4000);
  }

  public async snapshot(
    sessionId: string,
    options: { maxElements: number; maxTextChars: number },
  ): Promise<BrowserPageSnapshot> {
    const state = this.requireState(sessionId);
    return buildSnapshotFromHtml(
      state,
      options.maxElements,
      options.maxTextChars,
    );
  }

  public async find(
    sessionId: string,
    query: string,
    limit: number,
  ): Promise<{ matches: BrowserElementRef[]; textSnippets: string[] }> {
    const state = this.requireState(sessionId);
    const snap = buildSnapshotFromHtml(state, 100, 12000);
    const q = query.trim().toLowerCase();

    const matches = state.elements
      .filter(
        (el) =>
          el.ref.toLowerCase() === q ||
          el.text.toLowerCase().includes(q) ||
          el.role.toLowerCase().includes(q) ||
          (el.name || "").toLowerCase().includes(q) ||
          (el.href || "").toLowerCase().includes(q),
      )
      .slice(0, limit);

    const textSnippets: string[] = [];
    const lowerText = snap.textPreview.toLowerCase();
    let idx = 0;
    while (textSnippets.length < limit) {
      const found = lowerText.indexOf(q, idx);
      if (found < 0) break;
      const start = Math.max(0, found - 40);
      const end = Math.min(snap.textPreview.length, found + q.length + 80);
      textSnippets.push(snap.textPreview.slice(start, end).trim());
      idx = found + Math.max(1, q.length);
    }

    return { matches, textSnippets };
  }

  private resolveTargetElement(
    state: HttpDomSessionState,
    target: string,
  ): BrowserElementRef {
    const snap = buildSnapshotFromHtml(state, 100, 4000);
    const q = target.trim().toLowerCase();
    const found =
      state.elements.find((e) => e.ref.toLowerCase() === q) ||
      state.elements.find((e) => e.name?.toLowerCase() === q) ||
      state.elements.find((e) => e.text.toLowerCase().includes(q));
    if (!found) {
      throw new ToolLibrarySecurityError(
        "element_not_found",
        `Element '${target}' was not found on '${snap.url}'.`,
        404,
      );
    }
    return found;
  }

  public async click(
    sessionId: string,
    target: string,
    timeoutMs: number,
  ): Promise<{ clicked: BrowserElementRef; snapshot: BrowserPageSnapshot }> {
    const state = this.requireState(sessionId);
    const el = this.resolveTargetElement(state, target);
    if (el.disabled) {
      throw new ToolLibrarySecurityError(
        "element_disabled",
        `Element '${el.ref}' is disabled.`,
        400,
      );
    }
    if (el.sensitive) {
      throw new ToolLibrarySecurityError(
        "sensitive_field_blocked",
        "Interaction with sensitive credential/payment elements is blocked.",
        403,
      );
    }
    if (el.href) {
      const nextSnap = await this.navigate(
        sessionId,
        "goto",
        el.href,
        timeoutMs,
      );
      return { clicked: el, snapshot: nextSnap };
    }
    return {
      clicked: el,
      snapshot: buildSnapshotFromHtml(state, 30, 4000),
    };
  }

  public async typeText(
    sessionId: string,
    target: string,
    text: string,
    options: { submit: boolean; timeoutMs: number },
  ): Promise<{
    typed: boolean;
    element: BrowserElementRef;
    snapshot: BrowserPageSnapshot;
  }> {
    const state = this.requireState(sessionId);
    const el = this.resolveTargetElement(state, target);
    if (el.sensitive || isSensitiveBrowserField(el)) {
      throw new ToolLibrarySecurityError(
        "sensitive_field_blocked",
        "Refusing to enter text into password, OTP, payment, or sensitive input fields.",
        403,
      );
    }
    if (el.disabled) {
      throw new ToolLibrarySecurityError(
        "element_disabled",
        `Input '${el.ref}' is disabled.`,
        400,
      );
    }
    state.formValues.set(el.ref, text);

    let snapshot = buildSnapshotFromHtml(state, 30, 4000);
    if (options.submit) {
      // If page contains a search/get form action, build safe query submission cleanly
      const current = state.history[state.historyIndex]!;
      const formMatch = current.html.match(
        /<form\b[^>]*action=["']([^"']*)["'][^>]*>/i,
      );
      if (formMatch?.[1] && el.name) {
        try {
          const targetUrl = new URL(formMatch[1], current.url);
          targetUrl.searchParams.set(el.name, text);
          snapshot = await this.navigate(
            sessionId,
            "goto",
            targetUrl.toString(),
            options.timeoutMs,
          );
        } catch {
          // Keep current state if relative form URL is invalid/blocked
        }
      }
    }

    return { typed: true, element: el, snapshot };
  }

  public async scroll(
    sessionId: string,
    direction: "down" | "up" | "top" | "bottom",
    amountPx: number,
  ): Promise<{ scrollY: number; url: string }> {
    const state = this.requireState(sessionId);
    const current = state.history[state.historyIndex]!;
    if (direction === "top") {
      current.scrollY = 0;
    } else if (direction === "bottom") {
      current.scrollY = Math.max(current.scrollY, 2400);
    } else if (direction === "up") {
      current.scrollY = Math.max(0, current.scrollY - Math.max(50, amountPx));
    } else {
      current.scrollY = Math.min(
        20000,
        current.scrollY + Math.max(50, amountPx),
      );
    }
    return { scrollY: current.scrollY, url: current.url };
  }

  public async close(sessionId: string, clearStorage: boolean): Promise<void> {
    const state = this.sessions.get(sessionId);
    if (state && clearStorage) {
      state.cookies.clear();
      state.formValues.clear();
      state.history = [];
    }
    this.sessions.delete(sessionId);
  }
}

interface SessionRecord {
  sessionId: string;
  userId: string;
  agentId: string;
  createdAt: number;
  lastUsedAt: number;
}

const SESSION_IDLE_TTL_MS = 5 * 60_000;

export class ManagedBrowserService {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly backend: ManagedBrowserBackend;

  constructor(
    public readonly httpClient: SafeHttpClient = new SafeHttpClient(),
    backend?: ManagedBrowserBackend,
  ) {
    this.backend = backend ?? new ManagedHttpDomBackend(this.httpClient);
  }

  private async cleanupExpiredSessions(): Promise<void> {
    const cutoff = Date.now() - SESSION_IDLE_TTL_MS;
    for (const [id, rec] of this.sessions.entries()) {
      if (rec.lastUsedAt < cutoff) {
        this.sessions.delete(id);
        await this.backend.close(id, true).catch(() => {});
      }
    }
  }

  private resolveOwnedSession(
    userId: string,
    agentId: string | undefined,
    requestedSessionId?: string,
  ): SessionRecord {
    const effectiveAgent = agentId || "standalone";
    if (requestedSessionId) {
      const rec = this.sessions.get(requestedSessionId);
      if (!rec) {
        throw new ToolLibrarySecurityError(
          "browser_session_not_found",
          `Managed browser session '${requestedSessionId}' was not found or expired.`,
          404,
        );
      }
      if (rec.userId !== userId || rec.agentId !== effectiveAgent) {
        throw new ToolLibrarySecurityError(
          "permission_denied",
          "Cannot access a managed browser session owned by another user or agent.",
          403,
        );
      }
      rec.lastUsedAt = Date.now();
      return rec;
    }

    const latest = Array.from(this.sessions.values())
      .filter((s) => s.userId === userId && s.agentId === effectiveAgent)
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0];
    if (!latest) {
      throw new ToolLibrarySecurityError(
        "browser_session_not_found",
        "No active managed browser session for this agent. Call browser_open first.",
        404,
      );
    }
    latest.lastUsedAt = Date.now();
    return latest;
  }

  public async openSession(
    userId: string,
    agentId: string | undefined,
    url: string,
    options: {
      sessionId?: string;
      maxSessionsPerAgent?: number;
      timeoutMs?: number;
    } = {},
  ): Promise<BrowserPageSnapshot> {
    await this.cleanupExpiredSessions();
    const verifiedUrl = (
      await this.httpClient.assertSafePublicTarget(url)
    ).toString();
    const effectiveAgent = agentId || "standalone";
    const timeoutMs = Math.max(
      1500,
      Math.min(15000, options.timeoutMs ?? 10000),
    );

    if (options.sessionId) {
      const existing = this.resolveOwnedSession(
        userId,
        agentId,
        options.sessionId,
      );
      return this.backend.navigate(
        existing.sessionId,
        "goto",
        verifiedUrl,
        timeoutMs,
      );
    }

    const activeForAgent = Array.from(this.sessions.values()).filter(
      (s) => s.userId === userId && s.agentId === effectiveAgent,
    );
    const cap = Math.max(1, Math.min(5, options.maxSessionsPerAgent ?? 3));
    if (activeForAgent.length >= cap) {
      // Evict oldest session cleanly
      const oldest = activeForAgent.sort(
        (a, b) => a.lastUsedAt - b.lastUsedAt,
      )[0]!;
      this.sessions.delete(oldest.sessionId);
      await this.backend.close(oldest.sessionId, true).catch(() => {});
    }

    const sessionId = `bsess_${crypto.randomUUID()}`;
    const snap = await this.backend.open(sessionId, verifiedUrl, timeoutMs);
    this.sessions.set(sessionId, {
      sessionId,
      userId,
      agentId: effectiveAgent,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    });
    return snap;
  }

  public async navigateSession(
    userId: string,
    agentId: string | undefined,
    action: "goto" | "back" | "forward" | "reload",
    options: { sessionId?: string; url?: string; timeoutMs?: number } = {},
  ): Promise<BrowserPageSnapshot> {
    const rec = this.resolveOwnedSession(userId, agentId, options.sessionId);
    const timeoutMs = Math.max(
      1500,
      Math.min(15000, options.timeoutMs ?? 10000),
    );
    let safeUrl = options.url;
    if (action === "goto") {
      if (!safeUrl) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'url' is required when navigating with action='goto'.",
          400,
        );
      }
      safeUrl = (
        await this.httpClient.assertSafePublicTarget(safeUrl)
      ).toString();
    }
    return this.backend.navigate(rec.sessionId, action, safeUrl, timeoutMs);
  }

  public async snapshotSession(
    userId: string,
    agentId: string | undefined,
    options: {
      sessionId?: string;
      maxElements?: number;
      maxTextChars?: number;
    } = {},
  ): Promise<BrowserPageSnapshot> {
    const rec = this.resolveOwnedSession(userId, agentId, options.sessionId);
    return this.backend.snapshot(rec.sessionId, {
      maxElements: Math.max(5, Math.min(100, options.maxElements ?? 30)),
      maxTextChars: Math.max(
        500,
        Math.min(12000, options.maxTextChars ?? 4000),
      ),
    });
  }

  public async findInSession(
    userId: string,
    agentId: string | undefined,
    query: string,
    options: { sessionId?: string; limit?: number } = {},
  ) {
    const rec = this.resolveOwnedSession(userId, agentId, options.sessionId);
    return this.backend.find(
      rec.sessionId,
      query,
      Math.max(1, Math.min(50, options.limit ?? 10)),
    );
  }

  public async clickInSession(
    userId: string,
    agentId: string | undefined,
    target: string,
    options: { sessionId?: string; timeoutMs?: number } = {},
  ) {
    const rec = this.resolveOwnedSession(userId, agentId, options.sessionId);
    return this.backend.click(
      rec.sessionId,
      target,
      Math.max(1500, Math.min(15000, options.timeoutMs ?? 10000)),
    );
  }

  public async typeInSession(
    userId: string,
    agentId: string | undefined,
    target: string,
    text: string,
    options: {
      sessionId?: string;
      submit?: boolean;
      maxInputLength?: number;
      timeoutMs?: number;
    } = {},
  ) {
    const rec = this.resolveOwnedSession(userId, agentId, options.sessionId);
    const maxLen = Math.max(50, Math.min(2000, options.maxInputLength ?? 500));
    if (text.length > maxLen) {
      throw new ToolLibrarySecurityError(
        "invalid_arguments",
        `Input text exceeds maximum length (${maxLen} chars).`,
        400,
      );
    }
    return this.backend.typeText(rec.sessionId, target, text, {
      submit: Boolean(options.submit),
      timeoutMs: Math.max(1500, Math.min(15000, options.timeoutMs ?? 10000)),
    });
  }

  public async scrollSession(
    userId: string,
    agentId: string | undefined,
    direction: "down" | "up" | "top" | "bottom",
    options: { sessionId?: string; amountPx?: number } = {},
  ) {
    const rec = this.resolveOwnedSession(userId, agentId, options.sessionId);
    return this.backend.scroll(
      rec.sessionId,
      direction,
      Math.max(50, Math.min(3000, options.amountPx ?? 600)),
    );
  }

  public async closeSession(
    userId: string,
    agentId: string | undefined,
    options: { sessionId?: string; clearStorage?: boolean } = {},
  ): Promise<{ closed: boolean; sessionId: string }> {
    const rec = this.resolveOwnedSession(userId, agentId, options.sessionId);
    this.sessions.delete(rec.sessionId);
    await this.backend.close(rec.sessionId, options.clearStorage !== false);
    return { closed: true, sessionId: rec.sessionId };
  }

  public async dispose(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    this.sessions.clear();
    await Promise.all(
      ids.map((id) => this.backend.close(id, true).catch(() => {})),
    );
  }
}
