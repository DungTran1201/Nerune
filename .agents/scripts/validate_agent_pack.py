#!/usr/bin/env python3
"""Validate structure, roles, categorized rules, skills frontmatter, workflows, and PACK-MANIFEST.json."""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
AGENTS = ROOT / ".agents"
errors: list[str] = []

required_files = [
    ROOT / "AGENTS.md",
    ROOT / "PACK-MANIFEST.json",
    AGENTS / "README.md",
    AGENTS / "SOURCES-AND-LICENSES.md",
    AGENTS / "agents" / "README.md",
    AGENTS / "rules" / "README.md",
    AGENTS / "skills" / "README.md",
    AGENTS / "workflows" / "README.md",
    AGENTS / "workflows" / "RACI-MATRIX.md",
    AGENTS / "workflows" / "DEFINITION-OF-READY-AND-DONE.md",
    AGENTS / "workflows" / "HANDOFF-PROTOCOL.md",
    AGENTS / "rules" / "global" / "00-product-scope.md",
    AGENTS / "rules" / "backend" / "02-electron-security.md",
    AGENTS / "rules" / "ai" / "11-ai-runtime-protocol.md",
    AGENTS / "rules" / "data" / "12-sqlite-and-schemas.md",
    AGENTS / "skills" / "electron" / "SKILL.md",
    AGENTS / "skills" / "desktop-window-lifecycle" / "SKILL.md",
    AGENTS / "skills" / "vrm-avatar-stage" / "SKILL.md",
    AGENTS / "skills" / "python-ai-sidecar-runtime" / "SKILL.md",
]
for p in required_files:
    if not p.is_file():
        errors.append(f"Missing required file: {p.relative_to(ROOT)}")

# Validate Skills frontmatter
skills = sorted((AGENTS / "skills").glob("*/SKILL.md")) if (AGENTS / "skills").exists() else []
if not skills:
    errors.append("No SKILL.md files found")
for p in skills:
    text = p.read_text(encoding="utf-8")
    if not text.startswith("---\n"):
        errors.append(f"Missing YAML frontmatter: {p.relative_to(ROOT)}")
        continue
    chunks = text.split("---", 2)
    if len(chunks) < 3:
        errors.append(f"Malformed YAML frontmatter: {p.relative_to(ROOT)}")
        continue
    fm = chunks[1]
    if not re.search(r"(?m)^name:\s*[a-z0-9-]+\s*$", fm):
        errors.append(f"Missing/invalid name metadata: {p.relative_to(ROOT)}")
    if not re.search(r"(?m)^description:\s*.+$", fm):
        errors.append(f"Missing description metadata: {p.relative_to(ROOT)}")

# Validate Agents (excluding README.md) and zero duplicate copy files
agent_profiles = sorted(
    p for p in (AGENTS / "agents").glob("*.md") if p.name.lower() != "readme.md"
)
required_agent_sections = [
    "## 1. Role Purpose",
    "## 2. Responsibilities",
    "## 3. Required Knowledge",
    "## 4. Inputs",
    "## 5. Outputs",
    "## 6. Authority & Limitations",
    "## 7. Collaboration",
    "## 8. Quality Criteria",
    "## 9. Handoff Requirements",
]
for p in agent_profiles:
    if "copy" in p.name.lower():
        errors.append(f"Duplicate filename found in agents: {p.relative_to(ROOT)}")
    text = p.read_text(encoding="utf-8")
    for sec in required_agent_sections:
        if sec not in text:
            errors.append(f"Agent {p.name} missing section '{sec}'")

# Validate Rules across domain subdirectories
rules = sorted(
    p
    for p in (AGENTS / "rules").glob("**/*.md")
    if p.name.lower() != "readme.md"
)
if len(rules) < 11:
    errors.append(f"Expected >= 11 rule files, found {len(rules)}")

# Validate Workflows
workflows = sorted(
    p for p in (AGENTS / "workflows").glob("*.md") if p.name.lower() != "readme.md"
)

# Validate PACK-MANIFEST.json counts
manifest_path = ROOT / "PACK-MANIFEST.json"
if manifest_path.is_file():
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("agent_profiles") != len(agent_profiles):
        errors.append(f"PACK-MANIFEST agent_profiles={manifest.get('agent_profiles')} != actual {len(agent_profiles)}")
    if manifest.get("skill_count") != len(skills):
        errors.append(f"PACK-MANIFEST skill_count={manifest.get('skill_count')} != actual {len(skills)}")
    if manifest.get("rule_count") != len(rules):
        errors.append(f"PACK-MANIFEST rule_count={manifest.get('rule_count')} != actual {len(rules)}")
    if manifest.get("workflow_count") != len(workflows):
        errors.append(f"PACK-MANIFEST workflow_count={manifest.get('workflow_count')} != actual {len(workflows)}")

if errors:
    print("AGENT PACK VALIDATION FAILED")
    print("\n".join(f"- {e}" for e in errors))
    sys.exit(1)

print("AGENT PACK VALIDATION PASSED")
print(f"Skills: {len(skills)}")
print(f"Rules: {len(rules)}")
print(f"Agent profiles: {len(agent_profiles)}")
print(f"Workflows & governance docs: {len(workflows)}")
