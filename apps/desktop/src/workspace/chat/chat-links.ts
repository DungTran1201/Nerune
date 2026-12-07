export interface MessageSegment {
  type: "text" | "link";
  text: string;
  href?: string;
}

const INLINE_URL_RE = /(https?:\/\/[^\s<>"'`]+)/gi;

/** Validates that a URL uses an allowed http or https scheme. */
export function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** Splits text into safe inline link tokens and plain text segments. */
export function tokenizeMessageLinks(content: string): MessageSegment[] {
  if (!content) return [];
  const segments: MessageSegment[] = [];
  let lastIndex = 0;
  INLINE_URL_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = INLINE_URL_RE.exec(content)) !== null) {
    const start = match.index;
    const rawUrl = match[0];
    if (start > lastIndex) {
      segments.push({ type: "text", text: content.slice(lastIndex, start) });
    }
    // Strip trailing sentence punctuation cleanly so "(https://x.com)." keeps "." outside link
    const cleaned = rawUrl.replace(/[.,;:!?)\]]+$/, "");
    const trailing = rawUrl.slice(cleaned.length);
    if (isSafeHttpUrl(cleaned)) {
      segments.push({ type: "link", text: cleaned, href: cleaned });
    } else {
      segments.push({ type: "text", text: cleaned });
    }
    if (trailing) {
      segments.push({ type: "text", text: trailing });
    }
    lastIndex = start + rawUrl.length;
  }

  if (lastIndex < content.length) {
    segments.push({ type: "text", text: content.slice(lastIndex) });
  }
  return segments;
}

/** Formats attachment byte sizes into human-readable B/KB/MB labels. */
export function formatAttachmentBytes(size?: number): string {
  if (!size || size <= 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
