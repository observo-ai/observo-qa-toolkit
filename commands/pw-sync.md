---
name: pw-sync
description: Playwright ↔ Observo bridge. Usage: /pw-sync <import|push|run|status|update|groups> [options]
argument-hint: <import|push|run|status|update|groups> [--project <code>] [--suite <code>] [--run <code>] [--case <code>] [--name "<text>"]
---

# /pw-sync

Sync Playwright tests with Observo — import cases as specs, create runs, push results with attachments, report coverage gaps, update cases from drifted tests, or regenerate step group helpers whose group changed.

Arguments: $ARGUMENTS

## Routing

Parse the first positional argument and dispatch:

- `import` → **Observo cases → Playwright specs.** Requires `--project <code>`, optional `--suite <code>`. Generates through `pw-generate` Mode A, including its step group helpers (5B) and the stale-helper sync at its start (5C). Generates one spec file per suite, wires `type: 'observo'` annotations, does NOT flip `automation_status` to `AUTOMATED` (that happens after a real green run).
- `push` → **Playwright results → Observo run.** Requires `--run <run-code>` (e.g. `RUN-42`). Uses latest `playwright-report/results.json` if fresh; otherwise re-runs with `--reporter=json,html`. Resolves the run UUID once (`get_run`), as `pw-run` step 4B does. Per-test `update_case_in_run` (`run_id` = run UUID, result in `payload`) as `pw-run` step 7; step writeback follows `pw-run` steps 8 and 8A exactly, including 8A's identity check and step 8's rule for parametrized cases: split off P-steps (titles matching `^P([1-9][0-9]*(?:\.[1-9][0-9]*)*)(?:\.?(?:\s|$)|:)`) first, per-step `update_step_in_run` (`run_id` = run UUID) only when the count of the remaining main steps matches 1:1, and shared steps by `precondition_path` as 8A says; attaches `trace.zip`/`screenshot.png`/`video.webm` only for FAILED/BLOCKED. Reports unlinked tests.
- `run` → **Create a new Observo run from annotated tests.** Requires `--project <code>`, optional `--name "..."` (default `Playwright @ <branch> <YYYY-MM-DD HH:MM>`). Greps `type: 'observo'` annotations, resolves short codes → UUIDs, calls `create_run`. Returns the run code.
- `status` → **Coverage gap report.** Requires `--project <code>`, optional `--suite <code>`. Four buckets: Linked / Unautomated / Unlinked / Stale.
- `update` → **Sync Playwright steps → Observo case.** Requires `--case <code>`. Extracts ordered `test.step('...')` blocks, writes them to the Observo case via `update_test_case`. A step whose title is a P-path (as in `push`) and every call to a step group helper are shared steps, not the case's own: leave them out, and never write shared step text into the case's `steps[]` (a group is edited as a group in Observo). `pw-generate` prefixes `Step:` and a space to a case step whose text matches that regex or already starts with `Step:` and a space. Undo exactly that: strip the prefix only when the rest matches the P-path regex or itself starts with `Step:` and a space; any other title is written verbatim. Send only the fields being synced — never `owner_id` / `reviewer_id` (syncing steps does not make you the case's owner). Reads back and flags any field the MCP layer silently dropped (known: `priority` / `type` / `behavior`).
- `groups` → **Observo step groups → Playwright helpers.** Optional `--project <code>`, `--case <code>`. Reads the `// observo-step-group: {"group_id":…,"version_no":…}` header of every helper in the step groups dir, compares `version_no` with the group's current one (`get_step_group`), shows the cases each stale group reaches (`get_step_group_usage`), and offers once to regenerate the stale helpers and rewire tests whose case reordered its groups. Read-only on the Observo side. Specified in the `pw-generate` skill, sections 5B (helper shape) and 5C (this sync) — follow those, not the reference below.

If `$ARGUMENTS` is empty or the subcommand is unknown, print the usage line above and stop — don't guess.

## Prerequisites

The `observo` MCP server must be connected — its tools appear as `mcp__observo__*`. If they're missing, stop and tell the user to check `.mcp.json` and the `API_KEY` env var.

## Skill Reference

Full behaviour spec (status mapping, anti-patterns, defaults, MCP tool list, annotation format) lives in the `pw-sync` skill bundled with this plugin:

`.claude/plugins/observo-qa-toolkit/skills/pw-sync/SKILL.md`

Follow that document for every step — this command is a thin dispatch shim over the skill.
