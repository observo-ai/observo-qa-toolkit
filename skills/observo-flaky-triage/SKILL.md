---
name: observo-flaky-triage
description: Triage a red Observo test run — separate real regressions from flaky tests using the platform's computed flakiness_score, not manual inference. For each failing case, read its flakiness_score lineage (get_lineage → qa.flakiness.v1, window=10) and combine it with severity/type and a consecutive-failure check to deliver a per-case verdict. Use when the user asks "is this test flaky?", "what's actually broken vs just flaky?", "triage this red run", "build N is red — real bug or noise?", or otherwise wants to know whether a failing run is a genuine regression or known flake.
---

# Observo Flaky Triage Skill

Triage a **failed test run** in **Observo** (a test management platform — see https://observoai.co) and tell the user, per red case, whether it is a **real regression** or a **flaky test**. The deliverable is a ranked verdict in chat — this skill is **read-only**: it never mutes cases, files bugs, re-runs tests, or edits anything unless the user explicitly asks in a follow-up.

The core rule: **consume the platform's computed `flakiness_score`, do not reconstruct flakiness by hand.** Observo already derives a flakiness score per test case (function `qa.flakiness.v1`, over a window of the last 10 terminal runs). Eyeballing the pass/fail pattern across several builds is slower and weaker than reading that one provenance-backed number. Use the score as the primary signal; use a consecutive-failure check as the tie-breaker.

## Trigger

The user wants to know what's genuinely broken in a red run versus what's just noise. Phrases like:

- "build 105 is red in Observo Demo — what's actually broken vs just flaky?"
- "is DEMO-3 flaky or a real failure?"
- "triage the latest failed run in <project>"
- "this run went red, real regression or known flake?"
- "should I block the merge on these failures?"

If the project or run is unclear, **ask once** via `AskUserQuestion`:
- Which project (if not given) — or call `list_projects` first when the user named a project by name.
- Which run — default to the **most recent failed run** in the project; confirm only if ambiguous.

Skip the question when the user named a specific run (e.g. "build 105", `RUN-42`, a run key/UUID) or a single case (e.g. "is DEMO-3 flaky?").

## Workflow

### 1. Resolve the project and run

- If `project_id` is unknown, call `mcp__observo__list_projects` and match by name (e.g. "Observo Demo").
- Resolve the run:
  - Specific run named (run key, `RUN-N`, or a human label like "build 105") → call `mcp__observo__get_run` with that `run_key`. For a human label that is not a key, call `mcp__observo__list_runs` and match on `name`.
  - "latest" / unspecified → call `mcp__observo__list_runs` and pick the most recent run with `status = failed`.
- For a **single-case** question ("is DEMO-3 flaky?"), skip run resolution and go straight to step 3 with that one case.

### 2. Identify the red cases

From the `get_run` response, collect every case whose `status` is `failed`. Keep each case's `short_code` and `test_case_id` (UUID) — the UUID is the input to `get_lineage`. Passed cases are out of scope.

If `progress_stats` shows 0 failures, tell the user the run is green and stop.

### 3. Read the flakiness_score lineage per red case

For each red case, call:

```
mcp__observo__get_lineage(
  object_type   = "TestCase",
  object_id     = <test_case_id UUID>,
  property_name = "flakiness_score"
)
```

Parse `lineage.computed_value_json` — a JSON string like `{"score": 0.111, "window": 10, "sample_size": 10}`. The `score` is the fraction of status flips over the last `window` terminal runs.

Empty `lineage.id` (no provenance row) → the case has too few terminal runs to score. Say so explicitly ("not enough run history to score") rather than guessing flaky/real.

These calls are independent — issue them in parallel (one `get_lineage` per red case).

### 4. Pull severity and type

For each red case, take `severity` and `type` (and `name`) from this session's `get_run` / `get_test_case` data. If not already in context, call `mcp__observo__get_test_case` with the short code. Severity/type do **not** decide flaky-vs-real — they set the **urgency** of a real failure and whether to advise blocking.

### 5. Consecutive-failure tie-breaker

A low flakiness score that just failed is the strongest "real regression" signal. To confirm, check whether the case failed in the **immediately preceding** run too:
- If the prior run's data is already in context, use it.
- Otherwise call `mcp__observo__list_runs` and `mcp__observo__get_run` on the previous run and read this case's status.

A low-flakiness case red for **two or more runs in a row** = real regression with high confidence. A high-flakiness case is flaky regardless of the streak.

### 6. Classify each red case

Combine score + streak into a verdict. Default thresholds (tune to the user's wording, don't over-precision):

| flakiness_score | Classification | Default recommendation |
|---|---|---|
| **≥ 0.50** | Chronically flaky | Quarantine / ignore; do not block on it. If already `muted`, note it shouldn't be reddening the build. |
| **0.20 – 0.49** | Moderately flaky | Most likely flake — re-run once to confirm before dismissing, especially on a critical path. |
| **< 0.20** | Trustworthy red | Likely **real regression**, especially if failed ≥ 2 runs in a row. Recommend: do NOT merge; investigate. |
| no lineage row | Unknown | Not enough run history; report the gap, don't guess. |

Always factor in:
- **Severity / type** — a `< 0.20` failure on a `CRITICAL` / `SECURITY` case is the top-priority item even if everything else is also red.
- **`muted: true`** on the case — a muted flaky test should not be counted against the build; call that out.

### 7. Return the verdict

Rank cases **most-real-regression first** (lowest flakiness / highest severity at the top). For each, one tight block:

```
🔴 / 🟠 / 🟡 <SHORT-CODE> — "<case name>" · flakiness <score>, <SEVERITY> / <type>
<one-line verdict: real regression | re-check | known flake, with the reason and the recommended action>
```

Use the emoji to encode the verdict at a glance: 🔴 real regression (block), 🟠 re-check, 🟡 known flake (ignore/quarantine).

End with a one-line **bottom line**: "N real regression(s), M known-flaky, K to re-check."

Ground every flakiness claim in the **score from `get_lineage`**, not in a hand-built pass/fail pattern. If you also mention the cross-build pattern, frame it as a sanity check on the score, not the primary evidence.

### 8. Offer follow-up actions (do not auto-execute)

After the verdict, offer — but do not perform without explicit confirmation:
- File a bug for the real regression(s) (e.g. via the project's Jira integration).
- Mute / quarantine a confirmed-flaky case.
- Re-trigger a "re-check" case to confirm flake.

## Anti-patterns

- ❌ Reconstructing flakiness by fetching N runs and eyeballing the pass/fail pattern. The platform computes `flakiness_score` — read it via `get_lineage`. Manual inference is the exact mistake this skill exists to prevent.
- ❌ Calling a low-score case "flaky" just because it's red. Low score + red (especially ≥ 2 in a row) = **real regression**.
- ❌ Calling a high-score case a "regression" because this particular run failed. High score = it flips often; this red is most likely noise.
- ❌ Letting severity decide flaky-vs-real. Severity sets urgency and the block/no-block call, not the classification.
- ❌ Counting a `muted` flaky case against the build verdict without flagging that it's muted.
- ❌ Guessing flaky/real when `get_lineage` returns no provenance row. Report "not enough run history" instead.
- ❌ Muting cases, filing bugs, or re-running tests as part of triage. Triage is read-only; those are confirmed follow-ups.

## Tools used

| Tool | When |
|---|---|
| `mcp__observo__list_projects` | Step 1 — resolve project by name |
| `mcp__observo__list_runs` | Step 1 / 5 — find latest failed run, prior run for streak |
| `mcp__observo__get_run` | Step 1–2 — pull the run and its red cases |
| `mcp__observo__get_lineage` | Step 3 — **primary signal**: `flakiness_score` (`qa.flakiness.v1`, window 10) |
| `mcp__observo__get_test_case` | Step 4 — severity / type / name when not already in context |
| `AskUserQuestion` | Step 1 — disambiguate project / run when unclear |

Never invoked by this skill during triage: `update_test_case` (muting), `create_run` (re-runs), `delete_*`. Those are explicit follow-up actions the user confirms.

## Caveats

- `flakiness_score` is `qa.flakiness.v1` over a **window of the last 10 terminal runs**. A case with fewer than a meaningful number of terminal runs may have no lineage row or a low-confidence score — `sample_size` in the payload tells you how many runs backed it.
- The score measures **status churn**, not root cause. A test that is genuinely broken and then fixed and then broken again will read as flaky; conversely a brand-new regression on a previously-stable test reads as low-flakiness even on its first red. The consecutive-failure tie-breaker (step 5) exists to catch the second case.
- Thresholds in step 6 are defaults, not gospel. A `0.45` on a critical security case still deserves a re-check rather than a shrug.
- Manual-seed / demo runs may carry no attached error logs or stack traces; in that case the verdict rests on the score + streak + severity, and you should say so rather than inventing a failure reason.
