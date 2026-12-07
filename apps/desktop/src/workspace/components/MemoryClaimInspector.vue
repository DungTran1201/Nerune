<script setup lang="ts">
import type {
  ClaimDetailResponseDTO,
  MemoryClaimDTO,
  MemorySynapseDTO,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import { formatMemoryDate } from "../memory/memory-view-constants.js";

defineProps<{
  detail: ClaimDetailResponseDTO;
  confirmingHardForgetId: string | null;
  agentLabel: (agentId: string | null) => string;
}>();

const emit = defineEmits<{
  close: [];
  feedback: [claimId: string, action: "corroborate" | "contest"];
  toggleVisibility: [claim: MemoryClaimDTO];
  softForget: [claimId: string];
  hardForget: [claimId: string];
  setConfirmHardForget: [claimId: string | null];
  selectSynapse: [synapse: MemorySynapseDTO];
}>();
</script>

<template>
  <section id="claim-inspector-panel" class="flyout-body">
    <header class="flyout-header">
      <div class="flyout-title-stack">
        <span class="domain-pill">
          {{ detail.topic?.label || "Memory Claim" }}
        </span>
        <h3>Neural Node Details</h3>
      </div>
      <button
        id="close-claim-inspector-btn"
        type="button"
        class="ctrl-btn btn-icon-only"
        title="Close Detail Window"
        aria-label="Close Neural Detail Window"
        @click="emit('close')"
      >
        <AppIcon name="close" size="15" />
      </button>
    </header>

    <div class="flyout-scroll">
      <p class="inspector-statement">{{ detail.claim.statement }}</p>

      <div class="inspector-meta-grid">
        <div>
          <strong>Trust:</strong>
          <span :class="['trust-pill', detail.claim.trustState]">
            {{ detail.claim.trustState }}
          </span>
        </div>
        <div>
          <strong>Scope:</strong>
          <span>{{ detail.claim.visibilityScope }}</span>
        </div>
        <div>
          <strong>Provenance:</strong>
          <span>{{ detail.claim.provenanceSource }}</span>
        </div>
        <div>
          <strong>Confidence:</strong>
          <span>{{ Math.round(detail.claim.confidence * 100) }}%</span>
        </div>
        <div>
          <strong>Agent:</strong>
          <span>{{ agentLabel(detail.claim.learnedByAgentId) }}</span>
        </div>
        <div>
          <strong>Updated:</strong>
          <span>{{ formatMemoryDate(detail.claim.updatedAt) }}</span>
        </div>
      </div>

      <div class="flyout-actions-panel">
        <h4>Neural Governance Actions</h4>
        <div class="action-buttons-grid">
          <button
            type="button"
            class="ctrl-btn btn-confirm corroborate-btn"
            aria-label="Corroborate Claim"
            @click="emit('feedback', detail.claim.id, 'corroborate')"
          >
            <AppIcon name="check-circle" size="14" />
            <span>Corroborate</span>
          </button>
          <button
            type="button"
            class="ctrl-btn btn-contest"
            aria-label="Contest Claim"
            @click="emit('feedback', detail.claim.id, 'contest')"
          >
            <AppIcon name="alert" size="14" />
            <span>Contest</span>
          </button>
          <button
            type="button"
            class="ctrl-btn btn-visibility toggle-visibility-btn"
            aria-label="Toggle Visibility Scope"
            @click="emit('toggleVisibility', detail.claim)"
          >
            <AppIcon
              :name="
                detail.claim.visibilityScope === 'user_private'
                  ? 'eye'
                  : 'eye-off'
              "
              size="14"
            />
            <span>
              {{
                detail.claim.visibilityScope === "user_private"
                  ? "Unhide"
                  : "Hide"
              }}
            </span>
          </button>
          <button
            type="button"
            class="ctrl-btn btn-soft-forget soft-forget-btn"
            aria-label="Move Claim to Trash"
            @click="emit('softForget', detail.claim.id)"
          >
            <AppIcon name="archive" size="14" />
            <span>Soft Forget</span>
          </button>
        </div>

        <div
          v-if="confirmingHardForgetId === detail.claim.id"
          class="inline-confirm-bar"
        >
          <span class="confirm-prompt">Irreversible purge + tombstone?</span>
          <div class="inline-confirm-btns">
            <button
              type="button"
              class="ctrl-btn btn-danger btn-confirm-forget"
              aria-label="Confirm Permanent Purge"
              @click="emit('hardForget', detail.claim.id)"
            >
              <AppIcon name="flame" size="14" />
              <span>Confirm Purge</span>
            </button>
            <button
              type="button"
              class="ctrl-btn btn-surface btn-cancel-delete"
              aria-label="Cancel Permanent Purge"
              @click="emit('setConfirmHardForget', null)"
            >
              <AppIcon name="close" size="14" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
        <button
          v-else
          type="button"
          class="ctrl-btn btn-danger hard-forget-btn full-width-action"
          aria-label="Hard Forget Claim Permanently"
          @click="emit('setConfirmHardForget', detail.claim.id)"
        >
          <AppIcon name="flame" size="14" />
          <span>Hard Forget Permanently</span>
        </button>
      </div>

      <div class="inspector-section">
        <h4>Evidence Excerpts ({{ detail.evidence.length }})</h4>
        <div v-for="ev in detail.evidence" :key="ev.id" class="sub-card">
          <div class="sub-card-meta">
            <span>
              {{ ev.actor }} · {{ ev.stance }} · {{ ev.provenanceSource }}
            </span>
            <span>{{ formatMemoryDate(ev.capturedAt) }}</span>
          </div>
          <p v-if="ev.sourceLocator" class="text-xs mono">
            Source: {{ ev.sourceLocator }}
          </p>
          <p class="sub-card-body">{{ ev.excerpt }}</p>
        </div>
      </div>

      <div class="inspector-section">
        <h4>Version History ({{ detail.versions.length }})</h4>
        <div v-for="ver in detail.versions" :key="ver.id" class="sub-card">
          <span class="mono">
            v{{ ver.versionNumber }} · {{ ver.trustStateSnapshot }} ·
            {{ ver.changeReason }}
          </span>
          <p class="sub-card-body">{{ ver.statementSnapshot }}</p>
        </div>
      </div>

      <div class="inspector-section">
        <h4>Connected Synapses ({{ detail.synapses.length }})</h4>
        <div v-if="detail.synapses.length === 0" class="empty-mini">
          No linked synapses on this node.
        </div>
        <button
          v-for="syn in detail.synapses"
          :key="syn.id"
          type="button"
          class="synapse-jump-btn"
          @click="emit('selectSynapse', syn)"
        >
          <span class="mono">
            {{ syn.relType }} ({{ Math.round(syn.weight * 100) }}%)
          </span>
          <AppIcon name="chevron-right" size="14" />
        </button>
      </div>
    </div>
  </section>
</template>
