# AppInbox Direct-Write Registry

An entry records that a write exists. It is not an approval. A store's review is the record of the maintainer's ruling
on that store: three stores are `approved`, on the transport admission path, and no other entry is approved. An
exception, held under a store, is not an entry: it records the maintainer's approval of one row and the write that
produces it, under its conditions, and is no precedent.

The repository rule is that AppInbox is mandatory for incoming database mutations
([`AGENTS.md`](../AGENTS.md), and the canonical service reference
[`convergent-service-writing.md`](../.agents/skills/rallar-code-writing/references/convergent-service-writing.md),
"Transaction and retry ownership", "Writes outside AppInbox" and "The transport admission path"). This file lists the database write surfaces
`npm run check:direct-writes` computes from the source that are not a statement executed on the transaction AppInbox
hands to a service. It is not a complete list of direct writes: `scripts/direct-write-check/README.md` says what the
check does not see. The check fails when the source and this file differ in either direction. Listing a surface here
records that it exists; it says nothing about whether it may stay.

Among what the check does not see: a queue write through a port declared outside the queue packages and other than
`ALWorkQueuePort` (the inbox and outbox readers of `packages/shared/services`), a new caller of a store higher in the
call chain, a row whose key is built inline, a root handle carried inside an object literal or named `transaction`,
and whether a surface is on an incoming path at all. A passing check is therefore not evidence that a change writes
nothing outside AppInbox.

## The three stores

These three stores are written directly on incoming WebSocket paths, in a transaction the ALM backend opens itself and
through the backend's own queue outside that transaction. The maintainer learned of them on 2026-11-27.

| Store                    | Constructed by                                                                                                        | Incoming path                                                                              | Review     |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------- |
| `alm-inbound-admission`  | `packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts#createPSqlALInboundRuntimeStores`       | a WebSocket data frame admitted by the WS server                                           | `approved` |
| `alm-outbound-admission` | `packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts#createPSqlALOutboundRuntimeStores`      | a republished frame with an outbox fan-out; a control                                      | `approved` |
| `alm-receipt-record`     | `packages/shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts#createPSqlALReceiptRecordStores` | a receipted data frame; an ACK, NACK or repair control; a cluster notice; a socket opening | `approved` |

`alm-inbound-admission` and `alm-outbound-admission` are `approved`: on 2026-11-29 the maintainer answered question 1 of
`plans/active/app-inbox-direct-writes-review.md` with option 1, "(d) Keep them, as a named second mutation path in the
doctrine with written requirements, a registry, a contract test and a guard". They are on the transport admission path
of the canonical service reference, under its requirements, for the rows, incoming paths and writes their entries list
and no other; a new row family, caller or incoming path is a new write, asked first. The question was asked once, with
all five options in its text. The tool that asked it offers four choices, so options 4 and 5 shared the fourth choice,
"Option 4 or 5 (chosen in part 2)", whose description each of them carries here word for word; the answer, option 1,
made part 2 unnecessary. The 2026-11-29 confirmation that came before it left out option 3 and is not the approval. As
the review records it: The first confirmation that day, asked as "This writes outside AppInbox today", was answered "A
second write path (Recommended)": keep the direct writes as a named second mutation path in the doctrine, with written
requirements, the registry, a contract test and the guard. It offered options 1, 2, 4 and 5 by label and left out
option 3. Its options, as the 1.0 plan records them: a second write path (Recommended, the review's (d)); a named
exception ((a)); move them behind AppInbox ((c)); split the decision (option 5); "change nothing" stated in the question
text.

`alm-receipt-record` is `approved` since 2026-12-23 (D1232): the maintainer answered the question on the store itself
with "Approve it, second path (Recommended)", for the rows and paths its entry lists and no other. The question names
the renewal of a claim (D1117) and not the release at that renewal (D1138), which the maintainer had ruled on its own
the day before; the entry quotes both. Its three exceptions each record the ruling on one write ("Exceptions" below): the confirmation row, since
2026-12-22 the head's end on its incoming paths (D1147), and since 2026-12-23 the head's open on its two (D1214), when
the confirmation row's exception also took the count on a cluster notice and a socket opening. Its rows and incoming paths also quote the maintainer's rulings
on named writes, each given while the store was under review, and none of them is the ruling on the store: R21's receipt of one approves one family's rows ("The
approval covers this family's rows in the two stores and nothing else; both stores stay `under-review`"); a live-id
copy's end of a head is approved and nothing else ("that end is approved in the `alm-receipt-record` store");
and R2 put off the head's open until D1214.

None of the three is precedent for any other write.

Their rows, paths and transaction are stated in each store's entry in the block below, including write paths the
check does not compute, with the maintainer's rulings on single writes quoted where each write is stated. Every
computed surface that belongs to one of them is class `transport-direct` and names it. Writes the maintainer was asked
about and declined have no entry; "Declined writes" below lists them by store.

## What under review and approved mean

An `under-review` store carries `state`, `since` and `raised` and nothing else: no question, options or answer. A store
becomes `approved` only with the question put to the maintainer word for word (it contains "outside AppInbox"), every
option word for word as a `{ label, description }` pair (at least two, one of them naming AppInbox as the path in its
label), the recommended option, what AppInbox would cost instead or "not measured", the answer, and the date of that
answer, which may not be before 2026-11-27. The recommended option and the answer must each be the label of one of the
options, so an answer the maintainer gave as free text rather than as one of the options (an "Other" answer) cannot be
recorded as an approval: the question is asked again with that answer among its options. An exception's approval
follows the same rules. An `under-review` store is dated 2026-11-27, the day the three stores were found. An `approved`
store's review holds that question and answer and nothing else, and the store is on the transport admission path; its
contract run is listed in `TRANSPORT_ADMISSION_PATH_STORE_IDS`
(`packages/tests/shared/alm/transport-admission-path/transport-admission-path-contract.ts`), which the registry test
compares with the approved stores.

The check also reads `scripts/direct-write-check/direct-write-review-pins.json`, which holds the approved store ids
(all three stores'), the three stores and their states, each exception with its store, state, open conditions and writes, and the
class of every registered surface, with the computed attributes and stores of each `transport-direct` one. An approval,
a new store, an exception added or removed or whose state, open conditions or writes moved, a surface added, removed or
given another class, and a `transport-direct` surface whose count, statements, methods or stores moved fail the check
until that file changes too; an approval also needs an edit to the pinned list `APPROVED_DIRECT_WRITE_IDS` in
`packages/tests/repo/direct-write-check/direct-write-registry.test.ts`, and to `TRANSPORT_ADMISSION_PATH_STORE_IDS` with a
contract run on memory and PostgreSQL, and an exception an edit to
`DIRECT_WRITE_EXCEPTION_STATES` there. These files and tests are
friction, not a control: they make a change deliberate and visible in the same pull request, and whoever edits this file
can edit them too. No check can tell a quoted answer the maintainer gave from one an agent wrote, or tell whether a class
is true. What binds an agent is `AGENTS.md`: a write outside AppInbox is never implied and its code follows only the
maintainer's approval, whoever merges. When an agent commits to or pushes the default branch, the review that happens is
the one in the request `AGENTS.md` requires for a change to this file, which quotes this file's whole diff and says
which entries were added, removed or given another class. A merge the maintainer performs in GitHub makes no such
request; the pull request's own statement of writes outside AppInbox and its diff are then the record.

## Exceptions

An exception is the maintainer's approval of one row and the write that produces it, on the incoming paths it lists,
under its conditions, asked under "Writes outside AppInbox" of the canonical service reference. It is held under its
store, in the store's `exceptions` list; it is not an entry, it leaves the store's review as it is, and it is no
precedent for any other write, the store's other rows included. Under an `approved` store an exception adds its
conditions and end triggers to that one row on top of the transport admission path's requirements and never relaxes
them (the maintainer's ruling of 2026-11-29, "Keep it under the approved store (Recommended)", recorded among the
parked message's rulings).

Two exceptions name two rows, and they are the only ones: `alm-receipt-record/ended-head` (D1147) and
`alm-receipt-record/open-head` (D1214). The write each approves is one: the head's end rewrites the head row and inserts
that head's `AL_RECEIPT_ENDED` work row in the same transaction, and the head's open inserts the head row and its
`AL_RECEIPT_DEADLINE` work row the same way. Each question the maintainer answered names both rows, and each `rows`
field states them as the one write they are.

The end's exception was asked three times on 2026-12-22, and the third asking is its approval. The first named four incoming
entries and offered "Behind AppInbox"; its answer's label placed the write "on the transport admission path", which the
store was not on then. The second added three incoming entries that tests had found and offered no option naming AppInbox,
which the rule above requires for a new path. The third names all seven entries, says the store stays under review,
offers "Move the end behind AppInbox", and says "Your answer replaces both earlier ones". The first two are kept in the
exception's `rulings` as history.

| Field                             | Holds                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `id`                              | `<store id>/<row>`                                                                                                       |
| `state`                           | `approved-pending-conditions` while any condition is open; `approved` once every condition is met                        |
| `rows`                            | the one row, its table, its key and its first guard                                                                      |
| `rowFamilies`                     | the `rowFamilies` entries of the store whose key builder names the row                                                   |
| `surfaces`                        | the store's `transport-direct` surfaces the write passes through, as `<list> <id>`                                       |
| `writes`                          | each owner `path#Class.method` with its callers, the methods of its own class it calls and its calls on the ALM ports    |
| `incomingPaths` / `excludedPaths` | the incoming paths the exception covers; the look-alike writes it does not cover, each with why                          |
| `criteria`                        | why the write meets the bar for an exception, each with `path#owner` evidence                                            |
| `conditions`                      | each condition: `met` with the tests that pin it, or `open` with the slice that meets it                                 |
| `endTriggers`                     | what ends the exception                                                                                                  |
| `approval`                        | the question word for word with every option and its description, the recommended one, the cost, the answer and its date |
| `rulings`                         | later rulings the exception rides on, such as its scope, each with its question, options, answer and date                |

What the check enforces, before any analysis (`direct-write.registry-invalid`): the shape above; `approved` with an open
condition and `approved-pending-conditions` with none are refused; the approval's question contains "outside AppInbox",
one of its options names AppInbox as the path, and its answer is the label of one of its options; every test a `met`
condition names exists under `packages/tests/` or `apps/<app>/test/` as an `it`, `test`, `it.each` or `test.each` call
with that exact title, not marked skip, todo, only, fails, skipIf or runIf, and not inside a describe marked skip, todo
or only (a describe may still gate on its environment, as the PostgreSQL suites do with `describe.skipIf`).

A ruling need not name AppInbox among its options, and only because of what a ruling may do: it records a scope or a
limit inside its parent approval, as the scope rulings and the review's question 3 do, and never widens it. A change
that would widen an exception, a new row, path, caller or policy, is not a ruling: it needs its own approval, asked as
"This writes outside AppInbox" with an option that names AppInbox. The check cannot tell a ruling that widens from one
that does not; the review of the pull request that records it must. After the analysis it computes each write's callers, self calls and port calls from the source: a new one
fails with `direct-write.exception-changed`, which is the "write widens" end trigger, and an owner that is gone with
`direct-write.exception-stale`. No check can tell whether a condition's statement is true or whether its tests prove it;
the review of the pull request that marks it `met` does.

Adding or removing an exception, or changing its state, is reported in the disclosure `AGENTS.md` requires for a change
to this file as an entry's is, including whether any entry or exception moved to approved. An exception moves to
`approved` only in the pull request that meets its last open condition, with the registry, the review pins and
`DIRECT_WRITE_EXCEPTION_STATES` changed together. A write that widens beyond what an exception records needs the
maintainer's ruling first, put as "This writes outside AppInbox"; an earlier exception never covers a new write.

| Exception                                         | State      | Open conditions | Approval and rulings, answered 2026-11-28 unless dated                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------- | ---------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `alm-receipt-record/confirmation-row`             | `approved` | none            | "A, a written exception (Recommended)"; scope "Yes, cover all three paths (Recommended)"; question 3 of the review "State it as a limit, always count it (Recommended)"; on 2026-11-29, question 5 of the T1 design, "Approve, written exception (Recommended)"; on 2026-12-08, B6 receipt end, "Approve, R2/R3 still govern (Recommended)"; on 2026-12-23, D1214, "Add both to the exception (Recommended)" |
| `alm-receipt-record/open-head`                    | `approved` | none            | on 2026-12-23, D1214, "Allow it as an exception (Recommended)"                                                                                                                                                                                                                                                                                                                                               |
| `alm-receipt-record/ended-head`                   | `approved` | none            | on 2026-12-22, D1147, "Written exception, all seven (Recommended)", the third asking, which replaced the first two                                                                                                                                                                                                                                                                                           |
| `alm-inbound-admission/parked-message`            | `approved` | none            | "Written exception, fix the order (Recommended)"; scope "Yes, cover both paths (Recommended)"; on 2026-11-29, "Keep it under the approved store (Recommended)"                                                                                                                                                                                                                                               |
| `alm-outbound-admission/pending-ack-refused-list` | `approved` | none            | on 2026-12-03, question A of R10, "Widen the row (Recommended)"; scope "Yes, covered (Recommended)"                                                                                                                                                                                                                                                                                                          |

D1214's second answer widens `alm-receipt-record/confirmation-row` by two incoming paths. It was asked as "This writes
outside AppInbox" with an option that names AppInbox, as a widening needs, and stands among that exception's `rulings`
because the row's approval is the first question's.

D1232's second answer, "Remove that end (Recommended)", takes the end at ALM's feature-complete out of that exception's
`endTriggers`: the approval's own words still name it, and the ruling, "The end at feature-complete (D1232)" among the
exception's `rulings`, replaces them there. The table above does not repeat it. Its two other ends stay.

The parked message's question was asked twice. The second asking, which names both paths and offers "Move it into
AppInbox", supersedes the first answer and is the exception's approval. Its scope ruling ("Park scope") was asked
between the two and is kept as a ruling: the second question states the same two paths, so the ruling agrees with the
approval and widens nothing.

## Departures

An approved store's `departures` list is the ledger of where the store departs from a rule of AppInbox that the
transport admission path keeps, each by the maintainer's answer to a question of
`plans/active/app-inbox-direct-writes-review.md` (the ledger itself: question 4, "In the registry, checked
(Recommended)"). A departure records what the code does today; it approves no write, widens nothing, and is not a
precedent for any other store, row or path. A store under review records none. The receipt record has no in-call retry, no
retry that reuses an authorization, no final outbox row of its own and no commit that holds a claimed row, so it records
nothing for questions 4, 5, 7 and 8. Its `open`, and an `end` on an incoming path, also make one attempt, but one that
loses to another writer loses to a row that already did its work; the deadline worker's `end` is retried by its queue
row.

Which record of those answers stands was itself ruled. As the review records it, where "this file" is the review: The
answers to questions 4, 7, 8, 9 and 10 were recorded by the session that asked them, while this file and the doctrine,
written by the maintainer's other session (#982, #986), stated those questions as not answered. Asked which record is
right, the maintainer ruled on the evening of 2026-11-29: "My answers here stand (Recommended)".

| Field        | Holds                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------- |
| `id`         | `<store id>/<departure>`                                                                    |
| `rule`       | the rule it departs from, quoted word for word from `convergent-service-writing.md`         |
| `departure`  | what the code does that the rule does not                                                   |
| `code`       | each `path#symbol` or `path#Owner.member` that holds it, under `packages/` or `apps/*/src/` |
| `evidence`   | where the question, the measurement and the reasoning are recorded                          |
| `tests`      | each `{ path, name }` test that pins it                                                     |
| `answer`     | the maintainer's answer, word for word, and `answeredOn` its date                           |
| `endTrigger` | what ends it                                                                                |
| `precedent`  | always "not a precedent"                                                                    |

What the check enforces, before any analysis (`direct-write.registry-invalid`): the shape above; a quoted rule that the
canonical service reference holds; every `code` reference resolves to a declaration of that name in that file, so code
that moves or is renamed without its entry fails; and every test resolves as a met condition's does. No check can tell
whether the statement is true of the code or whether its tests prove it; the review of the pull request that records it
must. A departure that no longer exists is removed with its entry; a new one, or a wider one, needs the maintainer's
answer first.

## Declined writes

Each write below was put to the maintainer as a database write outside AppInbox and declined: the answer chose an option
that writes nothing. None exists in the code, so none is an entry; each is listed under the store it would have widened,
with its question, options and answer as they were recorded. They stand here rather than inside the store's entry
because an entry records a write that exists, and the block below is what the check compares with the source. A declined
write is no precedent; building it later is a new write, asked again in the rule's words.

### `alm-receipt-record`

- **The live resend's tick (R16), 2026-11-28.** Two questions, recorded with their answers only: Asked in the rule's
  words, "This writes outside AppInbox", whether the tick ends a receipt it finds complete: "Do not build it
  (Recommended)"; and whether it counts a recipient that left the room as outside: "Do not build it (Recommended)"; so
  the resend writes to no database.
- **A refusal counted in the receipt record (R10 question B), 2026-12-03.** This writes outside AppInbox. It departs
  from the rule "AppInbox is mandatory for every incoming database mutation". Rows: the confirmation row of the receipt
  record (`alm-receipt-record`, under review; its one exception `alm-receipt-record/confirmation-row` covers a session's
  ACK, an outside-audience NACK of a server publication and the server's `not-sent`), with a third kind `refused`, and
  the ended head with a refused list. Path: a session's terminal NACK -> `onControlMessage` ->
  `receipts.acceptControlMessage` -> `ALReceiptRecord.count`, a new incoming path and a new caller, which the
  exception's end triggers name as a widening. The receipt control `ALReceiptPayload` would carry the refused list on
  the wire. What AppInbox would cost instead: not measured. The question, word for word: "On `ws` an origin learns that
  a session refused its receipted send only as `timed-out` at the message deadline. Counting the refusal in the receipt
  record would end the origin's receipt when its last session answers and name the refuser. It adds a third kind of
  confirmation row and a new incoming path into the receipt record, which is under review, and a field on the receipt
  control. Which do you choose?" Options: "Leave it a stated limit for 1.0 (Recommended)": the origin reads `timed-out`
  at the deadline; "Count the refusal in the record": the row kind, the path, the wire field and the registry
  exception's scope, each restated; "Decide it with the receipt record's review": question 2 of
  `plans/active/app-inbox-direct-writes-review.md`. Answer: "Stated limit for 1.0 (Recommended)", the first option.
  Nothing is built; the limits page states it.
- **A live-id copy whose head is gone (S7), 2026-12-02.** The answer "Open nothing; end approved (Recommended)" declined
  the opening of a new head for such a copy and approved the end; the question, word for word with every option, is
  quoted in the store's `rows` below, on its `AL_RECEIPT_ENDED` row.

### `alm-outbound-admission`

- **The identity-conflict NACK with no socket on the instance (#1003), 2026-11-29.** As the 1.0 plan records it: with no
  socket on the instance the NACK is live only, asked as "This writes outside AppInbox" and answered "Live only, no row
  (Recommended)". As #1003's description records it: The NACK when the sender's socket is not on this instance. It was
  asked as "This writes outside AppInbox", with an AppInbox option. Answer: "Live only, no row (Recommended)". On the WS
  server, the `identity-conflict` NACK is sent live only. With no socket on this instance it is dropped and counted
  (`almInbound.losses.droppedIdentityConflictNacks`), and no outbox row is written (ruling 2).
- **The ordering report's write (T1 question 2), 2026-11-29.** As the fallback-continuity plan records it: 2026-11-29,
  question 2. Asked: "T1 design, question 2 of 7 (#1006). The ordering report: if it is made durable, this writes
  outside AppInbox. It departs from the rule \"AppInbox is mandatory for incoming database mutations\". The rows would
  be one outbound control row per ordered WS-leg row, in the WS server's outbound runtime store, written at the row's
  dequeue (readDequeueAuthority in ws-queue-box-server-service.ts), a new path into that store. AppInbox instead: one
  AppInbox transaction per ordered WS-leg send, not measured. How should the report be sent?"
  - Options:
    - "Live only (Recommended)"
    - "Durable, outside AppInbox"
    - "Durable, through AppInbox"
  - Answer: "Live only (Recommended)".
  - The report writes no row. Limit 3 stands.
- **A written ordering-report row (T1 ruling 12), 2026-12-03.** As the fallback-continuity plan records it:
  2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the
  maintainer on 2026-12-03. Question: "T1
  slice 2 (#1030). In a cluster one instance dequeues a WS-leg row, and that instance rarely holds the origin's
  socket. The report is live only (ruling 2), so it cannot go through the control outbox, which writes a row. Where
  should the report be sent from?"
  - Options:
    - "Every instance, from the row's cluster notice (Recommended)": the dequeuing instance sends it to a local
      origin socket after its dequeue commit, and every instance that receives the row's notice sends it from the
      notice's own judgement (`droppedSessionIds`), so whichever instance holds the origin's socket delivers it.
    - "The dequeuing instance alone": a report is lost whenever the origin is on another instance, so every later
      RTC send on that track waits the full 1 s and then stamps the floor.
    - "A written control row": writes outside AppInbox; departs from ruling 2.
  - Taken: "Every instance, from the row's cluster notice". `queue-box-pub-sub-bridge.ts`
    (`sendRemoteQueueBoxOutboxEntry`) calls `WsQueueBoxServerService.sendOrderingReport`. One control id per row
    (`al-ordering-report:<fnv1a64(origin, msgId)>`), so a repeat is the same report and moves nothing.
  - Cost if wrong: a cluster bridge that sends a control it did not dequeue; reverting it is one call, and the
    reports then reach only an origin on the dequeuing instance.
  - Answer: "Every instance (Recommended)", the option recorded above as "Every instance, from the row's cluster
    notice (Recommended)", as built.

- **A not-yet-in-sync NACK's retry, in the NACK's own commit (D1111), 2026-12-18.** Asked as "This writes outside
  AppInbox", with the rows of both transactions and "What AppInbox would cost instead: not measured". Options: "(a) One
  transaction (Recommended)", "(b) Re-plan on duplicate", "(c) Leave it". Answer: "(a) One transaction (Recommended)".
  The `nack-retry` work row and the retry record `<ns>:not-yet-in-sync-retry:<msgId>` are written in the NACK's
  admission transaction (`ALOutboundControlAdmission.writeControlAdmission`), fenced on the message version and the
  observed work rows; the separate retry commit (`commitRetrySchedule`) and its bump of the sender version
  `<ns>:version:<senderId>` are removed. The question and the plain explanation before it are in D1111 word for word.

## Classes

| Class                  | Meaning                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------ |
| `app-inbox`            | AppInbox's own transaction writer and retry finalization                                               |
| `queue-machinery`      | the specialized ResourceInbox and QueueBox owners                                                      |
| `adapter`              | opens, nests or wraps a transaction for its caller and decides no write itself                         |
| `passive-statement`    | holds or runs SQL on the handle it is given                                                            |
| `downstream-work`      | runs from a queue row or a timer; its `basis` names the trigger                                        |
| `no-production-caller` | write-capable code that nothing in production calls                                                    |
| `public-surface`       | an exported API that writes directly; no incoming caller in this repository                            |
| `composition-root`     | constructs a write-capable repository on a root connection                                             |
| `browser-or-memory`    | an in-memory or browser IndexedDB implementation; outside the rule, which is a server rule             |
| `transport-direct`     | written directly on an incoming path; names the store it belongs to, and only a store carries a review |

Work started by a queue row or a timer is outside the rule's definition of an incoming path; it is listed so that a new
caller from an incoming path is visible. The row that starts such work is itself a database write; written on an
incoming path outside AppInbox, it is under the rule.

The claim renewal the maintainer approved on 2026-12-18 (D1117) also runs on the browser and in-memory queues, by its
ruling 7, "Browser and server (Recommended)". There the write is
`packages/shared/queuebox/indexed-db-queue-box.ts#IndexedDbQueueBox.renewReservations` or
`packages/shared/queuebox/in-memory-queue-box.ts#InMemoryQueueBox.renewReservations`, class `browser-or-memory`,
outside the rule, which is a server rule; so the browser scope adds no entry beyond the computed surfaces
`al-work-queue-port.ts#renewALWorkLeases` and `al-work-claim-leases.ts#ALWorkClaimLeases.renew`, and the PostgreSQL
write is stated in the three stores' `rows` below.

## What the check computes

| List                              | A surface is                                                                                                                                                                                                                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admissionBackendImplementations` | a class implementing the ALM admission port, with whether it holds a PostgreSQL handle                                                                                                                                                                                      |
| `admissionBackendConstructions`   | a construction of a PostgreSQL implementation, with the namespace text it is given                                                                                                                                                                                          |
| `admissionBackendWrites`          | a `write` call whose receiver is the port or one of its implementations                                                                                                                                                                                                     |
| `wiringImports`                   | a runtime import of one of `wiringModules`                                                                                                                                                                                                                                  |
| `transactionOpeners`              | a call of `begin`, `transaction`, `savepoint` or `runInPSqlTransaction` that hands over a callback                                                                                                                                                                          |
| `sqlWriteFiles`                   | a file holding an SQL write or row lock not tagged on a `PSqlSql` parameter named `transaction` or `tx`                                                                                                                                                                     |
| `nonTransactionHandleFeeds`       | a root `PSqlSql` handle passed to a `transaction` parameter, or to code declared in an `sqlWriteFiles` file or in a file that itself feeds a root handle, to a fixed point                                                                                                  |
| `repositoryWriteCallers`          | a class or function that calls a write of `repositoryContractModules` on a root repository, or reaches one                                                                                                                                                                  |
| `queueWriteCallers`               | a class method or function that writes, claims, releases or deletes queue rows through a receiver whose type, or a method whose declaration, `packages/shared/queuebox` or `packages/shared-server/queuebox` holds, or that calls a write method `ALWorkQueuePort` declares |
| `rowFamilies`                     | an exported `toAL...Key` or `toAL...Prefix` function or arrow under `packages/shared/alm`, or a work topic of `workTopicConstants`                                                                                                                                          |

Identities are `path#owner` and never contain a line number. `scripts/direct-write-check/README.md` says what the check
does not see.

## Updating this file

When the check reports `direct-write.unregistered`, the write is new. If it is on an incoming path, it needs the
maintainer's approval before the code exists: the proposal says "This writes outside AppInbox" and records the question
and the answer as the canonical service reference requires, and the write enters this file only as an `approved` store.
`under-review` is the state of the three stores found on 2026-11-27 and is never the state of a new write. Without that
approval, remove the write.
When it reports `direct-write.stale-entry`, remove the entry or re-key it to the owner that now holds the write; that
changes no review. When it reports `direct-write.changed` for a `transport-direct` surface, the change widens the store's
write if it adds a write (a larger count, a new statement or method), whether the store is under review or approved: it
needs the maintainer's approval first, as above, and without it the change is removed. An approved store's approval
covers the rows, incoming paths and writes its entry lists and no other. For any other surface, update the entry and say in the pull request why
it changed. When it reports `direct-write.exception-changed`, an exception's write gained or lost a caller, a self call
or a port call: a gain widens the write the maintainer approved and needs the maintainer's ruling first, and a loss is
recorded in the exception and the review pins. When it reports `direct-write.exception-stale`, re-key the write to the
owner that now holds it. A `basis` says what was read in the code, in one sentence.

```app-inbox-direct-write-registry-v1
{
  "version": 1,
  "owner": "Repository-governance maintainers",
  "reviewCondition": "The three stores the maintainer approved, alm-inbound-admission and alm-outbound-admission on 2026-11-29 and alm-receipt-record on 2026-12-23 (D1232), are on the transport admission path of convergent-service-writing.md for the rows, incoming paths and writes their entries list. Beside those approvals and the exceptions a store holds, each the maintainer's ruling on one write, this file quotes the maintainer's rulings on single writes, each where the write is recorded, and the writes the maintainer declined. None of them is a ruling on a store.",
  "wiringModules": [
    "packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts",
    "packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts",
    "packages/shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts"
  ],
  "repositoryContractModules": [
    "packages/shared-server/runtime-state/runtime-state-repository.ts",
    "packages/shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts",
    "packages/shared-server/app-data/app-data-repository.ts",
    "packages/shared-server/app-data/postgres/p-sql-app-data-repository.ts"
  ],
  "workTopicConstants": [
    {
      "path": "packages/shared/alm/al-admission-work-backend.ts",
      "name": "AL_ADMISSION_WORK_COMPLETED_RETENTION"
    }
  ],
  "stores": [
    {
      "id": "alm-inbound-admission",
      "class": "transport-direct",
      "title": "ALM inbound admission store on the WS server",
      "construction": "packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts#createPSqlALInboundRuntimeStores",
      "namespace": "`${input.namespace}:inbound:admission`",
      "rows": [
        "runtime_state_store rows of the inbound admission namespace: the message owner row and the canonical inbound message row of each admitted message, with its admission state rows (packages/shared/alm/inbound/README.md, \"Every stored key\").",
        "Among the admission state rows are four kinds whose keys the store builds inline, so npm run check:direct-writes computes no row family for them (scripts/direct-write-check/README.md, \"What it does not see\"): the dedup row <namespace>:dedup:<dedupKey>, the exclusive claim <namespace>:claim:<claimKey>, the ordering track <namespace>:ordering:<trackKey>, and the delivery progress row of a track, its delivered marker, <namespace>:delivered:<trackKey>. packages/shared/alm/inbound/al-inbound-admission-store.ts#ProviderBackedALInboundAdmissionStore.applyMutation writes all four, through the store's one registered commit, ProviderBackedALInboundAdmissionStore.writeUnlessConflicted. They are not new: plans/active/app-inbox-direct-writes-review.md names them in row C1 of its inventory (\"dedup key\", \"exclusive claim\", \"ordering track\", \"delivery-progress row\", \"delivered markers\"), and this store's approval of 2026-11-29 answers question 1 of that page, \"The older ALM transport stores (C1 to C5)\", with \"1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a registry, a contract test and a guard (recommended by the review).\"; the question, its options and the answer stand word for word under review below. This names what that approval covers and approves nothing further. The browser's store also writes <namespace>:ordering-evicted, which this store never does: it sets no ordering track cap (packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts#createPSqlALInboundRuntimeStores, maxOrderingTracks undefined).",
        "Among the admission state rows, a latest-wins message's supersedence rows are keyed by its sender (packages/shared/alm/compute-al-supersedence-observation.ts#toALSupersedenceLatestKey, #toALSupersedenceReplacementKey): <namespace>:supersedence:latest:<senderId>:<supersedenceKey> and <namespace>:supersedence:replacement:<senderId>:<msgId>, where <senderId> is msg.id.senderId, which the WS server's origin check proved. They replace <namespace>:supersedence:latest:<supersedenceKey> and <namespace>:supersedence:replacement:<msgId>, written in the same commit on the same incoming paths; rows of the old shapes are not migrated; one whose key begins with a sender id and : can be read as that sender's row until it expires (one 5-minute TTL). Ruled by the maintainer on 2026-12-02, to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". To carry out your 2026-11-30 ruling \"Own streams only\", the latest-wins row the WS server's inbound admission store writes for an admitted frame, `<namespace>:supersedence:latest:<key>`, is written instead as `<namespace>:supersedence:latest:<senderId>:<key>`, where `<senderId>` is the sender the origin check proved. The row is written in the same commit, on the same incoming path (a WebSocket data frame through `WsQueueBoxServerSocketIngress` → `inboundRuntime.admitIncomingMessage` → `PSqlAdmissionWorkBackend.write`), by the approved store `alm-inbound-admission`. If you also answer yes to the replacement and outbound questions, the replacement row becomes `<namespace>:supersedence:replacement:<senderId>:<msgId>`, and the same two shapes apply in the approved store `alm-outbound-admission` for a relayed durable frame. Old rows are not migrated; they expire by their 5-minute TTL. What AppInbox would cost instead: not measured. Which do you choose? 1. Re-key the rows within the approved stores, on the same paths and commit, and record the new key shapes in the registry entries and the inbound README's stored keys (Recommended). 2. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport. 3. Do not change the stored rows: the ruling waits, and the pin's `it.fails` tests stay as they are.\", with the answer \"Re-key in approved stores (Recommended)\": \"Re-key the rows within the approved stores, on the same paths and commit, and record the new key shapes in the registry entries and the inbound README's stored keys.\" With it, on 2026-12-02: \"At the store row key (Recommended)\", \"msg.id.senderId (Recommended)\" and \"Key it by sender (Recommended)\".",
        "Among the admission state rows, the message owner row <namespace>:msg-owner:<msgId>:<senderId> states deliveredLocally false once its held message ends without a delivery, by the mark-msg-owner-undelivered mutation (packages/shared/alm/inbound/admission/write-al-inbound-message-owner-undelivered.ts#writeALInboundMessageOwnerUndelivered), which reads the row in the write's transaction and sets it back with deliveredLocally false and its expiry restated by the release's rule (packages/shared/alm/inbound/admission/al-inbound-delivery-mutations.ts#computeALInboundReleasedOwnerExpiryMs); a row that is gone or already false is left as it is. Three commits write it: the admission commit of a newer message of its supersedence key that deletes its held slot (packages/shared/alm/inbound/admission/al-inbound-delivery-mutations.ts#toALInboundDeliveryMutations), on the store's incoming paths (a WebSocket data frame through WsQueueBoxServerSocketIngress → inboundRuntime.admitIncomingMessage → commitBundle → PSqlAdmissionWorkBackend.write, and the replay of a parked admission); the completion of an ordered delivery that hands the application nothing (packages/shared/alm/inbound/al-inbound-ordered-delivery.ts#complete → commitDeliveryCompletion → PSqlAdmissionWorkBackend.write), on the store's work lane for a release-buffered or dispatch-local row an admitted frame wrote; and the release's commit, which already rewrote the row whole and now writes deliveredLocally false when the release delivers nothing (packages/shared/alm/inbound/admission/compute-al-inbound-admission.ts#computeALInboundBufferedRelease). Each rewrite is conditional on the revision its read observed; no new write call. Ruled by the maintainer on 2026-12-08, to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for incoming database mutations\". To carry out your 2026-11-29 ruling \"Fix it on the second path\", the approved store `alm-inbound-admission` would rewrite one more thing in transactions it already opens. Rows written, all in `runtime_state_store`, namespace `<namespace>:inbound:admission`: 1. The message-owner row `<namespace>:msg-owner:<msgId>:<senderId>` of a held message that a newer message of its supersedence key replaces: `deliveredLocally` `true` → `false`. Path: a WebSocket data frame → `WsQueueBoxServerSocketIngress` → `inboundRuntime.admitIncomingMessage` → `commitBundle` → `PSqlAdmissionWorkBackend.write`; and the replay of a parked admission. Transaction: the newer message's admission commit. First guard: the bundle's observation fence. 2. The same row of a message whose ordered delivery completes without handing it to the application: `true` → `false`. Path: the store's work lane, on a `release-buffered` or `dispatch-local` row an admitted frame wrote → `ALInboundOrderedDelivery.complete` → `commitDeliveryCompletion` → `PSqlAdmissionWorkBackend.write`. Transaction: the completion's own. First guard: the stored slot and progress equal the ones read. 3. The same row in the release's commit, which already rewrites it whole: it writes `false` when the release delivers nothing. Each rewrite is a compare-and-set on the owner row's revision. Each also restates the row's expiry, by the rule the release's rewrite uses today, because the write port takes an expiry and the read port does not return one. [If question 3 is answered (a): 4. The buffered slot row of a held copy, `set-buffered`, which today records a later copy's carrier while the gap stands, is also written for a copy that arrives after the gap closed and before the release. Same path and commit as today's.] What AppInbox would cost instead: not measured. As stated on 2026-11-29: a transaction and a queue wait per correction, and a repeat that arrives in that gap still reads `delivered`. Which do you choose? 1. Approve the rewrite in the approved store, on these paths and commits, recorded in the store's registry entry (Recommended). 2. Through AppInbox: each completion without a delivery enqueues a command that rewrites the row in an AppInbox transaction. 3. No write: keep the cases as a stated limit for 1.0.\", with the answer \"Approve, in store entry (Recommended)\": \"Approve the rewrite in the approved store, on these paths and commits, recorded in the store's registry entry.\" Rows 1 to 3 are this entry; row 4 is item 17 slice B's (#1125). The ruling it carries out, \"Fix it on the second path\", answered the first asking of 2026-11-29, recorded as: \"A receiver confirms `delivered` for a message it completed without a delivery\", the four cases, asked as \"This writes outside AppInbox\" with the AppInbox cost (a transaction and a queue wait per correction; a repeat in that gap still reads `delivered`). Options: design both, then decide (Recommended); fix it on the second path; fix it through AppInbox; keep it as a stated limit. Ruled: \"Fix it on the second path\": rewrite the owner row's `deliveredLocally` in the same direct transaction that completes the message without a delivery, written as part of the second write path; it widens the inbound store's direct write by one field.",
        "Among the admission state rows, a held copy's buffered slot row (the set-buffered mutation, packages/shared/alm/inbound/admission/al-inbound-buffered-copy-carriers.ts#toALInboundCopyCarrierMutations), which records each carrier and peer pair that brought a copy while the gap stands, is also written for a retried copy that arrives after the gap closed and before the release completes: the copy is held while its deferred slot is still stored (packages/shared/alm/inbound/admission/compute-al-inbound-duplicate-changes.ts#computeALInboundDuplicateChanges), and the release answers every pair recorded before it commits; a pair recorded after the release committed is deleted with the slot by the completion, and its copy is answered at its next retry. Same incoming paths and commit as the store's other admission rows (a WebSocket data frame through WsQueueBoxServerSocketIngress → inboundRuntime.admitIncomingMessage → commitBundle → PSqlAdmissionWorkBackend.write, and the replay of a parked admission); no new write call. Ruled by the maintainer on 2026-12-08, to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for incoming database mutations\". To carry out your 2026-11-29 ruling \"Fix it on the second path\", the approved store `alm-inbound-admission` would rewrite one more thing in transactions it already opens. Rows written, all in `runtime_state_store`, namespace `<namespace>:inbound:admission`: 1. The message-owner row `<namespace>:msg-owner:<msgId>:<senderId>` of a held message that a newer message of its supersedence key replaces: `deliveredLocally` `true` → `false`. Path: a WebSocket data frame → `WsQueueBoxServerSocketIngress` → `inboundRuntime.admitIncomingMessage` → `commitBundle` → `PSqlAdmissionWorkBackend.write`; and the replay of a parked admission. Transaction: the newer message's admission commit. First guard: the bundle's observation fence. 2. The same row of a message whose ordered delivery completes without handing it to the application: `true` → `false`. Path: the store's work lane, on a `release-buffered` or `dispatch-local` row an admitted frame wrote → `ALInboundOrderedDelivery.complete` → `commitDeliveryCompletion` → `PSqlAdmissionWorkBackend.write`. Transaction: the completion's own. First guard: the stored slot and progress equal the ones read. 3. The same row in the release's commit, which already rewrites it whole: it writes `false` when the release delivers nothing. Each rewrite is a compare-and-set on the owner row's revision. Each also restates the row's expiry, by the rule the release's rewrite uses today, because the write port takes an expiry and the read port does not return one. [If question 3 is answered (a): 4. The buffered slot row of a held copy, `set-buffered`, which today records a later copy's carrier while the gap stands, is also written for a copy that arrives after the gap closed and before the release. Same path and commit as today's.] What AppInbox would cost instead: not measured. As stated on 2026-11-29: a transaction and a queue wait per correction, and a repeat that arrives in that gap still reads `delivered`. Which do you choose? 1. Approve the rewrite in the approved store, on these paths and commits, recorded in the store's registry entry (Recommended). 2. Through AppInbox: each completion without a delivery enqueues a command that rewrites the row in an AppInbox transaction. 3. No write: keep the cases as a stated limit for 1.0.\", with the answer \"Approve, in store entry (Recommended)\": \"Approve the rewrite in the approved store, on these paths and commits, recorded in the store's registry entry.\" Row 4 is this entry; rows 1 to 3 are item 17 slice A's. Row 4 applies because question 3 was answered with its first option, \"Hold and record\", whose cost reads \"A copy that arrives between a release's commit and its completion waits one more retry\"; so the write runs before the release completes, not only before the release. With it, on 2026-12-08, \"Narrow the guard (Recommended)\": the completion's compare-and-set guard compares the stored slot but for its recorded pairs, and the progress, so a pair recorded between a completion attempt's read and its write does not make that attempt lose (#1125).",
        "Among the admission state rows, the buffered slot row <namespace>:buffered:<trackKey>:<seq> of another held message on the same ordered track, written by the set-buffered mutation in the admission commit of a held newer message of a supersedence key that deletes the held slot that message waited on (packages/shared/alm/inbound/admission/al-inbound-delivery-mutations.ts#toALInboundDeliveryMutations, #toALInboundSlotsPastReplaced): its observation is rewritten to omitted with the deleted slot's own predecessor as priorSeq (packages/shared/alm/inbound/admission/al-inbound-delivery-progress.ts#toALInboundObservationPastDeleted), its other fields unchanged, and its expiry restated by the recorded-copy rule from that commit's clock and clipped to its own owner row's retention (packages/shared/alm/inbound/admission/al-inbound-buffered-copy-carriers.ts#computeALInboundSlotExpiryMs). The commit deletes only a slot no delivery row owns and whose waiting slot is already stored or is the newer message (#toALInboundReplacedHeldSlots), so every slot that waits on a deleted one is rewritten in it. Same incoming paths and commit as the store's other admission rows (a WebSocket data frame through WsQueueBoxServerSocketIngress → inboundRuntime.admitIncomingMessage → commitBundle → PSqlAdmissionWorkBackend.write, and the replay of a parked admission), under the bundle's observation fence over the track's buffered slots; no new write call. The gap-closing commit writes no release-buffered row for a deleted sequence a stored slot steps over (packages/shared/alm/inbound/al-inbound-effect-intent.ts#toALInboundBufferedReleaseEffects). Ruled by the maintainer on 2026-12-09, to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". To carry out your 2026-11-29 ruling \"Fix it on the second path\", the approved store `alm-inbound-admission` would write one more row in a commit it already makes.\n\nRows written: in `runtime_state_store`, namespace `<namespace>:inbound:admission`, the buffered slot row (`set-buffered`) of any other held message on the same ordered track that waited on the replaced message's slot. It is rewritten with an `omitted` observation that points at the replaced slot's predecessor. The bounded hold already rewrites slots this way in its own commit.\n\nPath: WebSocket data frame → `WsQueueBoxServerSocketIngress` → `inboundRuntime.admitIncomingMessage` → `commitBundle` → `PSqlAdmissionWorkBackend.write`, and the replay of a parked admission. Transaction: the newer message's admission commit, under its existing guard.\n\nThe gap-closing commit also stops writing a `release-buffered` row for the replaced sequence, so one row fewer is written there.\n\nWhat AppInbox would cost instead: not measured.\n\nWhich do you choose?\", with the options 1. \"Approve, in store entry (Recommended)\": the admission commit also rewrites the waiting slot of another key's held message, recorded in the `alm-inbound-admission` registry entry. One more conditional row in an existing commit; no new transaction, work row or caller. 2. \"Through AppInbox\": a new AppInbox command rewrites the neighbour slot after the admission. It adds a command, a handler and a queue wait, and the track stays stalled until the command runs. It would be the first ALM transport row that AppInbox writes. 3. \"No neighbour write\": fix only the newer message's own slot. When a held message of another key sits between the two, the track still stalls and resyncs; this becomes a stated limit for 1.0. The answer: \"Approve, in store entry (Recommended)\". This is item 17 slice C.",
        "resource_inbox work rows AL_INBOUND/<namespace>/<effectId>: written in the commit of PSqlAdmissionWorkBackend.write when a message is admitted, and, for a frame retained before it can be judged, by workPort.retainIfAbsent through the backend's own queue, outside that commit.",
        "The renewal of a claim (D1117): the start_ts of a RESERVED resource_inbox work row of this store, set to the store's own clock (now() at time zone 'UTC'), only while the row is still RESERVED exactly as the claim observed it and its expire_ts falls after the new lease's end and half a lease more (now() plus one and a half work leases, the bound computeALWorkRenewalOutliveMs in packages/shared/alm/work/al-work-queue-port.ts passes; D1117 ruling 9, 2026-12-18, \"Renewal stops at the rows' end (Recommended)\", and ruling 10, 2026-12-19, \"Stop half a lease earlier (Recommended)\"), so a renewal never carries a lease to within half a lease of its row's end; nothing else in the row moves. It is one autocommit statement on the backend's own queue, outside PSqlAdmissionWorkBackend.write (packages/shared-server/queuebox/postgres/replace-observed-resource-inbox-entry.ts#renewObservedResourceInboxReservations, through packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.renewReservations). Path: ALWorkLoop (packages/shared/alm/work/al-work-loop.ts), from its renewal timer or between a batch's claims -> packages/shared/alm/work/al-work-claim-leases.ts#ALWorkClaimLeases.renew -> ALWorkQueuePort.renewAll (packages/shared/alm/work/al-work-queue-port.ts#renewALWorkLeases) -> renewReservations; the loop runs from a queue row or a timer, but a batch can start from committed() on an incoming WS path. Ruled by the maintainer on 2026-12-18, to the question \"This writes outside AppInbox. It departs from the rule 'AppInbox is mandatory for every incoming database mutation'. Rows: start_ts on the resource_inbox rows of alm-inbound-admission, alm-outbound-admission and alm-receipt-record, set only if the row is still reserved as observed. Path: ALWorkLoop -> renewAll -> renewReservations; a batch can start from committed() on an incoming WS path. What AppInbox would cost instead: not measured. May the ALM work loop renew its own claims by this write?\" Options: \"Approve the write (Recommended)\" (approve it in the registry entries that already record these stores' claims and releases; alm-receipt-record stays under review), \"Route through AppInbox\", \"No new write\". Answer: \"Approve the write (Recommended)\". What AppInbox would cost instead: not measured. As the design records the question as it was put: \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". Rows written: the `resource_inbox` rows of the stores `alm-inbound-admission`, `alm-outbound-admission` and `alm-receipt-record`; only `start_ts` is set, to the store's own clock, and only on a row still RESERVED as this loop observed it. Path: `ALWorkLoop` (`packages/shared/alm/work/al-work-loop.ts`) → `ALWorkQueuePort.renewAll` → each store's `renewReservations`. The loop runs from a queue row or a timer, but a batch can start from `committed()` on an incoming WS path. What AppInbox would cost instead: not measured. The question: \"May the ALM work loop renew its own claims by this write?\"\" Its options: \"Approve it in the registry entries that already record these stores' claims and releases; `alm-receipt-record` stays under review (Recommended).\"; \"Route it through AppInbox.\"; \"No new write: release each claim as it ends instead.\" The ruling approves this one write on this path in this store's entry and nothing else; it changes no store's review.",
        "The release of a finished claim at the renewal that would let it lapse (D1138): the release of a RESERVED resource_inbox work row of this store, the same write the work loop's batch end makes for it (ALWorkQueuePort.releaseAll, packages/shared/alm/work/al-work-queue-port.ts#releaseALWorkClaims), only while the row is still RESERVED exactly as the claim last renewed it, written once, at the renewal past the claim's 60 s hold ceiling or the renewal the store refused for the row's end, and not again at the batch's end. Before it, a finished claim the store refused is read back (ALWorkQueuePort.readEntry), which writes nothing. Path: ALWorkLoop (packages/shared/alm/work/al-work-loop.ts), from its renewal timer or between a batch's claims -> packages/shared/alm/work/al-work-claim-leases.ts#ALWorkClaimLeases.renew -> #ALWorkClaimLeases.releaseLapsing -> ALWorkQueuePort.releaseAll; the loop runs from a queue row or a timer, but a batch can start from committed() on an incoming WS path. Ruled by the maintainer on 2026-12-22, to the question, as #1227 put it and the coordinating session showed it on a card: \"**ALM work loop, finished claim past the hold ceiling.** A work-loop batch releases the claims it finished only when the batch ends. A batch held longer than about 50 s loses the claims it finished early, and a later batch, or another server instance, runs them again. Shown end to end, on memory and on PostgreSQL: a server topic listener that takes 75 s makes the server run the listener of an earlier message 2 times, and 3 times with two instances that both wait; the recipient's socket carries the message as often, and its browser app hears it once. Shown in unit tests only: an RTC send goes out twice. On record in hosted runs: one batch over 50 s, with no finished work repeated. What should close it? This writes outside AppInbox for options 1a, 1b and 2. The rule it departs from is that every incoming database mutation goes through AppInbox. The server's three ALM work queues (`alm-inbound-admission`, `alm-outbound-admission`, `alm-receipt-record`; one table, `resource_inbox`) are written on the transport admission path; `alm-receipt-record` is still `under-review`. Rows written: the release of each claimed work row, by the work loop's `releaseAll` on those queues, and in the browser the same release on IndexedDB. Only how often it is written changes: no new row, caller or path. What AppInbox would cost instead: not measured, because a work row's release is a write of the queue that reserved it, and AppInbox releases its own entries the same way.\" Options, as #1227 put them: \"1a. **Release a finished claim at the renewal that would lapse it, at the ceiling and at the row's end (Recommended).** The claim-leases owner writes the release where it would otherwise drop the claim. Consequence: closes the repeat on every lane and on grouped claims; the 60 s ceiling, the lapse of a claim still running, and rulings 9 and 10 stay as ruled. One existing diagnostics test changes unless the build can tell a row's end from a takeover: a finished claim lost near its row's end may be counted `completed`. Measurement: end to end the earlier message runs 1 time in 8 runs of 8 (memory, PostgreSQL, two instances); the three red tests and 13 review cases pass; at most 2 release writes a batch for claims reserved together, each 3 round trips on PostgreSQL (6 to 9 ms on loopback); a batch under 50 s writes what it writes today.\" \"1b. **The same, at the ceiling only.** Consequence: as 1a, and every existing test stays green (237 files). A claim finished early whose row ends inside the batch still lapses unreleased and can run again in the last 10 to 15 s of its row's life; that is written into the limits page.\" \"2. **Release a finished claim when it finishes.** Consequence: closes it. Drops the one-write-per-batch rule D1098 kept; 13 tests in 5 files go red and are rewritten. Measurement on PostgreSQL: 3 round trips per claim, 48 a batch of 16 where today there are 3; a lane drains 200 to 272 rows a second where today it drains 610 to 976.\" \"3. **Exempt finished claims from the lapse.** No new writes. A batch that never ends keeps its finished `not-ready` and `retry` rows reserved, the stall D1117 closed (shown), and it changes ruling 8's behaviour.\" \"4. **State it as a limit.** Nothing changes in the product. The limit text in section F goes into the limits page; the three red tests are rewritten to pin the repeat.\" The card showed 1a, 1b, 2 and 4; option 3 was in the coordinating session's earlier chat presentations and not on the card. Answer: \"1a (Recommended)\". What AppInbox would cost instead: not measured. As built, the write's caller is a function the check lists on its own, ALWorkClaimLeases.releaseLapsing, where the question said \"no new row, caller or path\": the rows, the port method and the path into the port are the ones the batch's release uses. A second question followed on 2026-12-22, put to the maintainer by the coordinating session: \"#1227 (option 1a, as built). This writes outside AppInbox. It departs from \"AppInbox is mandatory for every incoming database mutation\", and from the words you approved 1a on: \"no new row, caller or path\". Rows written (unchanged): the release of a RESERVED `resource_inbox` work row of `alm-inbound-admission`, `alm-outbound-admission` and `alm-receipt-record`, to the disposition its finished outcome owes, only while still reserved exactly as last renewed. Path as built: `ALWorkLoop` renewal -> `ALWorkClaimLeases.renew` -> `ALWorkClaimLeases.releaseLapsing` (new function) -> `ALWorkQueuePort.releaseAll` -> PostgreSQL `PSqlQueueBox.releaseEntries` (one transaction, 5 statements). What is new: the direct-write check lists `releaseLapsing` as a caller of its own, registered as `downstream-work` like the renewal's. Frequency: none in a batch under about 55 s; otherwise typically one extra write per batch. AppInbox cost instead: not measured. Do you approve the caller as built?\" Options: \"Approve the caller as built (Recommended)\": \"`ALWorkClaimLeases.releaseLapsing` is registered as a `downstream-work` caller; rows, path into the port and frequency as approved under 1a. The registry shows which owner starts the write, as it does for the renewal you approved in D1117.\" \"Keep the loop as the only release caller\": \"The leases call back into the work loop and the loop's existing release function writes. No added registry entry (the existing one is re-keyed). About 15 to 25 lines moved, estimated, not built; same rows, timing and number of writes. The session judges it less clear: it changes only the name the check prints.\" \"Withdraw the write\": \"Back to the earlier options for the hold ceiling; 1a is not built this way.\" Answer: \"Approve the caller as built (Recommended)\". The ruling approves this one write on this path in this store's entry and nothing else; it changes no store's review."
      ],
      "incomingPaths": [
        "A WebSocket data frame: registerSocketIngress onMessage -> acceptIncomingMessage (packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts) -> WsQueueBoxServerSocketIngress.acceptIncomingMessage -> .acceptDecodedMessage -> .acceptAuthorizedCandidate -> .admitAuthorizedMessage -> inboundRuntime.admitIncomingMessage (packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts). On this path a second copy of a live message id under another dedup key writes the duplicate path's rows in place of a re-admission's (the live-id refusal of #1018); ruled by the maintainer on 2026-11-29, as #994's description records the question word for word: Question: \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". With the check in the shared planning, in the approved `alm-inbound-admission` store a second copy of a live message id under another dedup key would write the duplicate path's rows (none for an unreceipted copy; a repeated-ACK `send-control` work row or a reparented pending-ACK row for a receipted one) instead of a re-admission's owner, envelope, dedup and effect rows. Path: a WebSocket data frame, `WsQueueBoxServerSocketIngress.admitAuthorizedMessage` → `ALInboundMessageRuntime.admitIncomingMessage` → `ALInboundStoreLane.admitData` → the store's commit, in `PSqlAdmissionWorkBackend.write`'s own transaction, under its existing fences. No row family, caller or incoming path is added. What AppInbox would cost instead: not measured. Which do you choose?\" Options: \"Approve it (Recommended)\": \"Approve the change under the approved `alm-inbound-admission` store: fewer rows, of families the store already writes for a duplicate, on its existing path and transaction.\"; \"Behind AppInbox\": \"Decide and write this admission behind AppInbox: question 1 option (c) of the AppInbox direct-writes review, \"Move every ALM runtime write behind AppInbox, a redesign of the server's transport\".\"; \"Ingress, from memory\": \"Do not change the store's writes: refuse such a copy at the socket ingress from an in-memory map instead (the store writes nothing for it; misses another instance, a restart, a parked or RTC first copy).\" Answer: \"Approve it (Recommended)\".",
        "A WebSocket data frame the ingress authority cannot judge yet: registerSocketIngress (ws-queue-box-server-service.ts) -> WsQueueBoxServerSocketIngress.acceptIncomingMessage -> .acceptDecodedMessage -> inboundRuntime.retainIncomingMessage (ingress/ws-queue-box-server-socket-ingress.ts) -> workPort.retainIfAbsent (packages/shared/alm/inbound/al-inbound-message-admission.ts), which writes the retained pending-admission work row through the backend's own queue."
      ],
      "transaction": "PSqlAdmissionWorkBackend.write opens its own transaction with this.sql.begin; AppInbox is not involved. The store also writes resource_inbox through the backend's own queue (backend.workQueue, a PSqlQueueBox on the root handle, handed out by createPSqlALInboundRuntimeStores): retained work through workPort.retainIfAbsent (al-inbound-message-admission.ts, inbound/control/al-inbound-control-admission.ts, inbound/gap-renewal/al-inbound-gap-renewal.ts), a replaced retained delivery through workQueue.replaceIfObserved (inbound/lane/al-inbound-store-lane.ts), and claims, renewals and releases (work/al-work-queue-port.ts; the renewal is stated under rows). queueWriteCallers records the port's and the lane's own calls and every call of a write method of ALWorkQueuePort, so a new caller of the port is a new surface.",
      "review": {
        "state": "approved",
        "question": "This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for incoming database mutations\". Question 1 of plans/active/app-inbox-direct-writes-review.md, asked again because the 2026-11-29 confirmation left out option 3. The older ALM transport stores (C1 to C5). The inbound admission store, the outbound admission store and their work rows are written directly on incoming WS frames, through the ALM backend's own transaction and through its work queue, on a PostgreSQL cluster for every admitted message except a small RTC signal. By your definition of 2026-11-27 these are database writes on an incoming path: a transport's own rows count. No document names them as an exception and no decision row records them as approved. What AppInbox would cost instead: not measured. Which do you choose?\n\n1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a registry, a contract test and a guard (recommended by the review).\n2. (a) Confirm them as a stated exception by name in each rule document and a registry.\n3. Change nothing for them: no sentence and no confirmed registry entry. The rule documents and the code then still disagree, the guard goes on listing them as under review, and exit criterion 8 of the 1.0 plan cannot be marked as it is written.\n4. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport.\n5. Rule on the transport's own rows (dedup, ordering, retransmission, work) by 1 or 2, and separately on the rows section 2 calls application-visible: the exclusive claim and the frozen audience in the inbound store, and the pending-ACK row in the outbound store.\n\nThe tool shows four choices at a time: pick 1, 2 or 3 here, or the last choice to choose between 4 and 5 in part 2.",
        "options": [
          {
            "label": "1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a registry, a contract test and a guard (recommended by the review).",
            "description": "The doctrine gains a second, bounded mutation path, with its own written requirements, a registry of the stores on it, a contract test every such store must pass, and a guard that fails when a store, or a new caller of a store's write or work queue, appears outside the registry. The rule sentence then says: AppInbox, or a registered store on the second path, and nothing else."
          },
          {
            "label": "2. (a) Confirm them as a stated exception by name in each rule document and a registry.",
            "description": "One sentence after the rule in each document that states it, naming the ALM runtime stores on the WS server by store, with the list in a registry. It leaves the misses of section 5 as they are."
          },
          {
            "label": "3. Change nothing for them: no sentence and no confirmed registry entry. The rule documents and the code then still disagree, the guard goes on listing them as under review, and exit criterion 8 of the 1.0 plan cannot be marked as it is written.",
            "description": "The two stores stay under-review in the registry and no document changes for them."
          },
          {
            "label": "4. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport.",
            "description": "4. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport. 5. Rule on the transport's own rows by 1 or 2, and separately on the application-visible rows. Part 2 asks you to choose between them."
          },
          {
            "label": "5. Rule on the transport's own rows (dedup, ordering, retransmission, work) by 1 or 2, and separately on the rows section 2 calls application-visible: the exclusive claim and the frozen audience in the inbound store, and the pending-ACK row in the outbound store.",
            "description": "4. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport. 5. Rule on the transport's own rows by 1 or 2, and separately on the application-visible rows. Part 2 asks you to choose between them."
          }
        ],
        "recommended": "1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a registry, a contract test and a guard (recommended by the review).",
        "costOfAppInbox": "not measured",
        "answer": "1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a registry, a contract test and a guard (recommended by the review).",
        "answeredOn": "2026-11-29"
      },
      "exceptions": [
        {
          "id": "alm-inbound-admission/parked-message",
          "state": "approved",
          "rows": [
            "resource_inbox: one AL_INBOUND/<namespace>/<effectId> work row per parked message, effect id admit-message:<sender>:<msgId> (packages/shared/alm/inbound/al-inbound-pending-admission.ts#toALInboundPendingAdmissionId), keyed by toALInboundWorkKey and written by workPort.retainIfAbsent through the backend's own queue on the root handle, outside PSqlAdmissionWorkBackend.write; its first guard is insert-if-absent."
          ],
          "rowFamilies": [
            "packages/shared/alm/inbound/al-inbound-work-entry.ts#toALInboundWorkKey"
          ],
          "surfaces": [
            "queueWriteCallers packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.retainPending",
            "queueWriteCallers packages/shared/alm/work/al-work-queue-port.ts#createALWorkQueuePort.retainIfAbsent",
            "nonTransactionHandleFeeds packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#PSqlAdmissionWorkBackend.constructor"
          ],
          "writes": [
            {
              "owner": "packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.retainPending",
              "callers": [
                "packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.retainIncomingMessage",
                "packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.admitDataInStore"
              ],
              "selfCalls": [],
              "portCalls": {
                "retainIfAbsent": 1
              }
            },
            {
              "owner": "packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.retainIncomingMessage",
              "callers": [
                "packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.retainData"
              ],
              "selfCalls": [
                "retainPending"
              ],
              "portCalls": {}
            }
          ],
          "incomingPaths": [
            "A WebSocket data frame its ingress authority cannot judge yet: packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.acceptIncomingMessage -> packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts#WsQueueBoxServerSocketIngress.acceptDecodedMessage -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-inbound-authority.ts#WsQueueBoxServerInboundAuthority.readSocketAdmission -> .readRetainDecision, then WsQueueBoxServerSocketIngress.acceptDecodedMessage -> packages/shared/alm/inbound/al-inbound-message-runtime.ts#ALInboundMessageRuntime.retainIncomingMessage -> packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.retainData -> ALInboundMessageAdmission.retainIncomingMessage -> .retainPending; only once that answers pending-admission does WsQueueBoxServerSocketIngress.acceptDecodedMessage send the advisory NACK (WsQueueBoxServerInboundAuthority.sendAdvisoryNack).",
            "An admitted data frame whose three in-call attempts all lost their write, or that waits for its first delivery: packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.admitDataInStore -> ALInboundMessageAdmission.retainPending."
          ],
          "excludedPaths": [
            "The parked control, admit-control, inbound and outbound (packages/shared/alm/inbound/control/al-inbound-control-admission.ts, packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission): ruled R1b, no exception, and the approvals of alm-inbound-admission and alm-outbound-admission of 2026-11-29 cover it. Its two gaps are fixed without a new write: a control of other content under a parked control's key is refused and writes nothing, its sender answered by an identity-conflict NACK sent live only (on the WS server, dropped and counted in memory when the sender's socket is not on the instance); and each replay reads the outbound repair authority, or the inbound receiver's audience checks, again. The ruling of 2026-11-28, asked as \"This writes outside AppInbox\" with its options, as recorded: The parked incoming control (R1b), the `admit-control` row, inbound and outbound: \"No exception; log both gaps (Recommended)\". The two gaps are findings under question 1 of the review: a differing control for the same slot is silently dropped, not rejected, and a replayed control is not checked against the sender's current permissions.",
            "The outbound dispatch's pending admission (packages/shared/alm/outbound/al-outbound-pending-admission.ts#retainALOutboundPendingAdmission): it writes more rows, and is not covered.",
            "Gap renewal's retained work (packages/shared/alm/inbound/gap-renewal/al-inbound-gap-renewal.ts): not covered.",
            "The replaced retained delivery (packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.writeRetainedDeliveryDueNow, workQueue.replaceIfObserved): not covered.",
            "The replay's own admission bundle, written in PSqlAdmissionWorkBackend.write when a parked message is admitted: covered by the store's approval of 2026-11-29, not by this exception.",
            "A browser's IndexedDB park: a browser's own local record, outside the rule, which is about the server's database."
          ],
          "criteria": [
            "No policy at the park: each replay asks its authority, the deadline and the stored scope again (packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.replay).",
            "Idempotent: retainIfAbsent writes the row only if absent; the same message keeps its first source, and a changed message or deadline at the slot fails closed (packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.retainPending).",
            "A lost park lets a receipted send's sender retry: the advisory NACK, which ends that sender's retries, is sent only once the park answers pending-admission; an unreceipted send has no retry, so its lost park loses it, and is counted (packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts#WsQueueBoxServerSocketIngress.acceptDecodedMessage).",
            "What AppInbox would cost is not measured (approval.costOfAppInbox).",
            "One narrow row: one AL_INBOUND work row per parked message (packages/shared/alm/inbound/al-inbound-pending-admission.ts#toALInboundPendingAdmissionId)."
          ],
          "conditions": [
            {
              "id": "P1",
              "statement": "Each replay attempt asks its authority, the deadline and the stored scope again.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/alm/al-inbound-pending-admission.test.ts",
                  "name": "checks current %s before admitting retained pending work"
                },
                {
                  "path": "packages/tests/shared/alm/al-inbound-pending-admission.test.ts",
                  "name": "a replay its stored WS client scope no longer authorizes states unauthorized"
                },
                {
                  "path": "packages/tests/shared/alm/inbound/al-inbound-lost-admission-write.test.ts",
                  "name": "a replay whose authority rejects the message after its first lost write answers the rejection"
                }
              ]
            },
            {
              "id": "P2",
              "statement": "A changed message at the slot fails closed; the same message keeps its first source.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/alm/al-inbound-pending-admission.test.ts",
                  "name": "refuses a conflicting pending %s observation at the existing QueueBox slot"
                },
                {
                  "path": "packages/tests/shared/alm/al-inbound-pending-admission.test.ts",
                  "name": "answers the same pending message from another source as retained, keeping the first source"
                }
              ]
            },
            {
              "id": "P3",
              "statement": "The park is insert-if-absent on PostgreSQL. This is shown by an SQL harness and a delegation test, not by an end-to-end PostgreSQL test of the park; P1, P2 and P4 run on memory and IndexedDB, and the replay logic is backend-free.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/p-sql-resource-inbox-persistence.test.ts",
                  "name": "keeps write strict while writeIfAbsent returns active rows and replaces expired rows"
                },
                {
                  "path": "packages/tests/shared/psql-queuebox.test.ts",
                  "name": "enqueueIfAbsent delegates to the insert-if-absent repository operation"
                }
              ]
            },
            {
              "id": "P4",
              "statement": "Nothing malformed or forged is parked.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/alm/al-inbound-pending-admission.test.ts",
                  "name": "never retains malformed, forged, unknown-control or planner-rejected ingress"
                }
              ]
            },
            {
              "id": "P5",
              "statement": "A lost park is counted, on both retainPending paths, in memory. packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.retainPending, which both paths reach, records each rejected retainIfAbsent in the runtime's packages/shared/alm/inbound/lane/al-inbound-park-losses.ts#ALInboundParkLosses before it rethrows, whatever diagnostics are wired; the WS server always has one, and the admin realtime read reports it as almInbound.losses.lostParks. It counts failed write calls, not lost messages: a write whose call fails after its row committed is counted though the row exists, and a message a later call parks was counted once for each call that failed. A different message at the slot fails closed and is not counted.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/alm/inbound/al-inbound-park-losses.test.ts",
                  "name": "counts a lost park of a message its ingress authority cannot judge yet"
                },
                {
                  "path": "packages/tests/shared/alm/inbound/al-inbound-park-losses.test.ts",
                  "name": "counts a lost park of an admitted message whose every write was lost"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-ingress.test.ts",
                  "name": "counts a lost park at the WS server with no inbound diagnostics wired"
                },
                {
                  "path": "apps/api-v1/test/composition/create-api-v1-runtime.test.ts",
                  "name": "real runtime counts a lost park in the counter its admin read reports"
                }
              ]
            },
            {
              "id": "P6",
              "statement": "The advisory NACK is sent only after the park commits. packages/shared/services/ws-queue-box-server/ws-queue-box-server-inbound-authority.ts#WsQueueBoxServerInboundAuthority.readRetainDecision sends nothing; packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts#WsQueueBoxServerSocketIngress.acceptDecodedMessage parks the message and sends the NACK only when the park answers pending-admission, which includes a row an earlier arrival of the same message saved. A park that throws or answers anything else sends no NACK, so the sender of a receipted send keeps retrying.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-ingress.test.ts",
                  "name": "sends no advisory NACK for a send whose park fails, so its sender's retry parks it and is answered"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-ingress.test.ts",
                  "name": "sends no advisory NACK for a send whose park finds its row already ended"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-ingress.test.ts",
                  "name": "retains a room send its authority is behind on, answers the advisory NACK, and delivers it once the authority catches up"
                }
              ]
            }
          ],
          "endTriggers": [
            "The write widens: a new caller, self call or port call of a write above (direct-write.exception-changed), or a new row or policy on the path.",
            "A message is lost because its park was lost.",
            "ALM is feature-complete."
          ],
          "approval": {
            "question": "This writes outside AppInbox: when the WS server can't accept an incoming message yet, or its accept lost all its attempts, it parks the message as one waiting row and replays it later. One row, written only if absent, no permission decision when it's parked; every replay checks permissions again and rejects a changed message. Flaw: the server tells the sender 'not yet' before the park is saved, so a lost park loses the message. Moving it into AppInbox has not been measured; going by the ACK pilot, it would cost about 2 more transactions and keep 2 more rows for a day per parked message, with the most load exactly when the server is busiest. Which way should the parked row go?",
            "options": [
              {
                "label": "Written exception, fix the order (Recommended)",
                "description": "A written exception for the parked row on both paths, with conditions: tests pin the permission checks on replay and the rejection of a changed message, and a lost park is counted. In its own slice, the server sends 'not yet' only after the park is saved."
              },
              {
                "label": "Written exception, count the loss",
                "description": "The same exception, but keep today's order and count each lost park."
              },
              {
                "label": "Move it into AppInbox",
                "description": "Parking becomes an AppInbox command, and its replay runs as an AppInbox command. That would need a design and a measurement first."
              },
              {
                "label": "Not now",
                "description": "Leave it under the open question for the whole inbound store."
              }
            ],
            "recommended": "Written exception, fix the order (Recommended)",
            "costOfAppInbox": "not measured",
            "answer": "Written exception, fix the order (Recommended)",
            "answeredOn": "2026-11-28"
          },
          "rulings": [
            {
              "topic": "Park scope",
              "question": "This writes outside AppInbox. You approved the parked incoming message 'when the WS server can't accept an incoming message yet'. The same parked row is written on a second path: when the server tries to accept a message but loses all three of its write attempts under contention, it parks the message the same way and replays it later. It's the same single row, written only if absent, and the replay checks permissions again. Should the exception cover that path too?",
              "options": [
                {
                  "label": "Yes, cover both paths (Recommended)",
                  "description": "One exception for the parked row on both paths: a message the server can't judge yet, and a message whose accept lost all its attempts. The conditions apply to both, including counting a lost park."
                },
                {
                  "label": "First path only, as asked",
                  "description": "Keep the exception to messages the server can't judge yet. The lost-accept path stays under the open question for the inbound store."
                }
              ],
              "recommended": "Yes, cover both paths (Recommended)",
              "answer": "Yes, cover both paths (Recommended)",
              "answeredOn": "2026-11-28"
            },
            {
              "topic": "Exception under the approved store",
              "question": "Your answer (d) moves alm-inbound-admission and alm-outbound-admission to approved. The registry's rule says \"A store whose review is approved holds no exception\", and the check refuses one. alm-inbound-admission holds the exception alm-inbound-admission/parked-message, in state approved-pending-conditions with two open conditions: P5, a lost park is counted, and P6, the advisory NACK is sent only after the park commits. Under (d) the store's approval already covers the parked row, so the exception would only carry those conditions and its end triggers. How should the registry handle it?",
              "options": [
                {
                  "label": "Keep it under the approved store (Recommended)",
                  "description": "Change the check's rule so an approved store may hold an exception. The exception and its open conditions P5 and P6 stay in force, and so do its end triggers, which bind the parked row on top of the second path's requirements. The inbound store moves to approved now."
                },
                {
                  "label": "Fold P5 and P6 into the store",
                  "description": "Remove the exception. P5 and P6 become open requirements of the inbound store on the second path. The rule \"an approved store holds no exception\" stays as it is. The exception's approval and scope ruling are kept as history in the plan only."
                },
                {
                  "label": "Inbound waits for P5 and P6",
                  "description": "Move only alm-outbound-admission to approved now. alm-inbound-admission stays under-review with its exception until slice 2 meets P5 and P6, and then moves to approved with the exception removed."
                }
              ],
              "recommended": "Keep it under the approved store (Recommended)",
              "answer": "Keep it under the approved store (Recommended)",
              "answeredOn": "2026-11-29"
            }
          ]
        }
      ],
      "departures": [
        {
          "id": "alm-inbound-admission/in-call-retries",
          "rule": "AppInbox owns the transaction and retry boundary through QueueBox redelivery, not through a loop around the handler. One queue delivery performs one mutation attempt.",
          "departure": "A write that is lost reads, decides and writes again at once, in the same call, at most three attempts and no wait, at four sites that share one loop: a data frame's admission on arrival, a retained admission's replay, an ordered message's release and its completion, the last three each inside one queue delivery. A completion also runs nested inside a release attempt when the message's plan hands the application nothing, and that attempt ends the release's loop, so one release call can lose up to two release writes and then make up to three completion writes. Once the third write is lost, an arrival goes to its parked-work row, which the work queue replays, and a replay, a release or a completion hands its work back to the queue as retry.",
          "code": [
            "packages/shared/alm/inbound/admission/retry-al-inbound-lost-write.ts#retryALInboundLostWrite",
            "packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.admitDataInStore",
            "packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.replay",
            "packages/shared/alm/inbound/al-inbound-ordered-delivery.ts#ALInboundOrderedDelivery.release",
            "packages/shared/alm/inbound/al-inbound-ordered-delivery.ts#ALInboundOrderedDelivery.complete"
          ],
          "evidence": [
            "Question 4 of plans/active/app-inbox-direct-writes-review.md, and \"In-call retries\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md. The question and its answer, as the AppInbox review records them: Question 4. The in-call retry loops. The inbound runtime tries a lost write again at once, three attempts in one call (D784, whose row quotes the ruling \"Retry-at-once only (Recommended)\"); an outbound dispatch tries three times, the last after about 10 ms; a server receipt three times at once. The doctrine says one delivery makes one attempt and a conflict returns to queue redelivery. Without the inbound loop, on #885's tree, five ordered publishers at +5 ms completed 154 to 174 of 200 with 26 to 32 sends parked and recipients 7.1 to 21.0 s behind; with it, 200 of 200 (D784; `packages/shared/alm/receipt-record/README.md:273-275`). The review makes no recommendation. Confirm the loops as allowed on the direct path, or remove them so that a lost write goes straight to its retained work row? Answered on 2026-11-29. Options: allow the loops (Recommended); remove them. Answer: \"Option 1. Should we keep a ledger of these algorithmic outliers? Brainstorm for me\". The loops are allowed: at most three tries in one call, then the parked-work row, written into the transport admission path's requirements. The maintainer's question about a ledger was then asked, with the options: in the registry, checked (Recommended); a separate document; decision rows only. Answer: \"In the registry, checked (Recommended)\": a departures list per store in `docs/app-inbox-direct-write-registry.md`, each entry with the doctrine rule it departs from, the code, the evidence, the pinning test, the maintainer's quoted answer, an end trigger and \"not a precedent\"; `check:direct-writes` fails when the code moves without its entry or an entry has no code. The ledger is built (#1123, queue item 14 of `plans/active/alm-v1-production-readiness.md`).",
            "The question that created this ledger, which the maintainer asked with the answer: \"Should we keep a ledger of these algorithmic outliers? Brainstorm for me\" (section 8 of plans/active/alm-v1-production-readiness.md).",
            "D784, whose row quotes the ruling \"Retry-at-once only (Recommended)\": without the loop, five ordered publishers at +5 ms completed 154 to 174 of 200 sends with 26 to 32 parked; with it, 200 of 200 (packages/shared/alm/receipt-record/README.md)."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-lost-admission-write.test.ts",
              "name": "parks an admission that loses exactly three writes"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-lost-admission-write.test.ts",
              "name": "admits an admission that loses exactly two writes"
            },
            {
              "path": "packages/tests/shared/alm/inbound/admission/retry-al-inbound-lost-write.test.ts",
              "name": "answers the third lost answer when every attempt lost, and makes no fourth"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-lost-admission-write.test.ts",
              "name": "a replay that loses two writes admits its message in the same claim and delivers it once"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-lost-admission-write.test.ts",
              "name": "a replay that loses three writes goes back as retry and states pending again"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-ordered-delivery.test.ts",
              "name": "releases a held message on the last attempt after two lost writes"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-ordered-delivery.test.ts",
              "name": "hands a release back when every attempt of its write is lost"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-ordered-delivery.test.ts",
              "name": "completes on the last attempt after two lost writes"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-ordered-delivery.test.ts",
              "name": "hands the work back when every attempt of its completion conflicts"
            }
          ],
          "answer": "Option 1",
          "answeredOn": "2026-11-29",
          "endTrigger": "The loop is removed, so that a lost write goes straight to its parked-work row; a fourth attempt in one call, or a wait longer than the bound, is a new departure and needs the maintainer's ruling first.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-inbound-admission/work-row-before-outbox",
          "rule": "In the same transaction, write authoritative state, event, receipt, durable result, and final `APP_OUTBOX` or `WS_OUTBOX` rows directly through `ResourceInboxRepository`. There is no intermediate mutation outbox.",
          "departure": "An admission commits its message's AL_INBOUND dispatch-local work row, not the final WS_OUTBOX row. The router writes that row at dispatch, from the claimed work row, in a later transaction, because it depends on dispatch-time authority, application handlers, proxy rules and the fan-out choice, which the admission's transaction does not hold.",
          "code": [
            "packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.attempt",
            "packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts#RallarServerWsRouter.route"
          ],
          "evidence": [
            "Question 6 of plans/active/app-inbox-direct-writes-review.md: first answered \"Option 1. Make a follow up task to review if one transaction is beneficial.\", then, after the one-transaction review (#983), answered for the inbound path as quoted here. The question and its answer, as the AppInbox review records them: Question 6. The intermediate work row before the terminal receipt's outbox row. The receipt record's `end` writes an `AL_RECEIPT_ENDED` work row, and a worker writes the terminal receipt's `WS_OUTBOX` row in a later transaction. The doctrine says final outbox rows are written in the same transaction, with no intermediate outbox. The inbound path has the same shape: an admission's `AL_INBOUND` work row comes before the `WS_OUTBOX` row the router writes at dispatch. The record and the outbound store are two backends behind one port, each with its own transaction, so the second alternative needs one transaction across both. The review makes no recommendation. Allow this on the direct path, or require the outbox row in the deciding transaction? First answered on 2026-11-29. Options: allow it as a ledger entry (Recommended); require one transaction. Answer: \"Option 1. Make a follow up task to review if one transaction is beneficial.\" Answered again on 2026-11-29, after that one-transaction review (#983), once for each path: The terminal receipt: \"Keep two steps (Recommended)\". The ended work row stays, and the worker writes the outbox row later. The invariant: each ended head yields exactly one terminal `WS_OUTBOX` row under its one control id (`toWsQueueBoxServerEndedReceiptControlId`), or one counted loss. It is pinned by `packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts`, and the gaps that were silent are counted in the WS server's memory: an outbox verdict that stores no row and that no later attempt can change (before, every verdict but `storage-unavailable` and `failed` completed the ended row silently), an ended row whose claim reads no ended head, and an ended row the work queue gives up on. A row that expires unclaimed, or between two attempts, is seen by no process and is not counted. Measured on 2026-11-29 (PostgreSQL 16, three instances, five publishers at 2 Hz for 20 s), from the ended row's commit to the outbox row's commit on the database clock: p50 10.6 to 11.6 ms at +0 ms and 86.1 to 91.0 ms at +5 ms for unordered sends, and 1,600 of 1,600 ended rows became exactly one outbox row (`packages/shared/alm/receipt-record/README.md`, \"The terminal receipt: two steps\"). The inbound path: \"Keep two steps (Recommended)\". The admission's `AL_INBOUND` work row before the router's `WS_OUTBOX` row stays. Its reason: the final outbox row depends on dispatch-time authority, application handlers, proxy rules and the fan-out choice, all decided in `packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts` (`route`), which the admission's transaction does not hold (`packages/shared/services/ws-queue-box-server/README.md`, \"Two steps before a final outbox row\").",
            "packages/shared/services/ws-queue-box-server/README.md, \"Two steps before a final outbox row\".",
            "\"How it differs from AppInbox\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md: the ruling keeps this shape, and the receipt record's beside it, and allows no other intermediate row."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-admission-transactions.test.ts",
              "name": "commits an admitted message as a dispatch-local work row, and dispatches it only from that row"
            }
          ],
          "answer": "Keep two steps (Recommended)",
          "answeredOn": "2026-11-29",
          "endTrigger": "The final outbox row stops depending on anything read at dispatch, so that the admission's transaction could write it; a second intermediate row is a new departure and needs the maintainer's ruling first.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-inbound-admission/one-authorization-per-call",
          "rule": "A conflict exits that attempt; queue redelivery starts again from `read`, then recomputes and revalidates authorization, policy, capacity, lifecycle, invariants, and the complete candidate.",
          "departure": "An arrival is authorized once, at the socket, and its in-call attempts, up to three, reuse that authorization without checking it again. The other in-call loops are not part of this departure: a retained admission's replay, which outlives the call, asks its authority again at every attempt; an ordered message's release re-reads its stored message at every attempt and checks it again against its stored WS client scope and its publication proof; a completion checks no authorization, whether it runs after the application was handed the message or, for a message whose plan hands the application nothing, nested inside a release attempt, where its own up to three attempts run within that attempt.",
          "code": [
            "packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts#WsQueueBoxServerSocketIngress.admitAuthorizedMessage",
            "packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.admitDataInStore",
            "packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.replayOnce",
            "packages/shared/alm/inbound/al-inbound-ordered-delivery.ts#ALInboundOrderedDelivery.planRelease"
          ],
          "evidence": [
            "Question 7 of plans/active/app-inbox-direct-writes-review.md, and \"One authorization per arrival\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md. The question and its answer, as the AppInbox review records them: Question 7. Authorization on a retry. An arrival is authorized once, at the socket: its attempts, up to three, run inside the one call its carrier authorized. A retained admission's replay asks its authority again on each attempt. The doctrine re-checks authorization and policy on every attempt. The review makes no recommendation. Accept one authorization for an arrival's in-call attempts, or require it on every attempt? Answered on 2026-11-29. Options: one check per call (Recommended); check on every attempt. Answer: \"One check per call (Recommended)\". A ledger entry; it ends if a retry can outlive the call. A parked control's replay, which trusts its first admission, stays a separate finding under question 1.",
            "The sites that re-authorize: ALInboundMessageAdmission.replayOnce reads the pending admission's authority at the start of every attempt, and ALInboundOrderedDelivery.planRelease, which every release attempt runs, refuses a stored message its stored WS client scope does not authorize and verifies its publication proof again; the publication-proof pin shows the second attempt checking again."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-lost-admission-write.test.ts",
              "name": "admits an arrival on its third attempt under the authorization its call carries, asking no authority again"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-lost-admission-write.test.ts",
              "name": "a replay whose authority rejects the message after its first lost write answers the rejection"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-ordered-delivery.test.ts",
              "name": "verifies the held message's publication proof again at every attempt, refusing a release whose proof fails after its first lost write"
            }
          ],
          "answer": "One check per call (Recommended)",
          "answeredOn": "2026-11-29",
          "endTrigger": "A retry can outlive the call that the arrival's authorization was read for.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-inbound-admission/insert-if-absent",
          "rule": "Final outbox insertion is insert-only: a collision rolls back the transaction and never loads a winner.",
          "departure": "A work row written alone, a parked message's or a parked control's, is written through ALWorkQueuePort.retainIfAbsent: inserted only if absent, an expired row replaced, and an existing row answered as a value (pending-admission, pending-control) that writes nothing new, where the rule rolls back. A parked control's key carries one content: a control of other content under it is refused with an identity-conflict NACK and writes nothing (R1b), so the parked control is inside this departure, not a known gap.",
          "code": [
            "packages/shared/alm/work/al-work-queue-port.ts#createALWorkQueuePort",
            "packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.retainPending",
            "packages/shared/alm/inbound/control/al-inbound-control-admission.ts#ALInboundControlAdmission.retainPendingControl",
            "packages/shared/alm/delivery/al-control-identity-conflict.ts#validateALParkedControlIdentity"
          ],
          "evidence": [
            "Question 8 of plans/active/app-inbox-direct-writes-review.md, and \"Insert-if-absent final rows\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md. The question and its answer, as the AppInbox review records them: Question 8. A final outbox row that answers a duplicate as a value. The outbound runtime's `enqueueIfAbsent`, which writes the `WS_OUTBOX` row of a router publication, a control or a receipt, answers an existing row as a duplicate, and a repeated terminal receipt is \"the outbox's duplicate\". The work queue's `retainIfAbsent` does the same for a work row written alone, and replaces an expired one. The doctrine says final outbox insertion is insert-only and a collision rolls back. The review makes no recommendation. Allow insert-if-absent on the direct path, or require insert-only? Answered on 2026-11-29. Options: allow insert-if-absent (Recommended); require insert-only. Answer: \"Allow insert-if-absent (Recommended)\". A ledger entry, pinned by a test that a repeat writes nothing new; it ends if a key can carry different content. The note added to it when it was recorded: the parked control (R1b) already lets a differing control be dropped under one key, so that entry must exclude it or carry it as the known gap under question 1, and the maintainer is told. The maintainer has since ruled that gap to be fixed in its own slice (\"Fix both in their own slice (Recommended)\").",
            "The parked control's gap was ruled fixed in its own slice (\"Fix both in their own slice (Recommended)\") and is fixed: the identity-conflict refusal is pinned by the parked-control gap tests."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-parked-control-gaps.test.ts",
              "name": "answers a repeat of the parked control pending-control and writes nothing"
            },
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-parked-control-gaps.test.ts",
              "name": "refuses a differing control whose slot a parked control holds, keeping the parked one"
            },
            {
              "path": "packages/tests/shared/alm/al-inbound-pending-admission.test.ts",
              "name": "answers the same pending message from another source as retained, keeping the first source"
            }
          ],
          "answer": "Allow insert-if-absent (Recommended)",
          "answeredOn": "2026-11-29",
          "endTrigger": "A key can carry different content, so that a repeat under it would not be the same row.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-inbound-admission/results-from-stored-rows",
          "rule": "A matching replay returns the durable winner.",
          "departure": "An admission returns its result in memory and keeps no durable result row. A repeated frame is answered from the stored rows instead: a re-sent message, or one whose own write committed while its answer was lost, reads its dedup row and answers duplicate.",
          "code": [
            "packages/shared/alm/inbound/al-inbound-planner-snapshot.ts#resolveALInboundDuplicateCause",
            "packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.admitDataInStore"
          ],
          "evidence": [
            "Question 9 of plans/active/app-inbox-direct-writes-review.md, and \"Results from stored rows\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md. The question and its answer, as the AppInbox review records them: Question 9. No durable result row. The direct writes return their result in memory; AppInbox keeps a durable typed result that a retry replays. A repeated frame is answered from stored rows, not from a stored result: a re-sent message from its dedup row, a re-sent receipted send from the receipt's head (`packages/shared/alm/receipt-record/README.md:156-161`). The review makes no recommendation. Accept the in-memory result for the direct path, or require a durable result? Answered on 2026-11-29. Options: allow in-memory results (Recommended); require a durable result. Answer: \"Allow in-memory results (Recommended)\". A ledger entry; a repeat is answered from stored rows, pinned by tests that a repeat reads the same answer; it ends if a repeat cannot be answered from stored rows."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/alm/inbound/al-inbound-lost-admission-write.test.ts",
              "name": "answers duplicate when its own message was admitted during its lost write"
            }
          ],
          "answer": "Allow in-memory results (Recommended)",
          "answeredOn": "2026-11-29",
          "endTrigger": "A repeat cannot be answered from the stored rows.",
          "precedent": "not a precedent"
        }
      ]
    },
    {
      "id": "alm-outbound-admission",
      "class": "transport-direct",
      "title": "ALM outbound admission store on the WS server",
      "construction": "packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts#createPSqlALOutboundRuntimeStores",
      "namespace": "toALOutboundAdmissionNamespace(input.namespace)",
      "rows": [
        "runtime_state_store rows named by the key builders of al-outbound-admission-keys.ts and al-outbound-ordering-track-keys.ts (listed under rowFamilies): message owner, versions, sent message, origin message, repair attempt, first-hop wait, retry, supersedence and control history rows, and per ordering track the head, messages, sent positions, dropped positions and room sent floor. The origin message rows include the pending-ack row (toALOutboundOriginMessageKey, row 'pending-ack'; packages/shared/alm/al-runtime-state-snapshots.ts#ALOutboundPendingAckSnapshot), the receipt of a receipted send: its expected, acknowledged and outside-audience peers, its refused list (refusedPeers, each refused peer with its terminal NACK reason, set by an incoming NACK through ALOutboundControlAdmission.admit, widened by the exception alm-outbound-admission/pending-ack-refused-list), its timeout, attempts and deadline. The repair-attempt row and a repair's send rows, as R10 (#1027) writes them, were confirmed by the maintainer on 2026-12-03. Decision 11 was put in the AppInbox rule's words: \"This writes outside AppInbox: rule 1 writes the repair-attempt row and the repair's send rows in the alm-outbound-admission store on the transport admission path … two values differ … What AppInbox would cost instead: not measured. Is that reading yours too?\" The reading it put, decision 11 of R10: \"The author's reading, for the maintainer to confirm: nothing is added, moved or widened. Rule 1 writes the repair-attempt row and the repair's send rows by the same paths, key builders and fields; two values differ: the attempt part of a relayed repair's send id names the receiver where it named the hop and the receiver, and a receiver's count is the highest request number charged. Rule 2 as built writes less: a terminal NACK that ends only its sender's part writes its history entry and nothing else. The registry is not changed and `npm run check:direct-writes` reports no difference. Options: (a) build it; (b) park the identity change as a new key.\" Those are the design decision's options; the confirmation's own options are not recorded. Answer: \"Yes: nothing added or widened (Recommended)\". Question C of R10 was ruled by the maintainer on 2026-12-03. It was asked because, as built, it raises the number of send-row writes on the transport admission path that one receiver can cause. The question, word for word: \"R10 (#1027), question C: how many retransmitted frames may one receiver's repair budget draw per message? This writes outside AppInbox: each retransmitted frame writes one send row in the sender's store on the transport admission path (registry entry alm-outbound-admission, approved with #986), which departs from the rule that every incoming database mutation goes through AppInbox. Before #1027 every served frame was charged, so one receiver drew at most 4 frames per message (maxRepairs 4). What AppInbox would cost instead for these rows: not measured. Two routes to one sender exist only over RTC, where the store is the page's own IndexedDB.\" Options: \"Serve each route (Recommended)\": as built; one charge per numbered request, a frame per route: at most 4 per route, so 8 frames and send rows on two routes where the cap was 4; an unnumbered request counts against the same budget, so 4 more are possible, on the WS server too; the only option under which one receiver can cause more writes per message than before; no code change. \"First route only\": at most 4 frames in all, the old cap; a lost frame waits for the receiver's renewal; code and tests change; another gate. \"Charge every frame, default 8\": at most 8 in all whatever the routes; the public default of maxRepairs changes; code and tests change; another gate. Answer: \"Serve each route (Recommended)\". The sent-position rows that each ordering report writes in the origin page's own store: T1 ruling 13, as the fallback-continuity plan records it: 2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the maintainer on 2026-12-03. Question: \"T1 slice 2 (#1030). Ruling 1 says the browser asks for the report on every ordered room send its WS leg carries under `rtc-with-ws-fallback`. But every WS first admission of a sequenced room send on a shared head (plain `ws` and `ws-then-rtc` too) adds its sequence to the room floor, and only a report takes it off. Which sends should ask?\" Options: \"Every WS-leg copy that states the origin's word (Recommended)\": the flag rides beside `originPriorSeqByRecipient` and `carrierPriorSeq` (`toALOutboundOriginOrdering`), so every send that adds itself to the floor asks; costs one live control per such row. \"Only under the strategy\": a plain `ws` or `ws-then-rtc` send adds itself to the floor and is never taken off until its message expires, so each RTC send on its track waits the full 1 s (P2) and stamps the floor. \"Keep `unreceiptedSeq` for sends that ask no report\": keeps two floor rules; the W2 stall stays for them. Taken: \"Every WS-leg copy that states the origin's word\", wider than ruling 1's wording. Measured cost at the origin (fix round, 2026-12-03): each report is one control admission and one sender-fenced commit writing a position row per reached recipient. A focused benchmark of ordered plain `ws` sends (`ack: 'none'`, 4 tracks, a 14-recipient audience, the report 20 ms after each admission) found: memory store, 400 sends at about 400/s: 800 commits instead of 400, no conflict, send admission p50/p95 0.9/1.2 ms on slice 2 with reports against 0.9/1.3 ms on slice 1; IndexedDB (fake-indexeddb), 100 sends at 50/s: about 70 sender-fence conflicts per 100 sends (none without reports), every report committed, send admission p50/p95/p99 3.2/6.4/17.3 ms against 3.1/4.8/17.2 ms on slice 1; IndexedDB at about 400/s saturates the fake store on either slice (about 17 of 400 sends admitted at once, the rest retained); reports add about 3 % to its conflicts. Cost if wrong: one live control per WS-leg sequenced room row outside the strategy; narrowing it later means a floor rule for sends that ask no report. Answer: \"Every WS-leg copy (Recommended)\", the option recorded above as \"Every WS-leg copy that states the origin's word (Recommended)\", as built. Put to the maintainer in the AppInbox rule's words: \"This writes outside AppInbox: each report the origin page receives is one control admission and one commit that writes a `sent-position` row per reached recipient in the page's own alm-outbound-admission store, on the transport admission path, which departs from the rule that every incoming database mutation goes through AppInbox; the wider the set of sends that ask, the more such commits. What AppInbox would cost instead: not measured.\" The dropped-position rows that an ordering report writes in the origin page's own store (toALOutboundDroppedPositionKey; T1 slice 5b, ruling 17, 2026-12-19): one row per audience member the report says the server did not send a handed-over sequence, holding the prior that sequence stated for it, so the recording carrier's next send reads the recipient below it; written in the same commit as the report's sent-position rows, which the sender version fences or, where the commit moves the track's room sent floor, that floor's guard (ruling 15), never moved once written, with the track's expiry. The room sent floor row has one more writer since the same slice: the recording carrier's own end of a hand-over (writeALOutboundMessageEnd) adds the handed-over sequence to it, under the sender fence and the floor's guard, in the end's commit; that end is the page's own first commit of the hand-over, started by its fallback controller, not an incoming message's admission; an end retained as end-message work adds nothing to the floor. The ruling's question, word for word: \"RTC connection (#1204), dropped recipient after a WS hand-over, asked again with the evidence above: which correction should be built?\" Options: \"Separate 'dropped' note (Recommended)\": the report writes a note per dropped message that the next send consults; entries stay forward-only; the next RTC send after a hand-over waits up to 1 s for the report; ~170 lines in 6 files; one new stored row kind with the same expiry as the entry it corrects; two readers changed; an early-expired note falls back to today's behaviour. \"Set the entry back\". \"Record only when RTC really sends\". Answer: \"Separate 'dropped' note (Recommended)\". Approved by the maintainer on 2026-12-19, to the question, word for word: \"RTC connection (#1204): This writes outside AppInbox. It departs from the rule 'AppInbox is mandatory for every incoming database mutation'. Rows written: one 'dropped-position' row per dropped recipient of a handed-over message, in the page's own ALM outbound store (browser IndexedDB or memory; no server database). Path: an incoming ordering report from the server, ALOutboundOrderingReportAdmission to toALOutboundOrderingReportCommit, in the same fenced commit as the existing sent-position rows. What AppInbox would cost instead: not measured (AppInbox is a server pipeline; this row is browser-local, as its registered sibling rows are). Do you approve the write?\" Options: \"Approve as built (Recommended)\", \"Refuse\". Answer: \"Approve as built (Recommended)\". Since the late-copy ruling of the same day (D1119, risk 1, \"Note only recipients RTC cannot have reached (Recommended)\"), the report writes no dropped-position row for a recipient the recording carrier's sent message row names in mayHoldPeerIds, and none when that row holds no such field; the report only reads that row. mayHoldPeerIds is a field on the existing sent message row (toALOutboundSentMessageKey; decodeALOutboundSentMessage refuses one naming a recipient the row does not record), not a new row kind, written by the recording carrier's own end of a hand-over (writeALOutboundMessageEnd, from the page's fallback controller) in the end's commit, which also completes, under its read's guard, each send row of the message no carrier claimed, as an admission past a superseded sequence already does. Both are their own approval (B), ruled on 2026-12-19. Question: \"RTC connection (#1204): This writes outside AppInbox. It departs from the rule 'AppInbox is mandatory for every incoming database mutation'. It widens an existing write: the hand-over's end commit, in the page's own ALM outbound store (browser IndexedDB or memory; no server database), now also (1) stamps a 'may hold' recipient list on the ended sent-position row and (2) completes the message's RTC send rows that are still new or awaiting their first retry, through the existing ended-sends path. Path: the RTC end of a hand-over, in one fenced commit. What AppInbox would cost instead: not measured (AppInbox is a server pipeline; these rows are browser-local). Do you approve the write?\" Options: \"Approve as built (Recommended)\", \"Approve the list, not the row completion\", \"Refuse\". Answer: \"Approve as built (Recommended)\".",
        "Among those rows, a latest-wins message's supersedence rows are keyed by its sender (packages/shared/alm/compute-al-supersedence-observation.ts#toALSupersedenceLatestKey, #toALSupersedenceReplacementKey): <namespace>:supersedence:latest:<senderId>:<supersedenceKey> and <namespace>:supersedence:replacement:<senderId>:<msgId>, where <senderId> is msg.id.senderId of the relayed or published message. They replace <namespace>:supersedence:latest:<supersedenceKey> and <namespace>:supersedence:replacement:<msgId>, written in the same commit on the same incoming paths; rows of the old shapes are not migrated; one whose key begins with a sender id and : can be read as that sender's row until it expires (one 5-minute TTL). Ruled by the maintainer on 2026-12-02, to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". To carry out your 2026-11-30 ruling \"Own streams only\", the latest-wins row the WS server's inbound admission store writes for an admitted frame, `<namespace>:supersedence:latest:<key>`, is written instead as `<namespace>:supersedence:latest:<senderId>:<key>`, where `<senderId>` is the sender the origin check proved. The row is written in the same commit, on the same incoming path (a WebSocket data frame through `WsQueueBoxServerSocketIngress` → `inboundRuntime.admitIncomingMessage` → `PSqlAdmissionWorkBackend.write`), by the approved store `alm-inbound-admission`. If you also answer yes to the replacement and outbound questions, the replacement row becomes `<namespace>:supersedence:replacement:<senderId>:<msgId>`, and the same two shapes apply in the approved store `alm-outbound-admission` for a relayed durable frame. Old rows are not migrated; they expire by their 5-minute TTL. What AppInbox would cost instead: not measured. Which do you choose? 1. Re-key the rows within the approved stores, on the same paths and commit, and record the new key shapes in the registry entries and the inbound README's stored keys (Recommended). 2. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport. 3. Do not change the stored rows: the ruling waits, and the pin's `it.fails` tests stay as they are.\", with the answer \"Re-key in approved stores (Recommended)\": \"Re-key the rows within the approved stores, on the same paths and commit, and record the new key shapes in the registry entries and the inbound README's stored keys.\" With it, on 2026-12-02: \"Scope outbound too (Recommended)\", \"At the store row key (Recommended)\", \"msg.id.senderId (Recommended)\" and \"Key it by sender (Recommended)\".",
        "The sent message row (al-outbound-admission-keys.ts#toALOutboundSentMessageKey; packages/shared/alm/outbound/admission/al-outbound-admission-validation.ts#ALStoredOutboundMessage) keeps, as the required field sendEffectIds, the id of every send row the message's dispatches wrote, each written in the commit that writes the send (compute-al-outbound-dispatch.ts#toSentMessageMutation). Each send row (an AL_OUTBOUND work row of kind send-prepared; packages/shared/alm/outbound/al-outbound-effect-validation.ts#decodeALOutboundSendEffect) keeps, as the required field servedRecipientPeerIds, the recipients its copy serves: on RTC the frozen audience's recipients in the first hop's subtree of the accepted and the replaced layout (packages/shared/multicast/dispatch-plan/to-rtc-served-recipient-peer-ids.ts#toRtcServedRecipientPeerIds), at most 256 and unique, or null when the plan states none, so the send serves every recipient the message records (every send this store writes: the WS server's plans state none). It is written in the commit that writes the send (compute-al-outbound-dispatch.ts#computePreparedEffects). A latest-wins admission that stamps its copy decides per recipient (sequencing/to-al-outbound-priors-past-superseded.ts#toALOutboundPriorsPastSuperseded): for the superseded message the recipient's prior names, it reads the sends that serve the recipient, and when every one is still NEW, RETRY or RESERVED it names the recipient past that message and in its own commit ends those sends (control/write-al-outbound-work-completions.ts#writeALOutboundEndedSends, under al-outbound-admission-effect-store.ts#readEndedSendIssues); a send gone or finished keeps the recipient's prior, and a send observed RESERVED, or moved since the read, makes the commit conflict and the admission start again. The WS server records positions at dequeue and never stamps, so on this store only the widened sent row and the widened send row are written; the ended sends are the browser store's. Rows of the old shapes are not migrated: an old sent row fails to decode until the expiry sweep removes it, and an old send row until its message's deadline, after which every read that decodes it in full drops it first. Ruled by the maintainer on 2026-12-08, to the question \"R7: a pose frame that gets replaced before it goes out can leave a member stuck. Each latest-wins frame names the sequence before it. If the replaced frames were never actually sent, the member waits forever for them (a permanent \"gap 2-3\"). The spike reproduced this three ways. The held-path rule fixes two of them, (a) and (c), with no new write. It names a held frame's own prior; it needs only two reads it already has, and it is guarded by the existing sender fence. Case (d) remains: the channel is full, the RTC origin has already written the frame's send row, and the send row waits in RETRY. The replacing admission cannot find that row. The stored sent row has no record of its send ids, and the work queue is read by exact key only.\n\nThis writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". Option 1 widens the sent row (ALStoredOutboundMessage, written at al-outbound-admission-mutations.ts:575-588) to keep the message's send effect ids, in the same admission commit. The replacing frame's admission commit then also ends the replaced message's send rows that are NEW or RETRY, under the existing observed-value guard (validateObservedWork). A send that is in flight (RESERVED) makes the admission conflict and retry until the send settles or its lease is reclaimed. These writes happen in the outbound admission of a latest-wins frame: in the browser's store at the RTC origin, and through the same shared code in the approved server store alm-outbound-admission. Old rows are not migrated. What AppInbox would cost instead: not measured. Which do you choose? Options: 1. Store send ids (Recommended) — Option 1b, with the held-path rule. The sent row keeps its send ids, so there is no extra write per send, only a larger row. The replacing commit ends the superseded sends under the existing guard. Costs about 2 extra work reads per replacement and a sent-row schema change. Closes (a), (c) and (d). 2. Mark on send — Option 2, with the held-path rule. The send guard becomes a conditional write that marks the sent row as transported, and the replacing commit fences on that mark. Costs one extra IndexedDB write on every pose frame at the RTC origin. Closes (a), (c) and (d). 3. Held rule now, (d) later — Option 4. Ship the held-path rule only: no write and no wait, and no proven path changes. (a) and (c) close; (d) stays a reproduced, recorded stall until a later ruling. 4. Positions at send time — Option 3. Move RTC recipient positions when the frame is sent, not when it is first admitted. Costs a position write per send, and the signed record (D712) either no longer matches the positions or must be re-signed at send. This changes the most proven behaviour.\", with the answer \"Store send ids (Recommended)\". The decision record is D795 of the ALM improvement plan.",
        "Widened by the maintainer on 2026-12-09, to the question \"R7, case (d) with more than one recipient.\n\nWhat is broken: a sender sends a pose frame to peers b and c, then replaces it with a newer frame. c got the old frame, but b's copy is still stuck in b's full channel. The code decides once per message: the old frame counts as sent because one copy (to c) arrived. So the new frame tells everyone \"wait for the old one first\". b never gets the old one, so it asks for the gap forever and never shows the new frame. Peers behind a relay (b forwards to d) stall the same way. Tests reproduce this, and main stalls the same way. Your ruling 1b (store the send ids) fixes the one-peer case only.\n\nThe WS fallback stall is fixed separately (tested), with no server change.\n\nThis writes outside AppInbox: option 1 changes what the approved ALM outbound store (alm-outbound-admission) writes. Rule departed from: \"AppInbox is mandatory for every incoming database mutation\"; this store is the approved transport admission path. Rows: each send row (and the PostgreSQL row on the server) stores which recipients it serves. Path: the dispatch's admission commit, which already writes that row, so no new write, only a larger row. Cost of going through AppInbox instead: not measured. Options 2 and 3 write nothing new.\n\nHow should the replacing frame decide what each recipient waits for?\n\nOptions:\n1. Store recipients (Recommended) — Each send row records the recipients it serves (b and d for the send to b). Each recipient then waits only for frames its own copy actually delivered. Exact for direct peers and relays, and it survives a change in the relay tree. Cost: a new stored field on the approved store's row, written in the same commit; old-shape rows fail to decode until they expire (no migration).\n2. First hops only — Decide per direct peer from the stored send rows. Nothing new is stored. Fixes the direct-peer case (b, c), but peers behind a relay (d) still stall the same way; that stays a recorded, reproduced limit.\n3. Use the current tree — Decide per recipient from the sender's current relay tree at the moment the new frame is admitted. Nothing new is stored. Fixes both cases while the tree is unchanged, but if the tree changed in between it can tell a recipient to skip a frame it already holds, which stalls it the same way (shown by a spike).\", with the answer \"Store recipients (Recommended)\". The decision record is D795 of the ALM improvement plan.",
        "Widened again by the maintainer on 2026-12-09: the pending admission work row (an AL_OUTBOUND work row of kind admit-message, effect id toALOutboundPendingAdmissionId; packages/shared/alm/outbound/al-outbound-pending-admission.ts#ALOutboundPendingAdmission, decoded by packages/shared/alm/outbound/al-outbound-effect-validation.ts#decodeALOutboundPendingAdmission) keeps, as the required field servedRecipientPeerIds, one served-recipient list per prepared copy as its plan stated it at planning time, each at most 256 and unique, exactly one per copy (validate-al-outbound-dispatch.ts#validateALOutboundPlannedServedRecipients), or null when the plan states none (every pending row this store writes: the WS server's plans state none). It is written by retainALOutboundPendingAdmission in its existing queue-only transaction, and a replay (al-outbound-message-effects.ts#toALOutboundRetainedDispatchPlan) writes its send rows from it. Rows of the old shape are not migrated: an old pending row fails to decode until its message's deadline, after which every read that decodes it in full drops it first. Ruled to the question \"R7 (#1133), one case left: a replayed kept admission.\n\nWhat it is: when a sender's admission commit keeps conflicting, the send is parked as a pending row and replayed later, possibly after a page reload, from that row alone. Your earlier ruling \"Store recipients\" made each send row record which recipients its copy serves. A replayed send can't compute that: it depends on the relay tree at the original planning time, which isn't stored. So its send rows record 'unknown', which counts as serving everyone. A later newer frame then tells a recipient whose copy is still stuck to wait for the old frame first, and it stalls the same way case (d) did. A test reproduces it.\n\nThe two fixes that write nothing do not work. Rebuilding at replay fails because the layouts aren't stored. Keeping the sets in memory fails because a reloaded page replays from the row alone.\n\nThis writes outside AppInbox: option 1 widens what the approved ALM outbound store (alm-outbound-admission) writes. Rule departed from: \"AppInbox is mandatory for every incoming database mutation\"; this store is the approved transport admission path. Row: the pending admission work row (kind admit-message, written by retainALOutboundPendingAdmission after the commit attempts conflict). It gains one served-recipient list per copy, up to 256 ids each. In the browser that is IndexedDB; the server reaches the same shared code via PostgreSQL, but its plans write null. Path: the existing queue-only transaction that already writes that row, so it is not a new write, only a larger row. Like the send row, a pending row written before deploy fails to decode until it expires (no migration). Cost of going through AppInbox instead: not measured. Options 2 and 3 write nothing new.\n\nHow should a replayed kept admission record whom its copies serve?\n\nOptions:\n1. Store on pending row (Recommended) — The pending row records each copy's served recipients at planning time, and the replay uses them. Exact, and survives a reload. Cost: a larger pending row in the approved store, written in its existing transaction; old pending rows fail to decode until they expire.\n2. Keep as stated limit — No change. After a replayed kept admission, a recipient whose copy is still stuck can stall on the next newer frame, as in case (d), until the old copy arrives or the message expires. Rare: it needs repeated commit conflicts. It is documented as limit (d), and the red test becomes a pinned limit.\n3. Replay serves none — The replayed send claims to serve nobody. Nothing new is stored. The stall clears, but a recipient that did get the replayed frame loses its place: one replacement later it sends a needless gap NACK and gets a dropped frame re-sent. A test shows this.\", with the answer \"Store on pending row (Recommended)\". The decision record is D795 of the ALM improvement plan.",
        "resource_inbox work rows of the topics AL_OUTBOUND, AL_OUTBOUND_MESSAGE and AL_OUTBOUND_IDENTITY, and rows of type WS_OUTBOX, written in the commits of PSqlAdmissionWorkBackend.write; AL_OUTBOUND work rows are also written by workPort.retainIfAbsent through the backend's own queue (outbound/control/al-outbound-control-admission.ts, outbound/message-end/al-outbound-lane-message-end.ts), outside those commits.",
        "The renewal of a claim (D1117): the start_ts of a RESERVED resource_inbox work row of this store, set to the store's own clock (now() at time zone 'UTC'), only while the row is still RESERVED exactly as the claim observed it and its expire_ts falls after the new lease's end and half a lease more (now() plus one and a half work leases, the bound computeALWorkRenewalOutliveMs in packages/shared/alm/work/al-work-queue-port.ts passes; D1117 ruling 9, 2026-12-18, \"Renewal stops at the rows' end (Recommended)\", and ruling 10, 2026-12-19, \"Stop half a lease earlier (Recommended)\"), so a renewal never carries a lease to within half a lease of its row's end; nothing else in the row moves. It is one autocommit statement on the backend's own queue, outside PSqlAdmissionWorkBackend.write (packages/shared-server/queuebox/postgres/replace-observed-resource-inbox-entry.ts#renewObservedResourceInboxReservations, through packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.renewReservations). Path: ALWorkLoop (packages/shared/alm/work/al-work-loop.ts), from its renewal timer or between a batch's claims -> packages/shared/alm/work/al-work-claim-leases.ts#ALWorkClaimLeases.renew -> ALWorkQueuePort.renewAll (packages/shared/alm/work/al-work-queue-port.ts#renewALWorkLeases) -> renewReservations; the loop runs from a queue row or a timer, but a batch can start from committed() on an incoming WS path. Ruled by the maintainer on 2026-12-18, to the question \"This writes outside AppInbox. It departs from the rule 'AppInbox is mandatory for every incoming database mutation'. Rows: start_ts on the resource_inbox rows of alm-inbound-admission, alm-outbound-admission and alm-receipt-record, set only if the row is still reserved as observed. Path: ALWorkLoop -> renewAll -> renewReservations; a batch can start from committed() on an incoming WS path. What AppInbox would cost instead: not measured. May the ALM work loop renew its own claims by this write?\" Options: \"Approve the write (Recommended)\" (approve it in the registry entries that already record these stores' claims and releases; alm-receipt-record stays under review), \"Route through AppInbox\", \"No new write\". Answer: \"Approve the write (Recommended)\". What AppInbox would cost instead: not measured. As the design records the question as it was put: \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". Rows written: the `resource_inbox` rows of the stores `alm-inbound-admission`, `alm-outbound-admission` and `alm-receipt-record`; only `start_ts` is set, to the store's own clock, and only on a row still RESERVED as this loop observed it. Path: `ALWorkLoop` (`packages/shared/alm/work/al-work-loop.ts`) → `ALWorkQueuePort.renewAll` → each store's `renewReservations`. The loop runs from a queue row or a timer, but a batch can start from `committed()` on an incoming WS path. What AppInbox would cost instead: not measured. The question: \"May the ALM work loop renew its own claims by this write?\"\" Its options: \"Approve it in the registry entries that already record these stores' claims and releases; `alm-receipt-record` stays under review (Recommended).\"; \"Route it through AppInbox.\"; \"No new write: release each claim as it ends instead.\" The ruling approves this one write on this path in this store's entry and nothing else; it changes no store's review.",
        "The release of a finished claim at the renewal that would let it lapse (D1138): the release of a RESERVED resource_inbox work row of this store, the same write the work loop's batch end makes for it (ALWorkQueuePort.releaseAll, packages/shared/alm/work/al-work-queue-port.ts#releaseALWorkClaims), only while the row is still RESERVED exactly as the claim last renewed it, written once, at the renewal past the claim's 60 s hold ceiling or the renewal the store refused for the row's end, and not again at the batch's end. Before it, a finished claim the store refused is read back (ALWorkQueuePort.readEntry), which writes nothing. Path: ALWorkLoop (packages/shared/alm/work/al-work-loop.ts), from its renewal timer or between a batch's claims -> packages/shared/alm/work/al-work-claim-leases.ts#ALWorkClaimLeases.renew -> #ALWorkClaimLeases.releaseLapsing -> ALWorkQueuePort.releaseAll; the loop runs from a queue row or a timer, but a batch can start from committed() on an incoming WS path. Ruled by the maintainer on 2026-12-22, to the question, as #1227 put it and the coordinating session showed it on a card: \"**ALM work loop, finished claim past the hold ceiling.** A work-loop batch releases the claims it finished only when the batch ends. A batch held longer than about 50 s loses the claims it finished early, and a later batch, or another server instance, runs them again. Shown end to end, on memory and on PostgreSQL: a server topic listener that takes 75 s makes the server run the listener of an earlier message 2 times, and 3 times with two instances that both wait; the recipient's socket carries the message as often, and its browser app hears it once. Shown in unit tests only: an RTC send goes out twice. On record in hosted runs: one batch over 50 s, with no finished work repeated. What should close it? This writes outside AppInbox for options 1a, 1b and 2. The rule it departs from is that every incoming database mutation goes through AppInbox. The server's three ALM work queues (`alm-inbound-admission`, `alm-outbound-admission`, `alm-receipt-record`; one table, `resource_inbox`) are written on the transport admission path; `alm-receipt-record` is still `under-review`. Rows written: the release of each claimed work row, by the work loop's `releaseAll` on those queues, and in the browser the same release on IndexedDB. Only how often it is written changes: no new row, caller or path. What AppInbox would cost instead: not measured, because a work row's release is a write of the queue that reserved it, and AppInbox releases its own entries the same way.\" Options, as #1227 put them: \"1a. **Release a finished claim at the renewal that would lapse it, at the ceiling and at the row's end (Recommended).** The claim-leases owner writes the release where it would otherwise drop the claim. Consequence: closes the repeat on every lane and on grouped claims; the 60 s ceiling, the lapse of a claim still running, and rulings 9 and 10 stay as ruled. One existing diagnostics test changes unless the build can tell a row's end from a takeover: a finished claim lost near its row's end may be counted `completed`. Measurement: end to end the earlier message runs 1 time in 8 runs of 8 (memory, PostgreSQL, two instances); the three red tests and 13 review cases pass; at most 2 release writes a batch for claims reserved together, each 3 round trips on PostgreSQL (6 to 9 ms on loopback); a batch under 50 s writes what it writes today.\" \"1b. **The same, at the ceiling only.** Consequence: as 1a, and every existing test stays green (237 files). A claim finished early whose row ends inside the batch still lapses unreleased and can run again in the last 10 to 15 s of its row's life; that is written into the limits page.\" \"2. **Release a finished claim when it finishes.** Consequence: closes it. Drops the one-write-per-batch rule D1098 kept; 13 tests in 5 files go red and are rewritten. Measurement on PostgreSQL: 3 round trips per claim, 48 a batch of 16 where today there are 3; a lane drains 200 to 272 rows a second where today it drains 610 to 976.\" \"3. **Exempt finished claims from the lapse.** No new writes. A batch that never ends keeps its finished `not-ready` and `retry` rows reserved, the stall D1117 closed (shown), and it changes ruling 8's behaviour.\" \"4. **State it as a limit.** Nothing changes in the product. The limit text in section F goes into the limits page; the three red tests are rewritten to pin the repeat.\" The card showed 1a, 1b, 2 and 4; option 3 was in the coordinating session's earlier chat presentations and not on the card. Answer: \"1a (Recommended)\". What AppInbox would cost instead: not measured. As built, the write's caller is a function the check lists on its own, ALWorkClaimLeases.releaseLapsing, where the question said \"no new row, caller or path\": the rows, the port method and the path into the port are the ones the batch's release uses. A second question followed on 2026-12-22, put to the maintainer by the coordinating session: \"#1227 (option 1a, as built). This writes outside AppInbox. It departs from \"AppInbox is mandatory for every incoming database mutation\", and from the words you approved 1a on: \"no new row, caller or path\". Rows written (unchanged): the release of a RESERVED `resource_inbox` work row of `alm-inbound-admission`, `alm-outbound-admission` and `alm-receipt-record`, to the disposition its finished outcome owes, only while still reserved exactly as last renewed. Path as built: `ALWorkLoop` renewal -> `ALWorkClaimLeases.renew` -> `ALWorkClaimLeases.releaseLapsing` (new function) -> `ALWorkQueuePort.releaseAll` -> PostgreSQL `PSqlQueueBox.releaseEntries` (one transaction, 5 statements). What is new: the direct-write check lists `releaseLapsing` as a caller of its own, registered as `downstream-work` like the renewal's. Frequency: none in a batch under about 55 s; otherwise typically one extra write per batch. AppInbox cost instead: not measured. Do you approve the caller as built?\" Options: \"Approve the caller as built (Recommended)\": \"`ALWorkClaimLeases.releaseLapsing` is registered as a `downstream-work` caller; rows, path into the port and frequency as approved under 1a. The registry shows which owner starts the write, as it does for the renewal you approved in D1117.\" \"Keep the loop as the only release caller\": \"The leases call back into the work loop and the loop's existing release function writes. No added registry entry (the existing one is re-keyed). About 15 to 25 lines moved, estimated, not built; same rows, timing and number of writes. The session judges it less clear: it changes only the name the check prints.\" \"Withdraw the write\": \"Back to the earlier options for the hold ceiling; 1a is not built this way.\" Answer: \"Approve the caller as built (Recommended)\". The ruling approves this one write on this path in this store's entry and nothing else; it changes no store's review.",
        "Among those work rows, the dispatch's commit (packages/shared/alm/outbound/compute-al-outbound-dispatch.ts#computeAckTrackingWrites, through packages/shared/alm/outbound/control/write-al-outbound-work-completions.ts#writeALOutboundWorkCompletions in ALOutboundAdmissionStore.writeCommit) marks COMPLETED the AL_OUTBOUND ack-timeout row of an open receipt whose deadline it moves, and the current one of a receipt it completes, when that row is still NEW or RETRY. On the WS server that commit runs on the incoming NACK and repair path (acceptServerControl -> outboundRuntime.acceptControlMessage -> a repair-hint claim -> ALOutboundRepairRetransmission.commitRepairPlan -> dispatchAdmission.commit) and on the incoming frame path (enqueueOutboxIfAbsent -> outboundRuntime.enqueueIfAbsent -> the dequeue-message claim's dispatch). Ruled by the maintainer on 2026-12-08, asked twice. The first asking, with the options \"Complete in dispatch commit (Recommended)\", \"Keep as a stated limit\", \"Browser stores only\" and \"All ALM writes via AppInbox\", was answered \"Not sure what we are fixing here. Explain\". The second asked \"Item 26 (e): should the commit that moves a receipt's deadline also cancel the old timer? On the server this is a write outside AppInbox: one status update in the approved ALM transport store, on the incoming NACK, repair and frame paths. The cost of doing it through AppInbox instead was not measured.\" with the options 1. \"Cancel old timer (Recommended)\": Option 1. The dispatch's commit marks the superseded ack-timeout COMPLETED, and the current one when the receipt completes. This runs in the approved store alm-outbound-admission, and the registry's rows text names it. Cost: one read and at most one update per re-tracking dispatch, and a test on memory, IndexedDB and PostgreSQL. 2. \"Keep as a stated limit\": Option 2. No code. The limits page states one no-op work item per moved deadline. 3. \"Browser stores only\": Option 3. The browser stores cancel the old timer; the server keeps the no-op item. Cost: a store-specific branch in a shared commit. 4. \"All ALM writes via AppInbox\": Option 4. Move every ALM runtime write behind AppInbox, which redesigns the server's transport. It was answered \"Cancel old timer (Recommended)\"."
      ],
      "incomingPaths": [
        "A WebSocket frame that the router republishes with an outbox fan-out, a client unicast that names no room included: WsQueueBoxServerService.enqueueOutboxIfAbsent -> outboundRuntime.enqueueIfAbsent. The client unicast that names no room is R21's delivery, ruled by the maintainer on 2026-11-29 to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". With the ruled fix (PR 990) the router publishes a room-less client unicast on its topic's own fan-out, as it does a room unicast. On a topic that declares `fanout: 'outbox'`, that enqueues it: the server's outbound store rows (`alm-outbound-admission`, under review: message owner, versions, sent message and the other runtime_state_store rows of its key builders) and resource_inbox rows AL_OUTBOUND and WS_OUTBOX, one message each. Path: a WebSocket frame the router republishes with an outbox fan-out, WsQueueBoxServerService.enqueueOutboxIfAbsent -> outboundRuntime.enqueueIfAbsent, in PSqlAdmissionWorkBackend.write's own transaction; AppInbox is not involved. On main such a unicast was forwarded and wrote none of these rows, so this path is reached by a new family of frames. No topic in the repository takes it for a normal client today (api-v1 and the games default to live-only; the CRDT topics have a non-live fan-out but browsers only broadcast on them), so it is reached by a server application's own outbox topic or by a crafted frame. What AppInbox would cost instead: not measured. Do you approve this write?\" Options: \"Approve: the topic's fan-out governs (Recommended)\": \"One rule for every unicast: a room-less unicast on an outbox topic is enqueued as a room unicast on that topic is, written outside AppInbox on the registered path and under the same review as the store. On a `none` topic it is handed to the server's handlers and written to nobody. The README, the registry's path text and the pull request state the widening.\"; \"Live notice whatever the fan-out\": \"A room-less unicast always travels as the live notice, also on an outbox or `none` topic. No database write. It needs a special case in the router's route for this one family, and an outbox topic's unicast outside a room is then not durable.\"; \"Refuse it on such a topic\": \"A room-less client unicast on a topic whose fan-out is not live-only is refused at admission with a NACK. No database write. Delivery on live-only topics is as ruled.\"; \"Through AppInbox\": \"The enqueue of such a unicast runs as an AppInbox command. No write outside AppInbox. Cost not measured: a transaction and a queue wait per unicast, and a second enqueue path beside the one room sends on outbox topics keep using.\" Answer: \"Approve: the topic's fan-out governs (Recommended)\". The 1.0 plan records with the answer: The store stays `under-review`. The store has been `approved` since #986; the record does not state whether that changes how this approval reads.",
        "An incoming ACK, NACK or repair control addressed to the server: acceptServerControl -> outboundRuntime.acceptControlMessage(message, 'peer'). A not-yet-in-sync NACK that owes a retry writes the retry's nack-retry work row and its retry record <namespace>:not-yet-in-sync-retry:<msgId> in that NACK's own admission transaction (ALOutboundControlAdmission.writeControlAdmission), fenced on the message version and the observed work rows, and moves no sender version <namespace>:version:<senderId>: the separate retry commit that bumped it is removed (D1111, ruled by the maintainer on 2026-12-18, \"(a) One transaction (Recommended)\").",
        "A control the server sends back whose target has no socket on this instance: sendControlMessages (ws-queue-box-server-service.ts) -> WsQueueBoxServerControlDelivery.sendControlMessages -> outbound.enqueueIfAbsent (ws-queue-box-server-control-delivery.ts).",
        "An advisory NACK the WS server sends back on an incoming data frame, when its sender has no socket on this instance and a cluster publisher exists: WsQueueBoxServerInboundAuthority.sendAdvisoryNack (ws-queue-box-server-inbound-authority.ts; for a frame its authority cannot judge yet, called by WsQueueBoxServerSocketIngress.acceptDecodedMessage only after the park answers pending-admission) -> WsQueueBoxServerControlDelivery.sendControlMessage -> .writeClusterOutboxRow -> outbound.enqueueIfAbsent (ws-queue-box-server-control-delivery.ts).",
        "A receipt control at the admission of a receipted data frame, a client unicast that names no room included: admitAuthorizedMessage (ingress/ws-queue-box-server-socket-ingress.ts) -> receipts.writeAdmittedReceipt -> the receipt aggregation's enqueueOutbox (ws-queue-box-server-receipt-aggregation.ts), wired to outboundRuntime.enqueueIfAbsent in ws-queue-box-server-service.ts. The client unicast that names no room is R21's receipt of one, ruled by the maintainer on 2026-11-29 to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". The receipt of one you ruled for a room-less unicast would write, on the WS server's incoming paths: (1) in the receipt record (`alm-receipt-record`, under review): one head row per receipted room-less unicast and one confirmation row for its addressee in runtime_state_store, plus resource_inbox work rows AL_RECEIPT_DEADLINE and AL_RECEIPT_ENDED; (2) in the server's outbound store and outbox (`alm-outbound-admission`, under review): the rows of the terminal receipt sent to the origin, and of an `admitted` no socket took, with one WS_OUTBOX row each. Paths: a WebSocket data frame, admitAuthorizedMessage -> receipts.writeAdmittedReceipt; an incoming ACK control, onControlMessage -> receipts.acceptControlMessage; the record's worker at the deadline. Transaction: PSqlAdmissionWorkBackend.write opens its own; AppInbox is not involved. Today these rows are written for room sends only, so this widens both writes to a new family of messages. What AppInbox would cost instead: not measured. Do you approve this write?\" Options: \"Approve, same review (Recommended)\": \"The room-less unicast's receipt uses the receipt record and the receipt's outbound rows, written outside AppInbox, and both stay under the AppInbox review with the stores: whatever the review rules for the room receipt applies to this family too. One receipt implementation, and an ACK that reaches another server is counted in the record every server shares. The pull request and the registry state the widening.\"; \"Through AppInbox\": \"The opening, each counted ACK and the end of a room-less unicast's receipt run as AppInbox commands. No write outside AppInbox. Cost not measured: at least a transaction and a queue wait at admission, at the ACK and at the end, and a second receipt implementation beside the record that room sends keep using.\"; \"No receipt, refuse instead\": \"Withdraw the receipt of one: a room-less unicast that asks a receiver receipt is refused at admission with a NACK. No database write at all. Delivery across servers is built as ruled.\" Answer: \"Approve, same review (Recommended)\". The 1.0 plan records with the answer: The approval covers this family's rows in the two stores and nothing else; both stores stay `under-review`, and the registry and the receipt pull request state the widening. Since #986 the outbound admission store is `approved` on the transport admission path and the receipt record stayed `under-review` until D1232 approved it too; whether that changes how this approval reads is not stated in the sources read. On the same path, a refused receipted copy of a live id (a receiver or group-leader room send under another dedup key), answered as a same-key duplicate, writes the WS_OUTBOX row of its second admitted receipt when the origin has no socket on the answering instance (the live-id refusal of #1018); ruled by the maintainer on 2026-11-29, as #994's description records the question word for word: Question: \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". Answering a refused receipted copy (`receiver` or `group-leader` room send) of a live id as a same-key duplicate gives it a second `admitted` receipt from the unchanged head; when the origin has no socket on the answering instance, that receipt is one `WS_OUTBOX` row in the approved `alm-outbound-admission` store, a row such a copy does not write today. Path: a WebSocket data frame, `WsQueueBoxServerSocketIngress.admitAuthorizedMessage` → `WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt` with `duplicate` → the outbound owner's enqueue, in that store's own transaction, under its existing fences; the receipt record is not written. It is the path a same-key duplicate already takes. No row family, caller or incoming path is added. What AppInbox would cost instead: not measured. Which do you choose?\" Options: \"Approve it (Recommended)\": \"Approve the receipt row under the approved `alm-outbound-admission` store, on the path a same-key duplicate already takes.\"; \"Behind AppInbox\": \"Decide and write this receipt behind AppInbox: question 1 option (c) of the AppInbox direct-writes review, \"Move every ALM runtime write behind AppInbox, a redesign of the server's transport\".\"; \"No receipt for it\": \"Do not add the write: answer such a copy `duplicate` with no wire answer, even for a receipted send (unlike a same-key copy of the same id).\" Answer: \"Approve it (Recommended)\"."
      ],
      "transaction": "PSqlAdmissionWorkBackend.write opens its own transaction with this.sql.begin; AppInbox is not involved. The store also writes resource_inbox through the backend's own queue (backend.workQueue, a PSqlQueueBox on the root handle, handed out by createPSqlALOutboundRuntimeStores): retained work through workPort.retainIfAbsent, and claims, renewals and releases (work/al-work-queue-port.ts; the renewal is stated under rows). queueWriteCallers records the port's own calls and every call of a write method of ALWorkQueuePort, so a new caller of the port is a new surface. The settlement of the server's own receipt row, the receipt aggregation's acceptServerReceipt wired to outboundRuntime.acceptReceipt in ws-queue-box-server-service.ts, is downstream work: only the receipt record's ended work reaches it, through packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.admitServerReceipt, which writeEndedReceipt calls and settleServerRow calls for the ended work's terminal receipt alone, a client unicast that names no room on an outbox topic included: its settlement replaces the server's pending receipt row and, after three commit conflicts, retains one parked control (an AL_OUTBOUND work row) replayed until it commits or expires. That settlement for a client unicast that names no room was ruled by the maintainer on 2026-11-29 to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". With the rule lifted, a receipted room-less unicast on an `outbox` topic is enqueued as a room unicast there is, and its terminal receipt then settles the server's own pending receipt row: one runtime_state_store row of `alm-outbound-admission` (under review) is replaced with the expected, confirmed and outside sets and a retention expiry. If that write loses three commit conflicts, the receipt is retained as one parked control, an AL_OUTBOUND resource_inbox work row, and replayed until it commits or expires. Path: the receipt record's worker ends the head -> the aggregation's writeEndedReceipt -> acceptServerReceipt -> outboundRuntime.acceptReceipt, in PSqlAdmissionWorkBackend.write's own transaction; AppInbox is not involved. Today these rows are written only for room sends on an outbox topic. No topic in the repository takes this path for a normal client. What AppInbox would cost instead: not measured. Do you approve this write?\" Options: \"Approve, same review (Recommended)\": \"The settlement and its parked control are written outside AppInbox on the existing paths, as for a room send on an outbox topic, and stay under the review with the store. One receipt implementation. The pull request and the registry's path text state the widening.\"; \"Through AppInbox\": \"The settlement of a room-less unicast's pending row runs as an AppInbox command. No write outside AppInbox. Cost not measured: a transaction and a queue wait per ended receipt, and a second settlement path beside the one room sends keep using.\"; \"Refuse on an outbox topic\": \"Lift the rule for live-only topics only: a receipted room-less unicast on an outbox topic is refused at admission with a NACK. No new write; the receipt of one works wherever api-v1 and the games send today.\" Answer: \"Approve, same review (Recommended)\". The 1.0 plan records with the answer: The store stays `under-review`. The store has been `approved` since #986; the record does not state whether that changes how this approval reads.",
      "review": {
        "state": "approved",
        "question": "This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for incoming database mutations\". Question 1 of plans/active/app-inbox-direct-writes-review.md, asked again because the 2026-11-29 confirmation left out option 3. The older ALM transport stores (C1 to C5). The inbound admission store, the outbound admission store and their work rows are written directly on incoming WS frames, through the ALM backend's own transaction and through its work queue, on a PostgreSQL cluster for every admitted message except a small RTC signal. By your definition of 2026-11-27 these are database writes on an incoming path: a transport's own rows count. No document names them as an exception and no decision row records them as approved. What AppInbox would cost instead: not measured. Which do you choose?\n\n1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a registry, a contract test and a guard (recommended by the review).\n2. (a) Confirm them as a stated exception by name in each rule document and a registry.\n3. Change nothing for them: no sentence and no confirmed registry entry. The rule documents and the code then still disagree, the guard goes on listing them as under review, and exit criterion 8 of the 1.0 plan cannot be marked as it is written.\n4. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport.\n5. Rule on the transport's own rows (dedup, ordering, retransmission, work) by 1 or 2, and separately on the rows section 2 calls application-visible: the exclusive claim and the frozen audience in the inbound store, and the pending-ACK row in the outbound store.\n\nThe tool shows four choices at a time: pick 1, 2 or 3 here, or the last choice to choose between 4 and 5 in part 2.",
        "options": [
          {
            "label": "1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a registry, a contract test and a guard (recommended by the review).",
            "description": "The doctrine gains a second, bounded mutation path, with its own written requirements, a registry of the stores on it, a contract test every such store must pass, and a guard that fails when a store, or a new caller of a store's write or work queue, appears outside the registry. The rule sentence then says: AppInbox, or a registered store on the second path, and nothing else."
          },
          {
            "label": "2. (a) Confirm them as a stated exception by name in each rule document and a registry.",
            "description": "One sentence after the rule in each document that states it, naming the ALM runtime stores on the WS server by store, with the list in a registry. It leaves the misses of section 5 as they are."
          },
          {
            "label": "3. Change nothing for them: no sentence and no confirmed registry entry. The rule documents and the code then still disagree, the guard goes on listing them as under review, and exit criterion 8 of the 1.0 plan cannot be marked as it is written.",
            "description": "The two stores stay under-review in the registry and no document changes for them."
          },
          {
            "label": "4. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport.",
            "description": "4. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport. 5. Rule on the transport's own rows by 1 or 2, and separately on the application-visible rows. Part 2 asks you to choose between them."
          },
          {
            "label": "5. Rule on the transport's own rows (dedup, ordering, retransmission, work) by 1 or 2, and separately on the rows section 2 calls application-visible: the exclusive claim and the frozen audience in the inbound store, and the pending-ACK row in the outbound store.",
            "description": "4. (c) Move every ALM runtime write behind AppInbox, a redesign of the server's transport. 5. Rule on the transport's own rows by 1 or 2, and separately on the application-visible rows. Part 2 asks you to choose between them."
          }
        ],
        "recommended": "1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a registry, a contract test and a guard (recommended by the review).",
        "costOfAppInbox": "not measured",
        "answer": "1. (d) Keep them, as a named second mutation path in the doctrine with written requirements, a registry, a contract test and a guard (recommended by the review).",
        "answeredOn": "2026-11-29"
      },
      "exceptions": [
        {
          "id": "alm-outbound-admission/pending-ack-refused-list",
          "state": "approved",
          "rows": [
            "runtime_state_store: the pending-ack row of a receipted send in the outbound admission namespace, keyed by toALOutboundOriginMessageKey with row 'pending-ack' (packages/shared/alm/al-runtime-state-snapshots.ts#ALOutboundPendingAckSnapshot), widened by one field, refusedPeers: each expected peer that refused the message in its own word with its terminal NACK reason, one entry per peer, the first refusal standing. It is written by ALOutboundControlAdmission.writePendingAckChange in the transaction PSqlAdmissionWorkBackend.write opens; its first guard is the message's owner and version fence the control's commit checks first."
          ],
          "rowFamilies": [
            "packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts#toALOutboundOriginMessageKey"
          ],
          "surfaces": [
            "admissionBackendWrites packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.writeControlAdmission",
            "transactionOpeners packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#PSqlAdmissionWorkBackend.write",
            "nonTransactionHandleFeeds packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#writePSqlAdmissionCommit"
          ],
          "writes": [
            {
              "owner": "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.writePendingAckChange",
              "callers": [
                "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.applyControlAdmission"
              ],
              "selfCalls": [],
              "portCalls": {
                "remove": 1,
                "set": 1
              }
            }
          ],
          "incomingPaths": [
            "An incoming NACK control addressed to the WS server: packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.acceptControlMessage -> acceptServerControl (ws-queue-box-server-service.ts) -> outboundRuntime.acceptControlMessage(message, 'peer') -> packages/shared/alm/outbound/al-outbound-repair-admission.ts#ALOutboundRepairAdmission.acceptControlMessage -> packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.admit -> .writeControlAdmission -> .applyControlAdmission -> .writePendingAckChange, in the store's own transaction; the same NACK, parked after three lost commits, replays through ALOutboundRepairAdmission.replayControlAdmission -> ALOutboundControlAdmission.admit."
          ],
          "excludedPaths": [
            "The other writes of the pending-ack row (the dispatch's set-pending-ack through ProviderBackedALOutboundAdmissionStore.writeCommit, the ACK-timeout window, an ACK or outside-audience answer through the same control commit, and the server's receipt settling the row through ALOutboundReceiptAdmission, packages/shared/alm/outbound/control/compute-al-outbound-receipt-admission.ts#computeALOutboundReceiptAdmission): covered by the store's approval of 2026-11-29; they carry the refused list forward or take a peer's entry out, and never add one.",
            "The trusted server's terminal NACK and a relay's rejection: they remove the row, as before, and record no refusal.",
            "The receipt record (alm-receipt-record) and the server's receipt control ALReceiptPayload: not widened; question B was answered \"Stated limit for 1.0 (Recommended)\".",
            "A browser's IndexedDB receipt row (an RTC origin's, or a WS client's from the server's receipt, whose refused list is always empty): a browser's own local record, outside the rule, which is about the server's database."
          ],
          "criteria": [
            "One field on an existing row: no new row, key, work kind, store, write call or incoming path (packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.writePendingAckChange).",
            "Only a peer's own-word terminal NACK, while the receipt owes that peer, adds an entry (packages/shared/alm/outbound/transition-al-outbound-pending-ack.ts#computeALOutboundPeerRefusalWrite).",
            "The decoder requires the list and fails closed on any other shape (packages/shared/alm/outbound/admission/al-outbound-admission-validation.ts#decodeALOutboundPendingAck).",
            "What AppInbox would cost is not measured (approval.costOfAppInbox)."
          ],
          "conditions": [
            {
              "id": "R1",
              "statement": "The refused list is written only into the pending-ack row, by the control's own conditional commit, which appends the NACK to the message's control history as every admitted NACK is; a refusal ends the receipt at the commit that leaves it owing nobody but refused peers.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/alm/outbound/al-outbound-terminal-nack-receipt-end.test.ts",
                  "name": "ends the receipt at the third refusal when all three refuse"
                },
                {
                  "path": "packages/tests/shared/alm/outbound/al-outbound-terminal-nack-receipt-end.test.ts",
                  "name": "keeps the repair-attempt row and the ACK timer through a refusal that ends nothing"
                },
                {
                  "path": "packages/tests/shared/alm/outbound/compute-al-outbound-control-admission.test.ts",
                  "name": "records the refusal and leaves the receipt's timer, the repair attempt, the first-hop wait and the message as they are"
                }
              ]
            },
            {
              "id": "R2",
              "statement": "No migration and no reader of the old shape: a row written before the refused list existed fails closed as a corrupt record.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/alm/outbound/admission/al-outbound-admission-validation.test.ts",
                  "name": "refuses a row written before the refused list existed as a corrupt row"
                },
                {
                  "path": "packages/tests/shared/alm/outbound/al-outbound-terminal-nack-receipt-end.test.ts",
                  "name": "is a corrupt record: a control for its message throws, its ACK timer ends for good, and the sender is told nothing more"
                }
              ]
            },
            {
              "id": "R3",
              "statement": "On the WS server a session's refusal stays in the server's own row: the other sessions are still retransmitted to, and the origin's receipt is unchanged.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-terminal-nack-receipt-end.test.ts",
                  "name": "retransmits to the other session alone at the ACK timeout once one answered a terminal NACK"
                }
              ]
            }
          ],
          "endTriggers": [
            "Any other stored change for the refused class: a new row, key, work kind, store, write call or incoming path, or a widened receipt record or receipt control, is asked first under \"Writes outside AppInbox\".",
            "The write widens: writePendingAckChange gains a caller, a self call or a port call (direct-write.exception-changed)."
          ],
          "approval": {
            "question": "Rule 2 of decision 10 is built from the stored NACK history, with four stated limits. Keeping the refusal in the receipt row removes three of them: the receipt ends at the last confirmation's commit, a refusal cannot fall out of a bounded history, and the public receipt can list every refused recipient. It widens the `pending-ack` row of the WS server's outbound store by one field, written on an incoming NACK outside AppInbox. Which do you choose?",
            "options": [
              {
                "label": "Widen the row (Recommended)",
                "description": "the field, the public refused lists on the acknowledgement fact and the receipt evidence, and `hop-refused` naming every refusal, with the registry entry's row list restated"
              },
              {
                "label": "Keep the history reading",
                "description": "nothing stored changes and the four limits stand for 1.0"
              },
              {
                "label": "Move the receipt row's writes behind AppInbox",
                "description": "a redesign of the server's control path, cost not measured"
              }
            ],
            "recommended": "Widen the row (Recommended)",
            "costOfAppInbox": "not measured",
            "answer": "Widen the row (Recommended)",
            "answeredOn": "2026-12-03"
          },
          "rulings": [
            {
              "topic": "Scope of the refused list's writes",
              "question": "#1035 (R10 question A), a scope question from its final review. This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". Your approval of question A named one write: an incoming NACK adds a refused peer to the `refusedPeers` field of the `pending-ack` row in the WS server's alm-outbound-admission store. As built, other commits through the same control admission also rewrite that field on the same row: an ACK or an outside-audience NACK from a refused peer takes its entry out, and the server-receipt settlement rewrites the row. Those commits already wrote that row before this change; they now also carry or shrink the list, and never add to it. What AppInbox would cost instead: not measured. Is removing or carrying an entry on those paths covered by your approval?",
              "options": [
                {
                  "label": "Yes, covered (Recommended)",
                  "description": "Same row, same field, same admission, on commits that already wrote that row. The exception's text is corrected to name those commits, and R1 is corrected to say the same commit also appends the NACK to the control history, as every admitted NACK always has. My reading and the session's."
                },
                {
                  "label": "No: only the NACK may write it",
                  "description": "Only the incoming NACK may write the field. An ACK or outside-audience answer from a refused peer then cannot take its refusal out in the row, so \"a confirmation outranks a refusal\" needs another design. Code changes; back to you with options."
                }
              ],
              "recommended": "Yes, covered (Recommended)",
              "answer": "Yes, covered (Recommended)",
              "answeredOn": "2026-12-03"
            }
          ]
        }
      ],
      "departures": [
        {
          "id": "alm-outbound-admission/in-call-retries",
          "rule": "AppInbox owns the transaction and retry boundary through QueueBox redelivery, not through a loop around the handler. One queue delivery performs one mutation attempt.",
          "departure": "A dispatch commit that loses a fence reads, decides and writes again in the same call, three attempts in all, the first retry at once and the last after about 10 ms; past the bound the request is retained as a pending admission. Three control admissions do the same, three attempts with no wait, before they park: a peer control's, a server receipt's and an ordering report's, each on arrival and again in each run of the replay of its parked row. A control that parks on arrival has its row expedited: the running batch claims it ahead of its remaining claims, and while a run answers retry the work loop runs the same claim again, without releasing it, up to three runs in all. One claim of a parked control can therefore make up to three runs of three commit attempts, nine in all, before its retry is released to the queue.",
          "code": [
            "packages/shared/alm/outbound/al-outbound-dispatch-admission.ts#AL_OUTBOUND_COMMIT_CONFLICT_RETRY",
            "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#AL_OUTBOUND_COMMIT_ATTEMPTS",
            "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.admit",
            "packages/shared/alm/outbound/control/al-outbound-receipt-admission.ts#ALOutboundReceiptAdmission.admitReceipt",
            "packages/shared/alm/outbound/server-control/al-outbound-ordering-report-admission.ts#ALOutboundOrderingReportAdmission.admitReport",
            "packages/shared/alm/outbound/lane/al-outbound-store-lane.ts#ALOutboundStoreLane.expeditePendingControl",
            "packages/shared/alm/work/al-work-loop.ts#ALWorkLoop.rerunsExpedited"
          ],
          "evidence": [
            "Question 4 of plans/active/app-inbox-direct-writes-review.md, and \"In-call retries\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md. The question and its answer, as the AppInbox review records them: Question 4. The in-call retry loops. The inbound runtime tries a lost write again at once, three attempts in one call (D784, whose row quotes the ruling \"Retry-at-once only (Recommended)\"); an outbound dispatch tries three times, the last after about 10 ms; a server receipt three times at once. The doctrine says one delivery makes one attempt and a conflict returns to queue redelivery. Without the inbound loop, on #885's tree, five ordered publishers at +5 ms completed 154 to 174 of 200 with 26 to 32 sends parked and recipients 7.1 to 21.0 s behind; with it, 200 of 200 (D784; `packages/shared/alm/receipt-record/README.md:273-275`). The review makes no recommendation. Confirm the loops as allowed on the direct path, or remove them so that a lost write goes straight to its retained work row? Answered on 2026-11-29. Options: allow the loops (Recommended); remove them. Answer: \"Option 1. Should we keep a ledger of these algorithmic outliers? Brainstorm for me\". The loops are allowed: at most three tries in one call, then the parked-work row, written into the transport admission path's requirements. The maintainer's question about a ledger was then asked, with the options: in the registry, checked (Recommended); a separate document; decision rows only. Answer: \"In the registry, checked (Recommended)\": a departures list per store in `docs/app-inbox-direct-write-registry.md`, each entry with the doctrine rule it departs from, the code, the evidence, the pinning test, the maintainer's quoted answer, an end trigger and \"not a precedent\"; `check:direct-writes` fails when the code moves without its entry or an entry has no code. The ledger is built (#1123, queue item 14 of `plans/active/alm-v1-production-readiness.md`).",
            "The question that created this ledger, which the maintainer asked with the answer: \"Should we keep a ledger of these algorithmic outliers? Brainstorm for me\" (section 8 of plans/active/alm-v1-production-readiness.md).",
            "The three control loops share AL_OUTBOUND_COMMIT_ATTEMPTS: the server receipt's came with #869, the peer control's with R1b (#1003), ruled on 2026-11-29 \"F1 and F2 (Recommended)\", and the ordering report's with #1030.",
            "The expedited re-runs came with #869, beside the receipt's loop, and reuse AL_OUTBOUND_COMMIT_ATTEMPTS as their run bound. They are inside question 4: the rule asks one mutation attempt per queue delivery, and a re-run of an unreleased claim is a further attempt within one delivery, as an in-call attempt is. The doc comment of expeditePendingControl gives the reason: the claims a parked control lost to are the running batch's own, and a page of them can outlast the deadline the control answers."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/alm/al-outbound-control-admission.test.ts",
              "name": "commits a peer control on its third in-call attempt when its first two commits lose, parking nothing"
            },
            {
              "path": "packages/tests/shared/alm/al-outbound-control-admission.test.ts",
              "name": "parks a peer control only after all its in-call attempts lose their commits"
            },
            {
              "path": "packages/tests/shared/al-outbound-durable-effects.test.ts",
              "name": "rereads a conflicted admission at once, so the receipt its race committed stops worker delivery"
            },
            {
              "path": "packages/tests/shared/al-outbound-durable-effects.test.ts",
              "name": "retains a control admission as replayable work once all its in-call attempts lost their commits"
            },
            {
              "path": "packages/tests/shared/alm/outbound/al-outbound-receipt-admission.test.ts",
              "name": "commits a server receipt on its third in-call attempt when its first two commits lose, parking nothing"
            },
            {
              "path": "packages/tests/shared/alm/outbound/al-outbound-receipt-admission.test.ts",
              "name": "parks a server receipt only after all its in-call attempts lose their commits"
            },
            {
              "path": "packages/tests/shared/alm/outbound/al-outbound-receipt-admission.test.ts",
              "name": "commits an ordering report on its third in-call attempt when its first two commits lose, parking nothing"
            },
            {
              "path": "packages/tests/shared/alm/outbound/al-outbound-receipt-admission.test.ts",
              "name": "parks an ordering report only after all its in-call attempts lose their commits"
            },
            {
              "path": "packages/tests/shared/alm/outbound/al-outbound-parked-control-gaps.test.ts",
              "name": "commits a replay on its last in-call attempt under the one repair authority its run read, though revoked during its lost commits"
            },
            {
              "path": "packages/tests/shared/alm/work/al-work-loop-expedite.test.ts",
              "name": "gives an expedited row that keeps answering retry its runs, then leaves its retry to the batch release"
            },
            {
              "path": "packages/tests/shared/alm/outbound-ack-conflict-replay.test.ts",
              "name": "reads a parked $path that lost $lostCommits commits as $state when the claim queued behind the in-flight one starts"
            }
          ],
          "answer": "Option 1",
          "answeredOn": "2026-11-29",
          "endTrigger": "The loop is removed, so that a lost write goes straight to its parked-work row; a fourth attempt in one call, a fourth run of an expedited claim, or a wait longer than the bound, is a new departure and needs the maintainer's ruling first.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-outbound-admission/claimed-row-lock",
          "rule": "Do not add row, table, advisory, or CRDT document locks. Any exception requires explicit human approval, measured evidence, a documented invariant, a bounded critical section, and a review or removal condition.",
          "departure": "The dequeue commit holds each claimed resource_inbox row it does not rewrite with select ... for update until COMMIT, so timed-out reservation recovery, which skips locked rows, cannot take the claim between the commit's check and COMMIT.",
          "code": [
            "packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#writePSqlAdmissionCommit",
            "packages/shared-server/queuebox/postgres/replace-observed-resource-inbox-entry.ts#lockObservedResourceInboxEntries"
          ],
          "evidence": [
            "Question 5 of plans/active/app-inbox-direct-writes-review.md; the follow-up review (#981) found the lock was added in #670 with D287 and recommended keeping it. The question and its answer, as the AppInbox review records them: Question 5. The row lock on claimed queue rows. The ALM dequeue commit holds each claimed `resource_inbox` row with `select ... for update`. The doctrine allows no such lock without explicit approval, measured evidence, a documented invariant, a bounded critical section and a review condition; no decision row for it was found. The hold makes the commit fail when a claimed row it does not rewrite has moved since the claim (`packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts:231-233`, `:265-270`). `packages/shared-server/docs/persistence-and-replay.md:191-193` confines `FOR UPDATE SKIP LOCKED` to ResourceInbox reservation, overdue retry and timed-out reservation recovery; this statement is a plain `for update` outside those. The review makes no recommendation. Approve it on those terms, or remove it? Answered on 2026-11-29: \"Option 1. But make a follow up task to review that it is actually the right choice and not just an agent that did something without checking around.\" The follow-up review (#981) found the lock was added in #670 as part of D287, which removed a re-read of the claimed entry; neither the pull request nor D287 names the lock or weighs an alternative. It recommended keeping the lock, and the maintainer chose to record it with its five requirements in \"Row locks\" of `packages/shared-server/docs/persistence-and-replay.md` and to pin it on real PostgreSQL (`packages/tests/shared-server/integration/postgres/al-admission-claimed-row-hold.test.ts`). Not measured, by the maintainer's choice on 2026-11-29 (\"Note it, measure later\"): how often the race the lock closes occurs, a timed-out recovery reaching a claimed row while its dequeue commit is open. The review's runs never let a lease lapse, so they measured the lock's cost alone. The measurement is the room-send cell (`apps/api-v1/scripts/perf/alm-room-send/`) run with a lease short enough, or a stall in the dequeue long enough, that recovery reaches claimed rows during their commits, counting per run the commits that held a claimed row, the holds that failed because the row moved, and the reclaims recovery made; a hold failure rate above 1% of held commits meets the lock's review condition.",
            "\"Row locks\" in packages/shared-server/docs/persistence-and-replay.md records its approval, measured evidence, invariant, bounded critical section and review condition, and requirement 7 under the transport admission path names it as the only lock.",
            "Not measured, by the maintainer's choice of 2026-11-29 (\"Note it, measure later\"): how often the race the lock closes occurs (#982)."
          ],
          "tests": [
            {
              "path": "packages/tests/shared-server/integration/postgres/al-admission-claimed-row-hold.test.ts",
              "name": "keeps a claimed row from timed-out recovery while the commit that holds it is open"
            }
          ],
          "answer": "Option 1. But make a follow up task to review that it is actually the right choice and not just an agent that did something without checking around.",
          "answeredOn": "2026-11-29",
          "endTrigger": "Any event of the review condition of \"Row locks\" in packages/shared-server/docs/persistence-and-replay.md: a measured run shows hold conflicts above 1% of held commits, or any deadlock or lock wait on resource_inbox; a claimer of reserved rows stops using SKIP LOCKED, or a writer of claimed rows that waits on locks appears; anything other than SQL statements is placed between the lock and COMMIT; the dequeue re-reads its claimed entry; the ALM transport stores move under AppInbox.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-outbound-admission/one-authorization-per-call",
          "rule": "A conflict exits that attempt; queue redelivery starts again from `read`, then recomputes and revalidates authorization, policy, capacity, lifecycle, invariants, and the complete candidate.",
          "departure": "A peer control is checked once per run, on arrival and again in each run of the replay of its parked row, an expedited claim's re-runs each counting as a run: a repair-authority control's repair authority is read once, before its in-call attempts, and its recipient proof once, and its up to three attempts reuse both without checking them again, so a run commits under the authority it read though that authority ends during its lost commits. The next run reads both again. A send's dispatch is planned once per enqueue, its plan naming its admitted audience or its drop, and its in-call commit attempts reuse that plan without planning again, unless an attempt's read finds a stored or canonical row, which it plans again under that row's captured policy, or the first plan threw, in which case every attempt plans afresh. A server receipt and an ordering report are admitted as trusted-server controls, which carry no authorization to read again.",
          "code": [
            "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.readRecipientProof",
            "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.admit",
            "packages/shared/alm/outbound/al-outbound-repair-admission.ts#ALOutboundRepairAdmission.replayControlAdmission",
            "packages/shared/alm/outbound/al-outbound-repair-admission.ts#ALOutboundRepairAdmission.readRepairAuthority",
            "packages/shared/alm/outbound/al-outbound-message-runtime.ts#ALOutboundMessageRuntime.planAdmission",
            "packages/shared/alm/outbound/al-outbound-message-runtime.ts#toPlannedOnce",
            "packages/shared/alm/outbound/admission/compute-al-outbound-dispatch-plan.ts#computeALOutboundDispatchPlan"
          ],
          "evidence": [
            "Question 7 of plans/active/app-inbox-direct-writes-review.md, and \"One authorization per arrival\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md. The question and its answer, as the AppInbox review records them: Question 7. Authorization on a retry. An arrival is authorized once, at the socket: its attempts, up to three, run inside the one call its carrier authorized. A retained admission's replay asks its authority again on each attempt. The doctrine re-checks authorization and policy on every attempt. The review makes no recommendation. Accept one authorization for an arrival's in-call attempts, or require it on every attempt? Answered on 2026-11-29. Options: one check per call (Recommended); check on every attempt. Answer: \"One check per call (Recommended)\". A ledger entry; it ends if a retry can outlive the call. A parked control's replay, which trusts its first admission, stays a separate finding under question 1."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/alm/al-outbound-control-admission.test.ts",
              "name": "reads the recipient proof once per call, whatever its in-call attempts"
            },
            {
              "path": "packages/tests/shared/alm/outbound/al-outbound-parked-control-gaps.test.ts",
              "name": "does not commit the replay of a gap NACK whose requester lost its repair authority, and completes its row"
            },
            {
              "path": "packages/tests/shared/alm/outbound/al-outbound-parked-control-gaps.test.ts",
              "name": "commits a replay on its last in-call attempt under the one repair authority its run read, though revoked during its lost commits"
            },
            {
              "path": "packages/tests/shared/al-outbound-durable-effects.test.ts",
              "name": "commits a send on its second in-call attempt under the one plan its enqueue made, though a new plan would drop it"
            }
          ],
          "answer": "One check per call (Recommended)",
          "answeredOn": "2026-11-29",
          "endTrigger": "A retry can outlive the call that the arrival's authorization was read for.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-outbound-admission/insert-if-absent",
          "rule": "Final outbox insertion is insert-only: a collision rolls back the transaction and never loads a winner.",
          "departure": "The WS_OUTBOX row of a router publication, a control or a receipt is written by enqueueIfAbsent, which answers an existing row as a duplicate value and writes nothing new, where the rule rolls back; a parked control's work row is written through ALWorkQueuePort.retainIfAbsent the same way. A parked control's key carries one content: a control of other content under it is refused with an identity-conflict NACK and writes nothing (R1b), so the parked control is inside this departure, not a known gap.",
          "code": [
            "packages/shared/alm/outbound/al-outbound-message-runtime.ts#ALOutboundMessageRuntime.enqueueIfAbsent",
            "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.retainPendingControl",
            "packages/shared/alm/outbound/control/read-al-outbound-parked-control-answer.ts#readALOutboundParkedControlAnswer",
            "packages/shared/alm/delivery/al-control-identity-conflict.ts#validateALParkedControlIdentity"
          ],
          "evidence": [
            "Question 8 of plans/active/app-inbox-direct-writes-review.md, and \"Insert-if-absent final rows\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md. The question and its answer, as the AppInbox review records them: Question 8. A final outbox row that answers a duplicate as a value. The outbound runtime's `enqueueIfAbsent`, which writes the `WS_OUTBOX` row of a router publication, a control or a receipt, answers an existing row as a duplicate, and a repeated terminal receipt is \"the outbox's duplicate\". The work queue's `retainIfAbsent` does the same for a work row written alone, and replaces an expired one. The doctrine says final outbox insertion is insert-only and a collision rolls back. The review makes no recommendation. Allow insert-if-absent on the direct path, or require insert-only? Answered on 2026-11-29. Options: allow insert-if-absent (Recommended); require insert-only. Answer: \"Allow insert-if-absent (Recommended)\". A ledger entry, pinned by a test that a repeat writes nothing new; it ends if a key can carry different content. The note added to it when it was recorded: the parked control (R1b) already lets a differing control be dropped under one key, so that entry must exclude it or carry it as the known gap under question 1, and the maintainer is told. The maintainer has since ruled that gap to be fixed in its own slice (\"Fix both in their own slice (Recommended)\").",
            "The parked control's gap was ruled fixed in its own slice (\"Fix both in their own slice (Recommended)\") and is fixed: the identity-conflict refusal is pinned by the parked-control gap tests."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/al-outbound-message-runtime.test.ts",
              "name": "returns duplicate with the existing outbox entry when a persistent message is enqueued twice"
            },
            {
              "path": "packages/tests/shared/alm/outbound/al-outbound-parked-control-gaps.test.ts",
              "name": "refuses a differing control whose slot a parked control holds, keeping the parked one"
            },
            {
              "path": "packages/tests/shared/alm/outbound/al-outbound-parked-control-gaps.test.ts",
              "name": "answers a repeat of the parked control pending-control and writes nothing"
            }
          ],
          "answer": "Allow insert-if-absent (Recommended)",
          "answeredOn": "2026-11-29",
          "endTrigger": "A key can carry different content, so that a repeat under it would not be the same row.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-outbound-admission/results-from-stored-rows",
          "rule": "A matching replay returns the durable winner.",
          "departure": "An enqueue or a peer control's admission returns its result in memory and keeps no durable result row. A repeat is answered from the stored rows instead: a message enqueued twice reads its existing outbox entry, and a repeated control reads the row its first admission wrote.",
          "code": [
            "packages/shared/alm/outbound/al-outbound-message-runtime.ts#ALOutboundMessageRuntime.enqueueIfAbsent",
            "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.admit"
          ],
          "evidence": [
            "Question 9 of plans/active/app-inbox-direct-writes-review.md, and \"Results from stored rows\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md. The question and its answer, as the AppInbox review records them: Question 9. No durable result row. The direct writes return their result in memory; AppInbox keeps a durable typed result that a retry replays. A repeated frame is answered from stored rows, not from a stored result: a re-sent message from its dedup row, a re-sent receipted send from the receipt's head (`packages/shared/alm/receipt-record/README.md:156-161`). The review makes no recommendation. Accept the in-memory result for the direct path, or require a durable result? Answered on 2026-11-29. Options: allow in-memory results (Recommended); require a durable result. Answer: \"Allow in-memory results (Recommended)\". A ledger entry; a repeat is answered from stored rows, pinned by tests that a repeat reads the same answer; it ends if a repeat cannot be answered from stored rows."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/al-outbound-message-runtime.test.ts",
              "name": "returns duplicate with the existing outbox entry when a persistent message is enqueued twice"
            },
            {
              "path": "packages/tests/shared/alm/al-outbound-control-admission.test.ts",
              "name": "admits one stable repair hint and answers a semantic duplicate `duplicate`"
            }
          ],
          "answer": "Allow in-memory results (Recommended)",
          "answeredOn": "2026-11-29",
          "endTrigger": "A repeat cannot be answered from the stored rows.",
          "precedent": "not a precedent"
        }
      ]
    },
    {
      "id": "alm-receipt-record",
      "class": "transport-direct",
      "title": "ALM receipt record on the WS server",
      "construction": "packages/shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts#createPSqlALReceiptRecordStores",
      "namespace": "toALReceiptRecordNamespace(input.namespace)",
      "rows": [
        "runtime_state_store rows of the receipt-record namespace: one head per receipted message and one confirmation row per answering recipient (packages/shared/alm/receipt-record/README.md, the row table).",
        "resource_inbox work rows AL_RECEIPT_DEADLINE, written with the head, and AL_RECEIPT_ENDED, written by the transaction that ends the head. The head's open and end were ruled by the maintainer on 2026-11-28, each asked as \"This writes outside AppInbox\" with its options, and only the answers are recorded: The receipt record's `open` (R2), the head and its `AL_RECEIPT_DEADLINE` row: \"Decide with the inbound store (Recommended)\". No exception now; it is decided with question 1, and the cases where a lost open is never repaired are recorded there. The receipt record's `end` (R3), the ended head and its `AL_RECEIPT_ENDED` row: \"Measure first, then decide (Recommended)\". The one-command-per-message AppInbox `end` is measured once on a quiet machine, then the choice between a written exception and AppInbox is put to the maintainer; in the meantime receipts that expire without a final answer are counted: each deadline pass that finds its head already gone, in the WS server's memory, reported as `almReceipts.losses.expiredOpenReceipts` (a deadline row no instance claims before it expires is seen nowhere and not counted). The measurement ran on 2026-12-22 and the maintainer ruled the same day, \"Written exception, all seven (Recommended)\" (D1147): the `end` on the incoming paths is the exception alm-receipt-record/ended-head below, which holds the question, every option and the answer; the open is not ruled by it. On 2026-12-23, after its own measurement, the maintainer ruled the open, \"Allow it as an exception (Recommended)\" (D1214): on its two incoming paths it is the exception alm-receipt-record/open-head below, which holds the question, every option and the answer. A copy that is a duplicate by its live id alone, finding the head open and complete, ends it (the head's end and its terminal work row) and opens nothing when the head is gone (packages/shared/alm/receipt-record/README.md); ruled by the maintainer on 2026-12-02 to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". When you approved answering a refused receipted copy (`receiver` or `group-leader` room send) of a live id \"As a same-key duplicate\", I said the receipt record is not written. The #1018 review found two branches where it is, in the `alm-receipt-record` store (under review), for a copy that wrote nothing there before: (1) the copy finds the first copy's head open but complete and ends it (the head's end and its terminal work row); (2) the first copy's head is gone (it expires at its deadline + 30 s, while the id stays live up to an hour), so the copy opens a new head from the owner row's stored audience and sends an `admitted` receipt for a message it delivers nothing for, which then times out. Path: a WebSocket data frame → `WsQueueBoxServerSocketIngress.admitAuthorizedMessage` → `WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt` with `duplicate` → `answerCopy` → the receipt record's own transaction. What AppInbox would cost instead: not measured. Which do you choose?\" Options: \"Open nothing; end approved (Recommended)\": \"A copy that is a duplicate only by its live id, whose first head is gone, opens nothing and gets no receipt (as such a copy gets today); a copy that finds the head open and complete may end it, which the head's next count or deadline pass would write anyway — that end is approved in the `alm-receipt-record` store. A test pins both.\"; \"Approve both writes\": \"Treat such a copy exactly as a same-key duplicate is treated today, including opening a new head when the first is gone (and its timeout); both writes are approved in the `alm-receipt-record` store.\"; \"Behind AppInbox\": \"Decide and write this behind AppInbox: question 1 option (c) of the AppInbox direct-writes review, \"Move every ALM runtime write behind AppInbox, a redesign of the server's transport\".\" Answer: \"Open nothing; end approved (Recommended)\".",
        "The renewal of a claim (D1117): the start_ts of a RESERVED resource_inbox work row of this store, set to the store's own clock (now() at time zone 'UTC'), only while the row is still RESERVED exactly as the claim observed it and its expire_ts falls after the new lease's end and half a lease more (now() plus one and a half work leases, the bound computeALWorkRenewalOutliveMs in packages/shared/alm/work/al-work-queue-port.ts passes; D1117 ruling 9, 2026-12-18, \"Renewal stops at the rows' end (Recommended)\", and ruling 10, 2026-12-19, \"Stop half a lease earlier (Recommended)\"), so a renewal never carries a lease to within half a lease of its row's end; nothing else in the row moves. It is one autocommit statement on the backend's own queue, outside PSqlAdmissionWorkBackend.write (packages/shared-server/queuebox/postgres/replace-observed-resource-inbox-entry.ts#renewObservedResourceInboxReservations, through packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.renewReservations). Path: ALWorkLoop (packages/shared/alm/work/al-work-loop.ts), from its renewal timer or between a batch's claims -> packages/shared/alm/work/al-work-claim-leases.ts#ALWorkClaimLeases.renew -> ALWorkQueuePort.renewAll (packages/shared/alm/work/al-work-queue-port.ts#renewALWorkLeases) -> renewReservations; the loop runs from a queue row or a timer, but a batch can start from committed() on an incoming WS path. Ruled by the maintainer on 2026-12-18, to the question \"This writes outside AppInbox. It departs from the rule 'AppInbox is mandatory for every incoming database mutation'. Rows: start_ts on the resource_inbox rows of alm-inbound-admission, alm-outbound-admission and alm-receipt-record, set only if the row is still reserved as observed. Path: ALWorkLoop -> renewAll -> renewReservations; a batch can start from committed() on an incoming WS path. What AppInbox would cost instead: not measured. May the ALM work loop renew its own claims by this write?\" Options: \"Approve the write (Recommended)\" (approve it in the registry entries that already record these stores' claims and releases; alm-receipt-record stays under review), \"Route through AppInbox\", \"No new write\". Answer: \"Approve the write (Recommended)\". What AppInbox would cost instead: not measured. As the design records the question as it was put: \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". Rows written: the `resource_inbox` rows of the stores `alm-inbound-admission`, `alm-outbound-admission` and `alm-receipt-record`; only `start_ts` is set, to the store's own clock, and only on a row still RESERVED as this loop observed it. Path: `ALWorkLoop` (`packages/shared/alm/work/al-work-loop.ts`) → `ALWorkQueuePort.renewAll` → each store's `renewReservations`. The loop runs from a queue row or a timer, but a batch can start from `committed()` on an incoming WS path. What AppInbox would cost instead: not measured. The question: \"May the ALM work loop renew its own claims by this write?\"\" Its options: \"Approve it in the registry entries that already record these stores' claims and releases; `alm-receipt-record` stays under review (Recommended).\"; \"Route it through AppInbox.\"; \"No new write: release each claim as it ends instead.\" The ruling approves this one write on this path and is no ruling on the store: alm-receipt-record stayed under-review until D1232.",
        "The release of a finished claim at the renewal that would let it lapse (D1138): the release of a RESERVED resource_inbox work row of this store, the same write the work loop's batch end makes for it (ALWorkQueuePort.releaseAll, packages/shared/alm/work/al-work-queue-port.ts#releaseALWorkClaims), only while the row is still RESERVED exactly as the claim last renewed it, written once, at the renewal past the claim's 60 s hold ceiling or the renewal the store refused for the row's end, and not again at the batch's end. Before it, a finished claim the store refused is read back (ALWorkQueuePort.readEntry), which writes nothing. Path: ALWorkLoop (packages/shared/alm/work/al-work-loop.ts), from its renewal timer or between a batch's claims -> packages/shared/alm/work/al-work-claim-leases.ts#ALWorkClaimLeases.renew -> #ALWorkClaimLeases.releaseLapsing -> ALWorkQueuePort.releaseAll; the loop runs from a queue row or a timer, but a batch can start from committed() on an incoming WS path. Ruled by the maintainer on 2026-12-22, to the question, as #1227 put it and the coordinating session showed it on a card: \"**ALM work loop, finished claim past the hold ceiling.** A work-loop batch releases the claims it finished only when the batch ends. A batch held longer than about 50 s loses the claims it finished early, and a later batch, or another server instance, runs them again. Shown end to end, on memory and on PostgreSQL: a server topic listener that takes 75 s makes the server run the listener of an earlier message 2 times, and 3 times with two instances that both wait; the recipient's socket carries the message as often, and its browser app hears it once. Shown in unit tests only: an RTC send goes out twice. On record in hosted runs: one batch over 50 s, with no finished work repeated. What should close it? This writes outside AppInbox for options 1a, 1b and 2. The rule it departs from is that every incoming database mutation goes through AppInbox. The server's three ALM work queues (`alm-inbound-admission`, `alm-outbound-admission`, `alm-receipt-record`; one table, `resource_inbox`) are written on the transport admission path; `alm-receipt-record` is still `under-review`. Rows written: the release of each claimed work row, by the work loop's `releaseAll` on those queues, and in the browser the same release on IndexedDB. Only how often it is written changes: no new row, caller or path. What AppInbox would cost instead: not measured, because a work row's release is a write of the queue that reserved it, and AppInbox releases its own entries the same way.\" Options, as #1227 put them: \"1a. **Release a finished claim at the renewal that would lapse it, at the ceiling and at the row's end (Recommended).** The claim-leases owner writes the release where it would otherwise drop the claim. Consequence: closes the repeat on every lane and on grouped claims; the 60 s ceiling, the lapse of a claim still running, and rulings 9 and 10 stay as ruled. One existing diagnostics test changes unless the build can tell a row's end from a takeover: a finished claim lost near its row's end may be counted `completed`. Measurement: end to end the earlier message runs 1 time in 8 runs of 8 (memory, PostgreSQL, two instances); the three red tests and 13 review cases pass; at most 2 release writes a batch for claims reserved together, each 3 round trips on PostgreSQL (6 to 9 ms on loopback); a batch under 50 s writes what it writes today.\" \"1b. **The same, at the ceiling only.** Consequence: as 1a, and every existing test stays green (237 files). A claim finished early whose row ends inside the batch still lapses unreleased and can run again in the last 10 to 15 s of its row's life; that is written into the limits page.\" \"2. **Release a finished claim when it finishes.** Consequence: closes it. Drops the one-write-per-batch rule D1098 kept; 13 tests in 5 files go red and are rewritten. Measurement on PostgreSQL: 3 round trips per claim, 48 a batch of 16 where today there are 3; a lane drains 200 to 272 rows a second where today it drains 610 to 976.\" \"3. **Exempt finished claims from the lapse.** No new writes. A batch that never ends keeps its finished `not-ready` and `retry` rows reserved, the stall D1117 closed (shown), and it changes ruling 8's behaviour.\" \"4. **State it as a limit.** Nothing changes in the product. The limit text in section F goes into the limits page; the three red tests are rewritten to pin the repeat.\" The card showed 1a, 1b, 2 and 4; option 3 was in the coordinating session's earlier chat presentations and not on the card. Answer: \"1a (Recommended)\". What AppInbox would cost instead: not measured. As built, the write's caller is a function the check lists on its own, ALWorkClaimLeases.releaseLapsing, where the question said \"no new row, caller or path\": the rows, the port method and the path into the port are the ones the batch's release uses. A second question followed on 2026-12-22, put to the maintainer by the coordinating session: \"#1227 (option 1a, as built). This writes outside AppInbox. It departs from \"AppInbox is mandatory for every incoming database mutation\", and from the words you approved 1a on: \"no new row, caller or path\". Rows written (unchanged): the release of a RESERVED `resource_inbox` work row of `alm-inbound-admission`, `alm-outbound-admission` and `alm-receipt-record`, to the disposition its finished outcome owes, only while still reserved exactly as last renewed. Path as built: `ALWorkLoop` renewal -> `ALWorkClaimLeases.renew` -> `ALWorkClaimLeases.releaseLapsing` (new function) -> `ALWorkQueuePort.releaseAll` -> PostgreSQL `PSqlQueueBox.releaseEntries` (one transaction, 5 statements). What is new: the direct-write check lists `releaseLapsing` as a caller of its own, registered as `downstream-work` like the renewal's. Frequency: none in a batch under about 55 s; otherwise typically one extra write per batch. AppInbox cost instead: not measured. Do you approve the caller as built?\" Options: \"Approve the caller as built (Recommended)\": \"`ALWorkClaimLeases.releaseLapsing` is registered as a `downstream-work` caller; rows, path into the port and frequency as approved under 1a. The registry shows which owner starts the write, as it does for the renewal you approved in D1117.\" \"Keep the loop as the only release caller\": \"The leases call back into the work loop and the loop's existing release function writes. No added registry entry (the existing one is re-keyed). About 15 to 25 lines moved, estimated, not built; same rows, timing and number of writes. The session judges it less clear: it changes only the name the check prints.\" \"Withdraw the write\": \"Back to the earlier options for the hold ceiling; 1a is not built this way.\" Answer: \"Approve the caller as built (Recommended)\". The ruling approves this one write on this path and is no ruling on the store: alm-receipt-record stayed under-review until D1232."
      ],
      "incomingPaths": [
        "A WebSocket data frame that opens a receipt, a client unicast that names no room included: admitAuthorizedMessage -> receipts.writeAdmittedReceipt (packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts). The client unicast that names no room is R21's receipt of one, ruled by the maintainer on 2026-11-29 to the question \"This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". The receipt of one you ruled for a room-less unicast would write, on the WS server's incoming paths: (1) in the receipt record (`alm-receipt-record`, under review): one head row per receipted room-less unicast and one confirmation row for its addressee in runtime_state_store, plus resource_inbox work rows AL_RECEIPT_DEADLINE and AL_RECEIPT_ENDED; (2) in the server's outbound store and outbox (`alm-outbound-admission`, under review): the rows of the terminal receipt sent to the origin, and of an `admitted` no socket took, with one WS_OUTBOX row each. Paths: a WebSocket data frame, admitAuthorizedMessage -> receipts.writeAdmittedReceipt; an incoming ACK control, onControlMessage -> receipts.acceptControlMessage; the record's worker at the deadline. Transaction: PSqlAdmissionWorkBackend.write opens its own; AppInbox is not involved. Today these rows are written for room sends only, so this widens both writes to a new family of messages. What AppInbox would cost instead: not measured. Do you approve this write?\" Options: \"Approve, same review (Recommended)\": \"The room-less unicast's receipt uses the receipt record and the receipt's outbound rows, written outside AppInbox, and both stay under the AppInbox review with the stores: whatever the review rules for the room receipt applies to this family too. One receipt implementation, and an ACK that reaches another server is counted in the record every server shares. The pull request and the registry state the widening.\"; \"Through AppInbox\": \"The opening, each counted ACK and the end of a room-less unicast's receipt run as AppInbox commands. No write outside AppInbox. Cost not measured: at least a transaction and a queue wait at admission, at the ACK and at the end, and a second receipt implementation beside the record that room sends keep using.\"; \"No receipt, refuse instead\": \"Withdraw the receipt of one: a room-less unicast that asks a receiver receipt is refused at admission with a NACK. No database write at all. Delivery across servers is built as ruled.\" Answer: \"Approve, same review (Recommended)\". The 1.0 plan records with the answer: The approval covers this family's rows in the two stores and nothing else; both stores stay `under-review`, and the registry and the receipt pull request state the widening. Since #986 the outbound admission store is `approved` on the transport admission path and the receipt record stayed `under-review` until D1232 approved it too; whether that changes how this approval reads is not stated in the sources read.",
        "An incoming ACK, NACK or repair control: onControlMessage -> receipts.acceptControlMessage (ws-queue-box-server-service.ts), and for a control addressed to the server the not-sent record its repair makes. The exceptions alm-receipt-record/confirmation-row and alm-receipt-record/ended-head below list each path in full; the approval's question names the three controls (D1232).",
        "A notice from another server instance, and a socket opening, whose local send skips a recipient (packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeOutsideAudience and .sendHeldRow), which count that recipient outside the audience: covered since 2026-12-23 by the exception alm-receipt-record/confirmation-row (D1214). Their earlier record: Question 10. Writes entered by a cluster notice or a socket opening. Your definition settles half of this. These rows are database writes: a transport's own receipt and outbox rows count. It does not settle whether their entry is an incoming path. Each begins with a queue row's dequeue, which the definition places outside the rule, but the write happens later and elsewhere: an instance that receives another instance's outbox notice counts outside-audience confirmations in the receipt record, rewrites the `WS_OUTBOX` row for a retry when its local send fails, and advances its topology replay cursor when the notice names a topology publication; and a row held for an awaited session counts the same confirmations when that session's socket opens (section 2, \"Entered by a cluster notice or a socket opening\"). The definition names an HTTP request, a WebSocket frame and a peer message as incoming, and a queue row and a timer as not. A notice from another server instance and a socket opening are in neither list. The review makes no recommendation. Is a notice from another server instance a peer message in your definition, and is a socket opening an incoming path? Where the answer is yes, the write joins the direct writes of questions 1 and 2; where it is no, the registry lists it as downstream work with the notice or the opening as its trigger. Answered on 2026-11-29. Options: both incoming; neither; notice no, opening yes; notice yes, opening no. Answer: \"Both are incoming\". A notice from another instance is a peer message and a socket opening is incoming; their writes (the outside-audience confirmations, the `WS_OUTBOX` retry rewrite, the topology replay cursor and the awaited session's confirmations) join the second write path. For the receipt record's two confirmation writes, entered by a cluster notice or by a socket opening, the maintainer then ruled on 2026-11-29, asked as \"This writes outside AppInbox\": \"Incoming, store stays under review (Recommended)\". They are incoming writes of the receipt record store, outside the confirmation-row exception, and stay with the store, under review, until its own ruling; nothing is approved or widened. (A first version of that question wrongly put these writes on the transport admission path, which the receipt record is not on; its answer is superseded.) The ruling of 2026-12-23 on the two paths is a ruling on these two writes, not on the store; the store was approved later that day (D1232)."
      ],
      "transaction": "PSqlAdmissionWorkBackend.write opens its own transaction with this.sql.begin; AppInbox is not involved. Its worker (receipt-record/al-receipt-record-worker.ts) claims, renews and releases resource_inbox rows through the backend's own queue, backend.workQueue, with the ALM work queue port (work/al-work-queue-port.ts), outside write.",
      "earlierRecord": "Decision rows D770 and D779 of the ALM improvement plan are an earlier decision record of this store, written before the rule of 2026-11-27. That plan is a temporary document under `playground/alm/` and is removed when ALM is feature complete. The record is not an approval; the maintainer's ruling on the store is the review below (D1232).",
      "review": {
        "state": "approved",
        "question": "This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". What should the state of the store alm-receipt-record be? It is the server's record of who has received a message, under review since 27 November. You have already ruled on each of its writes on incoming paths; the store as a whole has no ruling, and ALM 1.0's criterion 8 waits for it. Rows: in runtime_state_store, one head row per receipted message and one confirmation row per answering recipient. In resource_inbox, the work rows AL_RECEIPT_DEADLINE and AL_RECEIPT_ENDED, and the renewal of their claims. Paths: a WebSocket message, an ACK, NACK or repair message, a notice from another server, and a socket that opens. Each goes through PSqlAdmissionWorkBackend.write, in its own transaction. AppInbox would cost 10 more database round trips for each open, count or end (17 or 15 instead of 7 or 5), three transactions instead of one, and 2.2 to 5.1 times the delay. Moving all three together was not measured. Evidence: the store passes the test that the two approved stores must pass, all 5 cases, both in memory and on PostgreSQL.",
        "options": [
          {
            "label": "Approve it, second path (Recommended)",
            "description": "It joins the two approved stores, only for the rows and paths listed. The rule's list of what that path may carry gains the head and confirmation rows. The three exceptions stay with their conditions. No production code changes. A lost count is still not retried, as you ruled."
          },
          {
            "label": "Keep it under review",
            "description": "Nothing changes. The three exceptions still cover the writes on incoming paths. Criterion 8 stays open on this point."
          },
          {
            "label": "Move it behind AppInbox",
            "description": "Opening, counting and ending become AppInbox commands, and the three exceptions end. A product change, built test first, at the cost above."
          }
        ],
        "recommended": "Approve it, second path (Recommended)",
        "costOfAppInbox": "Per open, count or end: 10 more round trips (17, 15 and 17 against 7, 5 and 7), three transactions against one, 2.2 to 5.1 times the delay (sections 12 and 13 of plans/active/app-inbox-direct-writes-review.md, on a shared 4-CPU container). Moving all three together was not measured.",
        "answer": "Approve it, second path (Recommended)",
        "answeredOn": "2026-12-23"
      },
      "exceptions": [
        {
          "id": "alm-receipt-record/confirmation-row",
          "state": "approved",
          "rows": [
            "runtime_state_store: one confirmation row per recipient per receipted message in the receipt-record namespace, keyed by toALReceiptRecordConfirmationKey(namespace, ref, recipientPeerId), written by ALReceiptRecord.writeConfirmation in the transaction PSqlAdmissionWorkBackend.write opens; its first guard is insert-if-absent (the row is written only when the read finds none, or replaced once, as condition C1 states)."
          ],
          "rowFamilies": [
            "packages/shared/alm/receipt-record/al-receipt-record-keys.ts#toALReceiptRecordConfirmationKey"
          ],
          "surfaces": [
            "admissionBackendWrites packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeUnlessConflict",
            "transactionOpeners packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#PSqlAdmissionWorkBackend.write",
            "nonTransactionHandleFeeds packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#writePSqlAdmissionCommit"
          ],
          "writes": [
            {
              "owner": "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeConfirmation",
              "callers": [
                "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.count",
                "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.countAhead"
              ],
              "selfCalls": [
                "readHead",
                "writeUnlessConflict"
              ],
              "portCalls": {
                "read": 2,
                "set": 1
              }
            },
            {
              "owner": "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.count",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeConfirmation",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeOutsideAudienceNack",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeUnrecordedOutside"
              ],
              "selfCalls": [
                "read",
                "readView",
                "writeConfirmation"
              ],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.countAhead",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeConfirmation",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeOutsideAudienceNack"
              ],
              "selfCalls": [
                "read",
                "writeConfirmation"
              ],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts#WsQueueBoxServerTrackOrder.writeOutsideAudience",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.createOutboundRuntime.readDequeueAuthority",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.planRepairMessage",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendHeldRow",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendPreparedRecipient",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeOutsideAudience"
              ],
              "selfCalls": [],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeOutsideAudience",
              "callers": [],
              "selfCalls": [],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendHeldRow",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.deferUnpublishedRowToAwaitedRecipients.send"
              ],
              "selfCalls": [],
              "portCalls": {}
            }
          ],
          "incomingPaths": [
            "A session's ACK frame: onControlMessage (packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts) -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.acceptControlMessage -> .acceptAck -> .writeConfirmation -> ALReceiptRecord.count, or ALReceiptRecord.countAhead for an ACK of a server publication that finds no head and that the server's pending row proves.",
            "A recipient's outside-audience NACK of a server publication: packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.acceptControlMessage -> .writeOutsideAudienceNack -> ALReceiptRecord.count, or countAhead when no head exists.",
            "The server's own not-sent record, on an incoming NACK or repair control addressed to the server: acceptServerControl -> packages/shared/alm/outbound/al-outbound-repair-admission.ts#ALOutboundRepairAdmission.acceptControlMessage -> .readRepairAuthority -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.planRepairMessage -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts#WsQueueBoxServerTrackOrder.writeOutsideAudience -> WsQueueBoxServerReceiptAggregation.acceptControlMessage -> .acceptAck -> .writeConfirmation -> ALReceiptRecord.count or countAhead. Of the six call sites of writeOutsideAudience, in five methods, three are on an incoming path: this one, and the cluster notice's and the socket opening's, the last two paths of this list; the dequeue's record of a frozen non-subscriber is the next, and the others are excluded below. writeOutsideAudience is a tracked write owner, so a new method that calls it fails the check.",
            "The server's not-sent record of a frozen non-subscriber at a dequeue (B6). It is a downstream path, listed among these incoming paths because this list is the exception's covered-path list and the maintainer approved this path explicitly on 2026-11-29 (ruling \"Frozen non-subscriber (B6)\"): packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.createOutboundRuntime (its readDequeueAuthority callback, at an outbox row's dequeue) -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-dequeue-authority.ts#WsQueueBoxServerDequeueAuthority.readDequeueAuthority, which reads .readUnroutedFrozenRecipients (beside the durable re-check, in .readAudienceAtDequeue) into its dropped sessions; then the same callback -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts#WsQueueBoxServerTrackOrder.writeOutsideAudience -> WsQueueBoxServerReceiptAggregation.acceptControlMessage -> .acceptAck -> .writeConfirmation -> ALReceiptRecord.count or countAhead. It records outside only the frozen recipients of a frozen-audience row (a granted topic) that its route left out of the admitted audience and that the room's audience holds connected (a live session of an active member with a live connection generation, before the topic's subscriptions narrow it); a left-out frozen recipient the room does not hold connected stays expected. The same row as the paths above, written the same way, at the same call site of writeOutsideAudience. A count that completes the receipt, here or at a later subscriber's ACK frame (acceptControlMessage -> .acceptAck -> .endReceipt), reaches ALReceiptRecord.end, which writes the ended head and the AL_RECEIPT_ENDED row; before B6 such a receipt ended timed-out from the deadline worker. That end is not covered by this exception: it stood under the store's R2 and R3 rulings then, and is now the exception alm-receipt-record/ended-head's where an incoming frame starts it (D1147; see excludedPaths), and the maintainer approved B6 receipts ending on the ACK path on 2026-12-08 (ruling \"B6 receipt end on the ACK path\").",
            "The server's not-sent record on a cluster notice (D1214, 2026-12-23): another instance's outbox notice reaches this one, whose local send skips a recipient: packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeOutsideAudience, called through the interface the bridge holds, so the check does not see that caller -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts#WsQueueBoxServerTrackOrder.writeOutsideAudience -> WsQueueBoxServerReceiptAggregation.acceptControlMessage -> .acceptAck -> .writeConfirmation -> ALReceiptRecord.count, or countAhead when the receipt has no head yet.",
            "The server's not-sent record on a socket opening (D1214, 2026-12-23): the row held for the session is sent and skips a recipient. In an instance with a cluster publisher, as every api-v1 instance with pub/sub is: packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts#deferAwaitedCapturedRecipients -> sendToCapturedLocalTargets -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeOutsideAudience; in one without: packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendHeldRow -> writeOutsideAudience. From there as the path above."
          ],
          "excludedPaths": [
            "The receipt record's open (head and AL_RECEIPT_DEADLINE row) and end (ended head and AL_RECEIPT_ENDED row), and their work rows: each has an exception of its own, alm-receipt-record/open-head (D1214) and alm-receipt-record/ended-head (D1147), and neither is covered by this one.",
            "The receipt worker's claims and releases of AL_RECEIPT_DEADLINE and AL_RECEIPT_ENDED rows (packages/shared/alm/receipt-record/al-receipt-record-worker.ts): downstream work started by a queue row.",
            "The repair window's count of unrecorded outside recipients: packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeUnrecordedOutside, reached only for a repair whose trigger is ack-timeout (packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeRepairView), which work started by a queue row requests: downstream. It calls ALReceiptRecord.count, so it is among the computed callers, and it is not covered.",
            "The server's not-sent record at a dequeue or a retry: packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.createOutboundRuntime (readDequeueAuthority, at an outbox row's dequeue), packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendPreparedRecipient (a claimed send attempt), and WsQueueBoxServerService.planRepairMessage when repair work, not an incoming control, asks for it: downstream. At the dequeue, the record of a frozen non-subscriber is covered (the path above, ruling \"Frozen non-subscriber (B6)\"); every other dequeue drop, a re-check's, is not.",
            "A count a replayed parked control enters (packages/shared/alm/inbound/lane/al-inbound-store-lane.ts, from an inbound work row, through the service's onControlMessage to the same acceptControlMessage; read in the code, run by no test here): downstream.",
            "The not-sent record that the dequeuing instance's own local send of a cluster publication makes (packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts#sendToCapturedLocalTargets, started by an outbox row): downstream. It calls the same functions as the cluster notice and the socket opening, which are covered (the last two paths above)."
          ],
          "criteria": [
            "No policy to re-check: the socket fixes the sender, and the write re-checks the expected set and the deadline inside its own read (packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeConfirmation, packages/shared/alm/receipt-record/validate-al-receipt-record-confirmation.ts#validateALReceiptRecordConfirmation).",
            "Idempotent: the row is written only if absent under the recipient's own key, and a repeat answers repeated (packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeConfirmation).",
            "A loss is rare and not repaired: a count answers conflict only when its commit rolls back and the re-read finds no row; it is not retried, and the receipt can end timed-out without that recipient. The loss is stated as a limit (ruling \"Lost count\") and is counted on every path above, with or without an observer (packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.recordDroppedCount). A count that fails, rather than answering conflict, is counted too (packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.countOrRecordFailure).",
            "What AppInbox would cost was measured by the AppInbox ACK pilot, indicatively (approval.costOfAppInbox).",
            "One narrow row: no other row and no head fence in the write's commit (packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeConfirmation)."
          ],
          "conditions": [
            {
              "id": "C1",
              "statement": "One row per recipient per message; the first write wins; one replacement only: the owner's not-sent over an ahead confirmed of a recipient it never sent.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/alm/receipt-record/al-receipt-record-contract.ts",
                  "name": "counts a repeated confirmation once"
                },
                {
                  "path": "packages/tests/shared/alm/receipt-record/al-receipt-record-contract.ts",
                  "name": "the owner's word replaces an ACK that arrived ahead from a recipient it never sent"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "answers a same-recipient race as a repeat"
                }
              ]
            },
            {
              "id": "C2",
              "statement": "No other row and no head fence: a count does not serialize on the head, so two recipients count at once.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "counts an ACK that finds its head and does not complete the set in a pinned number of round trips"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "counts a second recipient while another instance's count is still uncommitted"
                }
              ]
            },
            {
              "id": "C3",
              "statement": "Validation runs inside the write's own read; a row written ahead of its head is judged by the tally.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/alm/receipt-record/al-receipt-record-contract.ts",
                  "name": "writes nothing for an ACK from outside the expected set"
                },
                {
                  "path": "packages/tests/shared/alm/receipt-record/al-receipt-record-contract.ts",
                  "name": "refuses a confirmation at its deadline"
                },
                {
                  "path": "packages/tests/shared/alm/receipt-record/al-receipt-record-contract.ts",
                  "name": "ignores a confirmation that lands after the end"
                },
                {
                  "path": "packages/tests/shared/alm/receipt-record/al-receipt-record-contract.ts",
                  "name": "ignores an ACK that arrived ahead but after the deadline"
                }
              ]
            },
            {
              "id": "C4",
              "statement": "Only end decides the receipt: a count never completes or ends it.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-record.test.ts",
                  "name": "a count that starts after another instance ended the receipt cannot complete it"
                },
                {
                  "path": "packages/tests/shared/alm/receipt-record/al-receipt-record-contract.ts",
                  "name": "holds one terminal phase when the deadline pass races the last confirmation"
                }
              ]
            },
            {
              "id": "C5",
              "statement": "Only a recipient's own word, or the server's not-sent, counts.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-aggregation.test.ts",
                  "name": "counts nothing for a sender speaking for another recipient"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-aggregation.test.ts",
                  "name": "counts no server ACK that would confirm a recipient: the server speaks for one only to say it sent it nothing"
                }
              ]
            },
            {
              "id": "C6",
              "statement": "Budget: one transaction holding one insert, and two autocommit reads, five round trips with BEGIN and COMMIT for an ACK that finds its head and does not complete the set (the pilot's and the static review's 8 count the whole ACK, its reads after the count included).",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "counts an ACK that finds its head and does not complete the set in a pinned number of round trips"
                }
              ]
            },
            {
              "id": "C7",
              "statement": "Every dropped count (conflict) on every incoming path above is counted, with or without an observer. Each path's count passes its answer to packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.recordDroppedCount, which counts a conflict in the process's packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts#WsQueueBoxServerReceiptLosses, in memory, whatever the observer; the admin realtime read reports it as almReceipts.losses.droppedCounts. The counter counts dropped attempts, one per conflict, from every caller in the process, not only those paths: the repair window's count (writeUnrecordedOutside) and the excluded not-sent callers (the dequeue and sendPreparedRecipient), which reach acceptAck, count there too, and a recipient whose attempt a later count writes, or that two paths count, is counted more than once.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
                  "name": "counts a session's ACK whose count the record drops"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
                  "name": "counts a recipient's outside-audience NACK of a server publication whose count the record drops"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
                  "name": "counts the server's own not-sent record whose count the record drops"
                },
                {
                  "path": "packages/tests/shared-server/rallar-system/admin-operations/read-admin-realtime.test.ts",
                  "name": "reads the current websocket and process-local metric owners"
                }
              ]
            },
            {
              "id": "C8",
              "statement": "A failed count is counted (D1214, \"a failed count is counted\"): every count that rejects is counted in the process's packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts#WsQueueBoxServerReceiptLosses, in memory, by packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.countOrRecordFailure, and reported as almReceipts.losses.failedCounts; it writes no row, and the rejection still reaches the caller. A count that answers conflict is C7's and is not counted here. The count is a stated superset of the condition's words: it takes every caller in the process, the repair window's and the downstream not-sent callers' included; an attempt whose reads fail counts as well as one whose write fails; one that fails after its commit counts though its row is written; and one recipient can be counted more than once.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
                  "name": "counts $name when the count's write fails"
                },
                {
                  "path": "packages/tests/shared-server/rallar-system/admin-operations/read-admin-realtime.test.ts",
                  "name": "reads the current websocket and process-local metric owners"
                }
              ]
            },
            {
              "id": "C9",
              "statement": "The server's not-sent record that finds its head and does not complete the set is one transaction and 5 round trips on PostgreSQL (D1214, \"with 5 round trips pinned by a test\"): one read outside the transaction (the head and the recipient's row), the confirmation row's insert if absent between BEGIN and COMMIT, then the read of the confirmations.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "counts the server's not-sent record that finds its head in a pinned number of round trips"
                }
              ]
            },
            {
              "id": "C10",
              "statement": "Each of the two paths of D1214 is run by a test to a committed row, in memory and on PostgreSQL. What the ruling's option called not verified, \"a count that arrives before the receipt is opened was only read in the code\", ran on PostgreSQL on 2026-12-23 before this exception was widened: a cluster notice's record and a socket opening's, by both of its routes, written while the open is uncommitted and so invisible to it, is written ahead and the opened receipt reads it; and a record written ahead that commits after the open finds the head and is counted in it. No count was lost in either order.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-record.test.ts",
                  "name": "ends the receipt when a cluster notice's send skips its last unconfirmed recipient, already past the row"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts",
                  "name": "ends the receipt when a cluster notice's send skips its last unconfirmed recipient, already past the row"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-ordered-repair.test.ts",
                  "name": "ends a producer row's receipt when the socket of its last unconfirmed recipient opens past the row's sequence"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts",
                  "name": "ends the receipt when the socket $holder holds the row for opens past the row's sequence"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts",
                  "name": "keeps the record a cluster notice makes of an unsent recipient before the receipt is opened"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts",
                  "name": "keeps the record a socket opening makes, from a row $holder holds, before the receipt is opened"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "counts a not-sent record that is written ahead and commits after the head opens"
                }
              ]
            }
          ],
          "endTriggers": [
            "The write widens: a new caller, self call or port call of a write above (direct-write.exception-changed), or a new row or policy on the path.",
            "A receipt fails because of a lost count."
          ],
          "approval": {
            "question": "For recording a recipient's ACK in the receipt record, which way should it go? This writes outside AppInbox under option A: the recipient's confirmation row, on an incoming ACK. The review found the two equally safe. AppInbox has nothing to re-check here, and it costs about 3 times the database transactions per ACK and keeps 2 rows per ACK for a day.",
            "options": [
              {
                "label": "A, a written exception (Recommended)",
                "description": "Keep the direct write and approve it for this one row only, with conditions: tests pin its invariants, a dropped count is counted, and it ends if the write widens, a receipt fails from a lost count, or at ALM feature-complete. Closing the receipt stays its own question. The full measurement isn't needed."
              },
              {
                "label": "A with an AppInbox fallback",
                "description": "Keep the direct write, but when a count is dropped partway, retry it as an AppInbox command. That closes the one gap at no cost in normal running, but means two code paths for one write."
              },
              {
                "label": "Decide after the full measurement",
                "description": "Run the full measurement once (about two hours of quiet machine, after #968's fix), then decide with firm figures."
              },
              {
                "label": "B, move it into AppInbox",
                "description": "Follow the rule without an exception: the ACK becomes an AppInbox command. This needs the second measurement (impact on other AppInbox actions) before building, per your earlier ruling."
              }
            ],
            "recommended": "A, a written exception (Recommended)",
            "costOfAppInbox": "Measured by the AppInbox ACK pilot, indicative only (one run per arm per point; P1 and P2 harness-limited): per ACK 3 transactions and 18 round trips through AppInbox against 1 and 8 today, counting the whole ACK with its reads after the count (condition C6 pins five round trips for the count of an ACK that finds its head and does not complete the set); recording one ACK, p50, 121 ms against 47 at P3 and 392 against 53 at P2; about 2 to 4 times the WAL per send; 2 rows kept per ACK for the one-day result retention.",
            "answer": "A, a written exception (Recommended)",
            "answeredOn": "2026-11-28"
          },
          "rulings": [
            {
              "topic": "ACK scope",
              "question": "This writes outside AppInbox. You approved the confirmation row's direct write 'on an incoming ACK'. The same row is also written on two other paths: (1) when a recipient answers a server-published message with a NACK saying it's outside the audience, and (2) when the server records that it never sent the message to a recipient ('not-sent'). These record the recipient as 'outside' rather than 'confirmed'. They're the same single row, written only if absent, with no permission decision. Should the exception cover them too?",
              "options": [
                {
                  "label": "Yes, cover all three paths (Recommended)",
                  "description": "One exception for the confirmation row on all three paths: an ACK, an outside-audience NACK, and the server's not-sent record. They write the same row in the same way. The tests and conditions apply to all three."
                },
                {
                  "label": "ACK only, as asked",
                  "description": "Keep the exception to the ACK path. The NACK and not-sent paths stay under the open question for the receipt record."
                }
              ],
              "recommended": "Yes, cover all three paths (Recommended)",
              "answer": "Yes, cover all three paths (Recommended)",
              "answeredOn": "2026-11-28"
            },
            {
              "topic": "Lost count",
              "question": "One more question the repository's AppInbox review plan asks (its question 3, 'A lost count'). In rare cases a recipient's confirmation write loses and isn't retried: it needs a receipt row to expire or be removed in the middle of the write, and it has never been seen in any run. That recipient is then missing from the count, and the receipt can end 'timed-out' without it. Today the loss is recorded only when a diagnostic observer is switched on. Your exception ruling already requires 'a dropped count is counted'. Should the review record your answer as 'state it as a limit and always count it', rather than retrying it?",
              "options": [
                {
                  "label": "State it as a limit, always count it (Recommended)",
                  "description": "Record question 3 as answered: a lost count is a stated limit, and every one is counted, with or without the observer. Its follow-up slice adds that counter. If a receipt ever fails because of a lost count, the exception ends, which you already ruled."
                },
                {
                  "label": "Retry it",
                  "description": "Add a retry for a lost count. That's new behaviour: it would need its own design, and it would widen the write."
                },
                {
                  "label": "Leave question 3 open",
                  "description": "Don't record an answer yet; the exception's conditions still require counting it."
                }
              ],
              "recommended": "State it as a limit, always count it (Recommended)",
              "answer": "State it as a limit, always count it (Recommended)",
              "answeredOn": "2026-11-28"
            },
            {
              "topic": "Frozen non-subscriber (B6)",
              "question": "T1 design, question 5 of 7 (#1006). B6: a frozen recipient that holds no subscription, handed over to WS, stays expected and unconfirmed, so the receipt reads timed-out. Over RTC such a recipient answers not-subscribed and is recorded outside. The fix writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for incoming database mutations\". It widens the receipt-record confirmation rows (store alm-receipt-record, under review) that WsQueueBoxServerTrackOrder.writeOutsideAudience writes at a dequeue, to the frozen sessions that the delivery narrowing excludes. The registry lists that dequeue path among the excluded paths of the approved exception alm-receipt-record/confirmation-row, so no approval covers it today. AppInbox instead: one AppInbox transaction per narrowed frozen recipient, not measured. How should B6 close?",
              "options": [
                {
                  "label": "Approve, written exception (Recommended)",
                  "description": "Approve the widening on the dequeue path, as a written exception."
                },
                {
                  "label": "Through AppInbox",
                  "description": "Through AppInbox."
                },
                {
                  "label": "No write, a stated limit",
                  "description": "Do not write, and state B6 as a limit."
                }
              ],
              "recommended": "Approve, written exception (Recommended)",
              "answer": "Approve, written exception (Recommended)",
              "answeredOn": "2026-11-29"
            },
            {
              "topic": "B6 receipt end on the ACK path",
              "question": "This writes outside AppInbox (T1 slice 3, B6). The rule it departs from: AppInbox is mandatory for every incoming database mutation. With B6, a handed-over frozen send whose non-subscriber is now counted outside can complete its receipt, so the receipt end (the ended head and the AL_RECEIPT_ENDED row, written by ALReceiptRecord.end) now runs on the incoming ACK path (acceptControlMessage → acceptAck → writeConfirmation → endReceipt). Before, such receipts ended timed-out from the deadline worker. The end write already exists on this path for ordinary ACKs, and is under your R2 (decide with the inbound store) and R3 (measure first) rulings. AppInbox instead: not measured. Do you approve B6 receipts ending on the ACK path?",
              "options": [
                {
                  "label": "Approve, R2/R3 still govern (Recommended)",
                  "description": "B6 receipts end on the ACK path through the existing end write; the registry and PR record this, and the end stays under R2 and R3 (not covered by the confirmation-row exception)."
                },
                {
                  "label": "Keep B6 ends on the deadline worker",
                  "description": "The outside count never completes the receipt on the ACK path; B6 receipts still end at the deadline, so the handed-over send would not read acknowledged at once. B6's acceptance would need to change."
                },
                {
                  "label": "Route the end through AppInbox first",
                  "description": "Hold slice 3 until the receipt end moves into AppInbox (cost not measured; R3 asks to measure first)."
                }
              ],
              "recommended": "Approve, R2/R3 still govern (Recommended)",
              "answer": "Approve, R2/R3 still govern (Recommended)",
              "answeredOn": "2026-12-08"
            },
            {
              "topic": "Cluster notice and socket opening (D1214)",
              "question": "This writes outside AppInbox and departs from the rule \"AppInbox is mandatory for every incoming database mutation\". It exists today. ALReceiptRecord.count (store alm-receipt-record) writes one confirmation row in runtime_state_store, only if absent, for each recipient the server did not send to, in one transaction. Two incoming paths have no ruling yet: a notice from another server whose local send skips a recipient, and a socket that opens and is sent a waiting message, which skips a recipient. AppInbox would cost 15 database round trips instead of 5, 2.8 to 5.0 times the delay, 21 to 35% of the top rate, and 2 extra rows per count kept for a day. It would retry a failed count; today only a failed one on a server notice is retried, and otherwise the receipt can end as timed out without it. May these two paths write directly?",
              "options": [
                {
                  "label": "Add both to the exception (Recommended)",
                  "description": "The approved exception for this row also lists these two paths, under its existing conditions, with 5 round trips pinned by a test, and one new condition, built test first: a failed count is counted. The exception still ends if the write widens, if a receipt fails because of a lost count, or when ALM is feature-complete. Not verified: a count that arrives before the receipt is opened was only read in the code."
                },
                {
                  "label": "Move these two behind AppInbox",
                  "description": "These two paths become an AppInbox command, at the measured cost, in its own pull request. A player's own confirmation keeps the direct write, so the same row then has two write paths. It also reopens the exception you approved for closing a receipt (D1147)."
                }
              ],
              "recommended": "Add both to the exception (Recommended)",
              "answer": "Add both to the exception (Recommended)",
              "answeredOn": "2026-12-23"
            },
            {
              "topic": "The end at feature-complete (D1232)",
              "question": "This writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". It follows from your answer on the store alm-receipt-record. Your approval of 28 November for the confirmation row says that it ends when ALM is declared feature-complete. Opening and ending a receipt have no such end date. Now that the store is approved, should that end date stay? Row: one confirmation row in runtime_state_store per answering recipient. Paths: an ACK, NACK or repair message, a notice from another server, and a socket that opens. AppInbox would cost 15 database round trips instead of 5, three transactions instead of one, and 2.8 to 5.0 times the delay, measured for the counts the server makes itself.",
              "options": [
                {
                  "label": "Remove that end (Recommended)",
                  "description": "The count stays direct under the store's approval. Its two other ends stay: if the write widens, or if a receipt fails because of a lost count."
                },
                {
                  "label": "Keep it",
                  "description": "When ALM is declared feature-complete, the count needs a new ruling from you before it can stay direct."
                },
                {
                  "label": "Move the count behind AppInbox",
                  "description": "The count becomes an AppInbox command. A product change, built test first, at the cost above."
                }
              ],
              "recommended": "Remove that end (Recommended)",
              "answer": "Remove that end (Recommended)",
              "answeredOn": "2026-12-23"
            }
          ]
        },
        {
          "id": "alm-receipt-record/ended-head",
          "state": "approved",
          "rows": [
            "runtime_state_store: the head row of one receipted message in the receipt-record namespace, keyed by toALReceiptRecordHeadKey(namespace, ref), rewritten from open to complete or timed-out by ALReceiptRecord.end through ALReceiptRecord.writeHead in the transaction PSqlAdmissionWorkBackend.write opens; its first guard is the fence on the head's revision (setFence), so an `end` that lost the head writes nothing. The same transaction inserts, only if absent, the head's one AL_RECEIPT_ENDED work row in resource_inbox, keyed by toALReceiptRecordWorkKey; the approval names both rows and no other."
          ],
          "rowFamilies": [
            "packages/shared/alm/receipt-record/al-receipt-record-keys.ts#toALReceiptRecordHeadKey",
            "packages/shared/alm/receipt-record/al-receipt-record-work-entry.ts#toALReceiptRecordWorkKey"
          ],
          "surfaces": [
            "admissionBackendWrites packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeUnlessConflict",
            "transactionOpeners packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#PSqlAdmissionWorkBackend.write",
            "nonTransactionHandleFeeds packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#writePSqlAdmissionCommit"
          ],
          "writes": [
            {
              "owner": "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.end",
              "callers": [
                "packages/shared/alm/receipt-record/al-receipt-record-worker.ts#ALReceiptRecordWorker.endAtDeadline",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.endReceipt"
              ],
              "selfCalls": [
                "listConfirmations",
                "readHead",
                "writeHead",
                "writeUnlessConflict"
              ],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.endReceipt",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.acceptAck",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.answerOpened",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeOutsideAudienceNack",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeOwnReceiptOpening",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.planRepairMessage"
              ],
              "selfCalls": [],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.answerOpened",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.answerCopy",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.answerFromView",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.openAdmittedReceipt"
              ],
              "selfCalls": [
                "endReceipt",
                "writeAnswer"
              ],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.acceptControlMessage",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.createInboundRuntime.onControlMessage",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts#WsQueueBoxServerTrackOrder.writeOutsideAudience"
              ],
              "selfCalls": [
                "acceptAck",
                "writeOutsideAudienceNack"
              ],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts#WsQueueBoxServerSocketIngress.admitAuthorizedMessage",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.createInboundRuntime.onReplayAdmitted"
              ],
              "selfCalls": [
                "answerCopy",
                "nowMs",
                "openAdmittedReceipt"
              ],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts#WsQueueBoxServerTrackOrder.writeOutsideAudience",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.createOutboundRuntime.readDequeueAuthority",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.planRepairMessage",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendHeldRow",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendPreparedRecipient",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeOutsideAudience"
              ],
              "selfCalls": [],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeOutsideAudience",
              "callers": [],
              "selfCalls": [],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendHeldRow",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.deferUnpublishedRowToAwaitedRecipients.send"
              ],
              "selfCalls": [],
              "portCalls": {}
            }
          ],
          "incomingPaths": [
            "A session's ACK frame that reads the set complete, a repeated ACK included: onControlMessage (packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts) -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.acceptControlMessage -> .acceptAck -> .endReceipt -> ALReceiptRecord.end.",
            "A recipient's outside-audience NACK of a server publication that completes the set: packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.acceptControlMessage -> .writeOutsideAudienceNack -> .endReceipt -> ALReceiptRecord.end.",
            "A receipted data frame whose opened head is already complete: admitAuthorizedMessage (packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts) -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt -> .openAdmittedReceipt -> .answerOpened -> .endReceipt -> ALReceiptRecord.end.",
            "A re-sent copy of a receipted data frame that finds the head open and complete, its `end` having been lost: admitAuthorizedMessage -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt -> .answerCopy -> .answerFromView -> .answerOpened -> .endReceipt -> ALReceiptRecord.end; and a dedup-row duplicate whose head is gone and whose open answers a complete view, .answerCopy -> .answerOpened. The end by a copy that is a duplicate by its live id alone was approved before, on 2026-12-02 (\"Open nothing; end approved (Recommended)\", quoted in the store's rows).",
            "The server's own record of a recipient it did not send to, made as a server-made outside-audience ACK, when it completes a set in which a confirmation was already counted (an outside record alone completes none): packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts#WsQueueBoxServerTrackOrder.writeOutsideAudience -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.acceptControlMessage -> .acceptAck -> .endReceipt -> ALReceiptRecord.end, on its three incoming entries, approved on 2026-12-22: (a) an incoming NACK or repair control addressed to the server whose repair drops a session, acceptServerControl -> packages/shared/alm/outbound/al-outbound-repair-admission.ts#ALOutboundRepairAdmission.acceptControlMessage -> .readRepairAuthority -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.planRepairMessage -> writeOutsideAudience; (b) a cluster notice, packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeOutsideAudience; (c) a socket opening, which sends the row held for the session: in an instance with a cluster publisher, as every api-v1 instance with pub/sub is, packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts#deferAwaitedCapturedRecipients -> sendToCapturedLocalTargets -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.writeOutsideAudience; in one without, packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendHeldRow -> writeOutsideAudience. (b) and (c) are approved here for the `end` only: the confirmation rows their records write are the exception alm-receipt-record/confirmation-row's (D1214)."
          ],
          "excludedPaths": [
            "The `end`s no incoming frame starts, which the rule does not ask an approval for and which this exception neither covers nor changes: the deadline worker's (packages/shared/alm/receipt-record/al-receipt-record-worker.ts#ALReceiptRecordWorker.endAtDeadline, from an AL_RECEIPT_DEADLINE work row), a server publication's at its dequeue (packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeOwnReceiptOpening, from an outbox row), the ACK-window repair's (the branch of packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.planRepairMessage for a request whose trigger is ack-timeout, which only the server's own repair-hint work row carries), a replayed pending admission's (packages/shared/alm/inbound/lane/al-inbound-store-lane.ts, from an inbound work row, through the service's onReplayAdmitted -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt), repair work whose plan drops a session (a repair-hint work row -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.planRepairMessage -> writeOutsideAudience), a replayed parked control's (packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.replayControl and packages/shared/alm/outbound/al-outbound-repair-admission.ts#ALOutboundRepairAdmission.replayControlAdmission; read in the code, run by no test), and the server's own record of an unsent recipient at an outbox row's dequeue (readDequeueAuthority in packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.createOutboundRuntime), a claimed send attempt (packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.sendPreparedRecipient) or the dequeuing instance's own local send of a cluster publication (packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts#sendToCapturedLocalTargets; read in the code, run by no test). They call the same functions, so they are among the computed callers.",
            "The ack-timeout branch of packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.planRepairMessage on an incoming control: an incoming NACK or repair control reaches planRepairMessage with the trigger nack or repair, for which writeRepairView answers no view, so that branch ends no head for it (the same control's not-sent record can, which is incoming path (a) above). A second question followed on 2026-12-22 and its answer covers nothing. The session's first trace report called the call at WsQueueBoxServerService.planRepairMessage a fourth incoming path, and the maintainer was asked: \"Receipt record's `end` (D1147): the untraced call site is a fourth incoming path, so I show it to you before the registry entry is written. This writes outside AppInbox; it departs from \"AppInbox is mandatory for every incoming database mutation\", and widens by one the path list you approved today. Rows (unchanged): the receipt record's head row in `runtime_state_store` and one `AL_RECEIPT_ENDED` work row in `resource_inbox`, in the same one transaction. Path: an incoming gap NACK, not-yet-in-sync NACK or repair request about a room send the server relays, whose head the record counted complete and no `end` has ended (`acceptControlMessage` -> `ALOutboundRepairAdmission.readRepairAuthority` -> `WsQueueBoxServerService.planRepairMessage` -> `endReceipt` -> `ALReceiptRecord.end`). It is the repair of a lost `end`. Ran: the frame reaches the function (9 times in the unit suites); that it ends a complete open head on this entry ran in no existing test and is read from the code. AppInbox cost instead: as measured for the `end` (17 round trips against 7). Do you approve this path under the same exception?\" Options: \"Approve, pinned by a test (Recommended)\": \"The path joins the approved list under the same conditions, and the session adds a test in which an incoming repair control that finds an open complete head ends it, so the part now only read is run.\"; \"Not from the incoming entry\": \"The incoming repair control no longer ends the head; only the queue-row entry of the same function does. A lost `end` then waits for the repair row or the receipt's deadline. A product change, built test first.\"; \"Show me the test result first\". Answer: \"Approve, pinned by a test (Recommended)\". The premise was false: planRepairMessage ends a head only when writeRepairView answers a view, which it does only for a request whose trigger is ack-timeout, and only the server's own repair-hint work row carries that trigger (packages/shared/alm/outbound/al-outbound-repair-admission.ts#toAckTimeoutRepairHint); a peer's control becomes a hint whose trigger is nack or repair (packages/shared/alm/outbound/control/to-al-outbound-control-repair-hint.ts). So an incoming control never reaches the `end` of that branch, the path the question described does not exist, and that answer approves nothing; condition C3's tests pin it the right way round. What an incoming control does reach is the not-sent record's route, found by those tests and approved by the third asking, the exception's approval.",
            "The receipt record's open (the head's first write and its AL_RECEIPT_DEADLINE row, ALReceiptRecord.open, which shares ALReceiptRecord.writeHead): not covered by this approval; it has an exception of its own, alm-receipt-record/open-head (D1214).",
            "The confirmation rows a count writes: the exception alm-receipt-record/confirmation-row, with its own conditions.",
            "The receipt worker's claims, renewals and releases of AL_RECEIPT_DEADLINE and AL_RECEIPT_ENDED rows and its terminal receipt (packages/shared/alm/receipt-record/al-receipt-record-worker.ts): downstream work started by a queue row; the terminal receipt is the worker's later step (\"Keep two steps\")."
          ],
          "criteria": [
            "No policy to re-check: end(ref) carries no principal and decides from the head and its confirmations, which it reads again on every call (packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.end, packages/shared/alm/receipt-record/compute-al-receipt-record-ending.ts#computeALReceiptRecordEnding).",
            "Idempotent on the head's fence: the head is rewritten only at the revision the `end` read, and an `end` that finds it ended, or loses the fence, answers conflict and writes nothing (packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.end, packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeHead).",
            "A lost `end` is counted and is made good by a later one: a rejected `end` is counted (packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.endReceipt, packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts#WsQueueBoxServerReceiptLosses.recordFailedEnd), and the receipt is then ended by a re-sent copy or a later ACK that reads the set complete, by the ACK-window repair, or by the deadline work.",
            "What AppInbox would cost was measured (approval.costOfAppInbox; plans/active/app-inbox-direct-writes-review.md, section 12).",
            "Moving it would not give the store one mutation path: the count and the open (each an approved exception) and the `end`s no incoming frame starts (excludedPaths) stay direct, and the head keeps its fence either way (packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeHead)."
          ],
          "conditions": [
            {
              "id": "C1",
              "statement": "A failed `end` on an incoming path is counted like the other receipt losses: every ALReceiptRecord.end that packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.endReceipt asks for and that rejects is counted in the process's WsQueueBoxServerReceiptLosses, in memory, and reported as almReceipts.losses.failedEnds; the rejection still reaches the caller, and conflict, head-absent and not-due are answers and are not counted. The count is a stated superset of the condition's words: it takes every caller of endReceipt, so also every entry a queue row starts that passes through it (a server publication at its dequeue, the ACK-window repair, a replayed pending admission, the server's record of an unsent recipient at a dequeue or a claimed send), and one receipt can be counted more than once; it does not take the deadline worker's own `end`. The coordinating session told the maintainer of the superset; no objection was given, and that is not a ruling.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
                  "name": "counts the end of an ACK that completes the set when the end's write fails"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
                  "name": "counts nothing for an end that loses to another end"
                }
              ]
            },
            {
              "id": "C2",
              "statement": "The `end` is one transaction on the head's fence and 7 round trips on PostgreSQL: three reads outside the transaction (the head, the confirmations, the work row), then the head's conditional update and the AL_RECEIPT_ENDED insert inside it; an `end` that loses the fence, or finds the head ended, writes nothing.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "ends a complete head in one transaction and a pinned number of round trips"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "writes nothing for an end that loses the head's fence, or that finds the head ended"
                }
              ]
            },
            {
              "id": "C3",
              "statement": "Every entry is run by a test through to a committed `end` (the approval's \"every entry run by a test\"): a re-sent copy that finds the head open and complete ends it; an incoming NACK or repair control that drops nobody leaves an open complete head open and writes nothing to the record, and the ACK-window repair, which only the server's own work row starts, ends it; the server's record of an unsent recipient ends a head it completes on an incoming NACK or repair control, on a cluster notice and on a socket opening, each in memory and on PostgreSQL. The approval's \"Not verified: 6 and 7 on PostgreSQL\" was true when it was asked; both ran there afterwards, the same day, the socket opening through the cluster bridge and through the service.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-own-receipt.test.ts",
                  "name": "completes a server publication a recipient answers outside its audience: %s"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-record.test.ts",
                  "name": "counts an ACK that arrives before its head"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-retransmission.test.ts",
                  "name": "is ended by the copy its origin sends again, before the row's window"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-retransmission.test.ts",
                  "name": "is left open by a recipient's $name that drops nobody, which writes nothing to the record"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-retransmission.test.ts",
                  "name": "ends at the row's next window a receipt the record counted complete whose end was lost"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-retransmission.test.ts",
                  "name": "is ended on the arrival of a recipient's $name whose repair drops a session that left"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts",
                  "name": "ends the receipt on the arrival of a recipient's repair request whose repair drops the session that left"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-record.test.ts",
                  "name": "ends the receipt when a cluster notice's send skips its last unconfirmed recipient, already past the row"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-ordered-repair.test.ts",
                  "name": "ends a producer row's receipt when the socket of its last unconfirmed recipient opens past the row's sequence"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts",
                  "name": "ends the receipt when a cluster notice's send skips its last unconfirmed recipient, already past the row"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts",
                  "name": "ends the receipt when the socket $holder holds the row for opens past the row's sequence"
                }
              ]
            }
          ],
          "endTriggers": [
            "The write widens: a new caller, self call or port call of a write above (direct-write.exception-changed), or a new row, incoming path or policy on the path. The check sees a direct caller only: a caller through an interface passes, as the cluster bridge's call of WsQueueBoxServerService.writeOutsideAudience does, so the review of a change must look for one. The approval's \"a new caller fail check:direct-writes\" says more than the check does.",
            "The receipt record's count or its open moves behind AppInbox. Both triggers are from the first asking's answer (\"it ends if the write widens or the record's count or open moves behind AppInbox\"); the approval that replaced it names conditions and no end trigger, and nothing in it withdraws these."
          ],
          "approval": {
            "question": "Receipt record's `end` (D1147, #1232), asked again because my last card offered no AppInbox option, which the registry requires. This writes outside AppInbox; it departs from \"AppInbox is mandatory for every incoming database mutation\". Rows: the receipt record's head row in `runtime_state_store` (open -> complete or timed-out, conditional on its revision) and one `AL_RECEIPT_ENDED` work row in `resource_inbox`, in one transaction, written by `ALReceiptRecord.end`. Seven incoming entries reach it, each run by a test: (1) a session's ACK that completes the set; (2) an outside-audience NACK; (3) a receipted data frame whose head is open and complete; (4) a re-sent copy; (5) an incoming NACK or repair control whose repair drops a session (also run on PostgreSQL); (6) a cluster notice; (7) a socket opening. In 5 to 7 the server's record of an unsent recipient enters as a server-made ACK. The store `alm-receipt-record` stays under review: the receipt's `open` has no ruling. What AppInbox would cost instead, measured on a shared 4-CPU container: 17 round trips against 7, three transactions against one, 2.5 to 4.2 times the latency (about +9 ms a message locally), 26 to 41 % of the saturation rate. Which do you choose? Your answer replaces both earlier ones.",
            "options": [
              {
                "label": "Written exception, all seven (Recommended)",
                "description": "An exception under the under-review store lists the seven entries. Conditions as built: failed ends counted, the write pinned at one transaction and 7 round trips, every entry run by a test; eight owner functions make a new caller fail check:direct-writes. Not verified: 6 and 7 on PostgreSQL."
              },
              {
                "label": "Move the end behind AppInbox",
                "description": "The `end` on all seven incoming entries becomes an AppInbox command. Cost as measured above (17 round trips against 7, 26 to 41 % of the saturation rate). A product change, built test first in #1232 or its own pull request."
              },
              {
                "label": "Exception for 1 to 5, AppInbox for 6 and 7",
                "description": "The cluster notice and socket opening, whose counts are still under review and which ran in memory only, end the head through AppInbox; the other five keep the written exception. Cost of the split not measured."
              }
            ],
            "recommended": "Written exception, all seven (Recommended)",
            "costOfAppInbox": "Measured on a shared 4-CPU container, not a quiet machine, on 2026-12-22 and again on 2026-12-23, because the first run had PostgreSQL's JIT on, which api-v1 turns off (plans/active/app-inbox-direct-writes-review.md, section 12; harness packages/tests/shared-server/integration/postgres/receipt-end-measurement/): one AppInbox command per message is 17 round trips against 7 and three transactions against one, 2.5 to 4.2 times the latency (8 to 10 ms more a message locally, 56 to 58 ms more at 5 ms a round trip), 25 to 42 percent of the saturation rate, and two more rows kept a day per ended message; both keep up at 2, 10 and 50 messages a second. The question above holds the first run's figures, 2.5 to 4.2 times and 26 to 41 percent, which the maintainer ruled on; the comparison points the same way. The quiet-machine run the ruling of 2026-11-28 named was not made.",
            "answer": "Written exception, all seven (Recommended)",
            "answeredOn": "2026-12-22"
          },
          "rulings": [
            {
              "topic": "First asking, replaced by the approval",
              "question": "The receipt record's `end`, after its measurement (#1232). Option A writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for every incoming database mutation\". Rows written: the receipt record's head row in `runtime_state_store` (open -> complete or timed-out, conditional on its revision) and one `AL_RECEIPT_ENDED` work row in `resource_inbox`, in one transaction that `PSqlAdmissionWorkBackend.write` opens. Paths: an incoming ACK that completes the set (`acceptControlMessage` -> `acceptAck` -> `endReceipt`), an outside-audience NACK that completes it (`writeOutsideAudienceNack`), a receipted data frame or re-sent copy whose head is open and complete (`writeAdmittedReceipt` -> `answerOpened` / `answerCopy`), each -> `ALReceiptRecord.end`; store `alm-receipt-record`. One more call site of `endReceipt` (service.ts:670) is not yet traced. What AppInbox would cost instead, measured on a shared 4-CPU container (not a quiet machine): 17 round trips against 7, three transactions against one, 2.5 to 4.2 times the latency (about +9 ms a message locally, +56 ms at 5 ms a round trip), 26 to 41 % of the saturation rate, two more rows kept a day per ended message; both keep up at 2, 10 and 50 messages a second and at that rate other AppInbox commands were not measurably slowed. Which do you choose?",
              "options": [
                {
                  "label": "Written exception on the transport admission path (Recommended)",
                  "description": "The direct `end` stays, approved in the registry for exactly these rows and paths, with conditions (the session's proposal): a failed `end` on an incoming path is counted like the other receipt losses, a test pins the one-transaction fenced shape and its 7 round trips, and it ends if the write widens or the record's count or open moves behind AppInbox. The untraced call site is traced and shown to you before the registry entry is written."
                },
                {
                  "label": "Behind AppInbox",
                  "description": "The `end` on incoming paths becomes one AppInbox command per message at the measured cost. The deadline worker's `end`, the count and the open stay direct. A port, an operation family and a retention rule are built in a slice of its own. Gains a retry of a failed end."
                },
                {
                  "label": "Quiet-machine run first",
                  "description": "No ruling yet. You or a quiet host run `npm run perf:alm:receipt-end` (about an hour) and the question returns with those figures. The ratios found are 2.5 to 4.2 times against a run-to-run spread of at most 1.35."
                }
              ],
              "recommended": "Written exception on the transport admission path (Recommended)",
              "answer": "Written exception on the transport admission path (Recommended)",
              "answeredOn": "2026-12-22"
            },
            {
              "topic": "Path list, second asking, replaced by the approval",
              "question": "Receipt record's `end` (D1147, #1232), before its registry entry: the path list you approved is short by three incoming entries. This writes outside AppInbox; it departs from \"AppInbox is mandatory for every incoming database mutation\". Rows (unchanged): the head row in `runtime_state_store` and one `AL_RECEIPT_ENDED` work row in `resource_inbox`, in the same one transaction. The server records a recipient it did not send to as a server-made ACK, which enters the same `acceptAck` -> `endReceipt` -> `ALReceiptRecord.end` you approved, and ends the head when that record completes the set (only when a real confirmation was counted before it). Entries not named before: (a) an incoming NACK or repair control whose repair drops a session (`readRepairAuthority` -> `planRepairMessage` -> `writeOutsideAudience`): ran, in memory and on PostgreSQL. (b) a cluster notice (`WsQueueBoxServerService.writeOutsideAudience`) and (c) a socket opening (`sendHeldRow`): ran, in memory only; you ruled both incoming on 2026-11-29 and their counts stay under review. Callers enumerated by code search: 13 entries, 7 incoming. AppInbox cost instead: as measured for the `end` (17 round trips against 7, three transactions against one). Which do you choose?",
              "options": [
                {
                  "label": "Approve all three (Recommended)",
                  "description": "The exception lists (a), (b), (c). (b) and (c) are approved for the `end` only; their counts stay under review. New callers of the three owner functions fail check:direct-writes. Not verified: (b), (c) on PostgreSQL; production frequency."
                },
                {
                  "label": "Approve (a) only",
                  "description": "(b) and (c) are recorded in the exception as incoming entries not covered, under review with their counts. The exception then stands with known uncovered entries."
                },
                {
                  "label": "End only on a session's own frame",
                  "description": "The server-made ACK counts but does not end the head; it ends at a later ACK, a repair window or its deadline. A product change, built test first; cost of the longer-open heads not measured."
                }
              ],
              "recommended": "Approve all three (Recommended)",
              "answer": "Approve all three (Recommended)",
              "answeredOn": "2026-12-22"
            }
          ]
        },
        {
          "id": "alm-receipt-record/open-head",
          "state": "approved",
          "rows": [
            "runtime_state_store: the head row of one receipted message in the receipt-record namespace, keyed by toALReceiptRecordHeadKey(namespace, ref), written open by ALReceiptRecord.open through ALReceiptRecord.writeHead in the transaction PSqlAdmissionWorkBackend.write opens; its first guard is insert-if-absent (setFence on a head the read found absent), so an `open` that finds a head, or loses to another `open`, writes nothing. The same transaction inserts the head's one AL_RECEIPT_DEADLINE work row in resource_inbox, keyed by toALReceiptRecordWorkKey; the approval names both rows and no other."
          ],
          "rowFamilies": [
            "packages/shared/alm/receipt-record/al-receipt-record-keys.ts#toALReceiptRecordHeadKey",
            "packages/shared/alm/receipt-record/al-receipt-record-work-entry.ts#toALReceiptRecordWorkKey"
          ],
          "surfaces": [
            "admissionBackendWrites packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeUnlessConflict",
            "transactionOpeners packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#PSqlAdmissionWorkBackend.write",
            "nonTransactionHandleFeeds packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#writePSqlAdmissionCommit"
          ],
          "writes": [
            {
              "owner": "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.open",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.openReceipt"
              ],
              "selfCalls": [
                "readHead",
                "readView",
                "writeHead",
                "writeUnlessConflict"
              ],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeHead",
              "callers": [
                "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.end",
                "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.open"
              ],
              "selfCalls": [],
              "portCalls": {
                "setFence": 1,
                "writeWork": 1
              }
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.openReceipt",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.answerCopy",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.openAdmittedReceipt",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.openOwnReceipt"
              ],
              "selfCalls": [],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.openAdmittedReceipt",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt"
              ],
              "selfCalls": [
                "answerOpened",
                "isEncodable",
                "openReceipt",
                "writeAnswer"
              ],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.answerCopy",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt"
              ],
              "selfCalls": [
                "answerFromView",
                "answerOpened",
                "isEncodable",
                "nowMs",
                "openReceipt"
              ],
              "portCalls": {}
            },
            {
              "owner": "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt",
              "callers": [
                "packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts#WsQueueBoxServerSocketIngress.admitAuthorizedMessage",
                "packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.createInboundRuntime.onReplayAdmitted"
              ],
              "selfCalls": [
                "answerCopy",
                "nowMs",
                "openAdmittedReceipt"
              ],
              "portCalls": {}
            }
          ],
          "incomingPaths": [
            "A WebSocket data frame that asks for a receipt and has recipients, after its admission has committed, a client unicast that names no room included: packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts#WsQueueBoxServerSocketIngress.admitAuthorizedMessage -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt -> .openAdmittedReceipt -> .openReceipt -> ALReceiptRecord.open.",
            "The same message sent again by its sender, a duplicate by its own deduplication row, that finds no head: packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts#WsQueueBoxServerSocketIngress.admitAuthorizedMessage -> packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt -> .answerCopy -> .openReceipt -> ALReceiptRecord.open. A copy that is a duplicate by its live id alone, or that is kept for admission, opens nothing (\"Open nothing; end approved (Recommended)\", 2026-12-02, quoted in the store's rows)."
          ],
          "excludedPaths": [
            "The `open`s no incoming frame starts, which the rule does not ask an approval for and which this exception neither covers nor changes: a server publication's at its dequeue (packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeOwnReceiptOpening, from an outbox row), the ACK-window repair's of one (packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.openOwnRepairView, from the server's own repair work row), and a replayed pending admission's (packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts#WsQueueBoxServerService.createInboundRuntime.onReplayAdmitted, from an inbound work row). They call the same functions, so they are among the computed callers.",
            "The head's end and its AL_RECEIPT_ENDED row, which shares ALReceiptRecord.writeHead: the exception alm-receipt-record/ended-head (D1147).",
            "The confirmation rows a count writes: the exception alm-receipt-record/confirmation-row, with its own conditions.",
            "The receipt worker's claims, renewals and releases of AL_RECEIPT_DEADLINE rows (packages/shared/alm/receipt-record/al-receipt-record-worker.ts): downstream work started by a queue row."
          ],
          "criteria": [
            "No policy to re-check: the message is already admitted, and the opening carries the audience that admission stored (packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.writeAdmittedReceipt).",
            "Idempotent: the head is written only if absent, and an `open` that finds one, or loses to another, answers conflict and writes nothing (packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.open, packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeHead).",
            "A lost `open` is counted, and usually made good by the sender's next copy, which opens the head when it can (packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.answerCopy, packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts#WsQueueBoxServerReceiptLosses.recordFailedOpen). It is never made good for a message with no deadline, with one that ends before the first resend or beyond the 30-minute window, or when every resend's `open` fails too; an instance lost between the admission and the `open` is counted nowhere. The maintainer ruled on those words: \"A receipt that no resend repairs stays lost, but it is counted, unless the server itself is lost.\"",
            "What AppInbox would cost was measured (approval.costOfAppInbox; plans/active/app-inbox-direct-writes-review.md, section 13)."
          ],
          "conditions": [
            {
              "id": "C1",
              "statement": "A failed write is counted: every ALReceiptRecord.open that packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.openReceipt asks for and that rejects is counted in the process's packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts#WsQueueBoxServerReceiptLosses, in memory, and reported as almReceipts.losses.failedOpens; it writes no row, and the rejection still reaches the caller. A conflict and a refused opening are answers and are not counted. The count is a stated superset of the condition's words: it takes every caller of openReceipt, so also the three a queue row starts (excludedPaths), and an `open` that fails after its commit, in the read that follows it, counts though its rows are written.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
                  "name": "counts the open of $name when the open's write fails"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
                  "name": "counts nothing for an open that loses to another open"
                },
                {
                  "path": "packages/tests/shared-server/rallar-system/admin-operations/read-admin-realtime.test.ts",
                  "name": "reads the current websocket and process-local metric owners"
                }
              ]
            },
            {
              "id": "C2",
              "statement": "The `open` is one transaction and 7 round trips on PostgreSQL, whatever the number of recipients: two reads outside the transaction (the head, the work row), the head's insert if absent and the AL_RECEIPT_DEADLINE insert between BEGIN and COMMIT, then the read of the confirmations. An `open` that finds a head, or loses to another, writes nothing.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "opens a head in one transaction and a pinned number of round trips"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/al-receipt-record.test.ts",
                  "name": "writes nothing for an open that loses to another open, or that finds a head"
                },
                {
                  "path": "packages/tests/shared/alm/receipt-record/al-receipt-record-contract.ts",
                  "name": "opens a head with its deadline work in one commit"
                }
              ]
            },
            {
              "id": "C3",
              "statement": "Both incoming paths are run by a test to a committed head, in memory and on PostgreSQL. This is evidence for the path list and not a condition the maintainer named.",
              "state": "met",
              "tests": [
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-record.test.ts",
                  "name": "completes a receipt admitted on one instance from ACKs counted on two others"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts",
                  "name": "completes a receipt admitted on one instance and confirmed on two others"
                },
                {
                  "path": "packages/tests/shared/services/ws-queue-box-server-receipt-record.test.ts",
                  "name": "a re-sent copy opens the record its admission never opened: %s"
                },
                {
                  "path": "packages/tests/shared-server/integration/postgres/ws-receipt-record-cluster.test.ts",
                  "name": "opens the record from a re-sent copy when the admitting instance was lost between its admission and its open"
                }
              ]
            }
          ],
          "endTriggers": [
            "The write widens: a new caller, self call or port call of a write above (direct-write.exception-changed), or a new row, incoming path or policy on the path. The check sees a direct caller only: a caller through an interface passes, so the review of a change must look for one."
          ],
          "approval": {
            "question": "This writes outside AppInbox and departs from the rule \"AppInbox is mandatory for every incoming database mutation\". It exists today. For each accepted message that asks for a receipt and has recipients, ALReceiptRecord.open (store alm-receipt-record) writes one head row in runtime_state_store, only if absent, and one AL_RECEIPT_DEADLINE row in resource_inbox, in one transaction after the message is accepted. Two incoming paths reach it: a WebSocket message that asks for a receipt, and the same message sent again. AppInbox would cost 17 database round trips instead of 7, 2.2 to 5.1 times the delay, 21 to 42% of the top rate, and 2 extra rows per message kept for a day. It would retry a failed write; today the sender's resend usually repairs one, but not always, and nobody counts the failures. May this write stay direct?",
            "options": [
              {
                "label": "Allow it as an exception (Recommended)",
                "description": "The direct write stays, recorded for these two paths only. Conditions, built test first: a failed write is counted; a PostgreSQL test pins one transaction and 7 round trips; the exception ends if the write widens. A receipt that no resend repairs stays lost, but it is counted, unless the server itself is lost."
              },
              {
                "label": "Move it behind AppInbox",
                "description": "Both paths become an AppInbox command, at the measured cost, in its own pull request. The sender's 'admitted' answer comes later. It also reopens the exception you approved for closing a receipt (D1147). A server lost between accepting and queueing still loses the receipt."
              }
            ],
            "recommended": "Allow it as an exception (Recommended)",
            "costOfAppInbox": "Measured on a shared 4-CPU container, not a quiet machine, on 2026-12-23 (plans/active/app-inbox-direct-writes-review.md, section 13; harness packages/tests/shared-server/integration/postgres/receipt-end-measurement/): 17 round trips against 7 and three transactions against one, 2.2 to 5.1 times the latency (about 10 ms more a message locally, 52 to 58 ms more at 5 ms a round trip), 21 to 42 percent of the saturation rate, and two more rows kept a day per message; both keep up at 2, 10 and 50 messages a second.",
            "answer": "Allow it as an exception (Recommended)",
            "answeredOn": "2026-12-23"
          },
          "rulings": []
        }
      ],
      "departures": [
        {
          "id": "alm-receipt-record/lost-count-not-retried",
          "rule": "A conflict exits that attempt; queue redelivery starts again from `read`",
          "departure": "A count makes one attempt. When its commit rolls back and the re-read finds no confirmation row, it answers conflict, is not retried and leaves no work row: the WS server counts it in its memory, and the receipt can end timed-out without that recipient unless a later count of it is written. When the re-read finds a row, the count answers repeated and is not counted as lost; that includes the server's not-sent record losing to an ACK written ahead by a recipient the head names never sent, a row it would otherwise have replaced (shown on PostgreSQL; no path of this repository's server was found that reaches it; the receipt ends timed-out either way, and only its outside-audience list lacks the recipient; plans/backlog.md).",
          "code": [
            "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeConfirmation",
            "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.recordDroppedCount"
          ],
          "evidence": [
            "Question 3 of plans/active/app-inbox-direct-writes-review.md; the question, its options and the answer stand word for word among the rulings of the exception alm-receipt-record/confirmation-row below (\"Lost count\").",
            "packages/shared/alm/receipt-record/README.md, \"A lost count\"."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
              "name": "counts a session's ACK whose count the record drops"
            },
            {
              "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
              "name": "counts the server's own not-sent record whose count the record drops"
            }
          ],
          "answer": "State it as a limit, always count it (Recommended)",
          "answeredOn": "2026-11-28",
          "endTrigger": "A receipt fails because of a lost count, which also ends the exception alm-receipt-record/confirmation-row.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-receipt-record/work-row-before-outbox",
          "rule": "In the same transaction, write authoritative state, event, receipt, durable result, and final `APP_OUTBOX` or `WS_OUTBOX` rows directly through `ResourceInboxRepository`. There is no intermediate mutation outbox.",
          "departure": "The transaction that ends a head commits its AL_RECEIPT_ENDED work row, not the final WS_OUTBOX row. The receipt worker has the terminal receipt written from the claimed work row in a later transaction, the outbound store's, because the two stores are two backends with a transaction each.",
          "code": [
            "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.end",
            "packages/shared/alm/receipt-record/al-receipt-record-worker.ts#ALReceiptRecordWorker.writeEnded"
          ],
          "evidence": [
            "Question 6 of plans/active/app-inbox-direct-writes-review.md: first answered \"Option 1. Make a follow up task to review if one transaction is beneficial.\", then, after the one-transaction review (#983), answered for the terminal receipt as quoted here. The question and its answer, as the AppInbox review records them: Question 6. The intermediate work row before the terminal receipt's outbox row. The receipt record's `end` writes an `AL_RECEIPT_ENDED` work row, and a worker writes the terminal receipt's `WS_OUTBOX` row in a later transaction. The doctrine says final outbox rows are written in the same transaction, with no intermediate outbox. The inbound path has the same shape: an admission's `AL_INBOUND` work row comes before the `WS_OUTBOX` row the router writes at dispatch. The record and the outbound store are two backends behind one port, each with its own transaction, so the second alternative needs one transaction across both. The review makes no recommendation. Allow this on the direct path, or require the outbox row in the deciding transaction? First answered on 2026-11-29. Options: allow it as a ledger entry (Recommended); require one transaction. Answer: \"Option 1. Make a follow up task to review if one transaction is beneficial.\" Answered again on 2026-11-29, after that one-transaction review (#983), once for each path: The terminal receipt: \"Keep two steps (Recommended)\". The ended work row stays, and the worker writes the outbox row later. The invariant: each ended head yields exactly one terminal `WS_OUTBOX` row under its one control id (`toWsQueueBoxServerEndedReceiptControlId`), or one counted loss. It is pinned by `packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts`, and the gaps that were silent are counted in the WS server's memory: an outbox verdict that stores no row and that no later attempt can change (before, every verdict but `storage-unavailable` and `failed` completed the ended row silently), an ended row whose claim reads no ended head, and an ended row the work queue gives up on. A row that expires unclaimed, or between two attempts, is seen by no process and is not counted. Measured on 2026-11-29 (PostgreSQL 16, three instances, five publishers at 2 Hz for 20 s), from the ended row's commit to the outbox row's commit on the database clock: p50 10.6 to 11.6 ms at +0 ms and 86.1 to 91.0 ms at +5 ms for unordered sends, and 1,600 of 1,600 ended rows became exactly one outbox row (`packages/shared/alm/receipt-record/README.md`, \"The terminal receipt: two steps\"). The inbound path: \"Keep two steps (Recommended)\". The admission's `AL_INBOUND` work row before the router's `WS_OUTBOX` row stays. Its reason: the final outbox row depends on dispatch-time authority, application handlers, proxy rules and the fan-out choice, all decided in `packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts` (`route`), which the admission's transaction does not hold (`packages/shared/services/ws-queue-box-server/README.md`, \"Two steps before a final outbox row\").",
            "packages/shared/alm/receipt-record/README.md, \"The terminal receipt: two steps\"."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/services/ws-queue-box-server-receipt-record.test.ts",
              "name": "enqueues one terminal receipt for an ended work row claimed twice"
            },
            {
              "path": "packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts",
              "name": "when $name"
            }
          ],
          "answer": "Keep two steps (Recommended)",
          "answeredOn": "2026-11-29",
          "endTrigger": "The record and the outbound store come to share one transaction, so that the end could write the final row; a second intermediate row is a new departure and needs the maintainer's ruling first.",
          "precedent": "not a precedent"
        },
        {
          "id": "alm-receipt-record/results-from-stored-rows",
          "rule": "A matching replay returns the durable winner.",
          "departure": "An open, a count or an end returns its result in memory and keeps no durable result row. A repeat is answered from the stored rows instead: while the head is open, a repeated ACK reads its confirmation row and answers repeated; once it has ended, a count is refused from the head; and a re-sent message is answered from the receipt's head while the head is stored. Where no head is stored, a copy that is a duplicate by its live id alone (ruled on 2026-12-02, \"Open nothing; end approved (Recommended)\", quoted under rows above) and a copy still kept for admission are answered nothing.",
          "code": [
            "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeConfirmation",
            "packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts#WsQueueBoxServerReceiptAggregation.answerCopy"
          ],
          "evidence": [
            "Question 9 of plans/active/app-inbox-direct-writes-review.md, and \"Results from stored rows\" under \"The transport admission path\" in .agents/skills/rallar-code-writing/references/convergent-service-writing.md. The question and its answer, as the AppInbox review records them: Question 9. No durable result row. The direct writes return their result in memory; AppInbox keeps a durable typed result that a retry replays. A repeated frame is answered from stored rows, not from a stored result: a re-sent message from its dedup row, a re-sent receipted send from the receipt's head (`packages/shared/alm/receipt-record/README.md:156-161`). The review makes no recommendation. Accept the in-memory result for the direct path, or require a durable result? Answered on 2026-11-29. Options: allow in-memory results (Recommended); require a durable result. Answer: \"Allow in-memory results (Recommended)\". A ledger entry; a repeat is answered from stored rows, pinned by tests that a repeat reads the same answer; it ends if a repeat cannot be answered from stored rows."
          ],
          "tests": [
            {
              "path": "packages/tests/shared/alm/receipt-record/al-receipt-record-contract.ts",
              "name": "counts a repeated confirmation once"
            },
            {
              "path": "packages/tests/shared/services/ws-queue-box-server-receipt-record.test.ts",
              "name": "answers a re-sent copy on another instance from the record"
            }
          ],
          "answer": "Allow in-memory results (Recommended)",
          "answeredOn": "2026-11-29",
          "endTrigger": "A repeat whose head is stored cannot be answered from the stored rows.",
          "precedent": "not a precedent"
        }
      ]
    }
  ],
  "admissionBackendImplementations": [
    {
      "id": "packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#PSqlAdmissionWorkBackend",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "backend": "postgres",
      "basis": "The PostgreSQL implementation of the admission port; it holds the root PSqlSql handle and opens its own transaction in write, outside AppInbox."
    },
    {
      "id": "packages/shared/alm/al-admission-backend.ts#InMemoryAdmissionBackend",
      "class": "browser-or-memory",
      "backend": "not-postgres",
      "basis": "The in-memory implementation of the admission port; it holds a Map and an in-memory queue and writes no database."
    },
    {
      "id": "packages/shared/alm/indexed-db-admission-backend.ts#IndexedDbAdmissionBackend",
      "class": "browser-or-memory",
      "backend": "not-postgres",
      "basis": "The browser IndexedDB implementation of the admission port; it holds an IndexedDB connection and no server database handle."
    }
  ],
  "admissionBackendConstructions": [
    {
      "id": "packages/shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts#createPSqlALReceiptRecordStores@toALReceiptRecordNamespace(input.namespace)",
      "class": "transport-direct",
      "stores": [
        "alm-receipt-record"
      ],
      "count": 1,
      "basis": "Constructs the PostgreSQL backend for the receipt record on input.repository.sql, the root handle of the WS server runtime."
    },
    {
      "id": "packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts#createPSqlALInboundRuntimeStores@`${input.namespace}:inbound:admission`",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "count": 1,
      "basis": "Constructs the PostgreSQL backend for the inbound admission store on input.repository.sql, the root handle of the WS server runtime."
    },
    {
      "id": "packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts#createPSqlALOutboundRuntimeStores@toALOutboundAdmissionNamespace(input.namespace)",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "count": 1,
      "basis": "Constructs the PostgreSQL backend for the outbound admission store on input.repository.sql, the root handle of the WS server runtime."
    }
  ],
  "admissionBackendWrites": [
    {
      "id": "packages/shared/alm/inbound/admission/evict-al-inbound-delivered-markers-past-cap.ts#removeUnlessLive",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "count": 1,
      "basis": "A write call on the admission port in the inbound admission store; on the WS server the port is the PostgreSQL backend, which commits in its own transaction."
    },
    {
      "id": "packages/shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts#removeUnchangedTracks",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "count": 1,
      "basis": "A write call on the admission port in the inbound admission store; on the WS server the port is the PostgreSQL backend, which commits in its own transaction."
    },
    {
      "id": "packages/shared/alm/inbound/al-inbound-admission-store.ts#ProviderBackedALInboundAdmissionStore.writeUnlessConflicted",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "count": 1,
      "basis": "A write call on the admission port in the inbound admission store; on the WS server the port is the PostgreSQL backend, which commits in its own transaction."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-store.ts#ProviderBackedALOutboundAdmissionStore.commitOrderingMessageEnd",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "count": 1,
      "basis": "A write call on the admission port in the outbound admission store; on the WS server the port is the PostgreSQL backend, which commits in its own transaction."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-store.ts#ProviderBackedALOutboundAdmissionStore.writeCommit",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "count": 1,
      "basis": "A write call on the admission port in the outbound admission store; on the WS server the port is the PostgreSQL backend, which commits in its own transaction."
    },
    {
      "id": "packages/shared/alm/outbound/al-outbound-pending-admission.ts#retainALOutboundPendingAdmission",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "count": 1,
      "basis": "A write call on the admission port in the outbound admission store; on the WS server the port is the PostgreSQL backend, which commits in its own transaction."
    },
    {
      "id": "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.writeControlAdmission",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "count": 1,
      "basis": "A write call on the admission port in the outbound admission store; on the WS server the port is the PostgreSQL backend, which commits in its own transaction."
    },
    {
      "id": "packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeUnlessConflict",
      "class": "transport-direct",
      "stores": [
        "alm-receipt-record"
      ],
      "count": 1,
      "basis": "The one write call of the receipt record on the admission port; on the WS server the port is the PostgreSQL backend, which commits in its own transaction."
    }
  ],
  "wiringImports": [
    {
      "id": "apps/api-v1/src/composition/create-api-v1-runtime.ts#import:packages/shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts",
      "class": "transport-direct",
      "stores": [
        "alm-receipt-record"
      ],
      "basis": "The api-v1 runtime composition imports the receipt-record wiring and calls createServerWsQBoxALReceiptRecordStores for the WS server."
    },
    {
      "id": "apps/api-v1/src/composition/create-api-v1-runtime.ts#import:packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission"
      ],
      "basis": "The api-v1 runtime composition imports the PostgreSQL ALM runtime-store wiring for the WS server inbound and outbound stores."
    },
    {
      "id": "apps/relic-hunter-server-v1/src/create-relic-game-services.ts#import:packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "Imports only toServerWsQBoxALOutboundAdmissionNamespace, which the Relic mutation service is given as wsOutboundAdmissionNamespace; it constructs no store."
    },
    {
      "id": "packages/shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts#import:packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts",
      "class": "transport-direct",
      "stores": [
        "alm-receipt-record"
      ],
      "basis": "The receipt-record wiring imports the runtime-store wiring for toServerWsQBoxALRuntimeStoreId and the store input contract."
    },
    {
      "id": "packages/shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts#import:packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts",
      "class": "transport-direct",
      "stores": [
        "alm-receipt-record"
      ],
      "basis": "The receipt-record wiring imports the PostgreSQL backend to construct it."
    },
    {
      "id": "packages/shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts#import:packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission"
      ],
      "basis": "The runtime-store wiring imports the PostgreSQL backend to construct it for the inbound and outbound stores."
    }
  ],
  "transactionOpeners": [
    {
      "id": "apps/api-v1/src/db/pglite-sql-adapter.ts#attachPGliteBegin",
      "class": "adapter",
      "count": 1,
      "basis": "The api-v1 database adapter: begin and savepoint of the driver wrapper, handing the callback the transaction handle."
    },
    {
      "id": "apps/api-v1/src/db/postgres-sql-adapter.ts#createPostgresSqlClient.begin",
      "class": "adapter",
      "count": 1,
      "basis": "The api-v1 database adapter: begin and savepoint of the driver wrapper, handing the callback the transaction handle."
    },
    {
      "id": "apps/api-v1/src/db/postgres-sql-adapter.ts#createTransactionSql.savepoint",
      "class": "adapter",
      "count": 1,
      "basis": "The api-v1 database adapter: begin and savepoint of the driver wrapper, handing the callback the transaction handle."
    },
    {
      "id": "packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#PSqlAdmissionWorkBackend.write",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 1,
      "basis": "The backend opens its own transaction with this.sql.begin and executes the computed commit: the one opener of the three ALM stores."
    },
    {
      "id": "packages/shared-server/postgres/create-p-sql-counter-scope.ts#toCountedSql.begin",
      "class": "adapter",
      "count": 2,
      "basis": "Wraps begin and savepoint of a handle so statements are counted; forwards the callback unchanged."
    },
    {
      "id": "packages/shared-server/postgres/create-p-sql-counter-scope.ts#toCountedSql.savepoint",
      "class": "adapter",
      "count": 1,
      "basis": "Wraps begin and savepoint of a handle so statements are counted; forwards the callback unchanged."
    },
    {
      "id": "packages/shared-server/postgres/read-postgres-snapshot.ts#readPostgresSnapshot",
      "class": "adapter",
      "count": 1,
      "basis": "Opens a transaction and sets it read only before the callback runs; used by the AR Eye arena tournament room reader."
    },
    {
      "id": "packages/shared-server/postgres/run-in-p-sql-transaction.ts#runInPSqlTransaction",
      "class": "adapter",
      "count": 1,
      "basis": "Opens or nests a transaction for its caller and hands the callback the transaction; it decides no write itself."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts#createPSqlResourceInboxRepository.transaction",
      "class": "queue-machinery",
      "count": 1,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.enqueue",
      "class": "queue-machinery",
      "count": 1,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.releaseEntries",
      "class": "queue-machinery",
      "count": 1,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.reserveEntries",
      "class": "queue-machinery",
      "count": 2,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.reserveObservedEntries",
      "class": "queue-machinery",
      "count": 1,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.reserveOverdueRetryEntries",
      "class": "queue-machinery",
      "count": 1,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.reserveRetryExhaustionFinalizations",
      "class": "queue-machinery",
      "count": 1,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.reserveTimeoutEntries",
      "class": "queue-machinery",
      "count": 1,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.writeIfAbsent",
      "class": "queue-machinery",
      "count": 1,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-resource-inbox-entry-repository.ts#PSqlResourceInboxEntryRepository.writeMaterializedIfAbsentOrReplaceExpired",
      "class": "queue-machinery",
      "count": 1,
      "basis": "A specialized ResourceInbox or QueueBox transaction owner listed in transaction-boundaries.mjs; it serves AppInbox and the ALM backend queues. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/rallar-system/admin-operations/prune/admin-prune-page-worker.ts#AdminPrunePageWorker.writeReservedEntry",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the ADMIN_PRUNE_EXPIRED outbox message, registered with onOutboxMessageDo in create-api-admin-inbox-service.ts."
    },
    {
      "id": "packages/shared-server/rallar-system/app-inbox/app-inbox-retry-finalization.ts#finalizeAppInboxRetry",
      "class": "app-inbox",
      "count": 1,
      "basis": "AppInbox opens this transaction itself for a command, its queue failure or its retry finalization."
    },
    {
      "id": "packages/shared-server/rallar-system/app-inbox/handler/app-inbox-transaction-writer.ts#AppInboxTransactionWriter.inTransaction",
      "class": "app-inbox",
      "count": 1,
      "basis": "AppInbox opens this transaction itself for a command, its queue failure or its retry finalization."
    },
    {
      "id": "packages/shared-server/rallar-system/app-inbox/handler/app-inbox-transaction-writer.ts#AppInboxTransactionWriter.writeComputedQueueFailure",
      "class": "app-inbox",
      "count": 1,
      "basis": "AppInbox opens this transaction itself for a command, its queue failure or its retry finalization."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts#GroupPresenceSummaryWork.finishAbsentGroupWork",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the presence summary outbox message, handed to writeReservedEntry in create-api-v1-mutation-runtime.ts."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts#GroupPresenceSummaryWork.writeExpansion",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the presence summary outbox message, handed to writeReservedEntry in create-api-v1-mutation-runtime.ts."
    },
    {
      "id": "packages/shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-receipt-cleanup.ts#deleteGuardedRtcRttReceipt",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the scheduled RTC-RTT receipt cleanup timer started by the api-v1 runtime; it deletes expired receipts."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/postgres/compact-rtc-topology-delivery-entries.ts#compactRtcTopologyDeliveryEntries",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the compaction interval of the topology delivery stream service (scheduler.repeat)."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-maintenance.ts#retireRtcTopologyReplayEmptyStreams",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the delivery stream service maintenance run, which retires empty streams."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts#PSqlRtcTopologyReplayRepository.capturePage",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the topology replay consumer drain started by the replay lifecycle, not a request."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts#PSqlRtcTopologyReplayRepository.discoverPublishers",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the topology replay consumer drain started by the replay lifecycle, not a request."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/work/rtc-topology-work-completion.ts#writeRtcTopologyWorkCompletion",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the RTC topology work handler, which runs from a topology work queue row."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/work/write-rtc-topology-publication-transaction.ts#writeRtcTopologyPublicationTransaction",
      "class": "downstream-work",
      "count": 1,
      "basis": "Trigger: the RTC topology work handler, which runs from a topology work queue row."
    },
    {
      "id": "packages/shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts#PSqlRuntimeStateRepository.begin",
      "class": "adapter",
      "count": 2,
      "basis": "Opens a transaction on the held handle and hands the callback a transaction-bound repository."
    }
  ],
  "sqlWriteFiles": [
    {
      "id": "packages/shared-server/app-data/postgres/p-sql-app-data-repository.ts",
      "class": "passive-statement",
      "statements": [
        "delete:app_data_store",
        "insert:app_data_store",
        "update:app_data_store"
      ],
      "basis": "Holder class running app-data statements on this.sql; root-bound it backs the public RallarServerAppDataStore."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-resource-inbox-entry-repository.ts",
      "class": "queue-machinery",
      "statements": [
        "delete:resource_inbox",
        "insert:resource_inbox"
      ],
      "basis": "ResourceInbox and queue statements; run on the handle the queue owner or the AppInbox transaction gives them."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-resource-inbox-finalization-repository.ts",
      "class": "queue-machinery",
      "statements": [
        "lock",
        "update:resource_inbox"
      ],
      "basis": "ResourceInbox and queue statements; run on the handle the queue owner or the AppInbox transaction gives them."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-resource-inbox-reservation-repository.ts",
      "class": "queue-machinery",
      "statements": [
        "lock",
        "update:resource_inbox"
      ],
      "basis": "ResourceInbox and queue statements; run on the handle the queue owner or the AppInbox transaction gives them."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/replace-observed-resource-inbox-entry.ts",
      "class": "queue-machinery",
      "statements": [
        "lock:resource_inbox",
        "update:resource_inbox"
      ],
      "basis": "ResourceInbox and queue statements; run on the handle the queue owner or the AppInbox transaction gives them."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/requeue-observed-resource-inbox-delivery-failure.ts",
      "class": "queue-machinery",
      "statements": [
        "update:resource_inbox"
      ],
      "basis": "ResourceInbox and queue statements; run on the handle the queue owner or the AppInbox transaction gives them."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/resource-inbox-entry-insert-values.ts",
      "class": "queue-machinery",
      "statements": [
        "insert:resource_inbox"
      ],
      "basis": "ResourceInbox and queue statements; run on the handle the queue owner or the AppInbox transaction gives them."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/resource-inbox-maintenance.ts",
      "class": "queue-machinery",
      "statements": [
        "delete:resource_inbox"
      ],
      "basis": "ResourceInbox and queue statements; run on the handle the queue owner or the AppInbox transaction gives them."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/resource-inbox-results-repository.ts",
      "class": "queue-machinery",
      "statements": [
        "delete:resource_inbox_results"
      ],
      "basis": "ResourceInbox and queue statements; run on the handle the queue owner or the AppInbox transaction gives them."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/write-resource-inbox-entry-if-absent-or-match.ts",
      "class": "queue-machinery",
      "statements": [
        "insert:resource_inbox"
      ],
      "basis": "ResourceInbox and queue statements; run on the handle the queue owner or the AppInbox transaction gives them."
    },
    {
      "id": "packages/shared-server/rallar-system/admin-operations/postgres/p-sql-admin-prune-repository.ts",
      "class": "downstream-work",
      "statements": [
        "delete:app_data_store",
        "delete:resource_inbox",
        "delete:resource_inbox_results",
        "delete:runtime_state_store"
      ],
      "basis": "Admin prune statements; deletePage, writeOutbox, writeProgress and finishReserved run on the worker transaction. Trigger: ADMIN_PRUNE_EXPIRED."
    },
    {
      "id": "packages/shared-server/rallar-system/app-outbox/app-outbox-sidecar.ts",
      "class": "passive-statement",
      "statements": [
        "insert:runtime_state_store"
      ],
      "basis": "Builds the APP_OUTBOX sidecar insert as a PSqlFragment for the transaction that executes it."
    },
    {
      "id": "packages/shared-server/rallar-system/crdt/persistence/psql-crdt-mutation-repository.ts",
      "class": "passive-statement",
      "statements": [
        "insert:crdt_documents",
        "insert:crdt_snapshots",
        "insert:crdt_updates",
        "update:crdt_documents"
      ],
      "basis": "CRDT rows are written by writeCrdtMutationRows on a parameter named sql, called from writePSqlCrdtMutation(transaction) in the CRDT AppInbox service."
    },
    {
      "id": "packages/shared-server/rallar-system/state-events/postgres/p-sql-client-state-event-queries.ts",
      "class": "passive-statement",
      "statements": [
        "insert:client_state_events"
      ],
      "basis": "State-event insert and read statements; they run on the handle their repository is constructed with."
    },
    {
      "id": "packages/shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-queries.ts",
      "class": "passive-statement",
      "statements": [
        "insert:group_state_events"
      ],
      "basis": "State-event insert and read statements; they run on the handle their repository is constructed with."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/postgres/compact-rtc-topology-delivery-entries.ts",
      "class": "downstream-work",
      "statements": [
        "delete:rtc_topology_delivery_log",
        "lock",
        "update:rtc_topology_delivery_stream"
      ],
      "basis": "Topology delivery and replay statements, run by the delivery stream service and the replay consumer on their own timers."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts",
      "class": "downstream-work",
      "statements": [
        "insert:rtc_topology_delivery_log",
        "insert:rtc_topology_delivery_stream",
        "lock",
        "update:rtc_topology_delivery_stream"
      ],
      "basis": "Topology delivery and replay statements, run by the delivery stream service and the replay consumer on their own timers."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-maintenance.ts",
      "class": "downstream-work",
      "statements": [
        "delete:rtc_topology_delivery_stream",
        "delete:rtc_topology_replay_cursor"
      ],
      "basis": "Topology delivery and replay statements, run by the delivery stream service and the replay consumer on their own timers."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts",
      "class": "downstream-work",
      "statements": [
        "insert:rtc_topology_replay_cursor",
        "update:rtc_topology_replay_cursor"
      ],
      "basis": "Topology delivery and replay statements, run by the delivery stream service and the replay consumer on their own timers."
    },
    {
      "id": "packages/shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts",
      "class": "passive-statement",
      "statements": [
        "delete:runtime_state_store",
        "insert:runtime_state_store"
      ],
      "basis": "Runtime-state statements; they run on the handle the caller gives, a transaction inside AppInbox or the held handle of a repository."
    },
    {
      "id": "packages/shared-server/runtime-state/postgres/write-runtime-state-conditional.ts",
      "class": "passive-statement",
      "statements": [
        "insert:runtime_state_store",
        "update:runtime_state_store"
      ],
      "basis": "Runtime-state statements; they run on the handle the caller gives, a transaction inside AppInbox or the held handle of a repository."
    },
    {
      "id": "packages/shared-server/runtime-state/postgres/write-runtime-state-guarded-batch.ts",
      "class": "passive-statement",
      "statements": [
        "delete:runtime_state_store",
        "insert:runtime_state_store",
        "update:runtime_state_store"
      ],
      "basis": "Runtime-state statements; they run on the handle the caller gives, a transaction inside AppInbox or the held handle of a repository."
    }
  ],
  "nonTransactionHandleFeeds": [
    {
      "id": "apps/api-v1/src/admin-operations/create-api-admin-inbox-service.ts#createApiAdminInboxService",
      "class": "composition-root",
      "count": 1,
      "basis": "Constructs PSqlAdminPruneRepository on the root handle for the admin prune worker, whose writes run on the worker transaction."
    },
    {
      "id": "apps/api-v1/src/composition/create-api-v1-admin-services.ts#createApiV1AdminServices",
      "class": "composition-root",
      "count": 1,
      "basis": "Constructs root-bound runtime-state repositories for the admin read models (room directory, topology plans); they only read."
    },
    {
      "id": "apps/api-v1/src/composition/create-api-v1-admin-services.ts#createApiV1AdminTopologyPlans",
      "class": "composition-root",
      "count": 2,
      "basis": "Constructs root-bound runtime-state repositories for the admin read models (room directory, topology plans); they only read."
    },
    {
      "id": "apps/api-v1/src/composition/create-api-v1-mutation-runtime.ts#createApiV1MutationResources",
      "class": "composition-root",
      "count": 5,
      "basis": "Constructs on the root handle AppInbox's queue repository (createPSqlResourceInboxRepository, wrapped by the PSqlQueueBox AppInbox uses), the results and runtime-state repositories, and the client and group state-event repositories that the domain repositories are given."
    },
    {
      "id": "apps/api-v1/src/composition/create-api-v1-mutation-runtime.ts#createMutationGroupStateService",
      "class": "composition-root",
      "count": 1,
      "basis": "Constructs the root-bound app-data repository that RoomOwnedAppData reads; its writes run on the AppInbox transaction."
    },
    {
      "id": "apps/api-v1/src/composition/create-api-v1-runtime.ts#startRuntimeStateExpiry.initialiseRuntimeStateExpiryEviction",
      "class": "downstream-work",
      "count": 1,
      "basis": "Constructs the root-bound repository of the runtime-state expiry worker. Trigger: the expiry eviction started at runtime startup."
    },
    {
      "id": "apps/api-v1/src/composition/create-api-v1-system-installers.ts#createTopologyAppOutboxOptions",
      "class": "composition-root",
      "count": 1,
      "basis": "Constructs the root-bound repository of GroupConnectTriggerLatchRepository, which only reads (read, listAwaiting)."
    },
    {
      "id": "apps/api-v1/src/composition/create-default-rallar-server.ts#constructDefaultRallarServer",
      "class": "public-surface",
      "count": 1,
      "basis": "Constructs the root-bound app-data repository behind RallarServerApplication.appData, the public direct-write store."
    },
    {
      "id": "apps/api-v1/src/composition/create-default-rallar-server.ts#createDefaultApiV1RestServices",
      "class": "composition-root",
      "count": 1,
      "basis": "Constructs the root-bound runtime-state repository for the REST services and AuthUserRepository; R8 records no root write reached from them."
    },
    {
      "id": "apps/api-v1/src/runtime/rtc-topology/create-api-rtc-topology-runtime.ts#createApiRtcTopologyRuntime",
      "class": "downstream-work",
      "count": 2,
      "basis": "Constructs the root-bound topology delivery and replay repositories used by the delivery stream service and the replay consumer timers."
    },
    {
      "id": "apps/ar-eye-hunter-server-v1/src/create-arena-tournament-services.ts#createArenaTournamentServices",
      "class": "composition-root",
      "count": 2,
      "basis": "Constructs root-bound app-data and runtime-state repositories that the arena tournament mutation reads; its writes run on the AppInbox transaction."
    },
    {
      "id": "apps/relic-hunter-server-v1/src/create-relic-game-services.ts#createRelicGameServices",
      "class": "composition-root",
      "count": 2,
      "basis": "Constructs root-bound app-data and runtime-state repositories that the Relic game mutation reads; its writes run on the AppInbox transaction."
    },
    {
      "id": "packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#PSqlAdmissionWorkBackend.constructor",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 3,
      "basis": "The backend builds on the root handle it holds its read repository, its work-entry reader, and its own queue workQueue, a PSqlQueueBox over createPSqlResourceInboxRepository(sql) through which the three stores write resource_inbox outside write."
    },
    {
      "id": "packages/shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts#writePSqlAdmissionCommit",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 2,
      "basis": "Binds the commit repositories to the handle of the backend own transaction; the parameter is named sql, so the check cannot see it is a transaction."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts#createPSqlResourceInboxRepository",
      "class": "queue-machinery",
      "count": 4,
      "basis": "Composes the ResourceInbox repository from its four holder classes on the handle it is given."
    },
    {
      "id": "packages/shared-server/rallar-system/app-outbox/install-durable-deadline.ts#installDurableDeadline.onMessage",
      "class": "downstream-work",
      "count": 1,
      "basis": "Writes the retained reservation finish on input.database, autocommit. Trigger: the durable deadline outbox message handled by onMessage."
    },
    {
      "id": "packages/shared-server/rallar-system/state-events/postgres/p-sql-client-state-event-repository.ts#PSqlClientStateEventRepository.appendClientEvent",
      "class": "passive-statement",
      "count": 1,
      "basis": "The event repository passes its held handle to a statement function of the queries file; the method reads or appends on that handle."
    },
    {
      "id": "packages/shared-server/rallar-system/state-events/postgres/p-sql-client-state-event-repository.ts#PSqlClientStateEventRepository.listClientEvents",
      "class": "passive-statement",
      "count": 1,
      "basis": "The event repository passes its held handle to a statement function of the queries file; the method reads or appends on that handle."
    },
    {
      "id": "packages/shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts#PSqlGroupStateEventRepository.appendGroupEvent",
      "class": "passive-statement",
      "count": 1,
      "basis": "The event repository passes its held handle to a statement function of the queries file; the method reads or appends on that handle."
    },
    {
      "id": "packages/shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts#PSqlGroupStateEventRepository.listGroupEvents",
      "class": "passive-statement",
      "count": 1,
      "basis": "The event repository passes its held handle to a statement function of the queries file; the method reads or appends on that handle."
    },
    {
      "id": "packages/shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts#PSqlGroupStateEventRepository.readGroupEvent",
      "class": "passive-statement",
      "count": 1,
      "basis": "The event repository passes its held handle to a statement function of the queries file; the method reads or appends on that handle."
    }
  ],
  "repositoryWriteCallers": [
    {
      "id": "packages/shared-server/app-data/app-data-optimistic-writer.ts#AppDataOptimisticWriter",
      "class": "public-surface",
      "count": 8,
      "basis": "Writes behind RallarServerApplication.appData on a root repository, including the expiry delete on read; no production caller found in this repository."
    },
    {
      "id": "packages/shared-server/app-data/app-data-store-cache.ts#AppDataStoreCache",
      "class": "public-surface",
      "count": 8,
      "basis": "Writes behind RallarServerApplication.appData on a root repository, including the expiry delete on read; no production caller found in this repository."
    },
    {
      "id": "packages/shared-server/app-data/rallar-server-app-data-store.ts#RallarServerAppDataStore",
      "class": "public-surface",
      "count": 14,
      "basis": "Writes behind RallarServerApplication.appData on a root repository, including the expiry delete on read; no production caller found in this repository."
    },
    {
      "id": "packages/shared-server/rallar-system/auth/persistence/auth-session-persistence.ts#AuthSessionPersistence",
      "class": "no-production-caller",
      "count": 8,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/auth/persistence/auth-session-repository.ts#AuthSessionRepository",
      "class": "no-production-caller",
      "count": 9,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/auth/persistence/auth-ticket-persistence.ts#AuthTicketPersistence",
      "class": "no-production-caller",
      "count": 9,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/auth/persistence/auth-user-repository.ts#AuthUserRepository",
      "class": "no-production-caller",
      "count": 3,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/client-state/persistence/client-state-repository.ts#ClientStateRepository",
      "class": "no-production-caller",
      "count": 9,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-repository.ts#GroupAggregateRepository",
      "class": "no-production-caller",
      "count": 5,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-repository.ts#advanceGroupStateAuthorityFence",
      "class": "no-production-caller",
      "count": 1,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/persistence/group-lifecycle-policy-repository.ts#GroupLifecyclePolicyRepository",
      "class": "no-production-caller",
      "count": 1,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/persistence/group-state-repository.ts#GroupStateRepository",
      "class": "no-production-caller",
      "count": 16,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/persistence/membership/group-membership-repository.ts#GroupMembershipRepository",
      "class": "no-production-caller",
      "count": 2,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/persistence/presence/group-presence-repository.ts#GroupPresenceRepository",
      "class": "no-production-caller",
      "count": 9,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository.ts#RtcRttRepository",
      "class": "no-production-caller",
      "count": 4,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/config/persistence/group-topology-config-repository.ts#GroupTopologyConfigRepository",
      "class": "no-production-caller",
      "count": 6,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts#RtcTopologySnapshotRepository",
      "class": "no-production-caller",
      "count": 5,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/runtime-state/runtime-state-json-persistence-provider.ts#RuntimeStateJsonPersistenceProvider",
      "class": "no-production-caller",
      "count": 5,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    },
    {
      "id": "packages/shared-server/runtime-state/runtime-state-json-store.ts#RuntimeStateJsonStore",
      "class": "no-production-caller",
      "count": 5,
      "basis": "Write methods on a root repository; neither the type-resolved closure nor a text search of their names found a production caller outside the repository classes."
    }
  ],
  "queueWriteCallers": [
    {
      "id": "apps/api-v1/src/composition/create-api-v1-system-installers.ts#createActivationStatusClockArm",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "enqueueIfAbsent"
      ],
      "basis": "Arms the activation-status clock row with enqueueIfAbsent on the outbox, a Pick-narrowed queue. Trigger: petitionGroupActivationStatus (group-activation-status-observer.ts), called only by the RTC topology work handler and by the clock's own work handler, both outbox message handlers installed by install-topology-app-outbox.ts."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.cleanup",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "deleteExpired"
      ],
      "basis": "PSqlQueueBox.cleanup starts its own deleteExpired, the expiry sweep of resource_inbox rows past their expiry."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.deleteExpired",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "deleteExpired"
      ],
      "basis": "PSqlQueueBox forwards deleteExpired to its ResourceInbox maintenance, which deletes resource_inbox rows past their expiry."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.enqueueIfAbsent",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "writeIfAbsent"
      ],
      "basis": "PSqlQueueBox forwards enqueueIfAbsent to its own writeIfAbsent. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/p-sql-queue-box.ts#PSqlQueueBox.replaceIfObserved",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "replaceIfObserved"
      ],
      "basis": "PSqlQueueBox forwards replaceIfObserved to its entry repository. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared-server/queuebox/postgres/resource-inbox-maintenance.ts#evictResourceInbox",
      "class": "downstream-work",
      "count": 2,
      "methods": [
        "deleteExpired"
      ],
      "basis": "Deletes expired resource_inbox entries and results, one deleteExpired each. Trigger: startResourceInboxExpiryEviction, a repeating timer in the same file."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/presence/group-presence-summary-claim.ts#claimPendingGroupPresenceSummaryWork",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "reserveEntries"
      ],
      "basis": "Claims pending presence summary rows. Trigger: GroupPresenceSummaryWork in group-presence-summary-worker.ts, run from a queued summary row."
    },
    {
      "id": "packages/shared-server/rallar-system/group-state/presence/group-presence-summary-claim.ts#releaseUnexpandedGroupPresenceSummaryWork",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "releaseEntries"
      ],
      "basis": "Releases claimed presence summary rows it did not expand. Trigger: GroupPresenceSummaryWork in group-presence-summary-worker.ts."
    },
    {
      "id": "packages/shared-server/rallar-system/queue-pubsub/requeue-remote-ws-outbox-delivery-failure.ts#requeueRemoteWsOutboxDeliveryFailure",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "replaceIfObserved"
      ],
      "basis": "Requeues a WS_OUTBOX row whose delivery, announced by another server instance over cluster pub/sub (queue-box-pub-sub-bridge.ts), failed here; whether that notice is a peer message under the rule is open for the maintainer."
    },
    {
      "id": "packages/shared/alm/inbound/al-inbound-message-admission.ts#ALInboundMessageAdmission.retainPending",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "count": 1,
      "methods": [
        "retainIfAbsent"
      ],
      "basis": "The inbound admission parks a frame it cannot judge yet, or one whose in-call attempts all lost their write, as one AL_INBOUND work row through the ALM work-queue port's retainIfAbsent, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/inbound/control/al-inbound-control-admission.ts#ALInboundControlAdmission.retainPendingControl",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "count": 1,
      "methods": [
        "retainIfAbsent"
      ],
      "basis": "The inbound control admission retains a control whose commit lost as one AL_INBOUND work row through the ALM work-queue port's retainIfAbsent, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/inbound/gap-renewal/al-inbound-gap-renewal.ts#ALInboundGapRenewal.renew",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "retainIfAbsent"
      ],
      "basis": "Runs from a renew-gap work row the inbound worker claimed, and retains the next renewal's work row through the ALM work-queue port's retainIfAbsent."
    },
    {
      "id": "packages/shared/alm/inbound/lane/al-inbound-store-lane.ts#ALInboundStoreLane.writeRetainedDeliveryDueNow",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "count": 1,
      "methods": [
        "replaceIfObserved"
      ],
      "basis": "The inbound store lane replaces a retained delivery row through the backend's own workQueue, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/inbound/lane/claim-al-inbound-ordered-successor.ts#claimALInboundOrderedSuccessor",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "claimObserved"
      ],
      "basis": "The inbound worker, after a completed delivery, claims the track's next delivery row through the ALM work-queue port's claimObserved."
    },
    {
      "id": "packages/shared/alm/inbound/read-al-inbound-work-selection.ts#readALInboundClaimedSelection",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "claim"
      ],
      "basis": "The inbound worker's batch selection claims work rows through the ALM work-queue port's claim; a queue row or the engine's timer starts it."
    },
    {
      "id": "packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission.retainPendingControl",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "count": 1,
      "methods": [
        "retainIfAbsent"
      ],
      "basis": "The outbound control admission retains a peer control whose commit lost as one AL_OUTBOUND work row through the ALM work-queue port's retainIfAbsent, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/outbound/lane/al-outbound-store-lane.ts#ALOutboundStoreLane.selectOutboundWork",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "claim"
      ],
      "basis": "The outbound worker's batch selection claims work rows through the ALM work-queue port's claim; a queue row or the engine's timer starts it."
    },
    {
      "id": "packages/shared/alm/outbound/message-end/al-outbound-lane-message-end.ts#ALOutboundLaneMessageEnd.claimAdmission",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "count": 1,
      "methods": [
        "claimObserved"
      ],
      "basis": "A message end, started by a cancel or hand-over or by its end-message work row, claims the message's retained admission row through the ALM work-queue port's claimObserved."
    },
    {
      "id": "packages/shared/alm/outbound/message-end/al-outbound-lane-message-end.ts#ALOutboundLaneMessageEnd.completeAdmission",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "count": 1,
      "methods": [
        "releaseAll"
      ],
      "basis": "A message end, started by a cancel or hand-over or by its end-message work row, completes the retained admission row it claimed through the ALM work-queue port's releaseAll."
    },
    {
      "id": "packages/shared/alm/outbound/message-end/al-outbound-lane-message-end.ts#ALOutboundLaneMessageEnd.retainEnd",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "count": 1,
      "methods": [
        "retainIfAbsent"
      ],
      "basis": "A message end whose commit lost is retained as one end-message AL_OUTBOUND work row through the ALM work-queue port's retainIfAbsent, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/receipt-record/al-receipt-record-worker.ts#ALReceiptRecordWorker.selectReady",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "claim"
      ],
      "basis": "The receipt record's worker claims its deadline and ended work rows through the ALM work-queue port's claim; a queue row or the engine's timer starts it."
    },
    {
      "id": "packages/shared/alm/receipt-record/al-receipt-record-worker.ts#releaseALReceiptRecordWork",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "releaseAll"
      ],
      "basis": "The receipt record's worker releases its claimed deadline and ended work rows through the ALM work-queue port's releaseAll, and counts an ended row the queue gives up on; a queue row or the engine's timer starts it."
    },
    {
      "id": "packages/shared/alm/work/al-work-claim-leases.ts#ALWorkClaimLeases.renew",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "renewAll"
      ],
      "basis": "The ALM work engine renews the claims it holds, between a batch's claims or from its renewal timer, through the ALM work-queue port's renewAll."
    },
    {
      "id": "packages/shared/alm/work/al-work-claim-leases.ts#ALWorkClaimLeases.releaseLapsing",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "releaseAll"
      ],
      "basis": "The ALM work engine releases the finished claims a renewal would let lapse, past their hold ceiling or refused for their rows' end, through the ALM work-queue port's releaseAll, at that renewal, between a batch's claims or from its renewal timer: one write for those past their ceiling, before the renewal is asked, and one for those refused, after its answer."
    },
    {
      "id": "packages/shared/alm/work/al-work-loop.ts#ALWorkLoop.claimExpedited",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "claimObserved"
      ],
      "basis": "The ALM work engine claims rows a commit expedited, inside a batch the engine runs, through the ALM work-queue port's claimObserved."
    },
    {
      "id": "packages/shared/alm/work/al-work-loop.ts#ALWorkLoop.finalizeExhaustedWork",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "finalizeExhausted"
      ],
      "basis": "The ALM work engine finalizes rows that spent their attempts, inside a batch the engine runs, through the ALM work-queue port's finalizeExhausted."
    },
    {
      "id": "packages/shared/alm/work/al-work-loop.ts#ALWorkLoop.flushReleases",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "releaseAll"
      ],
      "basis": "The ALM work engine releases a batch's claims through the ALM work-queue port's releaseAll, inside a batch the engine runs."
    },
    {
      "id": "packages/shared/alm/work/al-work-loop.ts#ALWorkLoop.releaseRetainedClaim",
      "class": "downstream-work",
      "count": 1,
      "methods": [
        "releaseAll"
      ],
      "basis": "The ALM work engine releases a claim whose run settled after its batch through the ALM work-queue port's releaseAll."
    },
    {
      "id": "packages/shared/alm/work/al-work-queue-port.ts#createALWorkQueuePort.retainIfAbsent",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 1,
      "methods": [
        "enqueueIfAbsent"
      ],
      "basis": "The ALM work queue port writes, claims or releases resource_inbox rows through the backend's own workQueue, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/work/al-work-queue-port.ts#finalizeExhaustedALWork",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 1,
      "methods": [
        "reserveRetryExhaustionFinalizations"
      ],
      "basis": "The ALM work queue port writes, claims or releases resource_inbox rows through the backend's own workQueue, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/work/al-work-queue-port.ts#releaseALWorkClaims",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 1,
      "methods": [
        "releaseEntries"
      ],
      "basis": "The ALM work queue port writes, claims or releases resource_inbox rows through the backend's own workQueue, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/work/al-work-queue-port.ts#releaseALWorkClaimsSerially",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 1,
      "methods": [
        "releaseEntries"
      ],
      "basis": "The ALM work queue port writes, claims or releases resource_inbox rows through the backend's own workQueue, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/work/al-work-queue-port.ts#renewALWorkLeases",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 1,
      "methods": [
        "renewReservations"
      ],
      "basis": "The ALM work queue port writes, claims, renews or releases resource_inbox rows through the backend's own workQueue, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/work/al-work-queue-port.ts#reserveALWorkTimeouts",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 1,
      "methods": [
        "reserveTimeoutEntries"
      ],
      "basis": "The ALM work queue port writes, claims or releases resource_inbox rows through the backend's own workQueue, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/alm/work/al-work-queue-port.ts#reservePendingALWork",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission",
        "alm-receipt-record"
      ],
      "count": 1,
      "methods": [
        "reserveEntries"
      ],
      "basis": "The ALM work queue port writes, claims or releases resource_inbox rows through the backend's own workQueue, outside PSqlAdmissionWorkBackend.write."
    },
    {
      "id": "packages/shared/queuebox/in-memory-queue-box.ts#InMemoryQueueBox.enqueueIfAbsent",
      "class": "browser-or-memory",
      "count": 1,
      "methods": [
        "writeIfAbsent"
      ],
      "basis": "The in-memory queue forwards enqueueIfAbsent to its own writeIfAbsent and writes no database."
    },
    {
      "id": "packages/shared/queuebox/in-memory-queue-box.ts#InMemoryQueueBox.getAllKeys",
      "class": "browser-or-memory",
      "count": 1,
      "methods": [
        "deleteExpired"
      ],
      "basis": "The in-memory queue drops its expired entries before listing keys and writes no database."
    },
    {
      "id": "packages/shared/queuebox/indexed-db-queue-box.ts#IndexedDbQueueBox.enqueueIfAbsent",
      "class": "browser-or-memory",
      "count": 1,
      "methods": [
        "writeIfAbsent"
      ],
      "basis": "The browser IndexedDB queue forwards enqueueIfAbsent to its own writeIfAbsent and holds no server database handle."
    },
    {
      "id": "packages/shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts#releaseResourceInboxFailure",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "releaseEntries"
      ],
      "basis": "The generic ResourceInbox dequeuer claims or releases queue rows for the worker that drives it, AppInbox's workers among them. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts#releaseResourceInboxSuccesses",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "releaseEntries"
      ],
      "basis": "The generic ResourceInbox dequeuer claims or releases queue rows for the worker that drives it, AppInbox's workers among them. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts#reserveResourceInboxAttempts",
      "class": "queue-machinery",
      "count": 2,
      "methods": [
        "reserveEntries"
      ],
      "basis": "The generic ResourceInbox dequeuer claims or releases queue rows for the worker that drives it, AppInbox's workers among them. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts#reserveResourceInboxFairness",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "reserveOverdueRetryEntries"
      ],
      "basis": "The generic ResourceInbox dequeuer claims or releases queue rows for the worker that drives it, AppInbox's workers among them. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts#reserveResourceInboxFinalizations",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "reserveRetryExhaustionFinalizations"
      ],
      "basis": "The generic ResourceInbox dequeuer claims or releases queue rows for the worker that drives it, AppInbox's workers among them. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts#reserveResourceInboxTimeouts",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "reserveTimeoutEntries"
      ],
      "basis": "The generic ResourceInbox dequeuer claims or releases queue rows for the worker that drives it, AppInbox's workers among them. Called by the ALM backend's queue on an incoming path, the write belongs to the three stores on the transport admission path."
    },
    {
      "id": "packages/shared/services/queue-message-reader.ts#QueueMessageReader.writeIfAbsent",
      "class": "queue-machinery",
      "count": 1,
      "methods": [
        "writeIfAbsent"
      ],
      "basis": "QueueMessageReader writes a queue row for the inbox and outbox readers built on it, AppInbox's queue-entry writer among them; a caller on an incoming path reaches it through those readers, which the check does not follow."
    }
  ],
  "rowFamilies": [
    {
      "id": "packages/shared/alm/al-admission-work-backend.ts#AL_ADMISSION_WORK_COMPLETED_RETENTION.AL_OUTBOUND",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "A work type or topic the outbound store retains in the shared admission queue (AL_ADMISSION_WORK_COMPLETED_RETENTION)."
    },
    {
      "id": "packages/shared/alm/al-admission-work-backend.ts#AL_ADMISSION_WORK_COMPLETED_RETENTION.AL_OUTBOUND_IDENTITY",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "A work type or topic the outbound store retains in the shared admission queue (AL_ADMISSION_WORK_COMPLETED_RETENTION)."
    },
    {
      "id": "packages/shared/alm/al-admission-work-backend.ts#AL_ADMISSION_WORK_COMPLETED_RETENTION.AL_OUTBOUND_MESSAGE",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "A work type or topic the outbound store retains in the shared admission queue (AL_ADMISSION_WORK_COMPLETED_RETENTION)."
    },
    {
      "id": "packages/shared/alm/al-admission-work-backend.ts#AL_ADMISSION_WORK_COMPLETED_RETENTION.WS_OUTBOX",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "A work type or topic the outbound store retains in the shared admission queue (AL_ADMISSION_WORK_COMPLETED_RETENTION)."
    },
    {
      "id": "packages/shared/alm/compute-al-supersedence-observation.ts#toALSupersedenceLatestKey",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder both admission stores share: the latest-wins row of one sender's supersedence key in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/compute-al-supersedence-observation.ts#toALSupersedenceReplacementKey",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission",
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder both admission stores share: the replacement row of one sender's message in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/inbound/al-inbound-canonical-message.ts#toALInboundMessageKey",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "basis": "An exported key builder of the inbound admission store: the canonical inbound message row in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/inbound/al-inbound-ordering-validation.ts#toALInboundBufferedPrefix",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "basis": "An exported key builder of the inbound admission store: the prefix of every buffered ordering slot row of a namespace in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/inbound/al-inbound-ordering-validation.ts#toALInboundBufferedTrackPrefix",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "basis": "An exported key builder of the inbound admission store: the prefix of the buffered ordering slot rows of one track in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/inbound/lane/al-inbound-live-id-marker.ts#toALInboundLiveIdMarkerKey",
      "class": "browser-or-memory",
      "basis": "The volatile lane's live-id marker of an unreceipted message, a key and one boolean in the in-memory pair. packages/shared/alm/inbound/lane/al-inbound-live-id-marker.ts#markALInboundVolatileOwnerTerminal writes it only after packages/shared/alm/storage/in-memory-admission-work-write-buffer.ts#markTerminalVolatileAdmissionRow, which throws for any transaction but an in-memory one, so no database holds it; a durable lane never writes it. Tests pin both (ruled 2026-12-02, \"Keep a small id marker (Recommended)\": \"Memory only, no database write\")."
    },
    {
      "id": "packages/shared/alm/inbound/al-inbound-source-validation.ts#toALInboundMessageOwnerKey",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "basis": "An exported key builder of the inbound admission store: the message owner row of a sender and message in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/inbound/al-inbound-work-entry.ts#toALInboundWorkKey",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "basis": "An exported key builder of the inbound admission store: the AL_INBOUND work row in resource_inbox."
    },
    {
      "id": "packages/shared/alm/inbound/control/al-inbound-control-rows.ts#toALInboundControlAcksKey",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "basis": "An exported key builder of the inbound admission store: the acknowledgement control row of a message in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/inbound/control/al-inbound-control-rows.ts#toALInboundControlNacksKey",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "basis": "An exported key builder of the inbound admission store: the negative-acknowledgement control row of a message in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/inbound/control/al-inbound-control-rows.ts#toALInboundControlOwnersKey",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "basis": "An exported key builder of the inbound admission store: the control owner index row of a message in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/inbound/control/al-inbound-control-rows.ts#toALInboundControlPendingKey",
      "class": "transport-direct",
      "stores": [
        "alm-inbound-admission"
      ],
      "basis": "An exported key builder of the inbound admission store: the pending control row of a message in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts#toALOutboundControlHistoryKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts#toALOutboundFirstHopWaitKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts#toALOutboundMessageOwnerKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts#toALOutboundNotYetInSyncRetryKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts#toALOutboundOriginMessageKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts#toALOutboundRepairAttemptKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts#toALOutboundSentMessageKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-admission-keys.ts#toALOutboundVersionKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts#toALOutboundDroppedPositionKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts#toALOutboundDroppedPositionTrackPrefix",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts#toALOutboundOrderingHeadKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts#toALOutboundOrderingMessageKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts#toALOutboundOrderingTrackPrefix",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts#toALOutboundRoomSentFloorKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts#toALOutboundSentPositionKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts#toALOutboundSentPositionTrackPrefix",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/outbound/al-outbound-canonical-message.ts#toALOutboundCanonicalKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store: the AL_OUTBOUND_MESSAGE canonical message row in resource_inbox."
    },
    {
      "id": "packages/shared/alm/outbound/al-outbound-canonical-message.ts#toALOutboundIdentityKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store: the AL_OUTBOUND_IDENTITY row in resource_inbox."
    },
    {
      "id": "packages/shared/alm/outbound/al-outbound-work-entry.ts#toALOutboundWorkKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "An exported key builder of the outbound admission store: the AL_OUTBOUND work row in resource_inbox."
    },
    {
      "id": "packages/shared/alm/outbound/to-al-outbound-effect-id.ts#toALOutboundRepairRequesterKey",
      "class": "transport-direct",
      "stores": [
        "alm-outbound-admission"
      ],
      "basis": "Named like a key builder, it keys the per-requester map inside the outbound store's repair-attempt row value, not a row of its own."
    },
    {
      "id": "packages/shared/alm/receipt-record/al-receipt-record-keys.ts#toALReceiptRecordConfirmationKey",
      "class": "transport-direct",
      "stores": [
        "alm-receipt-record"
      ],
      "basis": "An exported key builder of the receipt record; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/receipt-record/al-receipt-record-keys.ts#toALReceiptRecordConfirmationPrefix",
      "class": "transport-direct",
      "stores": [
        "alm-receipt-record"
      ],
      "basis": "An exported key builder of the receipt record; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/receipt-record/al-receipt-record-keys.ts#toALReceiptRecordHeadKey",
      "class": "transport-direct",
      "stores": [
        "alm-receipt-record"
      ],
      "basis": "An exported key builder of the receipt record; each names one row family in runtime_state_store."
    },
    {
      "id": "packages/shared/alm/receipt-record/al-receipt-record-work-entry.ts#toALReceiptRecordWorkKey",
      "class": "transport-direct",
      "stores": [
        "alm-receipt-record"
      ],
      "basis": "An exported key builder of the receipt record: the AL_RECEIPT_DEADLINE and AL_RECEIPT_ENDED work rows in resource_inbox."
    }
  ]
}
```
