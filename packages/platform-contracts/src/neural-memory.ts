export type NeuronCategory =
  | "identity"
  | "preference"
  | "fact"
  | "habit"
  | "goal"
  | "constraint"
  | "relationship"
  | "episode"
  | "skill_context"
  | "interaction";

export type EpistemicStatus =
  "candidate" | "inferred" | "user_stated" | "confirmed";

export type NeuronLifecycleStatus =
  "active" | "superseded" | "archived" | "expired" | "deleted";

export type PrivacyClassification =
  "public_profile" | "standard" | "sensitive" | "restricted";

export type SynapseRelationshipType =
  | "related_to"
  | "supports"
  | "contradicts"
  | "depends_on"
  | "derived_from"
  | "supersedes"
  | "part_of"
  | "associated_with";

export type SynapseDirection = "directed" | "bidirectional";

export type ProvenanceSourceKind =
  | "conversation"
  | "manual_user"
  | "legacy_migration"
  | "import_restore"
  | "system_reconcile";

export interface Neuron {
  id: string;
  userId: string;
  agentId: string | null;
  legacyMemoryId: string | null;
  content: string;
  normalizedContent: string;
  contentHash: string;
  summary: string;
  contentType: "text" | "structured_fact";
  category: NeuronCategory;
  subjectKey: string | null;
  topicTags: string[];
  confidence: number;
  importance: number;
  epistemicStatus: EpistemicStatus;
  lifecycleStatus: NeuronLifecycleStatus;
  privacyClassification: PrivacyClassification;
  sourceType: string;
  version: number;
  accessCount: number;
  validFrom: string;
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string | null;
  deletedAt: string | null;
}

export interface Synapse {
  id: string;
  userId: string;
  sourceNeuronId: string;
  targetNeuronId: string;
  relationshipType: SynapseRelationshipType;
  direction: SynapseDirection;
  weight: number;
  confidence: number;
  provenanceSummary: string;
  lifecycleStatus: "active" | "archived" | "deleted";
  createdAt: string;
  updatedAt: string;
}

export interface MemoryProvenance {
  id: string;
  userId: string;
  neuronId: string;
  sourceKind: ProvenanceSourceKind;
  conversationId: string | null;
  messageId: string | null;
  idempotencyKey: string | null;
  actor: "user" | "ai_extractor" | "system";
  excerpt: string;
  createdAt: string;
}

export interface NeuronVersionRecord {
  id: string;
  userId: string;
  neuronId: string;
  version: number;
  content: string;
  confidence: number;
  epistemicStatus: EpistemicStatus;
  lifecycleStatus: NeuronLifecycleStatus;
  changeReason: string;
  createdAt: string;
}

export interface IndexOutboxEntry {
  id: string;
  userId: string;
  neuronId: string;
  operation: "upsert_index" | "delete_index";
  status: "pending" | "completed" | "failed";
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateNeuronInput {
  content: string;
  category?: NeuronCategory;
  summary?: string;
  subjectKey?: string | null;
  topicTags?: string[];
  confidence?: number;
  importance?: number;
  epistemicStatus?: EpistemicStatus;
  privacyClassification?: PrivacyClassification;
  agentId?: string | null;
  legacyMemoryId?: string | null;
  validFrom?: string;
  validUntil?: string | null;
  sourceKind?: ProvenanceSourceKind;
  conversationId?: string | null;
  messageId?: string | null;
  idempotencyKey?: string | null;
  actor?: "user" | "ai_extractor" | "system";
  excerpt?: string;
}

export interface UpdateNeuronInput {
  content?: string;
  category?: NeuronCategory;
  summary?: string;
  subjectKey?: string | null;
  topicTags?: string[];
  confidence?: number;
  importance?: number;
  epistemicStatus?: EpistemicStatus;
  lifecycleStatus?: NeuronLifecycleStatus;
  privacyClassification?: PrivacyClassification;
  validUntil?: string | null;
  actor?: "user" | "ai_extractor" | "system";
  changeReason?: string;
}

export interface CreateSynapseInput {
  sourceNeuronId: string;
  targetNeuronId: string;
  relationshipType: SynapseRelationshipType;
  direction?: SynapseDirection;
  weight?: number;
  confidence?: number;
  provenanceSummary?: string;
}

export interface ExtractedMemoryCandidate {
  content: string;
  summary?: string;
  category: NeuronCategory;
  subjectKey?: string | null;
  topicTags?: string[];
  epistemicStatus: EpistemicStatus;
  confidence: number;
  importance: number;
}

export interface HybridScoreBreakdown {
  lexicalScore: number;
  semanticScore: number;
  graphScore: number;
  confidenceScore: number;
  importanceScore: number;
  recencyScore: number;
  finalScore: number;
  hopDistance: number;
  explanation: string;
}

export interface ScoredNeuron {
  neuron: Neuron;
  scoreBreakdown: HybridScoreBreakdown;
}

export interface MemoryCapsule {
  compiledText: string;
  selectedNeuronIds: string[];
  scoredNeurons: ScoredNeuron[];
  synapses: Synapse[];
  synapseSummaries: string[];
  conflictWarnings: string[];
  tokenEstimate: number;
  charCount: number;
  degradedModes: string[];
}

export interface NeuronDetailView {
  neuron: Neuron;
  provenance: MemoryProvenance[];
  versions: NeuronVersionRecord[];
  synapses: Synapse[];
}

export interface MemoryGraphSnapshot {
  neurons: Neuron[];
  synapses: Synapse[];
  totalNeurons: number;
  totalSynapses: number;
  stats: {
    activeCount: number;
    supersededCount: number;
    archivedCount: number;
    candidateCount: number;
    confirmedCount: number;
    pendingOutboxCount: number;
    failedOutboxCount: number;
  };
}

export interface MemoryRuntimeMetrics {
  totalNeurons: number;
  activeNeurons: number;
  totalSynapses: number;
  embeddedNeurons: number;
  pendingOutboxCount: number;
  failedOutboxCount: number;
  ingestionCount: number;
  deduplicatedCount: number;
  retrievalCount: number;
  fallbackCount: number;
  lastIngestionLatencyMs: number;
  avgRetrievalLatencyMs: number;
  lastRetrievalLatencyMs: number;
  reconcileCount: number;
}

export interface MemoryBackupPayload {
  schemaVersion: "1.0";
  exportedAt: string;
  neurons: Neuron[];
  synapses: Synapse[];
  provenance: MemoryProvenance[];
}
