<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  EpistemicStatus,
  MemoryItem,
  Neuron,
  NeuronCategory,
  NeuronLifecycleStatus,
  PrivacyClassification,
  Synapse,
  SynapseRelationshipType,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import NeuralGraphCanvas from "../components/NeuralGraphCanvas.vue";

const store = useAppStore();

const viewMode = ref<"list" | "graph">("list");
const searchQuery = ref("");
const categoryFilter = ref<string>("all");
const epistemicFilter = ref<string>("all");
const lifecycleFilter = ref<NeuronLifecycleStatus | "all_non_deleted">(
  "active",
);
const pageLimit = ref(40);

const showAddModal = ref(false);
const newContent = ref("");
const newCategory = ref<NeuronCategory>("fact");
const newScope = ref<"global" | "agent">("global");
const newPrivacy = ref<PrivacyClassification>("standard");
const newImportance = ref(0.7);

const showLinkSynapseForm = ref(false);
const synSourceId = ref("");
const synTargetId = ref("");
const synType = ref<SynapseRelationshipType>("related_to");
const synSummary = ref("");

const editingNeuronId = ref<string | null>(null);
const editContent = ref("");
const editCategory = ref<NeuronCategory>("fact");
const editPrivacy = ref<PrivacyClassification>("standard");
const editImportance = ref(0.7);

const saveNotice = ref<string | null>(null);
const errorMessage = ref<string | null>(null);
const confirmingClearAll = ref(false);
const confirmingDeleteId = ref<string | null>(null);

const activeAgent = computed(() => {
  return (
    store.state.agents.find((a) => a.id === store.state.activeAgentId) ||
    store.state.agents[0]
  );
});

const isMemoryRetentionDisabled = computed(() => {
  return activeAgent.value?.behaviorPreferences?.memoryRetention === false;
});

const hasGraphSnapshot = computed(() => store.state.memoryGraph !== null);

const graphNeurons = computed<Neuron[]>(() => {
  const list = store.state.memoryGraph?.neurons || [];
  const q = searchQuery.value.toLowerCase().trim();
  return list.filter((n) => {
    if (
      lifecycleFilter.value !== "all_non_deleted" &&
      n.lifecycleStatus !== lifecycleFilter.value
    ) {
      return false;
    }
    if (categoryFilter.value !== "all" && n.category !== categoryFilter.value) {
      return false;
    }
    if (
      epistemicFilter.value !== "all" &&
      n.epistemicStatus !== epistemicFilter.value
    ) {
      return false;
    }
    if (!q) return true;
    return (
      n.content.toLowerCase().includes(q) ||
      n.category.toLowerCase().includes(q) ||
      (n.subjectKey && n.subjectKey.toLowerCase().includes(q)) ||
      n.topicTags.some((t) => t.toLowerCase().includes(q))
    );
  });
});

const pagedGraphNeurons = computed(() =>
  graphNeurons.value.slice(0, pageLimit.value),
);

const filteredLegacyMemories = computed(() => {
  const q = searchQuery.value.toLowerCase().trim();
  return store.state.memories.filter((m) => {
    if (categoryFilter.value !== "all" && m.category !== categoryFilter.value) {
      return false;
    }
    if (!q) return true;
    return (
      m.content.toLowerCase().includes(q) ||
      m.category.toLowerCase().includes(q) ||
      Boolean(m.agentId && m.agentId.toLowerCase().includes(q))
    );
  });
});

const totalStoredCount = computed(() => {
  if (store.state.memoryGraph) {
    return store.state.memoryGraph.totalNeurons;
  }
  return store.state.memories.length;
});

const selectedDetail = computed(() => store.state.selectedNeuronDetail);

onMounted(() => {
  if (store.state.isAuthenticated) {
    store.fetchMemoryGraph({ lifecycleStatus: "all_non_deleted", limit: 150 });
  }
});

function showTransientNotice(msg: string) {
  saveNotice.value = msg;
  setTimeout(() => {
    if (saveNotice.value === msg) saveNotice.value = null;
  }, 2500);
}

function coerceLegacyCat(cat: NeuronCategory): MemoryItem["category"] {
  if (
    cat === "preference" ||
    cat === "fact" ||
    cat === "habit" ||
    cat === "interaction"
  ) {
    return cat;
  }
  return "fact";
}

async function handleAddMemory() {
  const content = newContent.value.trim();
  if (!content) {
    errorMessage.value = "Memory content cannot be empty";
    return;
  }
  errorMessage.value = null;
  const targetAgentId =
    newScope.value === "agent" ? activeAgent.value?.id : undefined;

  try {
    if (hasGraphSnapshot.value && store.state.isAuthenticated) {
      await store.createGraphNeuron({
        content,
        category: newCategory.value,
        privacyClassification: newPrivacy.value,
        importance: newImportance.value,
        epistemicStatus: "confirmed",
        agentId: targetAgentId ?? null,
      });
    } else {
      await store.addMemory(
        content,
        coerceLegacyCat(newCategory.value),
        targetAgentId,
      );
    }
    newContent.value = "";
    showAddModal.value = false;
    showTransientNotice("Memory stored securely");
  } catch (err: any) {
    errorMessage.value = err?.message || "Failed to store memory";
  }
}

function requestDeleteMemory(id: string) {
  confirmingDeleteId.value = id;
}

function cancelDeleteMemory() {
  confirmingDeleteId.value = null;
}

async function executeDeleteMemory(id: string, isNeuron = false) {
  try {
    if (isNeuron && hasGraphSnapshot.value) {
      await store.deleteGraphNeuron(id);
    } else {
      await store.deleteMemory(id);
    }
    confirmingDeleteId.value = null;
    showTransientNotice("Memory deleted");
  } catch (err: any) {
    errorMessage.value = err?.message || "Failed to delete memory";
  }
}

function openClearAllModal() {
  confirmingClearAll.value = true;
}

function cancelClearAll() {
  confirmingClearAll.value = false;
}

async function executeClearAll() {
  await store.clearAllMemories();
  confirmingClearAll.value = false;
  showTransientNotice("All memories cleared");
}

async function inspectNeuron(neuronId: string) {
  editingNeuronId.value = null;
  await store.fetchNeuronDetail(neuronId);
}

function startEditingNeuron(neuron: Neuron) {
  editingNeuronId.value = neuron.id;
  editContent.value = neuron.content;
  editCategory.value = neuron.category;
  editPrivacy.value = neuron.privacyClassification;
  editImportance.value = neuron.importance;
}

async function saveNeuronEdit(neuronId: string) {
  if (!editContent.value.trim()) {
    errorMessage.value = "Neuron content cannot be empty";
    return;
  }
  errorMessage.value = null;
  try {
    await store.updateGraphNeuron(neuronId, {
      content: editContent.value.trim(),
      category: editCategory.value,
      privacyClassification: editPrivacy.value,
      importance: editImportance.value,
      changeReason: "user_vault_edit",
    });
    editingNeuronId.value = null;
    showTransientNotice("Neuron updated");
  } catch (err: any) {
    errorMessage.value = err?.message || "Failed to update neuron";
  }
}

async function handleConfirmCandidate(neuronId: string) {
  try {
    await store.confirmGraphNeuron(neuronId);
    showTransientNotice("Candidate confirmed as verified truth");
  } catch (err: any) {
    errorMessage.value = err?.message || "Failed to confirm candidate";
  }
}

async function handleToggleArchive(neuron: Neuron) {
  const nextStatus: NeuronLifecycleStatus =
    neuron.lifecycleStatus === "archived" ? "active" : "archived";
  try {
    await store.updateGraphNeuron(neuron.id, {
      lifecycleStatus: nextStatus,
      changeReason:
        nextStatus === "archived" ? "user_archived" : "user_restored",
    });
    showTransientNotice(
      nextStatus === "archived" ? "Neuron archived" : "Neuron restored",
    );
  } catch (err: any) {
    errorMessage.value = err?.message || "Failed to update lifecycle status";
  }
}

async function handleCreateSynapse() {
  if (!synSourceId.value || !synTargetId.value) {
    errorMessage.value = "Select both source and target neurons";
    return;
  }
  errorMessage.value = null;
  try {
    await store.createGraphSynapse({
      sourceNeuronId: synSourceId.value,
      targetNeuronId: synTargetId.value,
      relationshipType: synType.value,
      provenanceSummary: synSummary.value.trim() || "User-defined relationship",
    });
    showLinkSynapseForm.value = false;
    synSummary.value = "";
    showTransientNotice("Synapse relationship created");
  } catch (err: any) {
    errorMessage.value = err?.message || "Failed to create synapse";
  }
}

async function handleDeleteSynapse(synapse: Synapse) {
  try {
    await store.deleteGraphSynapse(synapse.id);
    showTransientNotice("Synapse removed");
  } catch (err: any) {
    errorMessage.value = err?.message || "Failed to delete synapse";
  }
}

async function handleReconcile() {
  try {
    await store.reconcileMemoryGraph();
    showTransientNotice("Memory indexes reconciled");
  } catch (err: any) {
    errorMessage.value = err?.message || "Reconciliation failed";
  }
}

function formatDate(iso?: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString();
  } catch {
    return "";
  }
}

function getAgentName(agentId?: string | null): string {
  if (!agentId) return "Global";
  const agent = store.state.agents.find((a) => a.id === agentId);
  return agent ? agent.name : "Agent-Scoped";
}

function closeInspector() {
  store.state.selectedNeuronDetail = null;
  editingNeuronId.value = null;
}

function formatEpistemic(status: EpistemicStatus): string {
  if (status === "user_stated") return "user-stated";
  return status;
}
</script>

<template>
  <div class="view-container">
    <div class="section-header">
      <div>
        <h2>Memory & Privacy Vault</h2>
        <p>
          Inspect, manage, and audit personalized Neural Memory Graph knowledge
          remembered by your companion.
        </p>
      </div>

      <div class="header-actions">
        <button
          id="memory-add-btn"
          class="btn-primary"
          @click="showAddModal = !showAddModal"
        >
          {{ showAddModal ? "Close" : "+ New Memory" }}
        </button>
        <button
          v-if="hasGraphSnapshot && graphNeurons.length >= 2"
          id="memory-link-synapse-btn"
          class="btn-secondary"
          @click="showLinkSynapseForm = !showLinkSynapseForm"
        >
          {{ showLinkSynapseForm ? "Close Linker" : "+ Link Synapse" }}
        </button>
        <button
          v-if="totalStoredCount > 0 || store.state.memories.length > 0"
          id="memory-clear-all-btn"
          class="btn-danger"
          @click="openClearAllModal"
        >
          Clear All
        </button>
      </div>
    </div>

    <!-- User notices -->
    <div v-if="saveNotice" class="feedback-banner success-banner">
      {{ saveNotice }}
    </div>
    <div
      v-if="errorMessage || store.state.memoryGraphError"
      class="feedback-banner error-banner"
    >
      {{ errorMessage || store.state.memoryGraphError }}
    </div>

    <!-- Retention Paused Warning -->
    <div v-if="isMemoryRetentionDisabled" class="retention-warning-card">
      <div class="warning-icon">⚠️</div>
      <div class="warning-text">
        <h4>Memory Retention Paused</h4>
        <p>
          Memory retention is currently turned off for
          <strong>{{ activeAgent?.name || "your active agent" }}</strong
          >. Stored memories will not be retrieved or sent to AI model providers
          during chat.
        </p>
      </div>
    </div>

    <!-- Truthful Privacy Banner -->
    <div class="privacy-card">
      <div class="privacy-icon"><AppIcon name="security" size="20" /></div>
      <div class="privacy-text">
        <h4>Local Storage & Sandboxed Memory Capsule</h4>
        <p>
          Memories are stored locally in your private SQLite database on this
          computer. Relevant active memories (excluding
          <code>restricted</code> records) are compiled into a
          provider-agnostic, prompt-injection-guarded
          <code>MemoryCapsule</code> when chatting. AI inferences remain
          unconfirmed until you explicitly approve them.
        </p>
      </div>
    </div>

    <!-- Neural Graph Stats & Mode Switcher -->
    <div v-if="store.state.memoryGraph" class="graph-stats-strip">
      <div class="stat-chip">
        <span class="stat-num">{{
          store.state.memoryGraph.stats.activeCount
        }}</span>
        <span class="stat-lbl">Active Neurons</span>
      </div>
      <div class="stat-chip">
        <span class="stat-num">{{
          store.state.memoryGraph.totalSynapses
        }}</span>
        <span class="stat-lbl">Synapses</span>
      </div>
      <div class="stat-chip">
        <span class="stat-num">{{
          store.state.memoryGraph.stats.candidateCount
        }}</span>
        <span class="stat-lbl">Unverified Candidates</span>
      </div>
      <div class="stat-chip">
        <span class="stat-num">{{
          store.state.memoryGraph.stats.supersededCount +
          store.state.memoryGraph.stats.archivedCount
        }}</span>
        <span class="stat-lbl">Historical / Archived</span>
      </div>
      <button
        v-if="
          store.state.memoryGraph.stats.failedOutboxCount > 0 ||
          store.state.memoryGraph.stats.pendingOutboxCount > 0
        "
        type="button"
        class="btn-secondary"
        @click="handleReconcile"
      >
        Rebuild Indexes ({{
          store.state.memoryGraph.stats.failedOutboxCount +
          store.state.memoryGraph.stats.pendingOutboxCount
        }})
      </button>
    </div>

    <div id="memory-view-tabs" class="view-mode-bar">
      <div class="mode-tabs">
        <button
          id="tab-vault-list"
          type="button"
          :class="['mode-tab', { active: viewMode === 'list' }]"
          @click="viewMode = 'list'"
        >
          Vault List
        </button>
        <button
          id="tab-neural-graph"
          type="button"
          :class="['mode-tab', { active: viewMode === 'graph' }]"
          @click="viewMode = 'graph'"
        >
          Neural Graph
        </button>
      </div>

      <div class="filter-controls">
        <select
          v-model="categoryFilter"
          aria-label="Filter by category"
          class="custom-select compact"
        >
          <option value="all">All Categories</option>
          <option value="identity">Identity</option>
          <option value="preference">Preference</option>
          <option value="fact">Fact</option>
          <option value="habit">Habit</option>
          <option value="goal">Goal</option>
          <option value="constraint">Constraint</option>
          <option value="relationship">Relationship</option>
          <option value="episode">Episode</option>
          <option value="skill_context">Skill Context</option>
          <option value="interaction">Interaction</option>
        </select>

        <select
          v-if="hasGraphSnapshot"
          v-model="epistemicFilter"
          aria-label="Filter by epistemic status"
          class="custom-select compact"
        >
          <option value="all">All Certainty</option>
          <option value="confirmed">Confirmed</option>
          <option value="user_stated">User-Stated</option>
          <option value="inferred">Inferred</option>
          <option value="candidate">Candidate</option>
        </select>

        <select
          v-if="hasGraphSnapshot"
          v-model="lifecycleFilter"
          aria-label="Filter by lifecycle"
          class="custom-select compact"
        >
          <option value="active">Active Only</option>
          <option value="superseded">Superseded</option>
          <option value="archived">Archived</option>
          <option value="all_non_deleted">All Non-Deleted</option>
        </select>
      </div>
    </div>

    <!-- Clear All Confirmation Modal -->
    <div v-if="confirmingClearAll" class="confirmation-modal-backdrop">
      <div class="confirmation-modal">
        <h3>Clear All Memories?</h3>
        <p>
          Are you sure you want to permanently erase all stored companion
          neurons, synapses, and memories? This action cannot be undone.
        </p>
        <div class="modal-actions">
          <button class="btn-secondary" @click="cancelClearAll">Cancel</button>
          <button
            id="confirm-clear-all-btn"
            class="btn-danger-confirm"
            @click="executeClearAll"
          >
            Yes, Clear All Memories
          </button>
        </div>
      </div>
    </div>

    <!-- Add memory / neuron form -->
    <div v-if="showAddModal" class="add-memory-card">
      <h3>Add Explicit Memory Neuron</h3>
      <div class="form-grid">
        <div class="form-group">
          <label>Category</label>
          <select v-model="newCategory" class="custom-select">
            <option value="preference">Preference</option>
            <option value="fact">Fact</option>
            <option value="identity">Identity</option>
            <option value="habit">Habit</option>
            <option value="goal">Goal</option>
            <option value="constraint">Constraint</option>
            <option value="relationship">Relationship</option>
            <option value="interaction">Interaction</option>
          </select>
        </div>

        <div class="form-group">
          <label>Scope</label>
          <select v-model="newScope" class="custom-select">
            <option value="global">All Agents (Global)</option>
            <option value="agent">
              {{ activeAgent?.name || "Active Agent" }} Only
            </option>
          </select>
        </div>

        <div class="form-group">
          <label>Privacy Policy</label>
          <select v-model="newPrivacy" class="custom-select">
            <option value="standard">Standard (Recalled in Chat)</option>
            <option value="public_profile">Public Profile</option>
            <option value="sensitive">Sensitive</option>
            <option value="restricted">
              Restricted (Never Sent to LLM Providers)
            </option>
          </select>
        </div>

        <div class="form-group">
          <label>Importance ({{ Math.round(newImportance * 100) }}%)</label>
          <input
            v-model.number="newImportance"
            type="range"
            min="0.1"
            max="1"
            step="0.05"
          />
        </div>

        <div class="form-group full-width">
          <label>Memory Statement</label>
          <input
            v-model="newContent"
            class="custom-input"
            placeholder="e.g. Prefers answers formatted with concise bullet points"
            @keyup.enter="handleAddMemory"
          />
        </div>
      </div>
      <div class="modal-actions">
        <button class="btn-primary" @click="handleAddMemory">
          Save Memory
        </button>
      </div>
    </div>

    <!-- Link Synapse Form -->
    <div v-if="showLinkSynapseForm && hasGraphSnapshot" class="add-memory-card">
      <h3>Create Neural Synapse Relationship</h3>
      <div class="form-grid">
        <div class="form-group">
          <label>Source Neuron</label>
          <select
            id="synapse-source-select"
            v-model="synSourceId"
            class="custom-select"
          >
            <option value="">Select source...</option>
            <option v-for="n in graphNeurons" :key="n.id" :value="n.id">
              [{{ n.category }}] {{ n.summary }}
            </option>
          </select>
        </div>

        <div class="form-group">
          <label>Relationship Type</label>
          <select
            id="synapse-type-select"
            v-model="synType"
            class="custom-select"
          >
            <option value="related_to">related_to</option>
            <option value="supports">supports</option>
            <option value="depends_on">depends_on</option>
            <option value="part_of">part_of</option>
            <option value="derived_from">derived_from</option>
            <option value="associated_with">associated_with</option>
            <option value="contradicts">contradicts</option>
            <option value="supersedes">supersedes</option>
          </select>
        </div>

        <div class="form-group full-width">
          <label>Target Neuron</label>
          <select
            id="synapse-target-select"
            v-model="synTargetId"
            class="custom-select"
          >
            <option value="">Select target...</option>
            <option v-for="n in graphNeurons" :key="n.id" :value="n.id">
              [{{ n.category }}] {{ n.summary }}
            </option>
          </select>
        </div>

        <div class="form-group full-width">
          <label>Provenance / Reason (Optional)</label>
          <input
            v-model="synSummary"
            class="custom-input"
            placeholder="Why are these two memories linked?"
          />
        </div>
      </div>
      <div class="modal-actions">
        <button
          id="save-synapse-btn"
          class="btn-primary"
          @click="handleCreateSynapse"
        >
          Create Synapse
        </button>
      </div>
    </div>

    <!-- Search bar -->
    <div class="search-bar">
      <input
        v-model="searchQuery"
        type="search"
        class="search-input"
        placeholder="Filter memories by keyword, category, tag, or scope..."
      />
    </div>

    <!-- Loading state -->
    <div
      v-if="store.state.memoryGraphLoading && !hasGraphSnapshot"
      class="empty-card"
    >
      <p>Loading Neural Memory Graph...</p>
    </div>

    <!-- Interactive Graph Mode -->
    <div v-else-if="viewMode === 'graph'">
      <NeuralGraphCanvas
        :neurons="graphNeurons"
        :synapses="store.state.memoryGraph?.synapses || []"
        :selected-neuron-id="selectedDetail?.neuron.id || null"
        @select-neuron="inspectNeuron"
      />
    </div>

    <!-- Vault List Mode (Graph-backed when snapshot loaded, Legacy fallback otherwise) -->
    <div v-if="viewMode === 'list'" class="memories-list">
      <template v-if="hasGraphSnapshot">
        <div v-if="pagedGraphNeurons.length === 0" class="empty-card">
          <p>No memory records found.</p>
        </div>

        <div
          v-for="neuron in pagedGraphNeurons"
          :key="neuron.id"
          class="memory-card"
          :data-neuron-card="neuron.id"
        >
          <div class="memory-meta">
            <span :class="['category-pill', neuron.category]">{{
              neuron.category
            }}</span>
            <span :class="['epistemic-pill', neuron.epistemicStatus]">
              {{ formatEpistemic(neuron.epistemicStatus) }}
            </span>
            <span
              v-if="neuron.lifecycleStatus !== 'active'"
              class="lifecycle-pill"
            >
              {{ neuron.lifecycleStatus }}
            </span>
            <span
              v-if="neuron.privacyClassification !== 'standard'"
              class="privacy-pill"
            >
              {{ neuron.privacyClassification }}
            </span>
            <span class="scope-pill">{{ getAgentName(neuron.agentId) }}</span>
            <span class="date-tag">
              Created: {{ formatDate(neuron.createdAt) }}
            </span>
            <span v-if="neuron.lastAccessedAt" class="recalled-tag">
              Recalled: {{ formatDate(neuron.lastAccessedAt) }}
            </span>
            <span class="confidence-tag">
              Confidence: {{ Math.round(neuron.confidence * 100) }}% · v{{
                neuron.version
              }}
            </span>
          </div>

          <p class="memory-content">{{ neuron.content }}</p>

          <div v-if="neuron.topicTags.length > 0" class="tag-row">
            <span v-for="t in neuron.topicTags" :key="t" class="topic-tag">
              #{{ t }}
            </span>
          </div>

          <div class="memory-footer">
            <div class="left-card-actions">
              <button
                type="button"
                class="action-link-btn"
                @click="inspectNeuron(neuron.id)"
              >
                Inspect & Provenance
              </button>
              <button
                v-if="
                  neuron.epistemicStatus === 'candidate' ||
                  neuron.epistemicStatus === 'inferred'
                "
                type="button"
                class="action-link-btn confirm-candidate-btn"
                @click="handleConfirmCandidate(neuron.id)"
              >
                Confirm Truth
              </button>
              <button
                type="button"
                class="action-link-btn"
                @click="handleToggleArchive(neuron)"
              >
                {{
                  neuron.lifecycleStatus === "archived" ? "Restore" : "Archive"
                }}
              </button>
            </div>

            <div
              v-if="confirmingDeleteId === neuron.id"
              class="inline-confirm-actions"
            >
              <span class="confirm-prompt">Forget this memory?</span>
              <button
                class="btn-confirm-delete"
                @click="executeDeleteMemory(neuron.id, true)"
              >
                Confirm
              </button>
              <button class="btn-cancel-delete" @click="cancelDeleteMemory">
                Cancel
              </button>
            </div>
            <button
              v-else
              class="delete-btn"
              @click="requestDeleteMemory(neuron.id)"
            >
              Forget
            </button>
          </div>
        </div>

        <div v-if="graphNeurons.length > pageLimit" class="pagination-row">
          <button type="button" class="btn-secondary" @click="pageLimit += 40">
            Load More ({{ graphNeurons.length - pageLimit }} remaining)
          </button>
        </div>
      </template>

      <template v-else>
        <div v-if="filteredLegacyMemories.length === 0" class="empty-card">
          <p>No memory records found.</p>
        </div>

        <div
          v-for="mem in filteredLegacyMemories"
          :key="mem.id"
          class="memory-card"
        >
          <div class="memory-meta">
            <span :class="['category-pill', mem.category]">{{
              mem.category
            }}</span>
            <span class="scope-pill">{{ getAgentName(mem.agentId) }}</span>
            <span class="date-tag">
              Created: {{ formatDate(mem.createdAt) }}
            </span>
            <span v-if="mem.lastRecalledAt" class="recalled-tag">
              Recalled: {{ formatDate(mem.lastRecalledAt) }}
            </span>
            <span class="confidence-tag">
              Confidence: {{ Math.round(mem.confidence * 100) }}%
            </span>
          </div>

          <p class="memory-content">{{ mem.content }}</p>

          <div class="memory-footer">
            <div></div>
            <div
              v-if="confirmingDeleteId === mem.id"
              class="inline-confirm-actions"
            >
              <span class="confirm-prompt">Forget this memory?</span>
              <button
                class="btn-confirm-delete"
                @click="executeDeleteMemory(mem.id, false)"
              >
                Confirm
              </button>
              <button class="btn-cancel-delete" @click="cancelDeleteMemory">
                Cancel
              </button>
            </div>
            <button
              v-else
              class="delete-btn"
              @click="requestDeleteMemory(mem.id)"
            >
              Forget
            </button>
          </div>
        </div>
      </template>
    </div>

    <!-- Neuron Detail, Synapse & Provenance Inspector Panel -->
    <div
      v-if="selectedDetail"
      id="neuron-inspector-panel"
      class="inspector-panel"
    >
      <div class="inspector-header">
        <div>
          <h3>Neuron & Provenance Inspector</h3>
          <span class="mono-id">{{ selectedDetail.neuron.id }}</span>
        </div>
        <div class="header-actions">
          <button
            v-if="editingNeuronId !== selectedDetail.neuron.id"
            id="inspector-edit-btn"
            type="button"
            class="btn-secondary"
            @click="startEditingNeuron(selectedDetail.neuron)"
          >
            Edit
          </button>
          <button
            v-if="
              selectedDetail.neuron.epistemicStatus === 'candidate' ||
              selectedDetail.neuron.epistemicStatus === 'inferred'
            "
            id="inspector-confirm-btn"
            type="button"
            class="btn-primary"
            @click="handleConfirmCandidate(selectedDetail.neuron.id)"
          >
            Confirm Candidate
          </button>
          <button type="button" class="btn-secondary" @click="closeInspector">
            Close
          </button>
        </div>
      </div>

      <!-- Inline Edit Mode -->
      <div
        v-if="editingNeuronId === selectedDetail.neuron.id"
        class="inspector-edit-box"
      >
        <div class="form-grid">
          <div class="form-group">
            <label>Category</label>
            <select v-model="editCategory" class="custom-select">
              <option value="identity">Identity</option>
              <option value="preference">Preference</option>
              <option value="fact">Fact</option>
              <option value="habit">Habit</option>
              <option value="goal">Goal</option>
              <option value="constraint">Constraint</option>
              <option value="relationship">Relationship</option>
              <option value="interaction">Interaction</option>
            </select>
          </div>
          <div class="form-group">
            <label>Privacy</label>
            <select v-model="editPrivacy" class="custom-select">
              <option value="standard">Standard</option>
              <option value="public_profile">Public Profile</option>
              <option value="sensitive">Sensitive</option>
              <option value="restricted">Restricted</option>
            </select>
          </div>
          <div class="form-group full-width">
            <label>Content</label>
            <input
              id="inspector-edit-input"
              v-model="editContent"
              class="custom-input"
            />
          </div>
        </div>
        <div class="modal-actions">
          <button
            type="button"
            class="btn-secondary"
            @click="editingNeuronId = null"
          >
            Cancel
          </button>
          <button
            id="inspector-save-btn"
            type="button"
            class="btn-primary"
            @click="saveNeuronEdit(selectedDetail.neuron.id)"
          >
            Save Revision
          </button>
        </div>
      </div>

      <div v-else class="inspector-body">
        <p class="memory-content">{{ selectedDetail.neuron.content }}</p>
        <div class="memory-meta">
          <span class="scope-pill">
            Epistemic: {{ selectedDetail.neuron.epistemicStatus }}
          </span>
          <span class="scope-pill">
            Lifecycle: {{ selectedDetail.neuron.lifecycleStatus }}
          </span>
          <span class="scope-pill">
            Privacy: {{ selectedDetail.neuron.privacyClassification }}
          </span>
          <span class="scope-pill">
            Importance:
            {{ Math.round(selectedDetail.neuron.importance * 100) }}%
          </span>
          <span v-if="selectedDetail.neuron.subjectKey" class="scope-pill">
            Slot: {{ selectedDetail.neuron.subjectKey }}
          </span>
        </div>
      </div>

      <div class="inspector-columns">
        <div class="inspector-section">
          <h4>Connected Synapses ({{ selectedDetail.synapses.length }})</h4>
          <p v-if="selectedDetail.synapses.length === 0" class="muted-note">
            No synapse links yet.
          </p>
          <ul v-else class="audit-list">
            <li v-for="syn in selectedDetail.synapses" :key="syn.id">
              <span>
                <strong>{{ syn.relationshipType }}</strong>
                (w={{ syn.weight.toFixed(2) }}) —
                {{ syn.provenanceSummary || syn.direction }}
              </span>
              <button
                type="button"
                class="delete-btn"
                @click="handleDeleteSynapse(syn)"
              >
                Unlink
              </button>
            </li>
          </ul>
        </div>

        <div class="inspector-section">
          <h4>Provenance Lineage ({{ selectedDetail.provenance.length }})</h4>
          <ul class="audit-list">
            <li v-for="p in selectedDetail.provenance" :key="p.id">
              <span>
                <strong>{{ p.sourceKind }}</strong> by {{ p.actor }} ·
                {{ formatDate(p.createdAt) }}
              </span>
            </li>
          </ul>

          <h4>Version History ({{ selectedDetail.versions.length }})</h4>
          <ul class="audit-list">
            <li v-for="v in selectedDetail.versions" :key="v.id">
              <span>
                v{{ v.version }} ({{ v.changeReason }}) ·
                {{ v.lifecycleStatus }}
              </span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.view-container {
  width: 100%;
  max-width: 920px;
  margin: 0 auto;
  padding: clamp(20px, 4vw, 40px) clamp(14px, 3vw, 24px);
  box-sizing: border-box;
  min-width: 0;
}

.section-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 24px;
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

.header-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.btn-primary {
  padding: 8px 18px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border: none;
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.btn-secondary {
  padding: 8px 14px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  color: var(--text-primary);
  border-radius: var(--radius-sm);
  font-size: 0.82rem;
  cursor: pointer;
}

.btn-danger {
  padding: 8px 14px;
  background: rgba(239, 68, 68, 0.1);
  border: none;
  border-radius: var(--radius-sm);
  color: var(--accent-danger);
  font-size: 0.85rem;
  cursor: pointer;
}

.btn-danger-confirm {
  padding: 8px 16px;
  background: #ef4444;
  border: none;
  border-radius: var(--radius-sm);
  color: #ffffff;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
}

.feedback-banner {
  padding: 10px 16px;
  border-radius: var(--radius-sm);
  margin-bottom: 16px;
  font-size: 0.85rem;
}

.success-banner {
  background: rgba(16, 185, 129, 0.15);
  color: #10b981;
}

.error-banner {
  background: rgba(239, 68, 68, 0.15);
  color: #ef4444;
}

.retention-warning-card {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  background: rgba(245, 158, 11, 0.12);
  border-radius: var(--radius-md);
  padding: 16px 20px;
  margin-bottom: 20px;
}

.warning-text h4 {
  color: #f59e0b;
  margin: 0 0 4px 0;
  font-size: 0.95rem;
}

.warning-text p {
  color: var(--text-secondary);
  font-size: 0.85rem;
  margin: 0;
  line-height: 1.4;
}

.privacy-card {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 18px 20px;
  margin-bottom: 18px;
}

.privacy-text h4 {
  color: var(--text-primary);
  margin-bottom: 4px;
}

.privacy-text p {
  font-size: 0.84rem;
  color: var(--text-secondary);
  line-height: 1.45;
}

.graph-stats-strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
  gap: 10px;
  margin-bottom: 16px;
}

.stat-chip {
  background: var(--bg-card);
  border-radius: var(--radius-sm);
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stat-num {
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--text-primary);
}

.stat-lbl {
  font-size: 0.74rem;
  color: var(--text-secondary);
}

.view-mode-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}

.mode-tabs {
  display: inline-flex;
  background: var(--bg-card);
  padding: 4px;
  border-radius: var(--radius-sm);
  gap: 4px;
}

.mode-tab {
  padding: 6px 14px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  border-radius: var(--radius-sm);
  font-size: 0.83rem;
  font-weight: 600;
  cursor: pointer;
}

.mode-tab.active {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
}

.filter-controls {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.add-memory-card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 20px;
  margin-bottom: 20px;
}

.add-memory-card h3 {
  font-size: 1.05rem;
  color: var(--text-primary);
  margin-bottom: 14px;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-group.full-width {
  grid-column: 1 / -1;
}

.form-group label {
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.custom-select {
  padding: 8px 12px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.84rem;
}

.custom-select.compact {
  padding: 6px 10px;
  font-size: 0.78rem;
}

.custom-input {
  padding: 9px 12px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.875rem;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 14px;
}

.search-bar {
  margin-bottom: 18px;
}

.search-input {
  width: 100%;
  padding: 10px 16px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  font-size: 0.9rem;
}

.memories-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.empty-card {
  padding: 32px;
  text-align: center;
  color: var(--text-muted);
  background: var(--bg-card);
  border-radius: var(--radius-md);
}

.memory-card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.memory-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 0.75rem;
}

.category-pill {
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  text-transform: uppercase;
  font-weight: 600;
  font-size: 0.68rem;
  background: rgba(99, 102, 241, 0.15);
  color: #818cf8;
}

.category-pill.preference {
  background: rgba(6, 182, 212, 0.15);
  color: #22d3ee;
}

.category-pill.habit {
  background: rgba(16, 185, 129, 0.15);
  color: #34d399;
}

.category-pill.constraint {
  background: rgba(239, 68, 68, 0.15);
  color: #f87171;
}

.epistemic-pill {
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  font-size: 0.68rem;
  font-weight: 600;
  background: rgba(16, 185, 129, 0.14);
  color: #10b981;
}

.epistemic-pill.candidate,
.epistemic-pill.inferred {
  background: rgba(245, 158, 11, 0.16);
  color: #f59e0b;
}

.lifecycle-pill,
.privacy-pill,
.scope-pill {
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-hover, rgba(255, 255, 255, 0.08));
  color: var(--text-secondary);
  font-size: 0.7rem;
}

.date-tag,
.recalled-tag,
.confidence-tag {
  color: var(--text-muted);
}

.memory-content {
  font-size: 0.9rem;
  color: var(--text-primary);
  line-height: 1.45;
  margin: 4px 0;
}

.tag-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.topic-tag {
  font-size: 0.72rem;
  color: var(--text-secondary);
  background: var(--bg-surface);
  padding: 1px 7px;
  border-radius: 999px;
}

.memory-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.left-card-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.action-link-btn {
  background: transparent;
  border: none;
  padding: 0;
  font-size: 0.76rem;
  color: var(--accent-primary, #6366f1);
  cursor: pointer;
}

.confirm-candidate-btn {
  color: #10b981;
  font-weight: 600;
}

.delete-btn {
  background: transparent;
  border: none;
  font-size: 0.75rem;
  color: var(--text-muted);
  cursor: pointer;
}

.delete-btn:hover {
  color: var(--accent-danger);
}

.inline-confirm-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.78rem;
}

.btn-confirm-delete {
  background: #ef4444;
  color: #ffffff;
  border: none;
  border-radius: 4px;
  padding: 3px 8px;
  font-size: 0.75rem;
  cursor: pointer;
}

.btn-cancel-delete {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 0.75rem;
  cursor: pointer;
}

.pagination-row {
  display: flex;
  justify-content: center;
  margin-top: 8px;
}

.inspector-panel {
  margin-top: 22px;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 20px;
}

.inspector-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.mono-id {
  font-family: var(--font-family-mono);
  font-size: 0.74rem;
  color: var(--text-muted);
}

.inspector-columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 16px;
  margin-top: 16px;
}

.inspector-section h4 {
  font-size: 0.85rem;
  color: var(--text-primary);
  margin: 10px 0 6px;
}

.audit-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.78rem;
  color: var(--text-secondary);
}

.audit-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
}

.muted-note {
  font-size: 0.78rem;
  color: var(--text-muted);
}

.confirmation-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 999;
}

.confirmation-modal {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 24px;
  max-width: 440px;
  width: 90%;
}
</style>
