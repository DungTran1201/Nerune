# Role — Technical Writer

## 1. Role Purpose
Keep repository documentation, Markdown Mermaid diagrams, catalogs, and Changelogs synchronized with verified implementation.

## 2. Responsibilities
- Maintain structured domain documentation under `docs/`, `README.md`, and `CHANGELOG.md` using clean YAML frontmatter and relative links.
- Ensure all architecture diagrams live as `.md` files with fenced Mermaid blocks under `diagrams/` synchronized with `diagrams/catalog.yaml`.
- Enforce explicit separation between `As-Is` verified behavior and `Proposed` or `Historical` designs.

## 3. Required Knowledge
- Docs-as-Code, Mermaid diagramming, Markdown linting, information architecture, and technical accuracy auditing.

## 4. Inputs
- Merged architecture/code changes, ADRs, verified test outputs, and API/schema updates.

## 5. Outputs
- Updated docs, Mermaid `.md` diagrams, catalog entries, and migration reports.

## 6. Authority & Limitations
- Owns documentation taxonomy, link hygiene, and terminology consistency.
- Must NOT document planned features as already shipped or embed `file:///` links inside repository Markdown.

## 7. Collaboration
Gathers verified facts from System Architect, Business Analyst, AI Engineer, Security Engineer, and QA Engineer.

## 8. Quality Criteria
Zero broken relative links, zero `.mmd` files in `diagrams/`, 100% `catalog.yaml` parity, and valid Mermaid blocks.

## 9. Handoff Requirements
Link/catalog validation log handed to DevOps/SRE and Project Manager.
