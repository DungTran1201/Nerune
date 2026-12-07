import type { ChatMessage } from "@vrm/platform-contracts";
import { createAccountActions } from "./account-actions.js";
import { createAuthActions } from "./auth-actions.js";
import { createChatActions } from "./chat-actions.js";
import { createCompanionCrudActions } from "./companion-crud-actions.js";
import { createConversationActions } from "./conversation-actions.js";
import { createMemoryIngestActions } from "./memory-ingest-actions.js";
import { createMemoryObservatoryActions } from "./memory-observatory-actions.js";
import { createModelManagerActions } from "./models-actions.js";
import { createStageActions } from "./stage-actions.js";
import {
  apiRequest,
  detectWorkspaceWindowMode,
  getApiBaseUrl,
  pushWorkspaceStateToMain,
  resolveApiBaseUrl,
  state,
} from "./store-core.js";
import type {
  AppState,
  NavigationTab,
  StoreActionContext,
} from "./store-types.js";
import { createWorkspaceActions } from "./workspace-actions.js";

export type { AppState, NavigationTab };
export { detectWorkspaceWindowMode, getApiBaseUrl, resolveApiBaseUrl };

/** Assembles and returns the reactive application store and domain actions. */
export function useAppStore() {
  const localConversationMessages = new Map<string, ChatMessage[]>();

  const ctx: StoreActionContext = {
    state,
    apiRequest,
    resolveApiBaseUrl,
    pushWorkspaceStateToMain,
    setTab: (tab) => workspaceActions.setTab(tab),
    fetchCompanionData: () => companionCrudActions.fetchCompanionData(),
    fetchSecrets: () => accountActions.fetchSecrets(),
    fetchSecurityEvents: () => accountActions.fetchSecurityEvents(),
    fetchProfile: () => accountActions.fetchProfile(),
    fetchModelManagerState: (refresh) =>
      modelsActions.fetchModelManagerState(refresh),
    fetchMemoryOverview: () => memoryObservatoryActions.fetchMemoryOverview(),
    loadObservatoryData: (filters) =>
      memoryObservatoryActions.loadObservatoryData(filters),
    showStage: () => stageActions.showStage(),
    loadSampleVrm: () => stageActions.loadSampleVrm(),
    checkGuestPreviewAvailable: () => authActions.checkGuestPreviewAvailable(),
    updateAgent: (agentId, partial) =>
      companionCrudActions.updateAgent(agentId, partial),
  };

  const workspaceActions = createWorkspaceActions(ctx);
  const stageActions = createStageActions(ctx);
  const authActions = createAuthActions(ctx);
  const accountActions = createAccountActions(ctx, authActions.logout);
  const conversationActions = createConversationActions(
    ctx,
    localConversationMessages,
  );
  const companionCrudActions = createCompanionCrudActions(ctx);
  const chatActions = createChatActions(ctx, {
    localConversationMessages,
    createConversation: conversationActions.createConversation,
    upsertConversationSummary: conversationActions.upsertConversationSummary,
  });
  const modelsActions = createModelManagerActions(ctx);
  const memoryObservatoryActions = createMemoryObservatoryActions(ctx);
  const memoryIngestActions = createMemoryIngestActions(ctx);

  return {
    state,
    ...workspaceActions,
    ...authActions,
    ...accountActions,
    ...stageActions,
    fetchCompanionData: companionCrudActions.fetchCompanionData,
    toggleConversationSidebar: conversationActions.toggleConversationSidebar,
    createConversation: conversationActions.createConversation,
    selectConversation: conversationActions.selectConversation,
    renameConversation: conversationActions.renameConversation,
    togglePinConversation: conversationActions.togglePinConversation,
    deleteConversation: conversationActions.deleteConversation,
    addChatAttachment: conversationActions.addChatAttachment,
    removeChatAttachment: conversationActions.removeChatAttachment,
    clearChatAttachments: conversationActions.clearChatAttachments,
    attachWebsiteUrl: conversationActions.attachWebsiteUrl,
    ...chatActions,
    updateAgent: companionCrudActions.updateAgent,
    setActiveAgent: companionCrudActions.setActiveAgent,
    addSkill: companionCrudActions.addSkill,
    updateSkill: companionCrudActions.updateSkill,
    deleteSkill: companionCrudActions.deleteSkill,
    addRule: companionCrudActions.addRule,
    updateRule: companionCrudActions.updateRule,
    deleteRule: companionCrudActions.deleteRule,
    toggleTool: companionCrudActions.toggleTool,
    updateTool: companionCrudActions.updateTool,
    executeTool: companionCrudActions.executeTool,
    ...modelsActions,
    ...memoryObservatoryActions,
    ...memoryIngestActions,
  };
}
