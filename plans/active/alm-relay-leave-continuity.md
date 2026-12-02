# ALM relay leave: no live frame lost behind a relay that leaves (item 22)

This is queue item 22 of `plans/active/alm-v1-production-readiness.md`, finding P1, added by #995. It is a
design and its build. The maintainer ruled on 2026-11-30: "Start the design now (Recommended)". The eight questions in
section 6 were ruled on 2026-11-30 and 2026-12-02, each as recommended. The build is in this pull request (section 8).

Read on `main` at `65ef0d5d2`.

- **[run]** means it was observed in a test run.
- **[read]** means the code was read; the file and line are given.

## 1. The finding

Over `rtc`, a room member that relays live frames in the accepted tree layout calls `rooms.leave`. The subscribers
below it get no live frame until the next layout is accepted.

The local `six-agent-churn` runs of #995 measured it **[run, #995]**:

- the gap was about 0.8 to 1.6 s;
- in 8 of 10 runs a stable subscriber sat behind a churner, and each of those lost 1 to 4 frames;
- one 60-frame run failed the 0.95 delivery band.

The figures are in `packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md` on #995's branch. The point's
gate is kept, with its red run as the witness.

## 2. The reproduction

`packages/tests/shared/multicast/rtc-relay-leave-delivery.test.ts` uses the layout mesh fixture with the chain `a`
(publisher), `b` (relay), `c` (stable subscriber), on layout v1.

The new fixture helper `toOriginSnapshotAfterLeave` (`rtc-origin-overlay-fixture.ts`) builds the snapshot the remaining
members accept after a leave:

- `b`'s session is gone and its member is `left`;
- roster, presence and snapshot versions each move up by one;
- the accepted layout is still v1.

The test has two cases:

- **The relay-leave case is red on `main` [run].** `a` and `c` accept the snapshot without `b`. `b` still holds v1 and
  its lanes to `a` and `c` are still open. `a` sends one live frame (best-effort, `ack: 'none'`, volatile, 1 s TTL).
  The test asserts that `c` delivers it, and on `main` it does not:
  - `a`'s enqueue verdict is `unroutable`, `no-route`, "Skipping RTC outbound dispatch without planned transport
    messages";
  - `a` sends no copy to `b` and none to `c`;
  - `c` would answer a copy relayed by `b` with `pending`, "Awaiting room session authority";
  - `c` would admit a copy sent straight from `a`.
- **The control passes [run].** Once `a` and `c` accept the next layout `a`-`c` over an open edge, the frame arrives.

The test is the lowest boundary that shows the loss. It pins today's order of events, in which the departure reaches
the others while the accepted layout still names the relay. Section 4 says which option turns it and which replaces it.

## 3. The mechanism

### Why a leave gets no make-before-break overlap

1. **The overlap is keyed on a promotion, not on a roster change.** A replaced layout exists only once a newer layout is
   accepted (`resolve-rtc-room-routing-edges.ts:81-99, 114-127`, `resolveReplacingTransitionChain`). A leave moves the roster,
   not the layout. So for the 0.8 to 1.6 s until the replacement is promoted:
   - no replaced layout exists;
   - `previous` is `null` **[read]**.
2. **The accepted layout drops the relay at once.** Its neighbours are filtered by the snapshot's authorized sessions
   (`resolve-rtc-room-routing-edges.ts:56-58, 137-138`). Once the snapshot lacks `b`, `a`'s planner gets no neighbour on
   that branch (`to-al-layout-planning-context.ts:15`; `resolve-al-owned-child-peer-ids.ts:34-58`) **[read]**. What `a`
   does then:
   - With no other child, the frame is `no-route` (`web-rtc-overlay-multicast-manager.ts:1027-1035`) **[run]**.
   - In a larger tree, copies go only to the other subtrees. The relay's subtree gets nothing, with no drop code for it
     **[read]**.
   - A copy already planned to `b` meets `pending` at native submission. It is retried every 50 ms and expires at its
     deadline (`web-rtc-overlay-multicast-manager.ts:1106-1125`) **[read]**.
3. **The replaced layout would not help either.** Its neighbours are filtered by the same authorized sessions
   (`resolve-rtc-room-routing-edges.ts:92-94`). So after the promotion, a departed relay is no replaced-layout edge
   **[read]**.
4. **The leaver stops relaying before its lanes close.**
   - `leaveStateGroup` writes `disconnectPresence`, then the membership leave
     (`room-group-state-workflows.ts:220-227`).
   - When its own snapshot lacks its session, `acceptGroupSnapshotUpdate` removes the room's accepted and planned
     overlays and deletes the group, keeping the connections (`group-snapshot-rtc-sync.ts:52-56`).
   - Its inbound admission judges itself as `pending` and answers upstream `not-yet-in-sync`
     (`rtc-room-snapshot-admission.ts:263-272`; `resolve-rtc-room-peer-denial.ts:40-42`).
   - The lanes are retained and close only at the transport teardown (`retained-peer-connections.ts:121-137`).
   - "The lanes closed at once" in #995's note is therefore the relay ending its forwarding, not an RTC close **[read]**.
5. **The receiver refuses a departed relay** with `pending` (`resolve-rtc-room-peer-denial.ts:42`) **[run]**.
6. **The server takes 0.8 to 1.6 s to replace the layout.** Each step is [read]:
   - The presence disconnect and the departure are two AppInbox commands. Each writes a presence-summary outbox entry
     (`group-mutation-result.ts:408-437`).
   - The summary worker enqueues the coalesced topology work (`group-presence-summary-effects.ts:297-330`).
   - That work is due at the later of the debounce window and the planned layout's age floor: 500 ms debounce, extended
     by the second command, at most 4,500 ms, and a 1,000 ms floor
     (`rtc-topology-coalesced-group-revision-work.ts:96-114`; `defaults-config.json:96-97`;
     `compute-group-activation-condition.ts:16`).
   - Membership work skips the RTT age hold (`compute-rtc-topology-work.ts:398-412`).
   - The planned layout and the promotion request are written in one transaction
     (`write-rtc-topology-publication-transaction.ts:60-96`).
   - A further worker promotes through AppInbox (`create-topology-promotion-work-handler.ts:20-36`).
   - The measured gap fits this path [run, #995].
7. **No edge reaches the subscriber sooner.** Only accepted and planned next hops are dialled, and dialling needs
   presence (`webrtc-group-dial-policy.ts:17-56`; `web-rtc-group-peer-ledger.ts:234-242`). A planned edge is "awaited":
   nothing is sent over it (`resolve-rtc-room-routing-edges.ts:39-44`) **[read]**.

### What the subscribers below see

They see nothing, and no error:

- no copy from the relay, which stopped forwarding at its own presence disconnect;
- no copy from anyone else, until the next layout is accepted at both ends and its edge is open.

A live frame is best-effort, `ack: 'none'` and volatile (`resolve-al-channel-send-defaults.ts:37-42`). It is not sent
again, and its default TTL is 1 s (`AL_LIVE_CHANNEL_TTL_MS`).

## 4. Options

Each option is weighed against the same acceptance (section 5). The bundle figures are estimates. Each slice measures
its own. `browser/rallar.ts` stands at 339.06 of 340 KiB (`packages/shared-web/bundle-budgets.json`).

### O1. The leaving relay hands its subtree on, then leaves (recommended)

A relay's leave runs in three steps:

1. **It asks to drain.** The browser sends a new AppInbox command that marks its presence session `draining`. The
   session is still an active member: it is authorized, it relays and it delivers. The topology planner leaves a
   draining session out of the next layout. Its topology work is due at once, with no debounce, as a membership arrival
   up to the expected count already is (D288).
2. **The room moves over by plain make-before-break.** Every member promotes the layout without the relay:
   - Senders forward over the replaced layout, through the still-authorized relay, for half the overlap.
   - The new edges dial and open meanwhile.
   - The relay keeps relaying over its replaced layout.
3. **It leaves.** After its own promotion of a layout without it, plus half the overlap, the relay writes
   `disconnectPresence` and the membership leave, as today.

Who it changes:

- **A member that is a leaf in its accepted layout leaves at once, unchanged.** Most leaves are leaves.
- **A kick, a ban or an expiry still ends at once.** A removed member must neither relay nor receive.

What it costs and what it does not change:

- **Trust rules: no change.** A departed peer never relays. "Left" still means "receives nothing".
- **Writes: no write outside AppInbox.** The drain is one new AppInbox command and one new presence state.
- **Multicast routing: no change.** Steps 2 and 3 are make-before-break as built (D645). The routing tests that cover
  the overlap already hold.
- **Leave latency for a relay:** the re-plan, plus half the overlap. That is about 9 s at the default 15 s overlap. It is
  bounded: a drain whose promotion has not arrived within a stated bound leaves anyway.
- **Bundle:** the browser's leave flow, the new command and the presence state's decoder. Estimated +0.4 to 0.8 KiB.
- **Wire and API:** a new presence session state in the snapshot and delta, and in
  `apps/api-v1/resources/api-v1-openapi.yaml`. Black-box recipes cover the new command (the REST rule).

Files:

- browser: `packages/shared-web/browser/rooms/leave-room.ts`, `room-group-state-workflows.ts`;
- types: `packages/shared/api/group-types.ts` (`GroupPresenceSession`);
- server: the group-state presence commands (`compute-group-presence-write.ts`), the presence-summary effects' due time
  (`group-presence-summary-effects.ts`), and the topology planning input under
  `packages/shared-server/rallar-system/topology/planning/`;
- API and recipes: `api-v1-openapi.yaml` and `packages/shared-test/black-box-runner` recipes;
- the churn point's documents.

What it does not cover:

- a tab closed or crashed mid-stream;
- a relay whose page unloads.

Those have no time to drain. They stay a stated 1.0 limit, or O3 (question 5).

**Turning the test.** The committed test pins today's event order: a departure that reaches the others while the
accepted layout still names the relay. Under O1 that order never happens for a voluntary leave. The slice will:

- rewrite the case to assert the refusal, which pins that a departed relay is never trusted;
- add, red first, a leave-workflow test: a relay drains, then departs; a leaf departs at once;
- add a mesh test: a live frame sent at each step of the drain reaches `c`.

### O2. A leave as a re-plan: the departed relay keeps relay authority through the overlap

The departure is written at once, as today. A new trust rule then applies:

- **Who keeps authority:** a session that left voluntarily (not removed, banned or expired) stays an authorized relay
  edge, but not a recipient or a sender.
- **Where:** in every layout that names it, until the overlap after the first promoted layout without it has ended.
- **The leaver:** keeps a relay-only room pipeline after its own leave. It holds its last layout, forwards and delivers
  nothing, and drops it when its forwarding half ends.
- **The server:** promotes the departure's re-plan with no debounce.

Costs:

- **Trust rules: widened (D645 changes).** A member who has left keeps receiving the room's frames, as their relay, for
  up to the re-plan plus half the overlap after `rooms.leave` returned. #1005's signatures keep content integrity, not
  confidentiality.
- **Wire:** receivers must know a departed session's principal and departure kind after its session has left
  `activeSessions`, so the snapshot carries departed sessions for the overlap.
- **Bundle:** routing edges, admission, the departed-session decoder and the leaver's relay-only mode. Estimated +1 to
  2 KiB.
- **Turning the test:** this option turns the committed test as written.

Files:

- routing and admission: `resolve-rtc-room-routing-edges.ts`, `resolve-rtc-room-peer-denial.ts`,
  `rtc-room-snapshot-admission.ts`, `resolve-rtc-room-edge-denial.ts`;
- the leaver: `group-snapshot-rtc-sync.ts`, `retained-peer-connections.ts`, `leave-room.ts`;
- the server: the snapshot shape and the presence-summary effects;
- `api-v1-openapi.yaml`.

### O3. Receiver-side gap repair

The pieces:

- Every live frame carries a per-origin sequence.
- An origin keeps each live frame for its TTL.
- A subscriber that reads a gap once its new edge opens asks for the missing frames with a NACK range for unordered
  volatile frames. The existing gap NACK needs an ordering track and stored outbound rows, so it is new work.

What it does and does not repair:

- **It repairs any loss**, including a relay that crashes.
- **It cannot repair this one within the default TTL.** The gap is 0.8 to 1.6 s and a live frame lives 1 s. Most lost
  frames expire before the new edge exists. The workload's 5 s TTL hides that.

Costs:

- **Memory:** every origin holds rate x TTL frames.
- **Wire:** a field on every live frame.
- **Bundle:** estimated +2 to 4 KiB, which needs a budget raise.

Files: `al-contract.ts`, the outbound runtime, the inbound gap machinery (`al-inbound-gap-renewal.ts`) and the
multicast manager's repair (`web-rtc-overlay-missing-recipient-repair.ts`).

### Named and not recommended: speed alone

Promoting a departure's re-plan with no debounce shrinks the gap but does not close it. Planning, promotion and dial
remain, so a 2 Hz stream still loses a frame at times, and a faster one more. It is part of O2. O1 makes it unnecessary,
since the relay keeps relaying while the plan is made.

## 5. Acceptance

- **The witness turns.** The churn point `six-agent-churn` (#995) passes in three local runs over `rtc` in a row, with
  every stable subscriber at or above the 0.95 band and no frame lost behind a churner.
  - Each run records the machine's load.
  - The churn timing is checked against the longer relay leave under O1: two cycles of 6 s present, about 9 s of drain,
    3 s away and the rejoin must fit the 45 s window. If they do not, the point's timing is the slice's to restate,
    never its gate.
- **The red-first test turns:**
  - under O2, the committed test as written;
  - under O1, the replacement tests that section 4 names, each red before its code.
- **The bundle stays inside budget,** or its raise is asked as its own question with the measured figure.
- **No existing assertion is weakened.**

## 6. Questions for the maintainer

Each is asked on its own, with the recommended option first. Each answer is recorded here word for word.

1. Which fix: O1 drain then leave (recommended); O2 the departed relay keeps authority through the overlap; O3
   receiver gap repair.
2. Under O1, when does `rooms.leave` resolve for a relay: after the departure is written, at the drain's end
   (recommended); or at once, with the drain in the background.
3. Under O1, the drain's bound: half the server's overlap, as make-before-break forwards (recommended); or a shorter
   fixed bound.
4. Under O1, the drain's state: a presence session state `draining`, written through AppInbox (recommended); or a
   member state.
5. A tab closed or crashed mid-stream: stated as a 1.0 limit (recommended); or O3 queued after this item.

### Rulings

1. 2026-11-30. Question: "Item 22 (#1011): over rtc, a relay's leave loses live frames below it for 0.8–1.6 s. The
   departure reaches the room while the accepted layout still names the relay, so the origin finds no route, and the
   relay stops forwarding at its own presence disconnect (run and read). Which fix should be built?" Options: "O1
   drain, then leave (Recommended)"; "O2 departed relay keeps authority"; "O3 receiver gap repair". Answer: "O1 drain,
   then leave (Recommended)".
2. 2026-11-30. Question: "Item 22 (#1011), O1 ruled. When a relay calls rooms.leave, it first drains: the room
   re-plans without it, and it keeps relaying for half the overlap, about 9 s at defaults. A leaf is unaffected. When
   should the rooms.leave promise resolve for a relay?" Options: "At the drain's end (Recommended)"; "At once, drain in
   background". Answer: "At the drain's end (Recommended)".
3. 2026-11-30. Question: "Item 22 (#1011), O1. How long does a draining relay keep relaying after its own promotion of
   the layout without it? (A drain whose promotion never arrives also needs a cap; the slice states it.)" Options:
   "Half the overlap (Recommended)"; "A shorter fixed bound". Answer: "Half the overlap (Recommended)".
4. 2026-11-30. Question: "Item 22 (#1011), O1. Where does the drain mark live? It is a database write through AppInbox
   either way (a new command), so no write outside AppInbox." Options: "Presence session state (Recommended)"; "Member
   state". Answer: "Presence session state (Recommended)".
5. 2026-11-30. Question: "Item 22 (#1011), O1. A relay whose tab closes or crashes mid-stream has no time to drain, so
   the subscribers below it still lose frames until the next layout (0.8–1.6 s). What do we do with that case?"
   Options: "State it as a 1.0 limit (Recommended)"; "Queue speed-up after this item"; "Queue O3 after this item".
   Answer: "State it as a 1.0 limit (Recommended)".
6. 2026-11-30, asked during the build after slice 2's review. Question: "Item 22 (#1011). A room whose replanning
   policy is 'commanded' (the 'match' preset) holds all automatic re-plans, so a relay's drain would never get a layout
   without it and would wait out its cap, then lose frames as today. (A plain leave there today cuts the subtree off
   until a commanded re-plan.) What should a drain do in such a room?" Options: "Drain passes the hold (Recommended)";
   "Skip the drain when held"; "Drain, wait for the app". Answer: "Drain passes the hold (Recommended)".

7. 2026-12-02, asked after the final review. Question: "Item 22 (#1011), from the final review: rooms.join(B) and
   rooms.create await the leave of the current room. For a relay that leave now drains first, so switching rooms takes
   about 6–9 s, and the room-change queue is held meanwhile. Ruling 2 covered rooms.leave only. What should a room
   switch do?" Options: "Switch waits for the drain (Recommended)"; "Drain in the background"; "Switch skips the
   drain". Answer: "Switch waits for the drain (Recommended)".
8. 2026-12-02, asked after the final review. Question: "Item 22 (#1011), from the final review: the server accepts a
   drain from any member, and ruling 6 lets a drain's re-plan pass a commanded ('match') room's hold. So a client that
   drains, reconnects with a new generation and drains again can force re-plans of a held room mid-match and plan
   itself out. What should the server do?" Options: "Only a relay may drain (Recommended)"; "State it as a limit".
   Answer: "Only a relay may drain (Recommended)".

All eight are ruled. The build is O1: a relay's `rooms.leave` drains first, with a `draining` presence session state
written through AppInbox. Its re-plan passes a commanded room's hold. It relays for half the server's overlap after its
own promotion of a layout without it, writes its departure, and only then resolves. A relay that unloads or crashes is a
stated 1.0 limit.

Two findings of the build change how slice 3 sees its promotion:

- **The relay never receives the new layout.** A layout is delivered only to the sessions it names
  (`compute-rtc-topology-work.ts:593`; the replay and the reconnect hydration likewise). So the draining relay never
  receives the layout without itself. It sees the promotion only as its room snapshot's `acceptedLayoutIdentity`
  moving past the layout it holds.
- **The relay keeps relaying over the layout it holds.** It does not drop that layout when the snapshot names a newer
  one. The others admit it as a neighbour of the layout they replaced, for the overlap, because its session is still
  active. Slice 3's mesh test pins this, test first.

## 7. Where this meets other open work

- **#1006 (fallback continuity, T1).** It touches the outbound runtime, `compute-al-outbound-dispatch.ts` and the
  publication admission, and it changes hand-over semantics, not leave. O1 meets none of its files. O3 meets its repair
  and track files.
- **#1005 (signing, S1/S2).** It touches `web-rtc-overlay-multicast-manager.ts`, `resolve-rtc-room-edge-denial.ts`,
  `rtc-signed-publication-carrier.ts` and `web-rtc-overlay-frozen-audience.ts`. O1 meets none of them. O2 meets the
  edge denial and the admission. O3 meets the manager and the carrier.
- **#1000 (RTC relay stale-socket check).** It touches only the server signalling path
  (`authorised-ws-connection-registry.ts`, `create-api-v1-system-installers.ts`). None of the options meets it.
- **#995 (the churn point).** This item's acceptance runs it. It must merge first, or this pull request carries it.

## 8. The build

The build follows the rulings of section 6. Each slice is written test first by an implementer and checked by a
reviewer.

### The drain mark

The mark is a required presence session field, `drainingAtEpochMs: number | null`. It is `null` until the session
drains. A connect of a new presence generation resets it to `null`; a re-PUT of the same generation, as
`entry/presence-reconnect.ts` sends after a socket change, keeps it, so a reconnect mid-drain does not re-plan the relay
back in. The session's `status` stays `active`, so no authority check changes: a draining session is a live member that
relays and delivers.

The field rides the stored row, the snapshot, the delta and OpenAPI, as `publicationKey` did in #776. Stored rows are
JSON in `runtime_state_store`, so there is no Prisma migration. As with #776, there is no reader for a row written
before the field existed: presence rows are short-lived, and the web and the API deploy together.

### Slices

1. **The drain command.**
   - A new AppInbox presence command, `GROUP_PRESENCE_DRAIN`, with its route beside the disconnect route. It is modelled
     on the heartbeat. It marks the caller's own active session draining once; a repeat is idempotent and keeps the
     first instant. A drain on a group that is no longer active (an expired temporary or event room) writes nothing, so
     the leaver has nothing to wait for and leaves at once.
   - It enqueues presence-summary work. The summary counts the field as topology input
     (`groupPresenceSessionTopologyInputsEqual`), so a drain reaches the snapshot and the delta and queues a re-plan.
   - It joins the registries:
     - the route census;
     - the state-write evidence;
     - the OpenAPI contract test;
     - a black-box recipe in `tests/api-v1/api-v1-group-presence.json`.
2. **The planner leaves draining sessions out.**
   - The planning authority's session set excludes draining sessions. The input fingerprint hashes the same set.
     `readGroupMemberSessionIds` is not changed, since authorization reads it.
   - A drain's topology work is due at once, as an arrival up to the expected member count is. The planned layout's
     1,000 ms age floor still holds.
3. **The browser drains a relay before it leaves.**
   - `leaveStateGroup` first reads the session's accepted layout. Then:
     - **A session with fewer than two neighbours relays nothing.** It leaves as today.
     - **A relay drains.** It writes the drain and waits for its own promotion of a layout that no longer names it as a
       relay. It then waits `computeReplacedLayoutForwardingMs(rtcReplacedLayoutOverlapMs)` and writes the disconnect
       and the membership leave. Only then does `rooms.leave` resolve.
   - A promotion that has not come within a cap leaves anyway. The slice states the cap and the reason for it.
   - An abort signal ends the drain and leaves at once.
4. **The tests and the documents.**
   - The witness test becomes the refusal pin: a departed relay is never trusted.
   - A mesh test shows a live frame reaching `c` at each step of a drain.
   - The leave-workflow tests pin the two orders: a relay drains first, a leaf leaves at once.
   - Documents:
     - the limits page (a relay that unloads or crashes);
     - the publication workload document (the relay-leave section);
     - item 22 of the production-readiness plan.
5. **Acceptance.**
   - Bundle budgets are measured.
   - `six-agent-churn` runs three times over `rtc`, with the load recorded.
   - The churn timing is checked against the longer leave.
