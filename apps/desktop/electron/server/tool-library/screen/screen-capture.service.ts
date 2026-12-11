import crypto from "node:crypto";
import type { SolarisScreenGrantDTO } from "@vrm/platform-contracts";
import { ToolLibrarySecurityError } from "../security/file-access-policy.js";

export interface ScreenCaptureDriver {
  captureSource(
    sourceId: string,
    sourceKind: "screen" | "window",
  ): Promise<{
    pngBuffer: Buffer;
    width: number;
    height: number;
    sourceName: string;
  }>;
}

export interface StoredScreenGrant extends SolarisScreenGrantDTO {
  userId: string;
}

export interface EphemeralCaptureEntry {
  captureId: string;
  userId: string;
  agentId: string;
  sourceId: string;
  sourceName: string;
  width: number;
  height: number;
  mimeType: "image/png" | "image/jpeg";
  buffer: Buffer;
  createdAt: number;
  expiresAt: number;
}

export interface ScreenCompareResult {
  similarityScore: number;
  changedRatio: number;
  gridSize: number;
  changedRegions: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    diffIntensity: number;
  }>;
}

const MAX_CAPTURES_PER_AGENT = 5;

export function parsePngDimensions(buf: Buffer): {
  width: number;
  height: number;
} | null {
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16 & 20
  if (
    buf.byteLength >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }
  return null;
}

export function compareImageBuffersDeterministic(
  bufA: Buffer,
  bufB: Buffer,
  width: number,
  height: number,
  gridSize = 8,
): ScreenCompareResult {
  const safeGrid = Math.max(4, Math.min(16, Math.round(gridSize)));
  const totalCells = safeGrid * safeGrid;
  const maxLen = Math.max(bufA.byteLength, bufB.byteLength, totalCells);
  const step = Math.max(1, Math.floor(maxLen / totalCells));

  const cellWidth = Math.max(1, Math.floor(width / safeGrid));
  const cellHeight = Math.max(1, Math.floor(height / safeGrid));
  const changedRegions: ScreenCompareResult["changedRegions"] = [];

  for (let cell = 0; cell < totalCells; cell++) {
    const start = Math.min(maxLen - 1, cell * step);
    const end = Math.min(maxLen, start + step);
    let diffSum = 0;
    const count = Math.max(1, end - start);
    for (let i = start; i < end; i++) {
      const a = i < bufA.byteLength ? bufA[i]! : 0;
      const b = i < bufB.byteLength ? bufB[i]! : 0;
      diffSum += Math.abs(a - b);
    }
    const avgDiffNorm = Math.round((diffSum / (count * 255)) * 1000) / 1000;
    if (avgDiffNorm > 0.04) {
      const row = Math.floor(cell / safeGrid);
      const col = cell % safeGrid;
      changedRegions.push({
        x: col * cellWidth,
        y: row * cellHeight,
        width: cellWidth,
        height: cellHeight,
        diffIntensity: avgDiffNorm,
      });
    }
  }

  const changedRatio =
    Math.round((changedRegions.length / totalCells) * 1000) / 1000;
  const similarityScore = Math.max(
    0,
    Math.round((1 - changedRatio) * 1000) / 1000,
  );

  return {
    similarityScore,
    changedRatio,
    gridSize: safeGrid,
    changedRegions: changedRegions.slice(0, 64),
  };
}

export class ScreenCaptureService {
  private readonly grants = new Map<string, StoredScreenGrant>();
  private readonly captures = new Map<string, EphemeralCaptureEntry>();

  constructor(private readonly driver?: ScreenCaptureDriver) {}

  public registerGrant(input: {
    userId: string;
    sourceId: string;
    sourceName: string;
    sourceKind: "screen" | "window";
  }): StoredScreenGrant {
    const grant: StoredScreenGrant = {
      grantId: `scrg_${crypto.randomUUID()}`,
      userId: input.userId,
      sourceId: input.sourceId,
      sourceName: input.sourceName.slice(0, 120),
      sourceKind: input.sourceKind,
      createdAt: new Date().toISOString(),
    };
    this.grants.set(grant.grantId, grant);
    return grant;
  }

  public revokeGrant(userId: string, grantId: string): boolean {
    const g = this.grants.get(grantId);
    if (!g || g.userId !== userId) return false;
    return this.grants.delete(grantId);
  }

  public listGrants(userId: string): SolarisScreenGrantDTO[] {
    return Array.from(this.grants.values())
      .filter((g) => g.userId === userId)
      .map(({ userId: _u, ...dto }) => dto);
  }

  private purgeExpired(): void {
    const now = Date.now();
    for (const [id, entry] of this.captures.entries()) {
      if (entry.expiresAt <= now) {
        this.captures.delete(id);
      }
    }
  }

  public async captureOneShot(
    userId: string,
    agentId: string | undefined,
    screenGrantId: string,
    ttlSeconds = 90,
  ): Promise<EphemeralCaptureEntry> {
    this.purgeExpired();
    const grant = this.grants.get(screenGrantId);
    if (!grant) {
      throw new ToolLibrarySecurityError(
        "screen_grant_not_found",
        `Screen capture grant '${screenGrantId}' does not exist.`,
        404,
        "Authorize a screen or window source first via the desktop picker.",
      );
    }
    if (grant.userId !== userId) {
      throw new ToolLibrarySecurityError(
        "permission_denied",
        "Screen capture grant belongs to another user.",
        403,
      );
    }
    if (!this.driver) {
      throw new ToolLibrarySecurityError(
        "screen_capture_unavailable",
        "Native screen capture host is unavailable in this headless context.",
        503,
      );
    }

    const captured = await this.driver.captureSource(
      grant.sourceId,
      grant.sourceKind,
    );
    const effectiveAgent = agentId || "standalone";

    // Evict oldest capture for agent when cap reached (bounded in-memory budget)
    const owned = Array.from(this.captures.values())
      .filter((c) => c.userId === userId && c.agentId === effectiveAgent)
      .sort((a, b) => a.createdAt - b.createdAt);
    while (owned.length >= MAX_CAPTURES_PER_AGENT) {
      const oldest = owned.shift();
      if (oldest) this.captures.delete(oldest.captureId);
    }

    const clampedTtlMs = Math.max(30, Math.min(180, ttlSeconds)) * 1000;
    const now = Date.now();
    const entry: EphemeralCaptureEntry = {
      captureId: `cap_${crypto.randomUUID()}`,
      userId,
      agentId: effectiveAgent,
      sourceId: grant.sourceId,
      sourceName: captured.sourceName || grant.sourceName,
      width: captured.width,
      height: captured.height,
      mimeType: "image/png",
      buffer: captured.pngBuffer,
      createdAt: now,
      expiresAt: now + clampedTtlMs,
    };
    this.captures.set(entry.captureId, entry);
    return entry;
  }

  public getOwnedCapture(
    userId: string,
    agentId: string | undefined,
    captureId?: string,
  ): EphemeralCaptureEntry {
    this.purgeExpired();
    const effectiveAgent = agentId || "standalone";
    if (captureId) {
      const entry = this.captures.get(captureId);
      if (!entry) {
        throw new ToolLibrarySecurityError(
          "capture_not_found",
          `Screen capture '${captureId}' was not found or has expired.`,
          404,
        );
      }
      if (entry.userId !== userId || entry.agentId !== effectiveAgent) {
        throw new ToolLibrarySecurityError(
          "permission_denied",
          "Cannot access screen captures owned by another user or agent.",
          403,
        );
      }
      return entry;
    }

    const latest = Array.from(this.captures.values())
      .filter((c) => c.userId === userId && c.agentId === effectiveAgent)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (!latest) {
      throw new ToolLibrarySecurityError(
        "capture_not_found",
        "No active screen capture handle for this agent. Run screen_capture or supply screenGrantId.",
        404,
      );
    }
    return latest;
  }

  public dispose(): void {
    this.captures.clear();
  }
}
