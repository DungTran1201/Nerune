import { BrowserWindow, session } from "electron";
import type {
  BrowserElementRef,
  BrowserPageSnapshot,
  ManagedBrowserBackend,
} from "../server/tool-library/browser/managed-browser.service.js";
import { isSensitiveBrowserField } from "../server/tool-library/browser/managed-browser.service.js";
import { SafeHttpClient } from "../server/tool-library/network/safe-http-client.js";
import { ToolLibrarySecurityError } from "../server/tool-library/security/file-access-policy.js";

interface ChromiumSession {
  sessionId: string;
  partition: string;
  window: BrowserWindow;
}

/**
 * Isolated headless Chromium backend powered by Electron BrowserWindow + ephemeral partition.
 * Never reads user's Chrome/Edge profiles, workspace cookies, or saved credentials, and
 * validates every navigation/subresource URL against SafeHttpClient SSRF/DNS rules.
 */
export class ElectronManagedBrowserBackend implements ManagedBrowserBackend {
  public readonly backendKind = "electron-chromium" as const;
  private readonly windows = new Map<string, ChromiumSession>();

  constructor(private readonly httpClient: SafeHttpClient) {}

  private requireWindow(sessionId: string): ChromiumSession {
    const entry = this.windows.get(sessionId);
    if (!entry || entry.window.isDestroyed()) {
      this.windows.delete(sessionId);
      throw new ToolLibrarySecurityError(
        "browser_session_not_found",
        `Browser session '${sessionId}' is not open.`,
        404,
      );
    }
    return entry;
  }

  private async loadValidatedUrl(
    win: BrowserWindow,
    url: string,
    timeoutMs: number,
  ): Promise<void> {
    const verified = (
      await this.httpClient.assertSafePublicTarget(url)
    ).toString();
    await Promise.race([
      win.loadURL(verified),
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new ToolLibrarySecurityError(
                "network_timeout",
                `Browser navigation timed out after ${timeoutMs}ms.`,
                504,
              ),
            ),
          timeoutMs,
        ),
      ),
    ]);
  }

  public async open(
    sessionId: string,
    url: string,
    timeoutMs: number,
  ): Promise<BrowserPageSnapshot> {
    const verified = (
      await this.httpClient.assertSafePublicTarget(url)
    ).toString();
    const partition = `solaris-agent-${sessionId}`;
    const ses = session.fromPartition(partition, { cache: false });

    // Block all downloads inside agent browser sessions
    ses.on("will-download", (event) => {
      event.preventDefault();
    });

    // Enforce protocol + SSRF protection on all subresource/redirect requests
    ses.webRequest.onBeforeRequest((details, callback) => {
      this.httpClient
        .assertSafePublicTarget(details.url)
        .then(() => callback({ cancel: false }))
        .catch(() => callback({ cancel: true }));
    });

    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: {
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, targetUrl) => {
      try {
        // Quick synchronous scheme & obvious loopback guard; full DNS verified in onBeforeRequest
        const parsed = new URL(targetUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          event.preventDefault();
        }
      } catch {
        event.preventDefault();
      }
    });

    this.windows.set(sessionId, { sessionId, partition, window: win });
    await this.loadValidatedUrl(win, verified, timeoutMs);
    return this.snapshot(sessionId, { maxElements: 30, maxTextChars: 4000 });
  }

  public async navigate(
    sessionId: string,
    action: "goto" | "back" | "forward" | "reload",
    url: string | undefined,
    timeoutMs: number,
  ): Promise<BrowserPageSnapshot> {
    const { window } = this.requireWindow(sessionId);
    if (action === "goto") {
      if (!url) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'url' is required when navigating.",
          400,
        );
      }
      await this.loadValidatedUrl(window, url, timeoutMs);
    } else if (action === "back" && window.webContents.canGoBack()) {
      window.webContents.goBack();
    } else if (action === "forward" && window.webContents.canGoForward()) {
      window.webContents.goForward();
    } else if (action === "reload") {
      window.webContents.reload();
    }
    return this.snapshot(sessionId, { maxElements: 30, maxTextChars: 4000 });
  }

  public async snapshot(
    sessionId: string,
    options: { maxElements: number; maxTextChars: number },
  ): Promise<BrowserPageSnapshot> {
    const { window } = this.requireWindow(sessionId);
    const result = await window.webContents.executeJavaScript(
      `(() => {
        const sensitiveRe = /(pass(word|code|phrase|wd)?|secret|cvv|cvc|card[-_\\s]?num(ber)?|credit[-_\\s]?card|otp|mfa|pin[-_\\s]?code|token|api[-_\\s]?key)/i;
        const nodes = Array.from(document.querySelectorAll('a,button,input,textarea,select'));
        const elements = [];
        let n = 1;
        for (const el of nodes) {
          if (elements.length >= ${Math.max(5, Math.min(100, options.maxElements))}) break;
          const tag = el.tagName.toLowerCase();
          const inputType = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : undefined;
          if (tag === 'input' && inputType === 'hidden') continue;
          const name = el.getAttribute('name') || el.id || undefined;
          const placeholder = el.getAttribute('placeholder') || undefined;
          const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('value') || placeholder || name || tag).trim().slice(0, 120);
          const role = tag === 'a' ? 'link' : (tag === 'button' || inputType === 'submit') ? 'button' : 'textbox';
          const sensitive = inputType === 'password' || sensitiveRe.test([name, placeholder, label, role].filter(Boolean).join(' '));
          const ref = '@e' + n++;
          el.setAttribute('data-solaris-ref', ref);
          elements.push({
            ref,
            tag,
            role,
            text: sensitive ? '[REDACTED_SENSITIVE_FIELD]' : label,
            href: tag === 'a' ? el.href : undefined,
            inputType,
            name,
            placeholder: sensitive ? undefined : placeholder,
            disabled: Boolean(el.disabled),
            sensitive,
          });
        }
        const textPreview = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, ${Math.max(500, Math.min(12000, options.maxTextChars))});
        return {
          url: window.location.href,
          title: document.title || window.location.hostname,
          scrollY: Math.round(window.scrollY || 0),
          elements,
          textPreview,
        };
      })()`,
    );
    return {
      sessionId,
      url: result.url,
      title: result.title,
      scrollY: result.scrollY,
      elements: result.elements,
      textPreview: result.textPreview,
      backend: "electron-chromium",
      trust: "untrusted_web_content",
    };
  }

  public async find(
    sessionId: string,
    query: string,
    limit: number,
  ): Promise<{ matches: BrowserElementRef[]; textSnippets: string[] }> {
    const snap = await this.snapshot(sessionId, {
      maxElements: 100,
      maxTextChars: 12000,
    });
    const q = query.trim().toLowerCase();
    const matches = snap.elements
      .filter(
        (el) =>
          el.ref.toLowerCase() === q ||
          el.text.toLowerCase().includes(q) ||
          (el.name || "").toLowerCase().includes(q),
      )
      .slice(0, limit);
    const textSnippets: string[] = [];
    const lowerText = snap.textPreview.toLowerCase();
    let idx = 0;
    while (textSnippets.length < limit) {
      const pos = lowerText.indexOf(q, idx);
      if (pos < 0) break;
      textSnippets.push(
        snap.textPreview
          .slice(
            Math.max(0, pos - 40),
            Math.min(snap.textPreview.length, pos + q.length + 80),
          )
          .trim(),
      );
      idx = pos + Math.max(1, q.length);
    }
    return { matches, textSnippets };
  }

  public async click(
    sessionId: string,
    target: string,
    _timeoutMs: number,
  ): Promise<{ clicked: BrowserElementRef; snapshot: BrowserPageSnapshot }> {
    const { window } = this.requireWindow(sessionId);
    const snap = await this.snapshot(sessionId, {
      maxElements: 100,
      maxTextChars: 4000,
    });
    const q = target.trim().toLowerCase();
    const el =
      snap.elements.find((e) => e.ref.toLowerCase() === q) ||
      snap.elements.find((e) => e.text.toLowerCase().includes(q));
    if (!el) {
      throw new ToolLibrarySecurityError(
        "element_not_found",
        `Element '${target}' not found.`,
        404,
      );
    }
    if (el.sensitive || isSensitiveBrowserField(el)) {
      throw new ToolLibrarySecurityError(
        "sensitive_field_blocked",
        "Sensitive element interaction blocked.",
        403,
      );
    }
    await window.webContents.executeJavaScript(
      `document.querySelector('[data-solaris-ref="' + ${JSON.stringify(el.ref)} + '"]')?.click()`,
    );
    const updated = await this.snapshot(sessionId, {
      maxElements: 30,
      maxTextChars: 4000,
    });
    return { clicked: el, snapshot: updated };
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
    const { window } = this.requireWindow(sessionId);
    const snap = await this.snapshot(sessionId, {
      maxElements: 100,
      maxTextChars: 4000,
    });
    const q = target.trim().toLowerCase();
    const el =
      snap.elements.find((e) => e.ref.toLowerCase() === q) ||
      snap.elements.find((e) => e.name?.toLowerCase() === q) ||
      snap.elements.find((e) => e.text.toLowerCase().includes(q));
    if (!el) {
      throw new ToolLibrarySecurityError(
        "element_not_found",
        `Input '${target}' not found.`,
        404,
      );
    }
    if (el.sensitive || isSensitiveBrowserField(el)) {
      throw new ToolLibrarySecurityError(
        "sensitive_field_blocked",
        "Refusing to enter text into password, OTP, payment, or sensitive input fields.",
        403,
      );
    }
    await window.webContents.executeJavaScript(
      `(() => {
        const node = document.querySelector('[data-solaris-ref="' + ${JSON.stringify(el.ref)} + '"]');
        if (!node) return false;
        node.value = ${JSON.stringify(text)};
        node.dispatchEvent(new Event('input', { bubbles: true }));
        node.dispatchEvent(new Event('change', { bubbles: true }));
        if (${Boolean(options.submit)} && node.form) node.form.submit();
        return true;
      })()`,
    );
    const updated = await this.snapshot(sessionId, {
      maxElements: 30,
      maxTextChars: 4000,
    });
    return { typed: true, element: el, snapshot: updated };
  }

  public async scroll(
    sessionId: string,
    direction: "down" | "up" | "top" | "bottom",
    amountPx: number,
  ): Promise<{ scrollY: number; url: string }> {
    const { window } = this.requireWindow(sessionId);
    return window.webContents.executeJavaScript(
      `(() => {
        if (${JSON.stringify(direction)} === 'top') window.scrollTo(0, 0);
        else if (${JSON.stringify(direction)} === 'bottom') window.scrollTo(0, document.body?.scrollHeight || 2400);
        else if (${JSON.stringify(direction)} === 'up') window.scrollBy(0, -${Math.abs(amountPx)});
        else window.scrollBy(0, ${Math.abs(amountPx)});
        return { scrollY: Math.round(window.scrollY || 0), url: window.location.href };
      })()`,
    );
  }

  public async close(sessionId: string, clearStorage: boolean): Promise<void> {
    const entry = this.windows.get(sessionId);
    this.windows.delete(sessionId);
    if (!entry) return;
    if (!entry.window.isDestroyed()) {
      entry.window.destroy();
    }
    if (clearStorage) {
      await session
        .fromPartition(entry.partition, { cache: false })
        .clearStorageData()
        .catch(() => {});
    }
  }
}
