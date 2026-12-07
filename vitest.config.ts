import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";
import { resolve } from "node:path";

const JSDOM_TESTS = [
  "apps/desktop/tests/account-profile-ui.spec.ts",
  "apps/desktop/tests/auth-3d-environment.spec.ts",
  "apps/desktop/tests/auth-ui.spec.ts",
  "apps/desktop/tests/chat-code-sandbox.spec.ts",
  "apps/desktop/tests/companion-e2e-flow.spec.ts",
  "apps/desktop/tests/companion-storage.spec.ts",
  "apps/desktop/tests/companion-ui.spec.ts",
  "apps/desktop/tests/conversation-manager.spec.ts",
  "apps/desktop/tests/document-ingestion-pipeline.spec.ts",
  "apps/desktop/tests/entry-navigation.spec.ts",
  "apps/desktop/tests/fetch-resilience.spec.ts",
  "apps/desktop/tests/guest-preview.spec.ts",
  "apps/desktop/tests/memory-graph-ui.spec.ts",
  "apps/desktop/tests/memory-ingest-ui.spec.ts",
  "apps/desktop/tests/menubar-notch.spec.ts",
  "apps/desktop/tests/model-manager.spec.ts",
  "apps/desktop/tests/neural-memory-recovery-security.spec.ts",
  "apps/desktop/tests/responsive-layout.spec.ts",
  "apps/desktop/tests/tools-ui.spec.ts",
  "apps/desktop/tests/workspace-contracts.spec.ts",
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
    testTimeout: 15000,
    hookTimeout: 15000,
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: [
            "apps/**/*.spec.ts",
            "packages/**/*.spec.ts",
            "tests/**/*.spec.ts",
          ],
          exclude: JSDOM_TESTS,
        },
      },
      {
        extends: true,
        test: {
          name: "jsdom",
          environment: "jsdom",
          environmentOptions: {
            jsdom: {
              url: "http://localhost/",
            },
          },
          setupFiles: ["apps/desktop/tests/setup-jsdom.ts"],
          include: JSDOM_TESTS,
        },
      },
    ],
  },
});
