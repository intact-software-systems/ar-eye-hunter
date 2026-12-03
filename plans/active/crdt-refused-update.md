# CRDT: an update the page refuses is stated to the application

**Status:** design note. Four questions for the maintainer; no code yet. The public CRDT surface is
not changed before they are answered. The pull request that builds the answers deletes this file.

## Why

The maintainer ruled on 2026-12-03 that a declared topic's `maxPayloadBytes` binds a send at the
origin on every carrier, and, for what that means for CRDT, "Refuse, and CRDT tells the app
(Recommended)". #1034 builds the first half: a CRDT update over the update topic's declared limit
(16 KiB by default) is refused at the page that made it, on WS and RTC alike. This note is the
second half: how the application learns of it.

## What happens today, with #1034

All of this is read from the code and pinned by
`packages/tests/shared-web/crdt/rallar-crdt-declared-payload-limit.test.ts` in #1034.

- `applyLocal` applies the edit to the local document, stores the update as pending, and sends it.
  It resolves with the update envelope whether or not a carrier admitted the send. The ten other
  mutation methods (`sequenceInsert`, `counterAdd`, `undoOperationGroup` and the rest) call it.
- A refused send leaves the update pending. Nothing ever clears it: only the server's append
  answer does, and the server never sees this update.
- `health()` reads `lastLiveSendStatus: 'failed'` and the refusal's text in `lastSyncError`. Both
  describe the last send only; the next send overwrites them.
- A manual `sync()` sends every pending update again. The refused one is refused again; the sync
  ends `deferred` with the refusal's text and clears `lastSyncError`.
- A peer that asks this page for a sync is answered from the pending set, so it receives the
  refused update inside a sync response (declared limit 64 KiB). That answer's own reason field
  reads `peer-catch-up-development-only`.
- The typed refusal is lost on the way. The message handle ends with
  `failure: { kind: 'refused', reason: 'oversized' }`; `createRallarCrdtMessageTransport` keeps
  `status: 'failed'` and a text, so CRDT cannot tell a refusal that will repeat from a carrier that
  was down.
- The engine cannot take an edit back. `undoOperationGroup` writes a new update, whose operations
  the application supplies, and only for an edit made in an operation group.
- The size the page counts is that of the update envelope after encryption, where the document is
  encrypted. An application cannot compute it before the call.

What exists already and is close:

- `failedPendingUpdates()` lists `{ update, failedAtEpochMs, retryable, reason }`, and
  `health().failedPendingUpdateCount` counts them. Two paths write it today. When the server
  rejects an append, the update is removed from pending and listed there with the server's
  `retryable`. When `applyLocal` throws (the local store or the send threw), the update is listed
  there with `retryable: true` and stays pending as well.
- Nothing in the browser reads `retryable`; it is information for the application.

Who calls the mutation methods today: the black-box diagnostics editor
(`apps/rallar-black-box/src/legacy/diagnostics/crdt/use-crdt-editor-controller.ts`), the guide, the
API reference and the quickstart. No game calls them.

## Scope

- Covered: a send the page refuses as `oversized` on every carrier it tried. That is the declared
  limit of #1034 and the page's own 64 KiB payload limit; both repeat on every retry.
- Not covered: a send that fails for a reason that can pass (no carrier, a timeout, storage). It
  stays pending and a later sync sends it, as today.
- Not covered: a refusal the server sends after the send, which only a page holding an older
  policy than its server meets. The CRDT transport stops waiting once a carrier admits the send.

## Question 1: how the caller of a mutation method learns of the refusal

The repository's rule is that an expected failure is a value (`Either`), not an exception and not
a field the caller has to remember to read.

- **A. The mutation methods return `Either` (Recommended).** Each of the eleven returns
  `Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>>`. `Right` is the envelope, as
  today. `Left` is `{ kind: 'refused', reason: 'oversized', update }`: the update, so the caller can
  name it, and the reason, typed. The caller cannot use the envelope without having looked at the
  outcome. A send that failed for a reason that can pass is still `Right`: the update is pending
  and will be sent. Cost: the return type of eleven public methods changes; the diagnostics editor,
  the guide, the API reference and the quickstart follow. A `Left` here does not mean "nothing
  happened": the edit is in the local document (question 2 says what becomes of it), and the note
  in the API reference has to say so.
- **B. The return type stays; the refusal is listed.** The refused update is added to
  `failedPendingUpdates()` with `retryable: false` and its reason, and `failedPendingUpdateCount`
  counts it. No signature changes. Cost: nothing makes the caller look; an application that does
  not read the list after each call learns nothing, which is today's gap with a better list.
- **C. The return value grows.** Each method returns `{ update, propagation }`, where `propagation`
  is `sent`, `pending` or `refused` with its reason. It states the outcomes that are not failures
  too. Cost: the same eleven signatures change, and the refusal is again a field the caller can
  skip.
- **D. Refuse before the edit is applied.** CRDT learns the limit before it touches the document
  and returns `Left` with the document unchanged; the only option under which the local document
  never holds an edit nobody else has. Cost: the largest. The engine applies and builds the update
  in one step, and the size is that of the encrypted envelope, so the engine needs a way to build
  an update without applying it; and CRDT needs the topic policy, which today only the message
  dispatch reads.

## Question 2: what becomes of the refused update

The pending set is four things at once: what a manual sync sends again, what a peer's sync request
is answered from, what `pendingUpdateCount` and `updateLogLag` count, and what is stored locally and
read back when the document opens again.

- **A. It leaves pending and is listed as failed (Recommended).** As a server-rejected append
  already is: removed from pending, added to `failedPendingUpdates()` with `retryable: false`.
  `pendingUpdateCount` and `updateLogLag` go back to what can still be delivered, and a sync no
  longer sends it to be refused again. Cost: a peer's sync request no longer receives it, so the
  edit stays on this page alone; the local document goes on showing it until the application
  changes the document or discards it.
- **B. It stays pending and is listed as failed too.** As an `applyLocal` that throws leaves it. A
  peer that asks still receives it over the development-only path. Cost: the pending set never
  drains, every sync sends and refuses it again, and the lag never reads zero.
- **C. It is dropped and the edit is taken back.** The local document returns to what the peers
  hold. Cost: the engine has no such operation; this is option D of question 1 by another road.

## Question 3: which refusals are stated this way

- **A. `oversized` only (Recommended).** The one refusal the ruling is about, and one that no retry
  changes.
- **B. Every refusal the page gives at the origin.** `unsupported` and `no-publish-grant` as well.
  Cost: `no-publish-grant` can pass later, when the grant arrives, so a refused update would have
  to return to pending; no CRDT topic is a granted topic today, so nothing would exercise it.

## Question 4: is the list of failed updates the application's to clear

Under 2A a refused update stays in `failedPendingUpdates()` and in the local store until something
removes it, and nothing does today for any failed update.

- **A. Leave it as it is (Recommended).** The list only grows, as it does today for a
  server-rejected append; a way to discard a failed update is its own change, for every kind of
  failure. Cost: `failedPendingUpdateCount` never falls.
- **B. Add `discardFailedUpdate(updateId)` in the same slice.** Cost: one more public method, and
  it has to say what it means for an update that is also still pending (the throw path).

## What the public surface shows, per answer

`shared-web-public-api-snapshots.test.ts` pins the exported names of each entry point, not the
methods' signatures.

- 1A or 1C: one new exported type name on `browser/rallar-crdt.ts` and on the aggregate
  `browser/rallar.ts` (the refusal, or the result), so both snapshots gain one line. The changed
  signatures of `RallarCrdtDocument` do not show there; the guide, the API reference and the
  quickstart carry them.
- 1B: no snapshot change.
- 4B: no snapshot change (a method of an exported type), one more line in the API reference.
- Every answer: `createRallarCrdtMessageTransport` passes the typed failure on, which is internal.
- Bundle: `browser/rallar.ts` measured 343.425 KiB of a 344 KiB budget on #1034 merged with `main`
  (589 bytes of headroom). Any of these answers is likely to cross it; the budget would be set to
  the smallest whole KiB above the new measure and both figures reported.

## What does not change under any answer

- No database write. The refused update never reaches the server.
- The server's limits, the advertised policy and the message dispatch.
- An update that fails for a reason that can pass: pending, sent by the next sync.
