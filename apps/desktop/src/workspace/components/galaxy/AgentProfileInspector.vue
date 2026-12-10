<script setup lang="ts">
import type { StarDefinition } from "../../galaxy/domain/celestial-body-model";

defineProps<{
  star: StarDefinition;
  systemName: string;
  role: string;
}>();
</script>

<template>
  <div id="galaxy-profile-inspector" class="profile-inspector">
    <div class="header-block">
      <div class="badges-row">
        <span class="type-badge">CENTRAL STAR · AGENT PROFILE</span>
        <span v-if="star.isDemo" class="demo-badge">DEMO</span>
        <span v-else class="live-badge">SAVED</span>
      </div>
      <h4>{{ star.profile.name }}</h4>
      <p class="role-line">{{ systemName }} · {{ role }}</p>
      <p class="desc-line">{{ star.profile.description }}</p>
    </div>

    <div class="kv-grid">
      <div class="kv-item">
        <span class="kv-label">Spectral Class</span>
        <span class="kv-val">Type {{ star.spectralType }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Preferred Provider</span>
        <span class="kv-val">{{ star.profile.preferredProvider }}</span>
      </div>
      <div class="kv-item full">
        <span class="kv-label">Preferred Model (Read-Only)</span>
        <span class="kv-val mono">{{ star.profile.preferredModel }}</span>
      </div>
    </div>

    <div class="field-card">
      <div class="field-label">Personality</div>
      <div class="field-body">{{ star.profile.personality || "—" }}</div>
    </div>

    <div class="field-card">
      <div class="field-label">Conversational Style</div>
      <div class="field-body">
        {{ star.profile.conversationalStyle || "—" }}
      </div>
    </div>

    <div class="field-card">
      <div class="field-label">System Instructions</div>
      <div class="field-body mono">
        {{ star.profile.systemInstructions || "—" }}
      </div>
    </div>

    <div class="field-card">
      <div class="field-label">Behavior Attributes</div>
      <ul class="attr-list">
        <li>
          <span>Proactive Engagement</span>
          <strong>{{
            star.profile.behaviorPreferences.proactiveEngagement
              ? "Enabled"
              : "Disabled"
          }}</strong>
        </li>
        <li>
          <span>Memory Retention</span>
          <strong>{{
            star.profile.behaviorPreferences.memoryRetention
              ? "Enabled"
              : "Disabled"
          }}</strong>
        </li>
        <li>
          <span>Expressiveness</span>
          <strong>{{ star.profile.behaviorPreferences.expressiveness }}</strong>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.profile-inspector {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.badges-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #fde047;
}

.demo-badge {
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.16);
  color: #7dd3fc;
}

.live-badge {
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
}

.header-block h4 {
  margin: 0;
  font-size: 0.96rem;
  color: #f8fafc;
}

.role-line {
  margin: 2px 0 4px;
  font-size: 0.72rem;
  color: #7dd3fc;
}

.desc-line {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.45;
  color: #cbd5e1;
}

.kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.kv-item {
  padding: 8px;
  border-radius: 7px;
  background: rgba(15, 23, 42, 0.68);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.kv-item.full {
  grid-column: span 2;
}

.kv-label {
  font-size: 0.65rem;
  color: #94a3b8;
}

.kv-val {
  font-size: 0.75rem;
  color: #f8fafc;
  font-weight: 600;
}

.mono {
  font-family: var(--font-family-mono);
}

.field-card {
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.62);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field-label {
  font-size: 0.66rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #94a3b8;
}

.field-body {
  font-size: 0.75rem;
  line-height: 1.45;
  color: #e2e8f0;
  white-space: pre-wrap;
}

.attr-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.73rem;
  color: #cbd5e1;
}

.attr-list li {
  display: flex;
  justify-content: space-between;
}
</style>
