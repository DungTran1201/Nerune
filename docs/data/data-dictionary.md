---
id: DATA-DICT
title: SQLite Tables Data Dictionary
domain: data
status: verified
owner: data-engineer
last_verified: 2026-11-29
---

# Data Dictionary (`vrm.db`)

- `users`, `user_profiles`, `sessions`, `password_reset_tokens`, `audit_logs`: Identity & session audit records (`auth-service.ts`).
- `user_secrets_vault`: `{id, user_id, provider, ciphertext, nonce, tag, key_hint}`.
- `agents`, `skills`, `agent_skills`, `rules`, `tools`, `agent_tools`: Companion personas & capabilities (`companion-repository.ts`).
- `memories`, `conversations`, `chat_messages`, `user_provider_settings`: User memory vault, bounded history, and verified provider metadata.
