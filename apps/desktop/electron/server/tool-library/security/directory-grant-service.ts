import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  SolarisDirectoryGrantDTO,
  SolarisGrantSelectionResult,
} from "@vrm/platform-contracts";
import {
  assertCleanRelativeSubpath,
  isBlockedDirectoryName,
  isBlockedSensitiveFileName,
  isPathContained,
  isSystemProtectedRoot,
  ToolLibrarySecurityError,
} from "./file-access-policy.js";

export interface StoredDirectoryGrant {
  grantId: string;
  kind: "directory" | "file";
  label: string;
  rootRealPath: string;
  createdAt: string;
}

export interface ResolvedGrantedTarget {
  grant: StoredDirectoryGrant;
  targetRealPath: string;
  relativePath: string;
  stat: fs.Stats;
  isSymlink: boolean;
}

export interface DirectoryGrantReader {
  listGrants(): SolarisDirectoryGrantDTO[];
  getGrant(grantId: string): StoredDirectoryGrant | null;
  revokeGrant(grantId: string): boolean;
  resolveTargetInGrant(
    grantId: string,
    relativeSubpath?: string,
  ): ResolvedGrantedTarget;
}

export class SolarisDirectoryGrantRegistry implements DirectoryGrantReader {
  private readonly grants = new Map<string, StoredDirectoryGrant>();

  public listGrants(): SolarisDirectoryGrantDTO[] {
    return Array.from(this.grants.values()).map((g) => ({
      grantId: g.grantId,
      kind: g.kind,
      label: g.label,
      createdAt: g.createdAt,
    }));
  }

  public getGrant(grantId: string): StoredDirectoryGrant | null {
    return this.grants.get(grantId) ?? null;
  }

  public revokeGrant(grantId: string): boolean {
    return this.grants.delete(grantId);
  }

  public grantDirectory(dirPath: string): SolarisGrantSelectionResult {
    try {
      if (!dirPath || dirPath.includes("\0")) {
        throw new ToolLibrarySecurityError(
          "invalid_path_syntax",
          "Invalid directory path.",
          400,
        );
      }
      const resolved = path.resolve(dirPath);
      const lstat = fs.lstatSync(resolved);
      const realPath = fs.realpathSync(resolved);
      if (
        lstat.isSymbolicLink() &&
        !isPathContained(path.dirname(resolved), realPath)
      ) {
        throw new ToolLibrarySecurityError(
          "symlink_escape",
          "Symlink directory root pointing outside its parent cannot be granted.",
          403,
        );
      }
      const stat = fs.statSync(realPath);
      if (!stat.isDirectory()) {
        throw new ToolLibrarySecurityError(
          "invalid_directory",
          "Selected path is not a readable directory.",
          400,
        );
      }
      if (
        isSystemProtectedRoot(realPath) ||
        isBlockedDirectoryName(path.basename(realPath))
      ) {
        throw new ToolLibrarySecurityError(
          "sensitive_path_blocked",
          "Protected system or credential directories cannot be granted.",
          403,
        );
      }

      const grant: StoredDirectoryGrant = {
        grantId: `solgrant_${crypto.randomUUID()}`,
        kind: "directory",
        label: path.basename(realPath) || realPath,
        rootRealPath: realPath,
        createdAt: new Date().toISOString(),
      };
      this.grants.set(grant.grantId, grant);
      return {
        canceled: false,
        grant: {
          grantId: grant.grantId,
          kind: grant.kind,
          label: grant.label,
          createdAt: grant.createdAt,
        },
      };
    } catch (err) {
      if (err instanceof ToolLibrarySecurityError) {
        return {
          canceled: false,
          errorCode: err.code,
          errorMessage: err.message,
        };
      }
      return {
        canceled: false,
        errorCode: "directory_inaccessible",
        errorMessage: "Selected directory could not be accessed.",
      };
    }
  }

  public grantFile(filePath: string): SolarisGrantSelectionResult {
    try {
      if (!filePath || filePath.includes("\0")) {
        throw new ToolLibrarySecurityError(
          "invalid_path_syntax",
          "Invalid file path.",
          400,
        );
      }
      const resolved = path.resolve(filePath);
      const lstat = fs.lstatSync(resolved);
      const realPath = fs.realpathSync(resolved);
      if (
        lstat.isSymbolicLink() &&
        !isPathContained(path.dirname(resolved), realPath)
      ) {
        throw new ToolLibrarySecurityError(
          "symlink_escape",
          "Symlink file escaping its parent directory cannot be granted.",
          403,
        );
      }
      const stat = fs.statSync(realPath);
      if (!stat.isFile()) {
        throw new ToolLibrarySecurityError(
          "not_regular_file",
          "Selected path is not a regular file.",
          400,
        );
      }
      const parentDir = path.dirname(realPath);
      if (
        isSystemProtectedRoot(parentDir) ||
        isBlockedDirectoryName(path.basename(parentDir)) ||
        isBlockedSensitiveFileName(path.basename(realPath))
      ) {
        throw new ToolLibrarySecurityError(
          "sensitive_path_blocked",
          "Protected system or sensitive files cannot be granted.",
          403,
        );
      }

      const grant: StoredDirectoryGrant = {
        grantId: `solgrant_${crypto.randomUUID()}`,
        kind: "file",
        label: path.basename(realPath),
        rootRealPath: realPath,
        createdAt: new Date().toISOString(),
      };
      this.grants.set(grant.grantId, grant);
      return {
        canceled: false,
        grant: {
          grantId: grant.grantId,
          kind: grant.kind,
          label: grant.label,
          createdAt: grant.createdAt,
        },
      };
    } catch (err) {
      if (err instanceof ToolLibrarySecurityError) {
        return {
          canceled: false,
          errorCode: err.code,
          errorMessage: err.message,
        };
      }
      return {
        canceled: false,
        errorCode: "file_inaccessible",
        errorMessage: "Selected file could not be accessed.",
      };
    }
  }

  public resolveTargetInGrant(
    grantId: string,
    relativeSubpath = "",
  ): ResolvedGrantedTarget {
    const cleanGrantId = grantId.trim();
    const grant = this.grants.get(cleanGrantId);
    if (!grant) {
      throw new ToolLibrarySecurityError(
        "path_not_granted",
        "Target path is not backed by an active native directory or file grant.",
        403,
        "Authorize a folder or file using the native picker before running this tool.",
      );
    }

    const cleanRel = assertCleanRelativeSubpath(relativeSubpath);

    if (grant.kind === "file") {
      if (cleanRel && cleanRel !== grant.label) {
        throw new ToolLibrarySecurityError(
          "path_containment_violation",
          "A single-file grant cannot traverse into sibling paths.",
          403,
        );
      }
      let lstat: fs.Stats;
      let realPath: string;
      let stat: fs.Stats;
      try {
        lstat = fs.lstatSync(grant.rootRealPath);
        realPath = fs.realpathSync(grant.rootRealPath);
        stat = fs.statSync(realPath);
      } catch {
        throw new ToolLibrarySecurityError(
          "file_inaccessible",
          "Granted file is no longer accessible on disk.",
          404,
        );
      }
      if (!isPathContained(path.dirname(grant.rootRealPath), realPath)) {
        throw new ToolLibrarySecurityError(
          "symlink_escape",
          "Symlink escape detected for granted file.",
          403,
        );
      }
      if (isBlockedSensitiveFileName(path.basename(realPath))) {
        throw new ToolLibrarySecurityError(
          "sensitive_path_blocked",
          "Sensitive file pattern is blocked by policy.",
          403,
        );
      }
      return {
        grant,
        targetRealPath: realPath,
        relativePath: grant.label,
        stat,
        isSymlink: lstat.isSymbolicLink(),
      };
    }

    const candidate = cleanRel
      ? path.resolve(grant.rootRealPath, cleanRel)
      : grant.rootRealPath;

    if (!isPathContained(grant.rootRealPath, candidate)) {
      throw new ToolLibrarySecurityError(
        "path_traversal_blocked",
        "Target path escapes the granted directory boundary.",
        403,
      );
    }

    // Verify each segment for blocked directory/file names & symlink escapes
    if (cleanRel) {
      const segments = cleanRel.split(path.sep);
      let cursor = grant.rootRealPath;
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]!;
        const isLast = i === segments.length - 1;
        cursor = path.join(cursor, seg);
        let segLstat: fs.Stats;
        let segReal: string;
        try {
          segLstat = fs.lstatSync(cursor);
          segReal = fs.realpathSync(cursor);
        } catch {
          throw new ToolLibrarySecurityError(
            "target_not_found",
            `Relative path '${cleanRel.split(path.sep).join("/")}' does not exist inside '${grant.label}'.`,
            404,
          );
        }
        if (!isPathContained(grant.rootRealPath, segReal)) {
          throw new ToolLibrarySecurityError(
            "symlink_escape",
            "Symlink target escapes the authorized root directory.",
            403,
          );
        }
        const segRealStat = fs.statSync(segReal);
        if (segRealStat.isDirectory() && isBlockedDirectoryName(seg)) {
          throw new ToolLibrarySecurityError(
            "sensitive_path_blocked",
            `Access to protected directory '${seg}' is blocked.`,
            403,
          );
        }
        if (isLast && segRealStat.isFile() && isBlockedSensitiveFileName(seg)) {
          throw new ToolLibrarySecurityError(
            "sensitive_path_blocked",
            `Access to sensitive file '${seg}' is blocked.`,
            403,
          );
        }
        if (segLstat.isSymbolicLink() && !isLast && segRealStat.isDirectory()) {
          throw new ToolLibrarySecurityError(
            "symlink_escape",
            "Symlinked directory traversal is blocked by policy.",
            403,
          );
        }
      }
    }

    let finalLstat: fs.Stats;
    let finalReal: string;
    let finalStat: fs.Stats;
    try {
      finalLstat = fs.lstatSync(candidate);
      finalReal = fs.realpathSync(candidate);
      finalStat = fs.statSync(finalReal);
    } catch {
      throw new ToolLibrarySecurityError(
        "target_not_found",
        `Target '${cleanRel || grant.label}' could not be accessed.`,
        404,
      );
    }

    if (!isPathContained(grant.rootRealPath, finalReal)) {
      throw new ToolLibrarySecurityError(
        "symlink_escape",
        "Target resolves outside the authorized root directory.",
        403,
      );
    }

    return {
      grant,
      targetRealPath: finalReal,
      relativePath: cleanRel ? cleanRel.split(path.sep).join("/") : ".",
      stat: finalStat,
      isSymlink: finalLstat.isSymbolicLink(),
    };
  }
}
