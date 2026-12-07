<script setup lang="ts">
import { ref, onMounted, computed, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import { PASSWORD_POLICY } from "@vrm/shared";
import AppIcon from "../../components/AppIcon.vue";

const store = useAppStore();

// --- Role 2A: Email & Phone Credential Management ---
const newEmail = ref(store.state.user?.email || "");
const emailCurrentPassword = ref("");
const isUpdatingEmail = ref(false);
const emailNotice = ref<string | null>(null);
const emailError = ref<string | null>(null);

const phoneNumber = ref(store.state.user?.phoneNumber || "");
const phoneCurrentPassword = ref("");
const isUpdatingPhone = ref(false);
const phoneNotice = ref<string | null>(null);
const phoneError = ref<string | null>(null);

// --- Role 2B: Password Security & Strength ---
const currentPassword = ref("");
const newPassword = ref("");
const confirmNewPassword = ref("");
const showCurrentPwd = ref(false);
const showNewPwd = ref(false);
const revokeOthers = ref(true);
const isChangingPassword = ref(false);
const passwordNotice = ref<string | null>(null);
const passwordError = ref<string | null>(null);

// --- Role 2C: Offline Recovery Key ---
const recoveryKeyPassword = ref("");
const issuedRecoveryKey = ref<string | null>(null);
const recoveryCopied = ref(false);
const isUpdatingRecoveryKey = ref(false);
const recoveryNotice = ref<string | null>(null);
const recoveryError = ref<string | null>(null);

// --- Role 2D: Danger Zone ---
const deletePassword = ref("");
const confirmPhrase = ref("");
const isDeleting = ref(false);
const deleteError = ref<string | null>(null);

watch(
  () => store.state.user,
  (u) => {
    if (u) {
      if (!newEmail.value) newEmail.value = u.email;
      phoneNumber.value = u.phoneNumber || "";
    }
  },
  { immediate: true },
);

const isNewPasswordValid = computed(
  () =>
    newPassword.value.length >= PASSWORD_POLICY.minLength &&
    newPassword.value.length <= PASSWORD_POLICY.maxLength,
);

const doPasswordsMatch = computed(
  () =>
    confirmNewPassword.value.length === 0 ||
    confirmNewPassword.value === newPassword.value,
);

const passwordStrength = computed(() => {
  const pwd = newPassword.value;
  if (!pwd) return { score: 0, label: "Enter password", tone: "muted" };
  let score = 0;
  if (pwd.length >= 8) score += 1;
  if (pwd.length >= 12) score += 1;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
  if (/\d/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)) score += 1;

  if (pwd.length < PASSWORD_POLICY.minLength) {
    return { score: 1, label: "Too short (min 8)", tone: "danger" };
  }
  if (score <= 2) return { score: 2, label: "Fair", tone: "warning" };
  if (score === 3) return { score: 3, label: "Strong", tone: "info" };
  return { score: 4, label: "Very Strong", tone: "success" };
});

const securityPosture = computed(() => {
  let score = 1; // Base scrypt-hashed account
  if (store.state.user?.phoneNumber) score += 1;
  if (store.state.user?.hasRecoveryKey) score += 1;
  if (store.state.sessions.length <= 2) score += 1;
  return {
    score,
    max: 4,
    label: score >= 4 ? "Hardened" : score >= 3 ? "Protected" : "Standard",
  };
});

const maskedPhoneDisplay = computed(() => {
  const p = store.state.user?.phoneNumber;
  if (!p) return "Not configured";
  if (p.length <= 4) return p;
  return `${"*".repeat(Math.max(3, p.length - 4))}${p.slice(-4)}`;
});

onMounted(async () => {
  await Promise.all([store.fetchSessions(), store.fetchSecurityEvents()]);
});

async function handleEmailChange() {
  emailError.value = null;
  emailNotice.value = null;
  if (!newEmail.value.trim() || !emailCurrentPassword.value) {
    emailError.value =
      "Both the new email address and current password are required.";
    return;
  }
  isUpdatingEmail.value = true;
  try {
    const updated = await store.changeEmail(
      emailCurrentPassword.value,
      newEmail.value.trim(),
    );
    newEmail.value = updated.email;
    emailCurrentPassword.value = "";
    emailNotice.value = "Account email identifier updated.";
  } catch (err: any) {
    emailError.value = err?.message || "Failed to update email.";
  } finally {
    isUpdatingEmail.value = false;
  }
}

async function handlePhoneUpdate() {
  phoneError.value = null;
  phoneNotice.value = null;
  if (!phoneNumber.value.trim()) {
    phoneError.value = "Enter a phone number or click Remove Phone Number.";
    return;
  }
  if (!phoneCurrentPassword.value) {
    phoneError.value = "Current password is required to update phone number.";
    return;
  }
  isUpdatingPhone.value = true;
  try {
    const updated = await store.updatePhoneNumber(
      phoneCurrentPassword.value,
      phoneNumber.value.trim(),
    );
    phoneNumber.value = updated.phoneNumber || "";
    phoneCurrentPassword.value = "";
    phoneNotice.value = "Recovery phone number saved.";
  } catch (err: any) {
    phoneError.value = err?.message || "Failed to update phone number.";
  } finally {
    isUpdatingPhone.value = false;
  }
}

async function handlePhoneRemove() {
  phoneError.value = null;
  phoneNotice.value = null;
  if (!phoneCurrentPassword.value) {
    phoneError.value = "Enter your current password to remove phone number.";
    return;
  }
  isUpdatingPhone.value = true;
  try {
    await store.updatePhoneNumber(phoneCurrentPassword.value, null);
    phoneNumber.value = "";
    phoneCurrentPassword.value = "";
    phoneNotice.value = "Recovery phone number removed.";
  } catch (err: any) {
    phoneError.value = err?.message || "Failed to remove phone number.";
  } finally {
    isUpdatingPhone.value = false;
  }
}

async function handlePasswordChange() {
  if (!currentPassword.value || !newPassword.value) {
    passwordError.value = "Please complete all password fields.";
    return;
  }
  if (newPassword.value.length < PASSWORD_POLICY.minLength) {
    passwordError.value = "New password must be at least 8 characters long.";
    return;
  }
  if (newPassword.value.length > PASSWORD_POLICY.maxLength) {
    passwordError.value = "New password must not exceed 128 characters.";
    return;
  }
  if (
    confirmNewPassword.value &&
    confirmNewPassword.value !== newPassword.value
  ) {
    passwordError.value = "New password confirmation does not match.";
    return;
  }

  passwordError.value = null;
  passwordNotice.value = null;
  isChangingPassword.value = true;
  try {
    await store.changePassword(
      currentPassword.value,
      newPassword.value,
      revokeOthers.value,
    );
    passwordNotice.value = "Password updated successfully.";
    currentPassword.value = "";
    newPassword.value = "";
    confirmNewPassword.value = "";
    await store.fetchSessions();
  } catch (err: any) {
    passwordError.value = err?.message || "Failed to update password.";
  } finally {
    isChangingPassword.value = false;
  }
}

async function handleIssueRecoveryKey() {
  recoveryError.value = null;
  recoveryNotice.value = null;
  recoveryCopied.value = false;
  if (!recoveryKeyPassword.value) {
    recoveryError.value =
      "Current password is required to generate a Recovery Key.";
    return;
  }
  isUpdatingRecoveryKey.value = true;
  try {
    const res = await store.issueRecoveryKey(recoveryKeyPassword.value);
    issuedRecoveryKey.value = res.recoveryKey;
    recoveryKeyPassword.value = "";
    recoveryNotice.value =
      "New Recovery Key issued. Save it offline now — it will not be shown again.";
  } catch (err: any) {
    recoveryError.value = err?.message || "Failed to generate Recovery Key.";
  } finally {
    isUpdatingRecoveryKey.value = false;
  }
}

async function handleRevokeRecoveryKey() {
  recoveryError.value = null;
  recoveryNotice.value = null;
  if (!recoveryKeyPassword.value) {
    recoveryError.value =
      "Enter your current password to revoke the existing Recovery Key.";
    return;
  }
  isUpdatingRecoveryKey.value = true;
  try {
    await store.revokeRecoveryKey(recoveryKeyPassword.value);
    issuedRecoveryKey.value = null;
    recoveryKeyPassword.value = "";
    recoveryNotice.value = "Recovery Key revoked.";
  } catch (err: any) {
    recoveryError.value = err?.message || "Failed to revoke Recovery Key.";
  } finally {
    isUpdatingRecoveryKey.value = false;
  }
}

async function copyRecoveryKey() {
  if (!issuedRecoveryKey.value) return;
  try {
    await navigator.clipboard?.writeText(issuedRecoveryKey.value);
    recoveryCopied.value = true;
  } catch {
    recoveryCopied.value = false;
  }
}

async function handleRevokeSession(sessionId: string) {
  await store.revokeSession(sessionId);
}

async function handleLogoutAll() {
  if (confirm("Are you sure you want to log out of all active devices?")) {
    await store.logoutAll();
  }
}

async function handleDeleteAccount() {
  if (confirmPhrase.value !== "DELETE MY ACCOUNT") {
    deleteError.value = 'Please type "DELETE MY ACCOUNT" exactly to confirm';
    return;
  }
  if (!deletePassword.value) {
    deleteError.value = "Current password is required to delete account";
    return;
  }

  isDeleting.value = true;
  deleteError.value = null;
  try {
    await store.deleteAccount(deletePassword.value, confirmPhrase.value);
  } catch (err: any) {
    deleteError.value = err?.message || "Account deletion failed";
  } finally {
    isDeleting.value = false;
  }
}
</script>

<template>
  <div class="security-view">
    <div class="security-container">
      <!-- Role Switcher Banner -->
      <div class="role-header-bar">
        <div class="security-header">
          <div class="role-badge-row">
            <span class="role-pill role-pill-security">
              <AppIcon name="security" size="13" />
              <span>Role 2 · Account &amp; Security</span>
            </span>
            <span class="posture-chip">
              Posture: {{ securityPosture.label }} ({{
                securityPosture.score
              }}/{{ securityPosture.max }})
            </span>
          </div>
          <h1 class="page-title">Account &amp; Security</h1>
          <p class="page-subtitle">
            Manage login email, recovery phone number, password protection,
            recovery keys, and active sessions.
          </p>
        </div>

        <nav class="role-switcher" aria-label="Account Management Roles">
          <button
            id="role-tab-profile"
            type="button"
            class="role-switch-btn"
            @click="store.setTab('profile')"
          >
            <AppIcon name="profile" size="14" />
            <span>Personal Info</span>
          </button>
          <button
            id="role-tab-security"
            type="button"
            class="role-switch-btn active"
            aria-current="page"
          >
            <AppIcon name="security" size="14" />
            <span>Account &amp; Security</span>
          </button>
        </nav>
      </div>

      <!-- Account Credential Posture Summary -->
      <section class="posture-grid" aria-label="Account Credential Summary">
        <div class="posture-tile">
          <div class="tile-label">
            <AppIcon name="mail" size="13" />
            <span>Login Email</span>
          </div>
          <div class="tile-value">{{ store.state.user?.email || "—" }}</div>
          <div class="tile-meta">Self-asserted identifier</div>
        </div>

        <div class="posture-tile">
          <div class="tile-label">
            <AppIcon name="phone" size="13" />
            <span>Recovery Phone</span>
          </div>
          <div class="tile-value">{{ maskedPhoneDisplay }}</div>
          <div class="tile-meta">
            {{
              store.state.user?.phoneNumber
                ? "Challenge verification enabled"
                : "Optional backup identifier"
            }}
          </div>
        </div>

        <div class="posture-tile">
          <div class="tile-label">
            <AppIcon name="key" size="13" />
            <span>Offline Recovery Key</span>
          </div>
          <div class="tile-value">
            {{
              store.state.user?.hasRecoveryKey
                ? `Active (${store.state.user.recoveryKeyHint})`
                : "Not configured"
            }}
          </div>
          <div class="tile-meta">
            {{
              store.state.user?.passwordChangedAt
                ? `Pwd updated ${new Date(store.state.user.passwordChangedAt).toLocaleDateString()}`
                : "Protected with scrypt"
            }}
          </div>
        </div>
      </section>

      <!-- Desktop Horizontal Security Grid (2-column on wide windows, vertical stack when narrow) -->
      <div class="security-desktop-grid">
        <!-- Card 1: Account Email & Phone Management (spans full width; internally split horizontally) -->
        <section
          class="security-card security-span-full"
          aria-labelledby="heading-account-identifiers"
        >
          <h2 id="heading-account-identifiers" class="card-title">
            Account Identifiers (Email &amp; Phone)
          </h2>
          <p class="card-description">
            Changing your login email or recovery phone requires confirming your
            current password.
          </p>

          <div class="split-forms">
            <!-- Update Email Form -->
            <form class="sub-panel-form" @submit.prevent="handleEmailChange">
              <h3 class="sub-panel-title">Login Email Address</h3>
              <div v-if="emailNotice" class="alert alert-success" role="status">
                {{ emailNotice }}
              </div>
              <div v-if="emailError" class="alert alert-error" role="alert">
                {{ emailError }}
              </div>

              <div class="form-group">
                <label for="change-email-input" class="form-label"
                  >Email Address</label
                >
                <input
                  id="change-email-input"
                  v-model="newEmail"
                  type="email"
                  required
                  class="form-input"
                  placeholder="name@example.com"
                  :disabled="isUpdatingEmail"
                />
              </div>

              <div class="form-group">
                <label for="change-email-pwd" class="form-label"
                  >Current Password</label
                >
                <input
                  id="change-email-pwd"
                  v-model="emailCurrentPassword"
                  type="password"
                  autocomplete="current-password"
                  required
                  class="form-input"
                  placeholder="Verify password to change email"
                  :disabled="isUpdatingEmail"
                />
              </div>

              <div class="action-row">
                <button
                  id="change-email-btn"
                  type="submit"
                  class="btn btn-surface"
                  :disabled="isUpdatingEmail"
                >
                  {{ isUpdatingEmail ? "Updating..." : "Update Email" }}
                </button>
              </div>
            </form>

            <!-- Update Phone Form -->
            <form class="sub-panel-form" @submit.prevent="handlePhoneUpdate">
              <h3 class="sub-panel-title">Recovery Phone Number</h3>
              <div v-if="phoneNotice" class="alert alert-success" role="status">
                {{ phoneNotice }}
              </div>
              <div v-if="phoneError" class="alert alert-error" role="alert">
                {{ phoneError }}
              </div>

              <div class="form-group">
                <label for="account-phone-input" class="form-label"
                  >Phone Number (Optional)</label
                >
                <input
                  id="account-phone-input"
                  v-model="phoneNumber"
                  type="tel"
                  class="form-input"
                  placeholder="+84 912 345 678"
                  :disabled="isUpdatingPhone"
                />
              </div>

              <div class="form-group">
                <label for="account-phone-pwd" class="form-label"
                  >Current Password</label
                >
                <input
                  id="account-phone-pwd"
                  v-model="phoneCurrentPassword"
                  type="password"
                  autocomplete="current-password"
                  required
                  class="form-input"
                  placeholder="Verify password to save phone"
                  :disabled="isUpdatingPhone"
                />
              </div>

              <div class="action-row action-row-gap">
                <button
                  v-if="store.state.user?.phoneNumber"
                  id="remove-phone-btn"
                  type="button"
                  class="btn btn-outline-danger"
                  :disabled="isUpdatingPhone"
                  @click="handlePhoneRemove"
                >
                  Remove
                </button>
                <button
                  id="save-phone-btn"
                  type="submit"
                  class="btn btn-surface"
                  :disabled="isUpdatingPhone"
                >
                  {{ isUpdatingPhone ? "Saving..." : "Save Phone" }}
                </button>
              </div>
            </form>
          </div>
        </section>

        <!-- Card 2: Password Change Section -->
        <section class="security-card" aria-labelledby="heading-password">
          <h2 id="heading-password" class="card-title">Change Password</h2>
          <p class="card-description">
            Requires your current password, enforces minimum 8 characters, and
            blocks reusing the same password.
          </p>

          <div v-if="passwordNotice" class="alert alert-success" role="status">
            {{ passwordNotice }}
          </div>
          <div v-if="passwordError" class="alert alert-error" role="alert">
            {{ passwordError }}
          </div>

          <form class="security-form" @submit.prevent="handlePasswordChange">
            <div class="form-group">
              <label for="current-pwd" class="form-label"
                >Current Password</label
              >
              <div class="input-with-toggle">
                <input
                  id="current-pwd"
                  v-model="currentPassword"
                  :type="showCurrentPwd ? 'text' : 'password'"
                  autocomplete="current-password"
                  required
                  class="form-input"
                  placeholder="••••••••••••••••"
                  :disabled="isChangingPassword"
                />
                <button
                  type="button"
                  class="pwd-eye-btn"
                  :aria-label="
                    showCurrentPwd
                      ? 'Hide current password'
                      : 'Show current password'
                  "
                  @click="showCurrentPwd = !showCurrentPwd"
                >
                  <AppIcon
                    :name="showCurrentPwd ? 'eye-off' : 'eye'"
                    size="15"
                  />
                </button>
              </div>
            </div>

            <div class="grid-2">
              <div class="form-group">
                <label for="new-pwd" class="form-label">New Password</label>
                <div class="input-with-toggle">
                  <input
                    id="new-pwd"
                    v-model="newPassword"
                    :type="showNewPwd ? 'text' : 'password'"
                    autocomplete="new-password"
                    required
                    minlength="8"
                    maxlength="128"
                    class="form-input"
                    placeholder="At least 8 characters"
                    :disabled="isChangingPassword"
                  />
                  <button
                    type="button"
                    class="pwd-eye-btn"
                    :aria-label="
                      showNewPwd ? 'Hide new password' : 'Show new password'
                    "
                    @click="showNewPwd = !showNewPwd"
                  >
                    <AppIcon :name="showNewPwd ? 'eye-off' : 'eye'" size="15" />
                  </button>
                </div>
                <div class="strength-row">
                  <div class="strength-bars" aria-hidden="true">
                    <span
                      v-for="idx in 4"
                      :key="idx"
                      :class="[
                        'strength-bar',
                        idx <= passwordStrength.score
                          ? `tone-${passwordStrength.tone}`
                          : '',
                      ]"
                    ></span>
                  </div>
                  <span
                    class="input-hint"
                    :class="{ valid: isNewPasswordValid }"
                  >
                    {{ passwordStrength.label }} ({{ newPassword.length }}/8
                    min)
                  </span>
                </div>
              </div>

              <div class="form-group">
                <label for="confirm-new-pwd" class="form-label"
                  >Confirm New Password</label
                >
                <input
                  id="confirm-new-pwd"
                  v-model="confirmNewPassword"
                  :type="showNewPwd ? 'text' : 'password'"
                  autocomplete="new-password"
                  class="form-input"
                  placeholder="Re-enter new password"
                  :disabled="isChangingPassword"
                />
                <div
                  v-if="confirmNewPassword.length > 0 && !doPasswordsMatch"
                  class="input-hint text-danger"
                >
                  Passwords do not match
                </div>
                <div
                  v-else-if="confirmNewPassword.length > 0 && doPasswordsMatch"
                  class="input-hint valid"
                >
                  Passwords match
                </div>
              </div>
            </div>

            <div class="checkbox-group">
              <input
                id="revoke-others-chk"
                v-model="revokeOthers"
                type="checkbox"
                class="form-checkbox"
              />
              <label for="revoke-others-chk" class="checkbox-label">
                Log out of all other devices and applications after updating
              </label>
            </div>

            <div class="action-row">
              <button
                id="change-pwd-btn"
                type="submit"
                class="btn btn-primary"
                :disabled="
                  isChangingPassword || !isNewPasswordValid || !doPasswordsMatch
                "
              >
                <span v-if="isChangingPassword" class="spinner"></span>
                <span>{{
                  isChangingPassword ? "Updating..." : "Update Password"
                }}</span>
              </button>
            </div>
          </form>
        </section>

        <!-- Card 3: Offline Password Recovery Key -->
        <section class="security-card" aria-labelledby="heading-recovery-key">
          <div class="card-header-row">
            <div>
              <h2 id="heading-recovery-key" class="card-title">
                Personal Recovery Key (Forgot Password Protection)
              </h2>
              <p class="card-description">
                Generate a single-use cryptographic key stored strictly as a
                salted scrypt hash so you can recover access offline if you
                forget your password.
              </p>
            </div>
            <span
              class="status-pill"
              :class="
                store.state.user?.hasRecoveryKey
                  ? 'pill-success'
                  : 'pill-warning'
              "
            >
              {{
                store.state.user?.hasRecoveryKey
                  ? `Active (${store.state.user.recoveryKeyHint})`
                  : "Not Configured"
              }}
            </span>
          </div>

          <div v-if="recoveryNotice" class="alert alert-success" role="status">
            {{ recoveryNotice }}
          </div>
          <div v-if="recoveryError" class="alert alert-error" role="alert">
            {{ recoveryError }}
          </div>

          <div
            v-if="issuedRecoveryKey"
            id="issued-recovery-key-box"
            class="recovery-key-banner"
          >
            <div class="recovery-key-label">
              One-Time Recovery Key (store safely offline):
            </div>
            <div class="recovery-key-row">
              <code id="issued-recovery-key-value" class="recovery-key-code">{{
                issuedRecoveryKey
              }}</code>
              <button
                id="copy-recovery-key-btn"
                type="button"
                class="btn btn-surface"
                @click="copyRecoveryKey"
              >
                <AppIcon :name="recoveryCopied ? 'check' : 'copy'" size="14" />
                <span>{{ recoveryCopied ? "Copied" : "Copy" }}</span>
              </button>
            </div>
          </div>

          <form class="recovery-form" @submit.prevent="handleIssueRecoveryKey">
            <div class="form-group">
              <label for="recovery-key-pwd" class="form-label"
                >Confirm Current Password</label
              >
              <input
                id="recovery-key-pwd"
                v-model="recoveryKeyPassword"
                type="password"
                autocomplete="current-password"
                class="form-input"
                placeholder="Required to generate or revoke Recovery Key"
                :disabled="isUpdatingRecoveryKey"
              />
            </div>

            <div class="action-row action-row-gap">
              <button
                v-if="store.state.user?.hasRecoveryKey"
                id="revoke-recovery-key-btn"
                type="button"
                class="btn btn-outline-danger"
                :disabled="isUpdatingRecoveryKey"
                @click="handleRevokeRecoveryKey"
              >
                Revoke Key
              </button>
              <button
                id="issue-recovery-key-btn"
                type="submit"
                class="btn btn-primary"
                :disabled="isUpdatingRecoveryKey"
              >
                <AppIcon name="key" size="14" />
                <span>{{
                  store.state.user?.hasRecoveryKey
                    ? "Rotate Recovery Key"
                    : "Generate Recovery Key"
                }}</span>
              </button>
            </div>
          </form>
        </section>

        <!-- Card 4: Active Sessions & Devices -->
        <section class="security-card" aria-labelledby="heading-sessions">
          <div class="card-header-row">
            <div>
              <h2 id="heading-sessions" class="card-title">
                Active Devices &amp; Sessions
              </h2>
              <p class="card-description">
                Review applications and browsers currently authenticated to your
                account.
              </p>
            </div>
            <button
              id="logout-all-btn"
              type="button"
              class="btn btn-outline-danger"
              @click="handleLogoutAll"
            >
              Log Out of All Devices
            </button>
          </div>

          <div v-if="store.state.sessions.length === 0" class="empty-state">
            No other active sessions detected.
          </div>

          <ul v-else class="session-list" role="list">
            <li
              v-for="session in store.state.sessions"
              :key="session.id"
              class="session-item"
              :class="{ current: session.isCurrent }"
            >
              <div class="session-info">
                <div class="session-icon">
                  <AppIcon
                    :name="
                      session.clientType === 'desktop' ? 'desktop' : 'globe'
                    "
                    size="16"
                  />
                </div>
                <div class="session-details">
                  <div class="device-name">
                    <span>{{ session.deviceName }}</span>
                    <span v-if="session.isCurrent" class="current-badge"
                      >This Device</span
                    >
                  </div>
                  <div class="device-meta">
                    <span>IP: {{ session.ipSubnet }}</span>
                    <span>&bull;</span>
                    <span
                      >Active:
                      {{ new Date(session.lastSeenAt).toLocaleString() }}</span
                    >
                  </div>
                </div>
              </div>

              <button
                v-if="!session.isCurrent"
                :id="`revoke-session-${session.id}`"
                type="button"
                class="btn-revoke"
                title="Revoke this device session"
                @click="handleRevokeSession(session.id)"
              >
                Revoke
              </button>
            </li>
          </ul>
        </section>

        <!-- Card 5: Recent Security Activity Log -->
        <section class="security-card" aria-labelledby="heading-audit">
          <div class="card-header-row">
            <div>
              <h2 id="heading-audit" class="card-title">
                Recent Security Activity
              </h2>
              <p class="card-description">
                Audit trail of password, credential, recovery, and lockout
                events.
              </p>
            </div>
            <button
              id="refresh-audit-btn"
              type="button"
              class="btn btn-surface"
              @click="store.fetchSecurityEvents()"
            >
              <AppIcon name="refresh" size="13" />
              <span>Refresh</span>
            </button>
          </div>

          <div
            v-if="store.state.securityEvents.length === 0"
            class="empty-state"
          >
            No security events recorded yet.
          </div>

          <ul v-else class="audit-list" role="list">
            <li
              v-for="evt in store.state.securityEvents"
              :key="evt.id"
              class="audit-item"
            >
              <div class="audit-main">
                <span
                  class="audit-status-dot"
                  :class="`status-${evt.status}`"
                  aria-hidden="true"
                ></span>
                <div>
                  <div class="audit-summary">{{ evt.summary }}</div>
                  <div class="audit-meta">
                    <span>{{ evt.eventType }}</span>
                    <span>&bull;</span>
                    <span>{{ evt.ipSubnet }}</span>
                  </div>
                </div>
              </div>
              <time class="audit-time">{{
                new Date(evt.createdAt).toLocaleString()
              }}</time>
            </li>
          </ul>
        </section>

        <!-- Card 6: Danger Zone: Account Deletion -->
        <section
          class="security-card danger-card security-span-full"
          aria-labelledby="heading-danger"
        >
          <h2 id="heading-danger" class="card-title text-danger">
            Danger Zone
          </h2>
          <p class="card-description">
            Permanently delete your account and all associated sessions, profile
            data, memories, and stored API keys.
          </p>

          <div v-if="deleteError" class="alert alert-error" role="alert">
            {{ deleteError }}
          </div>

          <form class="security-form" @submit.prevent="handleDeleteAccount">
            <div class="grid-2">
              <div class="form-group">
                <label for="delete-pwd" class="form-label"
                  >Confirm Current Password</label
                >
                <input
                  id="delete-pwd"
                  v-model="deletePassword"
                  type="password"
                  required
                  class="form-input"
                  placeholder="••••••••••••••••"
                  :disabled="isDeleting"
                />
              </div>

              <div class="form-group">
                <label for="delete-confirm-text" class="form-label">
                  Type <strong class="text-danger">DELETE MY ACCOUNT</strong> to
                  confirm:
                </label>
                <input
                  id="delete-confirm-text"
                  v-model="confirmPhrase"
                  type="text"
                  required
                  class="form-input"
                  placeholder="DELETE MY ACCOUNT"
                  :disabled="isDeleting"
                />
              </div>
            </div>

            <div class="action-row">
              <button
                id="delete-account-btn"
                type="submit"
                class="btn btn-danger"
                :disabled="isDeleting || confirmPhrase !== 'DELETE MY ACCOUNT'"
              >
                <span v-if="isDeleting" class="spinner"></span>
                <span>{{
                  isDeleting ? "Deleting..." : "Permanently Delete Account"
                }}</span>
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.security-view {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: clamp(20px, 4vw, 32px) clamp(14px, 3vw, 24px);
  display: flex;
  justify-content: center;
}

.security-container {
  width: 100%;
  max-width: min(1380px, 100%);
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.security-desktop-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}

@media (min-width: 1020px) {
  .security-desktop-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .security-span-full {
    grid-column: 1 / -1;
  }
}

.role-header-bar {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}

.security-header {
  flex: 1 1 320px;
}

.role-badge-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}

.role-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.72rem;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 9999px;
}

.role-pill-security {
  background: rgba(165, 180, 252, 0.16);
  color: var(--accent-indigo);
}

.posture-chip {
  font-size: 0.72rem;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 9999px;
  background: var(--bg-card);
  color: var(--text-secondary);
}

.page-title {
  font-size: clamp(1.35rem, 3vw, 1.75rem);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 6px 0;
}

.page-subtitle {
  font-size: 0.9rem;
  color: var(--text-secondary);
  margin: 0;
}

.role-switcher {
  display: inline-flex;
  padding: 4px;
  border-radius: var(--radius-md);
  background: var(--bg-card);
  box-shadow: var(--glass-shadow-sm);
  gap: 4px;
}

.role-switch-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  font-size: 0.8rem;
  font-weight: 600;
  border-radius: var(--radius-sm);
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.role-switch-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.role-switch-btn.active {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
}

.posture-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 720px) {
  .posture-grid {
    grid-template-columns: 1fr;
  }
}

.posture-tile {
  background: var(--bg-card);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-shadow-sm);
  border-radius: var(--radius-md);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.tile-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--text-muted);
}

.tile-value {
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tile-meta {
  font-size: 0.72rem;
  color: var(--text-secondary);
}

.security-card {
  background: var(--bg-card);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-shadow-sm);
  border-radius: var(--radius-md);
  padding: 22px;
}

.danger-card {
  background: rgba(239, 68, 68, 0.04);
}

.card-title {
  font-size: 1.08rem;
  font-weight: 600;
  color: var(--text-primary);
  margin: 0 0 4px 0;
}

.card-description {
  font-size: 0.84rem;
  color: var(--text-secondary);
  margin: 0 0 16px 0;
}

.card-header-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 14px;
  gap: 14px;
  flex-wrap: wrap;
}

.split-forms {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

@media (max-width: 720px) {
  .split-forms {
    grid-template-columns: 1fr;
  }
}

.sub-panel-form {
  background: var(--bg-secondary);
  border-radius: var(--radius-sm);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sub-panel-title {
  margin: 0;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
}

.alert {
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  font-size: 0.82rem;
  margin-bottom: 8px;
}

.alert-error {
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
}

.alert-success {
  background: var(--alert-success-bg);
  color: var(--alert-success-text);
}

.security-form,
.recovery-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

@media (max-width: 720px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-label {
  font-size: 0.82rem;
  font-weight: 500;
  color: var(--text-secondary);
}

.input-with-toggle {
  position: relative;
  display: flex;
  align-items: center;
}

.form-input {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  background: var(--glass-input);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.9rem;
}

.input-with-toggle .form-input {
  padding-right: 38px;
}

.pwd-eye-btn {
  position: absolute;
  right: 8px;
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  padding: 4px;
}

.form-input:focus {
  outline: none;
  background: var(--glass-input-focus);
  box-shadow: 0 0 0 2px var(--accent-cyan-glow);
}

.strength-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.strength-bars {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 4px;
}

.strength-bar {
  height: 4px;
  border-radius: 9999px;
  background: var(--accent-muted);
}

.strength-bar.tone-danger {
  background: var(--accent-danger);
}

.strength-bar.tone-warning {
  background: var(--accent-warning);
}

.strength-bar.tone-info {
  background: var(--accent-cyan);
}

.strength-bar.tone-success {
  background: var(--accent-success);
}

.input-hint {
  font-size: 0.74rem;
  color: var(--text-muted);
}

.input-hint.valid {
  color: var(--accent-success);
}

.checkbox-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.checkbox-label {
  font-size: 0.83rem;
  color: var(--text-secondary);
  cursor: pointer;
}

.action-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 4px;
}

.action-row-gap {
  gap: 10px;
}

.status-pill {
  font-size: 0.72rem;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 9999px;
}

.pill-success {
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.pill-warning {
  background: var(--status-warning-bg);
  color: var(--status-warning-fg);
}

.recovery-key-banner {
  background: var(--bg-secondary);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-sm);
  padding: 14px;
  margin-bottom: 14px;
}

.recovery-key-label {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--accent-warning);
  margin-bottom: 8px;
}

.recovery-key-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.recovery-key-code {
  font-family: var(--font-family-mono);
  font-size: 0.96rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: var(--text-primary);
}

.session-list,
.audit-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.session-item,
.audit-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 11px 14px;
  background: var(--bg-secondary);
  border-radius: var(--radius-sm);
  gap: 12px;
  flex-wrap: wrap;
}

.session-item.current {
  background: var(--bg-surface);
}

.session-info,
.audit-main {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.session-icon {
  display: flex;
  align-items: center;
  color: var(--text-secondary);
}

.device-name {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--text-primary);
}

.current-badge {
  font-size: 0.68rem;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 9999px;
  background: var(--accent-muted);
  color: var(--text-primary);
}

.device-meta,
.audit-meta {
  font-size: 0.74rem;
  color: var(--text-muted);
  display: flex;
  gap: 6px;
  margin-top: 2px;
  flex-wrap: wrap;
}

.audit-summary {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--text-primary);
}

.audit-time {
  font-size: 0.74rem;
  color: var(--text-muted);
}

.audit-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--accent-success);
}

.audit-status-dot.status-failure {
  background: var(--accent-danger);
}

.audit-status-dot.status-warning {
  background: var(--accent-warning);
}

.btn-revoke {
  background: var(--alert-error-bg);
  border: none;
  color: var(--alert-error-text);
  padding: 5px 11px;
  font-size: 0.75rem;
  font-weight: 600;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.empty-state {
  font-size: 0.85rem;
  color: var(--text-muted);
  padding: 10px 0;
}

.text-danger {
  color: var(--accent-danger);
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 15px;
  font-size: 0.84rem;
  font-weight: 600;
  border-radius: var(--radius-sm);
  cursor: pointer;
  border: none;
}

.btn-primary {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
}

.btn-surface {
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
}

.btn-outline-danger {
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
}

.btn-danger {
  background: var(--accent-danger);
  color: #ffffff;
}

.btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.spinner {
  width: 14px;
  height: 14px;
  border: 2px solid rgba(255, 255, 255, 0.3);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
