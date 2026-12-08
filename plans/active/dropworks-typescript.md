# Dropworks in TypeScript under the repository standard

Working spec for the revision of #1103 (Dropworks). The pull request that carries this work is the
delivery record; this file holds the goal, constraints, evidence and the next two slices, and is
deleted by the pull request that completes it.

## Goal

Dropworks keeps every behavior it has at `4691124` (the #1103 head this work starts from) while its
code moves to TypeScript and meets `.agents/skills/rallar-code-writing/references/repo-code-style.md`
in full, reuses `packages/**` where a shared owner exists, and keeps no dead or duplicate code.

## Acceptance

1. No JavaScript remains under `apps/dropworks/**` or `tests/playwright/dropworks/**` unless this
   file records why that file must be JavaScript. `tsconfig.json` has no `allowJs`.
2. Every Dropworks TypeScript file is type-checked with `strict` and `erasableSyntaxOnly`:
   sources, the Vite and Playwright configs and the launcher by `npm run typecheck -w dropworks`
   (`tsconfig.json` and `tsconfig.node.json`), unit tests and browser specs by `npm run
   typecheck:tests` (`packages/tests/tsconfig.json`).
3. The behavior baseline below passes: every browser journey and every unit behavior it covers
   still holds. A test that changes is classified first (regression or obsolete coupling) and the
   classification is written in the PR.
4. The style standard holds in every touched file: canonical verbs, kebab-case names matching the
   primary export, no positional parameter lists over three, functions at or under 40 lines unless
   the registry records an exception, expected failures as `Either` values, visible construction
   (no `Object.assign(this, ...)` dependency injection, no test-only wiring), required fields,
   comments only for non-obvious invariants. `npm run check:repo-style:changed` reports no new or
   worsened finding for the branch.
5. Every generic mechanism and every platform decision Dropworks needs comes from `packages/**`
   when a shared owner exists (see "Shared-library fit"). A decision two apps duplicate moves to
   `packages/**` only after the evidence rule below is met.
6. `dprint check` passes for every Dropworks path.
7. CI selects everything the app owns, each once: its type check in `Draft type checks` and the
   `checks` lane (`npm run typecheck` runs every workspace's `typecheck`), its unit tests in the
   `unit` Vitest project, its build and browser specs in the `dropworks` game-room lane, and
   `check:test-reachability` passes.
8. `projects/dropworks/README.md` links resolve to the new owners.

## Constraints

- No legacy to retain and no migration: Dropworks is unreleased. The room checkpoint value, the
  message protocol and the local draft document may change shape freely; bump the protocol constant
  when the wire shape changes. Nothing keeps an old shape alive.
- No change under `packages/**` on the strength of static analysis alone. A theory about a platform
  bug or a platform-level duplicate needs a reproducing test (bug) or a characterization test over
  both consumers (duplicate) before the change, and the test lands with the change.
- Bug fixes are test-first: the failing test is run and its failure recorded before the fix, and the
  fix is made at the lowest owner the failure proves (domain function, app runtime, or platform).
- No duplicate checks: each validation has one owner. Wire input is decoded once at the transport
  boundary into a typed protocol value; domain rules live once in the drawing and round models.
- AppInbox doctrine: this work adds no server code and no database write. All shared writes stay on
  `rooms.update({ roomCheckpoint })` and `rooms.changeDirector(...)`, both AppInbox paths owned by
  #1102.
- Touched-file standards closure: every changed human-authored file is reviewed and remediated in
  full; every support file modified by that remediation enters closure recursively until closure;
  independent untouched code remains outside closure.

## Process

Sub-agent driven, one slice at a time:

1. An implementer agent gets the slice brief: goal, files, the standard sections that apply, the
   shared owners to reuse, the tests that must keep passing, and what is out of scope.
2. A separate reviewer agent reads the resulting diff against the standard and the semantic test
   gate in `.agents/skills/rallar-testing/SKILL.md`, without the implementer's conclusions.
3. The coordinating agent runs the validation itself, records results in the PR, updates this file
   when evidence changes the plan, and commits the slice.

Bug theories follow the register below: evidence first, then the failing test, then the fix.

## Behavior baseline (at `4691124`)

- Unit: 10 Vitest files, 34 tests (`npx vitest run apps/dropworks/tests`).
- Browser: 21 Playwright tests (`npx playwright test --config apps/dropworks/playwright.config.js
  --workers=1`), covering solo challenges, full screen, surprise boards, rapid ink, sixteen-stroke
  capacity, four-player drawing and one shared drop, RTC with WebSocket fallback, host loss during a
  frozen drop, successor recovery, host reload, invitation timing, resend after host loss, and
  recovery after both author and host leave.
- `npm run typecheck -w dropworks` passes but covers only `src/drawing/drawing-model.ts` and one test.

## Legacy and code baseline

Recorded so each item ends `removed`, `resolved`, or `minimized-boundary`:

| Item                                                                 | Where                                                                                                  | Exit                                                                                                                                                                    |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JavaScript source and tests                                          | 38 `.js` files under `apps/dropworks`                                                                  | converted or deleted                                                                                                                                                    |
| `allowJs`, `types: ["node", "emscripten"]`                           | `apps/dropworks/tsconfig.json`                                                                         | removed                                                                                                                                                                 |
| `vite.config.js`, `playwright.config.js`, `scripts/start-rallar.mjs` | `apps/dropworks`                                                                                       | TypeScript                                                                                                                                                              |
| Unit tests beside the app, plus a Dropworks-only Vitest include      | `apps/dropworks/tests/*.test.{js,ts}`, `vitest.config.ts`                                              | `packages/tests/dropworks/**`, mirroring `src`, as Grumpy Town does (`packages/tests/grumpy-town`); type-checked by `npm run typecheck:tests`; the include line removed |
| Browser specs beside the app                                         | `apps/dropworks/tests/*.spec.js`                                                                       | `tests/playwright/dropworks/*.spec.ts`, the repository's game-spec location                                                                                             |
| `start()` of about 400 lines                                         | `src/main.js`                                                                                          | composition root plus owned controllers                                                                                                                                 |
| `WorkshopConnection`, 537 lines, `Object.assign(this, admission)`    | `src/multiplayer/workshop-connection.js`                                                               | split by owner, explicit dependencies                                                                                                                                   |
| Expected failures thrown as `Error`                                  | reservation, host decline, waiting for host                                                            | `Either` values                                                                                                                                                         |
| Non-canonical names                                                  | `validDrawingInk`, `emptyDrawing`, `workshopCheckpoint`, `activationFromCheckpoint`, ...               | canonical verbs                                                                                                                                                         |
| Dead parameter                                                       | four `drawing.refresh(sequence)` calls; `refresh()` takes none                                         | deleted                                                                                                                                                                 |
| Test-only wiring                                                     | `tests/workshop-protocol.test.js` assigns private fields, stubs `localStorage`, passes unread `isHost` | replaced by tests at an owned boundary (`packages/tests/dropworks/multiplayer/workshop-connection.test.ts`)                                                             |
| Unformatted files                                                    | 48 Dropworks files fail `dprint check`                                                                 | formatted                                                                                                                                                               |
| Stale lane count                                                     | `CLAUDE.md` says seven game-room lanes                                                                 | eight                                                                                                                                                                   |

## Shared-library fit

From two read-only inventories of `packages/**`, Grumpy Town and the docs. Dispositions: **reuse**
(an exact shared owner exists), **move** (two apps duplicate it and no owner exists; it moves to
`packages/**` only once the evidence named here passes, and both consumers adopt it), **keep**
(app policy or a single consumer).

| Dropworks one-off                                                                       | Shared owner or duplicate                                                                                                                                                                                                                                 | Disposition                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enqueue()` serial promise chain                                                        | `KeyedSerialRuns.run` with one key (`packages/shared/resilience/keyed-serial-runs.ts`)                                                                                                                                                                    | reuse                                                                                                                                                                                                                                                                                                                                              |
| `recovering`, `sendingDraft`, succession `reading` joins                                | `SingleFlight.run` (`packages/shared/resilience/single-flight.ts`)                                                                                                                                                                                        | reuse                                                                                                                                                                                                                                                                                                                                              |
| `setInterval(1500)` heartbeat                                                           | `startRepeating` with `firstRun: 'after-interval'` (`startDrainableRepeating` awaits and backs off, which differs) (`packages/shared/resilience/timing/`)                                                                                                 | reuse                                                                                                                                                                                                                                                                                                                                              |
| Room-target check on receive (`target.scope === 'room'`)                                | `readALTargetGroupRef` (`packages/shared/al-contracts/al-contract.ts`) + `isSameGroupRef`, as Grumpy Town and Relic Hunters do                                                                                                                            | reuse                                                                                                                                                                                                                                                                                                                                              |
| `configureAuthSessionStorage('memory')` + `writeSession`                                | `rallar.auth.activateGuest` (`packages/shared-web/browser/session/browser-session-auth-operations.ts`)                                                                                                                                                    | reuse                                                                                                                                                                                                                                                                                                                                              |
| Temporary room creation                                                                 | `TemporaryRoomCreation`                                                                                                                                                                                                                                   | already reused                                                                                                                                                                                                                                                                                                                                     |
| Host 85 ms motion send gate                                                             | Not `createRallarMotionSendGate`: it sends only on pose change, idle cadence or force, where Dropworks sends every 85 ms changed or not. `isCadenceDue` + `computeCadenceBoundaryAtMs` (`packages/shared/resilience/timing/cadence.ts`) is the exact rule | reuse `cadence.ts`; the result bypass stays in the app                                                                                                                                                                                                                                                                                             |
| Pending-stroke draft in a `local-only` CRDT, one latest value                           | Rallar Data: `rallar.data.open(name, { scope: 'principal', sync: false })` with a room key. The product rule names Rallar Data for browser-local latest values and CRDT for collaborative documents                                                       | reuse                                                                                                                                                                                                                                                                                                                                              |
| Choosing and sending the succession command (`workshopDirectorCommand`)                 | Duplicated by Grumpy Town `townHostCommand`; only primitives are shared (`rooms.readDirector/watchDirector/changeDirector`, `observeRoomDirectorLoss`)                                                                                                    | move after B5 evidence                                                                                                                                                                                                                                                                                                                             |
| Rejoin after `server-clock-ended` (`restoreSeat`)                                       | Duplicated by Grumpy Town `watchTownClockLoss`; `SelectedRoomRecovery` covers socket reopen only                                                                                                                                                          | move after Slice 3A: trigger, `rooms.join(presenceOnly)` restore and deny classification are one mechanism; Dropworks retries 401/403/404 forever where Grumpy stops (`town-clock-recovery.test.ts`); schedule and failure UI stay app policy                                                                                                      |
| Seat persistence, restore on reload, forget on denial; invite link `#room=..&invite=..` | Duplicated by Grumpy Town `guest-visit.ts`, `open-guest-invitation.ts`; `RallarRoomEntry` rejects an `invite` field and stores no credential                                                                                                              | move after B4/B7 evidence: per-room credential record, idempotent redemption bound to the invitation verifier, fragment shape and deny classification are one mechanism; key names, nickname, path, tab lock and host secret stay app policy                                                                                                       |
| RTC realtime send, then WebSocket to the peers RTC did not accept                       | Duplicated by Grumpy Town `town-match-transport.ts`. The shared `purpose: 'live'` room channel falls back per message, not per recipient, and with `ack: 'none'` a peer RTC misses never falls back                                                       | move: the experiment failed. With the live channel, the RTC guest got 59 preview and 151 motion frames and the ICE-less guest got none on either carrier, because fallback is per message and `ack: 'none'` gives no receipt. The per-recipient top-up becomes a shared owner adopted by Dropworks and Grumpy Town, with that journey as its proof |
| Pending `commands` resolved when the host's state shows `seen[own] >= seq`              | No state-applied acknowledgement exists; `message.reply` + `handle.awaitReply` is the nearest                                                                                                                                                             | keep: `awaitReply` never retransmits, drops a reply after the caller timeout, and replies are separate from the state broadcast the callers wait on; commands deliberately end at a host change and drafts carry the work across (characterized in `workshop-commands.test.ts`)                                                                    |
| Fixed-step `requestAnimationFrame` accumulator (`DropSimulation`)                       | Duplicated by Grumpy Town `practice-app.ts`; `CappedFrameLoop` caps render rate only                                                                                                                                                                      | done in Slice 2: `FixedStepClock` (`packages/shared/resilience/timing/fixed-step-clock.ts`), adopted by both apps                                                                                                                                                                                                                                  |
| Single-tab seat lock (`navigator.locks`, refuse when held)                              | None; the ALM owner lock waits rather than refuses. One consumer                                                                                                                                                                                          | keep                                                                                                                                                                                                                                                                                                                                               |
| Time-seeded monotonic command and preview numbers (written twice in Dropworks)          | None shared                                                                                                                                                                                                                                               | keep, one app owner                                                                                                                                                                                                                                                                                                                                |
| Checkpoint save and lost-reply recovery (`WorkshopDrawing`)                             | Only `rooms.update({ roomCheckpoint })` is shared; Dropworks is the sole consumer                                                                                                                                                                         | keep                                                                                                                                                                                                                                                                                                                                               |
| Guest draws raw host `motion` frames                                                    | Rallar Motion buffer would smooth them                                                                                                                                                                                                                    | out of scope: a new presentation behavior, not a one-off; follow-up candidate                                                                                                                                                                                                                                                                      |

## Bug theory register

| Id | Theory (static)                                                                                                                     | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Evidence required before a change                                                                                                                                                                              |
| -- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1 | `drawing.refresh(sequence)` passes an argument `WorkshopDrawing.refresh()` does not take (`workshop-connection.js:460,517,535,580`) | Confirmed dead argument, not a behavior bug: three callers re-check the sequence; the host-hello caller (`:460`) does not, and its behavior does not depend on it                                                                                                                                                                                                                                                                                                                                                                                                              | Delete the argument in Slice 4; journeys prove no change                                                                                                                                                       |
| B2 | A stroke started while an unconfirmed stroke is resent to a new host is refused ("Board full")                                      | Fixed in 4b-2, marker removed. Proven (`apps/dropworks/tests/workshop-recovery.spec.js` "an artist draws again while its unconfirmed stroke is resent to the successor", `test.fail`; RED `Expected: "2 shapes" Received: "1 shape"`). Cause: the draft resend (`deliverDraft` → `reserveStroke`) runs outside the stroke ordering in `WorkshopInput`, so the new reserve meets the resend's reservation                                                                                                                                                                       | Fix in the app runtime: the draft resend queues in the same stroke order as new strokes. The one-reservation-per-principal domain rule stays                                                                   |
| B3 | Control sends swallow every failure, so a degraded delivery is never surfaced                                                       | Disproven as a stall (`apps/dropworks/tests/workshop-recovery.spec.js` "a guest's ready vote is confirmed after the host's state broadcasts are lost" passes: the 1.5 s hello revision check and command flush recover). `sendWs` rejects only on connect failure, already handled by the status pause and reconnect, or on input validation, which control packets cannot reach                                                                                                                                                                                               | None; the test stays as the recovery guarantee for the rewrite                                                                                                                                                 |
| B4 | Seat credentials are never removed after access ends                                                                                | Not reproduced in bounded effort; no player impact found: a seat goes stale only after the 4 h guest lease or a 15 min empty-room purge, by which time the room's only invitation (15 min) has expired, so the same link fails with or without the seat. Residue: an orphaned `dropworks.seat.*` record                                                                                                                                                                                                                                                                        | Settled by the shared seat owner (forget on denial) if that move lands; otherwise none                                                                                                                         |
| B5 | Succession decisions differ from the server rule (`changeRoomDirectorSuccession`) and Grumpy Town (`townHostCommand`)               | Fixed in 4b-2, marker removed. Characterized (`packages/tests/dropworks/multiplayer/workshop-succession.test.ts`). Real divergence: a director returning after its window with the same session never re-claims (`it.fails`, RED `expected undefined to deeply equal { operation: 'claim-player' … }`); player impact (a newcomer takes over a present host) reasoned, browser repro pending. Admin-cannot-appoint and the missing `appointedAtEpochMs` floor are real code differences but unreachable (Dropworks grants no roles; every server lease outlives its operation) | Move: the server/Grumpy decision becomes the shared owner; first-command order and windows stay app parameters. Done in 4b-2; the deleted `workshop-director.test.js` rows were redundant with the shared test |
| B6 | The receive filter accepts only `broadcast/room` targets, so a multicast for the room is dropped                                    | Fixed in 4b-2, marker removed. Confirmed latent (`workshop-transport.test.ts`, `it.fails`): every current control send is a room `sendWs`, built as `broadcast/room`                                                                                                                                                                                                                                                                                                                                                                                                           | Resolved by reusing `readALTargetGroupRef` + `isSameGroupRef`                                                                                                                                                  |
| B7 | A pending invitation-redemption attempt is not bound to its invitation                                                              | Fixed in 4b-1, marker removed. Proven at the mechanism (`apps/dropworks/tests/workshop-recovery.spec.js` "a player refused by a wrong invitation joins with the host invitation", `test.fail`; RED `Expected substring: "2/4 players" Received: "This workshop is full or the invitation has ended."`): the first redeem gets 403, the retry with the right invitation reuses the request id with a different body and gets 409 `app-inbox-idempotency-conflict`, locking the device out. Product trigger today needs a wrong link (one invitation per room)                   | Fix in `enterWorkshop` (`room-admission.js`): bind the attempt to the invitation verifier, as Grumpy Town does; feeds the seat-persistence move                                                                |
| B8 | The host advances the round when the new attempt's activation is rejected                                                           | Disproven for a single build: a `board` command is pre-checked and seeds are decoded checkpoint strokes with unique ids into an empty drawing, so activation cannot reject. The only path in is B9                                                                                                                                                                                                                                                                                                                                                                             | Closed by the B9 fix; Slice 4's `Either`-typed activation advances the round only on success                                                                                                                   |
| B9 | An unknown board key in a restored checkpoint throws                                                                                | Fixed in 4b-1, marker removed. Proven across builds (`apps/dropworks/tests/workshop-recovery.spec.js` "a host whose build does not know the stored board is told the checkpoint cannot be restored", `test.fail`; RED `Received: "Cannot read properties of undefined (reading 'layout')"`) and at the owner (`packages/tests/dropworks/drawing/drawing-checkpoint.test.ts`, `it.fails`; RED `expected undefined to be 'invalid-checkpoint'`). Checkpoints carry no build version and players on another build can still become director                                       | Fix in `decodeDrawingCheckpoint`: refuse a board `resolveChallenge` does not know                                                                                                                              |

## Slices

Only the next two are concrete. Later outcomes stay outcome-shaped until evidence earns detail.

### Slice 1 (done): TypeScript foundation and the pure domain

- App tooling: strict `tsconfig.json` modelled on `apps/grumpy-town/tsconfig.json` covering
  `src/**/*.ts` and `tests/**/*.ts` (with `allowJs` kept only until the last JavaScript file is
  gone in this PR); `vite.config.ts`; `@types/three` matching `three@0.180.0`; `build` becomes
  `tsc --noEmit && vite build`.
- Convert the node-testable core with no DOM and no Rallar: drawing model and ink, stroke packing
  and checkpoint encoding, round rules, the board-key director, the challenge catalog, and every
  planck world (`drawing-world`, `workshop-props`, the four challenges and three postcard worlds).
  Folder ownership follows features, not roles.
- Move their unit tests to `packages/tests/dropworks/**` in TypeScript and apply the semantic test gate: keep, merge or delete each
  test by the independent break it catches.
- Expected rule rejections (drawing events, checkpoint decoding) become `Either` values; wire values
  are decoded once by the owning model's decoder, and no call site loses validation in any
  intermediate commit. JavaScript consumers not yet converted change only import specifiers and the
  minimum needed to consume the new return types; they are converted in their own slices, and
  closure is judged for the pull request as a whole.
- Proof: unit tests pass; app typecheck and `npm run typecheck:tests` cover the converted files; the full browser baseline still
  passes (solo and workshop both consume this core).

Slice 1 notes: `dprint fmt` reformatted the JavaScript consumers it touched in full; they are
converted in their own slices, so the reformat is kept rather than reverted. The checkpoint decoder
now validates every `DrawingState` field and seed stroke (it previously checked only the seed array
and coordinate length); with no stored data to migrate, the stricter decoder stands.
`vite.config.ts` is not yet type-checked; the tooling slice adds it. Review fixes: partial decoders
are `decodeXxx` returning `Either`; the shared `hasExactKeys` replaces a local copy (the shared
`requireXxx` decoders throw, so they are not used for expected rejections); postcard outcomes have
one typed owner (`POSTCARD_RESULTS`) that the catalog's result keys are checked against at compile
time; world internals are private and tests observe them through `toWorldMotion`; `allowJs` is
gone, so no TypeScript module imports JavaScript. Result: 40 unit tests, 21 browser tests pass.

### Slice 2 (done): board, rendering and a shared fixed-step clock

Without `allowJs`, a TypeScript module cannot import JavaScript, so conversion runs from the leaves
inward. `main.js` interleaves solo and workshop state in one closure, so it converts together with
the workshop in Slice 3; this slice converts everything it consumes.

- Convert the Three.js scene and pieces (`drawing-scene`, `workshop-scene`, `wooden-pieces`,
  `drawbridge-pieces`, `postcard-scenery`) and the board (`drawing-input`, `board-viewport`,
  `drop-button`, `drop-simulation`) to TypeScript, grouped by feature.
- Fixed-step accumulation is duplicated by `DropSimulation` and Grumpy Town `practice-app.ts`, and
  `CappedFrameLoop` only caps render rate. Add one generic fixed-step clock under
  `packages/shared/resilience/timing` (accumulate capped elapsed time, report whole steps, reset),
  written test-first; the consumer keeps its own stepping, result stop and frame budget. Both apps
  adopt it, and their own accumulators are deleted.
- Proof: the shared clock's tests fail before it exists; the solo journeys (challenge picker, draw
  and drop, full screen, surprise board) and the whole browser baseline pass unchanged; Grumpy
  Town's unit tests and build pass; both typechecks and the Dropworks build pass.

Slice 2 notes: rendering moved to `src/scene/`, board interaction stays in `src/board/`, and
`src/drawing/` stays a DOM-free domain. `FixedStepClock` RED evidence: the clock test failed with
`Cannot find module …/fixed-step-clock.ts` before the module existed; the first consumer is
characterized by `packages/tests/dropworks/board/drop-simulation.test.ts` (result stop, frame-budget
discard, replaced-world identity, resume reset), the second by the manual Grumpy Town suite
`tests/playwright/grumpy-town/practice.spec.ts` (8 of 8, run locally; it is a manual suite in
`tests/manual-suites.json`, not a CI lane). Piece helpers take named objects instead of five to
seven positional arguments; dead `depth`, `radius` and unused return values are deleted.
Locally, `deadline-abort-scope.test.ts` and `sleep-with-abort-reason.test.ts` fail under Node 22
with `Cannot redefine property: Now`; CI uses Node 26 and the files are untouched.

Observed flake (T1): `live-transport.spec.js` "falls back to WebSocket" failed once in seven runs on
Slice 2. Instrumented over 14 runs, the drop still had 14 to 25 s left after the close, so the drop
ending is not the race. `window.closeGameplayRtc` closes each new channel, and the shared RTC layer
reopens immediately (thousands of channels in 15 s); sends landing on a briefly open channel count as
accepted, so the WebSocket top-up fires only in gaps and its first frame arrived 56 to 2,829 ms
after the close. The test's fault model is the defect: the tooling slice injects a fault that stays
down (close the guest's peer connection). The immediate reopen without backoff is a candidate
platform issue with no failing test yet, so `packages/**` stays unchanged.

### Slice 3 (done): workshop evidence

The workshop (`main.js`, `multiplayer/**`, about 1,900 lines) is rewritten only after its open
questions are settled by evidence, so the rewrite does not carry guesses into TypeScript.

- For each bug theory B1 to B9: a reproducing test at the lowest owner that shows the failure on the
  current code (RED output recorded here), or a recorded disproof with the code path and test that
  shows it cannot happen.
- For each "decide by evidence" row of the shared-library fit table: the experiment named there, run
  against the current code, with the result recorded.
- Characterization of the workshop behaviors the rewrite must keep, at the lowest stable boundary,
  where the browser baseline does not already prove them.
- No production change in this slice; no `packages/**` change without a failing test.
- A proven bug's reproducing test is committed marked as an expected failure (`test.fail()` in
  Playwright, `it.fails` in Vitest) with its bug id, so CI stays green and the marker must be removed
  when Slice 4's fix makes it pass.

### Slice 4 (done): the workshop and the composition root in TypeScript

- Convert `main.js` and `multiplayer/**`: `main` becomes a composition root; solo play, workshop
  admission, succession, transport, drafts, host authority and guest runtime become separate owners
  with typed protocol decoding and `Either` failures.
- Shared owners, each adopted by Dropworks and Grumpy Town with its characterization tests as proof:
  the succession decision (B5 table); the per-recipient RTC-then-WebSocket top-up (transport row);
  clock-end rejoin and the seat record with invitation binding (B7) if their characterization shows
  one mechanism without app flags. Reuse: `KeyedSerialRuns`, `SingleFlight`, `startRepeating`,
  `cadence.ts`, `readALTargetGroupRef` + `isSameGroupRef`, `rallar.auth.activateGuest`, Rallar Data
  for the pending draft.
- Fix each proven bug at the owner its evidence names, removing its expected-failure marker in the
  same change: B2 (draft resend in stroke order), B5, B6, B7, B9. Delete the dead B1 argument.
- Proof: every expected-failure test passes unmarked; workshop unit tests at
  `packages/tests/dropworks/**`; the full browser baseline passes, with each changed assertion
  classified; Grumpy Town unit tests and its affected browser journeys pass.

Progress:

- 4a (done, in review fixes): `resolveRoomDirectorSuccessionCommand`
  (`packages/shared/api/room-directors/`) implements the server rule from the client side, with the
  loss arithmetic extracted once into `computeRoomDirectorLoss`; `sendRoomRealtimeWithWsTopUp`
  (`packages/shared-web/browser/realtime/`) is the opt-in per-recipient top-up (the `purpose: 'live'`
  contract is unchanged). Both were RED before they existed; Grumpy Town adopted both and deleted
  `town-host-command.ts`, its own top-up and the tests that only re-tested them. Because the server's
  presence write calls the extracted loss function, the API v1 medium-scale and formation gates must
  pass on this branch.
- 4b-1 (done, in review fixes): `workshop-drawing`, `workshop-input`, admission (`enter-workshop.ts`,
  `workshop-seat.ts`) and the draft (`workshop-draft.ts`, Rallar Data) in TypeScript. Fixed with
  markers removed: B9 (`decodeDrawingCheckpoint` refuses unknown boards; the duplicate board check in
  `workshop-round.ts` is deleted), B7 (redemption bound to the invitation verifier), B8 (activation
  returns `Either` and the round advances only on success), B1. The draft swap was proven by a new
  journey ("a guest reload resends the stroke it saved but never delivered") that passed before and
  after, and failed with persistence turned off.
- 4b-2 (done, `e10aea9` and `1c1c8e3`): no JavaScript remains in `apps/dropworks/src`. `main.ts`
  is the composition root; the board (`board/*`) and the workshop (`multiplayer/*`) are separate
  owners, with one role object per director appointment (`workshop-host.ts`, `workshop-guest.ts`)
  and typed packet decoding (`workshop-protocol.ts`, `Either` rejections). Fixed with markers
  removed, each RED first: B2 (the draft resend is a `'resend'` action in `WorkshopInput`'s stroke
  order; the browser journey passes), B5 (`resolveRoomDirectorSuccessionCommand` with the Dropworks
  policy), B6 (`readALTargetGroupRef` + `isSameGroupRef`). `refresh()` and the save read-back return
  `Either`. `workshop-connection.test.ts` drives the real host, guest and transport through a fake
  room; its rejected-activation case characterizes the B8 guard (the old `nextAttempt` already had
  it). Seven mutations of guards it covers each failed it. Reused: `KeyedSerialRuns`,
  `SingleFlight`, `startRepeating`, `cadence.ts`, `sendRoomRealtimeWithWsTopUp`. Protocol 5 → 6
  (`liveRtc` dropped; the contribution event carries `attempt`).
- `peersWithLiveReceiver` dropped, by evidence: every peer of this build installs its realtime
  receiver in `listen()` before it sends, and a player on another build is never in `players`, so the
  rule could only add WebSocket copies for peers RTC already reached; `live-transport.spec.js`
  forbids those copies and passes. The WebSocket top-up lives `wsTtlMs: 1000`, the old live budget.
- Shared redemption binding (`1c1c8e3`): `resolveRoomGuestRedemption`
  (`packages/shared/api/room-guests/`, RED first) replaces the identical copies in Dropworks and
  Grumpy Town; record keys and extra stored fields stay app policy. Dropworks keeps
  `resolveWorkshopSeatRecord` only for its own rule that a seat another tab claimed wins (tested).
  Grumpy Town's guest-entry, guest-capacity and temporary-room specs pass 16/16.
- Clock-end rejoin stays per app: Dropworks retries on its 1.5 s heartbeat without giving up;
  Grumpy Town retries on a fixed 0–8 s schedule, waits for visibility, and stops on 401/403/404. One
  owner would take the schedule, the fatal-status rule and the reachability wait as parameters and
  change Dropworks' timing, so it is not one mechanism without app flags.
- 4b-2 evidence: Vitest (dropworks, grumpy-town, shared/api, shared-web/realtime) 501/501; all
  typechecks; both builds; the Dropworks browser suite 26/26.
- 4b-3 (done, `14a8d5d`): the independent 4b-2 review's fixes. Construction runs one way, view
  (board only) → connection (events at construction) → play, with no start-time binding or deferred
  supplier. The connection alone turns a rejection into a player message; the first-attach "could
  not open this board" message is removed because the JS at `5dc2027` ignored that result too and
  one build cannot reach it. A refused result edit keeps the drop running (RED first). The host's
  `catchUp` is the single bound on a command's sequence; the round's duplicate vote range check is
  deleted, and a new connection test fails when either bound is removed. The host-silence clock is
  injected (RED first). The dead `decodeWorkshopAttemptCommand` is deleted. Checked with no change:
  a seat's own principal is always in `members` when succession decides (the session refresh
  precedes it; presence and presence-only joins require an active member). Evidence: Vitest 505/505,
  typechecks, build, the Dropworks browser suite 26/26; the API v1 medium-scale and formation gates
  passed on `472bdaf`.
- Not ours, verified at `a6529d0`: `check:browser-bundles` already fails for `browser/rallar.ts` and
  `rallar-room-lobby.ts`.
- 4a evidence: the API v1 medium-scale and formation gates passed on `b5e68bb`. Grumpy Town's
  manual browser suite for succession and transport ran 40 of 50 green; the same 7 of the 10
  failures fail at `a6529d0` (before 4a) in this container, and the other 3 passed 18 of 18 runs both
  at `a6529d0` and at 4a, so no Grumpy regression is evidenced.
- 4a review-fix evidence (`5dc2027`): the same Grumpy suite gave 8 failures, three not in the 4a
  list. Fifteen repeats of those three specs each: `a6529d0` failed 4 (online-match 403 and 484,
  online-realtime 7 twice), `5dc2027` failed 2 (online-realtime 7, rtc and ws). All three flake at
  the baseline too, so no Grumpy regression is evidenced.
- 4b-1 review fixes (`b5e68bb`): a seat another tab stored is kept instead of redeeming a second one
  (RED first); the checkpoint test checks optimistic revisions across two saves again.

### Slice 5 (active): tooling and CI closure

Progress: done in `6980b9f` (evidence in its commit and the PR). T1 before: 13/15 in one batch of
15 repeats (15/15 in another); after: 15/15. An independent review found no must-fix and no weakened
assertion; its should-fix, wire edits decoded twice (`workshop-protocol.ts` and again in
`WorkshopDrawing.edit` / `WorkshopDraft.writePending`), is in progress with the remaining nits.

- Browser specs and their pose helper in TypeScript under `tests/playwright/dropworks`, with
  `apps/dropworks/playwright.config.ts` as Grumpy Town has; the `dropworks` lane in
  `games-release-gate.yml` and `test:browser` point at it; `tests/playwright/README.md` lists it.
- T1: the live-transport spec's fault stays down for the whole test: the fallback guest has no ICE
  pair from the start, and the RTC guest's mid-test fault closes its peers and keeps every later
  one from forming an ICE pair, instead of closing an RTC lane the runtime reopens at once. The instant reopen is a candidate
  platform question with no failing test, so it is recorded, not changed.
- The launcher in TypeScript, run with `bun run` as the repository's other TypeScript scripts are
  (it already spawns the API with `bun`).
- Every new TypeScript file type-checked by `npm run typecheck -w dropworks` or `typecheck:tests`.
- Dropped from the earlier list, as a duplicate: a Dropworks build in `checks-games`. `npm run
  typecheck` already type-checks the workspace in CI, and the `dropworks` lane builds it.
- Docs: `projects/dropworks/README.md` links to the TypeScript owners (two still name deleted
  `.js` files); the `CLAUDE.md` games table names the Dropworks lane in `e2e-game-rooms`.
- Finish: this plan file and its index entries are deleted, `npm run pr:delivery -- status`, then
  `ready` once, and the handoff run is monitored to its result.
