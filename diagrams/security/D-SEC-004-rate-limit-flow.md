---
id: D-SEC-004
title: API Rate Limiting Flow
domain: security
type: flowchart
status: verified
owner: auth-security-reviewer
related_docs:
  - docs/security/identity-and-account-management/04-authentication-session-architecture.md
related_features:
  - F01-ACCOUNT
last_verified: 2026-11-29
---

# API Rate Limiting Flow

## Purpose
Sliding-window rate-limit check applied in Control Plane HTTP middleware.

## Diagram

```mermaid
flowchart TD
    Start(["Incoming HTTP Request"]) --> ExtractKeys["Extract Rate-Limit Keys<br/>- Client IP /24 Subnet Prefix<br/>- Normalized Email / Account Identifier<br/>- Route / Endpoint Class"]
    
    ExtractKeys --> QueryRedis["Query Redis Sliding Window Counter<br/>(Atomic ZREMRANGEBYSCORE + ZADD + ZCARD)"]
    
    QueryRedis --> CheckLimit{"Current Window Count<br/>> Allowed Threshold?"}
    
    CheckLimit -- "YES (Quota Exceeded)" --> Emit429["Construct HTTP 429 Too Many Requests<br/>- Set 'Retry-After: <seconds>' Header<br/>- Set 'X-RateLimit-Remaining: 0'"]
    Emit429 --> LogAbuse["Log Security Alert Event<br/>Increment 'auth_rate_limit_exceeded_total'"]
    LogAbuse --> EndResponse(["Return HTTP 429 to Client"])
    
    CheckLimit -- "NO (Within Quota)" --> CheckProgressive{"Endpoint == '/auth/login'<br/>AND Consecutive Fails >= 3?"}
    
    CheckProgressive -- "YES" --> ApplyDelay["Apply Progressive Exponential Delay<br/>(1s, 2s, 4s sleep before processing)"]
    ApplyDelay --> ExecHandler["Forward Request to Controller Handler"]
    
    CheckProgressive -- "NO" --> ExecHandler
    
    ExecHandler --> ProcessLogic["Execute Authentication / Database Operations"]
    ProcessLogic --> InjectHeaders["Inject Rate-Limit Headers<br/>- X-RateLimit-Limit: <Max><br/>- X-RateLimit-Remaining: <Budget><br/>- X-RateLimit-Reset: <Timestamp>"]
    InjectHeaders --> SuccessEnd(["Return Final HTTP Response (200 / 201 / 401)"])
```

## Components
- Migrated from legacy `security/identity-and-account-management/api-rate-limit-flow.mmd` as `verified` specification.

## Related Documents
- [`docs/security/identity-and-account-management/04-authentication-session-architecture.md`](../../docs/security/identity-and-account-management/04-authentication-session-architecture.md)
