export * from "./constants.js";
export * from "./notch-geometry.js";
export * from "./agent-vision.js";
export * from "./html-imports.js";
export * from "./solaris-catalog.js";
export * from "./solaris-internet-catalog.js";
export * from "./solaris-browser-catalog.js";

export function formatDate(isoString: string): string {
  try {
    return new Date(isoString).toLocaleString();
  } catch {
    return isoString;
  }
}

export function sanitizeInput(input: string): string {
  return input.trim().replace(/[<>]/g, "");
}
