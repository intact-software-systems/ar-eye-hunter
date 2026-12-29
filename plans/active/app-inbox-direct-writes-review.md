# Database writes outside AppInbox: what exists, how it came to be built, and what is asked

Status: a review ruled on in full; the receipt record's own state was the last (D1232, section 14). All ten questions of section 11 are answered:
1, 4, 5, 6, 7, 8, 9 and 10 on 2026-11-29, 2 and 3 on 2026-11-28. The receipt record's `open` and
`end` were left open by question 2's answer. The `end` was measured on 2026-12-22 on a shared machine,
not the quiet machine the ruling named, and ruled the same day on that measurement: a written
exception, D1147 (section 12, whose times and rates were measured again and corrected on 2026-12-23).
The `open`, and the count a cluster notice or a socket opening writes, were measured on 2026-12-23;
section 13 holds that evidence, and the maintainer ruled on both the same day: written exceptions,
D1214. The inbound and outbound admission stores and, since 2026-12-23, the receipt record are
recorded as `approved` on the transport admission path in
`docs/app-inbox-direct-write-registry.md`, and its "Exceptions" lists every written
exception with its state. It answers nothing on the
maintainer's behalf.

The answers to questions 4, 7, 8, 9 and 10 were recorded by the session that asked them, while
this file and the doctrine, written by the maintainer's other session (#982, #986), stated those
questions as not answered. Asked which record is right, the maintainer ruled on the evening of
2026-11-29: "My answers here stand (Recommended)". Section 11 records each answer word for word.

Rulings already made, by the maintainer on 2026-11-27, after learning that database writes on
incoming paths go outside AppInbox on the WS server and saying they were not aware of it:

1. The direct writes are revisited before ALM is completed (#948, decision 2 of
   [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/b9c2c8957c6b18ac26f48b0daba61fcdfa7e091d/plans/active/alm-v1-production-readiness.md)).
2. No agent proposes a database write on an incoming path outside AppInbox without saying so
   explicitly (the same decision).
3. The review lives in the repository as a plan under `plans/active`: this file.
4. The guard's measures, as section 8 names them, are built now, in one pull request that follows
   this one and confirms no exception.
5. An AppInbox-backed ACK count is measured before the revisit (option (b) of section 7 says what).
6. The guard defines its terms. An incoming path is "an HTTP request, a WebSocket frame, or a peer
   message that leads to a write", and a database write includes a transport's own rows
   (deduplication, ordering, receipt, work and outbox rows). Work that a queue row or a timer starts
   is outside that definition; the registry still lists it, each entry naming its trigger.
7. `AGENTS.md` and `CLAUDE.md` name the direct-write registry, with the disclaimer that an entry
   there is a record that the write exists and not an approval.
8. A default-branch operation that changes the registry quotes the registry's whole diff in its
   permission request and says whether any entry moved to approved.

Rulings made by the maintainer on 2026-11-28, each asked as "This writes outside AppInbox" with its
options; the registry quotes the approvals and their rulings word for word. The labels R1a to R3 are
those of the exception-candidate review of 2026-11-28, not the R-items of the 1.0 plan.

1. The receipt record's confirmation row (section 11, question 2): "A, a written exception
   (Recommended)". The direct write stays, approved for the confirmation row only, with conditions:
   tests pin its invariants, a dropped count is counted, and it ends if the write widens, a receipt
   fails from a lost count, or at ALM feature-complete. Its scope ruling, "Yes, cover all three paths
   (Recommended)": an ACK, an outside-audience NACK of a server publication, and the server's own
   `not-sent` record. Its end at ALM feature-complete was removed on 2026-12-23 (D1232). The registry
   holds it as `alm-receipt-record/confirmation-row`, `approved`:
   every dropped count is counted in the WS server's memory, observer or not, and the admin realtime
   read reports it as `almReceipts.losses.droppedCounts`.
2. The parked incoming message (R1a), the `admit-message` work row: asked again with an AppInbox
   option, it was answered "Written exception, fix the order (Recommended)", which supersedes the
   first answer. The question names both paths (a frame the WS server cannot judge yet, and an
   admission whose in-call attempts all lost their write); the scope ruling "Yes, cover both paths
   (Recommended)" agrees. The registry holds it as `alm-inbound-admission/parked-message`,
   `approved`: each failed park write is counted in the WS server's memory, and the admin realtime
   read reports it as `almInbound.losses.lostParks`; the advisory NACK is sent only once the park
   answers `pending-admission`.
3. The parked incoming control (R1b), the `admit-control` work row, inbound and outbound: "No
   exception; log both gaps (Recommended)". Its two findings are recorded under question 1 below.
4. The receipt record's `open` (R2), the head and its `AL_RECEIPT_DEADLINE` row: "Decide with the
   inbound store (Recommended)". No exception now; it is decided with question 1, and the cases where
   a lost open is never repaired are recorded there. Measured and ruled on 2026-12-23: a written
   exception, D1214 (section 13).
5. The receipt record's `end` (R3), the ended head and its `AL_RECEIPT_ENDED` row: "Measure first, then
   decide (Recommended)". The one-command-per-message AppInbox `end` is measured once on a quiet
   machine, then the choice between a written exception and AppInbox is put to the maintainer; in the
   meantime receipts that expire without a final answer are counted: each deadline pass that finds
   its head already gone, in the WS server's memory, reported as `almReceipts.losses.expiredOpenReceipts`
   (a deadline row no instance claims before it expires is seen nowhere and not counted). Measured
   and ruled on 2026-12-22: a written exception, D1147 (section 12).

Rulings made by the maintainer on 2026-11-29, after the one-transaction review, on question 6 of
section 11 (the intermediate work row before a final `WS_OUTBOX` row). Neither adds or approves a
database write outside AppInbox; each keeps a shape that exists.

1. The terminal receipt: "Keep two steps (Recommended)". The receipt record's `end` keeps writing an
   `AL_RECEIPT_ENDED` work row, and the worker writes the terminal `WS_OUTBOX` row later. Added with it:
   the invariant "each ended head yields exactly one terminal `WS_OUTBOX` row under its one control id
   (`toWsQueueBoxServerEndedReceiptControlId`), or one counted loss", a test that pins it, and memory
   counters for the gaps that were silent, reported as `almReceipts.losses.unstoredTerminalReceipts`,
   `absentEndedHeads` and `abandonedEndedReceipts` (`packages/shared/alm/receipt-record/README.md`, "The
   terminal receipt: two steps"). An ended row that expires before a claim delivers it is seen by no
   process and is not counted.
2. The inbound path: "Keep two steps (Recommended)". The `AL_INBOUND` work row before the router's
   `WS_OUTBOX` row stays, with its reason recorded: the final outbox row depends on dispatch-time
   authority, application handlers, proxy rules and the fan-out choice
   (`packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts`, `route`).

What removes this plan: the maintainer's ruling on the questions of section 11, and the work that
ruling orders (the documents, the registry entries, a move behind AppInbox or the closing of the
misses it chooses). The pull request that completes that work deletes this file. Item A10 of
[`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/b9c2c8957c6b18ac26f48b0daba61fcdfa7e091d/plans/active/alm-v1-production-readiness.md) carries the same questions into the ALM 1.0 plan.

**Where it was read.** Written on 2026-11-27 from a review of `main` at `e30b2c9f5`, pull requests
#885, #913 and #948 as GitHub showed them (#948 was then open; it is merged since, as
`4a3625631`), and the commits of #885's branch up to `a24076889`
(its final head `16968b29d` was not in the local object store). Every `path:line` below was checked
again in the tree at `7eff817bb`, whose code is that of `main` at `e8620c06c`; where a line had
drifted it is corrected. After `main` at `5593e6a7a` was merged into this branch they were
checked again: the merge changed two cited documents and moved none of their cited lines. Nothing
was changed or run for it.

**Evidence levels.** `[read]` means read in the named file, decision row, commit or pull request.
Nothing here is `[reproduced]`: no test, probe or measurement was run for it. Every figure is quoted
from the place named beside it. "Derived" marks arithmetic or a conclusion of the review's own from
quoted facts. Paths are relative to the repository root. "The roadmap" means
`playground/alm/alm-improvement-plan.md`, where the decision rows `D<n>` live; "the doctrine" means
`.agents/skills/rallar-code-writing/references/convergent-service-writing.md`.

## The short answer

- The rule is written without exception in eleven documents. The code has not followed it for the
  ALM transport on the WS server since before the history this checkout holds. On a PostgreSQL
  cluster every admitted WebSocket message except a small unacknowledged RTC signal, and every ACK
  the server counts, writes the database without passing through AppInbox.
- The receipt record of #885 is the newest such write and the only one a decision row calls out. The
  record says it was asked of the maintainer on 2026-11-22, as one of six questions that day, each
  alone. It keeps the answer's label, "One more ALM runtime store", and not the question, its
  options or its recommendation.
- Nothing in the record shows the rule being quoted to the maintainer, the word "exception" being
  used, or the AppInbox alternative being designed, costed or measured. The pull request's final
  description does not contain the word AppInbox.
- The older stores (inbound admission, outbound admission, their work rows) were never put to the
  maintainer as a question at all, as far as the decision record shows.
- The design solved a real, measured problem and meets most of the doctrine's write rules by other
  means. It misses some of them. Section 5 lists which.

## 1. The rule as written

### Where it is stated

Every statement below is `[read]`.

| Document                                                 | Words                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md:197`                                          | "AppInbox is mandatory for incoming database mutations."                                                                                                                                                                                                                          |
| `CLAUDE.md:234-236`                                      | "**AppInbox is mandatory for every incoming database mutation** — HTTP and WS, including client/group/topology, auth/session/ticket, CRDT append/admin, and mutating admin paths. There is no direct-mutation fallback."                                                          |
| the doctrine `:57-60`                                    | "AppInbox is mandatory for incoming database mutations, including every HTTP and WebSocket client, group, topology, authentication/session/ticket, CRDT append/admin, and mutating administration path. A synchronous result wait never falls back to a direct service mutation." |
| `.agents/skills/rallar-code-writing/SKILL.md:191-192`    | "AppInbox is mandatory for incoming database mutations and owns the transaction and retry boundary."                                                                                                                                                                              |
| `packages/shared-server/README.md:86-88`                 | "**AppInbox is mandatory for incoming database mutations.** HTTP and WebSocket entry owners authenticate and decode a current typed command, then call the owning domain inbox service. There is no direct-write fallback."                                                       |
| `apps/api-v1/README.md:18-21`                            | "Every HTTP and WebSocket database mutation uses it ... waiting for a synchronous result never falls back to direct mutation."                                                                                                                                                    |
| `docs/architecture.md:8-12`                              | The heading "AppInbox owns every incoming database mutation", then the rule "including all HTTP and WebSocket client/group/topology, authentication/session/ticket, CRDT append/admin, and mutating admin paths".                                                                 |
| `docs/rallar-api-reference.md:13-17`                     | "Every HTTP and WebSocket database mutation uses it".                                                                                                                                                                                                                             |
| `docs/rallar-convergent-state-and-rtc-topology.md:52-56` | The same.                                                                                                                                                                                                                                                                         |
| `docs/rallar-crdt-guide.md:12-16`                        | The rule, naming CRDT WebSocket append and CRDT admin first, then "all other HTTP/WS client/group/topology, authentication/session/ticket, and mutating admin paths".                                                                                                             |
| `docs/rallar-crdt-production-hardening-runbook.md:8-11`  | The rule, naming CRDT WebSocket append/admin first, "plus all HTTP/WS client/group/topology, authentication/session/ticket, and mutating admin paths".                                                                                                                            |

### What "incoming database mutation" covers, in the documents' own words

- The transports named are HTTP and WebSocket. The families named are client, group, topology,
  authentication/session/ticket, CRDT append/admin and mutating administration. Every list is
  introduced by "including" or "includes", so the list gives examples, not a boundary. `[read]`
- `apps/api-v1/README.md:18`, `docs/rallar-api-reference.md:13` and
  `docs/rallar-convergent-state-and-rtc-topology.md:52` say "**Every** HTTP and WebSocket database
  mutation". `docs/architecture.md:8` says "every incoming database mutation". `[read]`
- No rule document defines "incoming". No rule document says whether a transport's own admission,
  dedup, ordering, receipt or queue rows are a "database mutation" in the rule's sense. `[read]`
- The maintainer has since defined both for the guard (ruling 6 above): an incoming path is "an
  HTTP request, a WebSocket frame, or a peer message that leads to a write", a database write
  includes a transport's own deduplication, ordering, receipt, work and outbox rows, and work that a
  queue row or a timer starts is outside the definition but listed in the registry with its
  trigger. This review uses those words where it classes a write.
- The doctrine does name one class of transaction that is not a domain write: the "exact PostgreSQL
  ResourceInbox, Results, or QueueBox transaction owner" (doctrine `:87-96`). That is AppInbox's own
  queue machinery. It does not name the ALM stores. `[read]`

### Does any document state an exception today?

- **No document that states the rule states an exception.** `[read]`
- Three places say the code does otherwise, none of them a rule document:
  - `packages/shared/alm/receipt-record/README.md:12-13`: "The record is one more AL runtime store
    (D770). It is written directly at WS ingress, guard first and in one transaction, as the AL
    runtime's inbound and outbound stores are; it does not pass through AppInbox."
  - The roadmap at `:783` (D770) and `:792` (D779, point 5).
  - The 1.0 plan, [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/b9c2c8957c6b18ac26f48b0daba61fcdfa7e091d/plans/active/alm-v1-production-readiness.md). As #913 merged it on 2026-11-26,
    before #885, it said at lines 197-199 (at `e30b2c9f5`): "`AGENTS.md` and `CLAUDE.md` still say
    AppInbox is mandatory for every incoming database mutation with no exception. One of the two
    needs a sentence." Its decision 2 (lines 897-899 there) recommended a sentence naming ALM
    runtime stores as the stated exception. #948, merged since, rewrote that decision to "Not
    answered" (decision 2 of the same file). `[read]`
- Two documents that the package README names as current authority
  (`packages/shared-server/README.md:10-12`) describe the direct write in passing and do not call it
  an exception: `packages/shared-server/docs/runtime-navigation.md:203-205` ("A `local-inbox`
  message is admitted to the shared PostgreSQL inbound store") and
  `packages/shared-server/docs/persistence-and-replay.md:12` (`runtime_state_store` holds "AL
  runtime namespaces"). The same package's README says there is no direct-write fallback. `[read]`
- #885 itself edited `packages/shared-server/README.md` and `docs/rallar-api-reference.md`, two of
  the documents that state the rule, and added no sentence about the departure (`git show 4caa19b6b`
  on those paths: no added or removed line names AppInbox). `[read]`

### What the integrity test pins, and what it does not

`packages/tests/repo/rallar-authoritative-mutation-guidance-integrity.test.ts` requires the phrase
"AppInbox is mandatory for incoming database mutations" in eight files (`:27-36`, checked at
`:352-372`): the doctrine, `packages/shared-server/README.md`, `apps/api-v1/README.md`,
`docs/rallar-api-reference.md`, `docs/rallar-convergent-state-and-rtc-topology.md`,
`docs/rallar-crdt-guide.md`, `docs/rallar-crdt-production-hardening-runbook.md` and
`docs/architecture.md`. `AGENTS.md` is only required to name the doctrine's path and the words
"functional core", "stateful shell" and "one coherent business capability", and must not repeat the
retry schedule (`:144`, `:175-180`, `:329-350`). `CLAUDE.md` is not read by that test, and no other
test under `packages/tests` contains the phrase. So today no test notices if the AppInbox sentence
leaves `AGENTS.md` or `CLAUDE.md`. `[read]`

The same test's header says what such checks are worth: "they do not prove agent behavior"
(`:5-6`). `[read]`

## 2. The inventory

### How it was built, and its limit

The review searched `packages/shared-server`, `packages/shared` and the server apps for every
PostgreSQL transaction opener, by the four names they use: `.begin(`, `.transaction(`,
`.savepoint(` and `runInPSqlTransaction(`. Leaving out IndexedDB transactions and AppInbox's own
method named `begin` (three calls, not a transaction), that is 35 openers:

- 3 are AppInbox's own (class A);
- 11 are the specialized queue owners that
  `scripts/transaction-write-check/transaction-boundaries.mjs:48-77` names:
  `packages/shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts:29`, nine in
  `packages/shared-server/queuebox/postgres/p-sql-queue-box.ts` and
  `packages/shared-server/queuebox/postgres/p-sql-resource-inbox-entry-repository.ts:241`;
- 10 are adapters and wrappers that open or nest a transaction for a caller
  (`packages/shared-server/postgres/run-in-p-sql-transaction.ts:7`,
  `packages/shared-server/postgres/create-p-sql-counter-scope.ts:52`, `:55`, `:67`,
  `packages/shared-server/postgres/read-postgres-snapshot.ts:8`,
  `packages/shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts:106`, `:117`,
  `apps/api-v1/src/db/postgres-sql-adapter.ts:95`, `:132`,
  `apps/api-v1/src/db/pglite-sql-adapter.ts:115`);
- 1 is the ALM transport's (class C,
  `packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts:131`);
- 10 are downstream and background work (class B).

A search for `.begin(` and `runInPSqlTransaction(` alone finds 26 and misses the queue owners' nine
`resourceInbox.transaction(` calls, and with them that the ALM backend owns a queue of its own
(class C). The review also matched every source file against an SQL write statement (38 files by a
text pattern, which also matches comments; the guard's own count will be exact), every construction
of the PostgreSQL ALM backend, every call of its `write` and of its work queue's
`retainIfAbsent`, and followed each back to what invokes it. `[read]`

The domain repositories (auth, client, group, presence, topology config and snapshot, RTC-RTT) are
built on `RuntimeStateJsonStore`, whose write methods work on a root connection as well as on a
transaction (`packages/shared-server/runtime-state/runtime-state-json-store.ts:51-71`, `:186-197`;
13 classes extend it directly). A text search of their public write methods over `packages` and
`apps`, tests left out, finds only the forwarding lines of other repository classes and calls under
`apps/api-v1/scripts/perf/`, which is not production code (for example
`packages/shared-server/rallar-system/group-state/persistence/group-state-repository.ts:83`,
`packages/shared-server/rallar-system/auth/persistence/auth-session-repository.ts:25`) and no
production caller of those. The domain writes on incoming paths go through AppInbox: the review
confirmed the route for WS connect and ticket consumption
(`packages/shared-server/rallar-system/client-state/inbox/client-state-inbox-handler.ts:145-189`)
and found no direct write call in `apps/api-v1/src/routes`, its services and feature folders, or the
two game servers. Section 10 says what this leaves untraced.

### Class A: AppInbox's own machinery and its outboxes

Not exceptions. These are what the rule is made of. `[read]`

| What is written                                                                                                     | Where                                                                                                                                                                                                  | Note                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The command's queue row and reservation in `resource_inbox`                                                         | `packages/shared-server/rallar-system/app-inbox/client/app-inbox-queue-entry-writer.ts`, `packages/shared-server/rallar-system/app-inbox/client/app-inbox-reservation-client.ts`                       | Written at the HTTP or WS boundary, before the worker runs.                                                                                                                                                                                                                 |
| Domain state, event, receipt, result in `resource_inbox_results`, final `APP_OUTBOX`/`WS_OUTBOX` rows, finalization | `packages/shared-server/rallar-system/app-inbox/handler/app-inbox-transaction-writer.ts:139`, `:155-161`, `:202`; `packages/shared-server/rallar-system/app-inbox/app-inbox-retry-finalization.ts:128` | One transaction, opened by AppInbox.                                                                                                                                                                                                                                        |
| Queue reservation, release, expiry sweeps                                                                           | `packages/shared-server/queuebox/postgres/p-sql-queue-box.ts`, `packages/shared-server/queuebox/postgres/resource-inbox-maintenance.ts`                                                                | The doctrine's "specialized ResourceInbox" owners (doctrine `:87-96`). The ALM backend constructs a second `PSqlQueueBox` over the same table (`packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts:73`); its writes on incoming frames are class C. |

### Class B: downstream and background work

Not entered from an HTTP request or a WebSocket frame: each is started by a queue row or a timer
after some commit, which the maintainer's definition (ruling 6) places outside the rule and inside
the registry, with its trigger. That is read from each writer's file and its comments; the triggers
were not each traced (section 10). One has a third: another instance's notice also wakes the
topology replay consumer (see "Entered by a cluster notice or a socket opening"). They write outside
`AppInboxTransactionWriter`, in a transaction of their own or autocommit. One document names one of
them, the RTC topology work handler, as having its own attempt boundary
(`packages/shared-server/docs/persistence-and-replay.md:150-156`). The others are not named anywhere
as a class. Listed so the revisit can draw its line knowingly. `[read]`

| Writer                                                                                                                                                                                                                                                                                                                                                                                 | Where                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RTC topology work: snapshot, publication, delivery log                                                                                                                                                                                                                                                                                                                                 | `packages/shared-server/rallar-system/topology/replay/work/write-rtc-topology-publication-transaction.ts:58`, `packages/shared-server/rallar-system/topology/replay/work/rtc-topology-work-completion.ts:15`                                                                                                                                              |
| Topology replay cursor, stream lease, compaction                                                                                                                                                                                                                                                                                                                                       | `packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts:115`, `:162`; `packages/shared-server/rallar-system/topology/replay/postgres/compact-rtc-topology-delivery-entries.ts:40`; `packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-maintenance.ts:38`             |
| Presence summary worker                                                                                                                                                                                                                                                                                                                                                                | `packages/shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts:437`, `:545`                                                                                                                                                                                                                                                  |
| Admin prune page worker                                                                                                                                                                                                                                                                                                                                                                | `packages/shared-server/rallar-system/admin-operations/prune/admin-prune-page-worker.ts:302`                                                                                                                                                                                                                                                              |
| RTC-RTT receipt cleanup                                                                                                                                                                                                                                                                                                                                                                | `packages/shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-receipt-cleanup.ts:148`                                                                                                                                                                                                                                                                 |
| Runtime-state and ResourceInbox expiry eviction                                                                                                                                                                                                                                                                                                                                        | `packages/shared-server/runtime-state/postgres/runtime-state-expiry-worker.ts`, `packages/shared-server/queuebox/postgres/resource-inbox-maintenance.ts`                                                                                                                                                                                                  |
| An outbox worker's finish of a durable deadline's queue row, autocommit                                                                                                                                                                                                                                                                                                                | `packages/shared-server/rallar-system/app-outbox/install-durable-deadline.ts:48`                                                                                                                                                                                                                                                                          |
| The activation-status clock row a topology work cycle arms in the outbox                                                                                                                                                                                                                                                                                                               | `apps/api-v1/src/composition/create-api-v1-system-installers.ts:175-188` (the producer named at `:148-150`)                                                                                                                                                                                                                                               |
| The ALM workers' own writes on the three backends: every claim, release, lease sweep and exhaustion finalization on the work queue; the inbound worker's replays and gap renewal; the outbound worker's dequeue, ACK windows, repairs and message ends; a server publication's receipt head, opened at its dequeue and healed at its retry window; the receipt worker's deadline `end` | `packages/shared/alm/work/al-work-queue-port.ts:115-135`; `packages/shared/alm/inbound/lane/al-inbound-store-lane.ts`; `packages/shared/alm/outbound/lane/al-outbound-store-lane.ts`; `packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts:496-498`, `:541-561`; `packages/shared/alm/receipt-record/al-receipt-record-worker.ts` |
| The ALM outbound worker's dequeue of a `WS_OUTBOX` row an AppInbox commit produced                                                                                                                                                                                                                                                                                                     | Class C's outbound store, entered from a work row and not from a frame                                                                                                                                                                                                                                                                                    |

The formation latch is not in this class. Topology work holds a root-bound
`GroupConnectTriggerLatchRepository`
(`apps/api-v1/src/composition/create-api-v1-system-installers.ts:128`), which only reads (`read` and
`listAwaiting`,
`packages/shared-server/rallar-system/group-state/persistence/group-connect-trigger-latch-repository.ts:56`,
`:62`); the latch row is written as a guarded-batch effect of a group mutation (`:175-189`, used at
`packages/shared-server/rallar-system/group-state/mutation/aggregate/compute-group-connect-trigger.ts:54`,
`:125`), inside AppInbox. The topology compaction also takes a plain row lock, `for update`
(`packages/shared-server/rallar-system/topology/replay/postgres/compact-rtc-topology-delivery-entries.ts:63`).
`[read]`

### Class C: the ALM transport on the WS server (the direct writes on incoming paths)

Two adapters carry it, both members of one port
(`packages/shared/alm/al-admission-work-backend.ts:44-56`).

The first is `PSqlAdmissionWorkBackend.write`
(`packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts:116-147`). It runs the
caller's reads and decisions first, computes every statement, then opens its own transaction
(`:131`) and executes only those statements. Every state row is a conditional write: insert if
absent, update if the revision matches, delete if the revision matches
(`packages/shared-server/al-runtime/postgres/p-sql-admission-mutation-collector.ts:194-234`,
`:243-260`). Fences go first, in key order (collector `:127-154`; backend `:248-263`). A row that
moved rolls the commit back and surfaces as the typed value `conflict`. `[read]`

The second is the backend's own work queue, `workQueue` (backend `:60`, `:73`): a `PSqlQueueBox` of
its own over `resource_inbox`. The runtimes write it through `ALWorkQueuePort`, outside `write`.
`retainIfAbsent` is `PSqlQueueBox.enqueueIfAbsent`
(`packages/shared/alm/work/al-work-queue-port.ts:119`): one insert-if-absent, replacing an expired
row, in a transaction the queue box opens
(`packages/shared-server/queuebox/postgres/p-sql-queue-box.ts:482-493`), with no state row and no
fence in it. On an incoming frame it writes a kept send
(`packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts:799-802` to
`packages/shared/alm/inbound/al-inbound-message-admission.ts:328-361`), an admission that lost its
three attempts (`packages/shared/alm/inbound/lane/al-inbound-store-lane.ts:229-237`), an inbound
control whose commit lost
(`packages/shared/alm/inbound/control/al-inbound-control-admission.ts:476-477`, `:500-511`) and a
peer control whose commit lost
(`packages/shared/alm/outbound/control/al-outbound-control-admission.ts:191-192`, `:476-486`). The
workers' claims, releases, lease sweeps and exhaustion finalizations go through the same port
(class B). `[read]`

The backend is constructed three times in production code, one namespace each
(`packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts:91`, `:113`;
`packages/shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts:16`), and wired
in `apps/api-v1/src/composition/create-api-v1-runtime.ts:364-368`, `:462-471`. `[read]`

**Which frames reach PostgreSQL.** On a single server only a message whose channel declares
`local-inbox` durability is admitted to the PostgreSQL inbound store. On a PostgreSQL pub/sub
cluster every message is. An RTC signal enters no store on either: it goes straight from its
arrival to its recipient's socket or the replica links
(`packages/shared-server/docs/runtime-navigation.md:203-216`;
`packages/shared-server/rallar-system/communication/install-rtc-signal-delivery.ts`). So in
the clustered deployment the direct write is the normal path of an incoming message, not a corner.
A control frame is first offered to the inbound runtime's own control admission
(`packages/shared/alm/inbound/al-inbound-message-runtime.ts:436-488`). For an ACK of a room send
that is one read of the control-owner index and no write
(`packages/shared/alm/receipt-record/README.md:216-218`); the ACK is then counted in the receipt
record (C6) or handed to the outbound store (C4). The same admission can commit in the inbound
store (C1, C2): an ACK or a relayed NACK about a message whose row tracks a pending acknowledgement
is written by `commitBundle`, and one whose commit loses is retained as a work row
(`packages/shared/alm/inbound/control/al-inbound-control-admission.ts:211-227`, `:458-480`,
`:500-511`). Which api-v1 traffic reaches that commit was not traced. The pinned cost of a client's
ACK shows one transaction, the count (`packages/shared/alm/receipt-record/README.md:214-218`).
`[read]`

**This includes frames that end in AppInbox.** A WS command that mutates domain state (CRDT append,
RTC-RTT) is first admitted by the ALM inbound runtime, then dispatched from an ALM work row to its
topic handler, which enqueues AppInbox (`packages/shared-server/docs/runtime-navigation.md:190-200`;
`apps/api-v1/src/composition/create-api-v1-system-installers.ts:90-99`). The ALM admission write
comes before AppInbox on that path. `[read]`

| #  | What is written                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | On which incoming path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Transaction and guard                                                                                                                                                                                                                                                                                                                                                                             | On conflict                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Since                                                                                                                                                                                                                                                                          | Called an exception anywhere?                                            |
| -- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| C1 | **Inbound admission store**, namespace `server-ws-qbox:<name>:inbound:admission` in `runtime_state_store` (`packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts:65`, `:90`): dedup key, message owner row, canonical message row, supersedence latest, exclusive claim, ordering track, delivery-progress row, buffered slots, delivered markers, the frozen ingress audience (`packages/shared/alm/inbound/README.md:1227-1253`)                                                     | Every admitted data message (not a control frame): socket `onMessage` → `acceptIncomingMessage` → `admitAuthorizedMessage` → `inboundRuntime.admitIncomingMessage` (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts:664-671`, `:777-826`, `:885-896`). A kept send (`:799-802`) writes no admission row: it is one work row through the work queue (C2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | One backend transaction per admission (`packages/shared/alm/inbound/al-inbound-admission-store.ts:842`, `:927-939`). Guards on every written key; keys only read are not fenced on PostgreSQL (D138, roadmap `:167`; `packages/shared/alm/inbound/README.md:1217-1239`)                                                                                                                           | Three fresh attempts in the same call, no wait (`packages/shared/alm/inbound/admission/retry-al-inbound-lost-write.ts:8-25`, D784); then the send is retained `pending-admission` as a work row, written through the work queue's `retainIfAbsent` in a transaction of its own                                                                                                                                                                               | Older than the history here: present at the shallow root `626b99e61` (#862, 2026-11-21). The roadmap's Release 1 section (#521) records the finite original deadline "Delivered at every write boundary in memory, IndexedDB, PostgreSQL, and the cluster bridge" (`:929-938`) | No. D770 and the receipt README mention it only as the precedent.        |
| C2 | **Inbound work rows** `AL_INBOUND/<namespace>/<effectId>` in `resource_inbox`, written with C1 (`packages/shared/alm/inbound/README.md:1241-1242`)                                                                                                                                                                                                                                                                                                                                                             | Same commit as C1 (`packages/shared/alm/inbound/README.md:1187-1189`). Also written alone, through the work queue: a kept send, an admission that lost every attempt, and a control whose commit lost                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | With C1: same transaction; conditional insert, or replace of the observed row. Alone: one insert-if-absent in the queue box's own transaction, no fence (`packages/shared-server/queuebox/postgres/p-sql-queue-box.ts:482-493`)                                                                                                                                                                   | As C1                                                                                                                                                                                                                                                                                                                                                                                                                                                        | As C1                                                                                                                                                                                                                                                                          | No                                                                       |
| C3 | **Inbound delivery completion**: the ordering position and slot of a delivered message                                                                                                                                                                                                                                                                                                                                                                                                                         | The inbound worker, after the application hand-off (`packages/shared/alm/inbound/al-inbound-admission-store.ts:815`). Not at the socket, but caused by the frame and before any AppInbox commit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | One transaction, guarded on the position and the slot (D783)                                                                                                                                                                                                                                                                                                                                      | Three attempts (D783, D784)                                                                                                                                                                                                                                                                                                                                                                                                                                  | Guard changed by #885; the write is older                                                                                                                                                                                                                                      | No                                                                       |
| C4 | **Outbound admission store**, namespace from `toALOutboundAdmissionNamespace`: message owner, message version, sender version, sent row, pending-ACK (receipt) row, repair count, first-hop wait, supersedence latest, control histories; per track the head, the messages by sequence, the recipients' sent positions and the room sent floor (`packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts:4-62`; `packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts:7-30`) | (i) A client's room send on a topic whose fan-out is `outbox`, re-published by the router: `packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts:418-440` → `packages/shared-server/rallar-system/websocket/router/publish-rallar-server-ws-message.ts:156-169` → `enqueueOutboxIfAbsent` (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts:739-758`). (ii) An incoming ACK, NACK or repair request addressed to the server: `onControlMessage` (`:612-614`) → `acceptServerControl` (`:374`) → `packages/shared/alm/outbound/control/al-outbound-control-admission.ts:201`, `:272`. (iii) A control the server sends back whose target has no socket on this instance, handed to the cluster outbox (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-control-delivery.ts:37-63`, D107), and receipt controls: the terminal receipt always, `admitted` only when no local socket took it (D781). The WS server has no memory lane for controls, so these are durable rows (`packages/shared/alm/outbound/README.md:539-542`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | One backend transaction (`packages/shared/alm/outbound/admission/al-outbound-admission-store.ts:851`, `:870`, `:982`, `:1088`; `packages/shared/alm/outbound/al-outbound-pending-admission.ts:164`). Fenced on the message's version row, and on the sender's version row when the decision read shared sender rows (`packages/shared/alm/outbound/README.md:383-411`, D780)                      | A dispatch: three attempts, the last after about 10 ms (`packages/shared/alm/outbound/al-outbound-dispatch-admission.ts:100-119`, `:506-512`), then retained as `admit-message` work. A peer control that loses is retained as work through the work queue's `retainIfAbsent` (`packages/shared/alm/outbound/control/al-outbound-control-admission.ts:476-486`). A server receipt: three attempts at once (`packages/shared/alm/outbound/README.md:505-537`) | Older than the history here                                                                                                                                                                                                                                                    | No                                                                       |
| C5 | **Outbound work rows and the canonical message**: `AL_OUTBOUND/...`, `AL_OUTBOUND_MESSAGE/...`, `AL_OUTBOUND_IDENTITY/...`, and rows of type `WS_OUTBOX` in `resource_inbox` (`packages/shared/alm/al-admission-work-backend.ts:10-14`; `packages/shared/alm/outbound/README.md:466-470`)                                                                                                                                                                                                                      | Same commits as C4. A `WS_OUTBOX` row is therefore written outside AppInbox whenever its producer is the router, a control or a receipt, and inside AppInbox when its producer is a domain mutation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Same transaction as C4. The dequeue also holds each claimed row with `select ... for update of resource_inbox` (`packages/shared-server/queuebox/postgres/replace-observed-resource-inbox-entry.ts:99-112`; backend `:265-270`)                                                                                                                                                                   | As C4                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Older than the history here                                                                                                                                                                                                                                                    | No. The row lock is discussed in section 5.                              |
| C6 | **Receipt record**, namespace `server-ws-qbox:<name>:receipt:record`: one head per receipted message, one confirmation row per answering recipient (`packages/shared/alm/receipt-record/README.md:29-49`)                                                                                                                                                                                                                                                                                                      | Head: at the admission of a receipted room send (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts:898-904` → aggregation `open`, `packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts:594`), at a re-sent copy, and at a kept send's replay (service `:615-620`). Confirmation: at each incoming ACK (service `:612-614` → aggregation `:314-328`, `:393-411`, `:463-480` → `packages/shared/alm/receipt-record/al-receipt-record.ts:126-146`, `:209-246`), with no head when the ACK overtook it (`countAhead`, aggregation `:475-478`; record `:148-161`); and at an outside-audience NACK of a server publication (aggregation `:324-327`, `:501-514`). End: by the ACK or NACK that completes the set (aggregation `:359-364` → record `:163-189`), by an admission whose `open` finds the set complete, and by a re-sent copy that finds an open head complete (aggregation `:605-611`, `:658-665`). The server's own outside-audience confirmations (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts:111-134`) are counted the same way. On a frame: a gap or not-yet-in-sync NACK, or a repair request, about a room send the server relays has its repair planned before the control is admitted, and that plan re-reads the audience from durable presence and counts each session it drops (aggregation `:324` → `packages/shared/alm/outbound/al-outbound-repair-admission.ts:144-175` → service `:541-561`). Not from a frame: at the row's dequeue and its retry window (class B), and see "Entered by a cluster notice or a socket opening" below | `open` and `end`: one transaction, fenced on the head (`packages/shared/alm/receipt-record/al-receipt-record.ts:116-122`, `:169-187`, `:248-265`). `count`: one conditional write of the recipient's own row (an insert; for the owner's `not-sent`, the replacement of a `confirmed` row, `:235-238`), not fenced on the head (`:221-240`; `packages/shared/alm/receipt-record/README.md:92-98`) | `count`: the key is read again; a stored row is `repeated`; otherwise `conflict` is returned, recorded as an observation and **not retried** (record `:241-245`; `packages/shared/services/ws-queue-box-server/receipt/to-ws-queue-box-server-counted-ack.ts:53-62`; aggregation `:393-411`). `end`: the loser does nothing; the deadline work ends it later                                                                                                 | #885, merged 2026-11-27 as `4caa19b6b` (D770 to D779)                                                                                                                                                                                                                          | Yes, the only one: D770, D779 point 5, the receipt README, the 1.0 plan. |
| C7 | **Receipt record work rows**: `AL_RECEIPT_DEADLINE` with the head, `AL_RECEIPT_ENDED` with the end (`packages/shared/alm/receipt-record/README.md:36-38`)                                                                                                                                                                                                                                                                                                                                                      | Same commits as C6's head writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Same transaction as the head (`packages/shared/alm/receipt-record/al-receipt-record.ts:248-265`)                                                                                                                                                                                                                                                                                                  | The worker retries a row up to the queue's 20 attempts or its expiry (`packages/shared/alm/receipt-record/README.md:131-141`)                                                                                                                                                                                                                                                                                                                                | #885                                                                                                                                                                                                                                                                           | As C6                                                                    |
| C8 | **The terminal receipt's `WS_OUTBOX` row** for the origin, and the settlement of the server's own pending row                                                                                                                                                                                                                                                                                                                                                                                                  | The record's worker, from the ended work row (`packages/shared/alm/receipt-record/README.md:143-146`). Caused by the last ACK                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | A later transaction than the `end` that decided it. One control id per ended work, so a repeat is the outbox's duplicate (`packages/shared/alm/receipt-record/README.md:148-154`)                                                                                                                                                                                                                 | The work row retries                                                                                                                                                                                                                                                                                                                                                                                                                                         | #885                                                                                                                                                                                                                                                                           | As C6                                                                    |

Before #885 the count of a client's receipted send lived in one server's memory (D37, roadmap
`:66`), and the count of the server's own receipted publications was written per ACK into the
outbound store's pending row, fenced on the server's sender version (D38 as amended, `:67`; D778,
`:791`). So an incoming ACK already wrote the database outside AppInbox before the record existed.
`[read]`

Read against the maintainer's definition (ruling 6), C3 and C8 are work that a queue row starts: the
inbound worker's completion and the receipt worker's terminal receipt. They are listed here because
a frame causes them; the registry is to list them with that trigger.

### Entered by a cluster notice or a socket opening

Four writes are caused by a `WS_OUTBOX` row's dequeue on another instance, or by a socket opening,
and are entered neither from a frame of the session they concern nor directly from a queue row or a
timer on the instance that writes them. Whether the rule, with the maintainer's definition, counted
them as incoming was not stated anywhere (question 10). `[read]` Answered on 2026-11-29: "Both are
incoming" (section 11, question 10).

- An instance that receives another instance's outbox notice sends to its own sockets and then
  counts, in the receipt record (C6), each session it sent nothing as outside the audience
  (`packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts:383-433`,
  `:574-611`; `packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts:987-993`;
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts:111-134`).
- When a local send of that notice fails, the receiving instance rewrites the `WS_OUTBOX` row for a
  retry directly in `resource_inbox`, on the outbound store's work queue
  (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts:293`) and not
  through `write`
  (`packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts:503-514`;
  `packages/shared-server/rallar-system/queue-pubsub/requeue-remote-ws-outbox-delivery-failure.ts:34-36`).
- A row held for a session whose socket has not opened is sent when it opens, and counts the same
  outside-audience confirmations
  (`packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts:543-572`;
  `packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts:934-980`).
- The same notice, when the row it names is an RTC topology publication, wakes the receiving
  instance's topology replay consumer, which then writes its cursor rows
  (`packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts:421`;
  `apps/api-v1/src/runtime/rtc-topology/create-api-rtc-topology-queue-pub-sub-bridge.ts:46-50`;
  `apps/api-v1/src/composition/create-api-v1-runtime.ts:583`;
  `packages/shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-page-processor.ts:149`,
  `:168`). A timer and a local commit wake the same consumer
  (`packages/shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-service.ts:112-115`;
  `apps/api-v1/src/composition/create-api-v1-system-installers.ts:116`), so the write is in class B
  as well.

### Which of class C is "domain state that the rule, read plainly, would cover"

The review's reading, offered for the maintainer to overrule. The maintainer's definition (ruling
6) settles one part of it: every row below is a database write under the rule, the transport's own
rows included. What the split still serves is option 5 of question 1, a ruling on the two kinds
separately. The split is not stated anywhere in the repository.

- **Queue and transport infrastructure**: C1, C2, C3, C5 and most of C4. These rows are the
  transport's own dedup identity, ordering position, retransmission state and work. They play for a
  message the role that AppInbox's reservation and queue rows (class A) play for a command. No
  application reads them as business state.
- **Closest to domain state**: C6 and C8, and the pending-ACK row of C4. A receipt is a statement
  the product makes to an application: who confirmed a send, and whether it completed or timed out.
  The sending page acts on it. Read plainly, "every WebSocket database mutation" covers an ACK that
  inserts a row saying "this recipient confirmed".
- **Also application-visible, and in C1**: the exclusive claim (a room-scoped resource held by one
  session, D171, roadmap `:200`) and the frozen audience a receipt is later judged against.

### Other direct-write surfaces found, none on an incoming path today

- `RallarServerAppDataStore` exposes `set`, `update`, `compareAndSet`, `delete` and an expiry
  delete on read, all optimistic writes on a root connection
  (`packages/shared-server/app-data/rallar-server-app-data-store.ts:91-120`;
  `packages/shared-server/app-data/app-data-optimistic-writer.ts:49-201`;
  `packages/shared-server/app-data/app-data-store-cache.ts:212-219`). The review found no server app
  calling them from an incoming path; Relic registers its room-owned mutation as an AppInbox
  operation (`docs/architecture.md:338-339`). `[read]`
- `RuntimeStateJsonPersistenceProvider` writes autocommit
  (`packages/shared-server/runtime-state/runtime-state-json-persistence-provider.ts:11`) and is
  constructed nowhere in production code. The autocommit write methods of the domain repositories
  have no production caller (section 2, method). Both are dormant surfaces: a later caller is what a
  guard should see. `[read]`
- RallarAI can persist a result with `store.set` on such a store
  (`packages/shared-server/rallar-ai/rallar-server-ai-result-persistence.ts:85-93`). No app on
  `main` passes it a persistence port. `[read]`
- The game authority server, the RallarAI topic and the RallarAI result publication publish
  through the router (`packages/shared-server/game/install-rallar-game-authority-server.ts:419`;
  `packages/shared-server/rallar-ai/install-rallar-server-ai-websocket-topic.ts:130`;
  `packages/shared-server/rallar-ai/rallar-server-ai-result-publication.ts:106`). What starts each
  was not traced. With an
  `outbox` fan-out that is a C4/C5 write. `[read]`

## 3. How the receipt record's direct write came to be built

### What the record shows

All `[read]`. The plan file `plans/active/alm-crash-surviving-receipt.md` existed only on #885's
branch, was deleted before the merge and is not on `main`. Its versions are cited by the commit ids
of that branch, which GitHub lists among #885's commits.

| When (2026-11-22, +01:00) | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Where                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| 21:47                     | First design committed and #885 opened. Three rulings recorded, under the heading "The maintainer's rulings (2026-11-22, each asked alone)": exact receipt; reuse the durable row; then "Yes, the record". The file does not contain the word AppInbox.                                                                                                                                                                                                                        | commit `735b1d355`                                  |
| 21:53                     | After "a fresh reader's check of the first draft" (the commit message), a section "Open rulings for the maintainer" appears. Its third item: "**The record's standing under the mutation doctrine.** A recipient's ACK over WS writes the record directly, guard first and in one transaction, as the AL runtime's inbound and outbound stores are written at WS ingress today; it does not pass through AppInbox. The design treats the record as one more AL runtime store." | commit `d8417017e`, file lines 259-270              |
| 22:57                     | The rulings list gains: "6. Whether the record goes through AppInbox: **\"One more ALM runtime store\"**, written directly at WS ingress." The commit message: "The maintainer ruled on 2026-11-22: ... the record is one more AL runtime store, written at WS ingress and not through AppInbox." The status line still says "design, awaiting the maintainer's approval".                                                                                                     | commit `39558820e`, file lines 7, 41-42 and 231-235 |
| 23:28                     | Building starts (first probe commit).                                                                                                                                                                                                                                                                                                                                                                                                                                          | commit `e1222290c`                                  |
| 2026-11-23 01:59          | Status line: "approved by the maintainer on 2026-11-22; slice 1 built."                                                                                                                                                                                                                                                                                                                                                                                                        | commit `af62de8f4`                                  |
| 2026-11-24 03:55          | Decision rows written. D779: "Each of (1) to (5) was asked of the maintainer alone. ... (5) The record is one more ALM runtime store, written at WS ingress outside AppInbox (D770). The maintainer approved the build as D770 to D778 state it."                                                                                                                                                                                                                              | commit `9e4a2a9c5`; on `main` at roadmap `:792`     |

The plan's six rulings became D779's five points because rulings 2 and 3 were folded into point 2.
The 1.0 plan cited the same thing as "ruling 6" (lines 197-199 at `e30b2c9f5`).

D779 says "The maintainer approved the build as D770 to D778 state it". Those rows were written on
2026-11-24. The date they give for the approval they state is 2026-11-22. What existed on 2026-11-22
was the plan, whose section 8 said: "A recipient's ACK over WS writes the record directly, guard
first and in one transaction. It does not pass through AppInbox. The record is one more AL runtime
store (ruling 6), written at WS ingress as the AL runtime's inbound and outbound stores are; a
decision row states it." (commit `39558820e`, file lines 231-235). `[read]`

### What was asked "alone" as point 5, in the words the record keeps

- The question, as the plan paraphrases it: "Whether the record goes through AppInbox".
- The answer, as the plan quotes it: "One more ALM runtime store".
- That is all. For later rulings the same plan records the question as asked and its options, for
  example ruling 7: asked "Where should the five-publisher receipt delivery fix go?", with the
  recommendation "Separate PR"; and ruling 9 with its three options (commit `a24076889`, file lines
  52-57). For ruling 6 it records neither. `[read]`

### What the record does not show

- The text of the question the record says was asked, the other option or options, and which one
  was marked recommended.
- Whether the rule was quoted to the maintainer. No version of the plan read (up to `a24076889`)
  and neither decision row contains "mandatory", "exception", "departs", `AGENTS.md` or `CLAUDE.md`
  near this ruling. The plan's constraints say that the doctrine's write rule holds and do not say
  that the same doctrine makes AppInbox mandatory: "The write rule of
  `convergent-service-writing.md` holds: the conditional guard is the first write, the state and the
  work it causes commit in one transaction, and nothing is repaired after a commit" (commit
  `39558820e`, file lines 103-104). `[read]`
- Whether the maintainer was told what AppInbox would have cost or given. No design, estimate or
  measurement of an AppInbox-backed count exists in the plan, the decision rows, the README or the
  pull request.
- Whether the claim "as the inbound and outbound stores are written today" was shown to be an
  approved state of affairs. No decision row before D770 says those stores write outside AppInbox.
- The exchange itself. Every source above is an agent's own summary. The commits carry the
  maintainer's git identity, and the pull request and its comments are posted from the maintainer's
  GitHub account, each marked as generated with Claude Code, so authorship in the record cannot tell
  an agent's words from the maintainer's.

### How it was presented afterwards, and to whom

- **#885's description** (final text): no occurrence of "AppInbox", read in full, and no mention of
  2026-11-22. It says the count is "a durable store on the existing AL admission backend that every
  instance shares (D770 to D775)". Its table "The maintainer's rulings of 2026-11-26 and 2026-11-27"
  lists nine rulings; the six of 2026-11-22 are not in it. `[read]`
- **#885's review**: no review and no review thread. Two comments, both measurement reports posted
  at the maintainer's request by the session that built the measurement cell; neither mentions
  AppInbox. `[read]`
- **The pull request template** (`.github/PULL_REQUEST_TEMPLATE.md`) was not used: the description
  has none of its six headings, and nothing checks a description against the template (section 8).
  `[read]`
- **The 1.0 plan** (#913, merged 2026-11-26) did flag it, twice: item 7 of what stood between #885
  and `main`, and decision 2 "for the maintainer". Its slice 1 said: "Put the D783 and D784 rulings
  and the AppInbox sentence to the maintainer" (line 787 at `e30b2c9f5`). #913's own description
  lists six headline findings and this is not among them. `[read]`
- **Whether that step was done before #885 merged**: nothing in #885 says so. `AGENTS.md` and
  `CLAUDE.md` are unchanged at `e30b2c9f5`, and #885 edited the 1.0 plan without touching item 7 or
  decision 2 (`git show 4caa19b6b` on that path: no changed line names AppInbox). `[read]`
- **#948** (merged after this review was written) records that the maintainer was asked again on
  2026-11-27, said they were not aware, and ruled a revisit before ALM is completed. `[read]`

**Stated plainly:** the record shows an agent naming AppInbox and "the mutation doctrine" in a plan
file and recording an answer of five words. It does not show the rule, the word exception, the
alternative or its cost being put in front of the maintainer, and the one document a merge reviewer
reads, the pull request description, was silent. That is consistent with the maintainer's saying
they were not aware.

## 4. Why it was chosen and what it solved

All `[read]` unless marked.

**The problem (R2 in the 1.0 plan, line 236 at `e30b2c9f5`, Blocker).** The count of who confirmed
a receipted WS room send lived in the memory of the server instance that admitted it (D37). So:
when that instance died the publisher read neither `complete` nor `timed-out` (D700); a re-sent copy
reaching another instance was answered nothing, and a delivered send could end `failed` (D678); an
ACK landing on another instance crossed by one best-effort NOTIFY and counted nowhere if it was lost
(D106, D696); the set was capped at 4 096 and the oldest ended `timed-out` (D191). The first hosted
campaign's first fault stops one of three replicas and passes only if every receipt settles within
45 s; "Today that run cannot pass" (commit `39558820e`, file lines 9-27).

**The first design tried.** The plan records the first ruling on the build as "Reuse the durable
row": count in the `receiver` pending row of the server's outbound owner (C4). It was measured on
real PostgreSQL with a delay added to every round trip (commit `39558820e`, file lines 44-67; D779
point 2):

| Shape                                  | Added latency | Durable row, one fenced commit per ACK | Per-recipient record              |
| -------------------------------------- | ------------- | -------------------------------------- | --------------------------------- |
| 15 recipients at once, three instances | +2 ms         | 633 ms to complete                     | 26 ms                             |
| 15 recipients at once, three instances | +5 ms         | 1 319 ms                               | 24 ms                             |
| 40 messages, 14 ACKs each, 28 ACKs/s   | +5 ms         | median 30 s per message (one run)      | complete 20 ms after the last ACK |

The source gives the conditions: "Machine load average 6 to 35 during the runs", test-only code,
and for the record a prototype "measured on the runtime-state repository directly: 2 autocommit
round trips per ACK". The record as built costs 5 round trips an ACK and completes 60.5 to 62.8 ms
after the last ACK at +5 ms in the 40-message shape
(`packages/shared/alm/receipt-record/README.md:245-247`).

The durable row cost about 15 round trips per ACK, all fenced on the publisher's one version row, so
ACKs ran one at a time per publisher: about 24 a second at +2 ms and about 11 at +5 ms, against the
28 the campaign's first rung offers. Neither build lost an ACK. The plan's reason for the record:
"a confirmation is idempotent and commutative, so it needs no fence."

**A third build was weighed and dropped**: a checkpointed memory count a survivor adopts, because
it needs instance liveness and ownership transfer and still loses the ACKs inside the checkpoint
window (`packages/shared/alm/receipt-record/README.md:8-10`).

**What the built design delivers** (`packages/shared/alm/receipt-record/README.md`; #885's
description):

- Any instance counts any ACK, ends any receipt and answers any re-sent copy. The cluster recipe
  that kills the admitting server now reads `complete` (README `:425-428`).
- A non-completing ACK costs 5 round trips on the record and 8 through the WS server, none of them
  serialized against another ACK, each pinned by a named test (README `:200-235`).
- Five unordered publishers at +5 ms: 200 of 200 complete by the deadline in three runs, at 223 to
  225 statements a message (#885, measurement table 1; README `:251-256`). That table's "before",
  111 to 124 of 200 at 343 to 351 statements, is #885's own tree before D780 and D781, which already
  counted in the record (D779, D782): the difference is the fence rule and the live `admitted`
  frame, not the record. Against `main` before #885 there is one comparison, not interleaved: the
  room-send cell's five unordered publishers at +5 ms completed a receipt 29.8 to 34.2 s after its
  offer at the median on `main` and 702 to 757 ms on #885's tree (#885, comment of 2026-11-27).
- Rows are bounded: growth surface 90, at most 31 minutes (README `:47-49`).
- It also carries stated limits (README `:287-370`), among them: a deadline pass that no instance
  runs within one grace of the deadline loses the receipt (`:356-357`); a lost `end` that no retry
  window reaches waits for the deadline worker (`:361`); the terminal receipt is delivered at least
  once (`:139-141`, `:152-154`).

## 5. Why AppInbox was not chosen

### What the record says

- **For the receipt record: one clause.** "as the AL runtime's inbound and outbound stores are
  written" (D770; the plan's section 8). That is an argument from precedent. No row weighs AppInbox,
  estimates it or measures it. D770's "Cost if wrong" names the alternative in one phrase: "the
  record would move behind AppInbox, one mutation command per ACK." `[read]`
- **For receipts earlier: one row.** D23 (2026-09-23) had said ACK aggregation would live "durably
  through AppInbox for durable channels". D38 (2026-09-24) replaced that: "The durable channel's
  receipt is the server's existing ALM pending-ACK row ... no AppInbox receipt command in S2c."
  D38 gives no reason in its row (roadmap `:52`, `:67`). `[read]`
- **For the inbound and outbound stores: nothing.** No decision row says they write outside
  AppInbox or why. The roadmap's implementation section points ALM at the doctrine and says
  "QueueBox and AppInbox retain the transaction and redelivery rules" (roadmap `:879-902`), which
  reads as if the rule were being followed. The first row that says "does not pass through AppInbox"
  about any store is D770. Two later rows treat the ALM write path as outside AppInbox in passing:
  D595, "medium-scale by path, since no AppInbox or database mutation path is touched" (roadmap
  `:622`), and D724, "no AppInbox mutation path moved" (`:734`). `[read]`

### What putting each write behind AppInbox would mean (the review's analysis)

**No measurement of any AppInbox alternative exists.** What follows is derived from the code's
structure and the pinned costs of the direct path. It gives no latency or throughput figure for
AppInbox because none was measured.

_What one AppInbox command writes, beyond its domain reads_
(`packages/shared-server/docs/runtime-navigation.md:101-123`;
`packages/shared-server/docs/persistence-and-replay.md:67-100`;
`packages/shared-server/rallar-system/app-inbox/handler/app-inbox-transaction-writer.ts:155-161`):

1. the command's queue row, written at the boundary;
2. the worker's claim of that row;
3. one transaction holding the domain write, the durable result row and the finalization of the
   queue row.

A WS handler may return after step 1 without waiting (`packages/shared-server/README.md:201-202`).
Finished rows are kept for `appInbox.finishedRetentionMs`, which the growth proof takes as one day
(`packages/shared-test/rallar-bb-test/alm/growth-proof/growth-surfaces.ts:32-33`).

_Commands per ACK and per message, receipt record only (C6 to C8)._ One command per ACK is D770's
own figure. A receipted send to N recipients is then N count commands, plus one to open the head
and one to end it unless those ride existing commits: N + 2. The direct path today is one
conditional insert in one transaction per ACK, with two reads around it.

_Added statements per ACK, derived._ At least: one queue-row insert, one claim, one result row and
one finalization, on top of the confirmation insert. So no fewer than five writes where there is
one, before counting the reads the handler repeats. The pinned direct cost is 5 round trips
including BEGIN, COMMIT and both reads. No pinned total for one AppInbox command end to end was
found. Parts of one are pinned and were not read for this review: an authorized WS connect "reads a
co-member connect in at most seven statements and writes it in at most five"
(`packages/tests/shared-server/integration/postgres/authorised-ws-connect-statements.test.ts:37`),
and the dequeue pass and the release have statement tests under `apps/api-v1/test/db/`.

_Rows kept, derived._ The measured five-publisher cell offers 140 ACKs a second (5 publishers × 2
sends a second × 14 recipients). If a deployment held that rate for a whole day, which no figure
here says one does, a one-day retention would keep about 12 million finished command rows and as
many result rows (140 × 86 400), against confirmation rows that live at most
31 minutes. A shorter retention for this family would be a design decision of its own.

_Latency on the hot path._ The count would move from the socket's own call to a queue hop. All
AppInbox commands share one worker lane. A NEW round computes up to K distinct contexts at once,
K = 4 when the row was written and configurable (D296, roadmap `:325`). A context in flight is
excluded from every reservation (D321, `:350`). A second lane keyed by type was ruled inadmissible
(D241, `:270`). So ACK commands would compete with joins, logins and CRDT appends for the same
slots. Two forms are possible and neither is measured:

- one context per message: its ACKs run one at a time, the kind of serialization that held the
  fenced row to about 11 ACKs a second at +5 ms (there per publisher, at about 15 round trips an
  ACK);
- one context per (message, recipient): ACKs of one message run up to K at once, and a burst of
  ACKs can hold the lane's slots against every other mutation.

_Ordering and idempotency._ AppInbox's reservation ledger is immutable per request key and the
loser reads the winner (doctrine `:160-162`). A key of (origin, message, recipient) would give the
record's "first write wins" for free and add a durable, replayable result per ACK. An ACK that
arrives before its head could wait in redelivery (up to 20 attempts over tens of seconds) instead
of being counted ahead; that changes when a receipt completes and would need its own design. The
`end` would still need its fence on the head: AppInbox does not remove that.

_All ALM runtime writes (C1 to C5)._ Three things make this a different order of work:

- **The stores are not server code.** One implementation of the inbound and outbound runtimes runs
  on memory, on the browser's IndexedDB and on PostgreSQL through one port
  (`packages/shared/alm/al-admission-work-backend.ts:44-56`). AppInbox lives in
  `packages/shared-server`. Moving the server's writes behind it either splits the server from the
  browser implementation or makes AppInbox a fourth backend of that port.
- **It is circular as built.** WS frames that end in AppInbox are carried there by an ALM work row
  that the inbound admission wrote (section 2). To admit a frame through AppInbox, the socket would
  have to enqueue AppInbox directly, and AppInbox would have to take over the transport's dedup,
  ordering, buffering and receipts.
- **Volume.** Every admitted message, every stored control and every ACK becomes at least one
  command. For a receipted room send to N recipients on the unordered, live fan-out path that is,
  counting only the commits the READMEs name: the admission, the head, N counts, the end, and the
  terminal receipt's enqueue and dequeue. N + 5 commands a message, and N + 7 when `admitted` falls
  back to a row. Derived. An ordered send adds its completion commit.

### What AppInbox would add that the direct writes lack

- **Fresh authorization and policy on every retry.** An ACK is authorized once, at the socket; the
  record validates it against a head it read before its transaction, and a count that read an open
  head can commit after another instance ended it
  (`packages/shared/alm/receipt-record/README.md:92-98`). An inbound arrival's three attempts "run
  inside the one call its carrier authorized" (#885's description).
- **A retry for every conflict.** A `count` that answers `conflict` is dropped, not retried, and
  counted in the WS server's memory on every path, observer or not (section 2, C6; question 3 says
  when it can arise). Under AppInbox it would be redelivered.
- **A durable typed result and replay.** The direct writes return their result in memory.
- **One doctrine that the existing gates cover.** The mutation route inventory
  (`packages/tests/repo/mutation-route-ownership/routing/mutation-routing-inventory.ts:15-35`) lists
  AppInbox types only. The state-write bench "runs none of this code" (D778, roadmap `:791`).
  Whether the medium-scale convergence gate exercises receipted room sends was not established.
- **The lease, attempt deadline and breaker** AppInbox already has (the lease and the attempt
  deadline at `packages/shared-server/docs/persistence-and-replay.md:105-137`; the breaker, D196,
  roadmap `:225`).

### What the direct writes do instead, checked against the doctrine item by item

| Doctrine requirement (line)                                                                                            | Inbound and outbound stores (C1 to C5)                                                                                                                                                                                                                                                                                                                     | Receipt record (C6 to C8)                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| AppInbox is mandatory (`:57-60`)                                                                                       | Not met                                                                                                                                                                                                                                                                                                                                                    | Not met                                                                                                                       |
| Visible `read -> compute -> validate -> write`, compute and validate pure (`:34-43`)                                   | Met in shape: read sessions, `compute...`, `validate...CommitBundle`, conditional commit (`packages/shared/alm/inbound/README.md:1170-1203`)                                                                                                                                                                                                               | Met in shape: validators return every issue; tally and ending are pure (`packages/shared/alm/receipt-record/README.md:64-90`) |
| Reads outside the write transaction; the transaction executes prepared writes only                                     | Met on PostgreSQL: statements are computed before `begin` (backend `:120-135`). A work row written alone is one statement in the queue box's own transaction                                                                                                                                                                                               | Met, same adapter                                                                                                             |
| The service write receives the transaction and never opens one (`:66-67`)                                              | Not met: the store's backend opens it (backend `:131`), and the work queue opens its own (`packages/shared-server/queuebox/postgres/p-sql-queue-box.ts:488`)                                                                                                                                                                                               | Not met, same                                                                                                                 |
| The conditional guard is the first write (`:128`)                                                                      | Met for `write`: fences first, in key order. A work row written alone through the work queue has no fence                                                                                                                                                                                                                                                  | Met for `open` and `end`. `count` writes one guarded row and is deliberately not fenced on the head                           |
| State, event, receipt, result and final outbox rows in the same transaction; no intermediate outbox (`:128-133`)       | Met for the state and work rows of one admission. Not met for the outbox row a frame causes: a durable room send on an `outbox` topic commits its admission with an `AL_INBOUND` work row, and the router writes the `WS_OUTBOX` row in a later transaction, when the inbound worker dispatches that row (section 2, C4 (i)). No durable result row exists | Not met: the terminal receipt's `WS_OUTBOX` row is written later by a worker from an intermediate `AL_RECEIPT_ENDED` work row |
| Final outbox insertion is insert-only; a collision rolls back and never loads a winner (`:131-133`)                    | Not met: the outbound runtime's `enqueueIfAbsent` answers a duplicate `WS_OUTBOX` row as a value                                                                                                                                                                                                                                                           | Not met: a repeated delivery is "the outbox's duplicate" (README `:150-154`)                                                  |
| Conflict is a typed value, not an exception (`:45-50`)                                                                 | Met at the store boundary                                                                                                                                                                                                                                                                                                                                  | Met (README `:53-54`)                                                                                                         |
| One delivery, one attempt; retry by queue redelivery, not a loop around the handler; re-check authorization (`:62-68`) | Not met at ingress: bounded in-call loops of three (D784; the dispatch policy). Each attempt is a full read, decision and write, so it is not the "retry only the final write" the doctrine forbids. Authorization is not re-read for an arrival                                                                                                           | Not met: `count` has no retry at all; `end` has none at ingress and relies on the deadline work                               |
| 20 attempts on the stated schedule (`:138-141`)                                                                        | Met only for work rows, which ride the same queue                                                                                                                                                                                                                                                                                                          | Met only for the worker's rows                                                                                                |
| Optimistic compare-and-set for create, update, delete (`:151-156`)                                                     | Met for written keys. Keys only read are not fenced on PostgreSQL, a recorded decision (D138)                                                                                                                                                                                                                                                              | Met                                                                                                                           |
| No row, table or advisory locks beyond bounded ResourceInbox claims, unless approved with evidence (`:143-147`)        | Open question: the dequeue commit takes `for update` on the claimed queue rows it holds (C5). No decision row for it was found. It predates the history here                                                                                                                                                                                               | The receipt control's dequeue uses the same hold (README `:226-227`)                                                          |
| Corrupt authoritative reads fail closed (`:192-194`)                                                                   | Met (`ALAdmissionCorruptionError`)                                                                                                                                                                                                                                                                                                                         | Met (README `:43-45`)                                                                                                         |
| Mandatory fields; canonical order for set-like snapshots (`:204-213`)                                                  | Not checked for this review                                                                                                                                                                                                                                                                                                                                | Terminal sets are in expected order, each recipient once (README `:42-43`)                                                    |
| Verification: a code-derived trace from "the concrete AppInbox registration" (`:230-237`, `:245-267`)                  | Not applicable as written: there is no AppInbox registration to start from. The READMEs carry their own navigation probes                                                                                                                                                                                                                                  | Same (README `:392-405`)                                                                                                      |

The code-writing skill also says "Never add an inner retry loop in a handler or persistence
helper" (`.agents/skills/rallar-code-writing/SKILL.md:202-204`, pinned at
`packages/tests/repo/rallar-authoritative-mutation-guidance-integrity.test.ts:450`).
`retryALInboundLostWrite` is one: #885's description calls it "a bounded loop". D784 quotes the
maintainer's ruling for it, "Retry-at-once only (Recommended)". It is a second place where ALM
departs from the letter of the doctrine with a ruling that does not name the rule. `[read]`

## 6. Pros and cons

### The receipt record (C6 to C8)

| For keeping it as built                                                                                                               | Against                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| It closed R2: receipts survive the loss of the admitting server, shown by a cluster recipe (section 4)                                | It is the store closest to domain state, and the rule read plainly covers it (section 2)                                                                            |
| It is cheap and measured: 5 round trips an ACK, no ACK waits on another, five publishers keep up at +5 ms (section 4)                 | The rule and the code now disagree in writing, and three later documents say so without the rule changing (section 1)                                               |
| The alternative first chosen, a fenced row, was measured too slow by a wide margin (section 4)                                        | The comparison that was made was record against fenced row. Record against AppInbox was never made (section 5)                                                      |
| It meets the doctrine's guard-first, one-transaction, conflict-as-value and fail-closed rules (section 5 table)                       | It misses others: no retry of a lost count, no fresh authorization, an intermediate work row before the final outbox row, at-least-once terminal delivery           |
| It runs unchanged on the memory backend, so a memory-only server and the tests use the same code (README `:21-27`)                    | None of the mutation gates exercise it: not the route inventory, not the state-write bench (section 5)                                                              |
| It deleted more than it added in concept: the memory aggregate, its cap, the deadline index and the cross-instance relay (D776, D777) | It carries a long list of stated limits that exist because it is not a queued command, such as the receipt lost when no deadline pass runs in time                  |
| Its cost is pinned by tests, so a regression shows                                                                                    | What the record keeps of the question is an answer of five words with no question text, and its pull request description does not mention the departure (section 3) |

### The older ALM runtime stores (C1 to C5)

| For keeping them as built                                                                                                                                                                                      | Against                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| They are transport infrastructure of the same kind as AppInbox's own queue rows (section 2)                                                                                                                    | That classification is the review's. No document makes it, so today they are simply unrecorded departures from an unqualified rule                                          |
| One implementation serves memory, IndexedDB and PostgreSQL, proved by one arbitration schedule on all three (`packages/shared/alm/inbound/README.md:1227-1239`)                                                | They hold some application-visible facts: the exclusive claim, the frozen audience, the pending receipt row (section 2)                                                     |
| AppInbox-bound WS commands depend on them, so moving them behind AppInbox is circular (section 5)                                                                                                              | On a cluster they are the normal path of almost every message, so the unreviewed surface is large, not marginal (section 2)                                                 |
| Every conflict is a typed value; every row written through the backend's `write` is a compare-and-set, and a work row written alone through the work queue is an insert-if-absent (section 2, section 5 table) | They use in-call retry loops, do not re-read authorization for an arrival's retries, and take a row lock on claimed queue rows with no decision row found (section 5 table) |
| Their costs are pinned and measured in the lane and the room-send cell (#927, #885)                                                                                                                            | No decision row puts them to the maintainer. The precedent the receipt record leaned on is itself not a recorded decision (sections 3 and 5)                                |
| Moving them is the largest piece of work considered here, with no measurement behind it                                                                                                                        | Because they are unnamed, each new store "as the stores already are" inherits an approval nobody gave. The receipt record shows that this happens                           |

## 7. Options for the revisit

The maintainer's decision. The review's recommendation is at the end and is separate from the
options. Each "Size" below is the review's estimate. Nothing was scoped or prototyped.

### (a) Confirm the exception and write it into the rule with its exact boundary

- **What it is.** One sentence after the rule in each document that states it, naming the ALM
  runtime stores on the WS server and the receipt record by store, with the list in a registry.
- **Cost.** Documents, a registry and its test. One small pull request.
- **Risk.** It turns a precedent into a rule. "ALM runtime store" is an elastic name: the receipt
  record was admitted to it by analogy. Without written requirements for what such a store must
  do, the next count or ledger joins the same way. It also leaves the misses of section 5 as they
  are.
- **Measure first.** Nothing.
- **Size.** Small.

### (b) Move the receipt record behind AppInbox and accept the cost

- **What it is.** Count, open and end become AppInbox operations; the older stores stay.
- **Cost.** A new operation family; the record's contract tests, three PostgreSQL integration
  suites and the pinned costs restated; a retention rule for its finished rows; and a design for
  where the record lives, since it sits in `packages/shared` and must run without PostgreSQL.
- **Risk.** Receipts stop keeping up, which is the failure the fenced row showed, and ACK traffic
  delays every other mutation on the shared lane. Both unmeasured. The design listed "A receipt
  that is exact but arrives only at the deadline in the ordinary, no-crash case" under "What would
  make this a failure even if it works" (commit `39558820e`, file lines 86-89).
- **Measure first.** An AppInbox-backed count in the record's own cells: 40 messages of 14 ACKs at
  28 ACKs a second, and five publishers at 140 ACKs a second, at +0 and +5 ms, three instances.
  Read: last ACK to `complete`, completes by the deadline, statements a message, and the effect on
  other AppInbox mutations (the state-write bench and the medium-scale gate run beside it). Try
  both context forms of section 5. The pass line already exists: 28 ACKs a second at +5 ms. The
  maintainer ruled on 2026-11-27 that this measurement is made before the revisit.
- **Size.** Medium for the measurement prototype. Medium to large to build if it passes.

### (c) Move all ALM runtime writes behind AppInbox

- **What it is.** Every frame's admission, every control and every receipt is an AppInbox command.
- **Cost.** A redesign of the server's transport: the circular dependency resolved, the browser
  and server implementations split or AppInbox made a backend of the ALM port, every pinned cost
  and lane cell restated.
- **Risk.** The largest of the four. At least N + 5 commands a receipted message (derived), on a
  lane shared with every other mutation, with no figure to say it works. The count is not the main
  risk; the redesign is.
- **Measure first.** Whether (b) keeps up at all. If one command per ACK does not, this cannot.
- **Size.** Very large, weeks, and it reopens the R1 and R2 results.

### (d) Keep the direct writes, and bring them under the doctrine as a named second path

- **What it is.** The doctrine gains a second, bounded mutation path, for example "transport
  admission writes", with its own written requirements, a registry of the stores on it, a contract
  test every such store must pass, and a guard that fails when a store, or a new caller of a store's
  `write` or work queue, appears outside the registry. The rule sentence then says: AppInbox, or a
  registered store on the second path, and nothing else.
- **Cost.** A doctrine section (most requirements are already true in code), the registry and guard,
  and a decision on each miss in section 5: retry a lost count or state it as a limit; rule on the
  in-call loops; rule on the `for update` hold; say whether an intermediate work row before the
  final outbox row is allowed on this path.
- **Risk.** Two doctrines to keep true. A second path invites use, so the entry test must be strict:
  what may be written on it and what may not.
- **Measure first.** Nothing to start. A retry for a lost count would be re-read against the pinned
  ACK cost.
- **Size.** Small to medium: one documents-and-guard pull request, then one small pull request per
  miss the maintainer chooses to close.

### The review's recommendation

Take (d) for C1 to C5, and decide C6 to C8 only after the measurement of (b).

- C1 to C5 are the transport's own inbox and outbox. Naming them as a second path with requirements
  matches what the code is, costs little, and stops approval by analogy.
- The receipt record is the store closest to domain state, and what the record keeps of the one
  question it says was asked is five words. It deserves the comparison that was not made.
  The cells, the pass line and the harness exist, so the measurement is cheap relative to deciding
  blind. If AppInbox keeps up, (b) removes the exception. If it does not, the record joins the
  second path with a figure behind it instead of a precedent.
- Until the maintainer rules, no sentence that confirms anything is added. #948's decision 2 says
  so, as what follows from the ruling that the write is revisited; it does not list it among the
  three things ruled. The guard of section 8 confirms nothing.

## 8. The guard

The maintainer ruled on 2026-11-27 that the guard's measures are built now, in one pull request that
confirms no exception: the rule sentence in `AGENTS.md`, `CLAUDE.md` and the doctrine, the pull
request template line, the direct-write registry with a governance-gate check, and the behavioural
scenario. The pull request that follows this one builds them; this section says what each is for and
what the review proposed it hold. The phrase pins are the review's addition: they test the first
measure. `AGENTS.md` and `CLAUDE.md` name the registry with the disclaimer that an entry is a record
that a write exists, not an approval (ruling 7). Every existing store the registry lists stays "under review"
until the questions of section 11 are answered. It uses the maintainer's definition of an incoming
path and of a database write (ruling 6); work that a queue row or a timer starts is listed with its
trigger.

- **An explicitness rule** in `AGENTS.md`, `CLAUDE.md` and the doctrine: a plan, decision row, pull
  request or question that adds or changes a database write on an incoming path outside AppInbox
  says so in fixed words, names the rule it departs from, lists the rows and the path, states what
  AppInbox would cost or that it was not measured, and records the question put to the maintainer
  word for word with its options and recommendation. An existing store that writes outside AppInbox
  is never precedent and never approval. A line in the pull request template asks the same. That
  pull request carries the exact wording; none of it is in force until it merges.
- **A direct-write registry with a completeness check**, run as a phase of the governance gate
  (`scripts/governance-gate/governance-gate-phases.mjs:6-15`, which already runs
  `check:transaction-writes`). It compares the registry with what the source shows, in both
  directions: every construction of `PSqlAdmissionWorkBackend`, every call of an
  `ALAdmissionWorkBackend`'s `write`, every call of `ALWorkQueuePort.retainIfAbsent` and of a write
  method of such a backend's `workQueue`, every transaction opener that is neither
  `AppInboxTransactionWriter` nor a specialized owner of
  `scripts/transaction-write-check/transaction-boundaries.mjs:48-77`, every production file with an
  SQL write statement, and every new caller of a registered store.
- **Phrase pins** in the integrity test, which close the gap of section 1: today nothing pins the
  rule in `AGENTS.md` or `CLAUDE.md`. `CLAUDE.md:234` words the rule "for every incoming database
  mutation", not the eight files' pinned phrase, so it needs a pin of its own words. By the test's
  own header this proves publication, not behaviour.
- **A behavioural scenario** in `.agents/evaluations/rallar-code-writing/v2/`, since
  `AGENTS.md:25-28` names fresh-agent pressure evaluations as the behavioural evidence.

**Why the existing guards did not fire on #885** `[read]`: the mutation boundary analysis looks for
a fixed list of domain mutator names and repository imports
(`packages/tests/repo/mutation-route-ownership/boundary/mutation-boundary-analysis.ts:7-42`); the
route inventory lists AppInbox types only; the transaction-write check judges what happens inside a
transaction, not who may open one. The receipt record added no SQL and no new transaction opener: it
constructed the existing backend with a new namespace and called its `write`. The queue box opens
its transactions with `resourceInbox.transaction(`, which a search for `.begin(` does not find.

**What a guard of this shape cannot catch**, as the review states it: a new row family inside an
already registered store and namespace; a write through an already registered caller on a new
incoming path further up the call chain; an autocommit call of a domain repository's write method;
and it cannot tell a true quoted approval from one an agent wrote. It forces the statement into the
diff. It does not prove a human read it; for that the maintainer ruled that a default-branch
operation that changes the registry quotes the registry's whole diff in its permission request and
says whether any entry moved to approved (ruling 8).

**After the ruling.** If (a) or (d), the exception sentence follows the pinned rule phrase, word for
word unchanged, in the eight pinned documents and in `AGENTS.md` and `CLAUDE.md`; for (d) the
doctrine also gains the path's requirements and a contract test each registered store runs. If (b)
or (c), the registry entries of the moved stores are deleted in the pull request that moves them,
and the guard keeps them from returning.

## 9. What the 1.0 plan carries

[`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/b9c2c8957c6b18ac26f48b0daba61fcdfa7e091d/plans/active/alm-v1-production-readiness.md) carries this review as item A10 of its section 5.6
(class Decide), one sentence in its exit criterion 8, by the maintainer's ruling that the revisit
happens before ALM is completed, two entries in its section 7 (the guard, now;
the revisit, before criterion 8 is marked) and its decision 2, which asks the questions of section
11 and points here. D770 stays on A3's list.

## 10. What could not be established

1. **The question the record says was asked of the maintainer on 2026-11-22**: its text, its options
   and its recommendation. Only the paraphrase and the five-word answer are recorded.
2. **How complete the inventory is.** The stores are complete as far as traced: three constructions
   of the PostgreSQL ALM backend, nine production calls of its `write` (two of them inbound cap
   evictions the WS server does not enable) and five of its work queue's `retainIfAbsent` (three of
   them on incoming frames, one in the inbound worker's gap renewal, one where the owner ends a
   message whose end lost its commit), in the three stores of class C. Two more calls write a work
   queue without the port: the bridge's requeue (section 2), and
   `packages/shared/alm/inbound/lane/al-inbound-store-lane.ts:301`, whose only caller is the
   browser's WS client (`packages/shared/services/ws-queue-box-client-service.ts:538`). The 35
   PostgreSQL transaction openers are all classed. The entry points of class C were followed from
   the socket's `onMessage`, the control hand-over and the cluster bridge to the writes they reach,
   including the receipt record's NACK, count-ahead and extra `end` triggers, the outside-audience
   counts a NACK or a repair request causes, and the writes entered by a cluster notice or a socket
   opening. The hooks the outbound runtime calls back into the WS server (`readDequeueAuthority`,
   `planRepairMessage`, `afterDequeueAdmission`) were followed for those callers and not for every
   caller. The callers of the domain repositories' autocommit write methods were checked by a text
   search of their method names: none is a production caller, so that path is unused today; a call
   by another name, or through a generic interface, would not show in it. A text search of
   `apps/rallar-black-box-control-server/src` for `PSql`, `postgres`, `runtime_state` and
   `resource_inbox` finds nothing. Not traced: which api-v1 traffic reaches the inbound control
   commit (section 2); how often a NACK or a repair request meets a session the audience re-read
   drops; every trigger of the class B writers beyond their file and its comments, the topology
   replay consumer's three wakes excepted; who reaches `PSqlQueueBox.setItem` and `removeItem`
   (`packages/shared-server/queuebox/postgres/p-sql-queue-box.ts:499-512`) through the generic
   persistence interface; what starts the router publications of the game authority server and
   RallarAI; the HTTP middleware and the admin routes beyond their composition; and the exact file
   count of SQL write statements. A direct write from an incoming path in those places remains
   possible.
3. **Any cost of the AppInbox alternative.** No measurement exists, and no pinned round-trip total
   for one AppInbox command end to end was found (parts of one are pinned, section 5). Every
   AppInbox figure in section 5 is derived.
4. **History before 2026-11-21.** The checkout is shallow (root `626b99e61`, #862). When the inbound
   and outbound stores first wrote PostgreSQL directly, and whether that was ever discussed, rests
   on the roadmap alone (Release 1, #521; D138). #521 was not read.
5. **Whether the `for update` hold on claimed queue rows was approved.** No decision row and no
   document for it was found. It may exist under words the search did not use. The outbound README
   says "no row is locked explicitly (ruling 25)" (`packages/shared/alm/outbound/README.md:413`) of
   the fences, and the backend's comment said "No row is locked but by the conditional writes
   themselves", while the same commit calls `lockAllObserved`, whose statement ends
   `for update of resource_inbox` (backend `:266`). Settled on 2026-11-29: question 5 records the
   approval, the follow-up review found no earlier decision row, and both comments now name the lock.
6. **Whether the medium-scale convergence gate exercises receipted room sends.**
7. **#885 after `a24076889`.** The local copy of its branch stops there. The final description and
   the merged tree were read, not the last commits one by one, and not the plan file's last version
   before it was deleted.
8. **Whether the 1.0 plan's step "put the AppInbox sentence to the maintainer" was done before #885
   merged.** Nothing in #885 says it was; that is absence of a record, not proof.
9. **Mandatory-field and canonical-order conformance of the ALM stores' rows**, which the doctrine
   also requires. Not checked.
10. **The exact call-site counts a guard would register** (3 constructions, 9 `write` calls, 5
    `retainIfAbsent` calls, 35 openers, about 38 files) come from text searches, not from a
    type-resolved analysis. Expect small differences.

## 11. Questions for the maintainer

Each question stands alone and is asked on its own. Where the review recommends an option it is
listed first and marked; where the review makes no recommendation, the question says so and none is
added here. The questions on the misses (3 to 9) matter only if the ruling on question 1 or 2 keeps
a direct write. Question 10 asks where the definition's line falls for four writes whose entry it
does not name.

**Question 1. The older ALM transport stores (C1 to C5).** The inbound admission store, the outbound
admission store and their work rows are written directly on incoming WS frames, through the ALM
backend's own transaction and through its work queue, on a PostgreSQL cluster for every admitted
message except a small RTC signal. By your definition of 2026-11-27 these are database writes on an
incoming path: a transport's own rows count. No document names them as an exception and no decision
row records them as approved. Which do you choose?

1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a
   registry, a contract test and a guard (recommended by the review).
2. (a) Confirm them as a stated exception by name in each rule document and a registry.
3. Change nothing for them: no sentence and no confirmed registry entry. The rule documents and
   the code then still disagree, the guard goes on listing them as under review, and exit criterion
   8 of the 1.0 plan cannot be marked as it is written.
4. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport.
5. Rule on the transport's own rows (dedup, ordering, retransmission, work) by 1 or 2, and
   separately on the rows section 2 calls application-visible: the exclusive claim and the frozen
   audience in the inbound store, and the pending-ACK row in the outbound store.

Findings recorded under this question on 2026-11-28, by the maintainer's rulings on the parked control
(R1b) and on the receipt's `open` (R2); neither is an exception:

- A differing control for the same slot is silently dropped, not rejected.
- A replayed control is not checked against the sender's current permissions: "its replay trusts
  exactly what its first admission trusted"
  (`packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission`).
- A lost `open` of the receipt record is repaired by a later copy only when that copy's admission row
  committed, it names its own deadline within the window, and it is younger than the window; in every
  other case the lost open is never repaired.

Answered on 2026-11-29: option 1, "(d) Keep them, as a named second mutation path in the doctrine
with written requirements, a registry, a contract test and a guard". The first confirmation that
day, asked as "This writes outside AppInbox today", was answered "A second write path
(Recommended)": keep the direct writes as a named second mutation path in the doctrine, with written
requirements, the registry, a contract test and the guard. It offered options 1, 2, 4 and 5 by label
and left out option 3, so it was asked again the same day before any registry change: once, as "This
writes outside AppInbox", quoting the rule, with the question text above, all five options word for
word, AppInbox's cost "not measured" and option 4 as the AppInbox option. The tool that asked it
offers four choices, so options 4 and 5 shared the fourth choice and a part 2 would have chosen
between them; the answer was option 1, word for word, and part 2 was not needed.
`docs/app-inbox-direct-write-registry.md` holds that question, its options, the recommended option,
the cost and the answer word for word, and records `alm-inbound-admission` and
`alm-outbound-admission` as `approved`.

A second question followed, because the registry's rule then said that an approved store holds no
exception and `alm-inbound-admission` holds the parked-message exception with conditions P5 and P6
open. Answered on 2026-11-29: "Keep it under the approved store (Recommended)". The check now accepts
an exception under an approved store; the exception, its open conditions and its end triggers stay in
force on that row, and the registry records the question and answer among its rulings. #988 has
since met P5 and P6 and moved the exception to `approved`.

What the answer ordered, done in the pull request that records it:

- the doctrine's section "The transport admission path"
  (`.agents/skills/rallar-code-writing/references/convergent-service-writing.md`), with what the
  path may and may not carry, eight requirements, the intermediate work row that question 6 kept,
  and the four differences that questions 4, 7, 8 and 9 decide, stated there as open until their
  answers were written in after the evening ruling the status records; and one sentence after the
  rule in each of the eleven documents of section 1, pinned by
  `packages/tests/repo/rallar-authoritative-mutation-guidance-integrity.test.ts`;
- the contract test,
  `packages/tests/shared/alm/transport-admission-path/transport-admission-path-contract.ts`, run on
  memory and on PostgreSQL (`packages/tests/shared-server/integration/postgres/transport-admission-path-contract.test.ts`)
  for each approved store, whose list of store ids the registry test compares with the approved stores;
- the guard: `npm run check:direct-writes` now also computes every call of a write method of
  `ALWorkQueuePort`, so a new caller of a store's work queue is a new surface. It found 15 existing
  callers, now registered: six `transport-direct` under the two stores and nine `downstream-work`,
  and a sixteenth after #983 merged, the receipt worker's release (`downstream-work`).

Questions 4 to 10 are answered below, all on 2026-11-29. The receipt record (`alm-receipt-record`)
stays `under-review` under question 2.

**Question 2. The receipt record (C6 to C8).** Answered on 2026-11-28, narrowed to the confirmation
row: option 2, a written exception for that row only, "A, a written exception (Recommended)" of the
question the maintainer was asked, with conditions, on all three paths that write it (the rulings at
the top). The receipt's `open` and `end` stayed open then: `open` with question 1, `end` after its
measurement, which D1147 ruled on 2026-12-22 (section 12). The question as it stood:

Each ACK the server counts writes a confirmation row
directly at WS ingress, and so can a NACK or a repair request (section 2, C6). The decision record
says this was asked of you on 2026-11-22 as "Whether the record goes through AppInbox" and keeps
only the answer "One more ALM runtime store"; you said on 2026-11-27 that you were not aware of it.
You have ruled that an AppInbox-backed count is measured first. Once it is, which do you choose?

Options 1 and 5 put the record on the second path of question 1's option (d). If question 1 was not
answered (d), read them as option 2; option 4 applies only if question 1 was answered (c).

1. Decide on the figure: (b) behind AppInbox if the AppInbox count keeps up at +5 ms with every
   receipt completing by its deadline, and the state-write bench and the medium-scale gate run
   beside it show no regression you do not accept; otherwise the record joins the second path with
   that figure behind it (recommended by the review). The first hosted rung offers 28 ACKs a second;
   the record as built also keeps up at 140. What a count that passes 28 and fails 140 means is
   yours to say when the figure is in.
2. (a) Confirm it as a stated exception.
3. (b) Move it behind AppInbox whatever the figure.
4. (c) Move it together with every other ALM runtime write.
5. (d) Put it on the second path whatever the figure.

**Question 3. A lost count.** A `count` writes one row under the recipient's own key. A write that
loses to another write of that row reads it and answers `repeated`. It answers `conflict` only when
its commit rolls back and the re-read finds no row, which from the code needs a row of that receipt
to expire or be removed between the count's read and its write; #885's five-publisher runs report
no receipt commit that conflicted, and no test was found that produces one. Such a count is not
retried, and it leaves a trace only where the receipt observer is enabled. If it met a live receipt,
that recipient would be missing from the count and the receipt would end `timed-out` without it. A
count also validates against a head it read before its transaction, so it can commit after another
instance ended the head; its confirmation is then ignored. The review makes no recommendation. Retry
such a count, or state it as a limit?

Answered on 2026-11-28: "State it as a limit, always count it (Recommended)". A lost count is a stated
limit, not retried; every one is counted with or without the observer, in the WS server's memory
(`WsQueueBoxServerReceiptLosses`, which the admin realtime read reports as `almReceipts.losses`); a
receipt failing because of a lost count ends the confirmation row's exception.

**Question 4. The in-call retry loops.** The inbound runtime tries a lost write again at once, three
attempts in one call (D784, whose row quotes the ruling "Retry-at-once only (Recommended)"); an
outbound dispatch tries three times, the last after about 10 ms; a server receipt three times at
once. The doctrine says one delivery makes one attempt and a conflict returns to queue redelivery.
Without the inbound loop, on #885's tree, five ordered publishers at +5 ms completed 154 to 174 of
200 with 26 to 32 sends parked and recipients 7.1 to 21.0 s behind; with it, 200 of 200 (D784;
`packages/shared/alm/receipt-record/README.md:273-275`). The review makes no recommendation. Confirm
the loops as allowed on the direct path, or remove them so that a lost write goes straight to its
retained work row?

Answered on 2026-11-29. Options: allow the loops (Recommended); remove them. Answer:
"Option 1. Should we keep a ledger of these algorithmic outliers? Brainstorm for me". The loops are
allowed: at most three tries in one call, then the parked-work row, written into the transport
admission path's requirements. The maintainer's question about a ledger was then asked, with the
options: in the registry, checked (Recommended); a separate document; decision rows only. Answer:
"In the registry, checked (Recommended)": a departures list per store in
`docs/app-inbox-direct-write-registry.md`, each entry with the doctrine rule it departs from, the
code, the evidence, the pinning test, the maintainer's quoted answer, an end trigger and "not a
precedent"; `check:direct-writes` fails when the code moves without its entry or an entry has no
code. The ledger is built (#1123, queue item 14 of [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/b9c2c8957c6b18ac26f48b0daba61fcdfa7e091d/plans/active/alm-v1-production-readiness.md)).

**Question 5. The row lock on claimed queue rows.** The ALM dequeue commit holds each claimed
`resource_inbox` row with `select ... for update`. The doctrine allows no such lock without explicit
approval, measured evidence, a documented invariant, a bounded critical section and a review
condition; no decision row for it was found. The hold makes the commit fail when a claimed row it
does not rewrite has moved since the claim
(`packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts:231-233`, `:265-270`).
`packages/shared-server/docs/persistence-and-replay.md:191-193` confines `FOR UPDATE SKIP LOCKED` to
ResourceInbox reservation, overdue retry and timed-out reservation recovery; this statement is a
plain `for update` outside those. The review makes no recommendation. Approve it on those terms, or
remove it?

Answered on 2026-11-29: "Option 1. But make a follow up task to review that it is actually the right
choice and not just an agent that did something without checking around." The follow-up review
(#981) found the lock was added in #670 as part of D287, which removed a re-read of the claimed
entry; neither the pull request nor D287 names the lock or weighs an alternative. It recommended
keeping the lock, and the maintainer chose to record it with its five requirements in "Row locks" of
`packages/shared-server/docs/persistence-and-replay.md` and to pin it on real PostgreSQL
(`packages/tests/shared-server/integration/postgres/al-admission-claimed-row-hold.test.ts`).

Not measured, by the maintainer's choice on 2026-11-29 ("Note it, measure later"): how often the race
the lock closes occurs, a timed-out recovery reaching a claimed row while its dequeue commit is open.
The review's runs never let a lease lapse, so they measured the lock's cost alone. The measurement is
the room-send cell (`apps/api-v1/scripts/perf/alm-room-send/`) run with a lease short enough, or a stall
in the dequeue long enough, that recovery reaches claimed rows during their commits, counting per run
the commits that held a claimed row, the holds that failed because the row moved, and the reclaims
recovery made; a hold failure rate above 1% of held commits meets the lock's review condition.

**Question 6. The intermediate work row before the terminal receipt's outbox row.** The receipt
record's `end` writes an `AL_RECEIPT_ENDED` work row, and a worker writes the terminal receipt's
`WS_OUTBOX` row in a later transaction. The doctrine says final outbox rows are written in the same
transaction, with no intermediate outbox. The inbound path has the same shape: an admission's
`AL_INBOUND` work row comes before the `WS_OUTBOX` row the router writes at dispatch. The record and
the outbound store are two backends behind one port, each with its own transaction, so the second
alternative needs one transaction across both. The review makes no recommendation. Allow this on
the direct path, or require the outbox row in the deciding transaction?

First answered on 2026-11-29. Options: allow it as a ledger entry (Recommended); require one
transaction. Answer: "Option 1. Make a follow up task to review if one transaction is
beneficial." Answered again on 2026-11-29, after that one-transaction review (#983), once for each
path:

- The terminal receipt: "Keep two steps (Recommended)". The ended work row stays, and the worker
  writes the outbox row later. The invariant: each ended head yields exactly one terminal `WS_OUTBOX`
  row under its one control id (`toWsQueueBoxServerEndedReceiptControlId`), or one counted loss. It is
  pinned by `packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts`, and the gaps
  that were silent are counted in the WS server's memory: an outbox verdict that stores no row and
  that no later attempt can change (before, every verdict but `storage-unavailable` and `failed`
  completed the ended row silently), an ended row whose claim reads no ended head, and an ended row
  the work queue gives up on. A row that expires unclaimed, or between two attempts, is seen by no
  process and is not counted. Measured on 2026-11-29 (PostgreSQL 16, three instances, five
  publishers at 2 Hz for 20 s), from the ended row's commit to the outbox row's commit on the
  database clock: p50 10.6 to 11.6 ms at +0 ms and 86.1 to 91.0 ms at +5 ms for unordered sends,
  and 1,600 of 1,600 ended rows became exactly one outbox row
  (`packages/shared/alm/receipt-record/README.md`, "The terminal receipt: two steps").
- The inbound path: "Keep two steps (Recommended)". The admission's `AL_INBOUND` work row before the
  router's `WS_OUTBOX` row stays. Its reason: the final outbox row depends on dispatch-time authority,
  application handlers, proxy rules and the fan-out choice, all decided in
  `packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts` (`route`), which the
  admission's transaction does not hold
  (`packages/shared/services/ws-queue-box-server/README.md`, "Two steps before a final outbox row").

**Question 7. Authorization on a retry.** An arrival is authorized once, at the socket: its
attempts, up to three, run inside the one call its carrier authorized. A retained admission's
replay asks its authority again on each attempt. The doctrine re-checks authorization and policy on
every attempt. The review makes no recommendation. Accept one authorization for an arrival's
in-call attempts, or require it on every attempt?

Answered on 2026-11-29. Options: one check per call (Recommended); check on every attempt.
Answer: "One check per call (Recommended)". A ledger entry; it ends if a retry can outlive the call.
A parked control's replay, which trusts its first admission, stays a separate finding under question
1.

**Question 8. A final outbox row that answers a duplicate as a value.** The outbound runtime's
`enqueueIfAbsent`, which writes the `WS_OUTBOX` row of a router publication, a control or a
receipt, answers an existing row as a duplicate, and a repeated terminal receipt is "the outbox's
duplicate". The work queue's `retainIfAbsent` does the same for a work row written alone, and
replaces an expired one. The doctrine says final outbox insertion is insert-only and a collision
rolls back. The review makes no recommendation. Allow insert-if-absent on the direct path, or
require insert-only?

Answered on 2026-11-29. Options: allow insert-if-absent (Recommended); require insert-only. Answer:
"Allow insert-if-absent (Recommended)". A ledger entry, pinned by a test that a repeat writes
nothing new; it ends if a key can carry different content. The note added to it when it was
recorded: the parked control (R1b) already lets a differing control be dropped under one key, so
that entry must exclude it or carry it as the known gap under question 1, and the maintainer is
told. The maintainer has since ruled that gap to be fixed in its own slice ("Fix both in their own
slice (Recommended)").

**Question 9. No durable result row.** The direct writes return their result in memory; AppInbox
keeps a durable typed result that a retry replays. A repeated frame is answered from stored rows,
not from a stored result: a re-sent message from its dedup row, a re-sent receipted send from the
receipt's head (`packages/shared/alm/receipt-record/README.md:156-161`). The review makes no
recommendation. Accept the in-memory result for the direct path, or require a durable result?

Answered on 2026-11-29. Options: allow in-memory results (Recommended); require a durable
result. Answer: "Allow in-memory results (Recommended)". A ledger entry; a repeat is answered from
stored rows, pinned by tests that a repeat reads the same answer; it ends if a repeat cannot be
answered from stored rows.

**Question 10. Writes entered by a cluster notice or a socket opening.** Your definition settles
half of this. These rows are database writes: a transport's own receipt and outbox rows count. It
does not settle whether their entry is an incoming path. Each begins with a queue row's dequeue,
which the definition places outside the rule, but the write happens later and elsewhere: an
instance that receives another instance's outbox notice counts outside-audience confirmations in
the receipt record, rewrites the `WS_OUTBOX` row for a retry when its local send fails, and
advances its topology replay cursor when the notice names a topology publication; and a row held
for an awaited session counts the same confirmations when that session's socket opens (section 2,
"Entered by a cluster notice or a socket opening"). The definition names an HTTP request, a
WebSocket frame and a peer message as incoming, and a queue row and a timer as not. A notice from
another server instance and a socket opening are in neither list. The review makes no
recommendation. Is a notice from another server instance a peer message in your definition, and is
a socket opening an incoming path? Where the answer is yes, the write joins the direct writes of
questions 1 and 2; where it is no, the registry lists it as downstream work with the notice or the
opening as its trigger.

Answered on 2026-11-29. Options: both incoming; neither; notice no, opening yes; notice yes, opening
no. Answer: "Both are incoming". A notice from another instance is a peer message and a socket
opening is incoming; their writes (the outside-audience confirmations, the `WS_OUTBOX` retry
rewrite, the topology replay cursor and the awaited session's confirmations) join the second write
path. For the receipt record's two confirmation writes, entered by a cluster notice or by a socket
opening, the maintainer then ruled on 2026-11-29, asked as "This writes outside AppInbox": "Incoming,
store stays under review (Recommended)". They are incoming writes of the receipt record store, outside
the confirmation-row exception, and stay with the store, under review, until its own ruling; nothing is
approved or widened. (A first version of that question wrongly put these writes on the transport
admission path, which the receipt record is not on; its answer is superseded.) On
2026-12-23 the maintainer ruled on the two writes: the confirmation-row exception covers them
(section 13, D1214).

## 12. The receipt record's `end`, measured (2026-12-22, times and rates corrected 2026-12-23)

The measurement the ruling "Measure first, then decide (Recommended)" ordered (D831; ruling 5 of
2026-11-28 above). It answers nothing on the maintainer's behalf. Every figure here is `[ran]`
unless it says `[read]` or `[derived]`.

**The correction.** The run of 2026-12-22, whose figures were on the card D1147 answered, had
PostgreSQL's JIT compilation on, the server's default. api-v1 turns it off on every connection
(`apps/api-v1/src/db/api-v1-database-lifecycle.ts`), so the harness did not measure `main` as it
runs. With JIT on, a repetition whose tables had been analysed spent about 86 to 375 ms compiling one
batched read whose estimated cost passes the 100 000 threshold; the clearest case was a direct count,
at about 84 a second where the same cell without JIT makes about 1 700. The harness now opens its
connections with `jit=off` and refuses to start if the setting did not take. Every time and rate in
this section is from the run without JIT, on 2026-12-23. Old and new side by side, medians:

| Figure                | +ms | JIT on: direct / AppInbox | AppInbox / direct | JIT off: direct / AppInbox | AppInbox / direct |
| --------------------- | --- | ------------------------- | ----------------- | -------------------------- | ----------------- |
| p50 ms, 2 messages/s  | 0   | 3.5 / 12.3                | 3.5               | 3.9 / 11.7                 | 3.0               |
| p50 ms, 2 messages/s  | 5   | 35.3 / 91.4               | 2.6               | 36.3 / 93.7                | 2.6               |
| p50 ms, 10 messages/s | 0   | 3.3 / 11.8                | 3.6               | 3.6 / 11.9                 | 3.3               |
| p50 ms, 10 messages/s | 5   | 34.6 / 89.8               | 2.6               | 34.8 / 90.8                | 2.6               |
| p50 ms, 50 messages/s | 0   | 3.0 / 11.6                | 3.9               | 3.6 / 13.7                 | 3.8               |
| p50 ms, 50 messages/s | 5   | 36.1 / 92.2               | 2.6               | 36.3 / 94.8                | 2.6               |
| `end`s/s, 1 caller    | 0   | 335 / 101                 | 0.30              | 349 / 91.6                 | 0.26              |
| `end`s/s, 1 caller    | 5   | 27.8 / 10.9               | 0.39              | 27.5 / 10.7                | 0.39              |
| `end`s/s, 4 callers   | 0   | 923 / 279                 | 0.30              | 828 / 255                  | 0.31              |
| `end`s/s, 4 callers   | 5   | 113 / 42.9                | 0.38              | 112 / 42.6                 | 0.38              |
| `end`s/s, 16 callers  | 0   | 1 009 / 409               | 0.41              | 943 / 395                  | 0.42              |
| `end`s/s, 16 callers  | 5   | 420 / 161                 | 0.38              | 416 / 160                  | 0.39              |
| `end`s/s, 64 callers  | 0   | 1 364 / 437               | 0.32              | 1 217 / 357                | 0.29              |
| `end`s/s, 64 callers  | 5   | 916 / 235                 | 0.26              | 904 / 225                  | 0.25              |

**The comparison the maintainer decided on points the same way.** The card said 2.5 to 4.2 times the
latency, about 9 ms more a message locally and 26 to 41 percent of the saturation rate. Without JIT it
is again 2.5 to 4.2 times, about 8 to 10 ms, and 25 to 42 percent. The round trips (17 against 7), the
transactions (three against one) and the rows do not depend on JIT and are unchanged. No repetition
of the old run shows the collapse the count had, so JIT seems not to have struck the `end`'s cells;
why not was not traced. The old run's brackets are in this file's history (#1232).

**What was open, and how it was read.** The ruling's words are "the one-command-per-message
AppInbox `end` is measured once on a quiet machine". The question's own text is not kept (D831:
"Reason not recorded"), so the workload, the baseline, the measured span and a pass line are not
the maintainer's: they are this measurement's reading, agreed with the orchestrating session before
the long runs. **No pass line exists.** The points 2 and 10 messages a second are the record's own
cells (28 and 140 ACKs a second, section 7 option (b)) at one `end` per message; 50 and 200 were
added to find where each variant stops keeping up.

**The machine.** A shared 4-CPU, 15 GB cloud container, **not the quiet machine the ruling asked
for**: the driver, the three instances and PostgreSQL 16.16 share its four CPUs, and its 1-minute
load was 0.3 to 3.6 during the main set and up to 3.7 in the 200-a-second cells. The run used
Node 26 and Bun 1.4.5. The quiet-machine run the ruling's words name has not been made. `main` at
`a1f92938`, which is before #1224's `trans_inbox_seq` migration; that migration touches AppInbox's
enqueue, so the AppInbox figures predate it.

**The harness.** `packages/tests/shared-server/integration/postgres/receipt-end-measurement/`
(`npm run perf:alm:receipt-end`, registered in `tests/manual-suites.json`). Test code only; no
product file is changed by the harness and no write outside AppInbox is added.

- _direct_: `ALReceiptRecord.end(ref)` as `main` writes it.
- _AppInbox prototype_: one AppInbox command per message; context = the message, request key = the
  message. The handler runs the record's own `end` for its reads and its computation outside the
  transaction, and the statements that computed (the head's conditional update and the
  `AL_RECEIPT_ENDED` insert) run inside AppInbox's transaction with its result row and its
  finalization. AppInbox as api-v1 composes it: K = 4, H = 16, engine wake on enqueue,
  retryable-conflict classification, one-day finished retention. Two things lean against the
  prototype, both small: it builds a backend per command, so it never gets the turn-batched reads
  the direct variant's shared backend gets (why direct falls to 6.4 round trips at 64 callers), and
  its ceiling at 16 and 64 callers is K = 4 on each of three instances, a default that can be set.
- Three instances over one database cloned per repetition, each on a pool of ten; `+5 ms` is a
  wait injected on every round trip (`create-delayed-p-sql-sql.ts`), as the record's own cells use.
- Span: from "a caller decides to end the message" to "the ended head and its `AL_RECEIPT_ENDED`
  row are committed". The terminal receipt's delivery is the worker's later step in both variants
  ("Keep two steps") and is outside the span.
- Variants back to back, order alternated per repetition, every cell's first repetition before any
  cell's second. Three repetitions of every cell (121 tests in 34 minutes, and 13 in 15 minutes at
  200 messages a second); the run with JIT on had five of the main set.
  Every repetition ended every message exactly once.
- Not in the harness: the deadline worker, so no `AL_RECEIPT_ENDED` row is claimed in either
  variant and "last ACK to the terminal receipt at the origin" is not measured; a deadline that
  falls during the run (every message's is ten minutes away); the state-write bench and the
  medium-scale gate beside it, for which the shared-lane cells below are a stand-in.

### What the `end` writes today

`[read]` `packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.end`; `[ran]`
one message with 14 recipients, traced statement by statement.

|                                        | direct (`main`)                                                                                                                                      | AppInbox prototype                                                                                                                                                               |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Round trips                            | 7                                                                                                                                                    | 17                                                                                                                                                                               |
| Transactions                           | 1                                                                                                                                                    | 3                                                                                                                                                                                |
| Statements                             | 3 reads outside the transaction (the head; the 14 confirmations; the work row), then the head's conditional update and the `AL_RECEIPT_ENDED` insert | enqueue insert; probe; claim update; the same 3 reads; a second probe; then the head update, the `AL_RECEIPT_ENDED` insert, the command row's finish and the result row's insert |
| Rows written                           | 1 updated (`runtime_state_store`), 1 inserted (`resource_inbox`)                                                                                     | 3 inserted, 3 updated                                                                                                                                                            |
| Rows it leaves beyond the record's own | none                                                                                                                                                 | 2: the finished command row and its result row, kept `appInbox.finishedRetentionMs` (one day on api-v1)                                                                          |

One call per message; there is no batch. Under load the totals per `end` were 7.0 round trips
direct (6.4 at 64 callers) and 13.6 to 20.9 through AppInbox, fewer as claims share a pass.
`[derived]` At one day's retention the two kept rows are 345 600 live rows at a sustained 2
messages a second, 1 728 000 at 10, 8 640 000 at 50 and 34 560 000 at 200, where the record's own
rows live at most 31 minutes. No figure here says a deployment sustains such a rate for a day.

### Latency and throughput

Median of the repetitions' figures, with the lowest and highest repetition in brackets.

Paced; the workload is the whole receipt (open, 14 counts over 100 ms, `end`) and the span is the
`end` alone, decided-to-committed, ms:

| Messages/s | +ms | direct p50       | direct p95       | AppInbox p50     | AppInbox p95     | AppInbox enqueue returns, p50 | Both keep up |
| ---------- | --- | ---------------- | ---------------- | ---------------- | ---------------- | ----------------------------- | ------------ |
| 2          | 0   | 3.9 (3.2–4.0)    | 6.5 (4.4–6.9)    | 11.7 (11.5–14.6) | 17.6 (14.5–18.5) | 2.1                           | yes          |
| 2          | 5   | 36.3 (35.5–36.3) | 38.1 (37.4–38.7) | 93.7 (91.8–94.0) | 97.5 (95.7–98.0) | 18.6                          | yes          |
| 10         | 0   | 3.6 (3.4–3.9)    | 5.5 (5.1–5.5)    | 11.9 (11.8–12.2) | 15.5 (14.8–16.8) | 2.2                           | yes          |
| 10         | 5   | 34.8 (34.8–35.1) | 37.0 (36.9–37.4) | 90.8 (90.4–91.2) | 95.2 (94.8–96.6) | 17.9                          | yes          |
| 50         | 0   | 3.6 (3.3–3.8)    | 7.6 (6.0–15.9)   | 13.7 (12.3–14.2) | 45.4 (18.1–88.5) | 2.2                           | yes          |
| 50         | 5   | 36.3 (36.2–36.6) | 41.6 (40.6–44.9) | 94.8 (94.4–95.0) | 117 (114–119)    | 19.6                          | yes          |
| 200        | 0   | 8.7 s            | 12.2 s           | 4.0 s            | 5.9 s            | 3 993                         | **neither**  |
| 200        | 5   | 23.5 s           | 28.6 s           | 11.4 s           | 18.7 s           | 10 530                        | **neither**  |

At 200 messages a second (2 800 ACKs a second) the harness completed 76 to 109 messages a second at
+0 ms and 38 to 43 at +5 ms, about the same with either variant: the counts and opens, which are the
same direct writes in both, overload this machine and its pools before either `end` does, so the cell
does not compare the two rates. It is the one place where the medians are the other way round, as they
were with JIT on: the AppInbox `end`'s median was 4.0 seconds against 8.7 at +0 ms and 11.4 against
23.5 at +5 ms. Its slowest was the higher one, 25 to 38 seconds against 10 to 14 at +0 ms and 79 to 84
against 28 to 29 at +5 ms, and at +5 ms it logged timed-out and lost reservations in every
repetition, all retried, where the direct variant failed nothing. Why the median is lower was not
traced.

Back to back, `end` only, on messages opened and counted beforehand:

| Callers | +ms | direct ends/s       | AppInbox ends/s  | direct p50 / p95 ms | AppInbox p50 / p95 ms |
| ------- | --- | ------------------- | ---------------- | ------------------- | --------------------- |
| 1       | 0   | 349 (327–362)       | 91.6 (88.9–104)  | 2.5 / 4.1           | 10.8 / 14.4           |
| 1       | 5   | 27.5 (27.5–27.6)    | 10.7 (10.7–10.8) | 36.3 / 37.3         | 92.4 / 97.4           |
| 4       | 0   | 828 (741–867)       | 255 (239–292)    | 4.4 / 8.3           | 14.3 / 24.8           |
| 4       | 5   | 112 (111–112)       | 42.6 (42.5–42.9) | 35.5 / 38.0         | 94.0 / 100            |
| 16      | 0   | 943 (913–976)       | 395 (368–432)    | 15.0 / 29.6         | 36.9 / 63.7           |
| 16      | 5   | 416 (412–418)       | 160 (149–162)    | 37.2 / 43.1         | 95.4 / 135            |
| 64      | 0   | 1 217 (1 212–1 253) | 357 (352–408)    | 47.6 / 97.4         | 171 / 233             |
| 64      | 5   | 904 (817–904)       | 225 (220–225)    | 66.1 / 98.4         | 278 / 311             |

So, below that overload: through AppInbox the `end` takes 2.5 to 4.2 times as long and saturates at 25 to 42 percent of
the direct rate; the AppInbox ceiling at 16 and 64 callers is the lane's K = 4 on three instances.
At +5 ms the direct latency is its round trips times 5 ms (7 × 5 = 35). The AppInbox 91 to 95 ms is
18 to 19 waits where the trace shows 17 round trips, 16 of them one after another; the remaining
6 to 15 ms is not attributed. So the difference is the round trips and not this machine. In
absolute terms it is about 8 to 10 ms more a message at +0 ms and 56 to 58 ms more at +5 ms, and both
variants keep up at 2, 10 and 50 messages a second. `[read]` A receipt's deadline is the message's
own, else the policy's ACK timeout, whose normalized default for at-least-once is 2 000 ms; what
the consuming apps set was not read.

### What the `end` costs the other mutations on AppInbox

Eight callers send another kind of AppInbox command back to back (a stand-in: one read outside and
one statement inside its transaction, less than a join or a login does), alone and beside the
`end`. Three repetitions; the background's own commands a second and enqueue-to-committed p95.
Each "nothing" row is the baseline its cells ran with, in the same run; the load was 1.0 to 3.6.

| Beside               | +ms | Background commands/s | Background p95 ms | `end`s/s beside it |
| -------------------- | --- | --------------------- | ----------------- | ------------------ |
| nothing (1-caller)   | 0   | 541 (527–544)         | 22.1              |                    |
| 1 caller, direct     | 0   | 524 (430–542)         | 22.1              | 137                |
| 1 caller, AppInbox   | 0   | 550 (461–554)         | 21.7              | 58.4               |
| nothing (64-caller)  | 0   | 541 (540–565)         | 23.0              |                    |
| 64 callers, direct   | 0   | 97.5 (85.7–97.6)      | 125               | 1 091              |
| 64 callers, AppInbox | 0   | 51.9 (47.4–52.1)      | 202               | 384                |
| nothing (1-caller)   | 5   | 98.4 (97.6–100)       | 87.5              |                    |
| 1 caller, direct     | 5   | 98.8 (98.7–99.1)      | 86.4              | 27.4               |
| 1 caller, AppInbox   | 5   | 104 (104–105)         | 85.8              | 12.2               |
| nothing (64-caller)  | 5   | 98.4 (98.4–100)       | 86.8              |                    |
| 64 callers, direct   | 5   | 61.1 (61.0–62.9)      | 183               | 757                |
| 64 callers, AppInbox | 5   | 27.6 (27.6–27.7)      | 310               | 209                |

At one caller, which at +5 ms is 12 `end`s a second and so about the record's own five-publisher
rate, the background is not measurably changed. Under a flood of 64 callers the background slows
with either variant, since they share the database and the pools, and about twice as much with
AppInbox, which also takes the lane's slots: at +5 ms it keeps 28 percent of its rate beside
AppInbox `end`s and 62 percent beside direct ones.

### What this setup can and cannot resolve

- Repeats of the same cell differ by up to 1.33 times in p50 at +0 ms and by at most 1.09 times at
  +5 ms. The AppInbox to direct ratios are 2.5 to 4.2. So the direction and rough size of
  the difference are resolved; a difference under about a third at +0 ms, or a tenth at +5 ms,
  would not be.
- The +0 ms throughputs are bound by this machine's four shared CPUs and are not another
  machine's. The round trips, transactions and rows are the same on any machine.
- Not measured: the real WS server (the harness drives the record and AppInbox directly); a real
  network (the 5 ms is an injected wait); real commands as background; a cluster of machines;
  #1224's `trans_inbox_seq`; an AppInbox `end` whose terminal `WS_OUTBOX` row rides the same
  transaction; a deadline `end` through AppInbox.
- A quiet-machine run needs: a machine with nothing else on it, PostgreSQL 16 with a migrated
  database nothing else is connected to, Node 26 and Bun, and
  `DATABASE_URL=<that database> RECEIPT_END_OUT=<results.jsonl> RECEIPT_END_RUNS=5 npm run perf:alm:receipt-end`
  (about 85 minutes here at five repetitions of every cell, about 50 at the default three;
  `RECEIPT_END_RUNS`, `RECEIPT_END_CELLS` and `RECEIPT_END_DELAYS_MS` narrow it). Ideally PostgreSQL on a second
  machine, so `+0 ms` is a real link.

### The sides that are not performance

`[read]` unless marked.

- **One mutation path.** Moving the `end` leaves the record's `count` (an approved exception) and
  its `open` (decided with the inbound store) written directly, and leaves the `end`s no incoming
  frame starts: the deadline worker's, a server publication's at its dequeue
  (`writeOwnReceiptOpening`), the ACK-window repair's (`planRepairMessage`'s branch for an
  `ack-timeout` request, which only the server's own work row carries), repair work whose plan drops
  a session, a replayed pending admission's, a replayed parked control's, and the server's own
  record of an unsent recipient at a row's dequeue, a claimed send or the dequeuing instance's
  local send of a cluster publication. So the store has two write paths and the head keeps its fence either way (section 5:
  "AppInbox does not remove that").
- **The entries to the `end`, each run.** `[ran]` after the ruling, every entry to
  `ALReceiptRecord.end` was enumerated by code search and run through to a committed `end`, with
  new tests where none existed, on in-memory stores; the last three below also on PostgreSQL. Incoming: a session's ACK; an outside-audience NACK; a receipted
  data frame whose opened head is complete; a re-sent copy that finds the head open and complete;
  and three the first question put to the maintainer did not name and the third, whose answer is in
  force, does, which reach the same
  `acceptAck` -> `endReceipt` through the server's own record of an unsent recipient
  (`writeOutsideAudience`): an incoming NACK or repair control whose repair drops a session,
  a cluster notice, and a socket opening (through the cluster bridge's held send, and
  through the service's own where there is no cluster publisher). Such a record ends a head only when
  a confirmation was counted before it. Two earlier readings by this session were wrong and are
  recorded in the pull request and in D1147: that the ACK-window branch was an incoming path, and
  then that an incoming repair control never ends a head.
- **Idempotency.** A request key of the message makes a second `end` the queue's duplicate, with a
  durable result row. The direct `end` is already idempotent on the head's fence: the loser reads
  `conflict` and writes nothing. `[ran]` both variants ended each message exactly once.
- **Retry.** The gain that is real, and smaller than a first reading. Today an `end` on an
  incoming path that fails is not retried by its caller. Four things then end the receipt: a
  re-sent copy; any later ACK or outside-audience NACK that reads the set complete (a repeated ACK
  counts as complete, so a duplicate is enough); an ACK window that still retries the message,
  whose repair planning ends a head it reads open and complete; and the deadline work. Not
  verified: how often an ACK window still fires for a client's room send whose set is complete. An
  AppInbox command is retried within its 20 attempts. A failed enqueue leaves the same fallbacks.
- **Authorization recheck.** Nothing to recheck: `end(ref)` carries no principal and decides from
  the head and its confirmations, which every attempt of either variant reads again.
- **Cost in code and in the store's requirements.** The record lives in `packages/shared` and
  serves memory, IndexedDB and PostgreSQL through one port (the shape requirement 8 of the
  transport admission path describes; the record is not on that path); AppInbox lives in `packages/shared-server`. An AppInbox `end` needs a port the
  WS server calls, an AppInbox operation family behind it on PostgreSQL and the direct `end` on
  memory, a retention rule for its finished rows, and the record's contract and integration suites
  and pinned costs restated. The prototype reuses the record's computed commit by holding back its
  transaction; the product would need that seam made public.
- **D770 and criterion 8.** D770 is on A3's list ("D770 goes with the receipt record's `end`").
  Criterion 8 needs "every database write on an incoming path ... behind AppInbox or in the registry
  with the maintainer's quoted approval". The `end` now has one (D1147). The `end` was not the last
  such write in this store: the `open` has no ruling of its own, and the confirmation rows a
  cluster notice or a socket opening writes are "Incoming, store stays under review", so the
  receipt record stays `under-review` and criterion 8 cannot be marked on the `end`'s ruling alone. Both
  were ruled on 2026-12-23 (section 13, D1214).

## 13. The receipt record's `open` and the server-made count, measured (2026-12-23)

Two writes of the store `alm-receipt-record` on incoming paths had no ruling: the record's `open`,
and the count that a cluster notice or a socket opening writes. This section holds the evidence and
the question text prepared for each; "The rulings" at its end holds what was asked and answered.
Up to there it is the record as it stood before the answers. Every figure is `[ran]` unless it says
`[read]` or `[derived]`.

**What the record says about the `open` today, and where two documents differ.** The registry says
the `open` has no ruling: on 2026-11-28 the maintainer answered "Decide with the inbound store
(Recommended)", and the inbound store's approval of 2026-11-29 lists its own rows and not this
store's. The 1.0 plan says the `open` "follows question 1's answer unless the maintainer rules
otherwise". Question 1's answer named the transport admission path, and a store is on that path only
while the registry holds it as `approved`, which it does not for this one. So the question below asks
for a ruling and does not lean on that sentence.

**The harness, the machine and the cells are section 12's,** as corrected there (JIT off), on `main`
at `a1f92938`: `RECEIPT_OPERATIONS=open,count npm run perf:alm:receipt-end`, three repetitions,
242 main-set tests and 26 at 200 messages a second, all passed. The 1-minute load was 0.1 to 3.5 in
the main set and up to 5.0 at 200 messages a second. Every repetition wrote each message's row
exactly once. Three things are this section's own:

- In the paced cells the measured `open` is awaited before the message's first ACK is counted. In
  the product an ACK can overtake the head, and an `open` that takes longer lets more of them do so.
  That is not modelled.
- The measured count is the server's `not-sent` record of the last of 14 recipients, made as soon as
  the head is open.
- The prototype runs the record's own `open` or `count` for its reads and its computation, as it does
  for the `end`.

### What each write does today, and through AppInbox

One message with 14 recipients, traced statement by statement. A round trip is a statement, a BEGIN
or a COMMIT.

|                                        | `open`, direct                                                                                                                                                                                    | `open`, AppInbox     | count, direct                                                                                                                                          | count, AppInbox      |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| Round trips                            | 7                                                                                                                                                                                                 | 17                   | 5                                                                                                                                                      | 15                   |
| Transactions                           | 1                                                                                                                                                                                                 | 3                    | 1                                                                                                                                                      | 3                    |
| Statements                             | 2 reads outside the transaction (the head, the work row); inside it the head's insert if absent, which is the first guard, and the `AL_RECEIPT_DEADLINE` insert; then a read of the confirmations | 4 inserts, 2 updates | 1 read outside the transaction (the head and the recipient's row); inside it the confirmation row's insert if absent; then a read of the confirmations | 3 inserts, 2 updates |
| Rows it leaves beyond the record's own | none                                                                                                                                                                                              | 2, kept one day      | none                                                                                                                                                   | 2, kept one day      |

### The `open`: latency and throughput

Paced, the `open` alone, decided-to-committed, ms; median of three repetitions with the lowest and
highest in brackets:

| Messages/s | +ms | direct p50       | direct p95       | AppInbox p50     | AppInbox p95     | AppInbox enqueue returns, p50 | Both keep up |
| ---------- | --- | ---------------- | ---------------- | ---------------- | ---------------- | ----------------------------- | ------------ |
| 2          | 0   | 5.0 (4.9–5.6)    | 9.1 (7.9–10.6)   | 15.3 (15.3–16.8) | 21.2 (19.8–24.4) | 3.7                           | yes          |
| 2          | 5   | 42.6 (42.5–43.3) | 45.3 (44.7–45.9) | 101 (101–101)    | 107 (105–107)    | 19.7                          | yes          |
| 10         | 0   | 3.4 (3.2–3.5)    | 5.0 (4.8–5.1)    | 13.2 (13.1–13.2) | 16.3 (16.3–16.7) | 2.5                           | yes          |
| 10         | 5   | 40.6 (40.4–40.6) | 43.0 (43.0–43.5) | 96.2 (94.8–96.3) | 102 (99.1–103)   | 18.1                          | yes          |
| 50         | 0   | 3.7 (3.4–4.1)    | 8.0 (7.5–29.6)   | 14.3 (12.7–14.4) | 36.1 (29.5–60.0) | 2.4                           | yes          |
| 50         | 5   | 42.0 (41.7–42.3) | 47.9 (47.0–50.1) | 94.3 (92.6–99.1) | 120 (116–133)    | 19.7                          | yes          |
| 200        | 0   | 3.9 s            | 10.8 s           | 11.5 s           | 19.1 s           | 45.4                          | **neither**  |
| 200        | 5   | 9.5 s            | 20.8 s           | 22.1 s           | 38.8 s           | 82.8                          | **neither**  |

Back to back:

| Callers | +ms | direct opens/s      | AppInbox opens/s | direct p50 / p95 ms | AppInbox p50 / p95 ms |
| ------- | --- | ------------------- | ---------------- | ------------------- | --------------------- |
| 1       | 0   | 311 (306–327)       | 86.0 (83.3–91.3) | 3.0 / 4.2           | 11.7 / 15.0           |
| 1       | 5   | 23.6 (23.6–23.8)    | 10.0 (10.0–10.1) | 42.0 / 43.3         | 99.8 / 104            |
| 4       | 0   | 1 080 (1 020–1 274) | 264 (260–279)    | 3.0 / 6.7           | 13.9 / 24.2           |
| 4       | 5   | 97.1 (97.0–97.7)    | 39.6 (39.5–39.7) | 40.9 / 43.3         | 101 / 107             |
| 16      | 0   | 1 229 (1 104–1 289) | 322 (313–380)    | 10.9 / 27.3         | 47.7 / 69.3           |
| 16      | 5   | 370 (361–373)       | 138 (134–141)    | 41.7 / 48.0         | 107 / 172             |
| 64      | 0   | 1 602 (1 528–1 604) | 417 (399–444)    | 34.6 / 80.2         | 149 / 189             |
| 64      | 5   | 982 (961–982)       | 205 (204–205)    | 60.2 / 89.0         | 306 / 328             |

Through AppInbox the `open` takes 2.2 to 5.1 times as long and saturates at 21 to 42 percent of the
direct rate. That is about 10 ms more a message at +0 ms and 52 to 58 ms more at +5 ms. Both keep up
at 2, 10 and 50 messages a second and neither at 200. The upper end is the 64-caller cell; paced at up to 50 messages a second it is 2.2 to 3.9 times.

Beside eight callers of another AppInbox command:

| Beside               | +ms | Background commands/s | Background p95 ms | `open`s/s beside it |
| -------------------- | --- | --------------------- | ----------------- | ------------------- |
| nothing (1-caller)   | 0   | 516 (512–573)         | 22.8              |                     |
| 1 caller, direct     | 0   | 539 (473–542)         | 22.0              | 125                 |
| 1 caller, AppInbox   | 0   | 522 (444–536)         | 22.7              | 52.2                |
| nothing (64-caller)  | 0   | 534 (504–536)         | 23.4              |                     |
| 64 callers, direct   | 0   | 117 (106–135)         | 102               | 1 171               |
| 64 callers, AppInbox | 0   | 53.5 (48.1–56.8)      | 196               | 394                 |
| nothing (1-caller)   | 5   | 99.2 (98.4–99.2)      | 87.0              |                     |
| 1 caller, direct     | 5   | 98.8 (98.6–99.7)      | 86.8              | 24.1                |
| 1 caller, AppInbox   | 5   | 104 (103–105)         | 86.8              | 11.3                |
| nothing (64-caller)  | 5   | 98.4 (97.6–100.0)     | 87.2              |                     |
| 64 callers, direct   | 5   | 75.6 (71.4–76.0)      | 146               | 840                 |
| 64 callers, AppInbox | 5   | 25.6 (25.1–26.0)      | 343               | 188                 |

### The server-made count: latency and throughput

Paced, the count alone:

| Messages/s | +ms | direct p50       | direct p95       | AppInbox p50     | AppInbox p95     | AppInbox enqueue returns, p50 | Both keep up |
| ---------- | --- | ---------------- | ---------------- | ---------------- | ---------------- | ----------------------------- | ------------ |
| 2          | 0   | 3.1 (3.0–3.4)    | 4.3 (4.0–5.6)    | 11.8 (11.1–12.9) | 15.2 (14.6–16.2) | 2.7                           | yes          |
| 2          | 5   | 30.1 (29.8–30.4) | 32.4 (31.8–32.8) | 85.3 (84.8–85.4) | 93.1 (91.5–93.4) | 18.6                          | yes          |
| 10         | 0   | 2.6 (2.5–2.7)    | 3.8 (3.6–3.9)    | 11.2 (10.8–11.6) | 14.3 (13.4–14.7) | 2.2                           | yes          |
| 10         | 5   | 29.1 (29.1–29.3) | 31.2 (30.9–31.2) | 85.1 (83.8–85.4) | 89.9 (87.2–90.6) | 18.3                          | yes          |
| 50         | 0   | 2.5 (2.3–2.6)    | 4.5 (4.4–5.6)    | 12.3 (12.1–14.0) | 31.1 (21.6–59.2) | 2.1                           | yes          |
| 50         | 5   | 30.5 (29.9–30.7) | 35.7 (33.4–37.3) | 86.2 (85.1–91.5) | 119 (104–152)    | 19.6                          | yes          |
| 200        | 0   | 5.0 s            | 7.5 s            | 23.1 s           | 27.7 s           | 1 826                         | **neither**  |
| 200        | 5   | 13.5 s           | 18.2 s           | 38.7 s           | 44.3 s           | 4 585                         | **neither**  |

Back to back:

| Callers | +ms | direct counts/s     | AppInbox counts/s | direct p50 / p95 ms | AppInbox p50 / p95 ms |
| ------- | --- | ------------------- | ----------------- | ------------------- | --------------------- |
| 1       | 0   | 358 (345–377)       | 98.1 (90.8–98.4)  | 2.5 / 3.9           | 10.0 / 14.3           |
| 1       | 5   | 33.0 (32.9–33.1)    | 11.5 (11.3–11.5)  | 30.1 / 31.4         | 87.2 / 90.8           |
| 4       | 0   | 1 176 (1 175–1 221) | 274 (273–284)     | 3.0 / 5.4           | 13.6 / 22.0           |
| 4       | 5   | 135 (134–135)       | 45.2 (44.3–45.4)  | 29.4 / 31.5         | 88.6 / 94.5           |
| 16      | 0   | 1 370 (1 191–1 666) | 434 (361–437)     | 10.3 / 24.8         | 35.7 / 55.6           |
| 16      | 5   | 511 (507–515)       | 172 (169–175)     | 29.9 / 35.6         | 91.1 / 119            |
| 64      | 0   | 1 712 (1 579–1 921) | 487 (423–501)     | 33.7 / 65.5         | 125 / 169             |
| 64      | 5   | 1 207 (1 187–1 299) | 252 (250–252)     | 49.0 / 75.2         | 248 / 276             |

Through AppInbox the count takes 2.8 to 5.0 times as long and saturates at 21 to 35 percent of the
direct rate: about 9 to 10 ms more a count at +0 ms and 55 to 56 ms more at +5 ms. Both keep up
at 2, 10 and 50 messages a second and neither at 200. The upper ends are the 64-caller cell at +5 ms and the 50-a-second one at +0 ms.

Beside eight callers of another AppInbox command:

| Beside               | +ms | Background commands/s | Background p95 ms | `count`s/s beside it |
| -------------------- | --- | --------------------- | ----------------- | -------------------- |
| nothing (1-caller)   | 0   | 581 (534–584)         | 21.6              |                      |
| 1 caller, direct     | 0   | 532 (526–576)         | 22.2              | 148                  |
| 1 caller, AppInbox   | 0   | 507 (468–518)         | 24.0              | 54.2                 |
| nothing (64-caller)  | 0   | 564 (528–572)         | 21.2              |                      |
| 64 callers, direct   | 0   | 111 (97.3–112)        | 131               | 1 544                |
| 64 callers, AppInbox | 0   | 55.8 (54.3–67.8)      | 194               | 417                  |
| nothing (1-caller)   | 5   | 98.4 (98.4–99.2)      | 86.6              |                      |
| 1 caller, direct     | 5   | 99.6 (98.6–99.9)      | 85.9              | 32.6                 |
| 1 caller, AppInbox   | 5   | 101 (101–103)         | 86.2              | 12.5                 |
| nothing (64-caller)  | 5   | 97.6 (96.8–97.6)      | 87.3              |                      |
| 64 callers, direct   | 5   | 65.4 (64.1–71.7)      | 169               | 1 017                |
| 64 callers, AppInbox | 5   | 29.7 (29.5–29.7)      | 303               | 225                  |

For both writes, one caller does not measurably slow the background, and a flood of 64 callers slows
it either way, about twice as much or more through AppInbox.

**What the setup resolves.** Repetitions of one cell differ by up to 1.28 times in p50 for the
`open` and 1.47 for the count at +0 ms, and by at most 1.08 at +5 ms. In every paced cell up to 50
messages a second and every closed cell the slowest direct repetition is faster than the fastest
AppInbox one, by 2.2 times at the least. The +0 ms rates are this machine's. How often the server
makes such a count in production was not measured: it is written once per recipient the server did
not send to, not once per message.

### The incoming entries to the `open`, each run

`[ran]`, all into `WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt` -> `openReceipt` ->
`ALReceiptRecord.open`:

1. A receipted data frame, after its admission has committed (`admitAuthorizedMessage` ->
   `openAdmittedReceipt`): in memory and on PostgreSQL. A client unicast that names no room takes the
   same route and ran on both too.
2. A copy the sender sent again, refused as a duplicate by its own deduplication row, whose head is
   missing (`answerCopy`): in memory and on PostgreSQL, there as the admitting instance lost between
   its admission and its `open`.

Not incoming, started by a queue row, `[ran]`: a server publication at its dequeue
(`openOwnReceipt`), the ACK-window repair of one, and a replayed pending admission.

`[read]` **What a failed `open` costs today.** The `open` is a transaction of its own, after the
admission's. An `open` that rejects, or an instance lost between the two, leaves an admitted message
with no head: no terminal receipt can be made, and nothing counts it (the rejection reaches the
console). The sender gets no `admitted` answer, so its runtime sends the message again up to three times, 2 seconds
apart, the first after 2 seconds (the at-least-once defaults), and that copy is entry 2. It repairs the `open`
only when the admission's row committed, the message names its own deadline within the window and it is
younger than the window. The browser's message sender names one by
default: 30 seconds for a lane send and for the channel purposes that ask for a receipt
(`packages/shared-web/browser/messages/browser-rallar-message-sender.ts`,
`DEFAULT_MESSAGE_TTL_MS`, and
`packages/shared/al-contracts/resolve-al-channel-send-defaults.ts`, `AL_CHANNEL_SEND_DEFAULTS`). So the usual lost `open` is repaired by the first resend. It is never repaired
for a message with no deadline, with one that ends before the first resend or beyond the 30-minute
window, or when every resend's `open` fails too.

AppInbox would retry an `open` that fails after its enqueue, whatever the message names. It would not
close the gap between the admission's commit and the enqueue unless the enqueue joined the
admission's transaction, which was not built or measured. An AppInbox `open` would also delay the
origin's `admitted` answer, which is written after the head, by the figures above.

### The incoming entries to the server-made count, each run

`[ran]`, all into `WsQueueBoxServerTrackOrder.writeOutsideAudience` ->
`WsQueueBoxServerReceiptAggregation.acceptControlMessage` -> `acceptAck` -> `writeConfirmation` ->
`ALReceiptRecord.count`:

1. A cluster notice: another instance's outbox notice reaches this one, whose local send skips a
   recipient (`QueueBoxPubSubBridge` -> `WsQueueBoxServerService.writeOutsideAudience`): in memory
   and on PostgreSQL.
2. A socket opening, by two routes: the cluster bridge's held send, on PostgreSQL; and
   `WsQueueBoxServerService.sendHeldRow` in an instance with no cluster publisher, in memory and on
   PostgreSQL.

`[read]` When the head is absent, both would take `ALReceiptRecord.countAhead`, which writes the same
row; no test ran that branch from either entry. A count that rejects on a cluster notice reaches the
bridge's failure path, which puts the `WS_OUTBOX` row back for a retry. On a socket opening a rejection is only logged (`packages/shared/websocket/held-send-chain.ts`)
and nothing retries it. A count that answers `conflict` is counted as a dropped count, as on the
approved paths, and is not retried; one that rejects is not counted on any path. Unless a later count writes that recipient, the receipt can end `timed-out` without it. AppInbox would retry both after the enqueue.

`[ran]` This is the row the approved exception `alm-receipt-record/confirmation-row` covers, written
by the same function with the same guard and the same 5 round trips, which a PostgreSQL test pins.
The exception's `excludedPaths` names these two entries as not covered. On 2026-11-28 the maintainer
extended that exception to the server's `not-sent` record on an incoming NACK or repair control.

### Two questions, asked at one sitting

They are two questions and not one: the rows, the entries and the costs differ, and either can be
answered without the other. They are best put together because the answers meet:

- The approved exception for the `end` (D1147) ends "if the record's count or its open moves behind
  AppInbox". An AppInbox answer to either question therefore reopens the `end`'s.
- One AppInbox answer and one exception leave the store with two write paths on its incoming entries.
- Criterion 8's clause ("behind AppInbox or in the registry with the maintainer's quoted approval")
  needs both.

`[read]` With both answered, every incoming write the registry lists for this store has a ruling of
its own. The store's state stays `under-review` until the maintainer rules on the store, and neither
question asks for that. Whether the clause needs the store's state to move as well is for the plan's
owner to put.

**Question 1, the `open`.**

> The receipt record's `open`. This writes outside AppInbox; it departs from "AppInbox is mandatory
> for every incoming database mutation". Rows, for each admitted message that asks for a receipt and
> has recipients: its head row in `runtime_state_store` (inserted only if absent) and one
> `AL_RECEIPT_DEADLINE` work row in `resource_inbox`. `ALReceiptRecord.open` writes both in one
> transaction that `PSqlAdmissionWorkBackend.write` opens, after the message's admission has
> committed. Two incoming entries reach it, each run by a test in memory and on PostgreSQL: (1) a
> WebSocket data frame that asks for a receipt; (2) a copy of it sent again, which finds no head. The
> write exists today. The store `alm-receipt-record` is under review; on 2026-11-28 you answered
> "Decide with the inbound store (Recommended)", and the inbound store's approval does not name this
> write. What AppInbox would cost instead, measured on a shared 4-CPU container: 17 round trips
> against 7, three transactions against one, 2.2 to 5.1 times the latency (about +10 ms a message
> locally, 52 to 58 ms at 5 ms a round trip), 21 to 42 % of the saturation rate, and two more rows
> kept a day per message. Both keep up at 2, 10 and 50 messages a second, and with one caller other
> AppInbox commands were not measurably slowed. What it would gain: a failed `open` is retried. Today
> the sender's own resend usually repairs one, since the browser's sends name a deadline by default (30
> seconds). It does not for a message with no deadline, with one shorter than the 2-second wait before
> the first resend or beyond 30 minutes, or if every resend fails too; then the receipt is lost, and
> nothing counts it. Which do you choose?

- "Written exception, both entries (Recommended)": "The direct `open` stays, as an exception under the
  under-review store that lists the two entries. Conditions, built test first after your answer: a
  failed `open` is counted like a failed `end`; a PostgreSQL test pins one transaction and 7 round
  trips; it ends if the write widens. An `open` no resend repairs stays lost, but
  the failure is counted, except when the instance itself is lost."
- "Move the open behind AppInbox": "The `open` on both incoming entries becomes an AppInbox command,
  at the cost measured above. A product change in a pull request of its own, built test first. It
  delays the sender's `admitted` answer, and it triggers the end of the exception you approved for the
  `end` (D1147), which would be asked again. An instance lost between the admission and the enqueue
  still loses the `open`."

Why the exception is recommended: the `open` runs once for every message that asks for a receipt, so
its cost falls on every one of them, and the gain is a retry of a failure the sender's resend usually repairs
already and whose rate nobody knows.
Counting the failure makes that rate visible, and a rate that is not negligible is a reason to ask
again.

**Question 2, the server-made count.**

> The receipt record's count, when a cluster notice or a socket opening writes it. This writes
> outside AppInbox; it departs from "AppInbox is mandatory for every incoming database mutation".
> Rows: one confirmation row in `runtime_state_store` for each recipient the server did not send to
> (inserted only if absent). `ALReceiptRecord.count` writes it in one transaction that
> `PSqlAdmissionWorkBackend.write` opens. Two incoming entries, each run by a test in memory and on
> PostgreSQL: (1) a notice from another server instance, whose local send skips a recipient; (2) a
> socket opening, for which a held row is sent and skips a recipient. The write exists today. It is
> the same row and the same function as the exception you approved for a session's ACK and the server's
> own not-sent record; you ruled these two entries incoming on 2026-11-29 and left them with the
> store, `alm-receipt-record`, under review. What AppInbox would cost instead, measured on a shared
> 4-CPU container: 15 round trips against 5, three transactions against one, 2.8 to 5.0 times the
> latency (about +9 ms a count locally, 55 to 56 ms at 5 ms a round trip), 21 to 35 % of the
> saturation rate, and two more rows kept a day per count. Both keep up at 2, 10 and 50 messages a
> second, and with one caller other AppInbox commands were not measurably slowed. What it would gain:
> a count that fails or loses its commit is retried. Today only a failed one on a cluster notice is,
> with the notice's row. Any other is not retried, and unless a later count writes that recipient, the
> receipt can end timed out without it.
> Which do you choose?

- "Add both entries to the written exception (Recommended)": "The approved exception for the
  confirmation row lists these two entries as well, under its existing conditions, with its 5 round
  trips pinned by a test, and one new condition, built test first: a count that fails is counted, as
  one that loses its commit already is. It keeps that exception's ends: if the write widens, if a
  receipt fails because of a lost count, or when ALM is feature-complete. Not verified: a count that
  arrives before the receipt's head, from these two entries, was only read in the code."
- "Move these two counts behind AppInbox": "The count on these two entries becomes an AppInbox
  command, at the cost measured above; a session's ACK keeps the direct write, so the same row has two
  write paths. A product change in a pull request of its own, built test first. It triggers the end of
  the exception you approved for the `end` (D1147), which would be asked again."

Why the exception is recommended: the row, the guard and the function are the ones already approved,
and moving only these two entries would give one row two write paths. The cost weighs less here than
for the `open`, since the write is made only for a recipient the server did not send to.

### The rulings (2026-12-23, D1214)

The coordinating session put both questions to the maintainer on two cards, shorter than the texts
above; the cards' words, every option and the answers stand in the registry, in
`alm-receipt-record/open-head` and in the ruling "Cluster notice and socket opening
(D1214)" of `alm-receipt-record/confirmation-row`.
Question 1: "Allow it as an exception (Recommended)". Question 2: "Add both to the exception
(Recommended)". Both writes write outside AppInbox and stay as they were: no row, path or statement
was added.

The conditions, built test first on `main` at `d17f12d`, all `[ran]`:

- A failed `open` and a failed count are counted in the WS server's memory, as `failedOpens` and
  `failedCounts` of `almReceipts.losses`, beside `failedEnds`. Eight tests were red for want of the
  counts alone before the counting was wired.
- PostgreSQL tests pin the `open` at one transaction and 7 round trips, and the server's `not-sent`
  count at one transaction and 5. A third shows that an `open` that loses to another, or finds a
  head, writes nothing.
- What the second question called not verified, a count that arrives before the receipt is opened, ran
  on PostgreSQL. Written while the `open` is uncommitted, the record a cluster notice makes, and the
  one a socket opening makes by each of its two routes, is written ahead and the opened receipt
  reads it: three tests, each through its own path. The other order ran on the record alone, not
  through the paths: a `not-sent` record written ahead that commits after the `open` finds the head
  and is counted in it. No count was lost in either. With the ahead write switched off, the three
  path tests fail, so they would show a loss.

Neither answer rules on the store, which stayed `under-review` until section 14's ruling the same
day.

## 14. The receipt record's own state (2026-12-23, D1232)

With each write on an incoming path ruled, the store `alm-receipt-record` itself still had no ruling.
Measured against the path's requirements on `main` at `848efa54a`:

- `[ran]` The path's contract test, with the store added: its five cases pass in memory and on
  PostgreSQL. The PostgreSQL receipt suites passed beside it, 60 tests.
- `[read]` Requirements 1 to 3 and 5 to 7 hold. The fourth holds at the backend; the record's `count`
  re-reads after a lost write and answers `repeated` when it finds a row. That hides one real loss:
  the server's `not-sent` record that loses to an ACK written ahead by a recipient it never sent,
  which it would otherwise have replaced. No counter shows it. It is older than this ruling and was
  shown on PostgreSQL; no path of this repository's server was found that reaches it. The receipt
  ends `timed-out` either way, and only its outside-audience list lacks the recipient. It is not
  fixed; `plans/backlog.md` keeps the case. The eighth asks for one implementation behind the one port: the
  record has one, built on memory and PostgreSQL. Nothing builds it on IndexedDB, since no browser
  runs it, and it was not run there.
- `[read]` The path's list of what it may carry did not name a receipt's head and confirmation rows.
- `[read]` A lost count is neither retried nor parked, unlike a lost write of the other two stores
  (question 3 states it as a limit).

What AppInbox would cost for each write is measured in sections 12 and 13; moving all three together
was not measured.

The coordinating session asked the maintainer two questions on two cards; their words, every option
and the answers stand in the registry, in the store's `review` and in the ruling "The end at
feature-complete (D1232)" of `alm-receipt-record/confirmation-row`. The store's state: "Approve it, second path (Recommended)".
The end of the count's exception at ALM's feature-complete: "Remove that end (Recommended)". The
store writes what it wrote before: no row, path or statement changed.
