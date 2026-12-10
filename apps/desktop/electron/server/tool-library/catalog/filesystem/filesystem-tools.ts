import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SOLARIS_FILESYSTEM_TOOL_DEFINITIONS } from "@vrm/shared";
import type { SolarisToolRegistration } from "../../infrastructure/tool-definition-registry.js";
import {
  containsBinaryBytes,
  getLowerExtension,
  isAllowedReadableExtension,
  isBlockedDirectoryName,
  isBlockedSensitiveFileName,
  isPathContained,
  ToolLibrarySecurityError,
} from "../../security/file-access-policy.js";

const fsDefById = new Map(
  SOLARIS_FILESYSTEM_TOOL_DEFINITIONS.map((d) => [d.id, d]),
);
const DIRECTORY_EXPLORER_DEF = fsDefById.get("directory_explorer")!;
const FILE_SEARCH_DEF = fsDefById.get("file_search")!;
const FILE_METADATA_DEF = fsDefById.get("file_metadata")!;
const FILE_READER_DEF = fsDefById.get("file_reader")!;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SOLARIS_FILESYSTEM_TOOLS: SolarisToolRegistration[] = [
  {
    definition: DIRECTORY_EXPLORER_DEF,
    handler: async (args, config, context) => {
      const grantId = String(args.grantId || "");
      const relativePath =
        typeof args.relativePath === "string" ? args.relativePath : "";
      const depthCeiling =
        typeof config.maxDepthCeiling === "number"
          ? Math.max(1, Math.min(4, Math.floor(config.maxDepthCeiling)))
          : 3;
      const entriesCeiling =
        typeof config.maxEntriesCeiling === "number"
          ? Math.max(1, Math.min(200, Math.floor(config.maxEntriesCeiling)))
          : 120;

      const maxDepth = Math.max(
        1,
        Math.min(
          depthCeiling,
          typeof args.maxDepth === "number" ? Math.floor(args.maxDepth) : 2,
        ),
      );
      const maxEntries = Math.max(
        1,
        Math.min(
          entriesCeiling,
          typeof args.maxEntries === "number"
            ? Math.floor(args.maxEntries)
            : 80,
        ),
      );

      const resolved = context.grantReader.resolveTargetInGrant(
        grantId,
        relativePath,
      );
      if (!resolved.stat.isDirectory()) {
        throw new ToolLibrarySecurityError(
          "not_a_directory",
          "Target path is not a directory.",
          400,
        );
      }

      const entries: Array<{
        relativePath: string;
        name: string;
        kind: "file" | "directory";
        sizeBytes: number;
        modifiedAt: string;
      }> = [];
      let truncated = false;
      let skippedSensitive = 0;

      const walk = (dirReal: string, relPrefix: string, depth: number) => {
        if (depth > maxDepth || entries.length >= maxEntries) return;
        let dirents: fs.Dirent[];
        try {
          dirents = fs.readdirSync(dirReal, { withFileTypes: true });
        } catch {
          return;
        }
        dirents.sort((a, b) => a.name.localeCompare(b.name));

        for (const d of dirents) {
          if (entries.length >= maxEntries) {
            truncated = true;
            return;
          }
          const full = path.join(dirReal, d.name);
          let lstat: fs.Stats;
          let real: string;
          try {
            lstat = fs.lstatSync(full);
            real = fs.realpathSync(full);
          } catch {
            continue;
          }
          if (!isPathContained(resolved.grant.rootRealPath, real)) {
            skippedSensitive += 1;
            continue;
          }
          const stat = fs.statSync(real);
          const itemRel = relPrefix ? `${relPrefix}/${d.name}` : d.name;

          if (stat.isDirectory()) {
            if (isBlockedDirectoryName(d.name) || lstat.isSymbolicLink()) {
              skippedSensitive += 1;
              continue;
            }
            entries.push({
              relativePath: itemRel,
              name: d.name,
              kind: "directory",
              sizeBytes: 0,
              modifiedAt: stat.mtime.toISOString(),
            });
            walk(real, itemRel, depth + 1);
          } else if (stat.isFile()) {
            if (isBlockedSensitiveFileName(d.name)) {
              skippedSensitive += 1;
              continue;
            }
            entries.push({
              relativePath: itemRel,
              name: d.name,
              kind: "file",
              sizeBytes: stat.size,
              modifiedAt: stat.mtime.toISOString(),
            });
          }
        }
      };

      walk(
        resolved.targetRealPath,
        resolved.relativePath === "." ? "" : resolved.relativePath,
        1,
      );

      return {
        rootLabel: resolved.grant.label,
        baseRelativePath: resolved.relativePath,
        entryCount: entries.length,
        skippedSensitive,
        truncated,
        entries,
      };
    },
  },
  {
    definition: FILE_SEARCH_DEF,
    handler: async (args, config, context) => {
      const grantId = String(args.grantId || "");
      const query =
        typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
      const contentQuery =
        typeof args.contentQuery === "string"
          ? args.contentQuery.trim().toLowerCase()
          : "";
      const extensions = Array.isArray(args.extensions)
        ? new Set(
            args.extensions
              .map((e) => String(e).trim().toLowerCase().replace(/^\./, ""))
              .filter(Boolean),
          )
        : new Set<string>();
      const maxResults = Math.max(
        1,
        Math.min(
          100,
          typeof args.maxResults === "number"
            ? Math.floor(args.maxResults)
            : 30,
        ),
      );
      const maxDepth =
        typeof config.maxDepth === "number"
          ? Math.max(1, Math.min(5, Math.floor(config.maxDepth)))
          : 4;
      const maxFileSizeBytes =
        (typeof config.maxFileSizeKb === "number"
          ? Math.max(16, Math.min(1024, config.maxFileSizeKb))
          : 256) * 1024;

      const resolved = context.grantReader.resolveTargetInGrant(grantId, "");
      if (!resolved.stat.isDirectory()) {
        throw new ToolLibrarySecurityError(
          "not_a_directory",
          "file_search requires a directory grant.",
          400,
        );
      }

      const matches: Array<{
        relativePath: string;
        sizeBytes: number;
        modifiedAt: string;
        preview?: string;
      }> = [];
      let scannedFiles = 0;

      const walk = (dirReal: string, relPrefix: string, depth: number) => {
        if (depth > maxDepth || matches.length >= maxResults) return;
        let dirents: fs.Dirent[];
        try {
          dirents = fs.readdirSync(dirReal, { withFileTypes: true });
        } catch {
          return;
        }
        dirents.sort((a, b) => a.name.localeCompare(b.name));

        for (const d of dirents) {
          if (matches.length >= maxResults) return;
          const full = path.join(dirReal, d.name);
          let lstat: fs.Stats;
          let real: string;
          try {
            lstat = fs.lstatSync(full);
            real = fs.realpathSync(full);
          } catch {
            continue;
          }
          if (!isPathContained(resolved.grant.rootRealPath, real)) continue;
          const stat = fs.statSync(real);
          const itemRel = relPrefix ? `${relPrefix}/${d.name}` : d.name;

          if (stat.isDirectory()) {
            if (isBlockedDirectoryName(d.name) || lstat.isSymbolicLink())
              continue;
            walk(real, itemRel, depth + 1);
            continue;
          }
          if (!stat.isFile() || isBlockedSensitiveFileName(d.name)) continue;

          const ext = getLowerExtension(d.name);
          if (extensions.size > 0 && !extensions.has(ext)) continue;

          scannedFiles += 1;
          if (query && !itemRel.toLowerCase().includes(query)) continue;

          let preview: string | undefined;
          if (contentQuery) {
            if (
              !isAllowedReadableExtension(d.name) ||
              stat.size > maxFileSizeBytes
            ) {
              continue;
            }
            const buf = fs.readFileSync(real);
            if (containsBinaryBytes(buf)) continue;
            const text = buf.toString("utf8");
            const lines = text.split(/\r?\n/);
            const hitIdx = lines.findIndex((l) =>
              l.toLowerCase().includes(contentQuery),
            );
            if (hitIdx === -1) continue;
            preview = `L${hitIdx + 1}: ${lines[hitIdx]!.trim().slice(0, 140)}`;
          }

          matches.push({
            relativePath: itemRel,
            sizeBytes: stat.size,
            modifiedAt: stat.mtime.toISOString(),
            ...(preview ? { preview } : {}),
          });
        }
      };

      walk(resolved.targetRealPath, "", 1);

      return {
        rootLabel: resolved.grant.label,
        scannedFiles,
        matchCount: matches.length,
        matches,
      };
    },
  },
  {
    definition: FILE_METADATA_DEF,
    handler: async (args, config, context) => {
      const grantId = String(args.grantId || "");
      const relativePath =
        typeof args.relativePath === "string" ? args.relativePath : "";
      const includeSha256 = args.includeSha256 !== false;
      const maxHashBytes =
        (typeof config.maxHashSizeKb === "number"
          ? Math.max(64, Math.min(8192, config.maxHashSizeKb))
          : 2048) * 1024;

      const resolved = context.grantReader.resolveTargetInGrant(
        grantId,
        relativePath,
      );
      const isFile = resolved.stat.isFile();
      const name = path.basename(resolved.targetRealPath);
      const ext = isFile ? getLowerExtension(name) : "";

      let sha256: string | null = null;
      let hashNote: string | undefined;
      if (includeSha256 && isFile) {
        if (resolved.stat.size <= maxHashBytes) {
          const data = fs.readFileSync(resolved.targetRealPath);
          sha256 = crypto.createHash("sha256").update(data).digest("hex");
        } else {
          hashNote = `Skipped SHA-256 (exceeds configured ${Math.round(maxHashBytes / 1024)} KB limit)`;
        }
      }

      return {
        name,
        relativePath: resolved.relativePath,
        kind: isFile ? "file" : "directory",
        extension: ext || null,
        sizeBytes: resolved.stat.size,
        humanSize: formatBytes(resolved.stat.size),
        isSymlink: resolved.isSymlink,
        createdAt: resolved.stat.birthtime.toISOString(),
        modifiedAt: resolved.stat.mtime.toISOString(),
        sha256,
        ...(hashNote ? { hashNote } : {}),
      };
    },
  },
  {
    definition: FILE_READER_DEF,
    handler: async (args, config, context) => {
      const grantId = String(args.grantId || "");
      const relativePath =
        typeof args.relativePath === "string" ? args.relativePath : "";
      const startLine = Math.max(
        1,
        typeof args.startLine === "number" ? Math.floor(args.startLine) : 1,
      );
      const maxLines = Math.max(
        1,
        Math.min(
          400,
          typeof args.maxLines === "number" ? Math.floor(args.maxLines) : 120,
        ),
      );
      const maxFileSizeBytes =
        (typeof config.maxFileSizeKb === "number"
          ? Math.max(16, Math.min(2048, config.maxFileSizeKb))
          : 512) * 1024;
      const configuredExts = Array.isArray(config.allowedExtensions)
        ? config.allowedExtensions.map((e) => String(e))
        : undefined;

      const resolved = context.grantReader.resolveTargetInGrant(
        grantId,
        relativePath,
      );
      if (!resolved.stat.isFile()) {
        throw new ToolLibrarySecurityError(
          "not_regular_file",
          "Target path is a directory, not a readable file.",
          400,
          "Provide a relative file path inside the granted directory.",
        );
      }

      const fileName = path.basename(resolved.targetRealPath);
      const ext = getLowerExtension(fileName);
      if (!isAllowedReadableExtension(fileName, configuredExts)) {
        throw new ToolLibrarySecurityError(
          "unsupported_extension",
          `File extension '.${ext || "none"}' is not in the approved text allowlist.`,
          400,
          "Only UTF-8 text and structured formats (e.g. .txt, .md, .json, .csv, .yaml) can be read.",
        );
      }

      if (resolved.stat.size > maxFileSizeBytes) {
        throw new ToolLibrarySecurityError(
          "file_size_limit_exceeded",
          `File size (${formatBytes(resolved.stat.size)}) exceeds the configured limit of ${Math.round(maxFileSizeBytes / 1024)} KB.`,
          413,
        );
      }

      const buffer = fs.readFileSync(resolved.targetRealPath);
      if (containsBinaryBytes(buffer)) {
        throw new ToolLibrarySecurityError(
          "binary_file_blocked",
          "Binary or non-text file content cannot be read by file_reader.",
          400,
        );
      }

      const text = buffer.toString("utf8");
      const allLines = text.split(/\r?\n/);
      const zeroIdx = startLine - 1;
      const slice = allLines.slice(zeroIdx, zeroIdx + maxLines);
      const truncated = zeroIdx + maxLines < allLines.length;

      return {
        relativePath: resolved.relativePath,
        fileName,
        extension: ext,
        sizeBytes: resolved.stat.size,
        totalLines: allLines.length,
        startLine,
        returnedLines: slice.length,
        truncated,
        content: slice.join("\n"),
      };
    },
  },
];
