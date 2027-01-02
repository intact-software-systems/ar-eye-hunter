# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Read first

`AGENTS.md` is the repo's canonical agent orientation and applies to Claude Code too — read it. It
owns the default-branch commit/push approval rules, the completion-gate policy, and the handoff
contract. This file adds Claude-Code-specific navigation on top of it; where the two overlap,
`AGENTS.md` wins.

Obtain explicit maintainer approval before adding, changing or removing any
environment variable, feature toggle, configuration setting or default.
This includes build, deployment and runtime settings. If the maintainer has
already requested the specific change, that request is sufficient. Otherwise,
describe the proposed change and its effect and wait for approval.

Detailed workflows live in `.agents/skills/**` (a repo-local skill tree, also packaged for Codex via
`.codex-plugin/plugin.json`). These are plain Markdown — read them directly:

| Skill                                                            | Read it when                                                                                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `rallar-code-writing`                                            | **Any** TypeScript change. Its `references/repo-code-style.md` is the authoritative code standard.                                    |
| `rallar-code-writing/references/convergent-service-writing.md`   | Any authoritative DB or realtime mutation.                                                                                            |
| `rallar-code-writing/references/typescript-type-organization.md` | Naming, aliasing, or organizing TypeScript types: APIs, DTOs, type aliases, namespaces, class-owned vocabulary, public type surfaces. |
| `rallar-testing/references/test-commands.md`                     | Choosing which tests to run for a change.                                                                                             |
| `rallar-platform`                                                | Package boundaries and public surfaces under `packages/**`.                                                                           |
| `rallar-realtime`                                                | Rooms, `GroupRef`/scoped identity, WS/RTC, presence, state sync, topology.                                                            |
| `rallar-games`                                                   | AR Eye Hunter, Relic Hunters, Rallar Game, Rallar Motion.                                                                             |
| `rallar-3d-assets`                                               | Blender authoring, game asset preparation, Asset Studio and runtime model integration.                                                |
| `building-rallar-apps`                                           | Greenfield apps and React/3D architecture.                                                                                            |
| `rallar-ai`                                                      | RallarAI providers, schemas, deterministic helpers.                                                                                   |
| `rallar-hetzner-ops`                                             | Hetzner distributed recipes, headless agents, fleet artifacts.                                                                        |
| `performance-analysis`                                           | Profiling and optimization work.                                                                                                      |
| `adaptive-plan-execution`                                        | Executing a written or multi-slice repository plan, and adapting it when evidence changes ownership, scope, or the current horizon.   |
| `organizing-repository-structure`                                | Adding, moving, splitting, consolidating, or reviewing repository files and folders.                                                  |
| `publishing-plan-progress`                                       | Publishing a branch, draft pull request, milestone, or final remote evidence. Plan execution belongs to `adaptive-plan-execution`.    |
| `validation`                                                     | Writing the session command catalog when a command failed, was skipped, or changed a decision, or when asked.                         |

Why the code is as it is lives in the decision record, `docs/decisions/` (`AGENTS.md`, "Start
Here"). A decision id the code cites, such as `D515`, is found with
`grep -rn '^### D515$' docs/decisions/`. A new decision is a file of its own (`docs/decisions/README.md`).

## Branch development: draft → ready → wait

Keep implementation and review-fix batches in a **draft PR**. Marking ready is the handoff that
starts broad release verification; it is not the end of the agent's work.

1. **Start in draft.** Work on a non-default branch and open a draft PR early (`gh pr create
   --draft`). Run focused behavioral tests and the affected package/app typecheck or build while
   developing. Push coherent batches; draft CI runs governance and workspace/test type checks.
2. **Prepare the handoff.** Finish implementation, affected validation, and review. Run
   `npm run pr:delivery -- status` before broad final validation. Repair an actual merge conflict
   first. `BEHIND` alone creates no work when the PR remains mergeable; do not rebase or merge
   `main` merely to follow base movement.
3. **Mark ready once.** Run `npm run pr:delivery -- ready` after the candidate is complete. This
   starts the broad gate and reports current state; the command does not wait for CI to finish.
4. **Stay and wait.** Monitor the new run with read-only status checks and bounded waits until the
   current revision's required `Branch Release Gate result` succeeds or a concrete blocker requires
   human input. Do not declare verification complete while checks are queued or running. Do not
   repeatedly invoke `ready` while waiting.
5. **Batch revisions in draft.** If code fixes are needed, run `gh pr ready <PR-number> --undo`
   before pushing the revision batch. Complete the fixes and focused validation, push, then run
   `npm run pr:delivery -- ready` once for that handoff and wait again. A push while still ready
   starts validation for the new revision, so intermediate ready pushes repeat expensive work.

### Interpreting red draft gates

For a draft PR, `Branch Release Gate result` deliberately fails with **“Release verification is
awaiting handoff”**. Broad suites are skipped, so these runs are short. This specific refusal is
expected: continue draft development rather than rerunning the full gate or marking unfinished
work ready to clear the red indicator. **Governance or Draft type checks failures are real failures
to inspect and resolve; do not dismiss all red jobs as draft behavior.**

After marking ready, the earlier draft refusal can remain visible while the new run queues.
Inspect the ready-triggered run before treating that old result as a regression. Only explicit
success for the current revision proves release verification; skipped checks and older successful
revisions do not.

Find the new run with `gh run list --branch <branch> --workflow branch-release-gate.yml`, then
inspect it with `gh run view <run-id>`. Match its revision and event to the current handoff.

Use `npm run pr:delivery -- status` to select the next action:

| Action                        | Next step                                                                                                                                                                                                      |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORK`                        | Continue in draft with focused validation; inspect any actual governance/typecheck failure.                                                                                                                    |
| `REPAIR_CONFLICT`             | Repair the real source conflict before broad validation. Merge `main`, do not rebase: if only documents conflicted, the earlier green run counts (TOOL7).                                                      |
| `WAIT_CI` / `WAIT_GITHUB`     | Keep monitoring with bounded waits; do not end with a completion claim.                                                                                                                                        |
| `REPAIR_CHECK`                | Diagnose the latest handoff run. Retry only failed jobs for a confirmed transient failure, an `alm-full` job only once its cause is written down (`publishing-plan-progress`); return to draft for code fixes. |
| `AWAIT_REVIEW_OR_ADMIN_MERGE` | Verification is complete; await native review or an authorized administrator merge.                                                                                                                            |
| `DONE`                        | Stop; do not create post-merge governance work.                                                                                                                                                                |

For the remaining terminal and approved auto-merge states, follow
`scripts/pull-request-delivery/README.md` and the `publishing-plan-progress` skill. Review and merge
authorization remain unchanged. After native approval, a separate `ready` call may arm auto-merge
as that skill describes; this is distinct from repeatedly calling it while CI runs.

## Runtime split

The repository is **TypeScript everywhere**: all production source, browser apps, servers, `packages/**`,
tests, and tooling are TypeScript, on both runtimes. JavaScript-family source (`.js`, `.mjs`, `.mts`) is
reserved for ecosystem-required entry points and configuration. Do not introduce another language
(Python, Java, etc.) without explicit approval.

This monorepo runs **two runtimes** and you must know which one owns the file you are editing:

- **Node + npm workspaces** — `packages/**`, browser apps (`apps/ar-eye-hunter-v1`,
  `apps/relic-hunters-v1`, `apps/rallar-black-box`, `apps/rallar-black-box-headless`). Vite + React;
  tested with Vitest and Playwright.
  Needs Node 26 or later: `.nvmrc` names the major, the root `package.json` `engines` field and every
  workflow step that sets up Node repeat it, and `packages/tests/repo/node-version-declaration.test.ts` fails
  when they disagree. Below 26 there is no native `Temporal` and tests that call `vi.useFakeTimers()`
  fail with `Cannot redefine property: Now`, so each Vitest configuration that loads the test setup stops
  there with `This repository needs Node >=26 (.nvmrc), running v<version>` (TOOL1). npm only warns at install.
- **Bun** — `apps/api-v1`, `apps/rallar-black-box-control-server`, `apps/relic-hunter-server-v1`,
  `apps/ar-eye-hunter-server-v1`, and the `packages/shared-test/black-box-runner` `.mts` entry
  points. Tested with `bun test`; typechecked with `bunx tsc -p tsconfig.json --noEmit`.

Both runtimes are formatted by **dprint** (`dprint.json`) and nothing else. Suppress with
`// dprint-ignore`.

Both runtimes share the same `packages/**` source via path aliases: `@shared/*`, `@shared-web/*`,
`@shared-server/*`, `@shared-graph/*`, `@shared-test/*`, `@relic-hunters/*` — declared in the root
`tsconfig.json`, `vitest.config.ts` resolve.alias, and each app's `tsconfig.json`. Adding a new
alias means updating all of them.

## Commands

Formatting (dprint owns every tree; see "Runtime split"):

```sh
npm run format          # dprint fmt
npm run format:check    # dprint check
npm run format:changed  # dprint fmt, uncommitted files only
npm run check:changed-format   # files changed since the merge base with origin/main; a Governance Gate phase
npm run check:changed-format -- --fix   # format exactly the files that check fails on
```

`dprint` shells out to `shfmt` for `*.sh` and `*.bash`. Without it on `PATH`, these commands fail
on such a file with `Cannot start formatter process`, so any CI job running them needs a `shfmt` setup step.
`check:changed-format` fails on a file that is new, or was formatted at the merge base, and is not formatted
now; `-- --fix` formats exactly those files. The merge base's versions are judged by the merge base's own
`dprint.json`. A file that was already unformatted is only listed (TOOL4). It runs on draft and ready pull
requests, never on the main-push deploy.

Broad local suite, selected when change risk or investigation requires it; not a per-commit
requirement. Ordinary iteration uses focused tests, with broad release verification at handoff:

```sh
npm run test:ci      # test:unit + test:bun + test:e2e + test:full-stack:memory
```

Suite-wide commands (choose by affected surface; this is not a checklist to run on every commit):

```sh
npm run test:unit    # vitest, all projects: unit (test:unit:main) + tooling (test:unit:tooling) + docs (test:unit:docs)
npm run test:bun     # bun test in the Bun server apps + shared-test files
npm run test:e2e     # Playwright: rallar-black-box app-local
npm run test:full-stack  # Playwright full-stack against in-memory API
npm run typecheck    # tsc project refs + per-workspace typecheck
npm run build        # all workspaces
```

Single test:

```sh
npx vitest run packages/tests/shared-web/rallar-data.test.ts
npx vitest run packages/tests/shared-server -t 'partial name'
cd apps/api-v1 && bun test test/group-state/group-state-read-routes.test.ts
npx playwright test --config apps/rallar-black-box/playwright.config.ts -g 'spec name'
```

Note: Vitest has **two** roots, both in `vitest.config.ts`'s `include`. Almost every test lives in
`packages/tests/**`, mirroring the package/app it covers (`packages/tests/shared-web/`,
`packages/tests/api-v1/`, `packages/tests/repo/`, …) — not beside the source. The exception is
`packages/shared-rtc-bench/tests/**`, which owns the RTC benchmark workloads. A sweep scoped to
`packages/tests/` alone is **not** the suite `test:unit` runs; pass both paths or run `test:unit`.
Bun app tests live in `apps/<app>/test/**`.

Per-package type check / build:

```sh
npx tsc -p packages/shared/tsconfig.json --noEmit
cd apps/api-v1 && bunx tsc -p tsconfig.json --noEmit
npm --workspace @ar-eye-hunter/shared-web run check:browser-bundles
```

Dev servers:

```sh
npm run dev:rallar:all       # api-v1 + control server + black-box SPA on :5176
npm run dev:rallar:servers   # api-v1 + control server only
npm run dev:api-v1
npm run dev:ar-eye-hunter-v1
npm run dev:relic-hunters-v1
```

Postgres-backed work (Docker):

```sh
npm run db:test:up      # docker compose postgres + prisma migrate deploy
npm run test:integration:postgres
npm run test:integration:rallar
npm run db:down
```

Black-box API testing (see "REST changes" below):

```sh
npm run test:api-v1:black-box:memory    # fast local
npm run test:api-v1:black-box:postgres  # when Postgres is up
npm run test:api-v1:black-box:postgres:medium-scale  # convergence gate for mutation-path changes
```

Style and governance checkers (warning-only by default):

```sh
npm run check:repo-style
npm run check:repo-style:changed -- origin/main HEAD   # what branch CI enforces
npm run check:direct-writes     # blocking: source against docs/app-inbox-direct-write-registry.md
npm run test:repo-governance    # after touching skills, plugin metadata, or examples
```

`npm run test:e2e` / `test:full-stack` bind loopback ports; in sandboxes that block that they fail
with `listen EPERM` even when the code is healthy.

## Architecture

`packages/**` is the reusable product surface; `apps/**` are consumers. Preserve existing public
exports and app import paths unless the task explicitly asks for a breaking change. Read the
package's current README and linked docs before changing its public surface; historical plans and
deleted architecture notes are not current authority.

- **`packages/shared`** — runtime-agnostic contracts and primitives. Safe from browser, server,
  tests, and apps: no DOM, no HTTP server, no Postgres, no `graphology`. Owns `api/` HTTP DTOs,
  `al-contracts/` + `alm/` (AL message shapes, QoS, multicast targeting), `queuebox/`,
  `resilience/` (including `Either`), `crdt/`, `rtc/` + `webrtc/`, `rallar-game/`, `rallar-motion/`.
- **`packages/shared-web`** — browser side. `browser/rallar.ts` is the canonical browser object;
  the implementation lives in feature-owned controllers under `browser/`, composed by
  `browser/composition/browser-runtime-composition.ts`. Narrow entry points
  (`rallar-core.ts`, `rallar-realtime.ts`, `rallar-data.ts`, `rallar-crdt.ts`,
  `rallar-media-calls.ts`) are preferred for new app code. Controllers must not import the
  aggregate entry point or the composer; dependencies point inward.
- **`packages/shared-server`** — reusable server domain code, independent of any one HTTP app.
  `rallar-server/` owns final application assembly; `rallar-system/` contains feature-owned
  AppInbox, client/group/auth/CRDT, topology, RTC-RTT, state-sync, WebSocket, presence, and admin
  behavior. Concrete PostgreSQL adapters live beside the feature that owns their row shape;
  `postgres/` retains only the shared SQL port and transaction helper. Start at
  `packages/shared-server/README.md` and its two linked runtime/persistence documents.
- **`packages/shared-graph`** — the only place `graphology` belongs. Topology generation, Vivaldi
  RTT helpers, graph CRDT.
- **`packages/shared-test`** — `black-box-runner/` (provider-neutral JSON recipe runner: HTTP, WS,
  RTC, ASSERT, SET, PARALLEL, SERVER steps) and `rallar-bb-test/` (browser/control-agent recipe runtime).
  It owns the black-box control protocol, distributed-run artifact contracts, and artifact analysis;
  `apps/rallar-black-box` only consumes them for UI/operator flows.
- **`apps/api-v1`** — the generic Rallar Server shell (Bun + Hono + Prisma/Postgres). Owns auth,
  rooms, presence, WS topics, RTC signaling/topology, CRDT, app data, route mounting, OpenAPI
  (`resources/api-v1-openapi.yaml`). It must not become a concrete game server.

### The mutation doctrine

**AppInbox is mandatory for every incoming database mutation** — HTTP and WS, including
client/group/topology, auth/session/ticket, CRDT append/admin, and mutating admin paths. There is no
direct-mutation fallback. The only other path is the transport admission path: an ALM transport
store that `docs/app-inbox-direct-write-registry.md` holds as `approved`, under the requirements of
"The transport admission path" in the canonical service reference.

**A database write on an incoming path outside AppInbox is never implied.** A plan, decision
record, question, or pull request that adds, moves, or widens one says "This writes outside
AppInbox", names the rule above as the one it departs from, lists the rows written and the path
that writes them, states what AppInbox would cost instead or "not measured", and records the
question put to the maintainer word for word with every option and the answer. Code for the write
follows only after the maintainer has answered that question by approving the write. "As an
existing store already does" is never a reason and never an approval. The canonical service
reference owns the detail. `npm run check:direct-writes`, a governance-gate phase, fails on a
direct write that `docs/app-inbox-direct-write-registry.md` does not record; an entry there is a
record that the write exists, not an approval. The check sees only the write surfaces it computes
(`scripts/direct-write-check/README.md` lists what it misses), so a passing check is not evidence
that a change writes nothing outside AppInbox.

```text
HTTP/WS mutation -> APP_INBOX -> read -> compute -> validate
  -> AppInbox transaction -> service.write(transaction, computed)
       -> state/event/receipt + APP_OUTBOX/WS_OUTBOX + result   (one transaction)
  -> commit -> resolve WS audience -> wake/poll workers
```

`read` loads the decision surface _outside_ the write transaction. Only `compute` and `validate` are
pure. `write(transaction, computed)` receives the transaction and never opens, commits, replaces, or
retries one; its conditional guard comes first. Conflicts are typed values, not exceptions — a
conflict rolls back and AppInbox starts a fresh attempt with fresh authorization and policy checks.
One transaction carries one command. The exception is joins (D1528): players who join one room
together are let in up to 16 at a time, and each has its own answer.
The authoritative details (retry schedule, compare-and-set semantics, locking boundaries,
verification matrix) live in `convergent-service-writing.md`; the specialist skills only carry
domain deltas.

### Naming and terminology

- `room` is the product/browser term; `group-state` is the authoritative API/server term. Translate
  only in `room-group-state-translation.ts`. `GroupRef` and `roomRef` are fixed protocol identities.
- Use `GroupRef`/`roomRef` whenever application/workspace scope matters — the same `groupId` can
  exist in different scopes, so a bare id is not globally unique.
- Rallar Data = browser-local latest-value state, not live match truth. Rallar CRDT = collaborative
  authored documents, not competitive match authority. Rallar Motion = presentation smoothing, not
  simulation authority. RallarAI output is proposal data until domain code validates and accepts it.
- For room-scoped app traffic prefer `rallar.realtime.room<T>(...)` / `rallar.messages.room<T>(...)`
  over hand-wiring RTC readiness and sends.

## Code standard essentials

The authority is `.agents/skills/rallar-code-writing/references/repo-code-style.md`. Read it before
writing TypeScript. The governing principle: **code is written first for human developers** — within
correctness, safety, security, compatibility, and performance constraints, prefer the shape whose
ownership, dataflow, decisions, side effects, failures, and call paths a human can follow most
directly. A mechanically compliant change that is harder to read is not a success.

Highest-frequency rules:

- **Canonical verbs**, used consistently: `toXxx` (pure translation), `computeXxx` (pure
  calculation), `validateXxx` (pure, returns _all_ issues, never throws), `readXxx`/`writeXxx`
  (crosses an observable boundary), `getXxx`/`setXxx` (in-memory only), `createXxx` (from explicit
  full input), `createDefaultXxx` (composition root), `resolveXxx` (pure selection),
  `initXxx`/`startXxx`/`stopXxx`. Banned: `handle`, `process`, `execute`, `perform`, `util`,
  `helper`, `data`, and abbreviations like `svc`, `mgr`, `cfg`, `ctx`, `req`, `res`.
- **No role folders** — no repo- or package-wide `types/`, `interfaces/`, `helpers/`, `utils/`,
  `factories/`, `translators/`. Organize by owned feature; a private one-use contract stays beside
  its behavior. `mod.ts` is a package compatibility boundary; don't add nested barrels.
- **Sizes**: file density is governed by cognitive load — warn ≥50, required review ≥110, ≥330
  needs a registered exception in `docs/repo-code-style-exceptions.md`; ≥12 runtime value exports
  prompts the same split review; physical length is only a 1,200-line navigation backstop after
  the data-literal discount. Functions ≤40 lines (>60 needs an exception); route handlers ≤30
  lines and cyclomatic complexity ≤8. Split route modules as `*-read.ts`, `*-write.ts`,
  `*-admin.ts`, `*-errors.ts`.
- **Expected failure is a value, not an exception.** Use `Either` from
  `packages/shared/resilience/Either.ts` (`Either.ofLeft` / `Either.ofRight`). Do not throw for
  validation, policy, not-found, conflict, or capacity. `assertXxx` is reserved for programmer
  invariants.
- **Required fields by default** in domain, command, persisted, event, and response contracts. An
  optional field is valid only when absence has distinct domain meaning. Sparse external input gets
  its own contract, normalized at the boundary. Contractual HTTP defaults belong in
  `api-v1-openapi.yaml` and must be reapplied by the boundary decoder.
- **Visible construction.** No definite-assignment assertions, setter injection, service locators,
  forward-captured callbacks, or test-only wiring paths. Construct dependencies before consumers;
  one required input contract plus a separate `createDefaultXxx` composition root.
- **At most three positional parameters**; at four, use one named input interface. Use `interface`
  for object contracts and `type` for unions/mapped/tuple/function types. No `I` prefix.
- **One canonical name per type.** Never add a `type` alias, import rename, or re-export that merely
  renames an existing named type; keep qualification like `CreateAccounts.Input`. Class-owned
  vocabulary may use a type-only same-name namespace immediately before the class (erasable type
  declarations only — no runtime members, no new enums).
- **Filenames are kebab-case** and match the primary export (including React components). No
  `utils.ts`/`types.ts`/`middleware.ts` without a feature noun.
- **Decisions stay high in the call stack** — a policy or default decision four helper calls below
  the boundary is a strong smell.
- Comments only for a non-obvious invariant, external constraint, or deliberate tradeoff. No
  narration comments on generated code.

## Validation expectations

- Run focused tests for the touched package/app first, then widen by blast radius.
- **REST changes**: add or adjust black-box recipes in `packages/shared-test/black-box-runner` in
  the same change, and run the focused black-box command when the services are available.
- **shared-web public surface changes**: include public API snapshots and browser bundle-boundary
  checks (`shared-web-public-api-snapshots.test.ts`, `shared-web-browser-bundle-boundaries.test.ts`,
  `check:browser-bundles`).
- **api-v1 mutation-path / concurrency changes**: run `test:api-v1:black-box:postgres:medium-scale`.
  Never weaken its constants, operation matrix, or assertions to make a change pass.
- **Skills, plugin metadata, examples, or root app-path config**: run `npm run test:repo-governance`.
- Use `adaptive-plan-execution` for affected validation scope and `rallar-testing` for commands.
  Require **Branch Release Gate** for affected pull requests. Require **Run Hetzner Supported
  Distributed Manifests** only when classified distributed risk or acceptance selects it.
- Follow the draft → ready → wait loop above and `publishing-plan-progress` for completion.
  Remove a completed written plan and its current-work index entries in the pull request before
  marking ready. Stay with the current handoff run until verification succeeds or a concrete blocker
  requires human input. When GitHub reports the pull request merged, stop.
- Write the command catalog only as the AI Handoff Contract in `AGENTS.md` describes.

## Git

`AGENTS.md` requires explicit, per-operation human approval before **any** commit to or push of
`main` — including amend, merge, revert, cherry-pick, rebase, and squash. Commit approval and push
approval are separate. Read the exact disclosure requirements in `AGENTS.md` before asking.
The one exception is the merge of a green, settled pull request through GitHub by a session the
maintainer has given that go-ahead; `AGENTS.md` defines its conditions.

Branch CI (`branch-release-gate.yml` → `release-gate.yml` and `games-release-gate.yml`) runs on pull
requests (`opened`, `synchronize`, `reopened`, `ready_for_review`, `converted_to_draft`, `labeled`,
`unlabeled`), not on bare branch pushes. Draft runs admit governance and type checks plus the
intentional awaiting-handoff refusal. Ready runs admit broad suites under the existing validation
selection policy; converting back to draft cancels superseded broad work. The main-push deploy
calls only `release-gate.yml`. A push to `main` that changes the API's code rolls the live API out, also
without a selected manifest (D1441). An earlier green run of the same pull request counts for a ready head
when the run's evidence names every lane that head selects (TOOL9), and its build-affecting
files are unchanged, or are exactly what Git's own merge with `main` gives, so that a person resolved nothing but documents (TOOL7). Then only the Governance Gate, the
documentation tests and `typecheck` run. For a broad ready run, the platform gate's blocking lanes run in
parallel:

| Lane                   | Runs                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks`               | changed style and coupling (PR only), test reachability, `typecheck`, `rallar` build, Bun checks (shared-test, api-v1, control-server)                                                                                                                                                                                                                                  |
| `unit`                 | `test:unit:main` (Vitest project `unit`)                                                                                                                                                                                                                                                                                                                                |
| `unit-tooling`         | `test:unit:tooling` (Vitest project `tooling`)                                                                                                                                                                                                                                                                                                                          |
| `bun`                  | `test:bun:platform` (api-v1 + control-server + shared-test)                                                                                                                                                                                                                                                                                                             |
| `e2e-app`              | `test:rallar`, `test:full-stack:memory`                                                                                                                                                                                                                                                                                                                                 |
| `e2e-recipe-console`   | `test:rallar:recipe-console`, as two Playwright shards (`--shard=1/2`, `2/2`)                                                                                                                                                                                                                                                                                           |
| `black-box`            | API-v1 black-box recipes on Postgres: the standard profile as two balanced shards, plus the cluster profile, each on its own runner with all three servers                                                                                                                                                                                                              |
| `e2e-live-recipes`     | `test:rallar:full-stack:postgres:distributed` on a Postgres API, one worker and no retries, then a check that every listed live case ran                                                                                                                                                                                                                                |
| `postgres-integration` | migrations, Postgres integration, three native Bun tests on PostgreSQL (tournament fanout, query planning, suspended transaction), presence expiry last                                                                                                                                                                                                                 |
| `postgres-proofs`      | migrations, eleven API-v1 proofs in this order (topology replay, view push, ordering, room deadlines, seat deadline, room lobbies, room events, group delta, auth logout, RTC signals, the short session ownership scenarios) with the first-time guest vacancy proof after room events, Postgres full-stack smoke with the ALM lane's fast cell on three API processes |
| `alm-smoke`            | `test:rallar:full-stack:memory:alm`: the ALM conformance lane's `smoke` scope on the in-memory API, one runner per carrier                                                                                                                                                                                                                                              |
| `alm-full`             | `test:rallar:full-stack:postgres:alm`: the ALM lane's `full` scope over every carrier on the PostgreSQL API, two runners each, split by family; only on a pull request whose lane selection names it, never on the deploy path                                                                                                                                          |

A broad ready run starts only the lanes the pull request can change (TOOL9). `branch-release-gate.yml`'s
`lane-selection` job looks up each path changed since the merge base with `main`, never with the pull
request's own base branch, in the one table `scripts/lane-selection/lanes-by-changed-path.ts`, and passes the
union to both gates. Markdown that is not build-affecting adds no lane. A path without a row runs every
lane, `checks`, `unit-tooling` and `docs` always run, and a skipped lane that was not selected counts as success. When the selection fails, no lane runs and
`Branch Release Gate result` fails. When a test says that a lane reads a file whose row leaves the lane out, add the
lane to that row (`scripts/lane-selection/README.md`). Where an earlier green run counts instead, no lane waits for the
selection, and its failure does not matter.

The games (`ar-eye-hunter-v1` and `relic-hunters-v1` with their Bun servers, `dropworks`, `grumpy-town`,
`rallar-table` and `fjordfall`)
validate in `games-release-gate.yml`: required for broad ready-PR validation when the selection names one of
its lanes, skipped in draft, and never run on the deploy path. A change of API-v1's source selects Fjordfall's lanes and no other game's.
Its lanes run in parallel:

| Lane                    | Runs                                                                                                                                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks-games`          | game app builds and game Bun server checks                                                                                                                                                                                       |
| `bun-games`             | `test:bun:games` (relic-hunter-server-v1 + ar-eye-hunter-server-v1)                                                                                                                                                              |
| `fjordfall-smoke`       | the Fjordfall smoke set on desktop, tablet and phone, as four Playwright shards                                                                                                                                                  |
| `fjordfall-multiplayer` | Fjordfall type check and multiplayer browser tests                                                                                                                                                                               |
| `e2e-rallar-table`      | the browser tests of Rallar Table in four parts, two of them for the game night tests                                                                                                                                            |
| `e2e-game-rooms`        | the nine game-room browser lanes: `dropworks`, `ar-eye`, `relic`, `relic-continuity`, `move-together`, `matchmaking`, `ar-eye-tournaments`, `relic-tournaments`, `grumpy-town` (six shared-round files; two more, observed only) |

`npm run check:test-reachability` fails when a tracked test file is run by no CI workflow and is not
owned by an entry (owner, command, reason) in `tests/manual-suites.json`.

One more lane of `release-gate.yml`, `docs`, runs `test:unit:docs` (Vitest project `docs`): the tests of what the
documents say. It also runs beside an earlier green run that still counts.

Together `unit`, `unit-tooling`, `docs`, `bun`, `bun-games`, `e2e-app` and `e2e-recipe-console` run exactly
what `npm run test:ci` runs;
`packages/tests/repo/release-gate-lanes.test.ts` (and its `games-release-gate-lanes.test.ts` sibling)
fails if a lane drops a suite or a Vitest project.

The ALM conformance lane's `full` scope is required over all three carriers (`ws`, `rtc`,
`rtc-with-ws-fallback`) on a pull request that can change the lane: when the selection names `alm-full`, the
lane runs every carrier's full scope at the pull request's head, so `Branch Release Gate result` waits for
it. The lane runs on pull requests only, so no deployment waits for it. On `main` the full scope is an observation:
`alm-conformance-observation.yml` runs the same six legs on the PostgreSQL API at the event's own
commit, and nothing waits for it. That workflow starts itself on every `main` push except one that
changes only `performance-observations/**`, and on dispatch on any branch, never on a pull request.
It has one more job, `alm-replan-exposure` (`ALM re-plan exposure (rtc, three-agent)`), which
runs the `three-agent` family over `rtc` again with the API at the server's default RTT re-plan age
of 15 s, where the lane's own scripts start it at 120 s; nothing waits for it, the lane ledger counts
it nowhere, and its log is read for two things only: a layout change named under a relayed gap cell's
hold, and a failed track step.
A pull request runs Fjordfall's smoke set in `apps/fjordfall/smoke.config.ts`, and only when the selection names it.
`fjordfall-browser-observation.yml` runs the full suite nightly on `main` and on dispatch, and nothing waits for it (TOOL5).
The IDE navigation report (`npm run check:repo-style:navigation-details`, which always exits 0) runs the
same way in `navigation-report-observation.yml`, started beside the gate by
`branch-release-gate.yml` and by `deploy.yml` on a `main` push.
`alm-severe-environment-observation.yml` runs the ALM severe-environment profile and publishes its summary; it
starts on dispatch only, and nothing waits for it (`packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md`,
"The severe-environment run on GitHub").

`wire-budget-observation.yml` checks the accepted wire budgets (`npm run perf:wire:budgets`) once a day on `main` and on
dispatch. It turns red unless every budget is within, and nothing waits for it (`scripts/platform/perf/README.md`,
"The wire budgets").

`fifty-players.yml` plays the four games with many players at once, divided over runners
(`tests/playwright/fifty-players/README.md`). It starts on dispatch only, and nothing waits for it. A live run needs the
maintainer's approval of that one run.

The two changed-range checks — `check-changed-repo-style.mjs` and `check-test-structure-coupling.mjs
--changed` — run only when `release-gate.yml` receives a non-empty `changed_repo_style_base`. The
main-push deploy path already omits it. On a pull request, the `skip-changed-gates` label passes the
empty base instead. A repository-wide reformat re-keys every changed-scope finding at once and is
the only thing that earns the label; nothing else in `release-gate.yml` is skipped. The label does not
reach `check:changed-format`, and a full reformat does not need it to: its files end up formatted.

Formatting-only commits belong in `.git-blame-ignore-revs`. GitHub honours it automatically; locally
run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once per clone.
