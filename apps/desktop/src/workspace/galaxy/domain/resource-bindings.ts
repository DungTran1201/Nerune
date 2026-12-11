import type {
  AgentProfile,
  AgentSkillBinding,
  AgentToolBinding,
  RuleItem,
  SkillItem,
  ToolItem,
} from "@vrm/platform-contracts";

export type GalaxyToolSource = "f08-companion" | "f13-solaris" | "demo-fixture";

export interface GalaxyToolResource extends ToolItem {
  source: GalaxyToolSource;
  /** Indicates whether the agent is authorized to invoke this tool (F13 tools are never auto-bound). */
  agentAuthorized: boolean;
  isDemo: boolean;
  binding?: AgentToolBinding;
  bindingEnabled?: boolean;
  confirmationPolicy?: "inherit" | "always";
}

export interface GalaxySkillResource extends Omit<SkillItem, "source"> {
  source: "repository" | "demo-fixture";
  skillSource?: SkillItem["source"];
  isDemo: boolean;
  binding?: AgentSkillBinding;
  bindingEnabled?: boolean;
  globalEnabled?: boolean;
  instructionOverride?: string;
  priority?: number;
  position?: number;
}

export interface GalaxyRuleResource extends RuleItem {
  source: "repository" | "demo-fixture";
  isDemo: boolean;
}

export interface AgentResourceBundle {
  agent: AgentProfile;
  role: string;
  isDemo: boolean;
  tools: GalaxyToolResource[];
  skills: GalaxySkillResource[];
  rules: GalaxyRuleResource[];
}
