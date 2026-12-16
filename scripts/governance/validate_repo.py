#!/usr/bin/env python3
"""Automated repository governance check: structure, links, frontmatter, diagrams, schemas, and agent pack."""
from __future__ import annotations

import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
IS_PUBLIC_DISTRIBUTION = (ROOT / ".public-repo").is_file()
errors: list[str] = []


def check_structure() -> None:
    required_dirs = [
        "apps/desktop",
        "services/ai-runtime",
        "packages/platform-contracts",
        "packages/shared",
        "schemas/common",
        "schemas/desktop",
        "schemas/backend",
        "schemas/ai-runtime",
        "schemas/openapi",
        ".agents",
    ]
    if not IS_PUBLIC_DISTRIBUTION:
        required_dirs.extend(["docs", "diagrams"])
    for d in required_dirs:
        if not (ROOT / d).is_dir():
            errors.append(f"[structure] Missing required directory: {d}")

    forbidden_stale = ["frontend", "backend", "infra"]
    for d in forbidden_stale:
        if (ROOT / d).exists():
            errors.append(f"[structure] Forbidden legacy directory exists: {d}")


def check_links_and_hygiene() -> None:
    root_docs = [p for p in (ROOT / "README.md", ROOT / "AGENTS.md") if p.is_file()]
    md_files = (
        root_docs
        + list((ROOT / "docs").glob("**/*.md"))
        + list((ROOT / "diagrams").glob("**/*.md"))
        + list((ROOT / ".agents").glob("**/*.md"))
    )
    link_re = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
    for p in md_files:
        if "copy" in p.name.lower():
            errors.append(f"[hygiene] Duplicate filename marker 'copy': {p.relative_to(ROOT)}")
        text = p.read_text(encoding="utf-8", errors="replace")
        stripped = re.sub(r"```.*?```", "", text, flags=re.S)
        stripped_no_inline = re.sub(r"`[^`\n]+`", "", stripped)
        if "file:///" in stripped_no_inline:
            errors.append(f"[links] Forbidden file:/// URI outside code block in {p.relative_to(ROOT)}")
        for m in link_re.finditer(stripped_no_inline):
            raw = m.group(1).strip().split("#")[0].split(" ")[0]
            if not raw or raw.startswith(("http://", "https://", "mailto:", "#", "file:///")):
                continue
            target = (p.parent / raw).resolve()
            if not target.exists():
                errors.append(f"[links] Broken relative link in {p.relative_to(ROOT)} -> {raw}")


def check_docs_frontmatter() -> None:
    if IS_PUBLIC_DISTRIBUTION and not (ROOT / "docs").is_dir():
        return
    docs_dir = ROOT / "docs"
    seen_ids: dict[str, Path] = {}
    for p in sorted(docs_dir.glob("**/*.md")):
        if "archive" in p.parts:
            continue
        text = p.read_text(encoding="utf-8", errors="replace")
        if not text.startswith("---"):
            errors.append(f"[docs] Missing YAML frontmatter: {p.relative_to(ROOT)}")
            continue
        chunks = text.split("---", 2)
        if len(chunks) < 3:
            errors.append(f"[docs] Malformed YAML frontmatter: {p.relative_to(ROOT)}")
            continue
        fm = chunks[1]
        id_match = re.search(r"(?m)^id:\s*([A-Za-z0-9._-]+)\s*$", fm)
        if not id_match:
            errors.append(f"[docs] Frontmatter missing unique 'id:' in {p.relative_to(ROOT)}")
        else:
            doc_id = id_match.group(1)
            if doc_id in seen_ids:
                errors.append(f"[docs] Duplicate id '{doc_id}' in {p.relative_to(ROOT)} and {seen_ids[doc_id].relative_to(ROOT)}")
            seen_ids[doc_id] = p

        if p.name.lower() == "readme.md":
            continue
        for key in ("title", "domain", "owner", "status"):
            if not re.search(rf"(?m)^{key}:\s*\S+", fm):
                errors.append(f"[docs] Frontmatter missing '{key}:' in {p.relative_to(ROOT)}")

    for p in sorted((ROOT / "diagrams").glob("**/*.md")):
        text = p.read_text(encoding="utf-8", errors="replace")
        chunks = text.split("---", 2) if text.startswith("---") else []
        fm = chunks[1] if len(chunks) >= 3 else ""
        id_match = re.search(r"(?m)^id:\s*([A-Za-z0-9._-]+)\s*$", fm)
        if not id_match:
            errors.append(f"[diagrams] Frontmatter missing unique 'id:' in {p.relative_to(ROOT)}")
        else:
            diag_id = id_match.group(1)
            if diag_id in seen_ids:
                errors.append(f"[diagrams] Duplicate id '{diag_id}' in {p.relative_to(ROOT)} and {seen_ids[diag_id].relative_to(ROOT)}")
            seen_ids[diag_id] = p


def check_diagrams() -> None:
    if IS_PUBLIC_DISTRIBUTION and not (ROOT / "diagrams").is_dir():
        return
    diag_dir = ROOT / "diagrams"
    mmds = list(diag_dir.glob("**/*.mmd"))
    if mmds:
        errors.append(f"[diagrams] Found {len(mmds)} prohibited .mmd files in diagrams/: {[str(m.relative_to(ROOT)) for m in mmds[:5]]}")

    diag_files = [
        p for p in diag_dir.glob("**/*.md")
        if p.name.lower() != "readme.md"
    ]
    for p in diag_files:
        text = p.read_text(encoding="utf-8", errors="replace")
        if "```mermaid" not in text:
            errors.append(f"[diagrams] Missing fenced ```mermaid block in {p.relative_to(ROOT)}")

    catalog_path = diag_dir / "catalog.yaml"
    if not catalog_path.is_file():
        errors.append("[diagrams] Missing diagrams/catalog.yaml")
        return

    try:
        import yaml  # type: ignore
        cat = yaml.safe_load(catalog_path.read_text(encoding="utf-8"))
        entries = cat.get("diagrams", []) if isinstance(cat, dict) else []
        cat_paths = set()
        for item in entries:
            rel = str(item.get("path", ""))
            cat_paths.add(rel.replace("\\", "/"))
            if not (ROOT / rel).is_file():
                errors.append(f"[diagrams] catalog.yaml points to missing file: {rel}")
        actual_paths = {str(p.relative_to(ROOT)).replace("\\", "/") for p in diag_files}
        for missing_in_cat in sorted(actual_paths - cat_paths):
            errors.append(f"[diagrams] Diagram file missing from catalog.yaml: {missing_in_cat}")
    except ImportError:
        # Fallback lightweight regex check if PyYAML is unavailable in minimal Python environment
        cat_txt = catalog_path.read_text(encoding="utf-8")
        cat_paths = {
            rel.strip().strip('"').strip("'").replace("\\", "/")
            for rel in re.findall(r"(?m)^\s*path:\s*(.+)$", cat_txt)
        }
        for rel in sorted(cat_paths):
            if not (ROOT / rel).is_file():
                errors.append(f"[diagrams] catalog.yaml points to missing file: {rel}")
        actual_paths = {str(p.relative_to(ROOT)).replace("\\", "/") for p in diag_files}
        for missing_in_cat in sorted(actual_paths - cat_paths):
            errors.append(f"[diagrams] Diagram file missing from catalog.yaml: {missing_in_cat}")


def check_schemas() -> None:
    schemas_dir = ROOT / "schemas"
    for p in sorted(schemas_dir.glob("**/*.json")):
        try:
            raw = p.read_text(encoding="utf-8")
            if "vrmmotiongeneration.local" in raw:
                errors.append(f"[schemas] Stale domain 'vrmmotiongeneration.local' in {p.relative_to(ROOT)}")
            data = json.loads(raw)
            if "$schema" not in data or "$id" not in data:
                errors.append(f"[schemas] Missing $schema or $id in {p.relative_to(ROOT)}")
        except Exception as exc:
            errors.append(f"[schemas] Invalid JSON in {p.relative_to(ROOT)}: {exc}")

    openapi_files = [
        schemas_dir / "openapi" / "auth-api.yaml",
        schemas_dir / "openapi" / "memory-observatory-api.yaml",
    ]
    for openapi_file in openapi_files:
        if not openapi_file.is_file():
            errors.append(f"[schemas] Missing {openapi_file.relative_to(ROOT)}")
        else:
            txt = openapi_file.read_text(encoding="utf-8")
            if not re.search(r"(?m)^openapi:\s*\S+", txt):
                errors.append(f"[schemas] Missing 'openapi:' header in {openapi_file.relative_to(ROOT)}")


def check_agent_pack() -> None:
    script = ROOT / ".agents" / "scripts" / "validate_agent_pack.py"
    res = subprocess.run([sys.executable, str(script)], capture_output=True, text=True)
    if res.returncode != 0:
        errors.append(f"[agent-pack] validate_agent_pack.py failed:\n{res.stdout}\n{res.stderr}")


def main() -> None:
    check_structure()
    check_links_and_hygiene()
    check_docs_frontmatter()
    check_diagrams()
    check_schemas()
    check_agent_pack()

    if errors:
        print("REPOSITORY GOVERNANCE CHECK FAILED")
        for err in errors:
            print(f"- {err}")
        sys.exit(1)

    print("REPOSITORY GOVERNANCE CHECK PASSED (structure, links, frontmatter, diagrams, schemas, agent-pack)")


if __name__ == "__main__":
    main()
