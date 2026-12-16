import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.js";
import { resolve } from "node:path";

const JSDOM_TESTS = [
  "tests/account-profile-ui.spec.ts",
  "tests/agent-vision.spec.ts",
  "tests/auth-3d-environment.spec.ts",
  "tests/auth-ui.spec.ts",
  "tests/chat-code-sandbox.spec.ts",
  "tests/code-sandbox-packages.spec.ts",
  "tests/companion-ui.spec.ts",
  "tests/context-management.spec.ts",
  "tests/conversation-manager.spec.ts",
  "tests/entry-navigation.spec.ts",
  "tests/fetch-resilience.spec.ts",
  "tests/galaxy-ui.spec.ts",
  "tests/guest-preview.spec.ts",
  "tests/memory-graph-ui.spec.ts",
  "tests/memory-ingest-ui.spec.ts",
  "tests/menubar-notch.spec.ts",
  "tests/model-manager.spec.ts",
  "tests/model-usage-dashboard.spec.ts",
  "tests/responsive-layout.spec.ts",
  "tests/solaris-memory-and-agent-bridge.spec.ts",
  "tests/solaris-simulation.spec.ts",
  "tests/solaris-ui.spec.ts",
  "tests/store-rollback.spec.ts",
  "tests/tools-ui.spec.ts",
];

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      globals: true,
      root: resolve(__dirname),
      testTimeout: 20000,
      hookTimeout: 20000,
      projects: [
        {
          extends: true,
          test: {
            name: "desktop-node",
            environment: "node",
            include: ["tests/**/*.{test,spec}.ts"],
            exclude: JSDOM_TESTS,
          },
        },
        {
          extends: true,
          test: {
            name: "desktop-jsdom",
            environment: "jsdom",
            include: JSDOM_TESTS,
          },
        },
      ],
    },
  }),
);
