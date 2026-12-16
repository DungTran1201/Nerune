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

const POLICY_CACHE_TTL_MS = 5_000;
const POLICY_CACHE_MAX_ENTRIES = 256;

export class MemoryPolicyService {
  private readonly effectiveCache = new Map<
    string,
    { expiresAt: number; value: EffectiveMemoryPolicy }
  >();

  constructor(private readonly policyRepo: MemoryPolicyRepository) {}

  private invalidateUser(userId: string): void {
    const prefix = `${userId}:`;
    for (const k of this.effectiveCache.keys()) {
      if (k.startsWith(prefix)) {
        this.effectiveCache.delete(k);
      }
    }
  }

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
    const res = this.policyRepo.updateProfile(userId, patch);
    this.invalidateUser(userId);
    return res;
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
    const res = this.policyRepo.updateAgentPolicy(userId, agentId, patch);
    this.invalidateUser(userId);
    return res;
  }

  public listAgentPolicies(userId: string): AgentMemoryPolicyDTO[] {
    return this.policyRepo.listAgentPolicies(userId);
  }

  public getEffectivePolicy(
    userId: string,
    agentId?: string | null,
    options: { incognito?: boolean } = {},
  ): EffectiveMemoryPolicy {
    const key = `${userId}:${agentId || ""}:${options.incognito ? "1" : "0"}`;
    const now = Date.now();
    const cached = this.effectiveCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
    const value = this.policyRepo.getEffectivePolicy(userId, agentId, options);
    if (this.effectiveCache.size >= POLICY_CACHE_MAX_ENTRIES) {
      const oldest = this.effectiveCache.keys().next().value;
      if (oldest) this.effectiveCache.delete(oldest);
    }
    this.effectiveCache.set(key, {
      expiresAt: now + POLICY_CACHE_TTL_MS,
      value,
    });
    return value;
  }
}
