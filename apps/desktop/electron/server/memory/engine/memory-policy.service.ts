import type {
  AgentMemoryPolicyDTO,
  MemoryGraphPreferencesDTO,
  SensitiveMemoryPolicy,
  UserMemoryProfileDTO,
  VisibilityScope,
} from "@vrm/platform-contracts";
import type { MemoryPolicyRepository } from "../repos/policy.repo.js";

export interface EffectiveMemoryPolicy {
  effectiveUsage: boolean;
  effectiveLearning: boolean;
  sensitiveMemoryPolicy: SensitiveMemoryPolicy;
  defaultVisibilityScope: Exclude<VisibilityScope, "user_private">;
}

export class MemoryPolicyService {
  constructor(private readonly policyRepo: MemoryPolicyRepository) {}

  public getGlobalProfile(userId: string): UserMemoryProfileDTO {
    return this.policyRepo.getOrCreateProfile(userId);
  }

  public updateGlobalProfile(
    userId: string,
    patch: Partial<{
      globalLearningEnabled: boolean;
      globalMemoryUsageEnabled: boolean;
      sensitiveMemoryPolicy: SensitiveMemoryPolicy;
      softForgetRetentionDays: number;
      graphPreferences: Partial<MemoryGraphPreferencesDTO>;
    }>,
  ): UserMemoryProfileDTO {
    return this.policyRepo.updateProfile(userId, patch);
  }

  public getAgentPolicy(userId: string, agentId: string): AgentMemoryPolicyDTO {
    return this.policyRepo.getOrCreateAgentPolicy(userId, agentId);
  }

  public updateAgentPolicy(
    userId: string,
    agentId: string,
    patch: Partial<{
      memoryContextEnabled: boolean;
      memoryLearningEnabled: boolean;
      defaultVisibilityScope: Exclude<VisibilityScope, "user_private">;
    }>,
  ): AgentMemoryPolicyDTO {
    return this.policyRepo.updateAgentPolicy(userId, agentId, patch);
  }

  public listAgentPolicies(userId: string): AgentMemoryPolicyDTO[] {
    return this.policyRepo.listAgentPolicies(userId);
  }

  public getEffectivePolicy(
    userId: string,
    agentId?: string | null,
    options: { incognito?: boolean } = {},
  ): EffectiveMemoryPolicy {
    return this.policyRepo.getEffectivePolicy(userId, agentId, options);
  }
}
