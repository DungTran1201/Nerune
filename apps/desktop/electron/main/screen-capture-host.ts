import { desktopCapturer } from "electron";
import type { ScreenCaptureDriver } from "../server/tool-library/screen/screen-capture.service.js";
import { ToolLibrarySecurityError } from "../server/tool-library/security/file-access-policy.js";

/**
 * One-shot Electron desktopCapturer host adapter.
 * Captures a single still thumbnail frame ONLY for a pre-authorized sourceId,
 * without background polling, video recording, or auto-enabling user cameras.
 */
export class ElectronScreenCaptureDriver implements ScreenCaptureDriver {
  public async listAvailableSources(): Promise<
    Array<{ sourceId: string; name: string; kind: "screen" | "window" }>
  > {
    const sources = await desktopCapturer.getSources({
      types: ["screen", "window"],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    });
    return sources.map((src) => ({
      sourceId: src.id,
      name: src.name,
      kind: src.id.startsWith("screen:") ? "screen" : "window",
    }));
  }

  public async captureSource(
    sourceId: string,
    sourceKind: "screen" | "window",
  ): Promise<{
    pngBuffer: Buffer;
    width: number;
    height: number;
    sourceName: string;
  }> {
    const sources = await desktopCapturer.getSources({
      types: [sourceKind],
      thumbnailSize: { width: 1280, height: 720 },
      fetchWindowIcons: false,
    });
    const matched = sources.find((s) => s.id === sourceId);
    if (!matched) {
      throw new ToolLibrarySecurityError(
        "screen_source_unavailable",
        `Authorized ${sourceKind} source '${sourceId}' is no longer open or available.`,
        404,
      );
    }
    const size = matched.thumbnail.getSize();
    return {
      pngBuffer: matched.thumbnail.toPNG(),
      width: size.width || 1280,
      height: size.height || 720,
      sourceName: matched.name,
    };
  }
}
