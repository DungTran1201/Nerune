import type {
  AIProviderId,
  ChatAttachment,
  ContextBudgetAllocationReport,
  ContextCostBreakdown,
  IntentCategory,
  MemoryItem,
} from "@vrm/platform-contracts";
import { estimateTokens } from "@vrm/shared";
import type { ChatCompletionMessage } from "../../provider-adapters.js";
import type { PreparedAgentContext } from "../context-composer.service.js";

export interface BudgetEnforcementInput {
  provider: AIProviderId;
  model: string;
  modelContextWindow?: number;
  outputBudget?: number;
  prepared: PreparedAgentContext;
  userMessage: string;
  history: ChatCompletionMessage[];
  memories: MemoryItem[];
  attachments: ChatAttachment[];
}

export interface BudgetEnforcementResult {
  allowed: boolean;
  history: ChatCompletionMessage[];
  memories: MemoryItem[];
  attachments: ChatAttachment[];
  report: ContextBudgetAllocationReport;
}

const DEFAULT_MODEL_WINDOWS: Record<AIProviderId, number> = {
  gemini: 128_000,
  anthropic: 200_000,
  openai: 128_000,
  local: 8_192,
};

/**
 * ACCE P06: Context Budget Manager
 * Computes dynamic AvailableInputBudget = ModelContextWindow - OutputBudget - ReservedBudget,
 * enforces task-aware priority trimming without corrupting Safety Rules or Tool Schemas,
 * detects hard overflow before provider dispatch, and calibrates token estimation.
 */
export class ContextBudgetManagerService {
  private readonly calibrationRatios = new Map<string, number>();

  public resolveModelContextWindow(
    provider: AIProviderId,
    model: string,
    explicitContextLength?: number,
  ): number {
    if (explicitContextLength && explicitContextLength >= 1024) {
      return explicitContextLength;
    }
    const lower = model.toLowerCase();
    if (lower.includes("gemini-2.5") || lower.includes("gemini-1.5")) {
      return 1_000_000;
    }
    if (lower.includes("claude")) return 200_000;
    if (
      lower.includes("gpt-4o") ||
      lower.includes("o3") ||
      lower.includes("o1")
    ) {
      return 128_000;
    }
    return DEFAULT_MODEL_WINDOWS[provider] ?? 8_192;
  }

  public getCalibrationFactor(provider: AIProviderId, model: string): number {
    return this.calibrationRatios.get(`${provider}:${model}`) ?? 1.05;
  }

  public recordActualUsageCalibration(
    provider: AIProviderId,
    model: string,
    estimatedPromptTokens: number,
    actualPromptTokens?: number,
  ): void {
    if (!actualPromptTokens || estimatedPromptTokens <= 0) return;
    const ratio = actualPromptTokens / estimatedPromptTokens;
    const clamped = Math.max(0.75, Math.min(1.5, ratio));
    const key = `${provider}:${model}`;
    const prev = this.calibrationRatios.get(key) ?? 1.0;
    // Exponential moving average to smooth provider variance
    this.calibrationRatios.set(
      key,
      Number((prev * 0.7 + clamped * 0.3).toFixed(4)),
    );
  }

  public enforceBudget(input: BudgetEnforcementInput): BudgetEnforcementResult {
    const modelContextWindow = this.resolveModelContextWindow(
      input.provider,
      input.model,
      input.modelContextWindow,
    );
    const outputBudget = Math.max(256, input.outputBudget ?? 2048);
    const reservedBudget = Math.min(
      1024,
      Math.max(256, Math.floor(modelContextWindow * 0.05)),
    );
    const availableInputBudget = Math.max(
      256,
      modelContextWindow - outputBudget - reservedBudget,
    );

    const factor = this.getCalibrationFactor(input.provider, input.model);
    const est = (text: string) => Math.ceil(estimateTokens(text) * factor);

    const userMsgTokens = est(input.userMessage);
    const cb = input.prepared.costBreakdown;
    const mandatoryFixedTokens =
      Math.ceil(
        (cb.corePromptTokens +
          cb.safetyRulesTokens +
          cb.agentInstructionsTokens +
          cb.domainInstructionsTokens +
          cb.skillsTokens +
          cb.toolsTextTokens +
          cb.toolsSchemaTokens) *
          factor,
      ) + userMsgTokens;

    let history = [...input.history];
    let memories = [...input.memories];
    let attachments = [...input.attachments];

    const calcHistoryTokens = () =>
      history.reduce((s, m) => s + est(m.content) + 4, 0);
    const calcMemoryTokens = () =>
      memories.reduce((s, m) => s + est(m.content) + 2, 0);
    const calcAttachmentTokens = () =>
      attachments.reduce(
        (s, a) => s + est(a.textContent || a.excerpt || ""),
        0,
      );

    const totalBeforeTokens =
      mandatoryFixedTokens +
      calcHistoryTokens() +
      calcMemoryTokens() +
      calcAttachmentTokens();

    const trimmedComponents: string[] = [];
    const droppedComponents: string[] = [];

    const currentTotal = () =>
      mandatoryFixedTokens +
      calcHistoryTokens() +
      calcMemoryTokens() +
      calcAttachmentTokens();

    const intent: IntentCategory =
      input.prepared.taskPlan?.primaryIntent ?? "knowledge_query";

    // Task-aware trimming order
    const trimSteps: Array<"attachments" | "history" | "memories"> =
      intent === "memory_related"
        ? ["attachments", "history", "memories"]
        : ["history", "attachments", "memories"];

    for (const target of trimSteps) {
      if (currentTotal() <= availableInputBudget) break;

      if (target === "attachments" && attachments.length > 0) {
        attachments = attachments.map((a) =>
          a.textContent && a.textContent.length > 600
            ? {
                ...a,
                textContent: `${a.textContent.slice(0, 500)}... [budget trimmed]`,
              }
            : a,
        );
        trimmedComponents.push("attachments");
        if (currentTotal() > availableInputBudget) {
          attachments = [];
          droppedComponents.push("attachments");
        }
      } else if (target === "history" && history.length > 0) {
        while (history.length > 1 && currentTotal() > availableInputBudget) {
          history.shift();
        }
        trimmedComponents.push("history");
        if (currentTotal() > availableInputBudget && history.length === 1) {
          history = [];
          droppedComponents.push("history");
        }
      } else if (target === "memories" && memories.length > 0) {
        while (memories.length > 0 && currentTotal() > availableInputBudget) {
          memories.pop();
        }
        if (memories.length === 0) droppedComponents.push("memories");
        else trimmedComponents.push("memories");
      }
    }

    const totalAfterTokens = currentTotal();
    const overflow = totalAfterTokens > availableInputBudget;

    const perComponentTokens: ContextCostBreakdown = {
      ...cb,
      memoryTokens: calcMemoryTokens(),
      historyTokens: calcHistoryTokens(),
      attachmentsTokens: calcAttachmentTokens(),
      totalEstimatedTokens: totalAfterTokens,
    };

    return {
      allowed: !overflow,
      history,
      memories,
      attachments,
      report: {
        modelContextWindow,
        outputBudget,
        reservedBudget,
        availableInputBudget,
        totalBeforeTokens,
        totalAfterTokens,
        overflow,
        ...(overflow
          ? {
              overflowReason: `Mandatory context (${totalAfterTokens} est. tokens) exceeds available input budget (${availableInputBudget} tokens) for ${input.provider}:${input.model}`,
            }
          : {}),
        trimmedComponents,
        droppedComponents,
        perComponentTokens,
      },
    };
  }
}
