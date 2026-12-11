import fs from "node:fs";
import path from "node:path";
import type {
  DiscoveredPluginDTO,
  PluginSkillEntryDTO,
  SkillItem,
} from "@vrm/platform-contracts";

const MAX_PLUGIN_SKILL_BYTES = 1_048_576; // 1 MB safety limit
const MAX_SKILL_CONTENT_CHARS = 24_000;
const BLOCKED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
]);

export interface DiscoverPluginSkillsOptions {
  /** Override workspace root directory (useful in isolated tests). */
  workspaceRoot?: string;
  /** Additional sanctioned plugin directories to scan cleanly. */
  extraPluginDirs?: string[];
  existingSkills?: readonly SkillItem[];
}

function slugifyId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "plugin-pack";
}

function parseMarkdownSkillDocument(
  fallbackName: string,
  rawText: string,
  defaultCategory: string,
  defaultVersion: string,
): {
  name: string;
  description: string;
  category: string;
  content: string;
  version: string;
} | null {
  const trimmed = rawText.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return null;

  const meta: Record<string, string> = {};
  let body = trimmed;

  if (trimmed.startsWith("---")) {
    const endIdx = trimmed.indexOf("\n---", 3);
    if (endIdx !== -1) {
      const headerBlock = trimmed.slice(3, endIdx).trim();
      body = trimmed.slice(endIdx + 4).trim();
      for (const line of headerBlock.split(/\r?\n/)) {
        const colon = line.indexOf(":");
        if (colon <= 0) continue;
        const key = line.slice(0, colon).trim().toLowerCase();
        const val = line
          .slice(colon + 1)
          .trim()
          .replace(/^["']|["']$/g, "");
        if (key && val) meta[key] = val;
      }
    }
  }

  let name = meta.name || "";
  let cleanBody = body;
  if (!name) {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1 && h1[1]) {
      name = h1[1].trim();
      cleanBody = body.replace(/^#\s+.+\r?\n?/, "").trim();
    } else {
      name = fallbackName;
    }
  }

  const content = (cleanBody || body).trim();
  if (!content) return null;

  return {
    name: name.slice(0, 120),
    description: (meta.description || content.split(/\r?\n/)[0] || "").slice(
      0,
      240,
    ),
    category: (meta.category || defaultCategory).slice(0, 64),
    content: content.slice(0, MAX_SKILL_CONTENT_CHARS),
    version: (meta.version || defaultVersion).slice(0, 32),
  };
}

function isContainedRealPath(
  rootRealPath: string,
  candidatePath: string,
): string | null {
  try {
    const candidateReal = fs.realpathSync(candidatePath);
    const rel = path.relative(rootRealPath, candidateReal);
    if (!rel || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      return candidateReal;
    }
    return null;
  } catch {
    return null;
  }
}

function findWorkspaceRoot(startDir: string): string {
  let cursor = path.resolve(startDir);
  for (let depth = 0; depth < 4; depth += 1) {
    if (
      fs.existsSync(path.join(cursor, ".agents", "skills")) ||
      fs.existsSync(path.join(cursor, "pnpm-workspace.yaml"))
    ) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return path.resolve(startDir);
}

function collectSkillMarkdownFiles(
  rootRealPath: string,
  scanDir: string,
  maxDepth = 5,
): Array<{ fullPath: string; relativePath: string; dirName: string }> {
  const results: Array<{
    fullPath: string;
    relativePath: string;
    dirName: string;
  }> = [];

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (BLOCKED_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const contained = isContainedRealPath(rootRealPath, full);
      if (!contained) continue;

      if (entry.isDirectory()) {
        walk(contained, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase() === "skill.md") {
        const rel = path.relative(rootRealPath, contained).replace(/\\/g, "/");
        results.push({
          fullPath: contained,
          relativePath: rel,
          dirName: path.basename(path.dirname(contained)),
        });
      }
    }
  };

  walk(scanDir, 0);
  return results;
}

function findImportedSkillId(
  existingSkills: readonly SkillItem[],
  pluginId: string,
  name: string,
): string | undefined {
  const lowerName = name.trim().toLowerCase();
  const exact = existingSkills.find(
    (s) => s.pluginId === pluginId && s.name.trim().toLowerCase() === lowerName,
  );
  if (exact) return exact.id;
  return existingSkills.find((s) => s.name.trim().toLowerCase() === lowerName)
    ?.id;
}

function buildWorkspaceAgentsPlugin(
  skillsDir: string,
  existingSkills: readonly SkillItem[],
): DiscoveredPluginDTO | null {
  if (!fs.existsSync(skillsDir)) return null;
  let rootRealPath: string;
  try {
    rootRealPath = fs.realpathSync(skillsDir);
  } catch {
    return null;
  }

  const pluginId = "nerune-workspace-skills";
  const pluginName = "Nerune Workspace Skills";
  const skillFiles = collectSkillMarkdownFiles(rootRealPath, rootRealPath, 3);
  const skills: PluginSkillEntryDTO[] = [];

  for (const item of skillFiles) {
    try {
      const stat = fs.statSync(item.fullPath);
      if (stat.size > MAX_PLUGIN_SKILL_BYTES) continue;
      const raw = fs.readFileSync(item.fullPath, "utf-8");
      const parsed = parseMarkdownSkillDocument(
        item.dirName,
        raw,
        "Workspace Plugin",
        "1.0.0",
      );
      if (!parsed) continue;
      skills.push({
        pluginId,
        pluginName,
        skillKey: `${pluginId}:${slugifyId(parsed.name)}`,
        name: parsed.name,
        description: parsed.description,
        category: parsed.category,
        content: parsed.content,
        version: parsed.version,
        sourcePath: `.agents/skills/${item.relativePath}`,
        alreadyImportedSkillId: findImportedSkillId(
          existingSkills,
          pluginId,
          parsed.name,
        ),
      });
    } catch {
      // Skip unreadable entry cleanly
    }
  }

  if (skills.length === 0) return null;
  skills.sort((a, b) => a.name.localeCompare(b.name));

  return {
    pluginId,
    name: pluginName,
    version: "1.0.0",
    description:
      "Curated desktop companion and engineering workflow skills packaged in .agents/skills.",
    sourceKind: "workspace",
    skillCount: skills.length,
    skills,
  };
}

function readPluginManifest(pluginDirRealPath: string): {
  pluginId: string;
  name: string;
  version: string;
  description: string;
  category: string;
} | null {
  const candidates = [
    path.join(pluginDirRealPath, "plugin.json"),
    path.join(pluginDirRealPath, ".claude-plugin", "plugin.json"),
    path.join(pluginDirRealPath, ".antigravity-plugin", "plugin.json"),
    path.join(pluginDirRealPath, ".gemini-plugin", "plugin.json"),
  ];

  for (const manifestPath of candidates) {
    const safePath = isContainedRealPath(pluginDirRealPath, manifestPath);
    if (!safePath || !fs.existsSync(safePath)) continue;
    try {
      const stat = fs.statSync(safePath);
      if (stat.size > 262_144) continue;
      const parsed = JSON.parse(fs.readFileSync(safePath, "utf-8")) as Record<
        string,
        unknown
      >;
      const name =
        typeof parsed.displayName === "string" && parsed.displayName.trim()
          ? parsed.displayName.trim()
          : typeof parsed.name === "string" && parsed.name.trim()
            ? parsed.name.trim()
            : path.basename(pluginDirRealPath);
      const id =
        typeof parsed.id === "string" && parsed.id.trim() ? parsed.id : name;
      return {
        pluginId: slugifyId(id),
        name: name.slice(0, 120),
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
            : name.slice(0, 64),
      };
    } catch {
      return null;
    }
  }
  return null;
}

function buildCustomPluginPack(
  pluginDir: string,
  existingSkills: readonly SkillItem[],
): DiscoveredPluginDTO | null {
  if (!fs.existsSync(pluginDir)) return null;
  let rootRealPath: string;
  try {
    rootRealPath = fs.realpathSync(pluginDir);
  } catch {
    return null;
  }

  const manifest = readPluginManifest(rootRealPath) ?? {
    pluginId: slugifyId(path.basename(rootRealPath)),
    name: path.basename(rootRealPath),
    version: "1.0.0",
    description: "Installed plugin skill package",
    category: path.basename(rootRealPath),
  };

  const skillsSubdir = isContainedRealPath(
    rootRealPath,
    path.join(rootRealPath, "skills"),
  );
  const scanTarget =
    skillsSubdir && fs.existsSync(skillsSubdir) ? skillsSubdir : rootRealPath;

  const skillFiles = collectSkillMarkdownFiles(rootRealPath, scanTarget, 4);
  const skills: PluginSkillEntryDTO[] = [];

  for (const item of skillFiles) {
    try {
      const stat = fs.statSync(item.fullPath);
      if (stat.size > MAX_PLUGIN_SKILL_BYTES) continue;
      const raw = fs.readFileSync(item.fullPath, "utf-8");
      const parsed = parseMarkdownSkillDocument(
        item.dirName,
        raw,
        manifest.category,
        manifest.version,
      );
      if (!parsed) continue;
      skills.push({
        pluginId: manifest.pluginId,
        pluginName: manifest.name,
        skillKey: `${manifest.pluginId}:${slugifyId(parsed.name)}`,
        name: parsed.name,
        description: parsed.description,
        category: parsed.category,
        content: parsed.content,
        version: parsed.version,
        sourcePath: item.relativePath,
        alreadyImportedSkillId: findImportedSkillId(
          existingSkills,
          manifest.pluginId,
          parsed.name,
        ),
      });
    } catch {
      // Skip malformed skill entry safely
    }
  }

  if (skills.length === 0) return null;
  skills.sort((a, b) => a.name.localeCompare(b.name));

  return {
    pluginId: manifest.pluginId,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    sourceKind: "plugin-folder",
    skillCount: skills.length,
    skills,
  };
}

/**
 * Safely discovers available plugin packs and their read-only SKILL.md definitions
 * within sanctioned workspace/plugin roots. Never executes plugin code.
 */
export function discoverPluginSkills(
  options: DiscoverPluginSkillsOptions = {},
): DiscoveredPluginDTO[] {
  const existingSkills = options.existingSkills ?? [];
  const root = findWorkspaceRoot(options.workspaceRoot || process.cwd());
  const plugins: DiscoveredPluginDTO[] = [];
  const seenPluginIds = new Set<string>();

  const workspacePlugin = buildWorkspaceAgentsPlugin(
    path.join(root, ".agents", "skills"),
    existingSkills,
  );
  if (workspacePlugin) {
    seenPluginIds.add(workspacePlugin.pluginId);
    plugins.push(workspacePlugin);
  }

  const candidatePluginParentDirs = [
    path.join(root, "plugins"),
    ...(options.extraPluginDirs || []),
  ];

  for (const parentDir of candidatePluginParentDirs) {
    if (!fs.existsSync(parentDir)) continue;
    let parentReal: string;
    try {
      parentReal = fs.realpathSync(parentDir);
    } catch {
      continue;
    }

    // Check if parentDir itself is a plugin folder with plugin.json
    const selfManifest = readPluginManifest(parentReal);
    if (selfManifest) {
      const pack = buildCustomPluginPack(parentReal, existingSkills);
      if (pack && !seenPluginIds.has(pack.pluginId)) {
        seenPluginIds.add(pack.pluginId);
        plugins.push(pack);
      }
      continue;
    }

    // Otherwise scan child directories as individual plugin packages
    let children: fs.Dirent[] = [];
    try {
      children = fs.readdirSync(parentReal, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      if (!child.isDirectory() || BLOCKED_DIRS.has(child.name)) continue;
      const childPath = isContainedRealPath(
        parentReal,
        path.join(parentReal, child.name),
      );
      if (!childPath) continue;
      const pack = buildCustomPluginPack(childPath, existingSkills);
      if (pack && !seenPluginIds.has(pack.pluginId)) {
        seenPluginIds.add(pack.pluginId);
        plugins.push(pack);
      }
    }
  }

  return plugins;
}
