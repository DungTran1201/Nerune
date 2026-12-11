import type { RuleItem } from "@vrm/platform-contracts";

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
