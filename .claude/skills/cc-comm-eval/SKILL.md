---
name: cc-comm-eval
description: Evaluate and improve how the user communicates with Claude Code by analyzing their own conversation logs. Syncs the logs into the project, runs a containerized TypeScript extractor that builds a compact metrics+examples digest, grades the user against a detailed rubric, and writes a graded report with concrete before→after prompt rewrites to review.md at the repo root. Use when the user asks to assess, score, grade, or improve their prompting / their communication with Claude Code, or to analyze their past sessions.
allowed-tools: Bash, Read, Write, Glob, Grep
---

# Claude Code Communication Evaluation

Produce a graded, evidence-backed evaluation of **how the user communicates with
Claude Code**, written to `review.md` at the project root. The heavy lifting (parsing
~264 MB of logs) happens in a Docker + TypeScript pipeline; you read only the compact
digest it emits, then grade against `rubric.md`.

## Pipeline (run in order)

All commands run from the **repo root** (the dir containing `docker-compose.yml`).

1. **Preflight.**
   - Confirm the repo root (nearest ancestor with `docker-compose.yml` + `.claude/skills/cc-comm-eval/`).
   - Check Docker is up: `docker info` (Bash). If it errors, stop and tell the user to start Docker Desktop.
   - Ensure `.env` exists. If not: copy `.env.example` → `.env` and confirm `CLAUDE_LOGS_DIR`
     points at the user's `~/.claude/projects` (Windows: `C:/Users/<you>/.claude/projects`, forward slashes).

2. **Build the image (first run / after Dockerfile changes):**
   `docker compose build analyzer`

3. **Sync the logs** (skip if `data/projects/` already populated and the user didn't ask to re-sync):
   `docker compose run --rm analyzer npm run sync`
   - Warn that the first sync copies ~264 MB; later runs are incremental.
   - For a no-op preview: `docker compose run --rm analyzer npm run sync -- --dry-run`.

4. **Run the extractor:**
   `docker compose run --rm analyzer npm run extract`
   - Quick smoke test over a few files: `... npm run extract -- --subset 10`.
   - Optional window: `... npm run extract -- --since 2026-05-01 --until 2026-06-01`.
   - If it exits non-zero, surface the printed `malformedLines` / "no files" guidance and stop.
   - Confirm the printed digest size is under the cap.

5. **Read the rubric in full:** `.claude/skills/cc-comm-eval/rubric.md`.

6. **Read the digest:** `.e404/review/digest.json` (and `.e404/review/digest.md` if helpful).
   **Never read the raw logs under `data/projects/`** — they're huge and already summarized.

7. **Grade** each of the 8 rubric dimensions 1–5 on its anchor scale:
   - Cite the specific `metrics.*` value(s) behind each score (see `digest.rubricInputs`).
   - For any score ≤ 3, cite at least one example alias (e.g. `proj-02/sess-07`).
   - For the weakest 3–5 dimensions, write a **before → after** rewrite from a *real* digest
     example: quote the truncated original, then an improved version that would score higher.

8. **Synthesize:** composite score (0–100) + letter grade, **Top 5 improvements** ranked by
   `(5 − score) × weight`, and a short "What you already do well".

9. **Write `review.md`** at the repo root using the template below. **Write the report prose in
   Russian** — but keep file paths, JSON field names, code identifiers, and the user's quoted
   example prompts in their original form, and keep the suggested "После" (after) rewrites as
   ready-to-paste English prompts (that's what the user types to Claude). Then print a 5-line
   summary (composite grade + the single highest-leverage improvement).

This skill writes only `review.md` (and the extractor writes `digest.*`). It never edits the
synced logs.

## review.md template (Russian — keep code/paths/quoted prompts original)

```markdown
# Обзор коммуникации с Claude Code

_Сформировано <date> · проанализировано <from>→<to> · <N> написанных вами промптов в <S> сессиях / <P> проектах · дайджест <K> КБ_

**Итоговая оценка: <score>/100 (<letter>)**

## Сводка оценок
| # | Критерий | Вес | Балл | Обоснование |
|---|----------|-----|------|-------------|
| 1 | Конкретность и точность | 18% | x/5 | … |
| … | … | … | … | … |

## Доказательства и анализ
### 1. Конкретность и точность — x/5
- Метрики: …
- Примеры: proj-xx/sess-yy — …
- (слабые критерии) Было → Стало:
  - Было: "<реальный промпт>"
  - Стало: "<improved English prompt>"
…

## Топ-5 улучшений
1. **<смена привычки>** — почему важно; ожидаемый эффект. (рычаг: …)
…

## Что вы уже делаете хорошо
- …
```

## Notes
- Metrics exclude tool results, slash-command records, IDE-injected context, and sidechain/subagent
  transcripts — they reflect genuine human-authored prompts only.
- Redaction in the digest is heuristic, not a PII guarantee; everything stays local (`data/` and
  `.e404/` are gitignored). `review.md` itself is tracked — keep quoted examples short and free of secrets.
