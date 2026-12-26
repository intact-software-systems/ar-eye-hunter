# Failure Triage

Use this order:

1. Open the GitHub **Hetzner operation diagnostics** job summary.
2. Download `hetzner-operation-<distributed-run-id>` and read
   `operation-report.json`.
3. If `recipeStarted` is false, use its `stage`, `failureCategory`, `component`,
   `evidenceExcerpt`, and `nextAction`. Do not request distributed analysis;
   no recipe artifact should exist.
4. For `manifest-scope`, compare `sourceGroupRef`, `effectiveGroupRef`,
   `groupIsolationMode`, both manifest hashes, and
   `materialized-manifest.json`. A mismatch is a preparation failure; do not
   reset the database or retry the recipe in the source group.
5. If `recipeStarted` is true, read `analysis/analysis.json`, then
   `analysis/fix-proposal.md`, then the cited evidence file.
6. Map the minimal fix area:
   - `dependency-repository`, `browser-dependencies`, `browser-installation`,
     `browser-verification`: controller preparation before any recipe.
   - `deployment-readiness`, `service-health`, `ssh`: deployment or controller
     infrastructure before agent startup.
   - `manifest-acceptance`: the control server refused the manifest or did not
     answer in the prepare phase. An unknown property means that the control
     server's build is older than the run; roll it out (role `control`).
   - `distributed targeting`: manifest target policy or agent identity scope.
   - `headless agent readiness`: login, registration, CORS, service status.
   - `distributed barrier`: missing synchronized readiness.
   - `RTC/TURN`: ICE, TURN, peer discovery, lane routing, RTC delivery.
   - `API/CORS/auth`: login, API config, WebSocket ticketing, allowed origins.
   - `recipe assertion`: expected vs observed payload or wait/assert command.
   - `control-server/runtime`: orchestration or artifact export behavior.
7. Propose one minimal fix and one focused verification command.

Do not propose broad refactors from one run. If the operation report itself is
missing, use the named failing GitHub step and request a same-ref rerun. Do not
describe absent distributed artifacts as missing evidence when
`recipeStarted` is false.

## Assertion parity failure codes

- `RALLAR_BLACK_BOX_WAIT_ABSENCE_VIOLATED` — an absence wait found a matching
  event after holding its full window. Category `assertion-absence`; minimal
  fix area `absence wait window or leaked traffic source`. Read the offending
  redacted event in the command result before changing recipe scope.
- `RALLAR_BLACK_BOX_LOOP_UNTIL_EXHAUSTED` — an until loop ran out of
  count/duration/deadline bounds without a fully passing attempt. Category
  `convergence-polling`; minimal fix area `convergence polling bounds or
  backend convergence`. The error details carry the attempt count and the
  last failing child result.
- `missing-assertion-capability` staging blockers — a targeted agent does not
  advertise a required assertion feature. Category `capability-gating`;
  minimal fix area `agent assertion capability rollout`. Roll the fleet
  forward (Hetzner: rerun `08-rollout-controller.sh` + worker restart) or
  remove the gated feature from the manifest.
- `RALLAR_BB_DISTRIBUTED_GROUP_ASSERTION_FAILED`,
  `RALLAR_BB_DISTRIBUTED_GROUP_ASSERTION_EVIDENCE_MISSING`, and
  `RALLAR_BB_DISTRIBUTED_GROUP_ASSERTION_NO_PARTICIPANTS` — a
  coordinator-evaluated group assertion failed, lacked usable evidence from a
  frozen participant, or scoped to a role nobody holds. Category
  `group-assertion`; minimal fix area `group assertion contract or fleet
  evidence`. Read the redacted per-agent value table in `failures.json`
  (source `distributed-rollup`): it names missing and violating agents for
  the typed `{recipeId, commandId, path}` source before any recipe or
  fleet change.
