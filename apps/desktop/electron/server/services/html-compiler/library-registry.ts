/**
 * Declarative registry of supported HTML/JS/CSS/3D/Visualization libraries
 * for on-demand session compilation (Open/Closed Principle).
 */
export interface HtmlLibraryDescriptor {
  name: string;
  bareAliases?: string[];
  globalPattern?: RegExp;
  umdUrl?: string;
  esmUrl: string;
  cssUrl?: string;
  cdnSubpathBase?: string;
}

export const HTML_LIBRARY_REGISTRY: readonly HtmlLibraryDescriptor[] = [
  {
    name: "three",
    bareAliases: ["three"],
    globalPattern: /\bTHREE\s*\./,
    umdUrl: "https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js",
    esmUrl: "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
    cdnSubpathBase: "https://cdn.jsdelivr.net/npm/three@0.170.0",
  },
  {
    name: "babylonjs",
    bareAliases: ["@babylonjs/core", "babylonjs"],
    globalPattern: /\bBABYLON\s*\./,
    umdUrl: "https://cdn.jsdelivr.net/npm/babylonjs@7.39.0/babylon.js",
    esmUrl: "https://esm.sh/@babylonjs/core@7.39.0",
  },
  {
    name: "pixi.js",
    bareAliases: ["pixi.js", "pixijs"],
    globalPattern: /\bPIXI\s*\./,
    umdUrl: "https://cdn.jsdelivr.net/npm/pixi.js@8.6.6/dist/pixi.min.js",
    esmUrl: "https://esm.sh/pixi.js@8.6.6",
  },
  {
    name: "konva",
    bareAliases: ["konva"],
    globalPattern: /\bnew\s+Konva\s*\./,
    umdUrl: "https://cdn.jsdelivr.net/npm/konva@9.3.18/konva.min.js",
    esmUrl: "https://esm.sh/konva@9.3.18",
  },
  {
    name: "fabric",
    bareAliases: ["fabric"],
    globalPattern: /\bnew\s+fabric\.(?:Canvas|StaticCanvas)\b/,
    umdUrl: "https://cdn.jsdelivr.net/npm/fabric@6.5.4/dist/index.min.js",
    esmUrl: "https://esm.sh/fabric@6.5.4",
  },
  {
    name: "matter-js",
    bareAliases: ["matter-js"],
    globalPattern: /\bMatter\.(?:Engine|Render|World|Bodies)\b/,
    umdUrl: "https://cdn.jsdelivr.net/npm/matter-js@0.20.0/build/matter.min.js",
    esmUrl: "https://esm.sh/matter-js@0.20.0",
  },
  {
    name: "p5",
    bareAliases: ["p5"],
    globalPattern: /\bnew\s+p5\s*\(/,
    umdUrl: "https://cdn.jsdelivr.net/npm/p5@1.11.2/lib/p5.min.js",
    esmUrl: "https://esm.sh/p5@1.11.2",
  },
  {
    name: "chart.js",
    bareAliases: ["chart.js", "chart.js/auto"],
    globalPattern: /\bnew\s+Chart\s*\(/,
    umdUrl: "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js",
    esmUrl: "https://esm.sh/chart.js@4.4.7/auto",
  },
  {
    name: "d3",
    bareAliases: ["d3"],
    globalPattern:
      /\bd3\.(?:select|selectAll|scaleLinear|scaleOrdinal|csv|json)\b/,
    umdUrl: "https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js",
    esmUrl: "https://esm.sh/d3@7.9.0",
  },
  {
    name: "echarts",
    bareAliases: ["echarts"],
    globalPattern: /\becharts\.init\s*\(/,
    umdUrl: "https://cdn.jsdelivr.net/npm/echarts@5.6.0/dist/echarts.min.js",
    esmUrl: "https://esm.sh/echarts@5.6.0",
  },
  {
    name: "plotly.js-dist-min",
    bareAliases: ["plotly.js-dist-min", "plotly.js"],
    globalPattern: /\bPlotly\.(?:newPlot|react|plot)\s*\(/,
    umdUrl:
      "https://cdn.jsdelivr.net/npm/plotly.js-dist-min@2.35.3/plotly.min.js",
    esmUrl: "https://esm.sh/plotly.js-dist-min@2.35.3",
  },
  {
    name: "mermaid",
    bareAliases: ["mermaid"],
    globalPattern: /\bmermaid\.(?:initialize|run|render)\b/,
    umdUrl: "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js",
    esmUrl:
      "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs",
  },
  {
    name: "cytoscape",
    bareAliases: ["cytoscape"],
    globalPattern: /\bcytoscape\s*\(\s*\{/,
    umdUrl:
      "https://cdn.jsdelivr.net/npm/cytoscape@3.30.4/dist/cytoscape.min.js",
    esmUrl: "https://esm.sh/cytoscape@3.30.4",
  },
  {
    name: "gsap",
    bareAliases: ["gsap"],
    globalPattern: /\bgsap\.(?:to|from|fromTo|timeline)\s*\(/,
    umdUrl: "https://cdn.jsdelivr.net/npm/gsap@3.12.7/dist/gsap.min.js",
    esmUrl: "https://esm.sh/gsap@3.12.7",
  },
  {
    name: "animejs",
    bareAliases: ["animejs"],
    globalPattern: /\banime\s*\(\s*\{/,
    umdUrl: "https://cdn.jsdelivr.net/npm/animejs@3.2.2/lib/anime.min.js",
    esmUrl: "https://esm.sh/animejs@3.2.2",
  },
  {
    name: "canvas-confetti",
    bareAliases: ["canvas-confetti"],
    globalPattern: /\bconfetti\s*\(/,
    umdUrl:
      "https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.3/dist/confetti.browser.min.js",
    esmUrl: "https://esm.sh/canvas-confetti@1.9.3",
  },
  {
    name: "marked",
    bareAliases: ["marked"],
    globalPattern: /\bmarked\.parse\s*\(/,
    umdUrl: "https://cdn.jsdelivr.net/npm/marked@15.0.6/marked.min.js",
    esmUrl: "https://esm.sh/marked@15.0.6",
  },
  {
    name: "katex",
    bareAliases: ["katex"],
    globalPattern: /\bkatex\.(?:render|renderToString)\s*\(/,
    umdUrl: "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js",
    esmUrl: "https://esm.sh/katex@0.16.11",
    cssUrl: "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css",
  },
  {
    name: "tone",
    bareAliases: ["tone"],
    globalPattern: /\bnew\s+Tone\./,
    umdUrl: "https://cdn.jsdelivr.net/npm/tone@15.0.4/build/Tone.js",
    esmUrl: "https://esm.sh/tone@15.0.4",
  },
  {
    name: "axios",
    bareAliases: ["axios"],
    globalPattern: /\baxios\.(?:get|post|create)\b/,
    umdUrl: "https://cdn.jsdelivr.net/npm/axios@1.7.9/dist/axios.min.js",
    esmUrl: "https://esm.sh/axios@1.7.9",
  },
  {
    name: "lucide",
    bareAliases: ["lucide"],
    globalPattern: /\blucide\.createIcons\s*\(/,
    umdUrl:
      "https://cdn.jsdelivr.net/npm/lucide@0.474.0/dist/umd/lucide.min.js",
    esmUrl: "https://esm.sh/lucide@0.474.0",
  },
  {
    name: "vue",
    bareAliases: ["vue"],
    esmUrl: "https://esm.sh/vue@3.5.13/dist/vue.esm-browser.prod.js",
  },
  {
    name: "react",
    bareAliases: ["react"],
    esmUrl: "https://esm.sh/react@19.0.0",
  },
  {
    name: "react-dom",
    bareAliases: ["react-dom", "react-dom/client"],
    esmUrl: "https://esm.sh/react-dom@19.0.0/client",
  },
  {
    name: "preact",
    bareAliases: ["preact"],
    esmUrl: "https://esm.sh/preact@10.25.4",
  },
  {
    name: "cannon-es",
    bareAliases: ["cannon-es"],
    esmUrl: "https://esm.sh/cannon-es@0.20.0",
  },
];

const BARE_SPECIFIER_RE = /^[a-zA-Z@][a-zA-Z0-9._/-]{0,120}$/;

export const THREE_ADDON_ALIASES: Record<string, string> = {
  OrbitControls: "controls/OrbitControls.js",
  "OrbitControls.js": "controls/OrbitControls.js",
  TrackballControls: "controls/TrackballControls.js",
  "TrackballControls.js": "controls/TrackballControls.js",
  FlyControls: "controls/FlyControls.js",
  "FlyControls.js": "controls/FlyControls.js",
  PointerLockControls: "controls/PointerLockControls.js",
  "PointerLockControls.js": "controls/PointerLockControls.js",
  TransformControls: "controls/TransformControls.js",
  "TransformControls.js": "controls/TransformControls.js",
  GLTFLoader: "loaders/GLTFLoader.js",
  "GLTFLoader.js": "loaders/GLTFLoader.js",
  OBJLoader: "loaders/OBJLoader.js",
  "OBJLoader.js": "loaders/OBJLoader.js",
  FBXLoader: "loaders/FBXLoader.js",
  "FBXLoader.js": "loaders/FBXLoader.js",
  RGBELoader: "loaders/RGBELoader.js",
  "RGBELoader.js": "loaders/RGBELoader.js",
  FontLoader: "loaders/FontLoader.js",
  "FontLoader.js": "loaders/FontLoader.js",
  TextGeometry: "geometries/TextGeometry.js",
  "TextGeometry.js": "geometries/TextGeometry.js",
  EffectComposer: "postprocessing/EffectComposer.js",
  "EffectComposer.js": "postprocessing/EffectComposer.js",
  RenderPass: "postprocessing/RenderPass.js",
  "RenderPass.js": "postprocessing/RenderPass.js",
  UnrealBloomPass: "postprocessing/UnrealBloomPass.js",
  "UnrealBloomPass.js": "postprocessing/UnrealBloomPass.js",
  CSS2DRenderer: "renderers/CSS2DRenderer.js",
  "CSS2DRenderer.js": "renderers/CSS2DRenderer.js",
  CSS3DRenderer: "renderers/CSS3DRenderer.js",
  "CSS3DRenderer.js": "renderers/CSS3DRenderer.js",
  RoomEnvironment: "environments/RoomEnvironment.js",
  "RoomEnvironment.js": "environments/RoomEnvironment.js",
};

export function normalizeThreeAddonSubpath(subpath: string): string {
  const cleaned = subpath.replace(/^\/+/, "");
  if (THREE_ADDON_ALIASES[cleaned]) {
    return THREE_ADDON_ALIASES[cleaned]!;
  }
  const baseName = cleaned.split("/").pop() || cleaned;
  if (!cleaned.includes("/") && THREE_ADDON_ALIASES[baseName]) {
    return THREE_ADDON_ALIASES[baseName]!;
  }
  if (!/\.[a-z0-9]+$/i.test(cleaned)) {
    return `${cleaned}.js`;
  }
  return cleaned;
}

/**
 * Resolves a bare ES module specifier (e.g. "three", "three/addons/controls/OrbitControls.js",
 * "chart.js", "gsap") to an authoritative HTTPS CDN module URL.
 */
export function resolveBareSpecifierToCdnUrl(specifier: string): {
  pkgName: string;
  url: string;
} | null {
  const trimmed = specifier.trim();
  if (!trimmed || trimmed.startsWith(".") || trimmed.startsWith("/")) {
    return null;
  }

  if (trimmed === "three") {
    return {
      pkgName: "three",
      url: "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
    };
  }
  if (trimmed.startsWith("three/addons/")) {
    const sub = normalizeThreeAddonSubpath(
      trimmed.slice("three/addons/".length),
    );
    return {
      pkgName: trimmed,
      url: `https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/${sub}`,
    };
  }
  if (trimmed.startsWith("three/examples/jsm/")) {
    let sub = trimmed.slice("three/".length);
    if (!/\.[a-z0-9]+$/i.test(sub)) {
      sub = `${sub}.js`;
    }
    return {
      pkgName: trimmed,
      url: `https://cdn.jsdelivr.net/npm/three@0.170.0/${sub}`,
    };
  }

  for (const desc of HTML_LIBRARY_REGISTRY) {
    if (desc.bareAliases?.includes(trimmed)) {
      return { pkgName: desc.name, url: desc.esmUrl };
    }
  }

  // Generic safe npm bare package fallback via esm.sh
  if (BARE_SPECIFIER_RE.test(trimmed) && !trimmed.includes("..")) {
    return {
      pkgName: trimmed,
      url: `https://esm.sh/${trimmed}`,
    };
  }
  return null;
}

export function inferPkgNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    const npmIdx = parts.indexOf("npm");
    if (npmIdx !== -1 && parts[npmIdx + 1]) {
      return parts[npmIdx + 1]!;
    }
    const libsIdx = parts.indexOf("libs");
    if (libsIdx !== -1 && parts[libsIdx + 1]) {
      return parts[libsIdx + 1]!;
    }
    return parts[parts.length - 1] || parsed.hostname;
  } catch {
    return "external-asset";
  }
}
