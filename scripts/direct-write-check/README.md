# Direct-write check navigation map

```repository-navigation-v1
{
  "version": 1,
  "entry": {
    "path": "scripts/direct-write-check/check-direct-writes.mjs",
    "symbol": "runDirectWriteCheck"
  },
  "results": [
    {
      "path": "scripts/direct-write-check/compute-direct-write-census.mjs",
      "symbol": "computeDirectWriteCensusLines"
    }
  ],
  "failures": [
    {
      "path": "scripts/direct-write-check/compute-direct-write-findings.mjs",
      "symbol": "computeDirectWriteFindings"
    },
    {
      "path": "scripts/direct-write-check/direct-write-registry.mjs",
      "symbol": "validateDirectWriteRegistry"
    },
    {
      "path": "scripts/direct-write-check/validate-direct-write-exceptions.mjs",
      "symbol": "validateDirectWriteExceptions"
    },
    {
      "path": "scripts/direct-write-check/validate-direct-write-exception-tests.mjs",
      "symbol": "validateDirectWriteExceptionTests"
    },
    {
      "path": "scripts/direct-write-check/validate-direct-write-review-pins.mjs",
      "symbol": "validateDirectWriteReviewPins"
    },
    {
      "path": "scripts/direct-write-check/validate-direct-write-departures.ts",
      "symbol": "validateDirectWriteDepartures"
    }
  ]
}
```

`npm run check:direct-writes` compares the database write surfaces the source holds with
[`docs/app-inbox-direct-write-registry.md`](../../docs/app-inbox-direct-write-registry.md), in both directions. It is a
governance-gate phase. An entry in the registry records that a write exists; it is not an approval. An exception, held
under a store, records the maintainer's approval of one row and the write that produces it, under its conditions; the
check holds each exception to what its approval and conditions say and to the writes the source holds.

## Control flow

- [check-direct-writes.mjs#runDirectWriteCheck](./check-direct-writes.mjs#runDirectWriteCheck) reads and validates the
  registry first and stops with `direct-write.registry-invalid` before any analysis when it is malformed, when it
  differs from the review pins, when a test an exception's met condition names is missing, or when a departure's code,
  pinning test or quoted rule does not resolve. It then loads one
  ts-morph project over the `.ts`, `.tsx`, `.mts` and `.cts` files of `packages/**` and of every `apps/*/src` except
  the five browser apps it names in `BROWSER_APPS` (so a new app is analysed until it is named there), without
  `packages/tests`, `shared-test`, `shared-rtc-bench`, declaration and test files; it computes the fact sets and the
  writes of each exception and reports every difference. On success it prints the registry census, then every entry and every value of
  `wiringModules`, `repositoryContractModules` and `workTopicConstants`, and every exception, that differs from the
  registry at the merge base of `--base` (default `origin/main`) and `HEAD`; a base it cannot resolve prints
  `base not available` and does not fail. The census counts the exceptions by state and their open conditions.
- [direct-write-registry.mjs](./direct-write-registry.mjs) owns the block format: `toDirectWriteRegistry` reads the one
  fenced block and `validateDirectWriteRegistry` returns every issue, including the rules that keep an `under-review`
  store free of any answer, dated the day the three stores were found, and an `approved` one complete.
  `toDirectWriteSurfaces` maps each registered surface to its label, `<fact set> <id>`.
- [validate-direct-write-approval.mjs](./validate-direct-write-approval.mjs) owns an answer to a question asked under
  "Writes outside AppInbox": `validateDirectWriteApproval`, for an approved store and an exception (the question
  contains "outside AppInbox", at least two `{ label, description }` options, one naming AppInbox as the path, the
  recommended option and the answer among their labels, the cost of AppInbox or "not measured", a date not before
  2026-11-27), and `validateDirectWriteRuling`, for a ruling an exception rides on, which need not name AppInbox: a
  ruling records a scope or a limit inside its parent approval and never widens it, and a change that would widen an
  exception needs its own approval, with an option that names AppInbox. The check cannot tell whether a ruling widens.
  Because the answer must be an option's label, a free-text answer cannot be recorded.
- [validate-direct-write-exceptions.mjs](./validate-direct-write-exceptions.mjs) holds each store's `exceptions` to
  their shape: an id under its store, a state that follows from its conditions (`approved` with none open,
  `approved-pending-conditions` with one or more), one row, row families and surfaces the registry holds for that
  store, writes that name an owner method, concrete prose lists, met conditions with tests and open ones with the
  slice that meets them, the approval and the rulings; a store whose review is `approved` may hold one, which adds
  its conditions to that row.
- [validate-direct-write-exception-tests.mjs](./validate-direct-write-exception-tests.mjs) reads each test a met
  condition names through
  [validate-direct-write-named-tests.ts#validateDirectWriteNamedTests](./validate-direct-write-named-tests.ts#validateDirectWriteNamedTests),
  the one reading a departure's pinning tests share: a call `it(`, `test(`, `it.each(…)(` or `test.each(…)(` whose
  first argument is the title literal, in a file under `packages/tests/` or `apps/<app>/test/`, not marked skip, todo,
  only, fails, skipIf or runIf, nor inside a describe marked skip, todo or only; a describe may gate on its
  environment with `skipIf` or `runIf`.
- [decode-direct-write-departures.ts](./decode-direct-write-departures.ts) and
  [validate-direct-write-departures.ts](./validate-direct-write-departures.ts) hold each approved store's
  `departures`, the ledger of where it departs from a rule of the transport admission path, to their shape and to the
  source: `decodeDirectWriteDepartures` refuses a departure under a store that is not approved, one that names no code
  or no pinning test, code outside `packages/` and `apps/*/src/` or inside a test tree, a missing field, and a
  `precedent` other than "not a precedent"; `validateDirectWriteDepartures` refuses a rule that
  `convergent-service-writing.md` does not hold word for word (whitespace folded), a doctrine it cannot read, a
  `path#symbol` or
  `path#Owner.member` whose file is gone or no longer declares it (a top-level declaration, or a member of that class
  or namespace), and a pinning test that `validateDirectWriteNamedTests` refuses, as it refuses a met condition's.
- [validate-direct-write-review-pins.mjs](./validate-direct-write-review-pins.mjs) compares the registry with
  [direct-write-review-pins.json](./direct-write-review-pins.json), read from the analysed tree: the approved store ids
  (`alm-inbound-admission`, `alm-outbound-admission`), the stores and their states, each exception's store, state, open
  conditions and writes, and for every registered surface its class, with the computed attributes and stores of a
  `transport-direct` one. An approval, a new store, an exception added or removed or whose state, open conditions or
  writes moved, a surface added, removed or given another class, and a `transport-direct` surface whose count,
  statements, methods or stores moved fail with `direct-write.registry-invalid` before any analysis until that file
  changes too. A PostgreSQL backend construction has one identity per namespace text (`path#owner@<namespace>`), so a
  new namespace is a new surface. The pins make a change deliberate and visible in the same pull request; whoever edits
  the registry can edit them too, so they are not a control.
- The fact sets, each `computeXxxFacts(project, scope)` over shared walks in
  [direct-write-sites.mjs](./direct-write-sites.mjs):
  [admission-backend-facts.mjs](./admission-backend-facts.mjs) (port implementations, PostgreSQL constructions, port
  writes, wiring imports, row families), [transaction-opener-facts.mjs](./transaction-opener-facts.mjs),
  [sql-write-facts.mjs](./sql-write-facts.mjs) (SQL write files, root handles fed into writes, to a fixed point),
  [repository-write-facts.mjs](./repository-write-facts.mjs) (root repository writes and their callers to a fixed point)
  and [queue-write-facts.mjs](./queue-write-facts.mjs) (queue row writes, claims, renewals and releases on a
  queue-typed receiver, and the retain, claims and release of the ALM work-queue port: the guard of the transport
  admission path, so a new caller of a store's work queue is a new surface).
- [compute-direct-write-exception-facts.mjs](./compute-direct-write-exception-facts.mjs) computes, for each owner
  `path#Class.method` an exception's writes name: every call site that resolves to one of the method's declarations
  (overloads included), the methods of its own class it calls on `this`, and the number of its calls, by method, of a
  method declared on `ALAdmissionReadContext`, `ALAdmissionWriteContext`, `ALAdmissionWorkWriteContext`,
  `ALAdmissionBackend`, `ALAdmissionWorkBackend` or `ALWorkQueuePort` under `packages/shared/alm`.
- [compute-direct-write-findings.mjs](./compute-direct-write-findings.mjs) reports `direct-write.unregistered`,
  `direct-write.stale-entry` and `direct-write.changed` (a count, backend, statement or method list that moved; for a
  `transport-direct` surface the advice says the store under review needs the maintainer's approval first), and, for an
  exception's writes, `direct-write.exception-changed` (a caller, self call or port call gained or lost; a gain is the
  exception's "write widens" end trigger and needs the maintainer's ruling first) and `direct-write.exception-stale`
  (an owner the source no longer declares).

Tests live under [`packages/tests/repo/direct-write-check/`](../../packages/tests/repo/direct-write-check/) and run in
`npm run test:repo-governance`.

## What it does not see

- A queue write through a port declared outside the queue packages, other than the ALM work-queue port: the inbox and
  outbox readers of `packages/shared/services`, and AppInbox's own `enqueue`. A call is a fact when its receiver's type,
  or its method's declaration (so a `Pick<>` of a queue contract is seen), `packages/shared/queuebox` or
  `packages/shared-server/queuebox` holds, or when its method is one of the write methods (`retainIfAbsent`, `claim`,
  `claimObserved`, `finalizeExhausted`, `releaseAll`) that `ALWorkQueuePort` declares in
  `packages/shared/alm/work/al-work-queue-port.ts`. A call of the port's method through a function value, a bound or
  destructured method, or an interface of the same shape declared elsewhere is not.
- A new caller of a registered store higher in the call chain, such as a new WebSocket topic that publishes through the
  router with an outbox fan-out: it reaches the outbound store through ordinary product API.
- A row family whose key is built inline rather than by an exported `toAL...Key` or `toAL...Prefix` builder under
  `packages/shared/alm`, a row added by reusing an existing key builder, and a work topic that
  `AL_ADMISSION_WORK_COMPLETED_RETENTION` does not retain (`AL_INBOUND`, `AL_RECEIPT_DEADLINE` and `AL_RECEIPT_ENDED`
  are seen only through their key builders).
- A repository write called through an interface the registry does not name as a repository contract, and a root
  handle that travels inside an object literal (for example a holder constructed with `{ sql }`).
- A direct write whose author names a root handle `transaction` or `tx`: the exemption for SQL is by parameter name.
- SQL assembled from pieces no single literal holds, and a write to a table that is not a model of
  `apps/api-v1/prisma/schema.prisma`.
- Whether a surface is on an incoming path at all: the check inventories surfaces; the classes in the registry are a
  human reading of the code. The review pins make a class change visible; they do not make a class true.
- Evasions by syntax: an opener or write called by element access (`sql['begin'](...)`) or through a bound or
  destructured method, a subclass of the PostgreSQL backend that does not repeat `implements`, and a re-export of a
  wiring module (`export ... from`).
- A file outside `packages/**` and `apps/*/src` (for example `apps/api-v1/scripts/**`), a `.js` or `.mjs` file, and a
  server app named in `BROWSER_APPS`: none is analysed.
- For an exception's writes: a caller that reaches the owner through an interface, a `Pick<>` or a function value
  rather than by the method's own symbol; a write the owner reaches through a free helper or another class's method,
  whose calls are not its own; a port call through an interface declared outside `packages/shared/alm` or not among
  the six it names; and whether a condition's statement is true or its tests prove it.
- For an exception's writes, beyond one call: the check looks one call deep, so a new incoming route into a caller it
  already lists passes. A seventh call site of `WsQueueBoxServerTrackOrder.writeOutsideAudience` fails only because
  the confirmation row's exception tracks that method as a write owner; a new caller of `ALInboundStoreLane.retainData`
  or of `WsQueueBoxServerReceiptAggregation.acceptControlMessage`, which no exception tracks, passes.
- For an exception's writes, within a method: callers are compared by the method a call sits in, so a second
  `count(...)` call inside a method already listed passes; and port calls are counted in the owner's own body only, so
  a `set` added inside `readHead` or `writeUnlessConflict` does not change `writeConfirmation`'s `portCalls`.
- For a departure: whether its statement is true of the code it names, or its tests prove it. A symbol resolves by
  its declared name in the named file, so code that moved inside a symbol that kept its name, or a departure added to
  code its entry does not name, passes. A quoted rule is matched as a substring of the whole doctrine, so any concrete
  fragment of a sentence passes, and a quote from a section that does not state the rule.
- Types across the `.mjs` boundary: the departures' `.ts` modules import `hasConcreteText`, `hasMeaningfulText`,
  `isIsoDate` and `validateUniqueIdentities` from `.mjs` modules no project type-checks, so those calls are untyped;
  the `.ts` modules themselves are type-checked only through the tests that import them.
- The state of `main` itself: the check runs in the governance gate of each pull request at that pull request's head,
  not on a `main` push, so two pull requests that each pass alone can leave `main` with source and registry differing
  until the next pull request runs it.
