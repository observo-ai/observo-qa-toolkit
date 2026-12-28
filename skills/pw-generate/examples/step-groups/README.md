# Worked example: step group helpers

What `pw-generate` (section 5B) produces for one test case whose Preconditions
insert step groups, and what `/pw-sync groups` (section 5C) reads back.

## Input

Test case `DEMO-42` "Owner renames a workspace from its settings" has two
steps of its own and two step groups in its Preconditions, the first of which
nests a third group:

```
P1   Log in and get a token                     group 1f9c2b7e…, version 7
P1.1   Open the login page
P1.2   Sign in as {{regular_user_email}} with {{valid_password}}
P1.3   Refresh the session token                group 7c41e0d2…, version 3 (nested)
P1.3.1   Call the token refresh endpoint
P1.3.2   Reload the dashboard
P2   Seed a workspace                           group c2d8a4f1…, version 2
P2.1   Create a workspace through the API ({{workspace_name}})
P2.2   Open the workspace list
```

The MCP responses the skill starts from are in [`mcp/`](mcp/):

- `get_test_case.DEMO-42.json`: the case, its `precondition_groups` (in
  order, expanded) and `rendered_preconditions`;
- `get_step_group.<id8>.json`: each group's `version_no` and DIRECT `items`,
  one read per distinct group, nested ones included.

Assumed discovery: `playwright_root` is the repo root, `spec_dir` is `tests`,
no Page Objects, no selectors registry, no tier tags, and the variables helper
from step 5A lives at `utils/observo-vars.ts`.

## Output

[`output/tests/`](output/tests/):

| File | What it is |
|---|---|
| `support/step-groups/log-in-and-get-a-token.ts` | helper `logInAndGetAToken(page, path)`; its item 3 is a call to the nested helper with `` `${path}.3` `` |
| `support/step-groups/refresh-the-session-token.ts` | helper `refreshTheSessionToken(page, path)`, the nested group |
| `support/step-groups/seed-a-workspace.ts` | helper `seedAWorkspace(page, path)` |
| `workspaces.spec.ts` | the case's test: `logInAndGetAToken(page, 'P1')`, `seedAWorkspace(page, 'P2')`, then the case's own two steps |

Every helper has the signature `(page, path)`. Each shared step sits under a
`// observo-step: <key>` line, the first 16 hex characters of SHA-256 over
`JSON.stringify([action, data, expected])`; the sync keeps a step's body only
while that key is unchanged. All three groups have direct steps, so each helper
wraps its body in `test.step('<path> <group name>')`; a group with no direct
steps would emit no wrapper, only its calls to nested helpers.

Each helper starts with the header the sync reads:

```
// observo-step-group: {"group_id":"1f9c2b7e-4d3a-4c1e-9a55-0b8e6f2d7a10","version_no":7,"name":"Log in and get a token"}
```

## The step titles a run reports

Run against a stub app, the test produces this step tree in Playwright's JSON
report, and `observo run import` (and `pw-run`) read it as follows:

```
P1 Log in and get a token                 group: rolled up, not sent
  P1.1 Open the login page                sent as P1.1
  P1.2 Sign in as {{regular_user_email}} with {{valid_password}}   sent as P1.2
  P1.3 Refresh the session token          group: rolled up, not sent
    P1.3.1 Call the token refresh endpoint   sent as P1.3.1
    P1.3.2 Reload the dashboard              sent as P1.3.2
P2 Seed a workspace                       group: rolled up, not sent
  P2.1 Create a workspace through the API sent as P2.1
  P2.2 Open the workspace list            sent as P2.2
Open the workspace settings               case step 1
Rename the workspace and save             case step 2
```

The paths are the ones `rendered_preconditions` gives the same steps, and the
case's own steps keep the numbers 1 and 2.

A case that inserts only "Refresh the session token", as its second group,
calls `refreshTheSessionToken(page, 'P2')` and reports `P2.1` / `P2.2` from
the same helper file.

## Sync

Someone edits "Refresh the session token" in Observo, and its `version_no`
becomes 4. `/pw-sync groups` reads the three headers, calls `get_step_group`
for each and finds:

```
log-in-and-get-a-token.ts      1f9c2b7e  current (v7)
refresh-the-session-token.ts   7c41e0d2  stale v3 -> v4
seed-a-workspace.ts            c2d8a4f1  current (v2)
```

The parent stays current: it only calls the nested helper, and a nested group
versions on its own. The sync shows the cases the group reaches
(`get_step_group_usage`) and, on a yes, regenerates
`refresh-the-session-token.ts` in place with `"version_no":4` in its header.

## Edge case: a line separator in a group name

Group names and step text are user text. [`mcp/get_step_group.e5a1c0de.json`](mcp/get_step_group.e5a1c0de.json)
is a group named `"Sign in\u2028as caf\u00e9 admin"`: it holds U+2028 LINE
SEPARATOR, which `JSON.stringify` leaves raw and which ends a `//` comment, so
a header written with plain `JSON.stringify` would let the rest of the name
run as code. 5B.4 escapes every non-ASCII character in the header, which gives
[`sign-in-as-cafe-admin.ts`](output/tests/support/step-groups/sign-in-as-cafe-admin.ts):

```
// observo-step-group: {"group_id":"e5a1c0de-6b2f-4d8a-9c71-3f0e2a4b5d96","version_no":1,"name":"Sign in\u2028as caf\u00e9 admin"}
```

The line is pure ASCII, so the 5C index regex reads it, and `JSON.parse` gives
back the exact name. The titles collapse whitespace (U+2028 included) to one
space and keep the accent readable: `P1 Sign in as café admin`,
`P1.1 Open the admin console`. The slug drops the accent:
`sign-in-as-cafe-admin`.
