import { getPlatformAPI, isElectronEnvironment } from "./platform.js";
import type { StoreActionContext } from "./store-types.js";

/** Creates authentication, password recovery, and guest preview actions. */
export function createAuthActions(ctx: StoreActionContext) {
  const { state, apiRequest, resolveApiBaseUrl, pushWorkspaceStateToMain } =
    ctx;

  function applyAuthenticatedSession(res: any, broadcastToMain: boolean) {
    state.user = res.user;
    if (res.sessionToken) state.sessionToken = res.sessionToken;
    if (res.csrfToken) state.csrfToken = res.csrfToken;
    state.isAuthenticated = true;
    ctx.setTab("chat");
    if (broadcastToMain) {
      pushWorkspaceStateToMain({
        isAuthenticated: true,
        isGuest: false,
        user: state.user,
        currentTab: "chat",
        theme: state.settings.theme,
      });
    }
    ctx.fetchCompanionData().catch(() => undefined);
  }

  function fallbackUnauthenticatedTab() {
    state.user = null;
    state.isAuthenticated = false;
    if (
      !state.isGuest &&
      state.currentTab !== "signup" &&
      state.currentTab !== "forgot-password" &&
      state.currentTab !== "reset-password" &&
      state.currentTab !== "settings" &&
      state.currentTab !== "diagnostics"
    ) {
      state.currentTab = "signin";
    }
  }

  async function initAuth() {
    state.authLoading = true;
    try {
      await resolveApiBaseUrl();
      if (
        isElectronEnvironment() &&
        window.desktopAPI?.auth?.getStoredSession
      ) {
        const stored = await window.desktopAPI.auth.getStoredSession();
        if (stored) {
          state.user = (stored as any).user || stored;
          if ((stored as any).sessionToken) {
            state.sessionToken = (stored as any).sessionToken;
          }
          if ((stored as any).csrfToken) {
            state.csrfToken = (stored as any).csrfToken;
          }
          state.isAuthenticated = true;
          state.currentTab = "chat";
          pushWorkspaceStateToMain({
            isAuthenticated: true,
            isGuest: false,
            user: state.user,
            currentTab: "chat",
            theme: state.settings.theme,
          });
          ctx.fetchCompanionData().catch(() => undefined);
          return;
        }
      }

      const profile = await apiRequest("/api/v1/users/me");
      if (profile && profile.id) {
        state.user = profile;
        state.isAuthenticated = true;
        state.currentTab = "chat";
        ctx.fetchCompanionData().catch(() => undefined);
      } else {
        fallbackUnauthenticatedTab();
      }
    } catch {
      fallbackUnauthenticatedTab();
    } finally {
      state.authLoading = false;
      await checkGuestPreviewAvailable();
    }
  }

  async function login(emailRaw: string, passwordRaw: string) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      if (isElectronEnvironment() && window.desktopAPI?.auth?.login) {
        const res = await window.desktopAPI.auth.login({
          email: emailRaw,
          password: passwordRaw,
        });
        applyAuthenticatedSession(res, true);
        return;
      }

      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: emailRaw, password: passwordRaw }),
      });
      applyAuthenticatedSession(res, false);
    } catch (err: any) {
      state.authError = err?.message || "Invalid email or password";
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function register(
    emailRaw: string,
    passwordRaw: string,
    displayNameRaw?: string,
  ) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      if (isElectronEnvironment() && window.desktopAPI?.auth?.register) {
        const res = await window.desktopAPI.auth.register({
          email: emailRaw,
          password: passwordRaw,
          displayName: displayNameRaw,
        });
        applyAuthenticatedSession(res, true);
        return;
      }

      const res = await apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({
          email: emailRaw,
          password: passwordRaw,
          displayName: displayNameRaw,
        }),
      });
      applyAuthenticatedSession(res, false);
    } catch (err: any) {
      state.authError = err?.message || "Registration failed";
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function performLogout(
    endpoint: "/api/v1/auth/logout" | "/api/v1/auth/logout-all",
  ) {
    state.authLoading = true;
    try {
      if (isElectronEnvironment() && window.desktopAPI?.auth?.logout) {
        await window.desktopAPI.auth.logout();
      }
      await apiRequest(endpoint, { method: "POST" }).catch(() => undefined);
    } finally {
      state.user = null;
      state.sessionToken = null;
      state.csrfToken = null;
      state.isAuthenticated = false;
      state.isGuest = false;
      state.sessions = [];
      state.securityEvents = [];
      state.secrets = [];
      state.memoryOverview = null;
      state.memoryTopics = [];
      state.selectedClaimDetail = null;
      state.memoryLearningLog = null;
      state.memoryObservatoryGraph = null;
      state.memoryTrash = [];
      state.authLoading = false;
      ctx.setTab("signin");
      pushWorkspaceStateToMain({
        isAuthenticated: false,
        isGuest: false,
        user: null,
        currentTab: "signin",
      });
    }
  }

  function logout() {
    return performLogout("/api/v1/auth/logout");
  }

  function logoutAll() {
    return performLogout("/api/v1/auth/logout-all");
  }

  async function forgotPassword(
    email: string,
    phoneNumber?: string,
  ): Promise<string> {
    state.authLoading = true;
    state.authError = null;
    try {
      const res = await apiRequest("/api/v1/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({
          email,
          ...(phoneNumber?.trim() ? { phoneNumber: phoneNumber.trim() } : {}),
        }),
      });
      state.authNotice = res.message;
      return res.message;
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function resetPassword(token: string, newPassword: string) {
    state.authLoading = true;
    state.authError = null;
    try {
      const res = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, newPassword }),
      });
      ctx.setTab("signin");
      state.authNotice = res.message;
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function recoverWithKey(
    email: string,
    recoveryKey: string,
    newPassword: string,
  ): Promise<string> {
    state.authLoading = true;
    state.authError = null;
    try {
      const res = await apiRequest("/api/v1/auth/recover-with-key", {
        method: "POST",
        body: JSON.stringify({ email, recoveryKey, newPassword }),
      });
      ctx.setTab("signin");
      state.authNotice = res.message;
      return res.message;
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function checkGuestPreviewAvailable(): Promise<boolean> {
    try {
      const api = getPlatformAPI();
      if (typeof api.isGuestPreviewAvailable === "function") {
        const available = await api.isGuestPreviewAvailable();
        state.isGuestPreviewAvailable = !!available;
        return state.isGuestPreviewAvailable;
      }
      state.isGuestPreviewAvailable = false;
      return false;
    } catch {
      state.isGuestPreviewAvailable = false;
      return false;
    }
  }

  async function enterGuestPreview() {
    state.isGuest = true;
    state.isAuthenticated = false;
    state.user = null;
    ctx.setTab("avatar");
    pushWorkspaceStateToMain({
      isAuthenticated: false,
      isGuest: true,
      user: null,
      currentTab: "avatar",
      theme: state.settings.theme,
    });
    await ctx.showStage();
    if (!state.avatarConfig.avatarPath) {
      await ctx.loadSampleVrm();
    }
  }

  function exitGuestPreview() {
    state.isGuest = false;
    ctx.setTab("signin");
    pushWorkspaceStateToMain({
      isAuthenticated: false,
      isGuest: false,
      user: null,
      currentTab: "signin",
    });
  }

  return {
    initAuth,
    login,
    register,
    logout,
    logoutAll,
    forgotPassword,
    resetPassword,
    recoverWithKey,
    checkGuestPreviewAvailable,
    enterGuestPreview,
    exitGuestPreview,
  };
}
