<script setup lang="ts">
import { computed, ref, inject } from "vue";
import { useAppStore } from "@vrm/app-core";
import { PASSWORD_POLICY } from "@vrm/shared";
import AppIcon from "../../components/AppIcon.vue";
import { AUTH_ENVIRONMENT_KEY } from "../auth/auth-environment-context.js";

const store = useAppStore();
const authEnv = inject(AUTH_ENVIRONMENT_KEY, null);

const recoveryMode = ref<"email" | "recovery-key">("email");

// Mode 1: Email Reset Token (with optional recovery phone challenge)
const email = ref("");
const phoneNumber = ref("");
const isSubmitting = ref(false);
const submitted = ref(false);
const responseMessage = ref("");
const formError = ref<string | null>(null);

// Mode 2: Offline Recovery Key Challenge
const keyEmail = ref("");
const recoveryKey = ref("");
const keyNewPassword = ref("");
const showKeyPassword = ref(false);

const isKeyPasswordValid = computed(
  () =>
    keyNewPassword.value.length >= PASSWORD_POLICY.minLength &&
    keyNewPassword.value.length <= PASSWORD_POLICY.maxLength,
);

function switchMode(mode: "email" | "recovery-key") {
  recoveryMode.value = mode;
  formError.value = null;
  submitted.value = false;
}

async function handleSubmit() {
  if (!email.value.trim()) {
    formError.value = "Please enter your email address";
    return;
  }
  formError.value = null;
  isSubmitting.value = true;
  authEnv?.notifySubmitting(true);
  try {
    const msg = await store.forgotPassword(
      email.value.trim(),
      phoneNumber.value.trim() || undefined,
    );
    responseMessage.value = msg;
    submitted.value = true;
  } catch (err: any) {
    formError.value = err?.message || "Failed to submit request";
  } finally {
    isSubmitting.value = false;
    authEnv?.notifySubmitting(false);
  }
}

async function handleRecoveryKeySubmit() {
  if (!keyEmail.value.trim() || !recoveryKey.value.trim()) {
    formError.value = "Please provide both your email and Recovery Key";
    return;
  }
  if (!isKeyPasswordValid.value) {
    formError.value = `New password must be between ${PASSWORD_POLICY.minLength} and ${PASSWORD_POLICY.maxLength} characters`;
    return;
  }
  formError.value = null;
  isSubmitting.value = true;
  authEnv?.notifySubmitting(true);
  try {
    await store.recoverWithKey(
      keyEmail.value.trim(),
      recoveryKey.value.trim(),
      keyNewPassword.value,
    );
  } catch (err: any) {
    formError.value = err?.message || "Recovery verification failed";
  } finally {
    isSubmitting.value = false;
    authEnv?.notifySubmitting(false);
  }
}
</script>

<template>
  <div
    class="noir-auth-view"
    :class="authEnv?.isEmbeddedIn3DStage ? 'embedded-3d' : 'standalone-noir'"
  >
    <div class="noir-auth-card">
      <div class="noir-auth-header">
        <h1 class="noir-auth-title">Recover Account</h1>
      </div>

      <div
        class="recovery-mode-tabs"
        role="tablist"
        aria-label="Recovery Method"
      >
        <button
          id="recovery-mode-email"
          type="button"
          role="tab"
          :aria-selected="recoveryMode === 'email'"
          :class="['mode-tab-btn', { active: recoveryMode === 'email' }]"
          @click="switchMode('email')"
        >
          Reset Token
        </button>
        <button
          id="recovery-mode-key"
          type="button"
          role="tab"
          :aria-selected="recoveryMode === 'recovery-key'"
          :class="['mode-tab-btn', { active: recoveryMode === 'recovery-key' }]"
          @click="switchMode('recovery-key')"
        >
          Recovery Key
        </button>
      </div>

      <div v-if="submitted" class="alert alert-success" role="status">
        <div class="alert-title">Reset Requested</div>
        <div>{{ responseMessage }}</div>
      </div>

      <div v-if="formError" class="alert alert-error" role="alert">
        {{ formError }}
      </div>

      <form
        v-if="recoveryMode === 'email' && !submitted"
        class="auth-form"
        novalidate
        @submit.prevent="handleSubmit"
      >
        <div class="form-group">
          <label for="reset-email" class="form-label">Email</label>
          <div class="input-wrapper">
            <input
              id="reset-email"
              v-model="email"
              type="email"
              autocomplete="email"
              required
              class="form-input"
              placeholder="name@example.com"
              :disabled="isSubmitting"
              @focus="authEnv?.notifyInputFocus()"
              @blur="authEnv?.notifyInputBlur()"
              @input="authEnv?.notifyUserTyping()"
            />
          </div>
        </div>

        <div class="form-group">
          <label for="reset-phone" class="form-label"
            >Recovery Phone (if set)</label
          >
          <div class="input-wrapper">
            <input
              id="reset-phone"
              v-model="phoneNumber"
              type="tel"
              autocomplete="tel"
              class="form-input"
              placeholder="Optional security check"
              :disabled="isSubmitting"
              @focus="authEnv?.notifyInputFocus()"
              @blur="authEnv?.notifyInputBlur()"
              @input="authEnv?.notifyUserTyping()"
            />
          </div>
        </div>

        <button
          id="forgot-submit-btn"
          type="submit"
          class="btn btn-primary"
          :disabled="isSubmitting"
        >
          <span v-if="isSubmitting" class="spinner"></span>
          <span>{{ isSubmitting ? "Sending..." : "Send Reset Link" }}</span>
        </button>
      </form>

      <form
        v-if="recoveryMode === 'recovery-key'"
        class="auth-form"
        novalidate
        @submit.prevent="handleRecoveryKeySubmit"
      >
        <div class="form-group">
          <label for="recover-email" class="form-label">Account Email</label>
          <div class="input-wrapper">
            <input
              id="recover-email"
              v-model="keyEmail"
              type="email"
              autocomplete="email"
              required
              class="form-input"
              placeholder="name@example.com"
              :disabled="isSubmitting"
              @focus="authEnv?.notifyInputFocus()"
              @blur="authEnv?.notifyInputBlur()"
              @input="authEnv?.notifyUserTyping()"
            />
          </div>
        </div>

        <div class="form-group">
          <label for="recover-key-input" class="form-label">Recovery Key</label>
          <div class="input-wrapper">
            <input
              id="recover-key-input"
              v-model="recoveryKey"
              type="text"
              required
              class="form-input font-mono"
              placeholder="YCW-XXXX-XXXX-XXXX-XXXX"
              :disabled="isSubmitting"
              @focus="authEnv?.notifyInputFocus()"
              @blur="authEnv?.notifyInputBlur()"
              @input="authEnv?.notifyUserTyping()"
            />
          </div>
        </div>

        <div class="form-group">
          <label for="recover-new-pwd" class="form-label">New Password</label>
          <div class="input-wrapper">
            <input
              id="recover-new-pwd"
              v-model="keyNewPassword"
              :type="showKeyPassword ? 'text' : 'password'"
              autocomplete="new-password"
              required
              :minlength="PASSWORD_POLICY.minLength"
              :maxlength="PASSWORD_POLICY.maxLength"
              class="form-input has-trailing-btn"
              placeholder="At least 8 characters"
              :disabled="isSubmitting"
              @focus="authEnv?.notifyInputFocus()"
              @blur="authEnv?.notifyInputBlur()"
              @input="authEnv?.notifyUserTyping()"
            />
            <button
              type="button"
              class="pwd-toggle-btn"
              :aria-label="showKeyPassword ? 'Hide password' : 'Show password'"
              @click="showKeyPassword = !showKeyPassword"
            >
              <AppIcon :name="showKeyPassword ? 'eye-off' : 'eye'" size="15" />
            </button>
          </div>
          <div class="input-hint" :class="{ valid: isKeyPasswordValid }">
            Min {{ PASSWORD_POLICY.minLength }} characters
          </div>
        </div>

        <button
          id="recover-submit-btn"
          type="submit"
          class="btn btn-primary"
          :disabled="isSubmitting || !isKeyPasswordValid"
        >
          <span v-if="isSubmitting" class="spinner"></span>
          <span>{{
            isSubmitting ? "Verifying..." : "Reset with Recovery Key"
          }}</span>
        </button>
      </form>

      <div class="auth-footer">
        <button
          id="back-to-signin-btn"
          type="button"
          class="link-btn font-semibold"
          @click="store.setTab('signin')"
        >
          &larr; Back to sign in
        </button>
        <span class="text-muted">&bull;</span>
        <button
          id="goto-reset-token-btn"
          type="button"
          class="link-btn"
          @click="store.setTab('reset-password')"
        >
          Enter reset token
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped src="../auth/auth-panel.css"></style>
<style scoped>
.recovery-mode-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  padding: 4px;
  border-radius: var(--radius-sm);
  background: var(--auth-input-bg);
  margin-bottom: 14px;
}

.mode-tab-btn {
  padding: 7px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--auth-text-secondary);
  cursor: pointer;
}

.mode-tab-btn.active {
  background: var(--auth-btn-bg);
  color: var(--auth-btn-text);
}
</style>
