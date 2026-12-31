# Shared Architecture Notes

`packages/shared` owns the runtime-agnostic Rallar contracts and reusable
building blocks. It should be safe to use from browser, server, tests, and apps
without pulling in DOM, HTTP-server, Postgres, or app-specific runtime wiring.

## Current Public Surface

- `mod.ts` is the broad compatibility barrel for shared Rallar contracts,
  protocols, helpers, and runtime-neutral services.
- `api/` defines shared auth, client, group, state, director, overlay, and
  message contracts. Scoped group identity should flow through `GroupRef` when a
  caller can operate across more than one app/workspace.
- `api/group-director.ts` owns runtime-neutral director metadata parsing,
  heartbeat TTL validation, and appointment eligibility. Active owner/admin
  sessions can appoint; active members are eligible only when no owner/admin
  session and no existing director appointment session are active.
- `api/room-directors/` owns director succession: the stored record and
  command decoding, the server rule `changeRoomDirectorSuccession`, loss and
  recovery from presence, and `resolveRoomDirectorSuccessionCommand`, the pure
  choice of the one command a room seat may send now under that same rule. The
  policy an app configures before a room's first appointment, or none, is an
  explicit input. `room-director-lease.ts` owns the director's lease end as
  liveness: a renewal stores a later one without a room revision, so two
  snapshots at one revision can differ in it, and the later lease wins. A
  shorter one raises the revision, so across revisions the newer room wins.
- `api/room-guests/` owns guest-invitation contracts: the invitation and its
  verifier, guest access, temporary rooms, and `resolveRoomGuestRedemption`,
  the pure rule that retries a kept redemption only for the invitation it was
  made with. Where an app keeps the record and what it stores beside it stay
  app policy.
- `al-contracts/` and `alm/` define AL message shapes, QoS/admission policies,
  runtime stores, inbound/outbound message processing, multicast targeting, and
  WebSocket/RTC policy helpers. Outbound prepared sends can report `sent`,
  `no-targets`, or `not-ready` with retry timing so callers can reschedule
  instead of treating a warm transport as a terminal send failure.
- `queuebox/`, `services/`, `repository/`, `persistence/`, and `resilience/`
  provide runtime-neutral persistence, queue, retry, clock, and utility
  contracts used by browser and server packages.
- `ordered-tree/` owns the immutable ordered tree (`immutable-ordered-tree.ts`):
  a balanced tree over any item type in an order its caller supplies, whose
  update answers a new root and leaves every earlier root reading the tree as
  it was. The memory queue's work index keeps its key order and due order in it.
- `random/` owns the seeded generator (`createSeededRandom`) and the shuffle
  over a generator (`computeShuffledOrder`): one seed gives one sequence on
  every machine. The black-box runner's scenario workload, the ALM conformance
  lane's cell order, AR Eye Hunter's targets and Relic Hunters' procedural
  expedition blueprints draw from the generator; the lane's cell order and the
  blueprints' theme and relic names are the shuffle's users. Relic seeds the
  generator with an FNV-1a hash of its string seed.
- `crdt/` owns shared CRDT contracts, document health/recovery helpers, sync
  envelopes, backup/restore support, and retention/erasure primitives.
- `rallar-ai/` owns shared RallarAI contracts and deterministic helpers. Live
  browser/server provider implementations belong in consuming packages.
- `rallar-game/` and `rallar-motion/` own transport-neutral game authority,
  command, motion lane, and payload contracts consumed by shared-web and games.
- `webrtc/` owns shared WebRTC group, multicast, overlay, and signaling
  contracts that do not depend on browser APIs directly. The shared RTC
  connection service supports bounded initial connection-attempt budgets,
  `connect-exhausted` diagnostics, max-peer caps, and one required `peerAdmission`
  that decides inbound and outbound missing-peer creation; it tracks each peer's setup from the started
  attempt to its first established report, so an ensure names whether it
  started, found in flight, or found established, and lifecycle observers
  receive `onEstablished` once per setup. Browser wiring enables the budget by
  default and admits new peers only from the lifecycle-selected server layouts.

## Boundaries

- Do not add browser-only globals, Hono/API-v1 routes, Postgres adapters, or app
  configuration here.
- Do not depend on `graphology`; graph topology implementations live in
  `packages/shared-graph`.
- Prefer small exported functions, explicit options, `Readonly` types, and
  dependency injection for clocks, IDs, repositories, transports, random values,
  and side effects.
- Stateful objects are appropriate when they own lifecycle, caches,
  subscriptions, persistence, queue engines, or long-lived coordination.
- Public barrels should remain compatible unless an API removal is explicitly
  planned and tested.

## Reliability Truths

- Same `groupId` can exist in different application/workspace scopes. New
  shared protocols should preserve scoped identity with `GroupRef` rather than
  assuming a bare id is globally unique.
- AL multicast targets carry scoped `groupRef` for routing. Overlay and graph
  code should avoid bridging scoped topology through raw string ids.
- QueueBox and AL runtime stores are reusable primitives. They should stay
  deterministic and independently testable because browser and server packages
  compose them differently.
- CRDT health, backup/restore, quarantine, compaction, retention, and erasure
  helpers are package-level behavior, not app-only debug tooling.
- Game and motion helpers are reliability consumers of the realtime platform:
  idempotency, replay, lane freshness, authority resync, and disconnect handling
  belong in shared behavior tests.

## Validation

Common package-focused checks:

```bash
npx tsc -p packages/shared/tsconfig.json --noEmit
npx vitest run packages/tests/shared
```

For targeted changes, prefer the closest focused test file under
`packages/tests/shared/**` before running the broader package suite.
