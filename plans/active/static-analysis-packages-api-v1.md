# Static analysis: packages and api-v1

Static only. No runtime profile, no EXPLAIN, no code change. Wall-clock cost, row counts, and heap versus index-only plans are uncaptured unless the query shape itself proves the work.

Scanned at `ee510bbb`. Scope: production TypeScript under `packages/**` and `apps/api-v1/**`. Tests were excluded by the repo style checker's production filter. `packages/shared-test` and `packages/shared-rtc-bench` are called out when a count includes them.

## Executive summary

The tree is already under a real static gate, and that gate is mostly clean on the rules it blocks. Transaction-write check passed with 57 advisory unresolved-callback rows and zero blocking findings. Cognitive load on 1,574 product files is one file at the refactor tier, nine at review, and forty at warning.

The expensive findings are request-path scans the current checkers do not look for:

1. Every RTC RTT policy read loads every presence session in the deployment, then keeps the two session ids it needed.
2. A non-idempotent client mutation range-scans every membership row in the workspace. An idempotent replay loads that principal's entire event history to find one event id.
3. Every CRDT mutation, including append, computes `sum(octet_length(snapshot_envelope)) over ()` and then `limit 1`. PostgreSQL evaluates the window before `LIMIT`, so every snapshot body for the document is measured to return one row.

Style debt a checker can already see, and that is worth gating for new code: 134 product functions over the 60-line standard, two CRDT files over the 1,200-line backstop, and one graph file at cognitive load 404. `function.length` is specified in the repo standard and is not implemented in the checker. `dprint` and `bun lint` are not steps in Release Gate.

## Hot path map

- Client mutation HTTP/AppInbox → `readClientMutation` → either `listSnapshotsForPrincipal` (workspace membership range, then each group's members and sessions; since #1010 `readGroupStateMembershipsForPrincipal` in `read-group-state-for-principal.ts`, which loads only each group's group and member rows) or `listEvents().find` (full event history).
- RTT AppInbox → `readPolicyInputs` in `create-api-v1-topology-services.ts` → `listAllPresenceSessions` → `findAllEntries(SESSIONS_NAMESPACE)` (full namespace `SELECT`, no `LIMIT`).
- CRDT append/admin → `PSqlCrdtMutationRepository.readMutation` → `readSnapshot` window aggregate. The log repository's `readSnapshot` uses the same query.
- WebSocket broadcast encodes once (`JsonWebSocketServer.broadcast`). Per-message payload rejection UTF-8-encodes `payload.resource` on the router path. That cost is linear in payload size and is secondary to the scans above.

## Findings

| Severity | Confidence       | Category     | Location                                                                                                                                                                                                                                                              | Why costly                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Complexity / memory                                                                                      | Validation                                                                                                                                                                                                                 | Suggested fix                                                                                                                                                                            |
| -------- | ---------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | Proven from code | I/O          | `apps/api-v1/src/composition/create-api-v1-topology-services.ts:160` via `packages/shared-server/rallar-system/group-state/persistence/group-state-repository-reads.ts:238` and `packages/shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts:118` | `readPolicyInputs` calls `listAllPresenceSessions()` on every RTT command. That is `findAllEntries` of the sessions namespace: every `store_value`, ordered by key, then a JSON decode, then an in-memory filter for two session ids.                                                                                                                                                                                                                          | O(all presence sessions) rows and bytes per RTT mutation.                                                | `EXPLAIN (ANALYZE, BUFFERS)` on `findAllEntries` for `SESSIONS_NAMESPACE` at 1k, 10k, and 100k sessions. Falsify if a later predicate pushes the filter into SQL and the plan touches one index lookup. It does not today. | Key sessions by session id, or query the two ids. Keep the full scan on the expiry sweep in `group-state-service.ts:190`, where a sweep is the job.                                      |
| High     | Proven from code | I/O          | `packages/shared-server/rallar-system/client-state/mutation/read-client-mutation.ts:245` and `packages/shared-server/rallar-system/group-state/persistence/read-group-state-for-principal.ts:93`                                                                      | First-time client mutations load every membership whose key starts with the workspace scope and ends with the principal suffix. The btree is `(store_namespace, store_key COLLATE "C")`. `right(store_key, …)` cannot use that index, so the prefix range is every member in the workspace. At the scan each hit then loaded the group, all members, the summary, and all sessions; since #1010 the client audience read loads only the group and member rows. | Index range proportional to workspace membership, then O(principal groups × members and sessions) reads. | `EXPLAIN` the prefix-suffix selector in `read-runtime-state-batch.ts:104` on a workspace with many groups. Falsify if the plan is an index lookup on the principal id.                                                     | Store a principal→group key, or put `principalId` in the sortable prefix. The nested visibility walk can stay once the candidate set is the principal's groups.                          |
| High     | Proven from code | I/O          | `packages/shared-server/rallar-system/client-state/mutation/read-client-mutation.ts:147`                                                                                                                                                                              | Idempotent replay does `(await repository.listEvents(ref)).find(eventId)`. Postgres `readAllPSqlClientStateEventRows` has no `LIMIT`. A point read already exists for group events (`readPSqlGroupStateEventRow`); the client store interface has no equivalent.                                                                                                                                                                                               | O(event history for that principal) rows and JSON, on the retry path.                                    | Count rows returned for one replayed command against a principal with a long history. Falsify if `listEvents` is paginated. It is not.                                                                                     | Add `readClientEvent(ref, eventId)` and call it from `readReceiptEvent`.                                                                                                                 |
| High     | Proven from code | Database     | `packages/shared-server/rallar-system/crdt/persistence/psql-crdt-mutation-repository.ts:228` and `psql-crdt-log-repository.ts:105`                                                                                                                                    | `sum(octet_length(snapshot_envelope)) over ()` plus `count(*) over ()` share a `SELECT` with `limit 1`. Window evaluation happens before `LIMIT`, so every snapshot envelope for the document is read to check a count the document row already stores (`snapshot_count` is compared with `metadata.snapshotCount` at `psql-crdt-log-repository.ts:121`). Append calls this from `readMutation` (`psql-crdt-mutation-repository.ts:56`).                       | O(snapshot bodies for the document) per append and per snapshot read.                                    | `EXPLAIN (ANALYZE, BUFFERS)` before and after removing the window. Falsify if the planner does not read the other envelopes. Standard window-then-limit evaluation says it does.                                           | Keep `snapshot_count` and a stored byte total on `crdt_documents`. Select the latest snapshot by the existing `(document_key, append_sequence DESC)` index with `limit 1` and no window. |
| Medium   | Proven from code | CPU          | `packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts:466`                                                                                                                                                                                | Every admitted message UTF-8-encodes `payload.resource` only to compare `.length` with the byte cap. Broadcast itself encodes once.                                                                                                                                                                                                                                                                                                                            | One allocation the size of the payload per message.                                                      | Allocation profile of the router under large payloads. Falsify if `resource` is already a byte length. It is a string.                                                                                                     | Compare a precomputed byte length from the decoder, or reject on string length only when the cap is in UTF-16 units.                                                                     |
| Low      | Proven from code | File density | `packages/shared-graph/graph/prune-graph.ts` cognitive load 404; `packages/shared/crdt/crdt-codec.ts` navigation length 1,327; `packages/shared/crdt/crdt-operations.ts` navigation length 1,532                                                                      | These are the only product files over the refactor tier or the 1,200-line backstop. `prune-graph.ts` is one graph algorithm (`kBestLinksOptimizedDLGraph` scores 79). The CRDT files are cohesive codecs and operations.                                                                                                                                                                                                                                       | Review cost, not a proven hot path.                                                                      | Read the owner-to-result path before splitting. A mechanical split that adds pass-through files fails the style standard.                                                                                                  | Split when a change touches them, along a real ownership boundary, or record an approved exception if cohesion is clearer.                                                               |
| Low      | Proven from code | Route shape  | `apps/api-v1/src/routes/graph-topology-routes.ts:113` (211 lines), `client-state-routes.ts:44` (129), `admin-operations/register-admin-operation-read-routes.ts:54` (128)                                                                                             | Route registration functions hold many handlers. The standard's handler target is 30 lines. The checker only measures handlers that match `app.get/post/put/patch/delete`, so a `register*` function of 200 lines is invisible to it.                                                                                                                                                                                                                          | Navigation.                                                                                              | n/a                                                                                                                                                                                                                        | Split registration by read, write, and admin when those files are next edited.                                                                                                           |

`writeRuntimeStateGuardedBatch` is 244 lines with cyclomatic complexity 1. It is one SQL statement. Length there is the query, not a decision nest.

Admin CRDT operations that are not `append` call `readCompleteUpdateHistory` (`psql-crdt-mutation-repository.ts:217`), an unbounded `crdt_updates` read. That is proven for compact, lifecycle, rebuild, and erase. It is not on the append path. Measure before treating it as a request-path bug.

`spa-statistics-group-reads.ts:69` falls back to `listEvents` (full history) only when `listRecentEvents` is absent. The api-v1 service implements `listRecentEvents`, so the HTTP statistics path does not use the fallback.

## What the checkers already do

Release Gate (`checks` job) runs navigation report (exit 0), changed-range style, test reachability, `tsc`, app builds, and `bunx tsc -p tsconfig.json --noEmit`. It does not run `bun lint` or `dprint`.

Governance gate runs, and fails the workflow when the command exits non-zero:

| Command                                         | This run                                                                                               | What it blocks                                                                                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `check:transaction-writes`                      | Pass. 57 `transaction.unresolved-provenance` advisories, 0 blocking.                                   | Clocks, randomness, serialization, hashing, sorting, and helper output inside a write transaction; a transaction opened from a retry loop. |
| `check:repo-style`                              | Warning-only even when findings exist. This scan, default flags, production files: 1,317 finding rows. | Nothing on the full scan. The changed-range gate blocks new or worsened findings on a pull request.                                        |
| `check:repo-structure`, `check:retained-legacy` | Not re-run here.                                                                                       | Structure facts and retained-legacy registry.                                                                                              |

Default style findings on this tree (production filter, cognitive metrics measured separately):

| Rule                            | Product rows | Notes                                                                                                                                               |
| ------------------------------- | -----------: | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boundary.unknown`              |          528 | `unknown` past the checker's idea of a normalized boundary. Already blocks new occurrences on a PR. The full corpus is too noisy to fail the build. |
| `function.input-contract`       |          101 | More than three positional parameters. Same changed-range gate.                                                                                     |
| `types.rename-alias`            |            9 |                                                                                                                                                     |
| `layout.feature-prefix-cluster` |            8 | Review prompt, not a split order.                                                                                                                   |
| `layout.filename-style`         |            6 |                                                                                                                                                     |
| `layout.generic-filename`       |            4 | `apps/api-v1/src/utils.ts` (CORS only), and `types.ts` under `rallar-game`, `rallar-match`, `rallar-motion`.                                        |
| `layout.directory-density`      |            4 |                                                                                                                                                     |
| `file.length`                   |            2 | The two CRDT files above.                                                                                                                           |
| `factory.defaults`              |            1 |                                                                                                                                                     |

Cognitive load, same 1,574 product files: refactor ≥330: 1. Review ≥110: 9. Warn ≥50: 40.

Function length is not a checker rule. Across those product files the signature extractor found 6,298 functions, 539 over 40 lines, 134 over 60. The standard already says over 60 must be split or registered. The changed-range gate cannot block it until the checker emits `function.length`.

`as any` / `: any` did not appear in `packages/shared`, `shared-server`, `shared-graph`, `relic-hunters`, or `apps/api-v1/src`. The one `any` hit in `shared-web` is a comment. `as unknown as` in product code is three branded-id casts in `packages/shared/api/rallar-validation.ts`. No `eval` or `new Function`. No empty `catch {}`. No `process.env` or `Bun.env.get` in `apps/api-v1/src` or the product packages outside `packages/shared-test`.

`console.*` is widespread in `packages/shared`, `shared-server`, `shared-web`, and `apps/api-v1/src`. It is the current logger. A ban would be a logging-port decision, not a lint flip.

## CI checkers worth adding

Yes. Several practices are mechanical, local, and low-noise. Others are already specified and only missing from the scanner.

Add these:

1. **`function.length` inside `scripts/repo-style-check`.** The thresholds already exist (warn >40, review >50, fail-the-standard >60). Emit the rule the same way `file.length` is emitted. The changed-range gate then rejects new or worsened functions without failing the repo on the existing 134. Exempt a function whose body is one template-literal SQL statement, or the guarded-batch writer becomes a permanent exception the day it is touched.
2. **`npm run format:check` on the static lane.** `dprint` is the only formatter and no workflow invokes it. Run it once on `main` first. If the tree is dirty, a formatting commit belongs in `.git-blame-ignore-revs` before the check becomes blocking.
3. **`bun lint` beside `bunx tsc -p tsconfig.json --noEmit` for the Bun apps.** Root `tsconfig.json` already includes `apps/api-v1` with the recommended tag. Release Gate runs `bunx tsc -p tsconfig.json --noEmit` only. Bun was not installed in this environment, so the current lint result is uncaptured. Run it before making the step blocking.
4. **A narrow SQL shape check** next to the transaction-write checker, for authored `sql` templates under `packages/**` and `apps/api-v1/src/**`:
   - Window aggregate (`over ()`) in the same statement level as `limit`. The two CRDT snapshot queries are the current hits.
   - `findAllEntries(` and `listAll*Sessions` / `readAllPSql*EventRows` referenced from a mutation `read` function. Allow the expiry sweep and admin list pages that already have a paged twin.
5. **`process.env` / `Bun.env.get` outside an allowlist** of composition roots, test support, and `packages/shared-test`. Product code is already clean, so the check protects the boundary the standard describes.

Leave these as warnings or human review:

- Full-repo `boundary.unknown`, `function.input-contract`, and cognitive-load tiers. New growth is already blocked. Turning the corpus red does not make the 528 unknown rows actionable.
- `no-await-in-loop`. A body-level heuristic marked 179 functions that contain both a loop and `await`. Many are sequential startup and artifact writers. The real N+1s above are full-collection reads, which a loop lint misses.
- `console.*`, banned verbs (`handle`, `process`, `execute`), and plain-object `type` aliases. The opt-in object-interface scan added 79 rows. The standard already calls that signal noisy.
- Navigation details. The full report prints and exits 0. High-confidence registration indirection already fails the changed-range gate.

## False-positive risks

- The expiry sweep and admin `listGroupPublicationEntriesPage` / `listMeasurementEntries` are full namespace reads on purpose. A checker that flags every `findAllEntries` will drown the RTT misuse unless it is rooted at mutation `read` functions.
- `writeRuntimeStateGuardedBatch` will trip a naive line-count rule.
- `prune-graph.ts` will trip cognitive load. Splitting the k-best-links algorithm into pass-through files makes it harder to follow.
- Prefix scans that use `store_key >= prefix AND store_key < prefixEnd` can be index range scans. The membership finding is the extra `right()` filter on a workspace-wide prefix, not the existence of prefix queries.
- Rate-limit cardinality depends on whether a proxy rewrites forwarded headers. The code accepts the header either way.
- `listEvents` on the idempotent path runs only when a stored receipt has an event id. The query is still unbounded when it runs.

## Measurement plan

| Hypothesis                                                   | Confirm                                                                                                                        | Falsify                                          | Command / tool                                                                                                                                                                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RTT policy read cost tracks session-table size               | Buffers and time grow with session count; plan is a seq or full index scan of `runtime_state_store` for the sessions namespace | Plan is a two-key lookup                         | `EXPLAIN (ANALYZE, BUFFERS)` against `scripts/platform/perf/seed-perf-db.sql` scaled up, or a fixture that inserts N sessions and one RTT command                                                                             |
| Client mutation read scans the workspace membership prefix   | Rows removed in the prefix-suffix branch grow with workspace members who are not the actor                                     | Plan uses an index that starts with principal id | Same EXPLAIN on `readRuntimeStateBatch` for a `prefix-suffix` members selector                                                                                                                                                |
| CRDT append reads every snapshot body                        | `shared hit` or `read` bytes track total `snapshot_envelope` size, not the latest row                                          | Buffers stay flat as older snapshots grow        | EXPLAIN on `readSnapshot` in `psql-crdt-mutation-repository.ts`                                                                                                                                                               |
| After a point-read fix, state-write latency does not regress | Comparative gate passes                                                                                                        | p95 or error rate worsens                        | `npm run perf:api-v1:state-write` and `node apps/api-v1/scripts/perf/compare-api-v1-state-write-results.mjs` if the mutation read path changes. Correctness still needs `npm run test:api-v1:black-box:postgres:medium-scale` |

Do not treat a shorter transaction time as permission to move the membership or session lookup inside the write. Those reads belong in `read`, before `compute`.

## Plan

Two slices are enough to start. The rest waits on their results.

### Slice A — Stop the three full reads

Owner: `packages/shared-server` client-state mutation, group-state session reads, and the api-v1 topology composition that calls them. CRDT snapshot SQL is the third edit, in `psql-crdt-mutation-repository.ts` and `psql-crdt-log-repository.ts`.

1. RTT: resolve the two session ids without `listAllPresenceSessions`. Leave the expiry sweep on the full read.
2. Client replay: point-read the receipt event. Client first write: select that principal's memberships without a workspace-wide `right()` filter.
3. CRDT: drop the window aggregate. Read `snapshot_count` from `crdt_documents`. Persist snapshot bytes on the document row if quota checks still need them.

Acceptance: the three SQL shapes are gone; focused repository tests cover the new lookup; EXPLAIN on a seeded fixture shows the RTT and snapshot plans independent of unrelated rows. If slice A changes the client or CRDT mutation read path, run the state-write comparative perf gate and the medium-scale black-box gate. No public HTTP shape change is required.

### Slice B — Teach CI the rules it already believes

1. Emit `function.length` from `scripts/repo-style-check`, with the SQL-template exemption, and cover it in `packages/tests/repo/repo-style-changed-check.test.ts`. Existing functions stay warning-only. New or worsened ones fail `check:repo-style:changed`.
2. Run `npm run format:check` locally. If it is clean, add it to the Release Gate `checks` job. If it is not, format in one commit listed in `.git-blame-ignore-revs`, then add the check.
3. Run `bun lint` in `apps/api-v1`. If it is clean, call it from the existing Bun check step.
4. Add the window-plus-`limit` SQL rule beside `check:transaction-writes`, with the two CRDT queries as the fixture that fails before the fix and passes after slice A.

Out of this plan: a repo-wide split of CRDT files, `prune-graph.ts`, or route registrars. Touched-file closure already requires that when those files change. A campaign to delete `console.*` or to fail the build on all 528 `boundary.unknown` rows is not worth the noise.

## Do first

1. Replace the RTT `listAllPresenceSessions` lookup with a session-id read.
2. Point-read the client receipt event, and stop the workspace-wide membership suffix scan on the client mutation read.
3. Add `function.length` to the changed-range style gate, with a one-statement SQL exemption.
