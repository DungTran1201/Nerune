---
id: REQ-BRD-001
title: Business Requirements Document
domain: requirements
status: verified
owner: business-analyst
last_verified: 2026-11-29
---

# Business Requirements (`BRD`)

1. **BR-01 (Personal Desktop Companion)**: Users maintain private conversational companionship with persistent local customization across Agents, Skills, Rules, Tools, and Memories.
2. **BR-02 (Zero Cloud Account Lock-In)**: Account identity, encrypted provider keys, and memory stay local under `node:sqlite` and OS `safeStorage`.
3. **BR-03 (Persistent VRM Presence)**: Closing or collapsing the Workspace must keep Avatar Stage running seamlessly until explicit application Quit.
4. **BR-04 (Extensible AI Runtime)**: LLM streaming, structured tool orchestration, and future local/multimodal models run in an isolated Python runtime without compromising desktop stability or security.
