<script setup lang="ts">
import { onMounted } from "vue";
import { useAppStore } from "@vrm/app-core";
import StateView from "../../components/StateView.vue";
import StatusBadge from "../../components/StatusBadge.vue";
import AppIcon from "../../components/AppIcon.vue";

const store = useAppStore();

onMounted(() => {
  if (!store.state.diagnostics) {
    store.loadDiagnostics();
  }
});
</script>

<template>
  <div class="view-container">
    <div class="section-header">
      <div class="header-main">
        <div>
          <h2>System Diagnostics & Runtime State</h2>
          <p>Verified hardware, platform capabilities, and IPC connectivity.</p>
        </div>
        <button
          id="refresh-diagnostics-btn"
          class="refresh-btn"
          :disabled="store.state.isLoading"
          @click="store.loadDiagnostics()"
        >
          <AppIcon name="refresh" size="13" />
          <span>Refresh</span>
        </button>
      </div>
    </div>

    <!-- Loading State -->
    <StateView
      v-if="store.state.isLoading"
      type="loading"
      title="Probing Runtime Subsystems"
      description="Querying system capabilities and inter-process communication channels..."
    />

    <!-- Error State -->
    <StateView
      v-else-if="store.state.errorMessage"
      type="error"
      title="Diagnostics Probe Failed"
      :description="store.state.errorMessage"
      action-label="Retry Diagnostics Probe"
      @action="store.loadDiagnostics()"
    />

    <!-- Diagnostics Display -->
    <div v-else-if="store.state.diagnostics" class="diagnostics-content">
      <div class="grid-stats">
        <div class="stat-card">
          <span class="stat-label">Active Platform</span>
          <div class="stat-value-row">
            <span class="stat-value">{{
              store.state.diagnostics.platform.toUpperCase()
            }}</span>
            <StatusBadge
              :status="
                store.state.diagnostics.platform === 'electron'
                  ? 'active'
                  : 'ready'
              "
              :label="
                store.state.diagnostics.platform === 'electron'
                  ? 'Native Shell'
                  : 'Standalone Runtime'
              "
            />
          </div>
        </div>

        <div class="stat-card">
          <span class="stat-label">App Version</span>
          <span class="stat-value mono"
            >v{{ store.state.diagnostics.appVersion }}</span
          >
        </div>

        <div class="stat-card">
          <span class="stat-label">Build Environment</span>
          <span class="stat-value mono">{{
            store.state.diagnostics.environment
          }}</span>
        </div>

        <div class="stat-card">
          <span class="stat-label">Telemetry Timestamp</span>
          <span class="stat-value mono text-sm">{{
            store.state.diagnostics.timestamp
          }}</span>
        </div>
      </div>

      <div class="details-section">
        <h3>Platform Capability Flags</h3>
        <div class="capability-grid">
          <div class="cap-card">
            <span>Desktop Integration</span>
            <StatusBadge
              :status="
                store.state.diagnostics.capabilities.desktopIntegration
                  ? 'active'
                  : 'offline'
              "
              :label="
                store.state.diagnostics.capabilities.desktopIntegration
                  ? 'Supported'
                  : 'Not Available'
              "
            />
          </div>
          <div class="cap-card">
            <span>Local File System Access</span>
            <StatusBadge
              :status="
                store.state.diagnostics.capabilities.fileSystemAccess
                  ? 'active'
                  : 'offline'
              "
              :label="
                store.state.diagnostics.capabilities.fileSystemAccess
                  ? 'Available'
                  : 'Sandboxed'
              "
            />
          </div>
          <div class="cap-card">
            <span>Native Window Menus</span>
            <StatusBadge
              :status="
                store.state.diagnostics.capabilities.nativeMenus
                  ? 'active'
                  : 'offline'
              "
              :label="
                store.state.diagnostics.capabilities.nativeMenus
                  ? 'Enabled'
                  : 'System Managed'
              "
            />
          </div>
        </div>
      </div>

      <div v-if="store.state.diagnostics.os" class="details-section">
        <h3>Host Operating System</h3>
        <div class="os-info-box">
          <div class="info-item">
            <span class="info-k">OS Platform:</span>
            <span class="info-v mono">{{
              store.state.diagnostics.os.platform
            }}</span>
          </div>
          <div class="info-item">
            <span class="info-k">Architecture:</span>
            <span class="info-v mono">{{
              store.state.diagnostics.os.arch
            }}</span>
          </div>
          <div class="info-item">
            <span class="info-k">Release / Kernel:</span>
            <span class="info-v mono">{{
              store.state.diagnostics.os.release
            }}</span>
          </div>
        </div>
      </div>

      <div
        v-if="store.state.memoryOverview"
        id="autonomous-memory-telemetry-section"
        class="details-section"
      >
        <h3>Autonomous Memory Engine Telemetry</h3>
        <div class="os-info-box">
          <div class="info-item">
            <span class="info-k">Storage Mode:</span>
            <span class="info-v mono">{{
              store.state.memoryOverview.storageMode
            }}</span>
          </div>
          <div class="info-item">
            <span class="info-k">Topics / Active Claims:</span>
            <span class="info-v mono">
              {{ store.state.memoryOverview.counts.topics }} /
              {{ store.state.memoryOverview.counts.activeClaims }}
            </span>
          </div>
          <div class="info-item">
            <span class="info-k">Corroborated / Contested Claims:</span>
            <span class="info-v mono">
              {{ store.state.memoryOverview.counts.corroboratedClaims }} /
              {{ store.state.memoryOverview.counts.contestedClaims }}
            </span>
          </div>
          <div class="info-item">
            <span class="info-k">Active Synapses / Working Memory:</span>
            <span class="info-v mono">
              {{ store.state.memoryOverview.counts.synapses }} /
              {{ store.state.memoryOverview.counts.workingMemoryCount }}
            </span>
          </div>
          <div class="info-item">
            <span class="info-k">Learning Jobs (Pending / Dead-Letter):</span>
            <span class="info-v mono">
              {{ store.state.memoryOverview.counts.pendingJobsCount }} /
              {{ store.state.memoryOverview.counts.deadLetterJobsCount }}
            </span>
          </div>
          <div class="info-item">
            <span class="info-k">Pending Index Outbox / Events:</span>
            <span class="info-v mono">
              {{ store.state.memoryOverview.counts.pendingOutboxCount }} /
              {{ store.state.memoryOverview.counts.learningEventsCount }}
            </span>
          </div>
        </div>
      </div>

      <div class="details-section">
        <h3>Inter-Process Communication (IPC) Health</h3>
        <div class="ipc-card">
          <p>
            Verify round-trip latency and message deserialization across process
            boundaries using allowlisted IPC ping.
          </p>
          <div class="ipc-actions">
            <button
              id="ipc-ping-btn"
              class="action-btn"
              @click="store.executePing()"
            >
              Test IPC Ping
            </button>
            <span
              v-if="store.state.pingResult"
              id="ipc-ping-result"
              class="ping-output mono"
            >
              Result: {{ store.state.pingResult }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.view-container {
  width: 100%;
  max-width: 900px;
  margin: 0 auto;
  padding: clamp(20px, 4vw, 40px) clamp(14px, 3vw, 24px);
  box-sizing: border-box;
  min-width: 0;
}

.section-header {
  margin-bottom: 32px;
}

.header-main {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}

.section-header h2 {
  font-size: clamp(1.35rem, 3vw, 1.8rem);
  font-weight: 700;
  color: var(--text-primary);
  margin-bottom: 6px;
}

.section-header p {
  color: var(--text-secondary);
}

.refresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: none;
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
  font-weight: 500;
  transition: all var(--transition-fast);
  cursor: pointer;
}

.refresh-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
}

.grid-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr));
  gap: 16px;
  margin-bottom: 32px;
}

.stat-card {
  background: var(--bg-card);
  border: none;
  border-radius: var(--radius-md);
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.stat-label {
  font-size: 0.8rem;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  font-weight: 600;
}

.stat-value {
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--text-primary);
}

.stat-value-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.mono {
  font-family: var(--font-family-mono);
}

.text-sm {
  font-size: 0.85rem;
}

.details-section {
  margin-bottom: 28px;
}

.details-section h3 {
  font-size: 1.1rem;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 12px;
}

.capability-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
  gap: 12px;
}

.cap-card {
  background: var(--bg-card);
  border: none;
  border-radius: var(--radius-sm);
  padding: 14px 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.9rem;
  color: var(--text-secondary);
  min-width: 0;
}

.os-info-box {
  background: var(--bg-card);
  border: none;
  border-radius: var(--radius-sm);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.info-item {
  display: flex;
  justify-content: space-between;
  font-size: 0.9rem;
  flex-wrap: wrap;
  gap: 8px;
}

.info-k {
  color: var(--text-muted);
}

.info-v {
  color: var(--text-primary);
  word-break: break-all;
}

.ipc-card {
  background: var(--bg-card);
  border: none;
  border-radius: var(--radius-md);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ipc-card p {
  color: var(--text-secondary);
  font-size: 0.9rem;
}

.ipc-actions {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.action-btn {
  padding: 8px 18px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  font-weight: 600;
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
  border: none;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.action-btn:hover {
  opacity: 0.9;
}

.ping-output {
  color: var(--accent-success);
  font-size: 0.9rem;
}
</style>
