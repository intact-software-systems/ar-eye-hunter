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
- Rallar Data's write-behind store has no flush on hide:
  `RepositoryBackedRallarDataStore.flush()` exists, but nothing in
  `packages/shared-web/browser/data/` calls it on `visibilitychange`,
  `pagehide` or `freeze`, so a write still behind when a tab closes or a phone
  freezes the page can be lost. Wiring it to those three listeners, as ALM's
  page-lifecycle flush does, is small. Outside ALM.
- Rallar CRDT has no snapshot cadence under `packages/shared-web/browser/crdt/`;
  whether a document should take snapshots on a cadence is a design question
  of its own. Outside ALM.
- The server rolls out only on a `main` push that
  `scripts/hosted-rallar/distributed-validation-risk/distributed-validation-risk.mjs`
  selects for distributed validation. A push it skips ends green and leaves the
  server on the older commit until the next selected push. The push of #1261
  was skipped on 2026-12-23, and its server change went out with the next one.
  By reading the rule and running it on the tracked files, not selected:
  - in `packages/shared-server/rallar-system`: `crdt`, `auth`, `client-state`,
    `app-inbox`, `app-outbox`, nearly all of `group-state`, and `websocket`
    outside `outbox`, `router` and `targets`; also `app-data`, `queuebox` and
    `runtime-state` beside it;
  - in `packages/shared`: `alm`, `al-contracts`, `queuebox`, `resilience`;
  - in `apps/api-v1`: `src/composition`, `src/configuration`, `src/crdt`,
    `src/db`, `src/group-state`, `src/main.ts` and `prisma/`.

  Open: whether a rollout should depend on the test selection at all.
- A shared-document edit the server refuses for good (for example over `maxUpdateBytes`, unset by
  default) keeps the page's later edits from other pages, because they depend on it: 2 of 2 runs with
  a 3,000-byte limit, also after a sync and one more edit. Left as a recorded limit (D1246). Idea, not
  tested: remove the refused edit from the author's page, so that later edits no longer depend on it.
- The server ends the round of a casual Relic Hunters expedition itself when its time is over.
  Today such a round ends when every plan is in, or when a player presses "Resolve Timed-Out Round". A
  hidden tab sends its plan only after the return (D1209) and a closed tab sends none, so the others
  wait. For a tournament the server already does it (`relic-tournament-deadline.ts`): start there.
  `computeRelicRoundClose` already leaves time for the plan a page sends at the round's end (D1308).
- No CI job type-checks `apps/relic-hunters-v1/tests`. A check finds 29 real errors in 12 files (counted
  2026-12-23): `relic-planning-ai` 7, `relic-hunters-runtime` 5, `send-relic-ws-command` 3,
  `subscribe-relic-hunter-events` 3, `send-relic-planning-request` 2,
  `subscribe-relic-round-transitions` 2, `rallar-game-authority-adapter` 2, and one each in
  `lighting-presets`, `relic-tab-return`, `scene-movement`, `relic-scene-lifecycle` and
  `relic-scene-startup`. Fix them, then add the folder to a type check that CI runs.
- The WebSocket router answers a payload that can never pass (invalid JSON, or refused by its topic's
  check) with `no-route`, which a page treats as "try again". A refused Relic Hunters plan so looked
  like a silent server: the player was told after 32.3 s and 32.4 s (one run each, #1264).
  `unsupported` exists and is final. To settle first: can the answer of any topic's check change on a
  retry? Look at it together with D1182, the document edits refused without a word.
- One group-formation acceptance scenario remains unpinned in
  `docs/rallar-group-formation-architecture.md`: `pacing-sweep`, which needs a
  headless parallelism sweep over `maxConcurrentEdgeSetups`.
- Three shared-mechanism consolidations the V1c audit ranked (D278) and the
  V1c closure recorded, not selected (D420, D421 and D423–D426; the V1c step 2 proposal is in git history):
  the AL checkpoint writer and the reconnect hydrator keep their own trailing
  flush timers beside `ThrottledFlush`; about 11 serialized promise chains have
  no shared primitive; and 27 raw `setInterval` calls remain beside `startRepeating`'s 17 call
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
- Chromium now and then refuses a new peer connection's `setLocalDescription()` ("Fingerprint provided but no
  identity available"); the product repairs that with a fresh connection (RTC2, D1310). On blank pages under
  load the form without an argument was refused 49 times in 4,405 offers, and
  `setLocalDescription(await createOffer())` 0 times in 4,395. Find out whether the
  second form avoids the refusal in `qrtc-peer-connection.ts`. Open: answers were
  not measured, and the form without an argument protects against a signalling
  race, because the browser picks offer or answer as it applies it.
- All release-gate and games-gate jobs check out with `fetch-depth: 0`, which fetches every branch and
  tag: 409 MiB on 25 December 2026, against 36 MiB for the wanted commit alone. A
  crawling connection costs a job that much more time. Find per lane whether its commands read
  history or another branch, prove it by running the lane's commands on a one-commit
  clone, and fetch only the commit where they do not.
- The api-v1 formation-large and medium-scale gates
  (`.github/workflows/api-v1-formation-gate.yml`,
  `api-v1-medium-scale-gate.yml`) wait 30 s for the managed API's startup
  marker (`packages/shared-test/black-box-runner/managed-api/api-v1-managed-api-readiness.mts`),
  which a cold Bun cache can outlast (#728).
- "API v1 formation-large Postgres" fails now and then in
  `api-v1-idempotency-contract.json`, step `assertDifferentAdminPruneEvidence`
  (runs 50476989670, 51187495496, 51235025077 and 51242172584 of 19 to 23
  December, three branches). Three API processes get different prune requests
  under one request id; one wins, and the step checks that it ran once and left
  one or two APP_OUTBOX rows. A prune writes one row for each page of expired
  rows, so the count also depends on what the group-formation recipes before it
  left behind. In the last two runs the extra pages were nearly all
  `runtime-state`. Those runs had faster runners (`churn-large` in 140 and 144 s,
  155 to 169 s in five runs whose formation recipes passed); that the speed
  decides it is an inference. The step should check the winner without counting
  pages of other recipes' rows.
- "API v1 formation-large Postgres" failed once (run 51245534943, 23 December) in
  `api-v1-group-formation-managed-burst-medium.json`. Step
  `managerPlansPublication` takes the first layout whose state is `active`. In
  that run it covered 19 of the 20 sessions, so the later RTT steps that look up
  client 19 failed. The step should wait for a layout that covers every joined
  session; the large recipe reads its layout the same way.
- ALM persistence outcomes the QoS plan keeps outcome-shaped
  (`playground/alm/alm-qos-product-plan.md` §7.6): a durable owner hosted in a
  worker; a per-message persistence barrier; the Temporal polyfill leaving the
  browser bundle (an estimated 39.7 KiB brotli, D110); and the fence-snapshot
  fold (§7.3), which merges the D17 fence snapshot into the decision read.
- At a browser session, an ordered ALM track whose position rests on a
  sequence with no stored slot delivers nothing more: a held copy at the top
  of a released run that expired first, or a sequence a newer message of its
  `supersedenceKey` deleted that a release stepped over last. No delivery
  completes it, every later copy waits on it, and the strict gate (D1103) ends
  each `resync-required`, as on `main`. The WS server steps over such a
  sequence since #1176 (D1106, fourth ruling); stated in
  `docs/rallar-alm-limits.md`, "Delivery and repeats". #1185 moves a session
  past it and announces the skip, ruled 2026-12-12: "Yes, in the browser now
  (Recommended)" (its D1109).
- At the WS server, an unreceipted hop-ordered track waits behind a send that
  never arrives for as long as the origin keeps sending. A stated limit for
  1.0 ("Keep the limit for 1.0 (Recommended)", D1173). Build the bound when a
  production browser first sends hop order; D1173 holds the measured design.
- `packages/shared/api/auth.ts` keeps one module-wide session over Web Storage
  (`configuredStorageKind`, `activeStorageKind`, `memorySession`; S9-R2,
  D610). Ruled its own slice (D642): an injected session-store port, its Web
  Storage implementation in shared-web, both games moved at once, and no
  compatibility global; both games, the black-box app, Grumpy Town
  (`open-guest-match.ts`) and three api-v1 tests import the file. This is work
  outside the ALM 1.0 plan (ruled 2026-12-02, "Not an ALM 1.0 item
  (Recommended)"): no ALM mode depends on it.
- One non-test site still counts UTF-8 bytes inline beside
  `computeUtf8ByteLength` (S9-i, D612): the payload check in
  `packages/shared/api/rallar-validation.ts`. Its interface takes `unknown`, so
  touching it re-reports its `boundary.unknown` findings in the changed-style
  gate. A follow-up pull request turns it into a decoder that returns `Either`,
  updates every caller, and converts its count (ruled 2026-12-09, "Split
  out"); it starts after the open ALM pull requests merge. The CRDT (#1149)
  and fleet-report (#1148, #1147) sites are converted.
- Two copies stay beside the shared builders (S9-i, D622, D623):
  `black-box-runner/preflight/live-preflight.ts` keeps its own `mutationPath`,
  and `rallar-bb-test/browser/browser-http-requests.ts` builds a ws-ticket
  request path by hand from an injected request id. The hosted
  `scripts/hosted-rallar/controller/authenticated-ws-smoke.ts` keeps its own WS
  URL builder: the deploy workflow and the controller README copy
  `scripts/hosted-rallar/controller/.` alone to `~/rallar-controller` on the
  VM, and `03-smoke-controller.sh` runs the script from there, where no
  repository package resolves. The preflight's and the runner's mutation paths
  fold once the browser request id's grammar is confirmed. The recipe builders
  in `rallar-bb-test` (`conformance/alm/alm-conformance-session-commands.ts`,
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
- The typed-channel validators
  (`packages/shared-web/browser/messages/validate-rallar-typed-channel-policy.ts`,
  `packages/shared-web/browser/messages/publication/validate-browser-live-send.ts`)
  are candidates for `packages/shared/al-contracts` once a second runtime
  validates a channel.
- A page that sends more than about 20 messages a second loses most of its sends
  over `rtc` alone. The peer links' limit of 20 a second counts every kind of
  message together, and what it refuses has no other way. With 3 players, a full
  upload and 37 messages a second, 838 of 900 such copies never arrived in the
  five runs (row X2 of `playground/alm/alm-server-path-hold-comparison.md`, `main`
  49f0f46690). Open: whether the limit should count by kind, and how an app learns
  that it is over it.
- A page on an upload too narrow for any path loses its session, and its `live`
  sends then throw "Rallar is not connected". At 8.4 kB/s, 0.7 of what the page's
  messages need over the server, the error came in all 30 runs, and sends threw in
  14 of them. Same report, row C5. Open: whether what keeps the session alive
  should go first on a full link; the trial of D1379 did not try that either.
- ALM congestion beyond V1b: relay fanout reduction, rerouting around a backpressured
  peer, RTC unicast congestion, server-side WS backpressure and a rotating claim order.
- The browser wrapper `BrowserPublicationStages.readLane` has no product
  consumer (only its unit test reads it); give it one, or delete it with a new
  witness for the one assertion that has none. It stays (S9-R3, D611):
  `browser-publication-stages.test.ts:149` reads the lane's policy and next
  opportunity, which no report carries, and is the only pin that the owner
  hands the stage the delivery's policy and the page clock. The core stage's
  `readLane` is read by the control server's reload fixture (S1-ii).
- The hosted timing of the paced ALM cells (S1-ii, D481): a receiver that
  resolves its count more than a cadence late goes red.
- Future ALM cells on `ws` with `ack: 'none'`: `transport-accepted` is not
  delivery, so a cell that closes its sender right after a send must hold one
  cadence (as `paced-capacity` does) or ask for a receipt; a harness-level
  guard (refuse a `close` within the hold after an unreceipted send) would
  make the hold unnecessary.
- The publication stage's passes still run one at a time and a pass ends only
  once every due lane's `submit` settled (`al-outbound-publication-stage.ts`),
  so a submit held past a sibling lane's cadence delays that sibling's later
  boundaries. The lanes of one pass submit concurrently since item 26 (P12).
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
- The terminal NACK's reach (S8-i, D590): since #1027 a terminal NACK ends
  only its sender's part of a receipt, read from the stored NACK history. A
  refused class in the receipt row, and a refusal counted in the receipt
  record, are stored-row changes put to the maintainer (the ALM 1.0 plan,
  section 8, "R10, 2026-12-02").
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
- `npm run format:check` (`dprint check`) reports 494 unformatted files on
  `main` (2026-12-24). `npm run check:changed-format` stops new ones and only
  lists these (TOOL4). Format them in a commit listed in `.git-blame-ignore-revs`.
- A logically receipted RTC unicast that names no room (S8-i, D585) is refused
  `unsupported`, since no presence row can key its addressee; before Slice 8
  it was admitted. No product caller sends one; one that did degrades to WS
  under the fallback or is refused under `rtc` alone.
- A forwarded hop-end lost behind a completed relay, narrowed by #1198 (D25,
  D587) and #1207 (D1118): over a bootstrap overlay the retry re-asks the
  completed relay only once no other hop still owes, so while another next hop
  stays unconfirmed the recipient waits on it, until the receipt's retry budget
  or deadline; over a layout that does not place the recipient, no hop gets a
  retried copy for it until a layout places it.
- An RTC `receiver` or `leader` resend does not reach a session a newer layout
  places two hops below a relay, under a child that already confirmed: the relay
  passes it to nobody, and the receipt ends `receipt-exhausted` (#1245, D1161).
  Ruled a stated limit for 1.0; D1215 keeps two measured shapes of a fix and what
  the 60 s sweep below adds to it.
- A resend that reaches a relay after the volatile lane's 60 s sweep released
  the message's envelope is passed to no session a newer layout placed below the
  relay (#1245, D1161; a stated limit, D1218).
- A member that lost its own first copy and moves below a former sibling gets
  no resend: the relay's stored first copy names it visited (#1245, D1161;
  a stated limit, D1218).
- A relay without a row opens none on the copy of a new parent that is neither
  the origin nor the peer it first admitted the message from (#1245, D1161;
  a stated limit, D1218).
- A relay that passes the origin's resend of a message its own receipt already
  ended on to a session a newer layout placed below it sends the copy only: it
  opens no receipt of its own, so it never retries toward that session itself;
  only the origin's next resend serves it again (#1210, D1126; a stated
  limit, D1218).
- After a relay's own receipt ended with a child unconfirmed, the origin's
  resend that goes to that child and to a session a newer layout placed below
  the relay is refused whole, so the new session misses that resend (#1210,
  D1126; a stated limit, D1218). Serving only the new session needs one of three
  contract changes: a hop per prepared copy in `ALOutboundDispatchPlan`, the
  ended record's hops passed to the relay's planner, or one retransmission per
  hop with its own attempt identity.
- After a layout change, the retry of a `hop` or `subtree` room send over RTC does not wait for a neighbour that only
  the new layout has while its link is still closed (D1359). In one simulated history (seed 113) that neighbour never
  got the message; `main` before D1359 reached it only because another loss forced a later retry, and with every other
  link open from the start in 0 of 8 repeats. A trial of one line reached it in 8 of 8. It stays out for 1.0: it changes
  what every such retry waits for, and it was tried on this one history only.
- After a reload a stored RTC room send that has no route yet, because the page has no layout for a moment, is tried
  again every 50 ms until it has one (D1359; found by simulation, on `main` too and there more often). It could wait
  for the layout instead.
- A `local-checkpoint` RTC room send whose plan has no neighbour at all is held and never taken up again: it reaches
  nobody and ends without telling the sender (simulated, on `main` too). A `local-outbox` one is planned again.
- An ordered late joiner stalls about 8 s over RTC (found in #1207, not fixed
  there; shown on `main`'s code too): it NACKs a sequence it was never in the
  audience for beside the one it missed; the missed one is repaired at once
  but delivered only at about 9.2 to 9.8 s. Cause: the receiver ignores prior
  `0` on a track it holds at position 0
  (`packages/shared/alm/inbound/admission/is-al-ordering-track-start-owed.ts:86`;
  D527's rule against D710's held start). Owned by the ordered-delivery work
  (#1195), which reproduced it on its head (7.8 to 10.4 s) and keeps the red
  test (`ba72e5f18b`, reachable at `refs/pull/1210/head`) for a later slice. Its
  planned fix is a sender-marked "never sent to you" zero; reading an unmarked
  `0` as nothing owed is not to be built, since it would skip a conversation
  the sender has forgotten. The origin's silent refusal of the ask for a
  sequence outside the joiner's audience stays (D1118, D530).
- A page opened for the first time while no server can be reached stays on "Failed to fetch" and does not
  connect by itself once the server is back. Seen in Relic Hunters in 5 of 5 browser runs of #1379 and in one
  on `main` (2026-12-25), watched for 60 s after the return. Only a page that was connected before has a way
  back (D1205).
- Of two visible windows of one session, the older one can take the connection from the newer one after an
  outage, once (D1205). To prevent it, a page would need to know that a newer page of its session connected.
- A Relic Hunters plan pressed while the page has no connection lapses after 30 s, and the page does not say
  that it was not sent.
- A guest sees a match that starts while they enter an arena 2 to 9 s late, on `main` too. Measured on two
  cores with software drawing; how much of it is loading the models is not known.
- AR Eye Hunter and Relic Hunters say nothing when their scene stops drawing
  for good, after 5 s of failed frames (D1194). The player keeps a still
  picture while the game goes on. Tell the player, with a way to reload. Relic
  Hunters already says so when the first frame fails; AR Eye Hunter does not.
- An AR Eye joiner whose first director output arrives late misses it (Case
  C, found in #1210; shown by a scratch test on the edge-order page fixture,
  not committed): its edge-order stream starts at the later output once the
  500 ms entry window ends, with no gap reported
  (`packages/shared-web/browser/messages/edge-order/compute-edge-order-stream-step.ts:131-141`,
  `edge-order-stream-waits.ts:13`), so it asks no `requestSync`. The late copy
  (for example the WS hand-over of `director-match-started`) is then dropped
  as late (`edge-order-receiver.ts:160-162`). Only the periodic reliable
  snapshot, sent at most once a second while the arena revision changes,
  repairs the match state
  (`apps/ar-eye-hunter-v1/src/game/arena-runtime/transport/use-arena-network-transport-support.ts:16,115-195`,
  inferred), and the "Arena match started" banner is lost
  (`apps/ar-eye-hunter-v1/src/game/arena-runtime/messages/use-arena-director-message-acceptance.ts:103-123`,
  inferred).
- An AR Eye director can skip an arena snapshot for good. A snapshot held back
  by the once-a-second limit is sent only if it is still the current one when
  its timer fires (`sendReliableArenaSnapshot` in
  `apps/ar-eye-hunter-v1/src/game/arena-runtime/transport/use-arena-network-transport-support.ts`).
  Every accepted guest pose replaces it without a new revision, so with a guest
  posing it is dropped, and the other pages get that revision with the next
  change. Forced on `main` `53d2bc6c0` with the director's scene mounted, as in
  `packages/tests/ar-eye-hunter-v1/arena-frame-publication.test.ts`: publish one
  revision, publish the next 50 ms later, let a guest pose twice with score 10,
  wait 1.3 s. No snapshot is sent. The host still holds the 10 points and the
  match result gives them, because scores reach it in poses. Start with that
  case as the red test.
- A player with no direct connection (RTC) at all cannot really take part in an AR Eye Hunter match.
  The maintainer keeps that as a limit (D1325, 2026-12-24). A relay service is configured for the live
  API: measure how many such players it connects. Measured with two pages in Chromium and RTC cut off
  (D1299, 2026-12-24):
  - A player's position reaches the director over RTC alone, and the director adds a player only from
    a position. With RTC off from the start, the director's page did not show the guest within 60 s.
    After a guest's socket had been away for 3 s, 26 of its 33 judged hits were refused as
    `player-missing`. D1325 has the server load of sending positions over the WebSocket.
  - With both pages 500 ms from the server, the director's position frames, which live 1 s
    (`AL_LIVE_CHANNEL_TTL_MS`), arrived with about 0.17 s left, and the page dropped them. One hit was
    fired in 40 s; with 2 s, as a trial, 15 of 15 counted. Every live channel shares that value.
  - With RTC cut off, the server's send limit refuses about 28% of the director's messages other than its
    snapshots, announced hits among them, once it sends 9 position frames and 25 announcements a second; at 9
    and 16 about 3%, and at 9 and 10, the traffic of the browser runs, none. 25 announcements are about 10
    hits a second in the room. (Run: limiter alone, not in a browser; D1302.)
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
- The dequeue settle's residual risk (S8-ii, D597), for a send with no receipt
  row at the re-claim: one that tracks no receipt, or a WS client's `receiver`
  or `leader` send until the server's first receipt arrives. A held send's
  dequeue commits its copies, the claimed queue row's completion is lost (a
  reload between that commit and the completion), and the re-claimed dequeue
  re-plans the message; refused `unsupported` there, it ends the message, so
  the sender's handle settles `rejected` while the recipients already hold the
  copy. A send with an open receipt row, which a dispatch that committed copies
  of it or the trusted server's receipt for it opens, is told apart since item
  26 (`dequeue-open-receipt`, silent): its receipt runs on, under its
  `ack-timeout` work when the dispatch opened it, or, when the server's receipt
  opened it, with no local timer: the server's terminal receipt ends it, or else
  it lapses with the message's deadline. With no row nothing the dequeue reads
  marks the send, and its first-hop wait is not read there. The keyless freeze
  and the room limit cannot newly refuse one: the room limit since the audience
  freezes once, the keyless freeze since a sent row is signed and a signed row
  is not judged (#1047); no concrete trigger was found for the other five
  `unsupported` producers. Ruled a stated limit on 2026-12-04, "Keep as a stated
  limit (Recommended)" (plan item 26 (c)); `docs/rallar-alm-limits.md` states it
  under "Delivery and repeats". No step is planned.
- A held send frozen before it was held whose room arrives between its
  admission's plan and its sign is signed unjudged (#1047, D585): the admission
  plans before its store read and reuses that plan
  (`al-outbound-dispatch-admission.ts`, `readObservedDispatchDecision`), but the
  RTC signer reads the room cache again at sign time
  (`rtc-signed-publication-carrier.ts`, `isSignableNow`), so a plan made without
  the room is signed with it; its dequeue leaves the signed row alone and sends
  it, and the keyless recipient's receipt reads `unknown-key`, the limit #1047
  closed elsewhere. Not built in #1047: closing it needs the plan to carry the
  room it saw to the sign, which reaches the RTC planner and the dispatch plan
  contract beyond the admission and the signer; leaving a held plan unsigned
  instead breaks the held signed-frame tests (D756, D762).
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
- `apps/api-v1/test/db/concurrent-session-native-admission.test.ts` runs close
  to its 5 s limit at `d70f2f165`.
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
- A `ws` send the server leaves `not-admitted` (`storage-unavailable`) gets no
  frame from the server (S9-ii, D640). A receipted send with retries is
  written again by its first-hop wait (D677) and ends `failed`,
  `receipt-exhausted`, when its retries are spent, unless a resent copy is
  admitted; one with `ack: 'none'` or retry `none` is never resent. The client
  side, a server that answers nothing, is pinned by
  `al-outbound-first-hop-wait.test.ts`; the server's half, a socket frame its
  store cannot persist, by `ws-queue-box-server-ingress.test.ts` (#1116). No
  server store answers `storage-unavailable`: the PostgreSQL store's failed
  write throws, and the socket logs `Callback onMessage failed:` and records no
  decision. Follow-up, ruled C5's work in the review of #1116 (M3): map a
  PostgreSQL connection failure in the inbound store
  (`create-p-sql-al-runtime-stores.ts`) to `ALStorageUnavailableError`, so the
  socket answers `not-admitted` and its decision records `storage-unavailable`.
  What a relay's refusal of a
  held send means was the held-send slice's, which is built (D696–D700): a send
  the server keeps and its room then refuses is answered with the refusal's
  NACK when the refusal sends one (D698).
- `capacity-tracks`' receiver role observes nothing (S9-ii, D641): it exists
  only because every conformance scenario requires a receiver recipe and the
  sender's connect waits for one ready peer; a scenario shape without a
  receiver would remove it.
- The conformance catalog's `scenarioId === 'world-routing'` branch in
  `toScenarioTopicId` is a one-off the connect still depends on (S9-ii).
- Hosted manifest 18 carries `ordering-resync`'s changed RTC sender commands
  and has had no hosted run (S9-ii, D631): on its first run read the cost of
  the held seq 299 being retried for up to 30 s into the next cell.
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
- A server repair report per logical recipient over `ws` (S7-ii, D580): the WS
  server orders the track and is the one requester of its gaps, so the
  receivers never report a gap; a report per logical recipient would make a
  second receiver a second requester there. `repair-exhausted` itself is
  observed over `ws`: the lane cell `repair-exhausted` runs there since #934,
  where the server's renewal finds the sender's budget spent and the send ends
  `skipped`/`repair-exhausted` (D580 as amended).
- A frozen session that never subscribes after a hand-over (S6-i) stays
  expected and unconfirmed on WS when the room does not hold it connected at
  the dequeue; T1 slice 3 (#1114) records a connected one outside. R3's
  presence question.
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
- The measured cost of ordered browser sends (S4-i, D529): every ordered own
  room send now admits through IndexedDB, a sender reads up to 256 position
  rows per ordered send, and under `rtc-with-ws-fallback` the WS server's
  ordering report writes up to 256 shared position rows per WS-leg send (T1
  slice 2); none is measured. `readUsage().ordering` counts position events and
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
- A hosted four-agent manifest for the four-role topic subscription cells
  and the `granted-rtc` cells (S2-ii, D505; S3, D521): the cells name each
  role's principal, which a static hosted manifest cannot, so today only the
  local lane runs them.
- The reopened socket's presence limits (S4-ii, D531): the room
  presence connect (`connectPresence`) is refused once its socket's close is
  recorded (D793: a connect the generation policy admits that names the
  generation the session's group close high-water row records is `inactive`
  whatever its time; measured by
  `room-presence-connect-close-interleaving.test.ts`), but three cases stay
  open, each ended by presence expiry, all read from the code and not measured:
  a presence naming the generation, stamped after the close's instant, that
  commits before the close is recorded, since the cleanup ends only presence
  connected and last heartbeated at or before that instant and a survivor
  enqueues, within 90 s, a close dated at the lapse, recorded when it runs; a
  presence the generation policy admits, stamped after the recorded close,
  naming a generation older than the one the row records, as when two sockets of
  one session close newer first, as after a later socket of the session has
  closed too; and a presence naming a generation whose close row has been
  removed.
- The measured pub/sub operating envelope: subscription and permission churn,
  and slow consumers.
- The page snapshot read lists each group's publication grants after its three
  child reads, one more statement per group (running it beside them risks a
  PGlite rejection under close); one batch-selector read per group, as the
  principal list already does, would remove the extra statement (S2-i).
- Stale child rows of an expired, unpurged group (members, and now publication
  grants of principals other than the creator) surface in a group recreated
  under the same id until retirement purges them; the create would read or
  delete them in its own batch (S2-i).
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
- `packages/shared/api/group-state-delta.ts` and `authoritative-state-validation.ts` hold nearly the same
  field checks twice: 15 functions and three key lists. One copy saves 0.46 KiB brotli in `browser/rallar.ts`
  (run: a trial that had one type error left; D1331).
- The browser's floored group-state pull is not deduplicated per page
  (`reconcile-group-state-delta.ts`): each write-nothing delta that resolves a
  gap while its pull is in flight issues its own pull. A summary batch that does
  not cover its snapshot costs a pull on every page behind it and a redundant one
  on every page already level; the rate under a formation burst is unmeasured.
  Waits on a pull counter in a lane and one in-flight pull per group.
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
- Flake to watch: "API v1 medium-scale Postgres" failed once in CI in
  `api-v1-cluster-database-session-loss`, step `bobReceivesBroadcastTwo`
  ("Expected WebSocket message was not received"), at `dc7de3ea4`; the same
  recipe failed so on PR #847 at a docs-only head, and it was green in every
  local cluster run since.
  It failed so again on 2026-12-25 in "API v1 formation-large Postgres" (run
  51818002262, job 160198159890) at `5f3899871`, a head of #1390 without
  product code: seven database sessions of the second server were ended, and
  broadcast two did not reach bob there within 15 s. The job's server logs were
  not read.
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
  (D686), so the other receivers lose the receipt's remaining retries. Since
  #1027 a request is charged once however many hops report it, so a relay that
  forwards a receiver's request spends nothing of its own (D681, D692).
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
    (`ALWorkLoop`, `packages/shared/alm/work/al-work-loop.ts`) asks for a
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
    (`isALOrderingRecordLive`). Every admission on a track rewrites the row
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
- The control-server model of `repair-exhausted` records no commit for a
  repeated request number, so it states two repair commits before the
  settlement where the product commits four (each requester's repeat finds its
  attempt committed and charges nothing; D687). The model and the product agree
  on the settlement order, not on the commit count. No step ruled; for the
  maintainer.
- A send that the `ended` guard completes leaves no diagnostic and no
  settlement (`al-outbound-message-effects.ts`), so the six red runs of D688
  showed only a completed count, and the attempt the lane stated
  `attempt-started` for keeps no outcome on its handle. Its neighbours settle
  theirs `superseded` or `cancelled`, values of the attempt outcome, which has
  none for an ended message, and `message-ended` is an admission reason, not an
  outcome. Open decision: an attempt outcome for an ended message, or a
  `message-ended` diagnostic at the guard.
- A held send's lapsed row is stated `expired` by the lane that released it held
  or for a retry, from memory, in a browser, once per message, apart from a copy
  the lane never held that is released after the statement (#1057, D693).
  Still not stated: a row that lapses while no lane of a running page watches it
  (the page closed; it turned hidden or froze, or its API was unreachable for
  about 30 s, which disposes its lanes; or its lane never claimed the row), a
  hold past the lane's bound of 1,024 work rows, and any row of the WS server's
  lane. For these, and for a sent message that is never answered, a handle reads
  `expired` only when it is read.
- A complete receipt row is called a final snapshot, but a leased `ack-timeout`
  that runs after the ACK re-arms on it and `commitClearPendingAck` then
  deletes it. It predates the slice. No step ruled; for the maintainer.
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
- A claim reads past rows whose attempts are spent with no bound on how
  many, on every store (D671), and every claim walks them again; a `due` page
  returns them. No writer leaves a pending row spent, so the bound on expired
  rows (256 of a type and status in memory and IndexedDB) does not count
  them. A cost, not a correctness gap. PostgreSQL keeps no such bound on expired rows:
  its statements leave them out and the eviction deletes them every 15 s; what
  its claim read costs behind many of them is not measured.
- `okRallarValidation` (`packages/shared/api/rallar-validation.ts`) is still
  exported, and re-exported by `packages/shared/mod.ts`, but nothing outside
  its file calls it since item 26 deleted its one outside caller,
  `validateALMessageInput` (`al-validation.ts`). It was not unexported there:
  any edit to that file wakes its 20 sleeping `boundary.unknown` findings in
  the changed-range style gate, whose fix renames public validators. Unexport
  it with that rewrite.
- On a hop-ordered latest-wins RTC track a recipient can wait 7 to 10.5 s for a
  replaced message that was never sent to it, and lose the later message when
  its lifetime is shorter (R7; limits page, "Ordering"). A stated limit for 1.0
  ("State it as a limit (Recommended)", D1179). Build a fix when an application
  first needs such a track. Reading the replaced message at the recipient's
  recorded sequence, the fix named here before, does not work: by then the unsent
  copy is stored as completed, like one that was sent. D1179 holds the trial fix
  that removes part of it, and what it leaves.
- A server-originated send whose latest-wins comes only from server QoS provider
  defaults is not stamped into its `qos` (#868, D712: explicit plans never
  stamp), so a fresh WS client of such a track can ask for a sequence superseded
  before it was sent and wait for the bounded hold. A member already holding a
  position does not stall: the server records positions at dequeue (item 29's
  run (b), a pin in `ws-queue-box-server-ordered-repair.test.ts`).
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
  bound covers detection and enqueue only.
- The WS server's receipts were measured at five publishers and +5 ms per
  round trip, locally; still not run: the hosted statement latency itself,
  latencies above +5 ms, more than five publishers (so the rate at which the
  receipts stop keeping up is unknown), `main` in the five-publisher cell,
  group-state deltas themselves (stood in for by one sequenced server
  publication every 500 ms) and a higher server publication rate.
- The commits that still fence a sender whatever their message: a message end
  through the message-end bundle, each ACK window, a first-hop wait's own
  commits and a repair hint's follow-up (stated as a limit, D1145; #1200 took
  the fence off the not-yet-in-sync retry schedule). A server publication's own
  receipt windows so keep competing for the server's version row. The lever:
  the same read-derived rule for those commits.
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
  socket resumes; it does not say by which path. Read once locally on
  2026-12-08 (#1116): the cut process logs `PostgreSQL QueueBox notification
  listener subscribed again` (`subscriptions: 2`) after the cut and before the
  recipient's ACK of the second broadcast, so the listener is re-established.
  Which path carried that broadcast stays unread: the cut process records no
  `cluster-receive` and no outbox send for it before the ACK.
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
- The changed-range style check (`scripts/check-changed-repo-style.mjs`) builds the
  type-checked program of the whole head for a range that touches a navigation
  product source, and that of the whole base when a navigation finding then looks
  new. Ruled by the maintainer (2026-11-13): scan base and head in parallel.
- A queue retry's due time (`next_ts`) is written from the application clock
  (`PSqlQueueBox.releaseEntries`, `Temporal.Now.instant`) and compared with the
  database's `now()` by the claim predicate (`toEligibleRowPredicate`). Two
  clocks that disagree delay or advance a retry by their difference; the retry
  still runs, so it is latency, not correctness. It matters when the API and its
  database run on hosts whose clocks drift by more than the retry backoff, and
  not before.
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
- Relay forward observability gaps (the event is D646): a first forward dropped on the inbound side (`planForwarding`
  returns undefined) is not reported; a retried forward with no forwarding plan is reported only as `unroutable` /
  `no-route`; and a pending forward whose deadline passes is swept by the work queue before any replay, so its end is
  not reported.
- `random-k` rank order: `stableRank` (`packages/shared/al-contracts/al-policy.ts`) keeps one order for two
  peer ids of equal length that differ only in late characters, for almost every message id; ids that differ early
  flip. Pre-existing.
- Session volatile admission budget against a room stream: with `AL_VOLATILE_SESSION_MAX_ADMISSIONS` (1 000),
  `AL_VOLATILE_SESSION_INBOUND_COUNTED_LIFETIME_MS` (30 000 ms) and `AL_VOLATILE_SESSION_OWN_SHARE` (0.5), a session
  refuses an own send once the total would pass 1 000 admissions and its own count would pass 500. Own sends count
  until their deadline. At a 30 s send lifetime, three members of one room cannot each sustain more than about
  16.7 volatile messages a second; the browser spec of the overlap sends 10 a second. A workload figure for the
  publication work, not a defect of the overlap.
- Peer cap and the early dial (D646): what a full cap does to the overlap is stated in D646; admission still lists a
  replaced layout's neighbours for their window whether or not their edges are open.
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
  expanding after the barrier (the formation read states it as
  `pendingPresenceSummaryWorkCount`, which the settle does not wait on), an `rtt-refresh`
  promotion (`pending` never reports it), a heartbeat that drops or restores a
  session or the presence expiry reconciliation that runs every 60 s
  (`DEFAULT_PRESENCE_EXPIRY_RECONCILIATION_INTERVAL_MSECS`,
  `packages/shared-server/rallar-system/presence/session-expiry.ts`),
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
- Topology replay discovery (`discoverPublishers` and `initializeConsumer` in
  `p-sql-rtc-topology-replay-repository.ts`) creates a cursor on every lapsed,
  empty stream, and the next maintenance run on any server releases it
  (`releaseSafePublisherCursors`), so each kept dead stream costs every live
  consumer a cursor insert per discovery and a delete per run for about a day.
  Skipping those streams in discovery narrows two registered timer-driven
  writes; what would justify it is a measured cost of that cursor churn. It
  would not remove the need for the capture's `released` answer, since a
  publisher can still lapse, be released or be retired between a discovery and
  its capture.
- A logout does not end a session connected over HTTP (D1193, #1224). It stays
  active, in its rooms too, until it expires, 24 h by default; it keeps no
  access. The fix is one for all three forms of the HTTP connect. Logout knows
  the client and session id, but client session rows are keyed by application,
  workspace, principal, instance and session, so it needs a lookup that does not
  exist. It then needs one disconnect for each row found, inside AppInbox, that
  names the stored generation, and room presence has to follow. An HTTP connect
  in flight during the logout needs its own test. The three "active" rows of
  D1193's table are the red tests. Size not measured.
- A test wait bounded by a number of polls, not by time. `waitForPGliteQueueRow`
  in `apps/api-v1/test/db/pglite-app-inbox-test-runtime.ts` gives up after 100
  polls. In `pglite-auth-failure-atomicity.test.ts` the row waits for a password
  hash, which takes 44 to 51 of them on an idle machine (6 runs, 2026-12-23), so
  a slower hash fails it: seen on `main` and on #1224 in one container. The fix:
  bound the wait by time.
- A room that lapses from the browser's cache is never reported. `rooms.state()`
  reads as no room 60 s after the last snapshot (`BROWSER_STATE_CACHE_TTL_MS`),
  and `rooms.onChange` says nothing until another cache change emits: on `main`
  an archived room was gone from `state()` at 60.0 s and from `onChange` at
  72.4 s, before D1202's notice; after an API restart that ended the page's
  connection, `onChange` said nothing in the 70 s watched (4 runs, 2026-12-23).
  The browser caches set no `deleteExpiredIntervalMs`
  (`initialise-browser-cache-repositories.ts`); the server's do.
- A well-aimed tournament shot in AR Eye Hunter can miss because it is judged late. The server judges it
  against its own present state (`fireTournamentShot`), not the one the player saw. Do this before
  tournaments are switched on in a deployed build (`VITE_ARENA_TOURNAMENTS`); it is not part of ALM 1.0.
  Measured on `be993c781` in software-rendered Chromium with an in-memory API, no real device; the
  chance is simulated for the nearest eye, with touch assist:

  | Case                                    | Age of the aim, median / p90 | Chance to hit |
  | --------------------------------------- | ---------------------------- | ------------- |
  | Scene not drawn, 60 fps                 | 400 / 550 ms                 | 1.00          |
  | Scene not drawn, 100 ms more round trip | 750 / 900 ms                 | .79           |
  | One page, 11 to 14 fps                  | 1350 / 1650 ms               | .60           |
  | Several pages, 9 to 10 fps              | 1800 / 2150 ms               | .32           |

  First shorten the way: a shot waits for the answer to the control input before it, the network part
  rose by 130 to 170 ms for 100 ms of added round trip (a CORS preflight per shot is likely, not
  logged), and at 60 fps 12 of 230 taps were refused as `input-rate` and dropped without a word (the
  page spaces inputs 50 ms apart, the server saw 35 to 45 ms). Then draw and aim at the eyes moved
  forward to the server's present time, on the match clock of D1233.
- AR Eye Hunter holds a guest's shots for some seconds after a reconnect,
  because the director's state still counts as stale
  (`use-arena-combat-actions.ts`, `!director.isFresh`). Two runs with D1200:
  shots at 2.4 and 6.2 to 6.7 s were dropped, the one at 9.9 s was sent; without
  it, 7.0 s dropped and 10.0 s sent (2026-12-23). The test tries a shot about
  every 3.5 s. The cause was not looked for.
- AR Eye Hunter can show the arena its player just left again until the next connection, when the platform reports its
  rooms between Leave without a connection and the page's change to "rejoining" (`rooms.onChange` in
  `start-arena-session-subscriptions.ts`). Forced in a test on 2026-12-25, not seen in a browser.
- A leave of a room could name the stay it means. Today it belongs to the account: someone who left on a device without a
  network, and then entered the same room on another one, is taken out of it when the first device tells its leave
  (D1415). The page keeps such a leave for AR Eye Hunter and Relic Hunters (D1205). A repair gives the leave the stay it
  ends, and the server ends no later one; it concerns every game, and starts with a red test on the route.
- Grumpy Town goes on reading a room that is gone about once a second, for all of the 240 s watched
  (2026-12-24, on `main` and with D1202). `OnlineMatch.reconcile` stops the match only when
  `rooms.selected()` is empty, and that still names an archived room after `rooms.current()` is empty.
- No game tells a registered player why the room went away. The page shows its start view 1 to 2 s after an
  archive or a deletion, also in the middle of a round; only a guest and a removed player get a reason.
- Relic Hunters does not come back by itself after a longer server failure. With
  the page offline for 2 s and then every API answer 503 for 20 s, it shows
  "This tab was disconnected" with a button to reconnect: 3 of 3 runs with D1296,
  2 of 2 without (2026-12-24). Dropworks came back 5.8 s after the failure ended,
  Grumpy Town 18.3 s and AR Eye Hunter 5.1 s, one run each. Which lengths of
  failure each game survives, and why they differ, is not measured. A hosted
  restart lasts 9 to 13 s, so 10 s has to work in all four.
- A guest in Relic Hunters gets no planning companion (D1305). The page asks the
  server for a suggestion over the socket, which carries no game message of a
  guest. Offering it needs a REST way to ask for one, or the page's local
  companion alone, which a production build does not have.
- A guest's page lacks the RTC manager's periodic reconcile wake (read in code, no fault seen). An account's
  page gets it from its own client heartbeat (`trackClientChange` in `browser-state-cache-lifecycle.ts`), which a
  guest does not send. After #1289, measure it: a booked guest whose direct link dies silently, does it come back as
  an account's does?
- Grumpy Town rebuilds an account host's lobby on every room change: the roster (`render-room.ts`), "Find players" and
  the friends results (`online-panels.ts`). Its page renews every second, so a focused button there loses its focus each
  second. Read in code, on `main` too. The repair is the one the temporary town's roster got: replace a list only when
  it changed (`temporary-town-management.ts`).
- Relic Hunters reads its expedition's snapshot before it re-enters the same
  room, and decides nothing from it there (`changeFromCheckedRoom` in
  `change-relic-room.ts`). It is part of the about one second longer that D1200
  states after a 25 s outage. What leaving it out would save is not measured.
- A browser cleanup sweep that observes another context's reset of an ALM
  database leaves the next connect's stores reporting `restored`, not
  `storage-reset`. The sweep's open reports the reset under the database name
  and records the database as `'opened'` in the document map
  (`initAdmissionStorageOpening` in
  `packages/shared/alm/open-indexed-db-admission-database.ts`), so the next
  connect's open finds it `existing`: the store's reset sink never fires and
  `storageResets.notify` in `packages/shared/alm/al-runtime-stores.ts` never
  runs. Read from the code, not run; on `main` before the C2-a reclaim, which
  handles only its own `schema-mismatch` reset this way. It needs a red test
  before any change.
- AR Eye Hunter's top bar does not fit a phone held upright. At 390x844 and 360x640 "Diag" lies outside the right
  edge, so diagnostics and "Request sync" cannot be reached, and "Ops" covers part of the audio button. Held
  sideways (844x390) all are free (2026-12-25). The scene asks the player to rotate the phone, so decide first
  whether upright use of the menus is meant.
- AR Eye Hunter: an arena link opened while a leave is in flight joins at once,
  and when the leave lands last the player is left outside with no message.
  Page and server agree, so no wrong state is shown. Five browser runs on the
  real server on 2026-12-23, a guest leaving and entering the same arena: with
  the leave held until the join was committed (2 runs) the guest ended outside;
  with nothing held (3 runs) the leave was done before the join and the guest
  was inside. A leave took 1.3 to 1.8 s, which is the window; opening a link
  within it without holding the leave was not tried. Follow-up: the rule Relic
  Hunters has (D1171), the entry waits for the leave.
- Relic Hunters: after a short connection loss (2 s measured, 12 of 12 runs, before and after #1265) the page shows
  "No Expedition" for 0.2 to 0.4 s before the game is back. It should keep showing the last game while it returns.
  Cause not looked for.
- The browser's capture fence after missing storage holds on an incidental
  pause, not on anything awaited. In
  `packages/tests/shared-web/connection/browser-rtc-capture-acquisition.test.ts`
  ("fences capture after missing storage with replaced authentication") the
  authentication replacement is queued as a microtask during the synchronous
  storage read, and the send fails only because
  `await this.writeStorageAdmission(delivery)` in
  `packages/shared-web/browser/messages/browser-rallar-message-dispatch.ts`
  yields one turn before the fence is read. Shown by a break on #1195's branch:
  a synchronous downgrade fails the four cases, the same plus one
  `await Promise.resolve()` passes all 45. On `main` too. Either the test
  changes authentication at a real await, as its "unavailable" case does, or the
  downgrade reads the fence after an await on what can change it.
- The ALM lane's log hides why a cell with a page reload failed: it prints "no
  message", because a reload pair carries its error in `result.error`, and
  `toControlErrorSummary` in
  `tests/playwright/rallar-black-box/full-stack-helpers.ts` is given only the
  top-level `error`. The failing step is in the lane's `alm-<carrier>-full.json`.
  It showed so for `edge-order-late-join` over `rtc`, red in 1 of 26 runs on
  `main` and 3 of 64 on pull requests from 2026-12-20 to 2026-12-23. That cell's
  own fault is repaired (#1302), from the events of one other red and local
  runs; that these four stopped at the same step is not shown.
- ALM sending page's main thread, paused with the browser hop-order sender
  work (D1129): on slow hosted runners (38 to 42 ms/op) #1211 measured a
  relayed gap repair leaving 18 to 23 s after the request, with the page's
  main thread late for 80 to 86 % of every outbound step. Profile what
  occupies it before choosing a change. The phase diagnostics for that
  (commit-phase repair-hint timings, the control-admission phase split) are
  not on `main`: no reader in the repository, +0.7 KiB in each bundle. Their
  code and tests are on #1215 at `df1fa4f2ff` and `ba84154c61`. Reopens with
  D1129.
- A Grumpy Town test waits at most one second:
  `packages/tests/grumpy-town/open-guest-invitation-activation-failure.test.ts`
  uses `vi.waitFor` with its default limit. It failed once in a whole unit run
  while other suites used the machine, and passed 3 of 3 alone. Give it a limit
  that a busy runner meets.
- Rate limit answers outside room entry, left as they are by #1258. By reading,
  not measured, except the presence restore.
  - These 429 answers state the whole window in `Retry-After`, where a bucket
    that refills continuously often frees a place far sooner: the blanket
    `/api/state` limit on client-state writes, parties, friends, tournaments,
    matchmaking, temporary rooms, sign-in, registration, the WebSocket ticket,
    and AR Eye Hunter's arena input. The blanket limit's other `/api/state`
    routes and the ICE route state no wait at all.
    `RateLimiter.computeWaitMsAt` gives the real one.
  - These clients repeat a request at once after a 429, whatever wait it states:
    parties, friends, tournaments, matchmaking, scheduled sessions, the room
    move requests, AR Eye Hunter's arena input, selected view watches, and the
    room presence restore after a reconnect. `Command`'s `retryDelayMs` with
    `computeRateLimitRetryDelayMs` is the wait room operations use.
  - The presence restore, measured on 2026-12-22 because everyone reconnects
    together after a server restart: `SelectedRoomRecovery` against one real
    API process (in-memory, default limits, clients without a socket). All of
    20 and all of 100 clients in one room sent one presence request each and
    none was refused, in eight runs. The last was present after 2.3 to 3.8 s
    with 20 and 20 to 27 s with 100. The room's limit (1,200 a minute, so 20 a
    second) could not be spent on purpose: that process answered about 12
    connects a second. If one is refused, by reading, the client sends up to six
    requests at once and then backs off from 1 s to 30 s with no random part.
  - AR Eye Hunter's automatic return knows only the refusals it received itself.
    A join refused on the first connect or through a button, followed by a tab
    switch within the stated wait (about a second), is repeated at once; shown
    in a test with a stated wait of 30 s.
- `npm run check:direct-writes` computes a row family only from an exported key
  builder, so a store that builds a key inline adds a kind of row the check does
  not see. Four kinds of the inbound admission store are named in the registry's
  text for that reason (`dedup`, `claim`, `ordering`, `delivered`); all are covered
  by the approval of 2026-11-29. Either the check reads inline keys, or those keys
  move to exported builders with an entry each. No unrecorded server write was
  found when this was looked for on 2026-12-23.
- A relayed, receipted message with no lifetime can stop the volatile inbound
  sweep. A child's ACK or outside-audience NACK rewrites the pending row to end
  30 minutes after it (`compute-al-inbound-control-admission.ts`,
  `compute-al-inbound-nack-admission.ts`), while the envelope keeps the end it
  got at admission. With another child still owed, the row outlives the envelope
  and each sweep throws `Inbound dependency has no canonical envelope` until the
  row ends. Finished envelopes stay until their own expiry; 738 of 738 messages
  sent through the window were delivered. Run in the store on 2026-12-23, below
  the RTC decoder. No sender was found that reaches it: a browser relays only
  over RTC, where a room send needs its origin's proof, and a proof without an
  expiry does not decode. Latent, so not a stated limit. Dropworks' own transport
  was not traced. A repair keeps the row's existing end on a rewrite, and starts
  with a red test.
- In a Grumpy Town lobby a start that is lost when the host loses sight of a player could wait up to 10 s for the same
  players to be ready again, instead of asking the host to press again (option A of D1411). Not chosen: it needs a time
  limit, and a round can start by itself. With five server stalls of 1.8 s in a row a second press was needed in 7 of 60
  runs.
- In Grumpy Town the "Ready" of a player who only watches the round is not always kept for the next lobby (D1411). A
  "Not ready" from a page that lost its graphics and its connection for less than the host notices is never sent, so the
  next round can start with that page. A press that crosses "New round" is lost, and the page then does not count as safe
  to reload until the next press. The page copies what the new lobby shows and not what the player chose
  (`pending-choice.ts`, `resolveReadyChoiceInLobby`). Reproduced in the simulated town on 2026-12-27; the first two are
  older than D1411. A repair carries the choice itself into the new lobby and starts with a red test.
- A player of Grumpy Town whose session has ended and who presses "Join town" gets the sign-in form without a reason:
  room entry takes the server's 401 as a failed entry. Found with a scratch test in the review of D1410 on 2026-12-27;
  by reading it is older than that change.
- Grumpy Town does not say why it cannot connect (`town-connection-notice.ts`): a player
  refused for a slow connection reads "Grumpy Town could not be
  reached." and not that the connection is too slow. Read in code (D1199, #1268).
- Should AR Eye Hunter bring a player back into their arena after a reload when they also have a scheduled session open in
  the panel? Creating a session opens it too. The page then keeps the session's preview as its destination and not the
  arena. The player stands outside; the page tells them only about the session ("You are a room member. Enter the lobby when
  it opens…") and not about the arena. "Return" under "Recent rooms" brings them back in one press. Seen in Chromium on
  `main` without any outage: 3 of 3 reloads, "Return" tried once. Relic Hunters enters its room again in the same case, 2 of
  2. Found on 2026-12-27 while testing #1456.
- Dropworks, as decided by the coordinating session and not as a defect (D1412): a page opened while the server is down
  tries its first connect once (`enter-workshop.ts`, `startWorkshopSession`, read in code and not run). The other three
  games go on trying.
- Dropworks shows "Waiting for the host to reconnect…" also when the player's own
  connection is the lost one. It should name the player's own connection. Seen in
  slow-network browser runs on 2026-12-23 (D1199, #1268).
- Judge a clock answer by when it reached the browser, not by when a busy page
  read it. At a round trip of 0.85 s, AR Eye Hunter's slow guest was refused in
  1 of 60 entries with a prototype and in 3 of 60 without it, which can be
  chance. Missing: enough entries to tell them apart, and two of three planned
  rounds of the three-game runs. The prototype read the browser's resource
  timing: four files in `shared-web`, no server change (D1199, #1268).
- `connect()` and `start()` ignore, without a word, options that differ from
  those of the connection they join (`session-connection-lifecycle.ts`): custom
  `dataChannelLanes` are lost when another operation connected first (D1213).
- In a Grumpy Town round of two, a guest who is cut off and back just before the round ends (28.5 s after the loss) often
  finds it ended although both are there, and its screen can stay on "Connection paused" while the host plays on. Two
  causes: the guest reports what it confirmed last only after its own stall, so the host waits in vain; and its own
  "interrupted" mark is cleared by a later appointment only, not when the same host goes on
  (`town-match-recovery-window.ts`, `confirm`). A repair was built and reviewed, and not taken over: it replaces a rule
  that `town-match-recovery-window.test.ts` holds on purpose, and browsers showed no benefit (decided by the coordinating
  session, 2026-12-26). The rule came with the first version (#832), with no reason found.
  - Simulation only, 324 runs, the round goes on for both:

    | Guest back after | Now       | With the repair |
    | ---------------- | --------- | --------------- |
    | 27.0 to 28.1 s   | 46 of 144 | 108 of 144      |
    | 28.2 to 29.6 s   | 2 of 180  | 36 of 180       |

    The screen stayed paused in 25 of the 324 now and in none with it. No round that goes on now was lost.
  - Chromium, by the time the guest's socket was open again:

    | Socket open | Now      | With the repair |
    | ----------- | -------- | --------------- |
    | by 27.7 s   | 17 of 20 | 7 of 8          |
    | later       | 0 of 7   | 0 of 3          |

    The paused screen occurred in no browser run.
  - The design: a guest remembers the state its host named last in a `recover` message, and reports its own confirmed state
    without waiting while the two are the same and the round runs; and any state that is confirmed clears a guest's mark, a
    host's never. Both are needed: with the second alone the guest looks well, reports nothing, and the host ends the round
    2 s later.
  - Its known price: a guest whose host has given up too can see the running round for up to 2 s before "Round
    interrupted".
  - To be taken up again if a screen that stays paused is seen in a browser, or if a browser series shows the gain.
- Grumpy Town does not tell the players who stayed who is missing. While one of two is cut off, the other's screen still
  says "2 friends in town" (browser runs of 2026-12-25, D1376).
- Grumpy Town pauses for the players who stayed when an absent one returns.
  After the old host's outage ended, the other two pages showed "Connection
  paused" for 6.2 to 7.8 s at the longest (4 of 4 runs on `main` 2eb95672d, 25 s
  watched from the network's return, three software-rendered pages on one
  machine, 2026-12-23). With #1263 it was 3.4 to 3.9 s in three runs and 7.4 s
  in one. In some runs a page that stayed briefly read a roster without one
  member just before it paused. The cause was not looked for.
- A realtime send ignores three of the options its type admits.
  `RallarRealtimeSendOptions` takes `expiresAtEpochMs`, `onSettled` and `signal`
  from `RtcDataChannelSendOptions`, but `browser-realtime-send-runtime.ts` passes
  on only `key`, `maxAgeMs` and `now`; `signal` stops only a room send that waits
  for a ready lane. An app that sets the others gets no error. Either they are
  passed on or the type stops offering them. Read in code on 2026-12-23, after
  #1248's session named it; not run.
- The whole list of friends and invitations disappears while one read of it
  fails, and the player sees a technical text, after a timeout "Command timed
  out after 10000 ms", until a later read succeeds. The page retries by itself
  after a timeout, a lost connection or a server failure, not after others.
  `readCurrent` in
  `packages/shared-web/browser/api/authenticated-resource.ts` clears the view
  when a read fails, unless a streamed view replaced it meanwhile, so the other
  account views built on it do the same. A kept list, marked as old, would
  serve the player better; `clears private views after a failed read` in
  `packages/tests/shared-web/friends/rallar-friends.test.ts` now expects the
  cleared one. Seen in a failed CI browser run and on purpose by
  holding one read for over 10 s (`main` a5148bdd, 2026-12-23).
- `tests/playwright/game-assets/pillar.spec.ts` checks that each model file is
  requested once, which holds only while the test ends early: with a 3 s wait
  added before the check, its corrupt-model case failed 19 of 25 runs, 5
  distinct files in 6 requests, against 0 of 29 without the wait (2026-12-23).
  The suite is run by hand only (`tests/manual-suites.json`). Whether the
  second request is an intended retry was not looked for. The case also clicks
  the arena without `clickArenaCanvas`, so it keeps the pointer locked; with
  that helper alone the check failed 3 of 30 runs, so repair the check first.
- A receipt count that is lost and not counted as lost, which no path of this
  repository's server was found to reach (D1232). An ACK written ahead by a
  recipient the head names never sent commits after the head opened and after
  the server's `not-sent` record read no row; the `not-sent` loses its insert
  to a row it should have replaced and answers `repeated`. Shown with real
  PostgreSQL transactions, 3 of 3 runs. Such a receipt ends `timed-out` either
  way; only its outside-audience list lacks the recipient. The server's own
  fan-out cannot reach it, since a row's audience never holds a never-sent
  recipient. A rule added with `router.proxy(...)`, or a handler's
  `context.proxy`, publishes the same message id to a freshly read audience
  and might; that is read in the code, not shown. The fix, built, reviewed and
  dropped for want of a case: after a lost write
  `ALReceiptRecord.writeConfirmation` reads the head beside the row and answers
  `conflict` when `isReplacedByConfirmation` holds, with no new write; it still
  needs a test that an ordinary `not-sent` that loses its write stays
  `repeated`. With no head at the re-read the loss cannot be told from a
  genuine ACK.
- The direct-write register's `basis` lines for the ALM queue writes still say
  "the three stores under review", and so does one message of
  `npm run check:direct-writes` in the singular
  (`scripts/direct-write-check/compute-direct-write-findings.mjs`). The three
  stores are `approved` since D1232 (2026-12-23). Wording only: no write, class
  or count changes. Left alone because a change to the register needs the
  maintainer's own yes.
- The black-box page has the fault of D1291: open across a rollout, it goes blank when it loads a later
  part (3 of 3 runs, 2026-12-23). The controller serves it and answers a missing file with 404. Keep the
  older builds' files there too, or load the parts with the page. `scripts/keep-older-page-files` reads
  the older files from a live site and is not tied to Cloudflare.
- Hold incoming messages while the server time is in doubt. A device clock that
  jumps forward by about 1.5 s or more ends the page's connection once (D1199).
  Keeping the connection and asking for a fresh reading was tried and dropped:
  messages that arrive before the reading are lost, a new room layout among
  them. It needs both carriers to hold incoming messages in order until the time
  is known, and every direct reader of the time, apps included, to tell this
  state from a lost connection.
- A page could hold back a dead-link report while its layout is a star, where no
  plan follows it. It would save about 7 rows a report and two planning
  works. The first tree after it may then use the dead connection for a moment.
- A page that comes back with a new stay of its own, as after its server stopped,
  counts every neighbour as new. A lane that had already closed then gets the 10 s
  of one that never opened, not 1.5 s. Seen 9 times in 24 browser runs of a clean
  server stop (#1289); another page reported in time each time, so no player missed
  updates for it, but a second layout can follow. A shorter time must not report a
  neighbour that this page has only just begun to dial again.
- The bounds of the room messages that wait for a late room state (D1326: 64 copies for a neighbour, 128 for a room, 256
  for the page) are too low for the page that hosts a full AR Eye Hunter match. Counted on 2026-12-25 with the server's
  own planner and the page's own classes, a tree of 16 players, all firing, the state 1.7 s late: one neighbour brings
  190 shots, or 330 messages with the relayed positions. An ordinary page reaches 34 at most, because a page sends 20 of
  its own a second. What is refused is mostly sent again, so shots come late rather than never. Bounds of 256, 512 and
  1,024 hold the shots. To settle first: a room of 16 is a mesh by default, where several copies of one message wait side
  by side (counted: at most 2, in a mesh of 7), and what more waiting messages cost a slow page (D1355, D1373). A log line that
  names the bound that was reached belongs with it.
- The plan record's cause `dead-link-end`, the fields that feed it and the ten
  minutes an ended report's row stays serve only to name that cause. Removing
  them changes the stored record and the published list of causes.
- 30 test files under `packages/tests/shared-server` wait on the product's 500 ms AppInbox poll, because their
  services have no completion notifications: 99 s idle in unit shard 2 and 15 s in shard 1, spread over the
  workers (2026-12-25). `TEST_APP_INBOX_RESULT_WAIT` removes the wait. It does not shorten the gate today, since
  the unit jobs end 9 to 13 minutes before the last test job.
- Six cases of `packages/tests/shared/services/ws-queue-box-server-ws-leg-carrier-prior-passed.test.ts`
  ("delivers the copies released after one that expires before its dispatch") let chat-2 reach the server
  4 to 20 ms before chat-4 expires. On a loaded machine it arrives after the expiry: 439 of 1,152 cases
  with 16 processes at once, none of 24 on a quiet one (2026-12-24). Such a case passes without testing
  its point. The arrival is timed by the real clock. A server clock the test holds, as it now holds the
  origin's, may make it certain: the server's stores and service take a clock. Not tried.
- A layout stored without a push silences the automatic work that follows with the same content: that work ends as
  `skipped-fingerprint` and announces nothing. An explicit pushing reconfigure is not skipped. This was half the cause
  of job 160013770082 (2026-12-25): the layout was stored with `publish: false` at 09:12:41.163Z, the later work was
  skipped at 09:12:42.186Z and 09:12:42.193Z, and a member whose socket had opened just before the store got no layout
  in the 15 s the recipe waited. Only recipes and the replay proof store without a push today; no app does, though the
  API accepts it from any caller. Not shown on a real page, which also reads the layout after connecting.
- Closing the connections of a lost server can be made faster (option C of D1341). Each close reads the
  sessions of everybody who shares a room with its player, so the time grows with the rooms. Measured on one
  machine, two runs each, from the loss to the last close:

  | Lost connections | Rooms                    | Time          |
  | ---------------- | ------------------------ | ------------- |
  | 1,000            | all in the same two      | 57.5 / 58.9 s |
  | 500              | all in the same two      | 21.4 / 18.9 s |
  | 250              | all in the same two      | 8.9 / 9.6 s   |
  | 1,000            | 100 connections per room | 28.2 / 29.1 s |
  | 1,000            | 20 connections per room  | 34.1 / 24.8 s |

  #1010's trials: about 40 % less without the session read, and 13 s with the whole audience read taken out.
  Connecting reads the same audience: with 1,000 members in the same two rooms, 25 connects at once took
  1.1 / 1.3 s when nobody was connected and 1.8 / 2.2 s when 975 were. In rooms of 100 they took about 0.5 s
  throughout. Option C alters who is told when a player drops, so notices could go missing, and it helps
  only with many hundreds of players in the same rooms. A room holds 256 by default.
- Give the "Reconnecting..." panel of AR Eye Hunter a text for each of its two states, or let a player shoot
  in both. While the arena is rejoined, clicks are refused: 34 in 10 forced rejoins, for 1.1 to 3.2 s after the
  panel appeared. In a long network cut they are accepted: all 651 clicks made under the panel fired on the
  player's own screen. Whether those shots count for the other player was not measured. On screens up to 710 px
  wide the panel is hidden (`.arena-blocker` in `apps/ar-eye-hunter-v1/src/styles.css`); the label at the top
  and a notice say "Rejoining arena...". Under heavy load no click was refused with #1268 (0 of 18; 12 of 15
  without).
- AR Eye Hunter's results can lack the points of a player who is away when a match ends. Two players, a one-minute
  match, everything cut for 70 s, main 54dd1416f, 2026-12-25: with the guest away, the guest's row and 18 points were
  missing from the results on both pages (2 of 2). With the host away, the host's page showed 18 points for the host and
  the other page 0 (2 of 2). The cause was not looked for.
- In AR Eye Hunter two pages act as the director while the director is away without any connection: the absent page keeps
  the role, and another takes it over. Main 54dd1416f, 2026-12-25: 41 to 51 s with two players (8 runs), 32 to 58 s with
  three (4 runs), in all 12 runs; never after the return. What a player sees of it was not measured.
- Relic Hunters shows its player a raw technical text during an outage: "$.roomRef: Room-scoped WS messages require a
  scoped roomRef." It appears 52 to 54 s after the connection is lost and goes 1 to 4 s after it is back: in all 14 runs
  of 70 and 100 s in which a page logged its notices (2026-12-25, two players in Chromium; 2 runs on main 3c7b9913e, 12
  with D1363). The player should read that the connection is lost and that the game is trying to return. What sends the
  message was not looked for.
- Three errors are read out twice by a screen reader, because two alerts on the page show the same text (D1335): in AR Eye
  Hunter a refused rematch while Ops is open, in Relic Hunters a failed room refresh and a room that could not be created.
- Grumpy Town's lobby shows the other player by an id instead of the name after "New round" (seen on main eba7e396e,
  2026-12-25). The cause was not looked for.
- Grumpy Town could end a round at once on a page that a second page of the same player replaced, instead of after about
  29 s: it waits for an agreement in vain. Read in code only.
- Shorten the 9 to 12 s that a message with a receipt can take over `rtc-with-ws-fallback` right after its sender's connection
  dropped (D1366, which has the table). Two causes:
  - Another player joins or leaves at that moment. A page refuses the message for good, and it goes to WS only when its
    receipt has run out. A prototype handed it over at the refusal: over 5 s fell from 95 of 212 deliveries to 0 of 212,
    the longest from 11.8 to 4.1 s. It is one more case in `resolve-al-delivery-fallback-trigger.ts` (an `acknowledgement`
    that names refused recipients). Before it is built: 15 of 326 messages read `expired` although everyone still there
    had them, and ordered streams got slower when the layout was late too.
  - Three of six players are dropped at once: 10 of 343 deliveries took over 5 s, up to 9.0 s. The cause is not known, and
    the prototype does not help (13 of 378).
- Shorten the silence when a player who passes updates on closes the tab. In a room of 15 pages in a tree, one update a
  second each, 759 closings in 40 runs (2026-12-25, one machine with 4 cores, `main` with and without D1354):
  - 111 closings, about 1 in 7, came with silences over 2.5 s, where 1 s is normal: 3.0 s in the median, 5.2 s at the
    longest. In the median 14 pairs of players lost sight of each other, at most 91. In 33 of the 111 a second page
    closed within the same 3 s.
  - It depends on the place in the tree: 12 of 478 closings of a page with at most one neighbour, 99 of 281 of one with
    two or more.
  - Noticing is fast: the first neighbour saw its link closed after 0.06 s. The first layout without the page came from
    the server after 0.94 s and was in use at a silent page 0.36 s later. The silence ended another 1.06 s after that,
    which includes waiting for the next update (medians, which do not add up). How much of it is a new link opening was
    not split.
  - A page that leaves with `rooms.leave` passes updates on until the layout without it is there (D1038). A closed tab
    does not: no `pagehide` listener of `packages/shared-web/browser` leaves the room (read in the code). A page that
    closes cannot wait, so the time to win is in the new layout and the links it needs.
  - Not measured: a faster stream, and whether the updates of the gap could have gone another way.
- Relic Hunters' room list can show "1 player" for a room its owner has just left. It was still so 14 s after the leave in
  13 of 20 leaves, and in 7 more it corrected itself after at most 35 s (Chromium, in-memory server, 2026-12-26). AR Eye
  Hunter reads the room list after a leave: 0 of 20. The page already reads the right answer when it leaves:
  `readObservedRoom` in `packages/shared-web/browser/state-read/observed-room.ts` gets the room without sessions and
  returns only its settings. Offering that snapshot to the page's room copy would correct the row and may cost no request.
- AR Eye Hunter, a guest with a weak uplink: at 240 kbit/s 2 to 8% of its
  positions and 7 to 26% of its shots reached the director within 1 s (four
  runs on `ae5320929f`, three players, `playground/alm/alm-severe-baseline.md`).
  Its realtime lanes fill the uplink: it sends its position to each player and
  once more to the director. ALM's channel stays small, so the switch to the server path that was
  tried there never fired. No step ruled; for the maintainer.
- After 1.0: remove repeat checks in the games that the platform or a second
  check already covers (counted 2026-12-26). In AR Eye, the hit filter and the
  pickup filter in `use-arena-state-acceptance.ts`; the list
  `pickupAcceptances` is read by tests only and can go with its filter. In the
  game layer, the repeat check in `rallar-game-intent-sequences.ts`: an intent
  is one message with one id on every carrier, and a tab hands it over once.
  Its reason is D93 (the tests call it C10): the director must keep accepting
  intents out of order, so keep that when the check goes. Five tests feed the
  check directly and go or move with it. Then pass received shots and hits to
  the scene once instead of walking a kept list at each frame, which removes
  the checks in `arena-peer-view.ts` and `arena-scene-step.ts`. About 75 lines
  without the last step, an estimate.
- After the release with D1388, once no older build runs and the rows it wrote
  are gone (a day at the default lifetimes): remove the read of the old dedup
  field, `FORMER_DEDUP_OPTIONS` in `decode-al-inbound-plan.ts` with the second
  parameter of `assertPersistedALQos`, its test, and the exception in
  `docs/rallar-alm-upgrade-rule.md`.
- A page that has retained an ALM message after three lost writes refuses a
  second relay's copy of it as `ALAdmissionCorruptionError`: `retainPending` in
  `al-inbound-message-admission.ts` compares the copies with
  `diagnostics.visitedPeerIds`, which differs by path. A player loses nothing;
  an error is left on the console. Not seen in Chromium without forced lost
  writes. Cause and figures are in `playground/alm/alm-shed-trial.md`, which names
  the commit that holds the failing tests.
