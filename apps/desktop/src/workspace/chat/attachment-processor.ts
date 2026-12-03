import type {
  ChatAttachment,
  ChatAttachmentKind,
} from "@vrm/platform-contracts";

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "csv",
  "tsv",
  "yaml",
  "yml",
  "xml",
  "html",
  "htm",
  "css",
  "scss",
  "js",
  "mjs",
  "cjs",
  "ts",
  "mts",
  "vue",
  "py",
  "rs",
  "go",
  "java",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "sql",
  "sh",
  "ps1",
  "log",
  "ini",
  "toml",
]);

const BLOCKED_CHAT_FILE_EXTENSIONS = new Set([
  "env",
  "pem",
  "key",
  "p12",
  "pfx",
  "db",
  "sqlite",
  "sqlite3",
]);

export function isBlockedChatAttachmentName(fileName: string): boolean {
  const lower =
    (fileName || "").split(/[\\/]/).pop()?.trim().toLowerCase() || "";
  if (!lower) return true;
  if (
    lower === ".env" ||
    lower.startsWith(".env.") ||
    lower.endsWith(".env") ||
    lower.startsWith("id_rsa") ||
    lower.startsWith("id_ed25519") ||
    lower === ".npmrc" ||
    lower === ".netrc"
  ) {
    return true;
  }
  const ext = lower.includes(".") ? lower.split(".").pop() || "" : "";
  return BLOCKED_CHAT_FILE_EXTENSIONS.has(ext);
}

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp"]);
const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "ogg",
  "m4a",
  "webm",
  "flac",
  "aac",
]);

const MAX_TEXT_CHARS = 100_000;
const MAX_MEDIA_BYTES = 3 * 1024 * 1024; // 3 MB per image/audio file

export function classifyAttachmentKind(
  file: Pick<File, "name" | "type">,
): ChatAttachmentKind {
  const mime = (file.type || "").toLowerCase();
  const ext = (file.name.split(".").pop() || "").toLowerCase();

  if (mime.startsWith("image/") || IMAGE_EXTENSIONS.has(ext)) {
    return "image";
  }
  if (mime.startsWith("audio/") || AUDIO_EXTENSIONS.has(ext)) {
    return "audio";
  }
  if (
    mime.startsWith("text/") ||
    mime.includes("json") ||
    mime.includes("xml") ||
    mime.includes("javascript") ||
    mime.includes("typescript") ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return "text";
  }
  // Treat unknown/general readable documents cleanly as text fallback if small
  return "text";
}

function readAsText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () =>
      reject(reader.error || new Error("Failed to read file text"));
    reader.readAsText(file);
  });
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || "");
      const idx = raw.indexOf(",");
      resolve(idx !== -1 ? raw.slice(idx + 1) : raw);
    };
    reader.onerror = () =>
      reject(reader.error || new Error("Failed to encode file"));
    reader.readAsDataURL(file);
  });
}

/**
 * Strategy processor normalizing local dropped/picked Files into typed ChatAttachment payloads.
 */
export async function processSelectedFile(file: File): Promise<ChatAttachment> {
  if (isBlockedChatAttachmentName(file.name)) {
    throw new Error(
      `File "${file.name}" is blocked for security reasons (credentials, environment secrets, or local database files cannot be attached).`,
    );
  }
  const kind = classifyAttachmentKind(file);
  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  if (kind === "image" || kind === "audio") {
    if (file.size > MAX_MEDIA_BYTES) {
      throw new Error(
        `File "${file.name}" exceeds the ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MB media limit.`,
      );
    }
    const base64 = await readAsBase64(file);
    return {
      id,
      kind,
      name: file.name,
      mimeType: file.type || (kind === "image" ? "image/png" : "audio/mpeg"),
      sizeBytes: file.size,
      dataBase64: base64,
    };
  }

  // Text / code / document attachment
  if (file.size > MAX_MEDIA_BYTES) {
    throw new Error(
      `Text file "${file.name}" exceeds the ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MB limit.`,
    );
  }
  const rawText = await readAsText(file);
  const textContent =
    rawText.length <= MAX_TEXT_CHARS
      ? rawText
      : `${rawText.slice(0, MAX_TEXT_CHARS)}\n...[truncated]`;

  return {
    id,
    kind: "text",
    name: file.name,
    mimeType: file.type || "text/plain",
    sizeBytes: file.size,
    textContent,
  };
}
