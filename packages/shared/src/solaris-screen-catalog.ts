import type { SolarisToolDefinition } from "@vrm/platform-contracts";

export const SOLARIS_SCREEN_TOOL_DEFINITIONS: readonly SolarisToolDefinition[] =
  [
    {
      id: "screen_capture",
      name: "Screen Capture",
      shortDescription:
        "Capture a single one-shot frame from a user-authorized screen or window.",
      purpose:
        "Acquires an ephemeral in-memory screenshot from a single explicit Screen Grant (never silent background recording or disk writes by default) and returns a bounded captureId handle.",
      categoryId: "screen",
      capabilities: ["one_shot_capture", "ephemeral_buffer", "ipc_grant_gate"],
      tags: ["screen", "capture", "screenshot", "window"],
      version: "1.0.0",
      sourceType: "builtin-screen",
      permissionScope: "scoped-action",
      requiresConfirmation: false,
      availability: "available",
      constraints: [
        "One-shot only; requires an active user-approved Screen Grant.",
        "Never persists screenshots to disk or logs raw image buffers.",
      ],
      inputSchema: [
        {
          key: "screenGrantId",
          label: "Authorized Screen Grant",
          type: "string",
          description:
            "Grant ID returned by Authorize Screen/Window Capture picker.",
          required: true,
          uiHint: { widget: "text" },
        },
        {
          key: "includeBase64",
          label: "Include Base64 Frame",
          type: "boolean",
          description: "Optionally include the ephemeral PNG data URL.",
          required: false,
          defaultValue: false,
          uiHint: { widget: "switch", advanced: true },
        },
      ],
      outputSchema: [
        {
          key: "captureId",
          label: "Capture Handle",
          type: "string",
          description: "Short-TTL ephemeral capture ID owned by this agent",
        },
        {
          key: "width",
          label: "Width",
          type: "number",
          description: "Captured frame width in pixels",
        },
        {
          key: "height",
          label: "Height",
          type: "number",
          description: "Captured frame height in pixels",
        },
        {
          key: "retainedOnDisk",
          label: "Persisted to Disk",
          type: "boolean",
          description: "Always false by default",
        },
      ],
      configSchema: [
        {
          key: "captureTtlSeconds",
          label: "Ephemeral Buffer TTL (s)",
          type: "number",
          description: "Auto-purge delay for in-memory captures (30–180s).",
          defaultValue: 90,
          min: 30,
          max: 180,
          step: 15,
          uiHint: { widget: "number", unit: "s" },
        },
      ],
      defaultConfig: {
        captureTtlSeconds: 90,
      },
      presets: [
        {
          id: "capture_oneshot",
          label: "One-Shot Capture",
          description:
            "Capture authorized screen source without saving to disk",
          args: { includeBase64: false },
        },
      ],
      satelliteOrbit: {
        orbitRadius: 4.5,
        inclination: 0.23,
        ascendingNode: 0.8,
        orbitalSpeed: 0.52,
        initialPhase: 0.7,
        radius: 0.42,
        colorHex: "#818cf8",
      },
    },
    {
      id: "screen_read_text",
      name: "Screen Read Text (OCR)",
      shortDescription:
        "Extract displayed text and line coordinates from an authorized screen capture.",
      purpose:
        "Runs the configured real OCR engine on a screen_capture handle or newly triggered authorized Screen Grant without persisting images or simulating text.",
      categoryId: "screen",
      capabilities: ["screen_ocr", "line_coordinates", "real_ocr"],
      tags: ["screen", "ocr", "text", "read"],
      version: "1.0.0",
      sourceType: "builtin-screen",
      permissionScope: "scoped-action",
      requiresConfirmation: false,
      availability: "available",
      constraints: [
        "Scoped to an authorized capture owned by the caller user & agent.",
      ],
      inputSchema: [
        {
          key: "captureId",
          label: "Capture Handle",
          type: "string",
          description: "Ephemeral captureId returned by screen_capture.",
          required: false,
          uiHint: { widget: "text" },
        },
        {
          key: "screenGrantId",
          label: "Screen Grant ID (Optional)",
          type: "string",
          description:
            "Authorized Screen Grant to capture fresh if captureId is omitted.",
          required: false,
          uiHint: { widget: "text" },
        },
        {
          key: "language",
          label: "OCR Language Tag",
          type: "string",
          description: "Optional language tag (e.g. en-US).",
          required: false,
          defaultValue: "en-US",
          uiHint: { widget: "text", advanced: true },
        },
      ],
      outputSchema: [
        {
          key: "engine",
          label: "OCR Backend",
          type: "string",
          description: "Active OCR backend identifier",
        },
        {
          key: "text",
          label: "Recognized Screen Text",
          type: "string",
          description: "Recognized text on the captured screen",
        },
        {
          key: "lines",
          label: "Text Bounding Boxes",
          type: "array",
          description: "Text lines with pixel coordinates",
        },
      ],
      configSchema: [
        {
          key: "defaultLanguage",
          label: "Default OCR Language",
          type: "string",
          description: "Preferred OCR language tag.",
          defaultValue: "en-US",
          uiHint: { widget: "text" },
        },
      ],
      defaultConfig: {
        defaultLanguage: "en-US",
      },
      presets: [
        {
          id: "read_latest_capture",
          label: "Read Latest Screen Capture",
          description: "Run real OCR on the agent's latest screen capture",
          args: { language: "en-US" },
        },
      ],
      satelliteOrbit: {
        orbitRadius: 5.8,
        inclination: -0.21,
        ascendingNode: 1.9,
        orbitalSpeed: 0.43,
        initialPhase: 2.0,
        radius: 0.4,
        colorHex: "#6366f1",
      },
    },
    {
      id: "screen_detect_elements",
      name: "Screen Detect Elements",
      shortDescription:
        "Locate visual regions, YOLO detections, and OCR text blocks with pixel coordinates.",
      purpose:
        "Combines OCR text region bounding boxes and ready F12 YOLO object detections (explicitly attributing each element source) on an authorized screen capture.",
      categoryId: "screen",
      capabilities: ["element_localization", "coordinates", "f12_reuse"],
      tags: ["screen", "elements", "ui", "bbox", "detect"],
      version: "1.0.0",
      sourceType: "builtin-screen",
      permissionScope: "scoped-action",
      requiresConfirmation: false,
      availability: "available",
      constraints: [
        "Every detected element records exact coordinates, confidence, and source.",
        "Read-only analysis; performs zero mouse/keyboard control.",
      ],
      inputSchema: [
        {
          key: "captureId",
          label: "Capture Handle",
          type: "string",
          description: "Ephemeral captureId returned by screen_capture.",
          required: false,
          uiHint: { widget: "text" },
        },
        {
          key: "screenGrantId",
          label: "Screen Grant ID (Optional)",
          type: "string",
          description: "Screen Grant to capture fresh if captureId omitted.",
          required: false,
          uiHint: { widget: "text" },
        },
      ],
      outputSchema: [
        {
          key: "count",
          label: "Element Count",
          type: "number",
          description: "Number of located elements",
        },
        {
          key: "elements",
          label: "Located Elements",
          type: "array",
          description: "Source, label, confidence, and x/y/width/height boxes",
        },
      ],
      configSchema: [
        {
          key: "maxElements",
          label: "Max Elements Returned",
          type: "number",
          description: "Upper limit on returned located elements.",
          defaultValue: 60,
          min: 10,
          max: 150,
          step: 10,
          uiHint: { widget: "number" },
        },
      ],
      defaultConfig: {
        maxElements: 60,
      },
      presets: [
        {
          id: "detect_screen_elements",
          label: "Detect Screen Regions",
          description: "Locate OCR text blocks and YOLO visual detections",
          args: {},
        },
      ],
      satelliteOrbit: {
        orbitRadius: 7.1,
        inclination: 0.28,
        ascendingNode: 3.1,
        orbitalSpeed: 0.34,
        initialPhase: 3.3,
        radius: 0.39,
        colorHex: "#a5b4fc",
      },
    },
    {
      id: "screen_understand",
      name: "Screen Understand",
      shortDescription:
        "Synthesize captured window content, layout zones, OCR text, and visual elements into structured state.",
      purpose:
        "Produces a structured representation of the captured screen or window (top/middle/bottom layout zones, text lines, visual objects, and subsystem readiness) without storing frame buffers.",
      categoryId: "screen",
      capabilities: [
        "layout_understanding",
        "multi_signal_synthesis",
        "f12_reuse",
      ],
      tags: ["screen", "understand", "layout", "summary"],
      version: "1.0.0",
      sourceType: "builtin-screen",
      permissionScope: "scoped-action",
      requiresConfirmation: false,
      availability: "available",
      constraints: [
        "Screen text is tagged as untrusted UI content.",
        "No remote control, mouse, or keyboard synthesis.",
      ],
      inputSchema: [
        {
          key: "captureId",
          label: "Capture Handle",
          type: "string",
          description: "Ephemeral captureId from screen_capture.",
          required: false,
          uiHint: { widget: "text" },
        },
        {
          key: "screenGrantId",
          label: "Screen Grant ID (Optional)",
          type: "string",
          description: "Screen Grant to capture fresh if captureId omitted.",
          required: false,
          uiHint: { widget: "text" },
        },
      ],
      outputSchema: [
        {
          key: "sourceName",
          label: "Captured Window/Display",
          type: "string",
          description: "Authorized display or window label",
        },
        {
          key: "layoutZones",
          label: "Spatial Layout Zones",
          type: "object",
          description: "Top, center, and bottom zone text/element clusters",
        },
        {
          key: "textSummary",
          label: "Screen Text Summary",
          type: "string",
          description: "Recognized OCR prose",
        },
        {
          key: "visualDetections",
          label: "Visual Detections",
          type: "array",
          description: "YOLO object detections if ready",
        },
      ],
      configSchema: [
        {
          key: "includeDetections",
          label: "Run F12 Object Detection",
          type: "boolean",
          description: "Include ready F12 YOLO detections when available.",
          defaultValue: true,
          uiHint: { widget: "switch" },
        },
      ],
      defaultConfig: {
        includeDetections: true,
      },
      presets: [
        {
          id: "understand_screen",
          label: "Understand Captured Screen",
          description: "Summarize layout zones, OCR text, and elements",
          args: {},
        },
      ],
      satelliteOrbit: {
        orbitRadius: 8.4,
        inclination: -0.26,
        ascendingNode: 4.3,
        orbitalSpeed: 0.25,
        initialPhase: 4.5,
        radius: 0.44,
        colorHex: "#4f46e5",
      },
    },
    {
      id: "screen_compare",
      name: "Screen Compare",
      shortDescription:
        "Compare two authorized screen captures to detect visual pixel-region and OCR text diffs.",
      purpose:
        "Computes similarity ratio, changed bounding regions across a spatial grid, and optional added/removed OCR lines between two ephemeral captures.",
      categoryId: "screen",
      capabilities: ["visual_diff", "changed_regions", "text_diff"],
      tags: ["screen", "compare", "diff", "changes"],
      version: "1.0.0",
      sourceType: "builtin-screen",
      permissionScope: "scoped-action",
      requiresConfirmation: false,
      availability: "available",
      constraints: [
        "Strictly compares two authorized captures or encoded PNG buffers owned by caller.",
      ],
      inputSchema: [
        {
          key: "captureIdA",
          label: "Baseline Capture ID",
          type: "string",
          description: "First captureId handle.",
          required: false,
          uiHint: { widget: "text" },
        },
        {
          key: "captureIdB",
          label: "Target Capture ID",
          type: "string",
          description: "Second captureId handle.",
          required: false,
          uiHint: { widget: "text" },
        },
        {
          key: "imageBase64A",
          label: "Baseline Image Base64 (Optional)",
          type: "string",
          description:
            "Optional baseline PNG/JPEG base64 if not using captureIdA.",
          required: false,
          uiHint: { widget: "text", advanced: true },
        },
        {
          key: "imageBase64B",
          label: "Target Image Base64 (Optional)",
          type: "string",
          description:
            "Optional comparison PNG/JPEG base64 if not using captureIdB.",
          required: false,
          uiHint: { widget: "text", advanced: true },
        },
      ],
      outputSchema: [
        {
          key: "similarityScore",
          label: "Similarity Score",
          type: "number",
          description: "0.0–1.0 frame similarity",
        },
        {
          key: "changedRatio",
          label: "Changed Area Ratio",
          type: "number",
          description: "Fraction of image blocks that changed",
        },
        {
          key: "changedRegions",
          label: "Changed Regions",
          type: "array",
          description: "Spatial regions where pixel delta exceeded threshold",
        },
        {
          key: "textDiff",
          label: "OCR Text Diff",
          type: "object",
          description: "Added/removed lines when OCR is available",
        },
      ],
      configSchema: [
        {
          key: "gridSize",
          label: "Comparison Grid Resolution",
          type: "number",
          description: "Number of horizontal/vertical comparison cells (4–16).",
          defaultValue: 8,
          min: 4,
          max: 16,
          step: 2,
          uiHint: { widget: "number" },
        },
      ],
      defaultConfig: {
        gridSize: 8,
      },
      presets: [
        {
          id: "compare_default",
          label: "Compare Screen Captures",
          description: "Compute visual similarity and changed regions",
          args: {},
        },
      ],
      satelliteOrbit: {
        orbitRadius: 9.7,
        inclination: 0.15,
        ascendingNode: 5.5,
        orbitalSpeed: 0.19,
        initialPhase: 5.8,
        radius: 0.38,
        colorHex: "#4338ca",
      },
    },
  ];
