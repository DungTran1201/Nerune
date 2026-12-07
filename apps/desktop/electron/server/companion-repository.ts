import type { DatabaseSync } from "node:sqlite";
import type {
  AgentProfile,
  AIProviderId,
  ChatAttachment,
  ChatMessage,
  ConversationSummary,
  MemoryItem,
  ModelConfigEntry,
  ModelConnection,
  ModelManagerPreferences,
  ModelParameters,
  RuleItem,
  SkillItem,
  ToolItem,
} from "@vrm/platform-contracts";
import { AutonomousMemoryEngine } from "./memory/engine/index.js";
import { NeuralMemoryFoundation } from "./memory/services.js";
import { AgentRepository } from "./repositories/agent.repo.js";
import { CompanionAssetsRepository } from "./repositories/companion-assets.repo.js";
import { seedDefaultCompanionData } from "./repositories/companion-seeder.js";
import { ConversationRepository } from "./repositories/conversation.repo.js";
import {
  LegacyMemoryRepository,
  type CreateMemoryInput,
} from "./repositories/legacy-memory.repo.js";
import { ProviderSettingsRepository } from "./repositories/provider-settings.repo.js";

export type { CreateMemoryInput };

/**
 * Facade delegating Companion domain persistence to focused domain repositories
 * while preserving the existing `CompanionRepository` API for routes, services, and tests.
 */
export class CompanionRepository {
  public readonly neuralMemory: NeuralMemoryFoundation;
  public readonly autonomousMemory: AutonomousMemoryEngine;
  public readonly agents: AgentRepository;
  public readonly assets: CompanionAssetsRepository;
  public readonly conversations: ConversationRepository;
  public readonly providers: ProviderSettingsRepository;
  public readonly legacyMemories: LegacyMemoryRepository;

  constructor(private readonly db: DatabaseSync) {
    this.neuralMemory = new NeuralMemoryFoundation(db);
    this.autonomousMemory = new AutonomousMemoryEngine(db);
    const hasMigration005Tables = (): boolean =>
      Boolean(
        this.db
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_claims'",
          )
          .get(),
      );

    this.agents = new AgentRepository(
      db,
      this.autonomousMemory,
      hasMigration005Tables,
    );
    this.assets = new CompanionAssetsRepository(db);
    this.conversations = new ConversationRepository(db);
    this.providers = new ProviderSettingsRepository(db);
    this.legacyMemories = new LegacyMemoryRepository(
      db,
      this.neuralMemory,
      this.autonomousMemory,
      hasMigration005Tables,
    );
  }

  // Agents
  public listAgents(userId: string): AgentProfile[] {
    return this.agents.listAgents(userId);
  }
  public getAgentById(userId: string, id: string): AgentProfile | null {
    return this.agents.getAgentById(userId, id);
  }
  public getActiveAgent(userId: string): AgentProfile | null {
    return this.agents.getActiveAgent(userId);
  }
  public createAgent(
    userId: string,
    data: Partial<AgentProfile>,
  ): AgentProfile {
    return this.agents.createAgent(userId, data);
  }
  public updateAgent(
    userId: string,
    id: string,
    partial: Partial<AgentProfile>,
  ): AgentProfile {
    return this.agents.updateAgent(userId, id, partial);
  }
  public deleteAgent(userId: string, id: string): void {
    this.agents.deleteAgent(userId, id);
  }
  public setActiveAgent(userId: string, id: string): void {
    this.agents.setActiveAgent(userId, id);
  }

  // Skills
  public listSkills(userId: string): SkillItem[] {
    return this.assets.listSkills(userId);
  }
  public getSkillById(userId: string, id: string): SkillItem | null {
    return this.assets.getSkillById(userId, id);
  }
  public createSkill(
    userId: string,
    data: Omit<SkillItem, "id"> & { id?: string },
  ): SkillItem {
    return this.assets.createSkill(userId, data);
  }
  public updateSkill(
    userId: string,
    id: string,
    partial: Partial<SkillItem>,
  ): SkillItem {
    return this.assets.updateSkill(userId, id, partial);
  }
  public deleteSkill(userId: string, id: string): void {
    this.assets.deleteSkill(userId, id);
  }

  // Rules
  public listRules(userId: string, agentId?: string): RuleItem[] {
    return this.assets.listRules(userId, agentId);
  }
  public getRuleById(userId: string, id: string): RuleItem | null {
    return this.assets.getRuleById(userId, id);
  }
  public createRule(
    userId: string,
    data: Omit<RuleItem, "id"> & { id?: string },
  ): RuleItem {
    return this.assets.createRule(userId, data);
  }
  public updateRule(
    userId: string,
    id: string,
    partial: Partial<RuleItem>,
  ): RuleItem {
    return this.assets.updateRule(userId, id, partial);
  }
  public deleteRule(userId: string, id: string): void {
    this.assets.deleteRule(userId, id);
  }

  // Tools
  public listTools(userId: string): ToolItem[] {
    return this.assets.listTools(userId);
  }
  public getToolById(userId: string, id: string): ToolItem | null {
    return this.assets.getToolById(userId, id);
  }
  public createTool(
    userId: string,
    data: Omit<ToolItem, "id"> & { id?: string },
  ): ToolItem {
    return this.assets.createTool(userId, data);
  }
  public updateTool(
    userId: string,
    id: string,
    partial: Partial<ToolItem>,
  ): ToolItem {
    return this.assets.updateTool(userId, id, partial);
  }
  public deleteTool(userId: string, id: string): void {
    this.assets.deleteTool(userId, id);
  }

  // Legacy Memories
  public listMemories(
    userId: string,
    options?: {
      agentId?: string;
      category?: string;
      query?: string;
      limit?: number;
    },
  ): MemoryItem[] {
    return this.legacyMemories.listMemories(userId, options);
  }
  public getMemoryById(userId: string, id: string): MemoryItem | null {
    return this.legacyMemories.getMemoryById(userId, id);
  }
  public createMemory(userId: string, data: CreateMemoryInput): MemoryItem {
    return this.legacyMemories.createMemory(userId, data);
  }
  public updateMemory(
    userId: string,
    id: string,
    partial: Partial<MemoryItem>,
  ): MemoryItem {
    return this.legacyMemories.updateMemory(userId, id, partial);
  }
  public deleteMemory(userId: string, id: string): void {
    this.legacyMemories.deleteMemory(userId, id);
  }
  public clearAllMemories(userId: string, agentId?: string): void {
    this.legacyMemories.clearAllMemories(userId, agentId);
  }
  public searchRelevantMemories(
    userId: string,
    query: string,
    agentId?: string,
    limit?: number,
  ): MemoryItem[] {
    return this.legacyMemories.searchRelevantMemories(
      userId,
      query,
      agentId,
      limit,
    );
  }

  // Conversations & Messages
  public listConversations(userId: string): ConversationSummary[] {
    return this.conversations.listConversations(userId);
  }
  public getConversationById(
    userId: string,
    conversationId: string,
  ): ConversationSummary | null {
    return this.conversations.getConversationById(userId, conversationId);
  }
  public createConversation(
    userId: string,
    input?: { agentId?: string; title?: string; isPinned?: boolean },
  ): ConversationSummary {
    return this.conversations.createConversation(userId, input);
  }
  public updateConversation(
    userId: string,
    conversationId: string,
    patch: { title?: string; isPinned?: boolean; agentId?: string },
  ): ConversationSummary | null {
    return this.conversations.updateConversation(userId, conversationId, patch);
  }
  public autoTitleConversationIfDefault(
    userId: string,
    conversationId: string,
    title: string,
  ): void {
    this.conversations.autoTitleConversationIfDefault(
      userId,
      conversationId,
      title,
    );
  }
  public deleteConversation(userId: string, conversationId: string): boolean {
    return this.conversations.deleteConversation(userId, conversationId);
  }
  public getOrCreateDefaultConversation(
    userId: string,
    agentId?: string,
  ): { conversationId: string } {
    return this.conversations.getOrCreateDefaultConversation(userId, agentId);
  }
  public listMessages(
    userId: string,
    conversationId?: string,
    limit?: number,
  ): ChatMessage[] {
    return this.conversations.listMessages(userId, conversationId, limit);
  }
  public addMessage(
    userId: string,
    conversationId: string,
    message: {
      role: ChatMessage["role"];
      content: string;
      agentId?: string;
      status?: ChatMessage["status"];
      attachments?: ChatAttachment[];
      id?: string;
      timestamp?: string;
    },
  ): ChatMessage {
    return this.conversations.addMessage(userId, conversationId, message);
  }
  public clearMessages(userId: string, conversationId?: string): void {
    this.conversations.clearMessages(userId, conversationId);
  }

  // Provider Settings & Model Manager
  public listProviderSettings(userId: string): ModelConnection[] {
    return this.providers.listProviderSettings(userId);
  }
  public saveProviderSettings(
    userId: string,
    connection: {
      provider: AIProviderId;
      selectedModel: string;
      availableModels?: string[];
      status?: ModelConnection["status"];
      errorMessage?: string;
    },
  ): ModelConnection {
    return this.providers.saveProviderSettings(userId, connection);
  }
  public listModelConfigs(userId: string): ModelConfigEntry[] {
    return this.providers.listModelConfigs(userId);
  }
  public getModelConfig(
    userId: string,
    provider: AIProviderId,
    modelId: string,
  ): ModelConfigEntry | null {
    return this.providers.getModelConfig(userId, provider, modelId);
  }
  public saveModelConfig(
    userId: string,
    input: {
      provider: AIProviderId;
      modelId: string;
      displayName?: string;
      parameters: Partial<ModelParameters>;
      isDefault?: boolean;
    },
  ): ModelConfigEntry {
    return this.providers.saveModelConfig(userId, input);
  }
  public deleteModelConfig(
    userId: string,
    provider: AIProviderId,
    modelId: string,
  ): boolean {
    return this.providers.deleteModelConfig(userId, provider, modelId);
  }
  public resolveEffectiveModelParameters(
    userId: string,
    provider: AIProviderId,
    modelId: string,
    requestOverrides?: Partial<ModelParameters>,
  ): ModelParameters {
    return this.providers.resolveEffectiveModelParameters(
      userId,
      provider,
      modelId,
      requestOverrides,
    );
  }
  public getModelManagerPreferences(userId: string): ModelManagerPreferences {
    return this.providers.getModelManagerPreferences(userId);
  }
  public saveModelManagerPreferences(
    userId: string,
    prefs: Partial<ModelManagerPreferences>,
  ): ModelManagerPreferences {
    return this.providers.saveModelManagerPreferences(userId, prefs);
  }

  public seedDefaultCompanionData(userId: string): void {
    seedDefaultCompanionData(userId, {
      agents: this.agents,
      assets: this.assets,
      conversations: this.conversations,
    });
  }
}
