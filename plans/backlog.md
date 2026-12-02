# Future outcomes

These outcomes are not current product behavior. When one of them starts, the
pull request is the delivery record. This file is not an implementation plan
and it has no status list.

- Move repository-process tools under `scripts/repo/`, and move
  `scripts/deploy/` plus `scripts/transaction-write-check/` under
  `scripts/platform/`. The earlier slices already created
  `scripts/platform/perf/`, `apps/api-v1/scripts/perf/`,
  `apps/rallar-black-box/scripts/`, and `scripts/hosted-rallar/`.
- CRDT document encryption still needs deployment key custody, rotation
  automation, revocation UX, and access-loss recovery. The current boundary is
  `docs/rallar-crdt-production-hardening-runbook.md`. Rich-text editing is a
  separate product decision; ordered-list sequence CRDTs already exist, and
  rich text is not modeled as map or register state.
- One group-formation acceptance scenario remains unpinned in
  `docs/rallar-group-formation-architecture.md`: `pacing-sweep`, which needs a
  headless parallelism sweep over `maxConcurrentEdgeSetups`.
- Four shared-mechanism consolidations the V1c audit ranked (D278) and the
  V1c closure recorded, not selected (D420, D421 and D423–D426; the V1c step 2 proposal is in git history):
  the AL checkpoint writer and the reconnect hydrator keep their own trailing
  flush timers beside `ThrottledFlush`; about 11 serialized promise chains have
  no shared primitive; and, counted on `9f6b214a6` over non-test source under
  `packages` and `apps`, 31 lines still count UTF-8 bytes with
  `.encode(…).length` or `.byteLength` beside `computeUtf8ByteLength`
  (`packages/shared/encoding`), none of them in the folders S9-i swept (the
  ALM, AL contracts, websocket, services, queue pub/sub and browser messages
  folders, where the publication and receipt proofs keep encoders because they
  sign the bytes); the nearest are the snapshot pages in
  `packages/shared/api/state-snapshot-page.ts`;
  and 27 raw `setInterval` calls remain beside `startRepeating`'s 17 call
  lines. The queuebox-level sibling-row claim (presence summary only) and
  the control server's sliced JSON writer have no second consumer yet. Each
  primitive lands in `packages/shared` with its own tests when a slice selects
  it; the checkpoint writer's move keeps its lag and health states.
- Three V1c server items not selected at the closure (D427, D428, D431): an
  incremental presence summary (each claimed page still reads the group's
  members, sessions and admissions, once per page since #691; no measurement
  isolates its share), per-attempt counters for the AppInbox handler's read
  phase (needs async-local context, which needs a ruling, or a counter-scoped
  handle through every handler's read port), and an incremental control
  snapshot flush (whole snapshot per flush interval; harness cost).
- A dynamic reservation hold for the AppInbox NEW lane (ruling R3, D414): an
  additive-increase, step-decrease algorithm like the deleted `RateAdjuster`,
  driven by the conflict ratio, the executor wait or the queue age rather than
  attempt failure, bounding `newLaneHeldRows` between a floor and
  `MAX_NEW_LANE_HELD_ROWS` (64). It is adopted only behind an A-B-B-A benefit
  gate at equal durable work, as the four-arm comparison required of the
  adaptive RETRY quota that D262 falsified.
- Hosted formation time at 50 agents, paused by the maintainer's ruling that
  hosted results are guidance, not reproducible facts (D434): Issue #693 keeps
  the formation tails' evidence and the one same-hour interleaved measurement
  that would attribute the 8–14 s whole-API stall during each 50-request
  sign-in burst. The formation tail's other open items wait with it: the
  physical commit → browser ≤ 2 s target, the shared tick's status reads, the
  claimed-join idle, the API thread's busy share, the medium-scale APP_OUTBOX
  drain and the deferrals D410 lists.
- Normalise thrown values at the three caught-value boundaries recorded as
  reviewed in the Release 7 closure (`packages/shared/cache/Command.ts`,
  `packages/shared/cache/PullPushCommand.ts`, `apps/api-v1/src/routes/ice-route.ts`'s
  error mapper) with `toError`, type the callbacks as `Error`, and delete those
  three `unknown` dispositions. Callers then receive wrapped errors for non-`Error`
  throws, which is why the closure did not change it.
- The topology and configuration commands read the group's whole roster and every session (`read-topology-config-mutation.ts` → `read-group-state-authority.ts`; 201 rows per call in the state-write bench's hot workload, identical before V1c): narrow the read to the decision surface.
- The coalesced completion poll reads every waiting command's status row each tick; a terminal-status filter would cut the rows at the cost of the non-terminal telemetry the wait does not need.
- ALM harness evidence carried from PR #731 (D461): one shape per
  `rallar.browser.ws.message` topic, since the `ws.send` subscription path
  records a bare `data: message.payload` while `messages.received` decodes the
  identities (`black-box-rallar-ws-send-controller.ts`,
  `black-box-rallar-connection-subscriptions.ts`); a bounded, named `reason`
  field on control-run event evidence rows instead of free-text `data.reason`;
  and the RTC send results (`black-box-rallar-rtc-send-controller.ts`), which
  still echo `sent` outside the payload-free diagnostics class.
- The api-v1 formation-large and medium-scale gates
  (`.github/workflows/api-v1-formation-gate.yml`,
  `api-v1-medium-scale-gate.yml`) wait 30 s for the managed API's startup
  marker (`packages/shared-test/black-box-runner/managed-api/api-v1-managed-api-readiness.mts`),
  which a cold Bun cache can outlast (#728).
- ALM persistence outcomes the QoS plan keeps outcome-shaped
  (`playground/alm/alm-qos-product-plan.md` §7.6): a durable owner hosted in a
  worker; a per-message persistence barrier; the Temporal polyfill leaving the
  browser bundle (an estimated 39.7 KiB brotli, D110); and the fence-snapshot
  fold (§7.3), which merges the D17 fence snapshot into the decision read.
- ALM schema mismatch: `openIndexedDbAdmissionStorage` refuses incompatible
  browser storage with `ALStorageSchemaMismatchError` and keeps the rows (D663),
  so nothing reclaims a store an older build left; a reclaim is unbuilt (roadmap
  F9, PC10).
- `packages/shared/alm/al-runtime-state-stores.ts` holds only snapshot
  interfaces and keeps its name (S9-i, D624): 26 importers and a `mod.ts` line
  would change for a name alone. Rename it for what it holds, with its
  importers, in a slice that touches them.
- `packages/shared/api/auth.ts` keeps one module-global session over Web
  Storage (S9-R2, D610). Replacing it with an injected session-store port, the
  browser Storage implementation in shared-web, is ruled its own slice for
  both games with no compatibility global (D642): 25 importers across both
  games and the black-box app read it.
- The black-box proofs keep three raw WebSocket clients, `ClusterProofSocket`,
  `ApiV1RtcTopologyProofSocket` and the inline `LogoutProofSocket` in
  `api-v1-auth-logout-cluster-proof.mts` (S9-R5, D613). Their waits differ,
  so one proof socket may be wider than a fold.
- Three copies stay beside the shared builders (S9-i, D622, D623):
  `black-box-runner/preflight/live-preflight.ts` keeps its API-base-path WS URL
  builder and its own `mutationPath`, and `rallar-bb-test/browser/browser-http-requests.ts`
  builds a ws-ticket request path by hand from an injected request id; the hosted
  `scripts/hosted-rallar/controller/authenticated-ws-smoke.ts` keeps its own WS
  URL builder because it runs on the controller VM without the repository's
  packages. The preflight and the runner copies fold once the preflight's
  `unknown` readers are decoders (touching the file re-reports its
  `boundary.unknown` findings in the changed-style gate) and the browser
  request id's grammar is confirmed. The recipe builders in `rallar-bb-test`
  (`conformance/alm/alm-conformance-session-commands.ts`,
  `conformance/alm/scenarios/server-ordered-entry.ts`,
  `conformance/alm/scenarios/topic-subscription/topic-subscription-commands.ts`,
  `fixtures/live-rtc-setup.ts`, `fixtures/create-view-push-recipe.ts`) write
  mutation request paths into recipe JSON, some with placeholders the
  runner resolves later, so the grammar cannot be asserted where they are built.
- The black-box harness keeps five "race a promise against an abort signal"
  copies (S9-i final review): `headless-worker-runtime.ts`,
  `rtc-connect-readiness-abort.ts`, `browser-command-cancellation.ts`,
  `api-v1-managed-api-readiness.mts` and
  `refresh-black-box-browser-room-state.ts`. One owner belongs in
  `packages/shared/resilience/timing/` beside `DeadlineAbortScope` and
  `sleepWithAbortReason`; the headless worker's poll wait, an injected sleep
  raced against its scope, folds with it.
- `packages/shared/api` holds 27 production files directly, past its
  directory-density finding, which is why `getOwnNumber` sits in
  `exact-object-decoding.ts` (D615) and `API_CREATE_WS_PATH` in
  `packages/shared/websocket/` (D622). A reviewed split of the folder by
  feature lets both move to their owners.
- 11 test files under `packages/tests/shared-web` import the composition
  module `browser-session-composition.ts` only for
  `createDefaultBrowserSessionQosInputs` (D620). A shared test fixture for the
  browser session defaults lets the leaf-module tests stop importing the
  composition root.
- Production builds its ALM runtimes with `new ALInboundMessageRuntime(` and
  `new ALOutboundMessageRuntime(`, while `createDefaultALInboundMessageRuntime`,
  `createDefaultALOutboundMessageRuntime` and
  `createDefaultInMemoryALInboundRuntimeStores` serve tests only (S9-i hygiene
  survey): converge production on them, or delete them.
- `validateALMessageInput` and `assertValidALMessageInput`
  (`packages/shared/al-contracts/al-validation.ts`) are public with no
  production caller: adopt or delete.
- The typed-channel validators
  (`packages/shared-web/browser/messages/validate-rallar-typed-channel-policy.ts`,
  `packages/shared-web/browser/messages/publication/validate-browser-live-send.ts`)
  are candidates for `packages/shared/al-contracts` once a second runtime
  validates a channel.
- ALM congestion beyond V1b: relay fanout reduction, rerouting around a backpressured
  peer, RTC unicast congestion, server-side WS backpressure and a rotating claim order.
- ALM topic-policy advertisement (carried from S1-ii, D482, S2-i and S3): a
  client learns a topic's effective fanout and participation before sending, so
  the WS server's `unsupported` refusal of a live publication on an `outbox`
  topic, and the participation a browser channel's `access` only mirrors today,
  become a synchronous decision at the send, and it replaces the RTC inference
  that a topic is granted when a channel declares it or the cached snapshot
  grants it (D517).
- The WS ingress's static read of proxy rules (S1-ii, D482):
  `computeRallarServerWsFanouts` reads their declared targets, so it under-refuses when a suppressing rule's
  `authorize` or `targets` would skip at runtime and over-refuses when a rule
  publishing to `outbox` would itself have skipped; neither is reachable today.
- The browser wrapper `BrowserPublicationStages.readLane` has no product
  consumer (only its unit test reads it); give it one, or delete it with a new
  witness for the one assertion that has none. It stays (S9-R3, D611):
  `browser-publication-stages.test.ts:149` reads the lane's policy and next
  opportunity, which no report carries, and is the only pin that the owner
  hands the stage the delivery's policy and the page clock. The core stage's
  `readLane` is read by the control server's reload fixture (S1-ii).
- A ruling on the publication stage's `superseded` settlement, which carries
  the replacement's `traceId` where the stage's other settlements carry the
  value's own (S1-ii, Task 2 review).
- The hosted timing of the paced ALM cells (S1-ii, D481): a receiver that
  resolves its count more than a cadence late goes red.
- Future ALM cells on `ws` with `ack: 'none'`: `transport-accepted` is not
  delivery, so a cell that closes its sender right after a send must hold one
  cadence (as `paced-capacity` does) or ask for a receipt; a harness-level
  guard (refuse a `close` within the hold after an unreceipted send) would
  make the hold unnecessary.
- Close the cancel-during-admission gap for every send (S1-ii, branch review
  M2): `writeCapturedMessage` consults the registry's lifecycle before
  `writeCarrierOutboxAdmission` and skips the admission of a send already
  terminal, so a cancel that lands while the carrier is admitting the value
  stops that admission instead of reading `cancelled` while the carrier sends.
- Run the publication stage's due lanes independently on one engine pass
  (S1-ii, branch review M3): `runDueOpportunities` awaits each due lane's
  `submit` in turn, so run the due lanes' submits concurrently or stop
  awaiting `submit` inside the opportunity, and one slow carrier admission no
  longer delays sibling lanes' boundaries.
- The control server's ALM reload fixture records a hop-ACK diagnostic for
  every rtc send, including `ack: 'none'` and live sends
  (`apps/rallar-black-box-control-server/test/support/alm-reload-ports.ts`,
  `deliver`); make it depend on the send's receipt mode (S1-ii, Task 8
  review N3).
- The same fixture carries no `stats.rallar.alm` / `readUsage().publication`
  projection; add it, from the real stage's `readReport`, when a hosted recipe
  reads it (S1-ii, Task 8 deviation 1).
- Confidentiality for granted topics over RTC (S3, D520): relays decode a
  granted publication's payload and keep a durable forwarded copy, so an
  encrypted publication needs key distribution, rotation and revocation bound
  to the grant; until then an application that needs subscriber-only bytes
  keeps the topic on `ws`.
- The measured granted RTC envelope (S3): sign and verify cost per frame and
  hop, and since Slice 8 per receipt control (a counted recipient's sign, the
  origin's verify; unmeasured: the 6f count (S8-ii) is 2 and 2 for a direct
  pair, 3, 0 and 3 through a counted relay, a count, not a cost; two honest
  extra forwards, each one more verify at the origin: a recipient that
  re-parents answers its new parent under a fresh proof, and a recipient
  answers a sibling sender with its own signed terminal ACK), relay depth
  and mixed WS/RTC under role churn, beside the refresh amplification of an
  unknown key: every receiver of a frame whose `keyId` its snapshot does not
  name runs one scoped snapshot read (`not-yet-in-sync: unknown-key`,
  collapsed only while one is in flight), the class `minSnapshotVersion`
  already has on ordinary room frames; measure it, or add a per-room refresh
  cooldown in `RtcGroupSnapshotRefresh`
  (`packages/shared-web/browser/state-read/rtc-group-snapshot-refresh.ts`).
- Publication keys for native hosts (S3, D513): only a browser session
  registers a key, so a native host signs no granted RTC publication.
- The terminal NACK's reach (S8-i, D590): a signed terminal NACK from one
  counted recipient still ends everyone's receipt; Slice 8 proves who said it,
  not that one recipient may speak for all. Narrowing it to its sender is a
  receipt-semantics change with its own pins.
- Unsigned unreceipted publications (S8-i, D590, D758): an ordinary RTC room
  send that asks no logical receipt (`ack: none`, `hop`, `subtree`) carries no
  publisher proof, so a room member can deliver content under another
  session's id to an application. It can no longer make a `receiver` or
  `leader` send read `acknowledged`. Two costs of that remain: a forged copy
  that took an ordered send's sequence makes the origin's copy end
  `receipt-exhausted`, and a relay that admitted a forged copy forwards
  nothing of the origin's, so its leaf is confirmed only over WS (D759). Next
  step, if wanted: sign every ordinary RTC room send, a classification
  change on the same wire shape.
- `toSafeAck` in
  `apps/rallar-black-box/scripts/to-safe-api-ws-receipt-observation.ts` is a
  hand-written ACK shape rule beside the codec's (S8-i). Since S9-i its status,
  storage-cause and verdict-reason lists read the shared tuples, so only the
  shape rule remains, which redacts where the codec throws. The script's
  `SOCKET_REJECTION_CODES` is still a local copy of the socket rejection codes.
- The Recipe Console's pixel baselines
  (`tests/playwright/rallar-black-box/recipe-console-concept-fidelity.spec.ts-snapshots`,
  eight `-chromium-darwin.png` files, last refreshed with #570) predate the
  "Room operations and recovery" block #771 added to the Advanced view. The
  pixel comparisons are skipped off macOS (the two
  `test.skip(process.platform !== 'darwin', …)` sites in
  `recipe-console-concept-fidelity.spec.ts`), so no gate runs them, and five
  fail on a macOS run of `npm run test:rallar:recipe-console` by 1–4 % of
  pixels against a 1 % limit. Refresh them on the controlled platform, or give
  the comparison a platform a gate runs.
- `npm run format:check` (`dprint check`) reports 25 unformatted files on
  `main`, among them `CLAUDE.md`, `apps/api-v1/src/middleware-resilience.ts`
  and `scripts/hosted-rallar/controller/rallar-controller-lock.sh`, and no
  workflow under `.github/workflows` runs it. Format them in a commit listed in
  `.git-blame-ignore-revs` and give the check a lane.
- A logically receipted RTC unicast that names no room (S8-i, D585) is refused
  `unsupported`, since no presence row can key its addressee; before Slice 8
  it was admitted. No product caller sends one; one that did degrades to WS
  under the fallback or is refused under `rtc` alone.
- A held send frozen before it was held (S8-i, D585) adopts its receipt keys
  at the dequeue that first sees its room, for each counted recipient the room
  keys; one the room does not key there is sent to, its control reads
  `unknown-key`, and its receipt runs to the retry or the fallback.
- The reason of a hop-end that arrives first (S8-i, D587): when a
  not-subscribed recipient's hop-end reaches its relay before its NACK, the
  relay forwards the hop-end and refuses the later NACK, so the origin records
  the recipient outside without the child's reason.
- A lost forwarded hop-end (S8-i, D587; pre-existing for the relay-authored
  NACK): a forwarded hop-end lost on the relay-to-origin hop while the relay's
  terminal ACK arrives leaves that recipient unconfirmed until the deadline.
- The flood of distinct forged statements at a relay (S8-ii, D600, D602): a
  child may send any number of distinct forged statements about a recipient,
  and each is stored, forwarded once and refused at the origin; each retried
  copy re-forwards up to its budget of them again, and the origin's verifier
  caches positive verdicts only, so a stored forgery costs one verify per
  retried copy that carries it.
  The relay keeps the last 256 child ACKs and the last 256 outside-audience
  NACKs per message, so enough later statements evict a recipient's true
  control and a retried copy no longer re-forwards it (its first forward had
  gone up); a retried copy's re-forward is cut to its 256-effect commit cap,
  own words first, so at a relay above the first one the cut is arbitrary
  among forwarded words; and a history flood can evict the control that
  recorded a recipient outside (a forged hop-end records it from the ACK
  history, where any 256 later child ACKs, honest ones included, evict it),
  after which no recorder is left, so the relay forwards the recipient's later
  controls and the origin judges them (D705): a stale one costs one more
  forward the origin refuses. The origin counts only what verifies.
  Relay-side verification, which S8ii-R1 declined, would close the rest at one
  verify per forwarded control per level.
- The dequeue settle's residual risk (S8-ii, D597): a dequeue can re-plan a
  message that was already sent (a reload between the dispatch commit and the
  queue row's completion), and a re-plan refused `unsupported` there now ends
  the handle `rejected`. The keyless freeze and the room limit cannot newly
  refuse one, since the audience and its keys freeze once; no concrete trigger
  was found for the other five `unsupported` producers.
- A same-statement dedupe at a relay still reads `unauthorized` (S8-ii): the
  origin's `control-admission` diagnostic reads `duplicate` for an honest
  repeat since the relay statement rules (D707, "Origin only"), but a relay's
  own refusal of a recipient's redundant own NACK after its own hop-end, as the
  same statement, is still its `rejected` verdict (the 303 rejected
  `not-subscribed` NACK rows of one full-scope RTC run all came from
  `granted-rtc-ordered-relay`'s probe loop), and the WS server's receipt
  record answers a repeated confirmation `repeated` and writes nothing, which
  the server's `ack-count` observation states as an ordinary count, with no
  `duplicate` label.
- The inbound work engine's idle busy poll (found while building the relay
  statement rules; on `main` at `d70f2f165`): an idle relay's two inbound
  rotation lanes report ready from rotation progress, not from a row, so its
  engine runs about 775 passes and 1 550 empty batches a second under real
  timers after one commit (`read-al-inbound-work-selection.ts`, `readyNow`
  with `continueScan`). Handed to its own session ("Fix the inbound work
  engine's idle busy poll", rows D735 to D739); the smallest fix found breaks
  16 tests that pin the one-page-per-round rotation.
- An `ack: 'none'` gap NACK a page cannot sign over `rtc` goes unsigned (D728):
  its own request to the origin is admitted, but a relay's forward of it is
  refused `missing-proof`, and a relayed one for a recipient the room no longer
  keys is refused `unknown-key`, so such a leaf behind a relay recovers only
  through resync or the track's expiry.
- `apps/api-v1/test/db/native-receiver-receipts.test.ts` ("automatic
  fourteen-receiver receipts complete through native API WebSockets after held
  ACK release") times out at 5 s, alone and under `bun test`, at `d70f2f165`
  and on every head of the relay statement rules; and
  `concurrent-session-native-admission.test.ts` runs close to its 5 s limit.
- `packages/tests/shared/alm/inbound-admission-diagnostics.test.ts` ("names the
  message an ingress committed and the drain that delivered it over
  indexeddb") failed once in four doubled-load `test:unit:main` runs and passes
  alone 3 of 3: a load flake.
- The sum of a role recipe's authored timeouts exceeds the lane's 180 s role
  deadline for 145 of 451 role recipes at `1021898da` (the four-role cells up
  to about 35 minutes) while they run in seconds; the deadline is a guard, and
  since S9-ii an overrun fails its own cell and its recipe is cancelled (D627,
  D628).
- `missing-recipient-retry` over `rtc` fails about one run in four, on `main`
  too (S9-ii): the first copy is refused `not-yet-in-sync` at both recipients
  and the honest retry lands inside the receiver's absence window. A page now
  states the revision its cache holds (`rallar.browser.group_state.applied`);
  the cell does not wait on it yet. A receipted warm-up cannot be placed in the
  hosted combined recipe without loosening
  `packages/tests/rallar-black-box/hetzner-alm-scenario-barriers.test.ts`.
  Waits on a ruling: a product in-sync readiness signal a recipe can wait on,
  or a general pre-start phase in the combiner
  (`apps/rallar-black-box/src/hetzner/hetzner-alm-manifest-entries.ts`). Four
  more cells survive the same refusal only by retry (`aggregated-receipt`,
  `unknown-ack-version`, `unsigned-ack-refused`, `granted-rtc-not-subscribed`).
- `repair-exhausted` over `rtc-with-ws-fallback` is not asserted (S9-ii, D630).
  What a handed-over send does while its WS copy is held too is now pinned
  (`handed-over-send-held-on-ws.test.ts`, D700): it writes no frame, keeps no
  receipt row (a read that bites on `local-outbox` only) and states no terminal
  fact, reads `submitted` to its 30 s
  deadline and `expired` after it, and sends nothing once the hold lifts late.
  The cell observes it for at most 10 s, so it still asserts `rtc` alone.
- A `ws` send the server leaves `not-admitted` (`storage-unavailable`) gets no
  frame from the server (S9-ii, D640). A receipted send with retries is
  written again by its first-hop wait (D677) and ends `failed`,
  `receipt-exhausted`, when its retries are spent, unless a resent copy is
  admitted; one with `ack: 'none'` or retry `none` is never resent. The client
  side, a server that answers nothing, is pinned by
  `al-outbound-first-hop-wait.test.ts`; the server's `not-admitted` half of the
  path is not tested. What a relay's refusal of a
  held send means was the held-send slice's, which is built (D696–D700): a send
  the server keeps and its room then refuses is answered with the refusal's
  NACK when the refusal sends one (D698).
- The WS server's `business-socket-decision` timing record omits the
  `not-admitted` reason (S9-ii; `recordSocketDecision` in
  `packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts`).
- `capacity-tracks`' receiver role observes nothing (S9-ii, D641): it exists
  only because every conformance scenario requires a receiver recipe and the
  sender's connect waits for one ready peer; a scenario shape without a
  receiver would remove it.
- The conformance catalog's `scenarioId === 'world-routing'` branch in
  `toScenarioTopicId` is a one-off the connect still depends on (S9-ii).
- Hosted manifest 18 carries `ordering-resync`'s changed RTC sender commands
  and has had no hosted run (S9-ii, D631): on its first run read the cost of
  the held seq 299 being retried for up to 30 s into the next cell.
- `receipted-relay-path`'s tree poll passed on its first iteration in every
  recorded run and no run recorded a pre-request health read, so the poll is
  not shown to ever wait (S9-ii, D634).
- `CLAUDE.md`'s lane table lists for `postgres-integration` neither the
  view-push and ordering proofs nor the group-delta and auth-logout cluster
  proofs (S9-ii, D636); the file is project instructions, the maintainer's to
  edit.
- Lane cells that share a room (under `RALLAR_BLACK_BOX_ALM_ROOMS=family`,
  every cell of every family except one whose definition declares
  `room: 'own'`, today only `subscription-ordered-reconnect`) inherit what
  earlier cells left in the room: a granted cell declares its own start
  grants and subscription rows, and a cell that reshapes the topology runs
  after every cell that keeps it (`resolveAlmLanePlan`, in a shared room), but
  no other room state is declared per cell. A selection
  (`RALLAR_BLACK_BOX_ALM_SKIP`, `_ONLY` or the smoke scope) changes what a cell
  inherits; `RALLAR_BLACK_BOX_ALM_ROOMS=cell` gives every family but
  same-context a room per cell. Waits on a ruling which other cells need a
  declared start state.
- The lane's fixed users keep principal-scoped server state across families and
  runs (the principal ordering track; the memberships of every earlier room)
  (S9-ii, D633). `server-ordered-entry` asserts relative to it; no other cell
  is audited for it.
- A full lane run issues about 160 room-create requests that the API refuses
  `group-already-exists` (S9-ii): every role of every cell ensures its room, and
  `alm-conformance-session-commands.ts` accepts the 409. Each costs one
  AppInbox row and one transaction on the room's exclusion key. Waits on one
  ensure per room per run.
- A hosted run given an explicit `room_id` keeps the room, its members and its
  grants across runs (S9-ii).
- The 27 `(window as any).__*` reads in
  `tests/playwright/rallar-black-box/tabbed-navigation.spec.ts` and the cast in
  `recipe-console-scale.spec.ts` (near line 323) are untyped page-global reads
  (S9-ii, D637); a typed page-global declaration would close them.
- `packages/shared-test/rallar-bb-test/scale-fixture.ts` types its artifact
  `files` as `DistributedRunArtifactFiles`, whose values may be `undefined`
  (S9-ii, D637), so `scaleUploads` in `recipe-console-scale.spec.ts` carries a
  guard for a row the fixture never leaves absent; removing it needs
  `Record<string, string>` there and a retyping of `ScaleArtifactRow`'s four
  builders, whose `unknown` row type is a pre-existing `boundary.unknown`
  finding.
- `assessAlmRelayedReceipt`
  (`packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-relayed-receipt.ts`)
  is selected by metadata but assumes a three-page path: two recipients
  confirmed through one hop (S9-ii, D634). A relayed cell of another shape
  needs the claim without the shape: every expected recipient confirmed through
  fewer hops than recipients.
- `tests/playwright/rallar-black-box/tabbed-navigation.spec.ts` decodes the
  control server's bulk enqueue body with a decoder of its own beside
  `decodeBulkCommandRequest`
  (`apps/rallar-black-box-control-server/src/routes/command-request-codec.ts`)
  (S9-ii, D637): the control protocol exports no body contract or decoder both
  could use; its owner is
  `packages/shared-test/rallar-bb-test/control-protocol.ts`.
- The reload pair's pin in
  `packages/tests/rallar-black-box/full-stack-reload-pair.test.ts` sorts by
  descending `agentId` to put the sender first (S9-ii); a sort by role would
  state the intent.
- The agent's `cleanupOwnedResources`
  (`packages/shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts`)
  has no overall bound (S9-ii, D628): a cleanup longer than the lane's 30 s
  grace makes the lane cancel a recipe that was already timing out, and the
  cell reads `cancelled` instead of `RALLAR_BLACK_BOX_RECIPE_TIMEOUT`.
- The browser's state-read diagnostics sink is a process-wide setter
  (`setBrowserStateReadDiagnosticsSink`,
  `packages/shared-web/browser/state-read/diagnostics.ts`) with last-writer-wins
  and an unconditional clear on close (lane signals), against the
  visible-construction rule. The correct shape is an install that returns a
  release clearing only its own sink, or the sink threaded through the
  runtime's diagnostics ports like `groupStateDiagnostics`; a shared-web
  public API change.
- A page that recovers a group's content at an unchanged causal revision (the
  re-read after the group cache lifetime lapses, seen at 75–76 s in a four-role
  cell) emits neither a `rallar.browser.state-read` event nor
  `rallar.browser.group_state.applied` (lane signals), so an artifact cannot
  attribute the recovery. Waits on naming the recovery path's read as a
  state-read operation.
- A retained inbound control's replay records no `admission-outcome` (lane
  signals): its ingress states `pending` / `pending-admission`, and
  `replayControl` (`packages/shared/alm/inbound/lane/al-inbound-store-lane.ts`)
  hands the acceptance on without stating one, so the control half of a
  retained admission never reaches a verdict a lane can read.
- `playground/alm/tools/lifecycle-latency.mjs` takes a message's first
  `admission-outcome` as its admission time (lane signals); for a retained
  message that is now the `pending`, not the verdict its replay states.
- `closeTwoAgentParticipants`
  (`tests/playwright/rallar-black-box/full-stack-helpers.ts`) calls
  `cleanupRallarPage` before `context.close()`, so a cleanup that never settles
  leaves the context open (S9-ii).
- The `-ordering-resync-sender` entry of `HELD_UNTIL_PAGE_ENDS_RECIPE_SUFFIXES`
  (`packages/tests/shared-test/alm-conformance-recipe-validation.test.ts`)
  also exempts the `ws` sender recipe and any future unreleased fault in the
  RTC sender (S9-ii, D631): the list's granularity is a recipe suffix.
- Ordered subscription history (the addendum's later outcome after Slice 4):
  a latest-state snapshot with a fenced live cursor, and an authorized replay
  of retained history; Slice 4 delivers live entry and omissions only (D526).
- A browser-lane reload witness for the restart proof (S4-ii, D537): the
  minted sequence's continuation across a reload is proven over the reopened
  IndexedDB store (`rtc-durable-owner-recovery.test.ts`), not by an
  `agent.reload` on the lane.
- The window of the durable judgement (S7-i, D568, D569; cross-instance
  positions and the outside class are closed by S7-i): a session whose socket
  closed before its AppInbox close committed, or whose lease lapsed before the
  60 s sweep, is expected one retry longer; a send-time drop of a session live
  nowhere waits for the retry.
- Co-member liveness on principal rows (S7-i, D568): a client-state principal
  row's audience includes full-visibility co-members' sessions, and its durable
  judgement keeps them unjudged, since no durable fact of the row names a
  session that is not the principal's own; a dead co-member session stays
  recorded and expected on the row (harmless on an `ack: 'none'` event). A
  durable session-to-principal fact would let the dequeue judge it.
- A server repair report per logical recipient over `ws` (S7-ii, D580): the WS
  server orders the track and is the one requester of its gaps, so the
  receivers never report a gap; a report per logical recipient would make a
  second receiver a second requester there. `repair-exhausted` itself is
  observed over `ws`: the lane cell `repair-exhausted` runs there since #934,
  where the server's renewal finds the sender's budget spent and the send ends
  `skipped`/`repair-exhausted` (D580 as amended).
- A hint-dependent repair planner under the per-gap identity (S7-ii, D573): a
  planner whose prepared payload changes with the hint (the RTC overlay
  planner) finds the budget spent on a changed payload and states
  `repair-exhausted` once, as before S7-ii. Its condition holds since D681:
  `maxRepairs` is 4 per requester by default, so a requester's later attempts
  meet a changed payload; whether that spends its budget early or states
  `repair-exhausted` wrongly is not established, and no cell exercises it.
  Next step: a unit case with the overlay planner at the default budget.
- A frozen session that never subscribes after a hand-over (S6-i) stays
  expected and unconfirmed on WS.
- A recorded witnessed position (S4-i, D528): a session that witnesses while
  its own deliveries are pending and then becomes a recipient again resyncs its
  next delivered copy.
- A lost entry frame (S4-i, D527; a later outcome after S4-ii): a fresh
  receiver whose copy's prior exceeds the 256-sequence repair window enters past
  the lost frames, and the lost frame answers `before-entry` on a recorded
  frozen copy; a start the origin cannot serve (retention ended, origin left,
  no repair on the path) holds the later copies until the bounded hold ends
  (7 to 10.5 s) and is then lost; a track pushed off the evicted list by 256
  later evictions, a storage reset or a new connect that keeps the peer id asks
  again for frames it delivered, receives once more those the origin still
  retains, and ends the hold on older ones; a latest-wins copy and a copy whose
  plan repairs no gap enter by ruling; a live-only
  hand-over copy carries no record and is dropped silently (`ordering-rejected`, no NACK), and
  over plain `ws` it is dropped `stale` with no NACK and stays unconfirmed.
  Under `rtc-with-ws-fallback` a server copy whose record meets the receiver's
  position can be read as an omission while the origin's RTC frame for an
  earlier sequence is still in flight, since the server's record does not count
  the RTC origin's sends; the RTC record already counts the WS leg's (D525), so
  a server-side room-wide position fed by the browser's RTC sends would close
  the mirror.
- The WS-leg floor raises a never-sent recipient's prior (lost-stream-start,
  maintainer ruling 7 of 2026-11-21): under `rtc-with-ws-fallback` the RTC
  origin's record reads every recipient no lower than the room's WS-leg floor
  (`to-al-outbound-sent-position-priors.ts`), so a genuine late joiner never
  sent the track can read a prior above `0`, ask a range the RTC origin cannot
  serve, and enter only when its bounded hold ends, about 7 s later. Option:
  the floor skips a recipient with no own and no shared position row.
- The residual stall for a recipient the WS leg left out (S4-i and S4-ii,
  D525): under `rtc-with-ws-fallback` the WS leg's `admitted` receipt names the
  recipients the server routed a send to, and the browser records each at the
  send's sequence, while the room-wide floor the RTC origin reads for every
  recipient keeps the sequences no receipt has named. A recipient the WS server
  left out still reads a gap the RTC origin cannot serve, and its track stalls
  until resync or expiry, in three windows: a session the server's dequeue drops
  after the route captured the receipt's audience (the receipt names it); a
  send that asked no logical receipt, whose sequence stays a floor until the
  row expires; and an `admitted` receipt that arrives after its `complete` one,
  which writes no rows (its sequence stays pending until folded or expired).
  Full closure needs a hold for the receipt and a receipt field that states the
  audience the dequeue recorded, a protocol change.
- A per-row subscription identity (Slice 4 §9): an unsubscribe and re-subscribe
  under one connection generation inside a row's deadline is one subscription
  for repair.
- A topic election the server revoked stays `active` in the page until its
  tokens are released, and a new token on the same topic joins it without a
  request, so after a re-grant delivery resumes only at the next renewal (about
  13 s on the ws lane); `subscription-ordered-omission` releases its first
  election before electing again (S4-i).
- The measured cost of ordered browser sends (S4-i, D529): every ordered own
  room send now admits through IndexedDB, a sender reads up to 256 position
  rows per ordered send, and under `rtc-with-ws-fallback` the WS leg's
  `admitted` receipt writes up to 256 shared position rows per receipted send
  (S4-ii); none is measured. `readUsage().ordering` counts position events and
  is not this measurement.
- The view-invalidation proofs' retried-conflict class (Q-D3, S6ii-R2): a live
  view-proof collision is a replayed `changeId` that retries into the same key
  through the guarded batch (`guarded-view-publication.ts:58-66`); corruption
  would be the honest answer, a behaviour change for ~10 producers.
- What 6b leaves unmeasured of server-side ordered sends (S5-i, D539, D544;
  S7-i, D571): the 6b probe counts the tracked WS dequeue on room rows (past
  `seq 1` the prefix list returns N rows at depth N, the front makes 3, 4 or N +
  1 point reads, and the durable re-check's authority batch adds one statement
  over a constant room snapshot); the current-snapshot read production issues
  before that batch (one statement while the cache keeps the snapshot, so a room
  row gains at least two), the principal row's read shape
  (`readPrincipalSessions`: the principal row and every stored session row), the
  bytes read under real client-state rows, and the hosted regime are unmeasured.
- An admission-time declared publication grant for joiners (D494), with its
  persisted declaration and lifetime rule; today only the creator declares a
  grant at creation, and each joiner is granted explicitly.
- The dispatch re-check for `members` topics (D498): an outbox row of a
  `members` topic is judged at the dequeue against the room's live session
  generations (S7-i), not re-admitted on membership. Leave and ban clear the
  member's presence admission and enqueue the presence summary's recompute, so a
  member who left or was banned after admission can still receive the row while
  its session stays in the room's presence, until that recompute lands.
- A `publicationVersion` grants-only floor on the group row (D484), if browsers
  need to wait for a grant the way `rosterVersion` lets them wait for a roster.
- Batched subscription renewal (S2-ii, D489), if the per-subscription renew
  traffic shows in the state-write gate.
- A hosted four-agent manifest for the four-role topic subscription cells
  and the `granted-rtc` cells (S2-ii, D505; S3, D521): the cells name each
  role's principal, which a static hosted manifest cannot, so today only the
  local lane runs them.
- The reopened socket's presence limits (S4-ii, D531): the page restores
  presence only in its current, explicitly selected room (#785's
  `SelectedRoomRecovery`), so a retained room it has not selected keeps the
  closed presence after a reconnect until the page enters it again; the server
  compares the connection generation only while the session holds a live
  client-state row, so a dead-generation connect with no socket open is accepted
  and cleaned by lease expiry; and the generation decision is read in the
  AppInbox read and not fenced at commit, so a connect read before its socket
  closed and committed after that socket's cleanup stays active under the dead
  generation until lease expiry (an observation of the client-state row at
  commit, as view-watch makes, would close it).
- The measured pub/sub operating envelope: subscription and permission churn,
  multi-group producers and slow consumers.
- The page snapshot read lists each group's publication grants after its three
  child reads, one more statement per group (running it beside them risks a
  PGlite rejection under close); one batch-selector read per group, as the
  principal list already does, would remove the extra statement (S2-i).
- The outbound planner cannot tell a re-checked audience from a captured one: a
  row whose dequeue authority was not read plans its captured audience whole, and
  the frozen-audience fact lives in the WS server's resolver, not in the row, so
  a future producer row on a granted topic would plan un-narrowed; record the
  frozen bit in the captured policy at admission and plan no recipients for a
  frozen row whose audience was not re-checked (S2-i).
- Stale child rows of an expired, unpurged group (members, and now publication
  grants of principals other than the creator) surface in a group recreated
  under the same id until retirement purges them; the create would read or
  delete them in its own batch (S2-i).
- The held sends' per-session admission key is a colon path, so the held rows of
  session `a` and session `a:b` order against each other; key on a colon-free
  encoding of the session id or a plain per-session chain (S2-i).
- The WS server service and the pub/sub bridge each own a held-send chain, so a
  session's locally dequeued held rows and its remote-sent held rows are ordered
  independently of each other; hand the service's chain to the bridge and one
  per-session order covers both paths (S2-i).
- The every-branch refusal of a granted topic lives only in
  `createWsServerTargetResolver`; `WsQueueBoxServerTargetResolution`'s own
  broadcast and peer fallbacks would still resolve one for a custom resolver that
  answers `requiresFrozenAudience` but omits a callback, so return no recipients
  in `resolveOutboundRecipients` and `resolveInboundRecipients` for such a
  message (S2-i).
- The api-v1 Bun test of a room archived before dequeue
  (`ws-room-granted-delivery.test.ts`) asserts only that nothing was delivered;
  assert the row reached COMPLETED too, so a row stuck retrying fails it (S2-i).
- Push room-directory changes over existing state sync only if measured freshness
  needs and request cost justify it; conditional pull remains missed-update recovery.
- Broader social discovery, room-location sharing and metadata filters need a
  concrete consumer and explicit privacy/consent policy. Friendship alone does
  not authorize sharing a player's current location.
- Tournaments would be a separate product slice covering rounds, trusted results,
  advancement and cancellation. Scheduling, parties and matchmaking supply foundations;
  tournament rules and cross-game behavior still need a product decision.
- Further room latency, capacity and recovery work should follow reproducible
  failures or participation evidence. Clickable journeys establish behavior and
  local timings, not adoption, OS-suspension behavior or a latency SLO.
- The browser's floored group-state pull is not deduplicated per page
  (`reconcile-group-state-delta.ts`): each write-nothing delta that resolves a
  gap while its pull is in flight issues its own pull. A summary batch that does
  not cover its snapshot costs a pull on every page behind it and a redundant one
  on every page already level; the rate under a formation burst is unmeasured.
  Waits on a pull counter in a lane and one in-flight pull per group.
- A presence-summary work row that exhausts its 20 attempts
  (`ResourceInboxRetryPolicy.ts` `DEFAULT_RESOURCE_INBOX_RETRY_POLICY`) goes
  `FAILED` (`create-default-resource-inbox-dequeuer.ts`
  `computeResourceInboxFailureDecision`): the outbox reader sets no exhaustion
  finalizer (`outbox-queue-reader.ts`), so its delta is never sent and nothing
  reports it. Waits on a finalizer or a counted terminal outcome for outbox work.
- The presence-summary delta stamp relies on each event-bearing group write
  advancing `snapshotVersion` by exactly one, and on presence writes keeping the
  revision they read. The event-log pin in `group-mutation-result.test.ts`
  exercises membership, grant, group-update and presence writes; lifecycle,
  activation, transport, planned-layout, schedule and retention writers rest on
  code reading. The stronger form is a rule in `computeGroupMutationWriteResult`
  that refuses any other advance, plus one retention case (retention builds its
  own result). Waits on a ruling that first tells fence rewrites, which keep the
  version, apart from event-bearing writes.
- A black-box wait with `wait.match.sinceCommandIdPrefix` under a `recent` event history fails with
  `RALLAR_BLACK_BOX_HISTORY_UNAVAILABLE` after the first eviction, because the runner keeps no record of each
  command's first event ordinal. Such a record would make the wait exact under `recent`; nothing needs it while every
  lane runs a `full` history.
- No read states that a group's presence-summary work is outstanding, so a
  page or a lane cannot tell a settled room from one whose summary delta is
  still due. The formation view carries the group's causal revision and
  nothing about summary work. Ruled its own slice (D642): the server exposes
  it, as a read-time count on the formation read.
- The nearest-rank percentile stays copied in four `.mjs` scripts
  (`apps/api-v1/scripts/perf/compare-api-v1-state-write-results.mjs`,
  `apps/api-v1/scripts/perf/pool-api-v1-state-write-results.mjs`,
  `apps/api-v1/scripts/perf/compare-api-v1-crdt-append-history-results.mjs`,
  `scripts/platform/perf/summarize-runtime-results.mjs`), which cannot import
  TypeScript; D642 folds only the identical TypeScript copies into
  `packages/shared/measurement`. They fold when those scripts become
  TypeScript.
- Delivered sample age is read by the harness from an application payload
  timestamp (`messages.received` with `ageFrom`), not by ALM (D642): a receiver
  cannot compute it from the envelope, which carries only `expiresAtMs`
  (`packages/shared/al-contracts/al-contract.ts`). Each sample is the difference
  of two agents' clocks, so between machines it holds their clock offset, which
  nothing measures. On one machine that offset is zero; a hosted rung of the
  publication workload family needs it measured before its ages read as
  latency.
- No lane cell asserts the congestion episode figure (D665): the `congestion` scenario cells read the action
  counters only. A cell that holds a carrier backpressured, releases it and reads
  `stats.rallar.alm.congestionEpisodes` needs the delta operator the paced cells also lack, or an invariant such
  as `openEpisodes` of 0 after the release.
- A congestion episode is keyed by carrier and message id (D665), so a message deferred on RTC and then on WS is two
  episodes, and an attempt that settles `not-ready` for another reason than backpressure keeps the episode open
  until the message sends or ends; whether either should read differently is the maintainer's.
- Admission to native submission is not a stage figure (D651); it needs the
  carriers' `attempt-started` instant beside the stage's admission settlement.
- The interpolating medians (two middle values averaged) stay in five
  TypeScript files, outside `packages/shared/measurement` (D650):
  `apps/api-v1/scripts/perf/state-write/state-write-measurement.ts`,
  `apps/rallar-black-box/scripts/rallar-recipe-console-scale-bench.ts`,
  `packages/shared-rtc-bench/baseline/evidence/rtc-baseline-statistics.ts`,
  `packages/shared-test/rallar-bb-test/alm/growth-proof/growth-series.ts` and
  `packages/shared-test/rallar-bb-test/conformance/alm/observation/compute-alm-observation-page-regime.ts`.
  They fold when a shared interpolating median is wanted.
- `computeTimerLagWindow` (`packages/shared/runtime-health/start-timer-lag-sampling.ts`)
  keeps a `?? 0` on its median that can never be taken, since a window holds at
  least one sample (D650).
- Three records describe a measured run: the RTC bench's
  `RtcBaselineRuntimeObservationDto`, the distributed run's
  `DistributedRunEnvironment`, and the workflow's inline "Record runner
  provenance" step (`.github/workflows/github-free-distributed-recipe.yml`),
  which duplicates commit, runtime, cpu and memory facts. They converge when the
  hosted half of the baseline lands (D652).
- A lane cell cannot assert a difference of two stats reads (no delta
  operator), so the paced cells assert connect-wide invariants; per-cell figure
  counts need one (D652).
- No figure merges a bounded histogram across runs (D650). The merge exists
  since #933 (`computeBoundedHistogramMerged` in `packages/shared/measurement/`),
  and the publication workload family reports one delivered sample age per
  room and per point with it; a figures record still covers one run.
- Two functions named `decodeLoopResultValue` guard a loop's result value by
  different fields: the private one in
  `packages/shared-test/rallar-bb-test/runtime/to-runtime-stats.ts` (a string
  `commandId` and any `pacing`) and the exported one in
  `packages/shared-test/rallar-bb-test/distributed-run-observation/decode-composite-result-values.ts`
  (a `results` array and numeric `iterations` and `childResultCount`). Each
  then casts the whole value, so a field neither checked is trusted. The
  publication workload family's figures decode the loop fields they read
  themselves. One decoder that names each bad field would serve all three; it
  waits on a change to either reader.
- `multicastDeliveryPlan` in
  `packages/shared-test/rallar-bb-test/fixtures/rtc-multicast-recipes.ts` sets
  a receiver's delivery threshold to
  `Math.floor(expectedInboundMessages * minReceiveRatio)`. The floor is under
  the ratio whenever the product is not whole. A float product can also land
  under the whole number it stands for (100 x 0.57 is 56.99999999999999), and
  the floor is then one message short where the product is whole. The
  publication workload family takes the smallest count whose share reaches
  the ratio (`computePublicationWorkloadPlan`). The multicast manifests are
  built from this plan; it waits on the next change to those recipes.
- The scale family still writes a role's command prefix itself in four files
  under `packages/shared-test/rallar-bb-test/conformance/alm/`, where
  `toAlmCohortCommandPrefix` (`cohort/to-alm-cohort-command-prefix.ts`) now
  owns the formula: as the literal `` `alm-scale-${role}` `` in
  `scale/create-alm-scale-recipes.ts`, `scale/create-alm-scale-acceptance.ts`
  and `scale/create-alm-scale-workload-commands.ts`, and as its two results
  written out, `'alm-scale-director'` and `'alm-scale-player'`, in the last
  two of those and in `scale/create-alm-scale-arrival-commands.ts`. Only
  `scale/create-alm-scale-setup-commands.ts` calls the owner. Calling it in
  the others changes no command id, which
  `apps/rallar-black-box/scripts/write-hetzner-distributed-manifests.ts --check`
  shows; it waits on the next change to those files.
- The local baseline's median command time is not a regression figure, even as the median of several runs per
  side (D664): of five comparisons of one commit with itself, three read outside the band (five runs per side: 77
  against 89 ms and 80 against 89 ms; ten per side: 83 against 71 ms), on a machine that ran other work: one of the
  three whose sides alternated in time, and both whose sides were taken one after the other. The run duration read as
  noise in all five. Ruled (2026-11-18): the runs alternate between the two sides, with no quiet-machine requirement
  and no other figure; as the maintainer chose on 2026-11-20, the comparison refuses sides that did not alternate,
  baseline first (D695). What remains: no comparison of one commit with itself has been taken under the enforced
  order, so whether alternating brings the median inside the band is not measured. The band is not widened.
- The platform fault steps (D666) reach only managed API processes of a
  local black-box run. A hosted leg needs a controller step over the api
  role's systemd units (`RALLAR_ROLE_APP_SERVICES` in
  `scripts/hosted-rallar/controller/rallar-controller-role.sh`). The first
  campaign rung's replica stop (D643: one of three replicas for 30 s) needs it.
- One candidate cause from D670 is still read from the code and not proven by
  a test: a conflicted control is replayed on the generic backoff of up to
  16 s while a receipt's budget is three 2 s retries
  (`ResourceInboxRetryPolicy.ts`), so an ACK that arrived in time can be
  admitted after its receipt ended. It showed in none of the loss runs after
  the due order (slowest 445 ms; D673). No step is ruled. The other, a
  receipt's end deleting the repair-attempt row so a receiver still behind a
  gap is refused or served from zero, is answered by D686: a terminal receipt
  end ends its message, and an ended sequence is served nothing; a hand-over
  (D56) still deletes the count without ending the message. D670's other
  unknown, why sends 10 to 20 did not reach the `rtc` receiver for 28 s, was
  answered by the due order (`rtc` 3 of 3).
- What a sender writes is not observable from a lane snapshot: whether an
  ACK-timeout retry or a given repair commit wrote a frame, which repairs were
  renewals or first-hop resends (a first-hop resend commits with origin
  `repair` and no diagnostic names the wait, D683; since D730 the
  `control-admission` diagnostic names a gap NACK's request number, sender and
  recipient, so an admitted renewal is observable, not the frame its repair
  wrote), and how many frames left a
  page after a hold, since the receiver refuses a duplicate (D691). Part C's
  cell statement reads commits for that reason (D687). The lane needs a
  frame-written signal to say more.
- A lost only or last frame of an `ack: 'none'` send is not recovered: there
  is no receipt and no later frame to reveal the gap (a stated limit of the
  design, pinned by `lost-repair-frame-stream.test.ts`). Open decision: whether
  an `ack: 'none'` stream states its end, so a receiver can see a lost tail.
- A retained WS send the server loses in a restart, before it admits it, is
  not recovered by the client, and its handle reads `expired` at its deadline:
  the server's `not-yet-in-sync` ends the first-hop wait (D694), and the send
  reads its receipt only once the server admits it (D697). No step ruled; for
  the maintainer. (A duplicate of an admitted send is answered from the receipt
  record on any instance, its terminal receipt included, so the rest of D678's
  case is closed on a server with a shared record; a memory-only server's
  restart loses the record, so a duplicate there is still answered nothing.)
- The WS server does not report to its sender a retained send that reaches its
  deadline still kept: the handle reads `expired` at the deadline. It stays so
  by the maintainer's ruling of 2026-11-20 ("No, the handle's own deadline",
  D696); a retained send its room refuses is answered with the refusal's NACK
  when the refusal sends one (D698).
- A kept send that names no deadline keeps the kept row's deadline as its
  receipt deadline (D696). The WS client stamps one (`ts + 30 000`), so only a
  frame that reaches the server without a TTL, a runner's, would read its
  `timed-out` later than a fresh one would. That such a raw frame keeps the
  kept row's deadline at the server is read from
  `al-inbound-message-admission.ts:233-234` and
  `toWsQueueBoxServerReceiptOpening`
  (`ws-queue-box-server/receipt/to-ws-queue-box-server-receipt-opening.ts`),
  not run.
- Built by the maintainer's ruling of 2026-11-21 ("Expect the captured
  audience", D701): a send kept after a lost commit race whose recipients have
  all left the room by its replay expects the recipients captured at ingress;
  its `admitted` names them, none is sent the message, its `timed-out` names
  them unconfirmed, and the handle reads `expired` at its deadline
  (`ws-kept-send-receipt.test.ts`, "a send kept after a lost race whose
  captured audience has left by its replay expects that audience").
- Every lost-race admission of a receipted room send awaits one outbox write
  inside the inbound worker, whose concurrency is one; no figure exists.
- The publisher recipe adds a fixed 41 s wait to the cluster profile. Ruled
  2026-11-21: keep it in the cluster profile.
- The PostgreSQL case `ws-kept-send-replayed-elsewhere.test.ts` waits the
  existing 5 s for the replay's receipt (D696), so a replay slower than that
  reads red. Ruled 2026-11-21: leave it, watch the hosted run.
- A kept row polls the room authorizer every 50 ms while the room view is
  behind, and its replay does not read the sender's connection again (the
  held-send design's non-goals, D696).
- A replay hand-over (`onReplayAdmitted`) that rejects skips
  `recordReplayedAdmission` and `commitWork`: the message's diagnostic records
  the retry's `duplicate`, never `admitted`, and the delivery it wrote waits
  for the rotation (D697). Ruled 2026-11-21: leave the call site, keep this
  line.
- Unproven for kept sends: no lane cell meets one over `rtc`, and no cluster
  run replays a kept row on another instance outside the PostgreSQL
  integration case `ws-kept-send-replayed-elsewhere.test.ts` (D700).
- Two cases of `control-generated-alm-reload.test.ts` ("receiver fails while
  no roster move lifts the floor", "fails when recipient-b owns the group") run
  the whole `ws` `fenced-catch-up` sender recipe and never assert its result;
  that sender now waits out `observe-acknowledged-1` and returns `ok: false`.
- Flake to watch: "API v1 medium-scale Postgres" failed once in CI in
  `api-v1-cluster-database-session-loss`, step `bobReceivesBroadcastTwo`
  ("Expected WebSocket message was not received"), at `dc7de3ea4`; the same
  recipe failed so on PR #847 at a docs-only head, and it was green in every
  local cluster run since.
- On a receipted WS send the first-hop wait gives up at about 8 s while a gap
  renewal runs to 7 s and 10.5 s with its stretch, so the last renewal mostly
  finds the message ended and is served nothing (a run showed request 4 at
  8.5 s writing no frame). Open decision: whether the renewal schedule should
  fit inside the first-hop budget, or a gap repair's frame count as activity
  for the wait.
- `to-al-outbound-effect-id.ts` now holds a decoder, the attempt identity and
  the requester key, so its name no longer says what it holds; moving them to
  their owners trips the directory density of `outbound/` (22 files). No step
  ruled; for the maintainer.
- The first-hop timer's `early` branch re-arms under the running timer's id
  (`first-hop/al-outbound-first-hop-wait.ts`), which the effect store would not
  write again; no path to it was found (final review, low confidence). No step
  ruled; for the maintainer.
- A first-hop wait can charge an attempt with no frame: a crash between a
  resend's two commits, or a resend whose re-plan drops silently (for example
  `congested` while backpressured), since that dispatch commits nothing (D677).
  And an `admitted` receipt that lands between a resend's two commits still
  lets that one frame out (part C closes this only for a terminal receipt).
  Next step: make the resend conditional on its wait in one commit, a separate
  change.
- A re-plan refused `unauthorized` is dropped silently at every site, so a
  receipt timer and a first-hop wait both run on to `receipt-exhausted`
  rather than ending with the refusal (`resolveALOutboundReplanRefusalSettlement`
  settles `unauthorized` at no site; D677). Open decision: whether
  `unauthorized` at a re-plan is a refusal for good.
- One requester's `repair-exhausted` ends the message for every receiver
  (D686), so the other receivers lose the receipt's remaining retries. A gap a
  receiver reports both directly and through a relay is two attempts per
  request number on one budget (the attempt identity keeps the hop), so it ends
  the message sooner than a budget of 4 suggests (D681). And a peer admitted as
  a relay for a recipient the receipt still owes can report a gap for that
  recipient without the recipient asking, which spends the recipient's own
  budget (D692). Open decisions: an attempt identity keyed by the receiver
  alone, and whether a relay may spend a recipient's budget.
- One frame can follow a message's end: `readSendGuards` is an unfenced read
  before the carrier runs, so an end that lands between the guard and the
  write does not stop it (the window supersession has; D686). A cancel adds
  one interleaving of it: its end names a retained admission that another
  tab's replay is committing, and the replay's send row is reserved before the
  end row runs (D754). A plain message's commits no longer move its sender's
  version, so the lever is the message's own version: fence the guard read on
  it; no step ruled.
- A superseded `ack-timeout` row is left pending when a dispatch moves its
  receipt's deadline; it fires later, finds no receipt or a moved one, and
  completes, one no-op work item per moved deadline. Predates the slice; the
  end of a message completes only the current timer (D692). The option Task
  11 named: a dispatch that moves an open receipt's deadline completes the
  timer it replaces; no step ruled; for the maintainer.
- The inbound lane can still hand an ordered message to the application again
  when its own work runs twice: a completion that loses all three of its
  attempts, one the shutdown signal aborts, or two instances that hold the
  same work after a lease expiry (the same class as a crash between dispatch
  and completion). A completion that cannot be placed because its predecessor
  has not completed hands its work back too, but follows no dispatch: only a
  dropped plan or a disabled local delivery reach it. An admission's expiry refresh or a control row written during
  the completion no longer does: the completion is guarded on its position and
  its slot alone. In-process subscribers that are not idempotent per message id
  are where a repeat would show (on the WS server: router handlers and proxies,
  an ordered RTC signal's relay, an ordered RTT sample, game and app topic
  handlers with no msgId-keyed command). Measured under load through the WS
  server with ordered arrivals (D784): in 13 runs none of the 1 to 200
  messages a run was handed twice, no completion took a third attempt, and
  each of the 22 lost writes, every one to an admission's expiry refresh of
  the track's progress row, was won at the next attempt.
- What stays of the limit of one ordered track (D784, D785, D786). Built: an
  inbound write that is lost is looked at again at once (an arriving ordered
  message's admission, a retained admission's replay, a buffered message's
  release and an ordered delivery's completion, three attempts with no wait,
  through `retryALInboundLostWrite` in
  `packages/shared/alm/inbound/admission/retry-al-inbound-lost-write.ts`), and
  the batch that completes an ordered delivery claims its track's next one, a
  release or a dispatch, found by one read of the track's slot after the
  completed position and reserved only when it is the lane's own, due, ready
  now and as read, after the batch's own claims and while the batch holds
  fewer than a page of 16
  (`packages/shared/alm/inbound/lane/claim-al-inbound-ordered-successor.ts`);
  and such a batch hands nothing on once it has run half its work lease
  ("A batch past its lease", below).
  Five publishers of ordered receipted room sends, one track each at 2 a
  second, through three WS server instances on PostgreSQL with every
  statement, BEGIN and COMMIT delayed 5 ms, fifteen sessions in one room and a
  30 s lifetime, keep up on a quiet machine (200 of 200 in three 20 s runs and
  450 of 450 over 45 s, recipients 0.6 to 0.7 s behind at p50), where the code
  before the fresh attempts completed 154 to 174 of 200 and 131 of 450. Under
  eight CPU burners they completed 200 of 200 in 3 of 3 runs, with no RETRY
  row, no track ended, nothing handed twice and the hand-offs in order, where
  the code before the hand-on completed 141, 145 and 200 and ended four tracks
  in each of the two runs that failed, and at +10 ms on a quiet machine 200 and
  200 where the code before completed 75 and 70.

  Why the tracks fell behind together, before the hand-on: when one message's
  dispatch and completion take longer than the gap to its sender's next send (a
  loaded host, a database slower than +5 ms a statement, one slow completion,
  or a sender faster than the cycle), the next message's delivery reads its
  predecessor waiting and is set aside, its row still new; only the rotation
  claimed it again, seconds later, by which time the next arrival had found its
  own predecessor unfinished too, so the track stayed off the fast path while
  its sender kept its rate, every ordered track sharing the rotation fell
  behind with it, and all reached the 30 s lifetime at the same send. So five
  ordered publishers keep up on a host and a database fast enough that a
  message completes before its sender's next one arrives; when one does not,
  the track is now carried a page a batch. The limit binds a send that asks
  for hop order, by stating an `orderingKey` or a `seq`: a browser's room send
  is unordered unless it states one, and a room channel declared
  `order: 'edge'` sends unordered messages that the receiving page sorts, so
  neither enters the ordered inbound path.

  What remains, each enough to resume from:
  - One sender above 3 messages a second, the highest rate at which the built
    code kept up in both of its runs. At 4 a second every message still
    completes (80 of 80 in both runs) but the track runs seconds behind: its
    last message was read 5.8 and 6.4 s after its send, with 13 and 6 sends
    parked at admission, and 15.7 and 7.5 s after it with the batch-age bound
    below, further behind in both runs (a prototype of the hand-on, measured
    before it was built, read no message later than 1.5 and 3.8 s after its
    send; the code before completed 52 and 47 and ended the track; two runs
    each, not separable). At 5 a second only the track's first messages
    complete, on both codes: the hand-on completed 20 to 69 of 100 over four
    runs (20 and 69 as a prototype, 31 and 63 built), the code before it 11 to
    72 over eight; with the hand-on built the track ended `resync-required` in
    both runs, the code before it in one of its two in the same campaign (the
    earlier campaigns recorded completions only). At 10 a second the sends
    parked at admission dominate (144 and 146 a run) and the track is not ended:
    4 and 0 of 200 completed, against 0 and 4 before. The hand-on does not touch
    the parked sends, and three attempts cost more writes on one overloaded
    track (at 10 a second the progress row lost 813 to 814 of 981 to 982 writes
    a run, against 433 to 444 of 597 to 613 before the fresh attempts). Why one
    track at 4 a second parks 6 to 13 sends was not probed.
  - The full batch. A lane whose pages are already full of claimable work
    hands nothing on and behaves as before: the page bound
    (`ALWorkHandler`, `packages/shared/alm/work/al-work-handler.ts`) asks for a
    successor only while the batch holds fewer than 16 claims. No measured cell
    had a lane full of other work.
  - The climbing lag. A backlog is handed on up to a page at a time. Under load
    the batches ran at the page while the senders kept their rate, and a lagging
    track's lag climbed by about 0.3 s a send and fell only once the sends ended
    (the worst of each loaded run 1.3, 5.1 and 7.7 s; the prototype's loaded
    runs peaked at 0.8 to 5.1 s, three runs each, on different days and loads,
    not separable). At +10 ms the built code read messages 8.1 and 7.2 s behind
    at p50, at most 25.6 s, against the 30 s lifetime. What is known: the batch
    after a full page is already owed a head read while sends continue; a full
    batch spent about a third of its time outside its claims' runs, most of it,
    by the code, the hand-ons' own reads and reservations (the ten longest
    loaded drains took 4.1 to 4.9 s with 2.8 to 3.3 s in the runs); at +10 ms
    the lanes were saturated. Which of these the loaded lag is was not
    separated: only each run's five longest drains were kept. The measurement of
    the batch-age bound below recorded every drain: instances sat idle for 6 to
    16 s at +10 ms while a track lagged, in the mixed cell and at 4 a second,
    and for 0.8 to 8.9 s in the loaded cell, a hint that the rows the bound
    declines wait for the rotation or a wake, not a measured cause.
  - A batch past its lease. A claim's work row stays reserved until its batch
    ends, so a batch that runs longer than its 10 s lease lets another
    instance claim the rows it completed early: an ordered one reads
    `completed` and is not dispatched again, an unordered one is handed to the
    application a second time. Built (D786): a batch hands nothing on once it
    has run half its lease (`AL_INBOUND_HAND_ON_BATCH_AGE_MS`, 5 s), counted
    from the batch's first clock reading, before every reservation; the check
    precedes any read, and a successor refused for age stays as it is and is
    found by the head read or the rotation. Before it, at +10 ms a statement
    21 of the 33 inbound drains of two runs held 16 claims and the five
    longest of each run took 7.3 to 8.0 s. With it, in three runs, no drain
    held 16 claims, the longest took 5.8 to 6.1 s and none came near the
    lease, but 44 of the 61 drains that handed on ran past 5 s (worst 6.07 s
    with 13 claims, 1 068 ms past): the bound stops new hand-ons, not the
    claims the batch already holds, which still run (at +10 ms about one for
    each lagging track). Its
    cost: at +10 ms the recipients' read p50 rose to 8.6 to 10.7 s from 7.2
    and 8.1 s (later in every run) and receipts were read at 14.4 to 14.7 a
    second against 14.8 and 15.1 (fewer in every run), and one track at 4 a
    second ended further behind; loaded, quiet and the unordered guard were
    not told apart.
    What stays: the claims a batch already holds when it stops, and a page of
    its own 16 claims with no hand-on, which still passes the lease at about
    0.6 s a claim and is older than this work. Releasing a row when its claim
    ends, instead of at the batch's end, is the change that would close it;
    not tried.
  - A track that continues after an omission. When the sender left this
    receiver out of a sequence, no slot stands after the completed position and
    the next copy waits for the rotation; finding it needs a read of the
    track's slots.
  - A successor on another carrier. It belongs to that carrier's lane and is
    not handed across: where a track's next copy arrived on the other carrier,
    it waits for that lane's rotation.
  - A replay or a release that loses three writes still goes to RETRY, which
    the rotation reads only after every NEW row (`SCAN_STATUSES` NEW, RETRY,
    RESERVED, pages of `AL_INBOUND_WORK_PAGE_SIZE` 16,
    `packages/shared/alm/inbound/read-al-inbound-work-selection.ts`), and its
    track waits with it. No such row arose in the measured runs of the built
    code.
  - `reject`'s moved-progress guard
    (`packages/shared/alm/inbound/al-inbound-ordered-delivery.ts`) answers
    `retry` for a lost race and is not looked at again at once, as the four
    owners above are. It was not what any probe saw.
  - The room fan-out's wire order, an open point of its own and older than
    this work. When one track's messages are handed to the application closely
    spaced on one instance, the WS server's fan-out to a room writes each on
    its own and keeps no order between two: a raw socket read 14 frames out of
    order in one loaded run of the built code and none in the others (9 to 42
    in the loaded runs of the cheaper form below), and 5 frames twice in one
    run of one track at 10 a second. A Rallar receiver's ordered delivery
    restores the order from its buffer, and the subscriber was handed nothing
    twice and nothing out of order in any run. Not probed.
  - What one over-driven track costs other traffic on its server. One track at
    5 a second beside five unordered publishers: the unordered publishers
    completed 200 of 200 in both runs and read 19.3 to 19.4 receipts a second,
    as without it, but their read's p50 was 0.715 and 0.862 s against 0.454 s
    without the track (1.6 and 1.9 times), at most 1.63 and 2.83 s against
    1.06 s, because before the bound the track's batches ran at the page (16
    claims) for 6.0 and 6.1 s and a message arriving on that lane waits for the
    batch; the track
    itself completed 50 and 70 of 100 and ended once. With the batch-age bound
    their p50 read 0.829 and 1.436 s (two runs each, not told apart; the
    second 3.2 times the guard's), the track's longest batches 5.31 and 5.25 s
    with 15 claims. The code before the hand-on, whose buffered releases also
    fill pages for such a track, read the unordered publishers at 1.378 and
    0.698 s, not told apart. Not run: more than one
    over-driven track, or one on a loaded host.
  - What can still hand a delivered message to the application again: every
    completion attempt lost, a shutdown or a crash between dispatch and
    completion, and a lease that ended while its batch still ran, after which
    another instance claims the row again. The last is the one to watch. One
    batch's page claims share one reservation instant and each lease is 10 s;
    a handed-on claim's lease starts at its hand-on, later than its batch's;
    a claim can take up to three attempts; and batches reach a page more
    often, since every lagging track now fills one. The largest batch ran 4.9 s
    loaded and 8.0 s at +10 ms before the batch-age bound, 6.07 s with it,
    against the 10 s lease (above, "A batch past its lease"). An ordered row run
    again after its lease reads `completed` and is not dispatched again; an
    unordered row of the same batch could be. Nothing was handed twice in any
    run.
  - Not shown: across two server instances, the room fan-out leaving from the
    instance that completed the predecessor, that instance's readiness read
    asking its own dispatch port, and an arrival's commit against a
    completion's commit; and, on PostgreSQL, a released message handed on
    reading its slot a second time.

  Not built, each with its result and its known problem (the progress-row,
  retried-row and arrivals-in-turn figures were taken on the code before the
  fresh attempts):
  - Carrying the readiness read's surface into the handed-on delivery, as a
    page's claim carries its own: the listed change most likely to move a
    figure, since about a third of a full batch went outside its claims' runs,
    most of it, by the code, the hand-ons' own work. A
    hand-on spends 10 statements on its row on PostgreSQL against the
    rotation's 6; this would save the second read of the message and its owner
    row. Not tried and not measured; its expected problem, reasoned from the
    code, is a second path for the delivery's surface beside the page's. The
    claim (`lane/claim-al-inbound-ordered-successor.ts`) and the selection
    (`read-al-inbound-work-selection.ts`) read "is this row claimable now" in
    two places, differing by design in one answer (a row that cannot be
    decoded: the page claims it to reject it, the hand-on leaves it); this
    change is where they become one.
  - Releasing a claim's row when its claim ends, instead of at the batch's
    end, so that no row a batch completed early stays reserved past it (above,
    "A batch past its lease"). Not tried and not measured.
  - A bound on hand-ons per track per batch. Not tried and not measured. It
    would cap what one over-driven track costs the lane's other traffic
    (above, 0.26 to 0.41 s on the unordered p50 before the bound, 0.38 and
    0.98 s with it); its expected problem,
    reasoned and not measured, is a new parameter that lowers what a lagging
    track is carried per batch.
  - A head read when a hand-on stops at the page. Not tried and not measured,
    and less likely to move a figure than the surface above: while sends
    continue the batch after a full page is already owed a head read. Its
    expected problem, reasoned from the code and not measured, is that it puts
    the track ahead of the rotation's next page once more.
  - The cheaper form, which brings the successor's row due through
    `expedite()` instead of claiming it, measured as a prototype before the
    hand-on was built. It removed the loaded stall too (200 of 200 in three
    loaded runs) but broke the page bound: an expedited claim is taken before
    the batch's next claim and outside the page count, so a 64-message track
    drained in one batch, ahead of every claim the batch held; it needed the
    lane to hand the delivery a callback, and one track at 4 a second read no
    message later than 14.3 and 15.3 s after its send.
  - Writing the progress row only when it is new, when a witness moves its
    position, or when its stored expiry is earlier than what the track needs
    (the later of `now + orderingTrackTtlMs` and the expiry of every slot the
    admission buffers); a write then sets the later of the stored expiry, `now +
    2 * orderingTrackTtlMs` and those slots' expiries, two lifetimes because the
    row must outlive the ordering snapshot each admission writes
    (`isALOrderingSnapshotLive`). Every admission on a track rewrites the row
    only to extend its expiry today (`computeDeliveryProgressRetention`,
    `packages/shared/alm/inbound/prepare-al-inbound-commit-bundle.ts`), so every
    other writer on the track that read it loses its compare-and-set. Writing
    the row only then removes every expiry conflict (every completion in one
    attempt), but alone it is not enough (two of three 20 s five-publisher runs
    still parked 20 to 23 sends and read 7.5 to 9.5 s behind), and on top of
    fresh attempts it changed no figure a publisher or a recipient reads. Its
    problem is the browser's delivered-marker cap
    (`ALInboundDeliveredMarkerIndex`,
    `packages/shared/alm/inbound/admission/evict-al-inbound-delivered-markers-past-cap.ts`;
    256 markers on the session's IndexedDB and volatile pairs, which an RTC
    receiver uses too; the server passes no cap): it ranks a track by when its
    progress row's expiry last moved and evicts the head, so a live track's
    marker, now written about once a lifetime, can be evicted under a live
    ordering snapshot, and the track's next release reads `resync-required`.
    Feeding the index from each committed ordering snapshot is not enough alone:
    the index is in memory, and after a restart its load orders by expiry again.
    The prototype's guard, "never evict a marker whose ordering snapshot is
    live", reads a stored fact and survives a restart, and in the browser keeps
    the cap exact, since the snapshot pass (cap 256) runs first. But its
    eviction walk re-inserts a kept marker into the map it is iterating, so a
    pass that finds no marker it may evict loops forever: a unit sweep with it
    applied hung, and six cases of
    `evict-al-inbound-delivered-markers-past-cap.test.ts` build a store with a
    marker cap and no snapshot cap. The fix is a walk that visits each marker
    once a pass and moves the live ones behind after it. Markers then live one
    to two lifetimes instead of one, which the delivered markers' growth surface
    (`growth-surfaces.ts`) and three tests must restate, and `browser/rallar.ts`
    measured 0.5 KiB more minified, over its budget.
  - Reading due retried rows with every page of new ones. It shortens a due
    retried row's wait (at most 7.7 to 14.2 s, against 17.9 to 20.2 s) and does
    not end the stall (five publishers still parked 31 to 38 sends, read 9.4 to
    11.4 s behind, 202 of 450 over 45 s). On one track at 5 a second it
    delivered 2 of 100 in both runs, against 16 to 17 without it, and at 10 a
    second recipients read 5 frames twice in both runs though the subscriber was
    handed each message once; neither is explained and neither was probed.
    Changing `SCAN_STATUSES` alone would also move the head read a commit asks
    for, and the row a hand-on misses is a new one, not a retried one.
  - Admitting one track's arrivals one after another inside an instance. Alone
    it does nothing (180 of 200, 31 parked, one run). With fresh attempts and
    the progress-row lever it removes one fast track's contention (no send
    parked at 5 and at 30 a second) and brings 10 and 30 a second to 31 to 34
    messages before the lifetime cuts the track off. It is an in-memory queue in
    front of a conditional write that is correct without it, it orders the
    arrivals of one instance only, and it holds a track to one admission at a
    time; whether the inbound may serialize in memory what the store arbitrates
    is a question of the write doctrine.

  Built by other work, on `main` (#916, #929): a room channel declared
  `order: 'edge'` sends unordered messages that the receiving page puts back
  in its sending page's order (`packages/shared-web/browser/README.md`, "Edge
  order"). Since #929 that covers sends nothing retries and `live` channels,
  as newest wins, and streams for listed, principal and peer audiences. Its
  plan, "Edge order: ordered room sends, sorted at the two ends", is finished
  and deleted; Git history holds it. Its measurement suite is on `main` since
  #915 (`packages/tests/shared-server/integration/postgres/edge-order-measurement/`,
  a manual suite): run on `main` on 2026-11-27 on a quiet machine, unordered
  receipted sends sorted at the receiver kept up at 5 and at 10 a second from
  one sender and for five senders at 2 a second, at +0 and +5 ms, where one
  ordered track holds about 3 a second at +5 ms; at 30 a second they fell
  behind at +5 ms. A read there is the instance's write to a socket, with no
  browser. What that plan listed as open is closed: the game director's event
  stream is the real consumer (#947, #961), and the maintainer ruled on
  2026-11-28 that hop order stays as it is.
- Thirteen tests use a gap NACK that names no range as a whole-message resend,
  a shape no producer emits, so the decoder still accepts it (D692):
  `al-indexeddb-runtime-stores.test.ts`, `al-outbound-durable-effects.test.ts`
  and `al-outbound-message-runtime.test.ts` (each a rangeless `retransmit`
  request in production terms); two cases of `alm/al-outbound-repair-policy.test.ts`
  and `alm/outbound-room-repair-authority.test.ts` (a ranged gap NACK of the
  sequence); three cases of `receipt-proof/sign-al-inbound-receipt-controls.test.ts`
  (an ordered arrival past a gap, so the planner plans it); and
  `rtc-receipt-forgery.test.ts`, `rtc-relay-ownership.test.ts`,
  `web-rtc-overlay-backpressure.test.ts` and
  `web-rtc-overlay-frozen-audience.test.ts`, for which no production path to a
  whole-message targeted repair other than a ranged gap NACK was established.
  Next step: restate each to its production shape, then refuse a rangeless gap
  NACK. Open decision: whether the rangeless gap NACK leaves the wire now, in
  the id move to `al.control.nack.v4` (D679), rather than after the restatement.
- The control-server model of `repair-exhausted` records no commit for a
  repeated request number, so it states two repair commits before the
  settlement where the product commits four (each requester's repeat finds its
  attempt committed and charges nothing; D687). The model and the product agree
  on the settlement order, not on the commit count. No step ruled; for the
  maintainer.
- A held retry is charged at every receipt deadline and queues one copy per
  charge (D690): part C drops those copies when the receipt runs out, and a
  release inside the budget hands them to the carrier together. A first
  attempt of which only some copies are held is charged as before, and part C
  then drops its held copies. Next step: a hold per recipient, its own slice;
  the held-send slice is built (D696–D700) and does not hold per recipient.
- A first attempt whose plan changed or drops while it is held is charged as
  before, since the rule reads the copies planned at the deadline (D690). Open
  decision: whether a receipt should wait for a copy its re-plan no longer
  names; storing the first attempt's effect ids instead would also stop a
  retry that re-routes.
- A gap repair and a not-yet-in-sync retry of a held message each queue a copy
  of their own, so a release still hands the carrier more than one frame of
  that message (D690). No step ruled; for the maintainer.
- A deadline that runs in the batch that hands the copy over reads its row
  reserved and waits one timeout more, on both timers; a copy reserved after
  it went to the carrier can skip one charge, at most one timeout per message;
  and a `failed` attempt with `submissionAttempted: true` becomes a RETRY row
  and reads as held (D693). The first-hop wait's `unwritten` branch re-arms
  from its deadline, so a frame released just before a deadline can be resent
  under 2 s after it was written. No step ruled; for the maintainer.
- A held send costs one timer commit per receipt timeout until its message's
  deadline (up to 15 at a 30 s deadline). On the WS server part D changes
  nothing for a send it dequeued: the receipt timer's re-plan (phase
  `immediate`) plans no copy for a route it awaits, so a recipient whose
  connection answers `not-ready` is charged as before and the receipt is
  exhausted at about 9 s (D693). No step ruled; for the maintainer.
- A send that the `ended` guard completes leaves no diagnostic and no
  settlement (`al-outbound-message-effects.ts`), so the six red runs of D688
  showed only a completed count, and the attempt the lane stated
  `attempt-started` for keeps no outcome on its handle. Its neighbours settle
  theirs `superseded` or `cancelled`, values of the attempt outcome, which has
  none for an ended message, and `message-ended` is an admission reason, not an
  outcome. Open decision: an attempt outcome for an ended message, or a
  `message-ended` diagnostic at the guard.
- No path states `expired` for a held send's lapsed row: the row is never
  claimed past its expiry, so the lane states nothing, and a handle reads
  `expired` only because the browser registry applies the deadline when it is
  read (D693). No step ruled; for the maintainer.
- The handle's deadline and the store's can differ: the registry takes it only
  from `constraints.expiresAtMs`, the store the earlier of that and
  `qos.expiry`, so a caller's earlier `qos.expiry` is honoured by the store and
  not by the handle, which reads `submitted` until the TTL (D693). It predates
  the slice; part D widens it to every held first frame, bounded by the TTL.
  Next step: the registry takes its deadline from `resolveALMessageExpireAtMs`
  (`al-policy.ts`).
- A complete receipt row is called a final snapshot, but a leased `ack-timeout`
  that runs after the ACK re-arms on it and `commitClearPendingAck` then
  deletes it. And the stored sent row writes `sentPositions` only once a
  recording kept them, "as an older build wrote it"
  (`ALStoredOutboundMessageRow`), a shape kept for a previous build. Both
  predate the slice. No step ruled; for the maintainer (the second meets the
  no-legacy rule).
- The IndexedDB `creation`-order claim (a claim of NEW rows without RETRY)
  reads the first sixteen rows of each type and status by key and only then
  asks which are due, so sixteen rows due later hide a due one, as the `due`
  claim did before D671. No production caller makes that claim on that store.
  Recorded and left by ruling (2026-11-18, D672);
  `packages/tests/shared/queuebox/indexeddb-queuebox-indexed-reads.test.ts`
  ("a NEW-only claim reads its first sixteen rows by key") pins today's
  behaviour.
- The state-write cost of `resource_inbox_due_ix` (D674) is not measured
  under load: every write to the queue table maintains one more index, and
  both claim statements were slower with it in every paired run (2–23 %,
  about 20 to 50 more buffers per claim). The maintainer kept the index
  (2026-11-19) and left this comparison here. `perf:api-v1:state-write` must
  run by its protocol, on the pinned perf-bench container
  (`docker-compose.perf-bench.yml`, port 5433), with this branch against its
  base.
- The work-presence read's true generic plan takes about 22 ms against about
  0.3 ms for its custom plan on a 200 k-row table, with or without
  `resource_inbox_due_ix` (D674). Whether the server ever settles on that
  cached generic plan was not checked. Next: check it (how many executions,
  which driver settings) before anything is changed. The api-v1 adapter
  forces a custom plan only for a statement marked `toPlannedPerExecution()`
  (`postgres-sql-adapter.ts`, `p-sql-fragment.ts`); neither the presence read
  nor the `due` page is marked.
- No store orders RESERVED rows by lease end, so ALM's readiness scan pages
  them by key, and with more than a page of reserved rows a lease that has
  ended can be advertised up to one lease (10 s) late (D673). Pinned as
  today's behaviour in
  `packages/tests/shared/alm/outbound-work-readiness-reserved.test.ts`. "Up
  to one lease late" holds only while the timeout sweep reaches the row: on
  IndexedDB the sweep reads at most 64 reserved rows per type in key order
  (`INDEXED_DB_QUEUE_PROBE_MAX_TO_READ`, `indexed-db-queue-box.ts`), so a
  lease that ended behind 64 live leases is not recovered by it either until
  rows ahead of it settle; memory and PostgreSQL find it.
- A claim reads past expired rows and rows whose attempts are spent, and a
  `due` page past expired rows, with no bound on how many (D671). On
  IndexedDB a claim deletes the expired rows it reads past (one write it
  already owes), so only the readiness probe walks them again, until the
  cleanup that runs at most once per 60 s window and deletes at most 256
  expired rows per pass; memory and PostgreSQL claims filter them without
  deleting. Spent rows are walked again by every claim and probe on every
  store. A cost, not a correctness gap; a bounded sweep or a page budget
  would close it.
- Three IndexedDB limits of the due order (D671), each a difference from
  memory and PostgreSQL: the fairness pass selects an undated RETRY row at its
  creation instant where the other stores exclude it (pinned in
  `indexeddb-queuebox-indexed-reads.test.ts`), and no writer produces one
  today (a RETRY release requires a delay); a due claim reads only the
  statuses in the due index, so a claim naming RETRY with a non-pending
  status would see none of that status's undated rows, and no caller makes
  one; an undated pending row whose creation instant is ahead of the store's
  clock is not read until the clock reaches it, though the rule calls it due
  at once, and only a writer whose clock runs ahead of the store's produces
  one.
- While the dequeue circuit is open the outbound lane still claims gated
  dequeue rows when a batch runs for other due work, and releases each as
  not ready until the breaker's backoff (`al-outbound-dequeued-admission.ts`);
  the readiness scan keeps every type's page whole so these rows never hide
  the owner's due work (D671). Same as before D671. Skipping gated types in
  the claim while the circuit is open would end the churn: a lane decision.
- When every batch claims a full page of pending rows, the timeout sweep
  that recovers a crashed lease gets no room (`claimALWork` gives it
  `maxCount` less the pending claimed, `al-work-queue-port.ts`), so a crashed
  lease is recovered late for as long as a backlog of pending work lasts. The
  port's design is unchanged by D671, but claims fill more often now that due
  work is no longer hidden. Option: a guaranteed share of each claim for the
  sweep; a port decision.
- The memory queue (`InMemoryQueueBox`) filters its whole map and sorts it for
  every `due` page and claim (`in-memory-queue-box.ts`). It is a production
  store: ALM's volatile and checkpoint lanes (`al-runtime-stores.ts`) and
  the default in-memory ALM runtimes
  (`create-default-al-inbound-message-runtime.ts`,
  `create-default-al-outbound-message-runtime.ts`). Measured in the final
  review: 2 000 rows with 200 pending, a `due` probe 1.3 ms against 0.01 ms
  for the key probe before D671, a claim taking nothing 1.1 ms against 0.7
  ms; 20 000 rows with 2 000 pending, 25 ms against 0.004 ms and 28 ms
  against 8 ms. Option: a due-ordered read in
  `in-memory-queue-work-index.ts`, its own change (the store file sits at 108
  of 110 cognitive load).
- `packages/tests/shared/alm/work/al-durable-work-ownership.test.ts` ("takes
  over … reports restored") races a running batch: it waits only for the
  send, which happens mid-batch, and `hasReadyWork` answers false without a
  probe while a batch runs. The race predates D671 (identical before it). Fix:
  `await other.runtime.ready()` before `executeOnce()`, as the sibling test
  does.
- A receiver that holds a position on a latest-wins ordered track stalls on a
  sequence its sender superseded before sending: the sender's record counts it
  sent, the receiver asks the gap, and the repair settles it `superseded` and
  sends nothing, so the replacement is never delivered (found building #868;
  for a fresh receiver ruled "latest-wins tracks enter"). Options: the record
  names the earlier prior for a superseded unsent sequence, or the repair
  answer is read as an omission.
- A buffered copy is acknowledged at admission, and a retried duplicate of one
  is acknowledged `delivered` while still buffered (#868 lane and fix wave), so
  a receipt can read `acknowledged` for a stream start the app has not received.
  Receipt truth's to judge.
- A server-originated send whose latest-wins comes only from server QoS provider
  defaults is not stamped into its `qos` (#868, D712: explicit plans never
  stamp), so a fresh WS client of such a track can ask for a sequence superseded
  before it was sent and wait for the bounded hold.
- The receipt row's republication delivers one receipt more than once under
  one control id until its origin acknowledges it: in one of three runs of
  `api-v1-cluster-publisher-instance-loss` a survivor delivered the crashed
  server's `admitted` to the reconnected publisher three times. An `admitted`
  with a head behind it is now a row only when its origin had no socket on the
  instance that answered it, so the repetition can still occur for such an
  `admitted`, for one that expects nobody, and for every terminal receipt. The
  publisher admits an identical repeat without a write; no recipe asserts the
  count.
- A session whose server crashed stays in the room's presence until a
  survivor's close of it runs (D669, R3): a broadcast sent before then still
  expects it and ends `timed-out` (`api-v1-cluster-subscriber-instance-loss`).
  Within 90 s of the loss a survivor has found the lost server and enqueued
  its sessions' closes (`api-v1-cluster-lost-server-presence-bound`); the
  bound covers detection and enqueue only, and a local run of 1,000 sessions
  took 87 s from the lapse to the last completed close. A slow server read as
  lost, the one-replica restart and the contract's words are slice 4's, not
  started.
- Unread: in an exploratory run of the publisher recipe a second `admitted`
  receipt for one broadcast reached the publisher after the first was consumed.
  It is either the receipt row's republication (one control id, above), which
  an `admitted` now takes only when its origin had no socket on the instance
  that answered it, or the answer to a re-sent copy (a fresh control id); the
  run did not read which.
- The WS server's receipts were measured at five publishers and +5 ms per
  round trip, locally; still not run: the hosted statement latency itself,
  latencies above +5 ms, more than five publishers (so the rate at which the
  receipts stop keeping up is unknown), `main` in the five-publisher cell,
  group-state deltas themselves (stood in for by one sequenced server
  publication every 500 ms) and a higher server publication rate.
- The commits that still fence a sender whatever their message: a message end
  through the message-end bundle, each ACK window, a first-hop wait's own
  commits, a repair hint's follow-up and the not-yet-in-sync retry schedule. A
  server publication's own receipt windows so keep competing for the server's
  version row. The lever: the same read-derived rule for those commits, with the
  schedule fenced on the message's version.
- A stray `nack-retry`: the not-yet-in-sync schedule is fenced against an end
  only through the sender's version, and an end made by a control, or by a
  dispatch that completes its receipt and fences no sender, does not move it.
  So one retry can be scheduled for a message that just ended; its dispatch
  answers `message-ended`, writes nothing, and the retry record expires.
  Accepted; the lever is the schedule fenced on the message's version.
- Three levers for the receipts' delivery measured or weighed and set aside:
  delivering receipts from the receipt record's own work rows, which needs a
  cluster notice and an at-least-once rule of its own for the ended work row;
  more claims at once on the outbound worker, which with four turned queueing
  on the server's version row into conflicts on it (126 of 200); and every
  receipt written live when the origin's socket is local (200 of 200 in the
  prototype), which leaves a lost live terminal receipt redelivered by
  nothing, since the client resends no message it holds `admitted` for.
- Two cheap economies of the receipt record, not taken: the runtime refusal
  hook lists a head's confirmations it does not use (a head-only read would
  make a client's ACK 7 round trips instead of 8), and a completed receipt's
  deadline row stays until its deadline, when the worker claims it for one
  `end` that answers `conflict` (expiring the deadline slot in `end`'s commit
  would save that claim, at the cost of a work-slot read in every `end`).
- A stall longer than half an ACK window on a server publication's receipt
  (D778): when the receipt record's end and its ended work together take
  longer (a stalled instance; a survivor that learns of the row only at its
  next readiness read, up to 3 s), the row's retransmission budget ends first
  and the admin read says `receipt-exhausted` naming nobody confirmed, while
  the record's head stays exact. Derived from the code; no test holds the
  stall. Two levers, both in `alm/outbound`: state the record's settlement
  when the row refuses the terminal receipt, which duplicates the runtime's
  settlement stamping, or a pending row that says its receipt is counted
  elsewhere.
- A survivor taking over a receipt record work row whose lease a killed process
  held is not shown: the PostgreSQL cluster cases lose an instance by disposing
  it, and only the black-box cluster recipe kills a process.
- The database-session recipe (D666) proves delivery to the cut process's
  socket resumes; it does not say by which path. The secondary's log shows one
  `listener-subscribe`, at start, and no error after the cut, so whether the
  notification listener was re-established or a poll delivered is unread.
- A black-box recipe has no cleanup phase: `cleanupSteps` is in the recipe
  schema and nothing executes it. The runner restores faulted servers itself
  (D666); any other leftover of a failed recipe stays.
- A fault's `acted` counts (D668) live with the page's connection: a reload
  starts them again, so a cell that reloads between arming and release reads
  only the frames since.
- A seeded loss over `rtc` is a drop the channel reports to its sender, not a
  silent wire loss, and the channel applies no delay (D667). A silent RTC loss
  and an RTC delay need the data channel to honour both decisions.
- A relay partition, one RTC edge cut while the others stay, has no fault
  step: `TransportFaultPort.decideSend` sees a carrier and a message, not an
  edge. It needs per-edge control in the transport fault port.
- The distributed-recipe and headless workflows run their workers on the
  single `HETZNER_HOST`, the api role's host
  (`plans/active/deno-to-bun-validation.md`), so a hosted measurement shares
  the API's machine with its load generator. A campaign needs the workers off
  it.
- At 50 agents the RTC delivery fails after the connect. With #813 merged,
  manifests 07 and 09 connect every agent and then fail on delivery: manifest
  07 (run 43382453664) ends with 8 of 49 receivers under the 95 % threshold
  (the failing step named 2), and manifest 09 (run 43383760956) has 9 agents at
  0.89 to 0.94 send success against 0.95, with 2 to 3 s bursts of
  `RALLAR_BB_RTC_SEND_FAILED`. An analysis of the runs' recorded events found
  the mechanism: a new tree layout was published in or just before the stream,
  and each browser routed only over its edges before they were open, so for 0.7
  to 2.4 s senders and relays dropped their sends (`planner-drop`), receivers
  refused frames from the old parent (`unauthorized`) and a switched relay
  stopped forwarding. It is not a 50-agent limit: the RTT re-plan minimum layout
  age defaults to 15 s, so a re-plan can land inside any longer stream. Make-before-break
  routing in the browser (D645) is built for it; no hosted run has read it yet. The delivery loss caps
  both campaign rungs until a hosted run reads the build (D643).
  Reproduced in unit tests of the routing code; the `unauthorized` refusal is
  confirmed from the code (`resolveRtcRoomEdgeDenial` in
  `packages/shared/multicast/room-authority/resolve-rtc-room-edge-denial.ts`). Open: which
  server path produced the re-plans (neither run records the server's planning
  decision; a tree's leader-rooting or update-failure rebuild and the
  unconditional mesh rebuild both skip #810's gate), run 09's full coverage (22
  agents recorded) and a browser-level reproduction, which needs a new spec.
- The byte sizes the game fixtures send (the AR Eye and position frames) are
  stated nowhere. Measure them in one small task; the first campaign rung sends
  those sizes (D643).
- The changed-range style check (`scripts/check-changed-repo-style.mjs`) scans
  the whole base and the whole head for its per-file rules. A range that
  touches a navigation product source also builds the type-checked program at
  both (`navigationProductChanged` in `computeChangedFindings`). Ruled by the
  maintainer (2026-11-13): scan the changed files only, then scan base and head
  in parallel.
- A queue retry's due time (`next_ts`) is written from the application clock
  (`PSqlQueueBox.releaseEntries`, `Temporal.Now.instant`) and compared with the
  database's `now()` by the claim predicate (`toEligibleRowPredicate`). Two
  clocks that disagree delay or advance a retry by their difference; the retry
  still runs, so it is latency, not correctness. It matters when the API and its
  database run on hosts whose clocks drift by more than the retry backoff, and
  not before.
- Relay re-send to a lagging child: a relay does not re-send a forward to a child that answered
  `not-yet-in-sync`. The outbound control admission refuses a NACK that is not addressed to the frame's owner or
  that names another origin (`validate-al-outbound-control-admission.ts`); the owner of a relay's forwarded copy is its origin; the relay's timed retry re-plans through the originating
  planner and finds no route; the origin's receipt keeps an unconfirmed hop and the relay records a false
  `receipt-exhausted`. Ruled by the maintainer as the next small slice after make-before-break routing (D646).
- Layout-stamped hops: a frame carries the layout it was planned on, so a receiver can tell a replaced
  layout's frame from an unauthorized one without a time window. Later.
- The two server re-plan paths without the tree-keeping gate, leader rooting after a failed update and the mesh
  rebuild: the reshape gate of the group dynamics damping plan (pull request #844) holds the optional leader
  re-root (`leader-rooting`) and a mesh's too-large delta in time. A rebuild after a failed update or a broken
  invariant is not held. The quality bound for these paths, the tree-keeping gate of #810 that they skip, is still
  open.
- Reshape gate leftovers (pull request #844):
  - The plan record's `changeGated` input is overloaded for a `reshape-due` row, so a wake-up's plan has empty
    `causes`; naming a cause for it would change the plan record contract.
  - The work codec does not tie a `reshape-due` row's resource id to its payload.
  - The OpenAPI schema has no `uniqueItems` or `maxItems` on `wantedReasons` and `heldReshapeReasons`.
  - Bounds raised after a period's wake-up has run leave a later hold of that period without a row until the next
    work.
  - `processRtcTopologyWork` (`create-rtc-topology-work-handler.ts`) is about 55 lines, past the 40-line limit.
  - A room that empties while its gate is closed keeps its empty layout's kind until the gate opens, and that hold
    counts as any other. Whether a layout of no or one member should pass the gate is not decided.
  - `packages/shared/encoding` imports `packages/shared/api/exact-object-decoding.ts` at runtime (the GroupRef
    and back-off gate decoders), while `api` imports `encoding`. Moving `exact-object-decoding.ts` into `encoding`
    ends the cycle; it has about 140 importers.
  - `toCoalescedGroupRevisionEntry` builds a topology work entry by hand beside `toRtcTopologyWorkEntry`.
  - `BackoffGateState` says "never passed" two ways: a null state, and a state whose `lastPassAtEpochMs` is null.
  - A `reshape-due` row carries `ordering: { epoch: 0, seq: 0 }` on the room's ordering key; what that value means
    to the queue was not checked.
  - Two older GroupRef decoders (`decode-stored-group-lifecycle-policy.ts`, `decode-rtc-topology-snapshot.ts`)
    differ from `decodeExactGroupRef` in their checks and messages and were left as they are.
  - The ALM cell settle (`to-alm-cell-settle.ts`) polls the formation view and requires `pending` null and
    `layoutStale` false, but not `heldReshape` null; a cell can settle while a reshape is held. Requiring it needs
    the settle's own limit raised by one hold.
  - The lanes' view read uses the readiness command's flat 5 s `timeoutMs`, while the same setup gives a cohort's
    single REST read 5 s plus 250 ms per participant. Timeouts on `…-layout-readiness` in a hosted scale run would
    be the sign to scale it.
  - The scale setup's accepted-layout gate is a `formation.readiness` too, so a page already settled there reads
    the formation view at the gate and again in the stable-layout wait.
  - A stored gate record that does not decode makes the formation read answer 400 with the storage key in the
    body: the graph-topology routes map an error that carries no status by its message. The mapping predates the
    held reshape and the fingerprint read shares it; a route test pins the status.
- What the churn measurement could not read without browsers (the damping plan's "What the measuring slice
  established"): the edge setup time of an accepted layout, and the instant its coverage first reached the success
  rate, the only read of "absorbed".
- Mesh drift: done for the mesh parameter. The measurement reads each room's effective topology configuration
  after the room is created (D655), so mesh drift is computed with the room's own k and the churn report no longer
  assumes one. Still open: RTT refinements are provoked only with made-up values (the reshape measurement,
  `npm run perf:api-v1:topology-reshapes`); real RTT needs browsers.
- Restoring k after a leave: nothing in shared-graph restores a mesh member's k links; the churn report counts the
  members under k; if meshes thin under churn it is its own slice, taken to the maintainer (D657).
- The departed peer as a time-limited forwarder: a leaver that stays online could forward for the room for a bounded
  time; the Steiner-keeping removes exist for that setting, and the server has no signal for "left the room but
  still online".
- The four `REMOVE_TRY_REPLACE_PRUNE_*` removes throw when the leaver is absent from the global graph
  (`Graph.edge: could not find the … target node`, from `kCenterNodes`), which was the planner's input for every
  leave until its in-place graph kept the plan's leavers (D662); they were not run against that graph.
- The minimum-diameter removes exceed the degree limit (degree 6 at a limit of 5 in 4 of 30 tree leaves and in 4 to
  8 mesh leaves) through the reconnect step's `degInc` relaxation.
- The capacity rule and `getAvailableOutDegree` exist in three files of `packages/shared-graph/remove/`
  (`remove-dynamics-mc.ts`, `remove-dynamics-md.ts`, `tree-dynamics-connect.ts`).
- `packages/shared-graph/architecture.md` still names files that do not exist: `GroupGraphService.ts`,
  `GroupGraphReadService.ts`, `graph-vivaldi-service.ts`, `crdt-graph.ts`.
- A leave in a led room is not covered by the planner sweep (its fixture rooms have no director): in a led tree of
  8 a reviewer measured 2 of 7 non-leader leaves followed by a `leader-rooting` rebuild at the next quiet plan,
  none in led trees of 12 and 30; the leader's own leave is unmeasured.
- The planner's `createNextHopMap` ignores the `.success` of `createGroupMesh` and `createGroupTree` and turns a
  failed build into empty next hops. No failing path is known after D659 and D660, but the masking remains.
- A mesh membership-delta fallback builds the complete room graph twice, once for the evolution and once for the
  rebuild.
- The hang guard in the planner's tests (a single leave from a measured room) cannot fail by name: a synchronous
  loop ignores Vitest's timeout and stalls the run. `packages/tests/hetzner/owned-test-process.ts` could run it in
  a killable child.
- Relay forward observability gaps (the event is D646): a pending relayed forward that later ends refused is not reported; a first
  forward dropped on the inbound side (`planForwarding` returns undefined) is not reported, while a retried forward with no
  forwarding plan is reported as `unroutable` / `no-route`; the `admission-outcome`
  diagnostic carries no `fromPeerId`, so the hop of an unacknowledged frame cannot be read.
- `random-k` rank order: `stableRank` (`packages/shared/al-contracts/al-policy.ts`) keeps one order for two
  peer ids of equal length that differ only in late characters, for almost every message id; ids that differ early
  flip. Pre-existing.
- Cold ordered track during an overlap: the first frame of a stream that starts during an overlap can be lost at
  a receiver with no state for the track. An entry rule for ordered tracks is its own slice.
- Session volatile admission budget against a room stream: with `AL_VOLATILE_SESSION_MAX_ADMISSIONS` (1 000),
  `AL_VOLATILE_SESSION_INBOUND_COUNTED_LIFETIME_MS` (30 000 ms) and `AL_VOLATILE_SESSION_OWN_SHARE` (0.5), a session
  refuses an own send once the total would pass 1 000 admissions and its own count would pass 500. Own sends count
  until their deadline. At a 30 s send lifetime, three members of one room cannot each sustain more than about
  16.7 volatile messages a second; the browser spec of the overlap sends 10 a second. A workload figure for the
  publication work, not a defect of the overlap.
- Peer cap and the early dial (D646): an accepted offer at a cap full of a replaced layout's retained edges is refused;
  the cap closes early peers only for it. What a full cap does to the overlap is stated in D646; admission still
  lists a replaced layout's neighbours for their window whether or not their edges are open.
- A frozen multicast's double fault during the forwarding half: a relay prunes as the inbound README
  states under "Which children a relay owns", so a frame can be lost when a peer that lags across a second promotion forwards over a layout outside that union and the copy to the path child
  is also lost, on a frame that carries no receipt. This follows from the code; no test pins the loss.
- A stale planned layout counts for up to 60 s: the rule owner (`resolveRtcRoomRoutingEdges`) and the dial policy
  (`selectGroupEarlyDialPeerIds`) take whatever the planned slot holds, and a planned layout that the accepted one has
  moved past stays until the planned slot is replaced or removed, at most 60 s. It costs early dials in the cap's
  lowest class and not-yet-in-sync answers to its neighbours. First, the connection-cap test
  `a promotion does not close the replaced layout's edges while early peers are still wanted`
  (`packages/tests/shared/web-rtc-group-manager-reconcile-wakes.test.ts`), whose early peers come from a planned layout
  the accepted one has moved past, is rebuilt on a newer planned layout. Then one predicate, "the planned layout
  dominates the accepted one", serves the rule owner and the dial policy.
- The browser spec of the overlap shows the hand-over, not the rule (D648). A case in which a promotion re-parents a
  browser onto an edge that is not open is not built. It needs a formation driver for more than three browsers (today's
  forms the room with `{mesh, degreeLimit 2}`, which leaves a fourth session without an edge), the shape read from
  the layouts at run time, and a bounded search for an owner request that re-parents a browser onto an edge that is
  not open: `{mesh, degreeLimit 2, meshParamK 1}` then `{tree}` adds an edge the first layout lacks and drops
  another for one set of four session ids, moves no edge for another, and with RTT reports moves session-d from
  session-b onto session-a for the fixture ids (`packages/tests/shared-server/rallar-system/topology/planning/rtc-topology-owner-tree-star-config-edges.test.ts`,
  the describe block "a mesh write then a tree write for four sessions").
- The browser spec of the overlap (`npm run test:rallar:full-stack:memory:live-rtc-3:layout-switch`) runs in no required
  gate lane. It would catch a regression of the hand-over over the served overlap, which only a browser run shows.
  It is not added because it is a 65 s live-RTC stream with timing assertions, not measured on hosted runners.
- Admission work per prepared copy: each prepared copy runs one or two admissions at every authority read, and each
  admission, a denial included, builds the authorized list and runs the rule. Measure it before changing it.
- The formation read's `pending` costs one more query per read while the
  coalesced head row is not pending: `readPendingByTopicAndContextId`
  (`packages/shared-server/queuebox/postgres/p-sql-resource-inbox-entry-reader.ts`)
  selects the group's unexpired topology-topic rows that the queue will still
  attempt. It rides the `fk_ext_bank_id` prefix of `resource_inbox_unique_k` and
  filters topic and status on those rows. Measured once with `explain analyze`
  at 10 000 retained rows: about 1 to 2 ms; no index was added. Its cost grows
  with the room's unexpired inbox rows of every topic, since only
  `fk_ext_bank_id` is indexed (`resource_inbox_unique_k`); it waits on a
  measurement at fleet scale before an index.
- `server-ordered-entry`'s last-write wait names the write by `contains` of its
  request id's sender part (`toLastWriteArrivalWait`,
  `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/server-ordered-entry.ts`),
  since the writer page's runtime identity is unknowable to the other pages. A
  suffix-anchored text operator for waits would make that match exact again.
- `RecipeRun.startedRoots`
  (`tests/playwright/rallar-black-box/full-stack-helpers.ts`) is a mutable
  array on a readonly contract, filled by `startRecipeRoot` as a side effect
  and shared by spread copies. An explicit owner of a run's started roots,
  constructed with the run and passed where roots start and where they are
  awaited, would make that visible.
- `packages/shared-test/rallar-bb-test/conformance/alm` holds 20 direct
  production files, the layout rule's limit
  (`directTypeScriptFileCount` in `scripts/repo-style-check/layout-rules.mjs`):
  the next file needs a sub-folder decision first.
- A settled cell writes its start-state grants once each
  (`toTopicGrantOnceCommand` in `granted-topic/to-topic-grant-command.ts`,
  chosen by `granted-topic/to-alm-cell-start-state.ts`), so a
  transient failure of one write, a 5xx or a 5 s timeout, fails the cell. The
  poll it replaced repeated every 250 ms for up to 90 s
  (`SUBSCRIPTION_PHASE_MS`). Waits on evidence that a start write is ever
  refused transiently; a retry would then need its own ruling.
- A reshaped cell's settle waits half the overlap the server states in
  `/api/config` (D-5), because no page states when a sender stops forwarding
  over the layout a promotion replaced; a page fact for the end of that
  forwarding window would replace the wait. The wait covers the promotion of
  the layout the page accepted when its `reshape-in-force` poll passed; a later
  promotion during the wait or the body opens a window of its own that nothing
  waits out.
- `granted-rtc-relay-only` and `granted-rtc-ordered-relay` exercise their relay
  half only when the reshaped tree puts recipient-b in the middle, which the
  session ids and RTT decide (5 of 11 sampled runs); they stay shape-agnostic
  (D-6). Declaring the shape needs a director, with its re-plans and leader
  semantics, or a preferred source in the topology config.
- The settle (D647) does not close these windows: an older presence-summary row
  expanding after the barrier (D642's outstanding-work read), an `rtt-refresh`
  promotion (`pending` never reports it), a heartbeat that drops or restores a
  session or the presence expiry reconciliation that runs every 60 s
  (`DEFAULT_PRESENCE_EXPIRY_RECONCILIATION_INTERVAL_MSECS`,
  `packages/shared-server/rallar-system/group-state/presence/reconcile-expired-group-presence.ts`),
  a page whose cache lapsed and was restored at the same revision, a page whose
  cache dropped the room after an earlier cell's `held` event and did not
  restore it, an un-tagged late event of an earlier cell that matches a wait
  carrying no key of its cell, the activation status's `coverageRate` at the
  first petition (the settle accepts either value), the same-context successor,
  which connects outside the settle, hosted combined recipes, which carry no
  settle, a role failing before a barrier (the others time out), and a cell's
  own mid-body writes. A reshaped cell's path is not one of them: its start
  state writes it, and the settle polls the room settled on it and every page's
  overlay until it is the path, then waits half the overlap `/api/config`
  states. The first three show as a revision past the floor or a refusal after the body
  began. The restored page is silent unless the restore lands on a new
  revision, since the last `held` event does not prove the room readable. The
  dropped page needs a room the family shares: a connect writes the page's
  presence session, but `presenceRevision` advances only when the room's
  presence-summary work runs, so the head's floor can equal the earlier `held`
  event's revisions; it shows as the cell's first read of the room failing on
  that page, a settle that passed on a page holding nothing, seen as that
  cell's failure. The late event shows as a wait that passes on an
  earlier cell's event: a wait's history opens at its cell's first event, and
  every event after it is a candidate, tagged or not.
