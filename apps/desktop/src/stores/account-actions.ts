import type {
  RecoveryKeyIssueResponse,
  UpdatePersonalProfileRequest,
  UserProfile,
} from "@vrm/platform-contracts";
import type { StoreActionContext } from "./store-types.js";

/** Creates profile, security sessions, recovery key, and API key vault actions. */
export function createAccountActions(
  ctx: StoreActionContext,
  logout: () => Promise<void>,
) {
  const { state, apiRequest, pushWorkspaceStateToMain } = ctx;

  async function fetchProfile() {
    try {
      const profile = await apiRequest("/api/v1/users/me");
      state.user = profile;
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  async function updateProfile(partial: UpdatePersonalProfileRequest) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      const updated = await apiRequest("/api/v1/users/me", {
        method: "PATCH",
        body: JSON.stringify(partial),
      });
      state.user = updated;
      state.authNotice = "Personal profile updated successfully";
      pushWorkspaceStateToMain({ user: state.user });
      return updated as UserProfile;
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function changeEmail(currentPassword: string, newEmail: string) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      const updated = await apiRequest("/api/v1/users/me/change-email", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newEmail }),
      });
      state.user = updated;
      pushWorkspaceStateToMain({ user: state.user });
      await fetchSecurityEvents().catch(() => undefined);
      return updated as UserProfile;
    } finally {
      state.authLoading = false;
    }
  }

  async function updatePhoneNumber(
    currentPassword: string,
    phoneNumber: string | null,
  ) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      const updated = await apiRequest("/api/v1/users/me/phone", {
        method: "POST",
        body: JSON.stringify({ currentPassword, phoneNumber }),
      });
      state.user = updated;
      pushWorkspaceStateToMain({ user: state.user });
      await fetchSecurityEvents().catch(() => undefined);
      return updated as UserProfile;
    } finally {
      state.authLoading = false;
    }
  }

  async function issueRecoveryKey(
    currentPassword: string,
  ): Promise<RecoveryKeyIssueResponse> {
    state.authLoading = true;
    try {
      const res = (await apiRequest("/api/v1/users/me/recovery-key", {
        method: "POST",
        body: JSON.stringify({ currentPassword }),
      })) as RecoveryKeyIssueResponse;
      if (state.user) {
        state.user = {
          ...state.user,
          hasRecoveryKey: true,
          recoveryKeyHint: res.recoveryKeyHint,
        };
        pushWorkspaceStateToMain({ user: state.user });
      }
      await fetchSecurityEvents().catch(() => undefined);
      return res;
    } finally {
      state.authLoading = false;
    }
  }

  async function revokeRecoveryKey(currentPassword: string) {
    state.authLoading = true;
    try {
      const updated = await apiRequest("/api/v1/users/me/recovery-key/revoke", {
        method: "POST",
        body: JSON.stringify({ currentPassword }),
      });
      state.user = updated;
      pushWorkspaceStateToMain({ user: state.user });
      await fetchSecurityEvents().catch(() => undefined);
      return updated as UserProfile;
    } finally {
      state.authLoading = false;
    }
  }

  async function fetchSecurityEvents() {
    try {
      const res = await apiRequest("/api/v1/users/me/security-events");
      state.securityEvents = res.events || [];
    } catch {
      // Keep existing events if offline or unavailable
    }
  }

  async function deleteAccount(
    currentPassword: string,
    confirmationPhrase: string,
  ) {
    const res = await apiRequest("/api/v1/users/me/delete", {
      method: "POST",
      body: JSON.stringify({ currentPassword, confirmationPhrase }),
    });
    await logout();
    return res;
  }

  async function changePassword(
    currentPassword: string,
    newPassword: string,
    revokeOthers: boolean = true,
  ) {
    state.authLoading = true;
    state.authError = null;
    try {
      await apiRequest("/api/v1/users/me/change-password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword,
          newPassword,
          revokeOtherSessions: revokeOthers,
        }),
      });
      state.authNotice = "Password changed successfully";
      await fetchProfile().catch(() => undefined);
      await fetchSecurityEvents().catch(() => undefined);
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function fetchSessions() {
    try {
      const res = await apiRequest("/api/v1/users/me/sessions");
      state.sessions = res.sessions || [];
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  async function revokeSession(sessionId: string) {
    try {
      await apiRequest(`/api/v1/users/me/sessions/${sessionId}`, {
        method: "DELETE",
      });
      await fetchSessions();
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  async function fetchSecrets() {
    try {
      const res = await apiRequest("/api/v1/users/me/secrets");
      state.secrets = res.secrets || [];
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  async function saveSecret(
    provider: "gemini" | "openai" | "anthropic",
    apiKey: string,
  ) {
    state.authLoading = true;
    state.authError = null;
    try {
      await apiRequest("/api/v1/users/me/secrets", {
        method: "POST",
        body: JSON.stringify({ provider, apiKey }),
      });
      await fetchSecrets();
      state.authNotice = "API key securely stored";
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function deleteSecret(provider: string) {
    try {
      await apiRequest(`/api/v1/users/me/secrets/${provider}`, {
        method: "DELETE",
      });
      await fetchSecrets();
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  return {
    fetchProfile,
    updateProfile,
    changeEmail,
    updatePhoneNumber,
    issueRecoveryKey,
    revokeRecoveryKey,
    fetchSecurityEvents,
    changePassword,
    deleteAccount,
    fetchSessions,
    revokeSession,
    fetchSecrets,
    saveSecret,
    deleteSecret,
  };
}
