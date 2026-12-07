<script setup lang="ts">
import type { MemoryClaimDTO } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";

defineProps<{
  trashItems: MemoryClaimDTO[];
  confirmingForgetAll: boolean;
  exportedBundleJson: string | null;
  exportedChecksum: string | null;
  restoreInputJson: string;
}>();

const emit = defineEmits<{
  restoreTrash: [claimId: string];
  hardForget: [claimId: string];
  exportBackup: [];
  forgetAll: [];
  setConfirmingForgetAll: [confirming: boolean];
  "update:restoreInputJson": [value: string];
  restoreBackup: [];
}>();
</script>

<template>
  <div id="area-trash" class="settings-stack">
    <div class="inspector-section no-top-border">
      <h4>Trash Center (Soft-Forgotten Claims)</h4>
      <div v-if="trashItems.length === 0" class="empty-mini">
        Trash is empty.
      </div>
      <div v-else class="log-list">
        <div v-for="item in trashItems" :key="item.id" class="sub-card">
          <p class="sub-card-body">{{ item.statement }}</p>
          <div class="trash-actions-row">
            <button
              type="button"
              class="ctrl-btn btn-confirm restore-trash-btn"
              @click="emit('restoreTrash', item.id)"
            >
              <AppIcon name="rotate-ccw" size="13" />
              <span>Restore</span>
            </button>
            <button
              type="button"
              class="ctrl-btn btn-danger"
              @click="emit('hardForget', item.id)"
            >
              <AppIcon name="flame" size="13" />
              <span>Purge Forever</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="inspector-section">
      <h4>Verified Backup &amp; Global Purge</h4>
      <div class="backup-btn-row">
        <button
          id="export-backup-btn"
          type="button"
          class="ctrl-btn btn-surface"
          @click="emit('exportBackup')"
        >
          <AppIcon name="download" size="14" />
          <span>Export SHA-256 JSON</span>
        </button>

        <div v-if="confirmingForgetAll" class="inline-confirm-btns">
          <button
            id="confirm-forget-all-btn"
            type="button"
            class="ctrl-btn btn-danger"
            @click="emit('forgetAll')"
          >
            <AppIcon name="flame" size="14" />
            <span>Confirm Purge All</span>
          </button>
          <button
            type="button"
            class="ctrl-btn btn-surface"
            @click="emit('setConfirmingForgetAll', false)"
          >
            <span>Cancel</span>
          </button>
        </div>
        <button
          v-else
          id="forget-all-btn"
          type="button"
          class="ctrl-btn btn-danger"
          @click="emit('setConfirmingForgetAll', true)"
        >
          <AppIcon name="trash" size="14" />
          <span>Forget All Memories</span>
        </button>
      </div>

      <div v-if="exportedBundleJson" class="backup-preview">
        <p v-if="exportedChecksum" class="mono text-xs">
          SHA-256: {{ exportedChecksum }}
        </p>
        <textarea
          id="exported-backup-textarea"
          readonly
          rows="4"
          class="backup-textarea mono"
          :value="exportedBundleJson"
        />
      </div>

      <div class="restore-box">
        <label for="restore-backup-textarea">
          Restore Verified Backup JSON (Blocked by Hard-Forget Tombstones):
        </label>
        <textarea
          id="restore-backup-textarea"
          :value="restoreInputJson"
          rows="3"
          class="backup-textarea mono"
          placeholder="Paste verified SHA-256 bundle JSON here..."
          @input="
            emit(
              'update:restoreInputJson',
              ($event.target as HTMLTextAreaElement).value,
            )
          "
        />
        <button
          id="restore-backup-btn"
          type="button"
          class="ctrl-btn btn-info"
          @click="emit('restoreBackup')"
        >
          <AppIcon name="upload" size="14" />
          <span>Verify Checksum &amp; Restore</span>
        </button>
      </div>
    </div>
  </div>
</template>
