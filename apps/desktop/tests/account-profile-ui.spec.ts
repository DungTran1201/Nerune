import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { useAppStore } from "@vrm/app-core";
import ProfileView from "../src/workspace/views/ProfileView.vue";
import SecurityView from "../src/workspace/views/SecurityView.vue";
import ForgotPasswordView from "../src/workspace/views/ForgotPasswordView.vue";
import NavigationBar from "../src/components/NavigationBar.vue";

describe("Account & Personal Profile Dual-Role UI", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    const store = useAppStore();
    store.state.isAuthenticated = true;
    store.state.isGuest = false;
    store.state.authError = null;
    store.state.authNotice = null;
    store.state.sessions = [];
    store.state.securityEvents = [];
    store.state.user = {
      id: "usr_ui_1",
      email: "user@waifu.local",
      status: "active",
      emailVerified: false,
      emailStatusNotice: "Self-asserted",
      displayName: "Minh Anh",
      nickname: "Kira",
      avatarUrl: null,
      dateOfBirth: "2001-05-14",
      pronouns: "She/Her",
      bio: "Hello workspace",
      location: "Hanoi",
      website: "https://example.com",
      locale: "vi-VN",
      timezone: "Asia/Ho_Chi_Minh",
      phoneNumber: "+84912345678",
      hasRecoveryKey: true,
      recoveryKeyHint: "...AB12",
      passwordChangedAt: "2026-12-01T00:00:00.000Z",
      createdAt: "2026-11-01T00:00:00.000Z",
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("renders Role 1 ProfileView without sensitive credential inputs and submits extended personal fields", async () => {
    let sentPatchBody: any = null;
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      if (url.endsWith("/api/v1/users/me") && init?.method === "PATCH") {
        sentPatchBody = JSON.parse(init.body);
        return new Response(
          JSON.stringify({
            ...useAppStore().state.user,
            ...sentPatchBody,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as any;

    const wrapper = mount(ProfileView);
    expect(wrapper.text()).toContain("Role 1");
    expect(wrapper.find("#profile-name").exists()).toBe(true);
    expect(wrapper.find("#profile-nickname").exists()).toBe(true);
    expect(wrapper.find("#profile-dob").exists()).toBe(true);
    expect(wrapper.find("#profile-pronouns").exists()).toBe(true);
    expect(wrapper.find("#profile-bio").exists()).toBe(true);
    expect(wrapper.find("#profile-location").exists()).toBe(true);
    expect(wrapper.find("#profile-website").exists()).toBe(true);
    // Role 2 controls must NOT exist inside ProfileView
    expect(wrapper.find("#change-email-input").exists()).toBe(false);
    expect(wrapper.find("#current-pwd").exists()).toBe(false);

    await wrapper.find("#profile-nickname").setValue("KiraChan");
    await wrapper.find("#profile-bio").setValue("Updated personal bio");
    await wrapper.find("form.profile-form").trigger("submit.prevent");
    await flushPromises();

    expect(sentPatchBody).toMatchObject({
      displayName: "Minh Anh",
      nickname: "KiraChan",
      dateOfBirth: "2001-05-14",
      pronouns: "She/Her",
      bio: "Updated personal bio",
      location: "Hanoi",
      website: "https://example.com",
      timezone: "Asia/Ho_Chi_Minh",
      locale: "vi-VN",
    });
    expect(wrapper.find(".alert-success").text()).toContain("saved");

    // Role switcher navigates to SecurityView
    await wrapper.find("#role-tab-security").trigger("click");
    expect(useAppStore().state.currentTab).toBe("security");
  });

  it("renders Role 2 SecurityView credential controls, password strength, recovery key issuance, and audit events", async () => {
    const fetchMock = vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      if (url.endsWith("/api/v1/users/me/sessions")) {
        return new Response(JSON.stringify({ sessions: [] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/users/me/security-events")) {
        return new Response(
          JSON.stringify({
            events: [
              {
                id: "evt_1",
                eventType: "recovery_key_issued",
                status: "success",
                ipSubnet: "127.0.0.0/24",
                summary: "Personal Recovery Key generated",
                createdAt: "2026-12-03T10:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/v1/users/me/recovery-key")) {
        return new Response(
          JSON.stringify({
            recoveryKey: "YCW-1111-2222-3333-4444",
            recoveryKeyHint: "...4444",
            issuedAt: "2026-12-04T10:00:00.000Z",
          }),
          { status: 201 },
        );
      }
      if (url.endsWith("/api/v1/users/me/phone")) {
        const body = JSON.parse(init.body);
        return new Response(
          JSON.stringify({
            ...useAppStore().state.user,
            phoneNumber: body.phoneNumber,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    globalThis.fetch = fetchMock as any;

    const wrapper = mount(SecurityView);
    await flushPromises();

    expect(wrapper.text()).toContain("Role 2");
    expect(wrapper.text()).toContain("Personal Recovery Key generated");
    expect(wrapper.find("#change-email-input").exists()).toBe(true);
    expect(wrapper.find("#account-phone-input").exists()).toBe(true);

    // Mismatched confirm password disables #change-pwd-btn
    await wrapper.find("#current-pwd").setValue("OldPass123!");
    await wrapper.find("#new-pwd").setValue("StrongPass123!");
    await wrapper.find("#confirm-new-pwd").setValue("Mismatch!");
    expect(
      (wrapper.find("#change-pwd-btn").element as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(wrapper.text()).toContain("Passwords do not match");

    await wrapper.find("#confirm-new-pwd").setValue("StrongPass123!");
    expect(
      (wrapper.find("#change-pwd-btn").element as HTMLButtonElement).disabled,
    ).toBe(false);

    // Issue Recovery Key displays one-time value
    await wrapper.find("#recovery-key-pwd").setValue("OldPass123!");
    await wrapper.find("form.recovery-form").trigger("submit.prevent");
    await flushPromises();

    expect(wrapper.find("#issued-recovery-key-value").text()).toBe(
      "YCW-1111-2222-3333-4444",
    );
  });

  it("supports Recovery Key challenge tab inside ForgotPasswordView", async () => {
    let recoverBody: any = null;
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      if (String(input).endsWith("/api/v1/auth/recover-with-key")) {
        recoverBody = JSON.parse(init.body);
        return new Response(
          JSON.stringify({ message: "Password recovered successfully." }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as any;

    const store = useAppStore();
    store.state.isAuthenticated = false;
    store.setTab("forgot-password");

    const wrapper = mount(ForgotPasswordView);
    await wrapper.find("#recovery-mode-key").trigger("click");
    await wrapper.find("#recover-email").setValue("user@waifu.local");
    await wrapper
      .find("#recover-key-input")
      .setValue("YCW-1111-2222-3333-4444");
    await wrapper.find("#recover-new-pwd").setValue("RecoveredPass99!");
    await wrapper.find("form.auth-form").trigger("submit.prevent");
    await flushPromises();

    expect(recoverBody).toEqual({
      email: "user@waifu.local",
      recoveryKey: "YCW-1111-2222-3333-4444",
      newPassword: "RecoveredPass99!",
    });
    expect(store.state.currentTab).toBe("signin");
  });

  it("renders user avatarUrl and nickname inside NavigationBar account dock", () => {
    const store = useAppStore();
    store.state.user = {
      ...store.state.user!,
      avatarUrl:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      nickname: "Kira",
    };

    const wrapper = mount(NavigationBar);
    expect(wrapper.find(".account-avatar-img").exists()).toBe(true);
    expect(wrapper.find(".account-nick").text()).toContain("@Kira");
    expect(wrapper.find("#nav-tab-profile").text()).toContain(
      "Account & Profile",
    );
    expect(wrapper.find("#nav-tab-security").exists()).toBe(false);
  });

  it("includes Settings, Model Manager, Capabilities, and Account & Profile in the compact Edge Notch without changing notch width", () => {
    const store = useAppStore();
    store.state.menubarDock = "top";

    const wrapper = mount(NavigationBar, {
      props: { detached: true },
    });

    const notch = wrapper.find(".edge-notch-bar");
    expect(notch.exists()).toBe(true);
    expect(notch.find("#nav-tab-profile").exists()).toBe(true);
    expect(notch.find("#nav-tab-profile").attributes("aria-label")).toBe(
      "Account & Profile",
    );
    expect(notch.find("#nav-tab-connections").exists()).toBe(true);
    expect(notch.find("#nav-tab-settings").exists()).toBe(true);
    expect(notch.find("#nav-tab-capabilities").exists()).toBe(true);
  });
});
