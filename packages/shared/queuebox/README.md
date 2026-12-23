# QueueBox navigation

`queue-box-types.ts` is the common storage contract. The concrete entry owners
are `InMemoryQueueBox`, `IndexedDbQueueBox`, and the server
[`PSqlQueueBox`](../../shared-server/queuebox/postgres/p-sql-queue-box.ts).
`ResourceEntry.ts` owns persisted identity/status/audit values; a topic selection
does not change those identities.

## Claim, attempt and completion

```text
InboxQueueReader / QueueMessageReader
  -> readWorkAdvertisement with reader-local allowedTopicIds
  -> resource-inbox/create-default-resource-inbox-dequeuer.ts
  -> dequeue/ controller selects NEW, RETRY, FAIRNESS, TIMEOUT or FINALIZATION
  -> concrete QueueBox reservation with the same allowedTopicIds
  -> reader decodes the selected message and invokes its registered callback
  -> existing release computation / finalizer writes the guarded result
```

An absent selection is unrestricted; an empty set selects nothing.
`resource-inbox/is-resource-inbox-topic-selected.ts` is the memory/browser
predicate. Context claims use `resource-inbox/resource-inbox-claimed-contexts.ts`;
unsupported rows cannot become context heads. The server AppInbox registration
owner seals its platform and application topic inventory before workers start.

| Storage family | Read and decision owners                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Write, failure and exit owners                                                                                                                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Memory         | `in-memory/in-memory-queue-work-index.ts` owns each type and status's key order and due order, kept in the immutable trees of `../ordered-tree/immutable-ordered-tree.ts`; `in-memory/in-memory-queue-due-read.ts` reads a `due` page and a due claim's candidates from that order; `in-memory-queue-entry.ts` owns pure entry eligibility/reservation values.                                                                                                                | `in-memory-queue-box.ts` owns the entry map and atomic indexed mutations. Observation mismatches return the existing guarded-write failure; no separate retry loop is added.                                                                         |
| IndexedDB      | `indexed-db-queue-box-store.ts` reads keys/status pages, skipping unsupported rows; `read-indexed-db-due-entries.ts` traverses the due index: a due claim's rows due now, earliest first, a `due` page (`indexed-db/read-indexed-db-due-page.ts`, which also owns the page's cursor), and the fairness scan with its budgets/context exclusions. `indexed-db-queue-box-entry-codec.ts` normalizes stored rows and `indexed-db-queue-box-entry.ts` evaluates time eligibility. | `indexed-db-queue-box.ts` acquires/releases each connection operation. `write-computed-indexed-db-queue-mutations.ts` commits computed CAS mutations in the owning transaction; `indexed-db-queue-write-conflict-error.ts` names a lost observation. |
| PostgreSQL     | The [server navigation map](../../shared-server/docs/runtime-navigation.md#postgresql-queue-storage) follows SQL entry, reservation, presence and cursor boundaries.                                                                                                                                                                                                                                                                                                          | AppInbox domain effects, durable result and reservation finalization share the existing server transaction.                                                                                                                                          |

`compute-indexed-db-fairness-reservation.ts`, `compute-indexed-db-queue-release.ts`
and `compute-resource-inbox-release.ts` own their respective pure state
transitions. `resource-entry-observations.ts` owns observation identity checks.
`resource-inbox/` owns retry policy, lease observations and terminal recovery;
`dequeue/` owns lane scheduling and standing-flight lifecycle. Backend storage
owners do not invent a second scheduler or retry policy.

Expired-row maintenance remains separately owned. A selected observed
IndexedDB claim may sweep its own expired candidates, but filters unsupported
observations before that effect. A due claim on memory or IndexedDB removes
the expired rows it reads past, and one read passes at most 256 expired rows
of a type and status: the claim stops there and the next claim reads on, and a
`due` page stops there and names the instant to read again and the cursor that
reads on past them (`resource-inbox/resource-inbox-claim-order.ts`). A `due`
page is resumed by cursor on every store (D1253): the cursor names a place in
due order, and rows that tie on their due time follow in the store's own
order, which is insertion order in memory, row id in PostgreSQL and key order
in IndexedDB. Browser lifecycle supplies
the shared `IndexedDbConnection`; connection shutdown belongs to that
lifecycle, not a per-operation queue close method.

Tests: `packages/tests/shared/queuebox/` covers browser/memory policy and writes;
`packages/tests/shared-server/queuebox/resource-inbox-topic-selection.test.ts`
checks all lanes and adapters. The latter also runs through the canonical
native PostgreSQL integration selector. Reader lifecycle tests live under
`packages/tests/shared/services/` and `packages/tests/shared/inbox-queue-reader.test.ts`.

## Database identity is consumer-owned

Named-open construction requires an explicit nonempty `dbName`; the other mode
requires an injected `IndexedDbConnection` and store name. Construction rejects a
missing name/connection before opening storage. Supplied names are used verbatim,
including whitespace: the queue does not choose or rewrite durable identities.

`IndexedDbQueueBox.DEFAULT_DB_NAME` and implicit default-name construction have
been removed intentionally. External callers that previously omitted `dbName`
must now pass their previously used database name explicitly. This keeps existing
stored rows addressable; no renamed default, alias, migration or dual read exists.
Repository production consumers already inject their connection, so their
existing database/store identities are unchanged.
