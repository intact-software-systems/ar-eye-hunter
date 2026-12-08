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
2. `npm run typecheck -w dropworks` type-checks every source, test and config file of the app, with
   `strict` and `erasableSyntaxOnly`, as Grumpy Town and Relic Hunters do.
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
7. CI selects everything the app owns: the Dropworks build in `checks-games`, its unit tests in the
   `unit` Vitest project, its browser specs in the `dropworks` game-room lane, and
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
| Test-only wiring                                                     | `tests/workshop-protocol.test.js` assigns private fields, stubs `localStorage`, passes unread `isHost` | replaced by tests at an owned boundary                                                                                                                                  |
| Unformatted files                                                    | 48 Dropworks files fail `dprint check`                                                                 | formatted                                                                                                                                                               |
| Stale lane count                                                     | `CLAUDE.md` says seven game-room lanes                                                                 | eight                                                                                                                                                                   |

## Shared-library fit

Pending the two read-only inventories now running (room entry and succession; transport and
mechanisms). Each candidate below gets one disposition with citations: reuse (existing owner), move
to `packages/**` (evidence attached), or keep in the app (why it is app policy).

| Dropworks one-off                                 | Candidate shared owner                                                    | Disposition |
| ------------------------------------------------- | ------------------------------------------------------------------------- | ----------- |
| Room admission, invitation link, seat persistence | `packages/shared-web/browser/rooms/entry/**`                              | pending     |
| Director succession command                       | `townHostCommand` in Grumpy Town, `packages/shared/api/room-directors/**` | pending     |
| RTC-then-WebSocket live frames                    | room message transport modes                                              | pending     |
| Serialized async queue (`enqueue`)                | `packages/shared/resilience/**`                                           | pending     |
| 1.5 s heartbeat interval                          | `packages/shared/resilience/timing/**`                                    | pending     |
| Pending-stroke draft (local-only CRDT)            | Rallar Data                                                               | pending     |
| Room-target receive filter                        | shared helper if one exists                                               | pending     |

## Bug theory register

| Id | Theory (static)                                                                                                                                          | Status                                                                                    | Evidence required before a change                                                    |
| -- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| B1 | `drawing.refresh(sequence)` ignores its argument                                                                                                         | Dead parameter, not a behavior bug: every caller re-checks the sequence after the refresh | Type check flags it; delete the argument; existing journeys prove no behavior change |
| B2 | After a host change, a stroke started while a pending stroke is resent is refused as "Board full", because the host allows one reservation per principal | Unproven                                                                                  | A failing browser or runtime test reproducing the refusal                            |
| B3 | Control sends swallow every failure, so a degraded delivery is never surfaced                                                                            | Unproven consequence                                                                      | A test showing a user-visible stall that hello/pulse retry does not recover          |
| B4 | Seat credentials in `browserCredentialStore` are never removed when a room ends                                                                          | Unproven consequence                                                                      | A test showing a stale seat breaks a later join or leaks across rooms                |
| B5 | Dropworks and Grumpy Town compute the succession claim differently                                                                                       | Unproven                                                                                  | Characterization test driving both over one table of director views                  |

## Slices

Only the next two are concrete. Later outcomes stay outcome-shaped until evidence earns detail.

### Slice 1 (active): TypeScript foundation and the pure domain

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

### Slice 2 (next): board, rendering and solo play

- Convert the Three.js scene and pieces and the board input, viewport, drop button and drop
  simulation. Move solo play out of `main.js` into its own owner; `main` becomes the composition
  root that constructs dependencies before consumers.
- Proof: the solo browser journeys (challenge picker, draw and drop, full screen, surprise board)
  pass unchanged; build and typecheck pass.

### Later outcomes

- The workshop in TypeScript: admission, succession, transport, drafts, host authority and guest
  runtime as separate owners with typed protocol decoding and `Either` failures, reusing the shared
  owners the fit table settles. Bug theories B2 to B5 are resolved by evidence here.
- Tooling and CI closure: browser specs and Playwright config in TypeScript under
  `tests/playwright/dropworks`, the launcher in TypeScript, `allowJs` removed, the Dropworks build in
  `checks-games`, formatting, README links, the `CLAUDE.md` lane count.
