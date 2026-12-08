<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import AppIcon from "../../components/AppIcon.vue";

const store = useAppStore();

const MAX_AVATAR_FILE_BYTES = 512 * 1024;
const ALLOWED_AVATAR_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const displayName = ref(store.state.user?.displayName || "");
const nickname = ref(store.state.user?.nickname || "");
const avatarUrl = ref<string | null>(store.state.user?.avatarUrl ?? null);
const dateOfBirth = ref(store.state.user?.dateOfBirth || "");
const pronouns = ref(store.state.user?.pronouns || "");
const bio = ref(store.state.user?.bio || "");
const location = ref(store.state.user?.location || "");
const website = ref(store.state.user?.website || "");
const timezone = ref(store.state.user?.timezone || "UTC");
const locale = ref(store.state.user?.locale || "en-US");

const isSaving = ref(false);
const localError = ref<string | null>(null);
const localNotice = ref<string | null>(null);
const avatarInputRef = ref<HTMLInputElement | null>(null);

const commonTimezones = [
  "UTC",
  "Asia/Ho_Chi_Minh",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Singapore",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
];

const commonLocales = [
  { value: "en-US", label: "English (US)" },
  { value: "vi-VN", label: "Tiếng Việt (VN)" },
  { value: "ja-JP", label: "日本語 (JP)" },
  { value: "ko-KR", label: "한국어 (KR)" },
  { value: "zh-CN", label: "简体中文 (CN)" },
];

const pronounOptions = [
  "",
  "He/Him",
  "She/Her",
  "They/Them",
  "Prefer not to say",
];

const avatarPresets = [
  {
    id: "obsidian",
    label: "Obsidian Pulse",
    svg: "data:image/svg+xml;utf8,",
    color: "#38bdf8",
  },
];
// Note: SVG data URIs are rejected by strict raster MIME validation on backend;
// preset avatars render cleanly via generated 64x64 PNG data URLs or user uploads.
function makePresetAvatarDataUrl(
  bgStart: string,
  bgEnd: string,
  accent: string,
): string {
  if (typeof document === "undefined") return "";
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    const grad = ctx.createLinearGradient(0, 0, 128, 128);
    grad.addColorStop(0, bgStart);
    grad.addColorStop(1, bgEnd);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(64, 48, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(64, 118, 42, Math.PI, 0);
    ctx.fill();
    return canvas.toDataURL("image/png");
  } catch {
    return "";
  }
}

watch(
  () => store.state.user,
  (newUser) => {
    if (newUser) {
      displayName.value = newUser.displayName || "";
      nickname.value = newUser.nickname || "";
      avatarUrl.value = newUser.avatarUrl ?? null;
      dateOfBirth.value = newUser.dateOfBirth || "";
      pronouns.value = newUser.pronouns || "";
      bio.value = newUser.bio || "";
      location.value = newUser.location || "";
      website.value = newUser.website || "";
      timezone.value = newUser.timezone || "UTC";
      locale.value = newUser.locale || "en-US";
    }
  },
  { immediate: true },
);

const userInitials = computed(() => {
  const name = (displayName.value || store.state.user?.email || "U").trim();
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]!.charAt(0)}${parts[1]!.charAt(0)}`.toUpperCase();
  }
  return (name.charAt(0) || "U").toUpperCase();
});

const agePreview = computed(() => {
  if (!dateOfBirth.value || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth.value)) {
    return null;
  }
  const [y, m, d] = dateOfBirth.value.split("-").map(Number);
  const dob = new Date(Date.UTC(y!, m! - 1, d!));
  const now = new Date();
  if (Number.isNaN(dob.getTime()) || dob > now) return null;
  let age = now.getUTCFullYear() - y!;
  const mDiff = now.getUTCMonth() + 1 - m!;
  if (mDiff < 0 || (mDiff === 0 && now.getUTCDate() < d!)) {
    age -= 1;
  }
  return age >= 0 && age <= 130 ? age : null;
});

const bioLength = computed(() => bio.value.length);

const profileCompleteness = computed(() => {
  const checks = [
    Boolean(displayName.value.trim()),
    Boolean(nickname.value.trim()),
    Boolean(avatarUrl.value),
    Boolean(dateOfBirth.value),
    Boolean(bio.value.trim()),
    Boolean(location.value.trim()),
  ];
  const filled = checks.filter(Boolean).length;
  return Math.round((filled / checks.length) * 100);
});

const todayIso = computed(() => new Date().toISOString().slice(0, 10));

function triggerAvatarPicker() {
  localError.value = null;
  avatarInputRef.value?.click();
}

function handleAvatarFileSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;

  if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
    localError.value =
      "Please select a valid PNG, JPEG, WebP, or GIF image for your avatar.";
    return;
  }
  if (file.size > MAX_AVATAR_FILE_BYTES) {
    localError.value = "Avatar image must be 512 KB or smaller.";
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === "string") {
      avatarUrl.value = reader.result;
      localError.value = null;
      localNotice.value =
        'Avatar staged. Click "Save Personal Profile" to apply.';
    }
  };
  reader.onerror = () => {
    localError.value = "Failed to read the selected image file.";
  };
  reader.readAsDataURL(file);
}

function applyPresetAvatar(bgStart: string, bgEnd: string, accent: string) {
  const pngUrl = makePresetAvatarDataUrl(bgStart, bgEnd, accent);
  if (pngUrl) {
    avatarUrl.value = pngUrl;
    localError.value = null;
    localNotice.value =
      'Preset avatar selected. Click "Save Personal Profile" to apply.';
  }
}

function clearAvatar() {
  avatarUrl.value = null;
  localNotice.value = 'Avatar cleared. Click "Save Personal Profile" to apply.';
}

async function handleSave() {
  localError.value = null;
  localNotice.value = null;

  if (!displayName.value.trim()) {
    localError.value = "Display name is required.";
    return;
  }
  if (nickname.value.trim().length > 40) {
    localError.value = "Nickname must not exceed 40 characters.";
    return;
  }
  if (bio.value.trim().length > 500) {
    localError.value = "Bio must not exceed 500 characters.";
    return;
  }
  if (dateOfBirth.value && dateOfBirth.value > todayIso.value) {
    localError.value = "Date of birth cannot be in the future.";
    return;
  }

  isSaving.value = true;
  try {
    await store.updateProfile({
      displayName: displayName.value.trim(),
      nickname: nickname.value.trim() || null,
      avatarUrl: avatarUrl.value,
      dateOfBirth: dateOfBirth.value || null,
      pronouns: pronouns.value.trim() || null,
      bio: bio.value.trim() || null,
      location: location.value.trim() || null,
      website: website.value.trim() || null,
      timezone: timezone.value.trim() || "UTC",
      locale: locale.value.trim() || "en-US",
    });
    localNotice.value = "Personal profile saved successfully.";
  } catch (err: any) {
    localError.value = err?.message || "Failed to save profile.";
  } finally {
    isSaving.value = false;
  }
}
</script>

<template>
  <div class="profile-view">
    <div class="profile-container">
      <!-- Role Switcher Banner (Role 1 vs Role 2 Separation) -->
      <div class="role-header-bar">
        <div class="profile-header">
          <div class="role-badge-row">
            <span class="role-pill role-pill-active">
              <AppIcon name="profile" size="13" />
              <span>Role 1 · Personal Profile</span>
            </span>
            <span class="completeness-chip">
              {{ profileCompleteness }}% complete
            </span>
          </div>
          <h1 class="page-title">Personal Profile</h1>
          <p class="page-subtitle">
            Customize your public avatar, display identity, birthday, and
            non-sensitive personal details.
          </p>
        </div>

        <nav class="role-switcher" aria-label="Account Management Roles">
          <button
            id="role-tab-profile"
            type="button"
            class="role-switch-btn active"
            aria-current="page"
          >
            <AppIcon name="profile" size="14" />
            <span>Personal Info</span>
          </button>
          <button
            id="role-tab-security"
            type="button"
            class="role-switch-btn"
            @click="store.setTab('security')"
          >
            <AppIcon name="security" size="14" />
            <span>Account &amp; Security</span>
          </button>
        </nav>
      </div>

      <div
        v-if="localNotice || store.state.authNotice"
        class="alert alert-success"
        role="status"
      >
        <AppIcon name="check-circle" size="16" />
        <span>{{ localNotice || store.state.authNotice }}</span>
      </div>

      <div
        v-if="localError || store.state.authError"
        class="alert alert-error"
        role="alert"
      >
        <AppIcon name="alert" size="16" />
        <span>{{ localError || store.state.authError }}</span>
      </div>

      <!-- Desktop Horizontal Workspace Grid (Left: Identity Hero + Boundary | Right: Personal Form) -->
      <div class="profile-workspace-grid">
        <div class="profile-left-col">
          <!-- Hero Avatar & Identity Preview Card -->
          <section class="hero-card" aria-label="Profile Identity & Avatar">
            <div class="hero-left">
              <div class="avatar-frame">
                <img
                  v-if="avatarUrl"
                  id="profile-avatar-img"
                  :src="avatarUrl"
                  alt="User avatar preview"
                  class="avatar-img"
                />
                <span
                  v-else
                  id="profile-avatar-initials"
                  class="avatar-initials"
                  >{{ userInitials }}</span
                >
              </div>

              <div class="hero-meta">
                <div class="hero-name-line">
                  <span class="hero-display-name">{{
                    displayName || "Unnamed User"
                  }}</span>
                  <span v-if="nickname" class="hero-nickname"
                    >@{{ nickname }}</span
                  >
                  <span v-if="pronouns" class="hero-pronouns">{{
                    pronouns
                  }}</span>
                </div>
                <p class="hero-bio-preview">
                  {{
                    bio ||
                    "Add a short bio so your companion and workspace reflect who you are."
                  }}
                </p>
                <div class="hero-submeta">
                  <span v-if="location" class="meta-chip">
                    <AppIcon name="globe" size="12" />
                    <span>{{ location }}</span>
                  </span>
                  <span v-if="dateOfBirth" class="meta-chip">
                    <AppIcon name="calendar" size="12" />
                    <span>{{ dateOfBirth }}</span>
                    <template v-if="agePreview !== null">
                      ({{ agePreview }} yrs)
                    </template>
                  </span>
                  <span class="meta-chip">
                    <span>Member since</span>
                    <span>{{
                      store.state.user?.createdAt
                        ? new Date(
                            store.state.user.createdAt,
                          ).toLocaleDateString()
                        : "—"
                    }}</span>
                  </span>
                </div>
              </div>
            </div>

            <div class="avatar-actions">
              <input
                ref="avatarInputRef"
                id="profile-avatar-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                class="sr-only"
                aria-label="Upload avatar image"
                @change="handleAvatarFileSelected"
              />
              <button
                id="upload-avatar-btn"
                type="button"
                class="btn btn-surface"
                :disabled="isSaving"
                @click="triggerAvatarPicker"
              >
                <AppIcon name="upload" size="14" />
                <span>Upload Photo</span>
              </button>
              <button
                v-if="avatarUrl"
                id="clear-avatar-btn"
                type="button"
                class="btn btn-ghost-danger"
                :disabled="isSaving"
                @click="clearAvatar"
              >
                <AppIcon name="trash" size="14" />
                <span>Remove</span>
              </button>
            </div>

            <div class="avatar-preset-strip">
              <span class="preset-label">Quick Presets:</span>
              <button
                type="button"
                class="preset-swatch"
                style="background: linear-gradient(135deg, #18181b, #312e81)"
                title="Indigo Obsidian Avatar"
                aria-label="Apply Indigo Obsidian preset avatar"
                @click="applyPresetAvatar('#18181b', '#312e81', '#a5b4fc')"
              ></button>
              <button
                type="button"
                class="preset-swatch"
                style="background: linear-gradient(135deg, #0f172a, #0369a1)"
                title="Cyan Midnight Avatar"
                aria-label="Apply Cyan Midnight preset avatar"
                @click="applyPresetAvatar('#0f172a', '#0369a1', '#7dd3fc')"
              ></button>
              <button
                type="button"
                class="preset-swatch"
                style="background: linear-gradient(135deg, #1f2937, #047857)"
                title="Emerald Slate Avatar"
                aria-label="Apply Emerald Slate preset avatar"
                @click="applyPresetAvatar('#1f2937', '#047857', '#6ee7b7')"
              ></button>
              <span class="preset-hint">PNG/JPG/WebP/GIF up to 512 KB</span>
              <span v-if="avatarPresets.length === 0" class="sr-only"></span>
            </div>
          </section>

          <!-- Boundary Notice linking to Role 2 -->
          <section
            class="security-handoff-card"
            aria-label="Account Credentials Boundary"
          >
            <div class="handoff-copy">
              <div class="handoff-title">
                <AppIcon name="lock" size="15" />
                <span>Looking for Email, Phone Number, or Password?</span>
              </div>
              <p class="handoff-desc">
                Sensitive account credentials and recovery controls are isolated
                under <strong>Role 2: Account &amp; Security</strong> and
                require current-password verification.
              </p>
            </div>
            <button
              id="goto-security-role-btn"
              type="button"
              class="btn btn-surface"
              @click="store.setTab('security')"
            >
              <span>Open Account &amp; Security</span>
            </button>
          </section>
        </div>

        <!-- Role 1 Form: Non-sensitive Personal Details -->
        <form class="profile-form" @submit.prevent="handleSave">
          <div class="form-section">
            <h2 class="section-title">Basic Identity</h2>
            <div class="grid-2">
              <div class="form-group">
                <label for="profile-name" class="form-label"
                  >Display Name <span class="req">*</span></label
                >
                <input
                  id="profile-name"
                  v-model="displayName"
                  type="text"
                  required
                  maxlength="64"
                  class="form-input"
                  placeholder="Your full or preferred name"
                  :disabled="isSaving"
                />
              </div>

              <div class="form-group">
                <label for="profile-nickname" class="form-label"
                  >Nickname</label
                >
                <input
                  id="profile-nickname"
                  v-model="nickname"
                  type="text"
                  maxlength="40"
                  class="form-input"
                  placeholder="e.g. Kira, Senpai, Alex"
                  :disabled="isSaving"
                />
              </div>
            </div>

            <div class="grid-2">
              <div class="form-group">
                <label for="profile-dob" class="form-label"
                  >Date of Birth</label
                >
                <input
                  id="profile-dob"
                  v-model="dateOfBirth"
                  type="date"
                  :max="todayIso"
                  min="1900-01-01"
                  class="form-input"
                  :disabled="isSaving"
                />
              </div>

              <div class="form-group">
                <label for="profile-pronouns" class="form-label"
                  >Pronouns / Gender</label
                >
                <select
                  id="profile-pronouns"
                  v-model="pronouns"
                  class="form-input"
                  :disabled="isSaving"
                >
                  <option value="">Not specified</option>
                  <option
                    v-for="opt in pronounOptions.filter(Boolean)"
                    :key="opt"
                    :value="opt"
                  >
                    {{ opt }}
                  </option>
                </select>
              </div>
            </div>
          </div>

          <div class="form-section">
            <div class="section-title-row">
              <h2 class="section-title">About &amp; Context</h2>
              <span class="char-counter">{{ bioLength }} / 500</span>
            </div>
            <div class="form-group">
              <label for="profile-bio" class="form-label"
                >Bio / Additional Description</label
              >
              <textarea
                id="profile-bio"
                v-model="bio"
                rows="3"
                maxlength="500"
                class="form-input form-textarea"
                placeholder="Share your hobbies, work focus, or notes for your workspace profile..."
                :disabled="isSaving"
              ></textarea>
            </div>

            <div class="grid-2">
              <div class="form-group">
                <label for="profile-location" class="form-label"
                  >Location</label
                >
                <input
                  id="profile-location"
                  v-model="location"
                  type="text"
                  maxlength="100"
                  class="form-input"
                  placeholder="e.g. Ho Chi Minh City, Vietnam"
                  :disabled="isSaving"
                />
              </div>

              <div class="form-group">
                <label for="profile-website" class="form-label"
                  >Personal Website / Link</label
                >
                <input
                  id="profile-website"
                  v-model="website"
                  type="url"
                  maxlength="200"
                  class="form-input"
                  placeholder="https://example.com"
                  :disabled="isSaving"
                />
              </div>
            </div>
          </div>

          <div class="form-section">
            <h2 class="section-title">Regional Preferences</h2>
            <div class="grid-2">
              <div class="form-group">
                <label for="profile-timezone" class="form-label"
                  >Timezone</label
                >
                <input
                  id="profile-timezone"
                  v-model="timezone"
                  type="text"
                  list="timezone-suggestions"
                  class="form-input"
                  placeholder="e.g. Asia/Ho_Chi_Minh"
                  :disabled="isSaving"
                />
                <datalist id="timezone-suggestions">
                  <option v-for="tz in commonTimezones" :key="tz" :value="tz" />
                </datalist>
              </div>

              <div class="form-group">
                <label for="profile-locale" class="form-label"
                  >Language / Locale</label
                >
                <input
                  id="profile-locale"
                  v-model="locale"
                  type="text"
                  list="locale-suggestions"
                  class="form-input"
                  placeholder="e.g. en-US or vi-VN"
                  :disabled="isSaving"
                />
                <datalist id="locale-suggestions">
                  <option
                    v-for="loc in commonLocales"
                    :key="loc.value"
                    :value="loc.value"
                  >
                    {{ loc.label }}
                  </option>
                </datalist>
              </div>
            </div>
          </div>

          <div class="action-row">
            <button
              id="save-profile-btn"
              type="submit"
              class="btn btn-primary"
              :disabled="isSaving"
            >
              <span v-if="isSaving" class="spinner"></span>
              <span>{{
                isSaving ? "Saving..." : "Save Personal Profile"
              }}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
.profile-view {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: clamp(20px, 4vw, 32px) clamp(14px, 3vw, 24px);
  display: flex;
  justify-content: center;
}

.profile-container {
  width: 100%;
  max-width: min(1380px, 100%);
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.profile-workspace-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}

@media (min-width: 960px) {
  .profile-workspace-grid {
    grid-template-columns: minmax(320px, 0.88fr) minmax(0, 1.45fr);
  }
}

.profile-left-col {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.role-header-bar {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}

.profile-header {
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
  background: var(--accent-muted);
  color: var(--text-primary);
}

.role-pill-active {
  background: rgba(56, 189, 248, 0.16);
  color: var(--accent-cyan);
}

.completeness-chip {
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
  transition:
    background var(--transition-fast),
    color var(--transition-fast);
}

.role-switch-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.role-switch-btn.active {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
}

.alert {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
}

.alert-error {
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
}

.alert-success {
  background: var(--alert-success-bg);
  color: var(--alert-success-text);
}

.hero-card {
  background: var(--bg-card);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-shadow-sm);
  border-radius: var(--radius-md);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.hero-left {
  display: flex;
  align-items: flex-start;
  gap: 18px;
  flex-wrap: wrap;
}

.avatar-frame {
  width: 76px;
  height: 76px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: var(--glass-shadow-sm);
}

.avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.avatar-initials {
  font-size: 1.5rem;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.hero-meta {
  flex: 1 1 260px;
  min-width: 0;
}

.hero-name-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}

.hero-display-name {
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--text-primary);
}

.hero-nickname {
  font-size: 0.85rem;
  font-weight: 500;
  color: var(--accent-cyan);
}

.hero-pronouns {
  font-size: 0.72rem;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 9999px;
  background: var(--accent-muted);
  color: var(--text-secondary);
}

.hero-bio-preview {
  font-size: 0.85rem;
  color: var(--text-secondary);
  line-height: 1.45;
  margin: 0 0 10px 0;
  word-break: break-word;
}

.hero-submeta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.meta-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.75rem;
  color: var(--text-muted);
}

.avatar-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.avatar-preset-strip {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 8px;
  border-top: 1px solid var(--liquid-glass-border);
}

.preset-label {
  font-size: 0.78rem;
  color: var(--text-secondary);
  font-weight: 500;
}

.preset-swatch {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2px solid var(--liquid-glass-border);
  cursor: pointer;
  padding: 0;
}

.preset-swatch:hover {
  border-color: var(--accent-cyan);
}

.preset-hint {
  font-size: 0.74rem;
  color: var(--text-muted);
  margin-left: auto;
}

.profile-form {
  background: var(--bg-card);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-shadow-sm);
  border-radius: var(--radius-md);
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.form-section {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.section-title-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.section-title {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--text-primary);
  margin: 0;
}

.char-counter {
  font-size: 0.75rem;
  color: var(--text-muted);
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

@media (max-width: 720px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}

.form-label {
  font-size: 0.82rem;
  font-weight: 500;
  color: var(--text-secondary);
}

.req {
  color: var(--accent-danger);
}

.form-input {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 14px;
  background: var(--glass-input);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.9rem;
  font-family: inherit;
}

.form-textarea {
  resize: vertical;
  min-height: 76px;
}

.form-input:focus {
  outline: none;
  background: var(--glass-input-focus);
  box-shadow: 0 0 0 2px var(--accent-cyan-glow);
}

.action-row {
  display: flex;
  justify-content: flex-end;
}

.security-handoff-card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 16px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.handoff-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 4px;
}

.handoff-desc {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 9px 16px;
  font-size: 0.86rem;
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

.btn-surface:hover:not(:disabled) {
  background: var(--btn-surface-hover-bg);
}

.btn-ghost-danger {
  background: var(--btn-danger-bg);
  color: var(--btn-danger-fg);
}

.btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.spinner {
  width: 15px;
  height: 15px;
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
