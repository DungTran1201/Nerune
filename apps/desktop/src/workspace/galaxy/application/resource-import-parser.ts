import type {
  RuleItem,
  SkillItem,
  SkillSourceType,
} from "@vrm/platform-contracts";

export interface ParsedSkillImport {
  name: string;
  description: string;
  category: string;
  content: string;
  version: string;
  warnings: string[];
}

export interface ParsedRuleImport {
  name: string;
  content: string;
  scope: "global" | "agent";
  priority: number;
  warnings: string[];
  conflicts: string[];
}

function parseSimpleFrontmatter(raw: string): {
  meta: Record<string, string>;
  body: string;
} {
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  if (!trimmed.startsWith("---")) {
    return { meta: {}, body: trimmed };
  }
  const endIdx = trimmed.indexOf("\n---", 3);
  if (endIdx === -1) {
    return { meta: {}, body: trimmed };
  }
  const headerBlock = trimmed.slice(3, endIdx).trim();
  const body = trimmed.slice(endIdx + 4).trim();
  const meta: Record<string, string> = {};
  for (const line of headerBlock.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line
      .slice(colon + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key && val) {
      meta[key] = val;
    }
  }
  return { meta, body };
}

function stripExtension(filename: string): string {
  return filename.replace(/\.(md|markdown|txt)$/i, "").trim();
}

/**
 * Parses untrusted Markdown/Text into a Skill definition preview without executing any code.
 */
export function parseMarkdownOrTextSkill(
  filename: string,
  rawText: string,
): ParsedSkillImport {
  const warnings: string[] = [];
  const { meta, body } = parseSimpleFrontmatter(rawText);

  let name = meta.name || "";
  let cleanBody = body;
  if (!name) {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1 && h1[1]) {
      name = h1[1].trim();
      cleanBody = body.replace(/^#\s+.+\r?\n?/, "").trim();
    } else {
      name = stripExtension(filename) || "Imported Skill";
    }
  }

  const content = cleanBody || body;
  if (!content.trim()) {
    throw new Error("Skill file content cannot be empty.");
  }
  if (content.length > 24_000) {
    warnings.push("Skill content exceeds 24,000 characters and was truncated.");
  }

  return {
    name: name.slice(0, 120),
    description: (meta.description || content.split(/\r?\n/)[0] || "").slice(
      0,
      240,
    ),
    category: (meta.category || "Imported").slice(0, 64),
    content: content.slice(0, 24_000),
    version: (meta.version || "1.0.0").slice(0, 32),
    warnings,
  };
}

/**
 * Parses untrusted Markdown/Text into a Rule definition preview and checks duplicate/conflict warnings.
 */
export function parseMarkdownOrTextRule(
  filename: string,
  rawText: string,
  existingRules: readonly RuleItem[] = [],
  defaultScope: "global" | "agent" = "agent",
): ParsedRuleImport {
  const warnings: string[] = [];
  const conflicts: string[] = [];
  const { meta, body } = parseSimpleFrontmatter(rawText);

  let name = meta.name || "";
  let cleanBody = body;
  if (!name) {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1 && h1[1]) {
      name = h1[1].trim();
      cleanBody = body.replace(/^#\s+.+\r?\n?/, "").trim();
    } else {
      name = stripExtension(filename) || "Imported Rule";
    }
  }

  const content = cleanBody || body;
  if (!content.trim()) {
    throw new Error("Rule file content cannot be empty.");
  }

  const scope: "global" | "agent" =
    meta.scope?.toLowerCase() === "global"
      ? "global"
      : meta.scope?.toLowerCase() === "agent"
        ? "agent"
        : defaultScope;
  const parsedPriority = Number(meta.priority);
  const priority =
    Number.isFinite(parsedPriority) && parsedPriority >= 1
      ? Math.min(100, Math.floor(parsedPriority))
      : 5;

  const lowerName = name.toLowerCase();
  const lowerContent = content.trim().toLowerCase();
  for (const r of existingRules) {
    if (r.name.trim().toLowerCase() === lowerName) {
      conflicts.push(`Duplicate rule name already exists: "${r.name}"`);
    } else if (r.content.trim().toLowerCase() === lowerContent) {
      conflicts.push(`Identical rule statement exists under "${r.name}"`);
    }
  }

  if (content.length > 8_000) {
    warnings.push("Rule content exceeds 8,000 characters and was truncated.");
  }

  return {
    name: name.slice(0, 120),
    content: content.slice(0, 8_000),
    scope,
    priority,
    warnings,
    conflicts,
  };
}

export interface FolderSkillFileInput {
  relativePath: string;
  name: string;
  size?: number;
  content: string;
}

export interface ParsedFolderSkillEntry extends ParsedSkillImport {
  relativePath: string;
  skillKey: string;
  source: SkillSourceType;
  pluginId?: string;
  pluginName?: string;
  duplicateExistingId?: string;
}

export interface ParsedSkillFolderResult {
  mode: "plugin" | "folder";
  folderName: string;
  plugin?: {
    pluginId: string;
    pluginName: string;
    version: string;
    description: string;
  };
  items: ParsedFolderSkillEntry[];
  skipped: Array<{ path: string; reason: string }>;
}

const IGNORED_FOLDER_SEGMENT_RE =
  /(^|\/)(\.git|node_modules|dist|build|\.next|\.nuxt|\.cache|\.venv|venv|__pycache__)(\/|$)/i;

const NON_SKILL_DOC_BASENAMES = new Set([
  "readme.md",
  "changelog.md",
  "contributing.md",
  "license",
  "license.md",
  "license.txt",
]);

function slugifyIdentifier(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "imported-plugin";
}

function isPluginManifestPath(normalizedPath: string): boolean {
  const lower = normalizedPath.toLowerCase();
  const segments = lower.split("/").filter(Boolean);
  if (segments.length === 0) return false;
  const tail = segments[segments.length - 1];
  const prev = segments.length >= 2 ? segments[segments.length - 2] : "";
  if (
    tail === "plugin.json" &&
    (segments.length <= 2 ||
      prev === ".claude-plugin" ||
      prev === ".antigravity-plugin" ||
      prev === ".gemini-plugin")
  ) {
    return true;
  }
  return false;
}

/**
 * Safely parses an uploaded directory tree (Skill folder pack OR Plugin package folder)
 * into previewable Skill definitions without executing any script files.
 */
export function parseSkillFolderFiles(
  rawFiles: readonly FolderSkillFileInput[],
  existingSkills: readonly SkillItem[] = [],
  options?: { maxSkills?: number; maxFileBytes?: number },
): ParsedSkillFolderResult {
  const maxSkills = options?.maxSkills ?? 50;
  const maxFileBytes = options?.maxFileBytes ?? 1_048_576;
  const skipped: Array<{ path: string; reason: string }> = [];

  const normalizedFiles = rawFiles
    .map((f) => ({
      ...f,
      normPath: (f.relativePath || f.name || "")
        .replace(/\\/g, "/")
        .replace(/^\/+/, ""),
    }))
    .filter(
      (f) => Boolean(f.normPath) && !IGNORED_FOLDER_SEGMENT_RE.test(f.normPath),
    );

  const firstSegments = normalizedFiles
    .map((f) => f.normPath.split("/")[0] || "")
    .filter(Boolean);
  const folderName = firstSegments[0] || "Uploaded Skills";

  // 1. Detect optional Plugin Manifest JSON (read-only metadata)
  let pluginMeta:
    | {
        pluginId: string;
        pluginName: string;
        version: string;
        description: string;
        category?: string;
      }
    | undefined;

  const manifestFile = normalizedFiles.find((f) =>
    isPluginManifestPath(f.normPath),
  );
  if (manifestFile) {
    try {
      const parsed = JSON.parse(manifestFile.content) as Record<
        string,
        unknown
      >;
      const rawName =
        typeof parsed.displayName === "string" && parsed.displayName.trim()
          ? parsed.displayName.trim()
          : typeof parsed.name === "string" && parsed.name.trim()
            ? parsed.name.trim()
            : folderName;
      const rawId =
        typeof parsed.id === "string" && parsed.id.trim()
          ? parsed.id.trim()
          : rawName;
      pluginMeta = {
        pluginId: slugifyIdentifier(rawId),
        pluginName: rawName.slice(0, 120),
        version:
          typeof parsed.version === "string" && parsed.version.trim()
            ? parsed.version.trim().slice(0, 32)
            : "1.0.0",
        description:
          typeof parsed.description === "string"
            ? parsed.description.trim().slice(0, 240)
            : "",
        category:
          typeof parsed.category === "string" && parsed.category.trim()
            ? parsed.category.trim().slice(0, 64)
            : undefined,
      };
    } catch {
      skipped.push({
        path: manifestFile.normPath,
        reason: "Invalid plugin.json manifest JSON",
      });
    }
  }

  // 2. Partition into SKILL.md pack files vs plain markdown/text files
  const skillMdFiles: typeof normalizedFiles = [];
  const docFiles: typeof normalizedFiles = [];

  for (const f of normalizedFiles) {
    if (isPluginManifestPath(f.normPath)) continue;
    const base = (f.normPath.split("/").pop() || f.name).toLowerCase();
    const byteSize = f.size ?? f.content.length;
    if (byteSize > maxFileBytes) {
      skipped.push({ path: f.normPath, reason: "Exceeds 1 MB size limit" });
      continue;
    }
    if (base === "skill.md") {
      skillMdFiles.push(f);
    } else if (/\.(md|markdown|txt)$/i.test(base)) {
      if (NON_SKILL_DOC_BASENAMES.has(base)) continue;
      docFiles.push(f);
    }
  }

  // If SKILL.md packs are present, prefer structured SKILL.md entries exclusively
  const candidateFiles = skillMdFiles.length > 0 ? skillMdFiles : docFiles;

  const items: ParsedFolderSkillEntry[] = [];
  const seenNames = new Set<string>();

  for (const file of candidateFiles) {
    if (items.length >= maxSkills) {
      skipped.push({
        path: file.normPath,
        reason: `Exceeded max batch cap (${maxSkills} skills)`,
      });
      continue;
    }

    try {
      const parts = file.normPath.split("/").filter(Boolean);
      const base = parts[parts.length - 1] || file.name;
      const fallbackDirName =
        base.toLowerCase() === "skill.md" && parts.length >= 2
          ? parts[parts.length - 2]!
          : base;

      const parsed = parseMarkdownOrTextSkill(fallbackDirName, file.content);
      const normalizedKey = parsed.name.trim().toLowerCase();
      if (seenNames.has(normalizedKey)) {
        skipped.push({
          path: file.normPath,
          reason: `Duplicate skill name in folder: "${parsed.name}"`,
        });
        continue;
      }
      seenNames.add(normalizedKey);

      const category =
        parsed.category === "Imported" && pluginMeta?.pluginName
          ? pluginMeta.category || pluginMeta.pluginName
          : parsed.category;

      const existingMatch = pluginMeta
        ? existingSkills.find(
            (s) =>
              (s.pluginId === pluginMeta.pluginId &&
                s.name.trim().toLowerCase() === normalizedKey) ||
              s.name.trim().toLowerCase() === normalizedKey,
          )
        : existingSkills.find(
            (s) => s.name.trim().toLowerCase() === normalizedKey,
          );

      items.push({
        ...parsed,
        category,
        version: pluginMeta?.version || parsed.version,
        relativePath: file.normPath,
        skillKey: slugifyIdentifier(
          `${pluginMeta?.pluginId || folderName}-${parsed.name}`,
        ),
        source: pluginMeta ? "plugin" : "imported",
        pluginId: pluginMeta?.pluginId,
        pluginName: pluginMeta?.pluginName,
        duplicateExistingId: existingMatch?.id,
      });
    } catch (err) {
      skipped.push({
        path: file.normPath,
        reason: err instanceof Error ? err.message : "Invalid skill file",
      });
    }
  }

  return {
    mode: pluginMeta ? "plugin" : "folder",
    folderName: pluginMeta?.pluginName || folderName,
    plugin: pluginMeta
      ? {
          pluginId: pluginMeta.pluginId,
          pluginName: pluginMeta.pluginName,
          version: pluginMeta.version,
          description: pluginMeta.description,
        }
      : undefined,
    items,
    skipped,
  };
}
