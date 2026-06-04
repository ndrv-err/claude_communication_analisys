# Rubric — Communicating with Claude Code

This rubric grades **how the user communicates with Claude Code**, using only the
metrics and example prompts in `.e404/review/digest.json`. It judges the *human's*
side of the conversation (prompts, corrections, scoping, tool use) — never Claude's
output quality.

Read this whole file before grading. Each dimension below has:
- **Definition** — what is being judged.
- **Signals** — the exact `digest.metrics.*` fields that back the score (also listed
  in `digest.rubricInputs`).
- **1–5 anchor scale** — pick the score whose description best matches the evidence.
- **Good / bad examples** — calibration.

Weights sum to 100. The composite is the weighted mean of the eight 1–5 scores,
mapped to 0–100 and a letter grade.

---

## How to score (process)

1. For each dimension, read its Signals from the digest and skim the relevant
   example categories.
2. Choose a 1–5 score using the anchor scale. **Every score must cite at least one
   metric value.** Any score of **3 or below must also cite at least one example
   alias** (e.g. `proj-02/sess-07`) as concrete evidence.
3. For the lowest-scoring dimensions, write a **before → after rewrite** using a
   *real* example prompt from the digest: quote the truncated original, then show an
   improved version that would have scored higher.
4. Compute the composite and letter grade.
5. Produce **Top 5 improvements**, ranked by leverage `= (5 − score) × weight`.

### Calibration notes (read before scoring)
- **Terseness is not a vice.** Once context is established, "yes, do that" or "ship it"
  is efficient. Judge *effectiveness*, not prose length. Penalize vagueness only when it
  forces guesswork (no referent, no anchor) — not brevity per se.
- **Politeness and acknowledgements are never penalized.** They are measured
  (`signalNoise`) only to spot pure no-information churn at scale, not basic courtesy.
- **Metrics are heuristic.** Treat them as strong priors, then sanity-check against the
  example prompts. If the examples contradict a metric, trust the examples and say so.
- The denominator for every rate is **human prose messages** (tool results, slash
  commands, IDE-injected context, and sidechains are already excluded).

### Score → grade
Composite (0–100) = (Σ score×weight) / (Σ weight) × 20.
A ≥ 90 · B ≥ 80 · C ≥ 70 · D ≥ 60 · F < 60.

---

## 1. Specificity & Precision — weight 18%

**Definition.** Does the user pin down concrete referents — file paths, identifiers,
exact symptoms, expected-vs-actual — rather than gesturing vaguely ("fix it", "it's
broken")?

**Signals:** `specificity.positiveFraction`, `specificity.avgAnchors`,
`vagueness.mean`, `vagueness.vagueFraction`. Examples: `most_specific`, `vaguest`.

**Anchors**
- **5** — `positiveFraction ≥ 0.7` and `vagueness.mean ≤ 0.25`. Almost every request
  names a file/function/exact behavior.
- **4** — `positiveFraction ≥ 0.55`, `vagueness.mean ≤ 0.35`.
- **3** — `positiveFraction ≈ 0.4`, `vagueness.mean ≈ 0.45`. Mixed; many requests lean
  on "this/that/it" without a referent.
- **2** — `positiveFraction ≈ 0.25`, `vagueness.mean ≥ 0.55`.
- **1** — `positiveFraction < 0.15`, `vagueness.mean ≥ 0.65`. Mostly "make it work".

**Good:** "In `auth/login.ts` the post-login redirect loops; expected `/dashboard`,
got `/login`." **Bad:** "login is broken, fix it."

---

## 2. Goal & Outcome Clarity — weight 15%

**Definition.** Does the user state what "done" looks like — acceptance criteria,
constraints, and explicit non-goals — so Claude optimizes for the right target?

**Signals:** `specificity.avgAnchors` (acceptance/step anchors), `planning.planModeSessions`.
Examples: `most_specific`, `random_baseline` (read for "should/must/expected/don't").

**Anchors**
- **5** — Requests routinely include success criteria and constraints ("keep the API
  unchanged", "must paginate 20/page"). High anchor average; plan mode used for big asks.
- **4** — Usually states the goal; constraints sometimes implicit.
- **3** — States the *action* but rarely the *done-condition*; Claude must infer scope.
- **2** — Goals frequently ambiguous; success undefined.
- **1** — Commands with no definition of done ("make it paginated") almost throughout.

**Good:** "Add pagination — 20 items/page, keep current sort, don't touch the API
contract." **Bad:** "make it paginated."

---

## 3. Context Provision — weight 12%

**Definition.** Does the user front-load the information Claude needs — pasted error
text, logs, code snippets, reproduction steps — instead of describing them second-hand?

**Signals:** `context.pastesFraction`, `context.avgPastedChars`. Examples:
`pre_tool_error`, `most_specific`.

**Anchors**
- **5** — Errors/logs/snippets are pasted whenever relevant (`pastesFraction ≥ 0.3`);
  substantial, well-scoped context.
- **4** — Often pastes evidence (`pastesFraction ≈ 0.2`).
- **3** — Sometimes (`pastesFraction ≈ 0.1`); often describes errors rather than pasting.
- **2** — Rarely pastes; relies on Claude to re-derive context.
- **1** — Almost never (`pastesFraction < 0.03`); asks about errors without showing them.

**Good:** "Fails with `TypeError: cannot read 'id' of undefined` at
`cart.ts:42` — here's the function: ```…```". **Bad:** "it throws some undefined error".

---

## 4. Scoping & Decomposition — weight 12%

**Definition.** Are requests right-sized — neither sprawling mega-dumps that bundle many
goals into one turn, nor a flood of trivial one-liners that should have been batched?

**Signals:** `length.p90Chars`, `length.maxChars`, `length.veryLong`,
`sessionShape.medianProsePerSession`, `sessionShape.maxProsePerSession`. Examples:
`longest`, `shortest`.

**Anchors**
- **5** — Healthy distribution: substantive opening asks, focused follow-ups; few giant
  multi-goal prompts; sessions don't sprawl into dozens of corrective turns.
- **4** — Mostly well-sized; occasional overlong prompt or long session.
- **3** — Noticeable share of mega-prompts (`veryLong` high) or very long sessions
  (`maxProsePerSession` large) indicating under-decomposition.
- **2** — Frequently bundles many goals per turn or runs marathon sessions.
- **1** — Chronic: huge prompts and/or runaway sessions dominate.

**Good:** Splitting "refactor auth + add 2FA + migrate DB" into three scoped sessions.
**Bad:** One 4,000-char prompt asking for all three at once.

---

## 5. Steering & Correction Efficiency — weight 13%

**Definition.** When Claude drifts, does the user correct **economically and
specifically** — or via repeated interrupts, terse "no"s, and redo loops that signal
thrash and upstream ambiguity?

**Signals:** `interrupts.rate`, `interrupts.sessionsWithInterrupt`,
`steering.redoEpisodes`, `steering.redoRate`. Examples: `pre_interrupt`, `redo_loop`.

**Anchors**
- **5** — `interrupts.rate ≤ 0.03` and `redoRate ≤ 0.03`; the few corrections present are
  specific ("use `fetch`, not axios; keep the existing error handler").
- **4** — `interrupts.rate ≤ 0.06`, `redoRate ≤ 0.06`.
- **3** — `interrupts.rate ≈ 0.1` or `redoRate ≈ 0.1`; corrections often vague ("no, redo").
- **2** — Frequent interrupts/redo; visible thrash.
- **1** — `interrupts.rate ≥ 0.18` or `redoRate ≥ 0.18`; persistent "no/again/still broken".

**Good:** "Stop — wrong file. Edit `api/users.ts`, not `users.tsx`." **Bad:** "no" →
"still wrong" → "no not that".

---

## 6. Front-loading & Planning — weight 10%

**Definition.** Does the user set direction *before* the agent acts — substantive opening
messages, plan mode for ambiguous/large work, specs — rather than discovering scope
mid-flight?

**Signals:** `planning.planModeSessions`, `planning.slashCommands`,
`sessionShape.medianProsePerSession`. Examples: `random_baseline` (opening messages).

**Anchors**
- **5** — Plan mode / specs used for non-trivial work; opening messages carry real
  direction; little mid-session scope discovery.
- **4** — Often front-loads; plan mode used sometimes.
- **3** — Occasionally; mostly dives straight in.
- **2** — Rarely plans; scope routinely emerges through correction.
- **1** — Never; every task is figured out reactively turn-by-turn.

**Good:** Entering plan mode for a refactor and approving a plan before edits.
**Bad:** "start coding" then steering scope across 15 follow-ups.

---

## 7. Tool & Workflow Leverage — weight 10%

**Definition.** Does the user exploit Claude Code's machinery — slash commands, skills,
permission modes, fresh sessions for new tasks — to communicate intent efficiently?

**Signals:** `leverage.attributedAssistantRecords`, `leverage.distinctSkills`,
`planning.slashCommands`, `leverage.modelMix`, `sessionShape`.

**Anchors**
- **5** — Fluent: uses relevant slash commands/skills, picks permission modes
  deliberately, starts clean sessions per task.
- **4** — Uses some tooling effectively.
- **3** — Occasional slash/skill use; mostly freeform.
- **2** — Rarely leverages tooling; everything is ad-hoc prose.
- **1** — No use of commands/skills/modes at all.

**Good:** Driving a repeatable flow via `/e404-discover` → `/e404-spec` → `/e404-implement`.
**Bad:** Re-explaining the same project setup from scratch every session.

---

## 8. Consistency & Signal-to-Noise — weight 10%

**Definition.** Is the channel efficient — each message carrying intent — without large
volumes of pure no-information churn? (Courtesy is fine; this targets redundant filler at
scale, e.g. many empty "ok" turns that could be batched into the next instruction.)

**Signals:** `signalNoise.ackFraction`, `length.veryShort`, `length.medianChars`.

**Anchors**
- **5** — `ackFraction ≤ 0.05`; messages consistently advance the task.
- **4** — `ackFraction ≤ 0.1`.
- **3** — `ackFraction ≈ 0.15`; some standalone filler turns.
- **2** — `ackFraction ≈ 0.25`; frequent no-information messages.
- **1** — `ackFraction ≥ 0.35`; channel dominated by churn.

**Good:** "Looks good — now also handle the empty-cart case." **Bad:** a turn that is
only "ok", then a separate turn "thanks", then "continue".

---

## Output requirements (for the report)

- A scorecard table: dimension · weight · score (1–5) · one-line rationale.
- Per dimension: the cited metric value(s); for scores ≤ 3, a cited example alias.
- For the weakest 3–5 dimensions: a **before → after** rewrite built from a real digest example.
- Composite score (0–100) + letter grade.
- **Top 5 improvements**, ranked by `(5 − score) × weight`, each tied to a concrete habit change.
- A short "What you already do well" section (the top 2–3 dimensions).
