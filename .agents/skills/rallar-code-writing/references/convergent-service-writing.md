# Convergent Service Writing

Read this reference for authoritative database or realtime service mutations.
It is the canonical implementation doctrine for those services. Specialist
skills add domain facts; they do not replace or restate this contract.

## Contents

- [Human-readable service shape](#human-readable-service-shape)
- [Transaction and retry ownership](#transaction-and-retry-ownership)
- [Writes outside AppInbox](#writes-outside-appinbox)
- [The transport admission path](#the-transport-admission-path)
- [Specialized ResourceInbox transaction ownership](#specialized-resourceinbox-transaction-ownership)
- [Optimistic persistence](#optimistic-persistence)
- [Permissive convergence](#permissive-convergence)
- [Protocol and timing traceability](#protocol-and-timing-traceability)
- [IDE causal-navigation mutation probe](#ide-causal-navigation-mutation-probe)
- [Verification](#verification)

## Human-readable service shape

Use a functional core with an explicitly owned stateful shell:

- parsing, authorization policy, computation, validation, reconciliation, and
  candidate construction are data-in/data-out functions;
- repositories, transactions, clocks, randomness, transports, caches, and
  subscriptions stay in narrow side-effect adapters;
- state belongs in an object only when that object clearly owns its lifecycle;
- a service owns one coherent business capability, one ownership boundary, and
  one reason to change.

Capability cohesion is judged by responsibility, not method count. Several
methods that own one transaction phase may form one narrow capability; several
unrelated methods do not become cohesive merely because the count is small.

Keep the control flow visible as the exact direct sequence
`read -> compute -> validate -> write(transaction, computed)`. `read` performs
the required repository reads. The `compute` and `validate` phases are pure
under the authoritative repository code standard; `compute` returns the
persistence-ready value and no later preparation phase transforms it. Computed
persistence data is not called a plan. Apply the transaction-write purity and
database-result refinement rules from the authoritative repository code
standard. The stateful shell records timing around each direct phase and around
the AppInbox transaction separately. Do not hide decisions behind manager,
coordinator, or pass-through helper chains.

Model the domain decision separately from the conditional write outcome:

- a decision is `apply`, `no-op`, or `reject`;
- an attempted write is `written` or `conflict`;
- `reject` is a typed domain result, not an exception;
- `conflict` returns to the retry owner for a complete new attempt.

This vocabulary keeps permissive convergence precise. It does not mean errors
are swallowed or invalid input is accepted.

## Transaction and retry ownership

AppInbox is mandatory for incoming database mutations, including every HTTP
and WebSocket client, group, topology, authentication/session/ticket, CRDT
append/admin, and mutating administration path. A synchronous result wait never
falls back to a direct service mutation. The only other path is the transport
admission path: an ALM transport store that
`docs/app-inbox-direct-write-registry.md` holds as `approved`, under the
requirements of "The transport admission path" below.

AppInbox owns the transaction and retry boundary through QueueBox redelivery,
not through a loop around the handler. One queue delivery performs one mutation
attempt. A conflict exits that attempt; queue redelivery starts again from
`read`, then recomputes and revalidates authorization, policy, capacity,
lifecycle, invariants, and the complete candidate. The service write receives
the transaction and never opens, commits, replaces, or retries one. Retrying
only a stale final write is incorrect.

One transaction carries one command, with one exception (D1528). Players who join
one room together are let in up to 16 at a time. The running join reads the
waiting joins of its room that its server has claimed, each for its own caller,
computes them in order on one reading of the room, and its transaction writes
them one after another and finishes each row with its own result. Only a join
that lets its caller in is taken along. One that is refused, repeated or cannot
be read is answered by its own attempt, and so is every join of a transaction
that failed for any reason but a lost compare-and-set. No other command shares a
transaction; a new exception needs the maintainer's approval.

The write callback obeys the closed database-result grammar in the authoritative
repository code standard. A redelivered attempt repeats the whole
`read -> compute -> validate -> write(transaction, computed)` sequence with
fresh data.

## Writes outside AppInbox

A database write on an incoming path that does not pass through AppInbox is
never implied. An incoming path is an HTTP request, a WebSocket frame, or a
peer message that leads to a write. A database write includes a transport's
own rows: deduplication, ordering, receipt, work, and outbox rows.

This rule is about a server's database. A row a browser writes in its own
IndexedDB is one session's local record and is outside it; the code standard's
transaction policy governs it. Store code that both a browser and a server run
is inside the rule wherever a change alters what the server writes to its
database.

A PostgreSQL `NOTIFY` that writes no row is not a database write under this
rule, on an incoming path or any other, and needs no approval under it (D1153).
A statement that writes a row and notifies is a database write for its row.
`npm run check:direct-writes` does not see a `NOTIFY`. The paths that send one,
all through the notification port in
`apps/api-v1/src/db/api-v1-database-lifecycle.ts`, are:

- incoming when it follows a client's message, by the topic's own fan-out, a
  proxy rule or a topic handler; not incoming when it is a live resend that fell
  due or a publication the server application starts itself: a live WebSocket
  publication (`publish-rallar-server-live-ws-notice.ts`);
- incoming: the claim of a WebSocket connect whose session another API process
  still holds, sent after the connect's AppInbox commit; not incoming when an
  unanswered claim is repeated (`session-route-handover.ts`, D1149);
- not incoming: the release a process answers a claim with once it has closed
  the older socket (`session-route-handover.ts`, D1149);
- not incoming: the cluster notice of an outbox row a worker sends
  (`queue-box-pub-sub-bridge.ts`);
- not incoming: the AppInbox completion notice
  (`app-inbox-completion-notice.ts`).

A change that adds a path adds it to this list.

A plan, decision record, question, or pull request that adds, moves, or widens
such a write:

- says "This writes outside AppInbox" as its own statement, never folded into
  a larger design;
- quotes the rule it departs from: "AppInbox is mandatory for incoming
  database mutations";
- lists every row written, the incoming path that writes it, the transaction
  that holds the write, and its first conditional guard;
- states what AppInbox would cost instead from a measurement, or says "not
  measured";
- records the question put to the maintainer word for word, with every option
  and the recommended one, and the answer word for word.

Code for the write follows only after the maintainer has answered that
question by approving the write. "As an existing store already does" is a
description, never a reason and never an approval. An approval covers the one
write its question named and no other. An answer given before 2026-11-27 was
not asked under this section and is not an approval.

`docs/app-inbox-direct-write-registry.md` records the direct-write surfaces
that `npm run check:direct-writes` computes from the source, and the check
fails when the two differ. The check does not see every direct write
(`scripts/direct-write-check/README.md` lists what it misses), so a passing
check is not evidence that a change writes nothing outside AppInbox. An entry
is not an approval or a precedent. An exception the registry holds under a
store records the maintainer's approval of one row and the write that produces
it, under its conditions, and is no precedent for any other write. A store
marked `under-review` stays under review: the maintainer has not ruled on the
store, and its exceptions and the single writes the registry quotes as approved
under its review cover only the row families they name.

## The transport admission path

The transport admission path is the one mutation path besides AppInbox. The
maintainer named it on 2026-11-29, answering question 1 of
`plans/active/app-inbox-direct-writes-review.md` with "(d) Keep them, as a
named second mutation path in the doctrine with written requirements, a
registry, a contract test and a guard". The registry records that question and
its answer word for word. A store is on the path only while
`docs/app-inbox-direct-write-registry.md` holds it as `approved`, and only for
the rows, incoming paths and writes its entry lists. Being on the path is not a
precedent for any other store or write.

**What it may carry.** Only the ALM transport's own rows on the WS server: a
message's deduplication identity, ordering position, buffered and delivered
slots, retransmission and pending-acknowledgement state, its receipt's head and
confirmation rows (D1232), its work rows, and the `WS_OUTBOX` rows its
admissions produce. They are written in a store built on
the `ALAdmissionWorkBackend` port by a construction the registry names in
`wiringModules`, through the backend's `write` or its work queue.

**What it may not carry.** Client, group, topology, authentication, session,
ticket, CRDT, app-data or any other domain state. A WebSocket command that
mutates domain state reaches AppInbox from the store's work row: the path
carries the frame, never the mutation. A new store, namespace, construction or
row family, a new caller of a store's `write` or work queue, and a new incoming
path into a store are new writes. Each is asked first, under "Writes outside
AppInbox", and joins the path only with the maintainer's approval of that write.

**Requirements.** Every store on the path meets all of these:

1. The control flow stays visible as `read -> compute -> validate -> write`, and
   `compute` and `validate` are pure.
2. Reads run before the write transaction opens; the transaction executes only
   the statements computed before it.
3. Every state row written through `write` is a conditional write: insert if
   absent, update or delete if the revision matches. Fences are written first,
   in key order. A key that is only read is not fenced on PostgreSQL (D138).
4. A conditional write that loses rolls the whole commit back. Inside the
   backend it is `ALAdmissionBackendConflictError`; at the store boundary it is
   the typed value `conflict`. It never reaches a caller as another exception
   and never as a success.
5. A work row written alone, through `ALWorkQueuePort.retainIfAbsent`, is one
   insert-if-absent.
6. A row that does not decode fails closed with `ALAdmissionCorruptionError`.
7. Work rows ride the queue's 20 attempts. The only lock is the dequeue
   commit's hold on claimed rows that "Row locks" in
   `packages/shared-server/docs/persistence-and-replay.md` records.
8. One store implementation serves memory, IndexedDB and PostgreSQL through the
   one port. The receipt record is built on memory and PostgreSQL only: no
   browser runs it.

**How it differs from AppInbox.** The store's backend opens its own
transaction, and its work queue opens its own; no service write receives a
transaction. That is what makes it a second path.

One more difference is ruled. An admission's `AL_INBOUND` work row comes
before the `WS_OUTBOX` row the router writes at dispatch, in a later
transaction: the maintainer answered question 6 of the review on 2026-11-29
with "Keep two steps (Recommended)", because the final outbox row depends on
dispatch-time authority, application handlers, proxy rules and the fan-out
choice that the admission's transaction does not hold
(`packages/shared/services/ws-queue-box-server/README.md`, "Two steps before a
final outbox row"). The same day's ruling on the terminal receipt, also "Keep two
steps (Recommended)", keeps the receipt record's `AL_RECEIPT_ENDED` work row
before the terminal receipt's `WS_OUTBOX` row: the record and the outbound store
are two backends, each with its own transaction
(`packages/shared/alm/receipt-record/README.md`, "The terminal receipt: two
steps"). The two rulings keep these two shapes; they allow no other
intermediate row.

Four more differences are ruled, each by the maintainer's answer on 2026-11-29
to a question of the review, and each is a requirement of the path:

- **In-call retries.** A lost write is tried at most three times in one call;
  after the third, it goes to the parked-work row. Question 4: "Option 1".
- **One authorization per arrival.** An arrival is authorized once, at the
  socket, for all of its in-call attempts. This ends if a retry can outlive the
  call. Question 7: "One check per call (Recommended)". A parked control's
  replay outlives the call, so each replay reads the outbound repair authority,
  or the inbound receiver's audience checks, again; the socket's own checks
  stay with the arrival (R1b, ruled 2026-11-29).
- **Insert-if-absent final rows.** A final outbox row and a work row written
  alone are inserted only if absent; an existing row answers a duplicate as a
  value, and a repeat writes nothing new. This ends if a key can carry
  different content. Question 8: "Allow insert-if-absent (Recommended)". The
  parked control's key carries one content: a control of other content under
  it is refused with an `identity-conflict` NACK and writes nothing (R1b).
- **Results from stored rows.** A store returns its result in memory and keeps
  no durable result row; a repeat is answered from the stored rows and reads
  the same answer. This ends if a repeat cannot be answered from stored rows.
  Question 9: "Allow in-memory results (Recommended)".

A store keeps each of these only where it exists today and adds none. The
outbound peer control's in-call attempts are the one addition, ruled with R1b
on 2026-11-29 ("F1 and F2 (Recommended)"). Each answer binds every store on
the path.

The receipt record alone departs in one more way, and it is no requirement of
the path: a `count` that loses its write is not tried again and leaves no work
row, parked or other. It is a stated limit, by the maintainer's answer of
2026-11-28 to question 3, "State it as a limit, always count it (Recommended)".

**What is incoming.** A notice from another server instance is a peer message,
and a socket opening is an incoming path: the maintainer answered question 10
of the review on 2026-11-29 with "Both are incoming". The writes they enter
(the outside-audience confirmations, the `WS_OUTBOX` retry rewrite, the
topology replay cursor and the awaited session's confirmations) are writes on
an incoming path, and the ruling joins them to the second write path. Each is
on this path only as its store's registry entry lists it.

**Exceptions.** An exception the registry holds under an approved store adds
conditions and end triggers to that one row on top of these requirements. It
never relaxes them.

**Contract test and guard.**
`packages/tests/shared/alm/transport-admission-path/transport-admission-path-contract.ts`
pins requirements 3 to 6 at each store's backend boundary, on memory and on
PostgreSQL. Its list of store ids must equal the stores the registry approves,
so a store joins the path only with a contract run. `npm run check:direct-writes`
is the guard. It fails on a new construction of the PostgreSQL backend, a new
call of a backend's `write`, a new caller of a queue write or of a write method
`ALWorkQueuePort` declares, and a registered surface whose count, statements or
methods moved. `scripts/direct-write-check/README.md` lists what it does not
see, among them a new caller higher in the call chain, so a passing check is not
evidence that a change stays on the path.

**Verification.** The trace in "Verification" starts at a concrete AppInbox
registration, and a store on this path has none. Each store's README carries
the navigation and the costs its tests pin instead.

## Specialized ResourceInbox transaction ownership

Policy follows the resolved transaction opener and owner, not a source path.
AppInbox and domain-owned transactions use `strict-domain-write`, including
when their callback invokes a ResourceInbox repository. Calling ResourceInbox
code from an AppInbox or domain-owned transaction does not transfer the
specialized policy.

The authoritative repository code standard exclusively owns browser IndexedDB
transaction and current-schema policy; apply that policy without a
service-specific variation here.

Use `specialized-resource-inbox` only when type and API resolution prove an
exact PostgreSQL ResourceInbox, Results, or QueueBox transaction owner. These
transactions implement atomic middleware reservation, deduplication, result,
replacement, and queue coordination semantics in SQL. The owner may bind SQL
parameters, execute those statements, compare or normalize rows returned by the
current statement, and transform only those returned rows when the operation is
bounded by an explicit one-row result or caller-supplied batch limit. Unlike
`strict-domain-write`, `transaction.precomputable-work` does not apply to this
exact middleware work because its decision and rollback semantics exist only in
the specialized transaction.

Outside the exact winner-materializer allowance below, the specialized policy
prohibits ordinary domain mutation logic, transformations of caller-provided
domain values, external effects, timers, polling, processing rows without an
explicit bound, arbitrary operation callbacks, caller-owned mutation, and an
unrelated nested transaction. Inside the winner materializer, external effects,
timers, polling, unbounded work, caller-owned mutation, unrelated nested
transactions, and any callback beyond this exact supplied materializer remain
prohibited.

The one externally supplied operation-callback shape permitted by this policy
is the exact guarded winner materializer. The ResourceInbox owner must first
reserve the exact identity through its conditional SQL write, invoke the
materializer exactly once only on the winning branch, verify that the
materialized identity matches the reservation, and replace the placeholder in
the same transaction. This bounded callback may perform the operation-owned
clock capture, identifier generation, serialization, and row construction that
creates the winner's persistence payload from its immutable command input. This
is the sole exception to the general prohibition on transforming supplied
domain values inside the specialized transaction. A losing or replay branch
never invokes it. Any callback or replacement failure relies on PostgreSQL
rollback, so do not replace this shape with a lease, heartbeat, polling loop,
marker row, or after-commit repair protocol. Other conditional callbacks such
as general `enqueueIf` or `enqueueOrUpdate` callbacks are not winner
materializers and remain prohibited by this policy.

Transaction, retry, lifecycle, and after-commit dependencies use a named port
declared beside the canonical owner. From a consumer, Go to Definition reveals
invocation, retry, commit, and failure semantics instead of an anonymously
duplicated signature.

The operation-specific conditional guard is the first write. In the same
transaction, write authoritative state, event, receipt, durable result, and
final `APP_OUTBOX` or `WS_OUTBOX` rows directly through
`ResourceInboxRepository`. There is no intermediate mutation outbox. Final
outbox insertion is insert-only: a collision rolls back the transaction and
never loads a winner. Resolve dynamic logical WebSocket audiences and wake
workers only after commit. Persist an immutable computed audience in the final
outbox message when one exists, then intersect it only with locally open
connections.

ResourceInbox permits 20 total processing attempts. Attempts one through five
wait 1, 2, 4, 8, and 16 ms. Later waits rise through seconds, cap at 30 seconds,
and use jitter. A separate best-effort fairness lane claims retries more than
30 seconds overdue independently of timeout recovery.

Queue locks are coordination-only for bounded ResourceInbox reservation,
timeout-recovery, and fairness claims. They are not domain authority. Do not
add row, table, advisory, or CRDT document locks. Any exception requires
explicit human approval, measured evidence, a documented invariant, a bounded
critical section, and a review or removal condition.

## Optimistic persistence

Use optimistic compare-and-set writes with bounded QueueBox redelivery attempts:

- create with conditional insert or `insertIfAbsent`;
- update with expected-revision compare-and-set or `upsertIfRevision`;
- delete or expire with expected-revision conditional delete or
  `deleteIfRevision`.

Expired reads are observational. The subsequent write matches the exact
observed revision; a stale expiry observation must not delete or overwrite a
refreshed value. An idempotency ledger is immutable per request
key: the losing writer reads the winner. That rule never applies to final
outbox collisions, which roll back.

Hash caller semantics before materializing server time or randomness. Preserve
omission as an explicit mandatory `null` command field. Only a validated ledger
miss may capture volatile values in immutable facts; reuse those facts across
every retry and replay. A matching replay returns the durable winner. Conflicting
key reuse is a typed rejection and invokes no volatile callback.

Build internal maintenance identity from a collision-safe canonical projection
of every semantic field except the identity being derived. Keep maintenance
behind a separately wired narrow capability, never caller-provided authority or
bypass fields. Authoritative user-write authentication dependencies are
mandatory and fail closed.

## Permissive convergence

An optimistic and permissive service is explicit about valid no-ops:

- accept newer revisions only after complete validation;
- ignore stale revisions as a typed `no-op`;
- treat a duplicate with the same canonical content as a typed `no-op`;
- treat equal revisions with different canonical content as invariant
  corruption;
- reject unknown authoritative variants, malformed input, unauthorized work,
  impossible transitions, and conflicting idempotency-key reuse;
- propagate classified repository failures rather than catch-and-log success.

Validate every persisted row's canonical key, decoded identity, complete
mandatory shape, and trusted command-slot relationships. Derive expected scope,
principal, session, target, and request identity from the command or decoded
canonical key, never from the stored candidate. Corrupt authoritative reads
fail closed; they are not misses to hide, rows to filter, or values to repair by
guessing.

Scoped storage keys are injective over field name, value type or presence, and
value. Escaping a string does not encode absence. Treat an ambiguous stored
identity as corruption; never repair it by guessing, fan out one row, or add a
dual-read fallback.

Validate the complete operation-specific candidate through deterministic
recomputation and exact comparison, including guards, dependent rows, events,
receipts, and outbox intents. Shared shape checks alone are insufficient.
Authoritative persisted, replicated, queued, event, snapshot, receipt, and
response contracts use mandatory fields by default. Sparse construction inputs
use separate types from complete outputs.

Authoritative snapshot collections that represent unordered sets use canonical
storage-key order in both the computed mutation result and durable repository
assembly. Never depend on arrival, insertion, or database/provider iteration
order. Preserve equal-revision content checks; ordering drift is a producer
bug, not eventual consistency. Domain skills own any additional liveness and
concurrency rules for their snapshots.

## Protocol and timing traceability

When a protocol discriminant already determines its payload shape, express that
existing relationship as a discriminated type-to-payload relationship. Repeated
case-local assertions are not an acceptable substitute. One boundary narrowing
may establish an existing typed protocol relationship, but it must not claim to
validate fields it did not inspect, silently add payload validation, or alter
runtime error timing.

An explicit timing or decorator owner uses a closed operation-name type and an
exhaustive operation inventory. Timing identity fields are deliberately
populated or removed only through separately approved observable-behavior work.

## IDE causal-navigation mutation probe

When authoritative mutation control flow changes, start at the concrete AppInbox
registration and perform the canonical 5/5 cold probe using only Go to Definition
and Find Usages. Reach the concrete operation entry, domain or update policy,
first conditional write guard, exact durable result, and after-commit effect.
Record search escapes, ambiguous business-interface pivots, and named deferred
boundaries. A passing test or analyzer report does not replace this manual probe.
When a family intentionally performs no after-commit work, reach the explicit
commit return that proves the absence and record it as the fifth landmark.

The transaction callback, repository, transaction-writer, queue, clock, gateway,
and sink remain legitimate named effect boundaries. Keep the business phases on
the caller side visible, and keep the callable edge to each boundary concrete.
Named functions passed through `Either` or another functional pipeline preserve
the edge; no controller or class wrapper is required.

## Verification

For every materially different AppInbox callback, transaction, retry, protocol,
or lifecycle family, produce a family-level code-derived trace as two distinct
timelines:

The two timelines separate registration from invocation.

1. A construction and registration timeline names each required or captured
   dependency's creation and owner, the callback registration point, the first
   point at which it can be invoked, and proves every required dependency exists
   before that point.
2. A runtime invocation timeline names:

- the external or protocol entry;
- callback registration owner and registration time;
- runtime invoker and callback invocation count or retry rule;
- representation translation and read, compute, validate, and write owners;
- transaction and retry owner and the first conditional guard;
- receipt, event, exact durable result, and final outbox writes;
- commit-return point and private after-commit data;
- after-commit effects, early exits, failures, and cleanup; and
- final caller-visible result and canonical versus compatibility paths.

Make retry re-entry and the transaction commit-return boundary explicit. The
fail-closed rule is that mutable values do not escape a transaction callback
unless the transaction contract proves invocation count, retry behavior, commit
semantics, failure behavior, and why mutation is safe. Prefer an immutable
callback result with separate durable-result and private after-commit
projections.

Semantic tests are primary. Source inventories, exact-tree checks, string
assertions, and line/count ratchets are supplementary and temporary, with a
named owner and removal condition. Tests prove decision and write outcomes
independently. Cover apply/written,
apply/conflict/rebase, permitted no-op, typed rejection, overlapping writers,
retry exhaustion, idempotency races, stale expiry, equal-revision corruption,
and deterministic final convergence at the real conditional-write boundary.
Do not substitute a lock-ordering test for convergence behavior.
