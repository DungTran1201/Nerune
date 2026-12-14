import type {
  AgentProfile,
  ContextPlan,
  PromptLayerSpec,
  RuleItem,
} from "@vrm/platform-contracts";
import { estimateTokens } from "@vrm/shared";

const CODE_ARTIFACT_DOMAIN_INSTRUCTIONS =
  'Code Artifacts: When providing runnable HTML/CSS/JS or Python examples, output complete self-contained fenced Markdown code blocks (```html or ```python) so the user can preview or compile them directly in the chat side pane. For 3D/Three.js HTML artifacts, ALWAYS use modern ES Modules (<script type="importmap"> with "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js" and "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/") and OrbitControls for smooth mouse rotate/zoom/pan—never use deprecated build/three.min.js; define every button onclick/keyboard handler you reference, read BufferGeometry vertices via attribute.getX/Y/Z(i) (never .x/.y/.z on Float32Array), never mutate MouseEvent properties, and handle window resize.';

/**
 * Separates monolithic system prompt into independent, measurable layers:
 * Core Prompt, Safety Rules, Agent Instructions, and Domain Instructions.
 */
export function buildPromptLayers(input: {
  agent: AgentProfile;
  rules: RuleItem[];
  plan: ContextPlan;
}): PromptLayerSpec[] {
  const roleLabel = input.agent.role?.trim() || "Personal Companion";
  const coreContent = [
    `You are ${input.agent.name} (${roleLabel}), an attentive personal desktop AI companion.`,
    `Personality: ${input.agent.personality}. Conversational Style: ${input.agent.conversationalStyle}.`,
  ].join("\n\n");

  const safetyContent =
    input.rules.length > 0
      ? `Operational Rules to obey:\n${input.rules
          .map((r) => `- [${r.name}] ${r.content}`)
          .join("\n")}`
      : "";

  const agentContent = input.agent.systemInstructions?.trim()
    ? `Instructions: ${input.agent.systemInstructions.trim()}`
    : "";

  const domainContent = CODE_ARTIFACT_DOMAIN_INSTRUCTIONS;

  return [
    {
      kind: "core_prompt",
      content: coreContent,
      estimatedTokens: estimateTokens(coreContent),
      enabled: input.plan.includeCorePrompt,
    },
    {
      kind: "safety_rules",
      content: safetyContent,
      estimatedTokens: estimateTokens(safetyContent),
      enabled: input.plan.includeSafetyRules && safetyContent.length > 0,
    },
    {
      kind: "agent_instructions",
      content: agentContent,
      estimatedTokens: estimateTokens(agentContent),
      enabled: input.plan.includeAgentInstructions && agentContent.length > 0,
    },
    {
      kind: "domain_instructions",
      content: domainContent,
      estimatedTokens: estimateTokens(domainContent),
      enabled: input.plan.includeDomainInstructions,
    },
  ];
}
