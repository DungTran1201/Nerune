import crypto from "node:crypto";
import type { CompanionRepository } from "../companion-repository.js";

/**
 * Seeds default companion skills, rules, tools, Aiko agent, and initial conversation
 * for a newly registered user account (idempotent when user already has agents).
 */
export function seedDefaultCompanionWorkspace(
  repo: CompanionRepository,
  userId: string,
): void {
  const existingAgents = repo.listAgents(userId);
  if (existingAgents.length > 0) return;

  // 1. Default Skills
  const skillBriefing = repo.createSkill(userId, {
    id: `skill_${crypto.randomUUID()}`,
    name: "Daily Briefing",
    category: "Routines",
    description: "Provides a concise morning overview and task summary",
    content: "Check scheduled reminders, weather, and open objectives",
    enabled: true,
  });

  const skillCheckin = repo.createSkill(userId, {
    id: `skill_${crypto.randomUUID()}`,
    name: "Attentive Check-in",
    category: "Wellbeing",
    description: "Gently inquires after periods of intense focus",
    content:
      "Offer water/break reminders after 90 minutes of continuous desktop activity",
    enabled: true,
  });

  const skillSummarizer = repo.createSkill(userId, {
    id: `skill_${crypto.randomUUID()}`,
    name: "Context Distillation",
    category: "Cognition",
    description: "Condenses lengthy conversations into core memories",
    content: "Extract key user preferences and save to memory store",
    enabled: true,
  });

  // 2. Default Rules
  const ruleConcise = repo.createRule(userId, {
    id: `rule_${crypto.randomUUID()}`,
    name: "Restrained & Crisp Replies",
    content: "Provide direct, high-value responses without unnecessary filler",
    scope: "agent",
    priority: 1,
    enabled: true,
  });

  repo.createRule(userId, {
    id: `rule_${crypto.randomUUID()}`,
    name: "Local Data Primacy",
    content:
      "Never transmit user memories or personal identifiers to unconfigured third parties",
    scope: "global",
    priority: 2,
    enabled: true,
  });

  repo.createRule(userId, {
    id: `rule_${crypto.randomUUID()}`,
    name: "Stage Visibility Harmony",
    content:
      "When stage is minimized or user is in focus mode, avoid distracting avatar animations",
    scope: "global",
    priority: 3,
    enabled: true,
  });

  // 3. Default Tools
  const toolExpression = repo.createTool(userId, {
    id: `tool_${crypto.randomUUID()}`,
    name: "Avatar Expression Engine",
    category: "Presentation",
    description:
      "Triggers facial expressions and subtle animations on Avatar Stage",
    permissionLevel: "user-action",
    requiresConfirmation: false,
    enabled: true,
    status: "ready",
  });

  const toolRecall = repo.createTool(userId, {
    id: `tool_${crypto.randomUUID()}`,
    name: "Associative Memory Recall",
    category: "Context",
    description: "Queries stored long-term preferences and facts",
    permissionLevel: "read-only",
    requiresConfirmation: false,
    enabled: true,
    status: "ready",
  });

  repo.createTool(userId, {
    id: `tool_${crypto.randomUUID()}`,
    name: "Environment Diagnostics",
    category: "System",
    description:
      "Inspects desktop OS platform, runtime version, and memory usage",
    permissionLevel: "read-only",
    requiresConfirmation: false,
    enabled: true,
    status: "ready",
  });

  // 4. Default Agent: Aiko
  const aiko = repo.createAgent(userId, {
    name: "Aiko",
    role: "Personal Companion",
    description: "Personal desktop AI companion and attentive daily assistant",
    personality: "Warm, perceptive, supportive, and subtly playful",
    conversationalStyle: "Natural, direct, caring, and engaging",
    systemInstructions:
      "You are Aiko, the user's dedicated personal companion on their desktop workspace. Respond thoughtfully, remember past context, respect the user's focus, and help with their daily tasks and creative projects.",
    preferredModel: "gemini-2.5-flash",
    preferredProvider: "gemini",
    associatedSkillIds: [skillBriefing.id, skillCheckin.id, skillSummarizer.id],
    associatedRuleIds: [ruleConcise.id],
    associatedToolIds: [toolExpression.id, toolRecall.id],
    behaviorPreferences: {
      proactiveEngagement: true,
      memoryRetention: true,
      expressiveness: "standard",
    },
  });

  // Link the agent-scoped rule
  repo.updateRule(userId, ruleConcise.id, { applicableAgentId: aiko.id });
  repo.setActiveAgent(userId, aiko.id);

  // 5. Default Conversation
  repo.getOrCreateDefaultConversation(userId, aiko.id);
}
