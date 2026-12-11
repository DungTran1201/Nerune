import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount } from "@vue/test-utils";
import ToolsView from "../src/workspace/views/ToolsView.vue";
import { useAppStore } from "@vrm/app-core";

describe("F13 Solaris: Interactive 3D Tool Library UI & Workbench Flows", () => {
  enableAutoUnmount(afterEach);

  let store: ReturnType<typeof useAppStore>;

  beforeEach(() => {
    store = useAppStore();
    store.state.isAuthenticated = true;
    store.state.sessionToken = "tok_test";
    store.state.csrfToken = "csrf_test";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Solar Overview initially with Sun and System/Filesystem planets and hides all satellites", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        categories: [],
        tools: [],
        configurations: {},
        grants: [],
      }),
    } as Response);

    const wrapper = mount(ToolsView);
    await flushPromises();

    expect(wrapper.find("#solaris-breadcrumb").text()).toContain("SOLARIS");
    expect(wrapper.find("#solaris-breadcrumb").text()).toContain(
      "Solar System",
    );
    expect(wrapper.find("#solaris-planet-system").exists()).toBe(true);
    expect(wrapper.find("#solaris-planet-filesystem").exists()).toBe(true);

    // Satellites must be hidden in Solar Overview
    expect(wrapper.find("#solaris-satellite-system_info").exists()).toBe(false);
    expect(wrapper.find("#solaris-satellite-file_reader").exists()).toBe(false);
    expect(wrapper.find("#solaris-workbench-overlay").exists()).toBe(false);

    // No legacy enable/disable switches or tool creation controls
    expect(wrapper.find("[id^='tool-toggle-']").exists()).toBe(false);
  });

  it("reveals only selected planet satellites, switches planets directly, and resets on Sun click", async () => {
    const wrapper = mount(ToolsView);
    await flushPromises();

    // Select System planet
    await wrapper.find("#solaris-planet-system").trigger("click");
    expect(wrapper.find("#solaris-breadcrumb").text()).toContain("System");
    expect(wrapper.find("#solaris-satellite-system_info").exists()).toBe(true);
    expect(wrapper.find("#solaris-satellite-resource_monitor").exists()).toBe(
      true,
    );
    expect(wrapper.find("#solaris-satellite-file_reader").exists()).toBe(false);

    // Switch directly to Filesystem planet
    await wrapper.find("#solaris-planet-filesystem").trigger("click");
    expect(wrapper.find("#solaris-breadcrumb").text()).toContain("Filesystem");
    expect(wrapper.find("#solaris-satellite-system_info").exists()).toBe(false);
    expect(wrapper.find("#solaris-satellite-file_reader").exists()).toBe(true);

    // Return to Overview via Sun hub
    await wrapper.find("#solaris-fallback-sun").trigger("click");
    expect(wrapper.find("#solaris-satellite-file_reader").exists()).toBe(false);
    expect(wrapper.find("#solaris-crumb-category").exists()).toBe(false);
  });

  it("supports Ctrl+K global capability search to focus planet and open Tool Workbench", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        tool: undefined,
        configuration: {
          toolId: "file_reader",
          userId: "u1",
          values: { maxFileSizeKb: 512, allowedExtensions: ["txt", "md"] },
          schemaVersion: 1,
          updatedAt: new Date().toISOString(),
        },
        recentRuns: [],
        grants: [],
      }),
    } as Response);

    const wrapper = mount(ToolsView);
    await flushPromises();

    await wrapper.find("#solaris-search-trigger").trigger("click");
    expect(wrapper.find("#solaris-search-dialog").exists()).toBe(true);

    const input = wrapper.find("#solaris-search-input");
    await input.setValue("read txt");
    const resultBtn = wrapper.find("#solaris-search-result-file_reader");
    expect(resultBtn.exists()).toBe(true);
    await resultBtn.trigger("click");
    await flushPromises();

    // Should navigate to Filesystem, open File Reader Workbench, and keep 3D canvas mounted
    expect(wrapper.find("#solaris-canvas-container").exists()).toBe(true);
    expect(wrapper.find("#solaris-breadcrumb").text()).toContain("Filesystem");
    expect(wrapper.find("#solaris-breadcrumb").text()).toContain("File Reader");
    expect(wrapper.find("#solaris-workbench-overlay").exists()).toBe(true);
    expect(fetchSpy).toHaveBeenCalled();

    // ESC closes Workbench overlay
    await wrapper
      .find("#solaris-workbench-overlay")
      .trigger("keydown", { key: "Escape" });
    expect(wrapper.find("#solaris-workbench-overlay").exists()).toBe(false);
    expect(wrapper.find("#solaris-satellite-file_reader").exists()).toBe(true);
  });

  it("switches Workbench tabs, saves configuration, generates schema form, and executes tool test", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        const u = String(url);
        if (
          u.includes("/configurations/system_info") &&
          init?.method === "PUT"
        ) {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              configuration: {
                toolId: "system_info",
                userId: "u1",
                values: { includeHostname: false, includeGpuProbe: true },
                schemaVersion: 1,
                updatedAt: new Date().toISOString(),
              },
            }),
          } as Response;
        }
        if (u.includes("/tools/system_info/test") && init?.method === "POST") {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              success: true,
              toolId: "system_info",
              durationMs: 9,
              output: {
                os: { platform: "win32", arch: "x64", uptimeSeconds: 100 },
              },
              run: {
                id: "solrun_1",
                toolId: "system_info",
                status: "success",
                durationMs: 9,
                inputSummary: {},
                resultSummary: {},
                executedAt: new Date().toISOString(),
              },
            }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            categories: [],
            tools: [],
            configurations: {},
            grants: [],
          }),
        } as Response;
      });

    const wrapper = mount(ToolsView);
    await flushPromises();

    await wrapper.find("#solaris-planet-system").trigger("click");
    await wrapper.find("#solaris-satellite-system_info").trigger("click");
    await flushPromises();

    // Overview tab
    expect(wrapper.find("#wb-panel-overview").exists()).toBe(true);
    expect(wrapper.text()).toContain("os_inspection");

    // Configuration tab
    await wrapper.find("#wb-tab-configuration").trigger("click");
    expect(wrapper.find("#wb-panel-configuration").exists()).toBe(true);
    await wrapper.find("#wb-config-includeHostname").setValue(false);
    await wrapper.find("#wb-save-config-btn").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Configuration saved.");

    // Test Playground tab (schema-driven controls, no textarea raw JSON input)
    await wrapper.find("#wb-tab-playground").trigger("click");
    expect(wrapper.find("#wb-panel-playground").exists()).toBe(true);
    expect(wrapper.find("textarea").exists()).toBe(false);
    await wrapper.find("#wb-test-section").setValue("os");
    await wrapper.find("#wb-run-test-btn").trigger("click");
    await flushPromises();

    expect(fetchSpy).toHaveBeenCalled();
    expect(wrapper.find("#solaris-test-result").text()).toContain(
      "Execution Succeeded",
    );
    expect(wrapper.find("#solaris-test-result").text()).toContain("win32");
  });
});
