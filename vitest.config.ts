import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";
import { resolve } from "node:path";

const JSDOM_TESTS = [
  "apps/desktop/tests/account-profile-ui.spec.ts",
  "apps/desktop/tests/agent-vision.spec.ts",
  "apps/desktop/tests/auth-3d-environment.spec.ts",
  "apps/desktop/tests/auth-ui.spec.ts",
  "apps/desktop/tests/chat-code-sandbox.spec.ts",
  "apps/desktop/tests/code-sandbox-packages.spec.ts",
  "apps/desktop/tests/companion-ui.spec.ts",
  "apps/desktop/tests/context-management.spec.ts",
  "apps/desktop/tests/conversation-manager.spec.ts",
  "apps/desktop/tests/entry-navigation.spec.ts",
  "apps/desktop/tests/fetch-resilience.spec.ts",
  "apps/desktop/tests/galaxy-ui.spec.ts",
  "apps/desktop/tests/guest-preview.spec.ts",
  "apps/desktop/tests/memory-graph-ui.spec.ts",
  "apps/desktop/tests/memory-ingest-ui.spec.ts",
  "apps/desktop/tests/menubar-notch.spec.ts",
  "apps/desktop/tests/model-manager.spec.ts",
  "apps/desktop/tests/model-usage-dashboard.spec.ts",
  "apps/desktop/tests/responsive-layout.spec.ts",
  "apps/desktop/tests/solaris-memory-and-agent-bridge.spec.ts",
  "apps/desktop/tests/solaris-simulation.spec.ts",
  "apps/desktop/tests/solaris-ui.spec.ts",
  "apps/desktop/tests/store-rollback.spec.ts",
  "apps/desktop/tests/tools-ui.spec.ts",
];

const sharedResolve = {
  alias: {
    "@": resolve(__dirname, "apps/desktop/src"),
    "@vrm/platform-contracts": resolve(
      __dirname,
      "packages/platform-contracts/src",
    ),
    "@vrm/shared": resolve(__dirname, "packages/shared/src"),
    "@vrm/app-core": resolve(__dirname, "apps/desktop/src/stores/index.ts"),
    "@vrm/ui": resolve(__dirname, "apps/desktop/src/components/index.ts"),
    "@vrm/backend": resolve(__dirname, "apps/desktop/server/index.ts"),
  },
};

export default defineConfig({
  plugins: [vue()],
  resolve: sharedResolve,
  test: {
    globals: true,
    testTimeout: 20000,
    hookTimeout: 20000,
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: [
            "apps/**/*.{test,spec}.ts",
            "packages/**/*.{test,spec}.ts",
          ],
          exclude: ["**/node_modules/**", "**/dist/**", ...JSDOM_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: "jsdom",
          environment: "jsdom",
          include: JSDOM_TESTS,
        },
      },
    ],
  },
});
