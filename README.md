# cc-comm-eval — Claude Code Communication Evaluation

Analyze your own Claude Code conversation logs and get a graded, evidence-backed report on
**how you communicate with Claude Code** — your prompts, corrections, scoping, and tool use — not
Claude's answers.

The heavy lifting (parsing ~260 MB of logs) runs in a **Docker + TypeScript** pipeline; you read a
compact digest and a graded report. An optional **deep semantic pass** re-grades the borderline
dimensions by reading the actual surrounding dialogue with a fan-out of classifier agents, instead
of trusting keyword heuristics alone.

> Scope: the last **30 days** of logs (enforced in `scripts/recase.mjs`, `WINDOW_DAYS=30`).
> Everything stays local — `data/`, `.e404/`, `review.md`, and `reviews/` are gitignored.

---

## How it works

Two layers, from cheap-and-fast to thorough:

1. **Metric pipeline (TS in Docker).** Sync the host's `~/.claude/projects` logs into `data/`, then
   stream every `.jsonl` and compute communication metrics + a curated set of redacted example
   prompts → `.e404/review/digest.json`. Only genuine human-authored prose is counted (tool results,
   slash-command bodies, IDE-injected context, and sub-agent transcripts are excluded).
2. **Grade against the rubric.** The `cc-comm-eval` skill reads the digest and grades the 8 rubric
   dimensions 1–5, then writes a Russian report to `review.md`.
3. **Deep semantic re-evaluation (optional, higher fidelity).** `scripts/recase.mjs` re-extracts the
   relevant cases **with their surrounding dialogue**, splits them into batches, and a Workflow of
   classifier agents judges each case in context (e.g. *would a concrete reference have changed the
   outcome?*, *is this interrupt a benign self-steer or real thrash?*). Results are aggregated
   deterministically and written as a timestamped report under `reviews/`.

The deep pass exists because the keyword heuristics systematically misread a context-driven user:
a short "fix" that selects a menu option, or a no-file-path bug report that still pastes the exact
error, both look "vague" to a regex but are perfectly clear in context.

---

## Requirements

- **Docker Desktop** (the only host requirement for the metric pipeline — Node/tsx live in the image).
- Your Claude Code logs at `~/.claude/projects` (Windows: `C:/Users/<you>/.claude/projects`).
- For the deep pass: **Node.js** on the host (to run the `scripts/*.mjs`) and Claude Code (to run the
  Workflow agents).

## Quick start

```bash
# 1. Point the tool at your logs
cp .env.example .env            # then edit CLAUDE_LOGS_DIR (forward slashes on Windows)

# 2. Build the image (first run / after Dockerfile changes)
docker compose build analyzer

# 3. Sync logs into data/  (first sync copies ~260 MB; later runs are incremental)
docker compose run --rm analyzer npm run sync

# 4. Extract the digest
docker compose run --rm analyzer npm run extract
#    → .e404/review/digest.json (+ digest.md)

# 5. Grade it
#    In Claude Code, invoke the skill:  /cc-comm-eval
#    → writes the report to review.md
```

Windows PowerShell helpers are in `scripts/`: `sync.ps1`, `analyze.ps1`.

### Useful flags

```bash
docker compose run --rm analyzer npm run sync -- --dry-run        # preview the sync
docker compose run --rm analyzer npm run extract -- --subset 10   # smoke test on a few files
docker compose run --rm analyzer npm run extract -- --since 2026-05-01 --until 2026-06-01
docker compose run --rm analyzer npm run analyze                  # sync + extract in one go
```

## Deep semantic re-evaluation (optional)

Run after a sync. These scripts run on the **host** with Node:

```bash
node scripts/recase.mjs        # build contextual case sets → .e404/review/cases*.json
node scripts/split-cases.mjs   # split into agent batches  → .e404/review/batches/
# then, in Claude Code, run the classifier Workflows:
#   recase-eval    — crit. 1 (Specificity) + 5 (Steering/interrupts)
#   recase-goals   — crit. 2 (Goal clarity) + 3 (Context provision)
#   recase-decomp  — crit. 4 (Scoping & decomposition)
# verify a disputed case against the raw transcript:
node scripts/whichfile.mjs "proj-16/sess-140"      # alias → file path
node scripts/window.mjs <file.jsonl> <turnIndex>   # print the surrounding turns
```

The agents read each case **with context** and return structured verdicts; the report is written to
`reviews/review-<YYYY-MM-DD-HH-MM>.md` and indexed in `review.md`.

---

## The 8 rubric dimensions

Full anchors and scoring process: [`.claude/skills/cc-comm-eval/rubric.md`](.claude/skills/cc-comm-eval/rubric.md).

| # | Dimension | Weight | Judges |
|---|-----------|:------:|--------|
| 1 | Specificity & Precision | 18% | Concrete referents — file/symbol/exact symptom/expected-vs-actual |
| 2 | Goal & Outcome Clarity | 15% | Is "done" defined — acceptance criteria, constraints, non-goals |
| 3 | Context Provision | 12% | Front-loading pasted errors/logs/repro instead of describing them |
| 4 | Scoping & Decomposition | 12% | Right-sized requests — no mega-dumps, no trivial floods |
| 5 | Steering & Correction Efficiency | 13% | Economical, specific corrections vs interrupt/redo thrash |
| 6 | Front-loading & Planning | 10% | Plan mode / specs before the agent acts |
| 7 | Tool & Workflow Leverage | 10% | Slash commands, skills, permission modes, fresh sessions |
| 8 | Consistency & Signal-to-Noise | 10% | Each message carries intent; little no-information churn |

Composite (0–100) = Σ(score×weight) / 100 × 20. Grades: A ≥ 90 · B ≥ 80 · C ≥ 70 · D ≥ 60 · F < 60.

## Output & reports

- `review.md` — **index**: a history table of every run (date, composite, per-dimension scores) with
  links to full reports. New runs append a row, they do not overwrite.
- `reviews/review-<timestamp>.md` — one full report per run (per-dimension definitions, scale,
  score + justification on real cases, recommendations).
- `.e404/review/digest.{json,md}` — raw metrics + redacted example prompts from the metric pipeline.
- `.e404/review/cases*.json`, `batches/` — contextual case sets for the deep pass.

## Project structure

```
src/                     # metric pipeline (TypeScript, runs in Docker)
  sync.ts                #   mirror ~/.claude/projects → data/ (incremental, idempotent)
  extract.ts             #   stream logs → digest.json (metrics + example buckets)
  types.ts               #   record + digest shapes
  lib/                   #   classify (human vs injected), heuristics (anchors/vagueness),
                         #   redact (heuristic PII scrub), examples (aliasing), jsonl, walk
scripts/                 # host-side helpers (Node .mjs + PowerShell .ps1)
  recase.mjs             #   build contextual case sets for the deep pass
  split-cases.mjs        #   split cases into agent batches
  whichfile.mjs          #   resolve a proj/sess alias back to a log file
  window.mjs             #   print the surrounding turns of a given case
.claude/skills/cc-comm-eval/
  SKILL.md               #   the grading skill
  rubric.md              #   8 dimensions, anchors, scoring process
Dockerfile, docker-compose.yml, .env.example
```

## Privacy

Everything stays on your machine. `data/` (synced logs), `.e404/` (digests, case sets), `review.md`,
and `reviews/` are all gitignored. Redaction in the digest and example snippets is **heuristic, not a
guarantee** — it scrubs emails, IPs, UUIDs, tokens, and absolute path prefixes, but the reports quote
real prompts, so keep them local.

---

_Tooling is TypeScript-in-Docker (no Python). Generated reports are written in Russian; the codebase
and this README are in English._
