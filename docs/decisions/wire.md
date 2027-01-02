# Rallar Wire decisions

Rallar Wire is the platform's promise about what its products cost in bytes: the wire rules, the
meter and the two budgets.

| Id            | Decision                                                                        | Status   |
| ------------- | ------------------------------------------------------------------------------- | -------- |
| [RW1](#rw1)   | Two budgets: bytes on the wire and bytes before compression                     | In force |
| [RW2](#rw2)   | Rallar is the subject; application protocols are outside                        | In force |
| [RW3](#rw3)   | The wire meter and the budgets are black-box capabilities                       | In force |
| [RW4](#rw4)   | The ALM envelope changes as planned work, with no migration; amended by RW30    | In force |
| [RW5](#rw5)   | The Grumpy Town budget is what the platform alone reaches                       | In force |
| [RW6](#rw6)   | A byte-counting proxy measures compressed bytes                                 | In force |
| [RW7](#rw7)   | The envelope version lands after ALM 1.0                                        | In force |
| [RW8](#rw8)   | The `audit.createdBy` check goes with `audit`, with no replacement              | In force |
| [RW9](#rw9)   | Envelope and payload budgets confirmed; the envelope number amended by RW30     | In force |
| [RW10](#rw10) | One compression context per connection, Bun's `dedicated` mode                  | In force |
| [RW11](#rw11) | Director liveness derives from the session lease; amended by RW25               | In force |
| [RW12](#rw12) | A recipient copy keeps `targets.groupRef`                                       | In force |
| [RW13](#rw13) | The game-free workload is a new two-member room recipe                          | In force |
| [RW14](#rw14) | API-v1 also keeps a context for what clients send                               | In force |
| [RW15](#rw15) | A WebSocket message over 1 MiB closes its connection                            | In force |
| [RW16](#rw16) | What compressed frame sizes can reveal is accepted                              | In force |
| [RW17](#rw17) | Ten messages over 128 KiB in 10 seconds close the connection                    | In force |
| [RW18](#rw18) | Refused messages are read up to a limit, then dropped unread                    | In force |
| [RW19](#rw19) | Play may resume up to about 1 s later after a lost host on slow machines        | In force |
| [RW20](#rw20) | Compressed heartbeat answers may hold the join code's hash                      | In force |
| [RW21](#rw21) | The idle budget counts HTTP; its number is amended by RW26                      | In force |
| [RW22](#rw22) | A Town guest's budget is per match frame; amended by RW26 and RW28              | In force |
| [RW23](#rw23) | Idle has a budget before compression; amended by RW26                           | In force |
| [RW24](#rw24) | Custom join codes and claimed room presence are limited; amended by D1467       | In force |
| [RW25](#rw25) | The director's lease end stays in the room data and is not announced on renewal | In force |
| [RW26](#rw26) | Idle and Town budgets are bytes per renewal and per match frame; Town by RW28   | In force |
| [RW27](#rw27) | A message names its trace and resource by its own id's random part              | In force |
| [RW28](#rw28) | A Town guest's budget is 460 B a match frame                                    | In force |
| [RW29](#rw29) | Late departures stay as RM12 states them; the repair is not built               | In force |
| [RW30](#rw30) | A slimmer message form in three releases; release 3 amended by RW31             | In force |
| [RW31](#rw31) | Release 3 keeps the reader of JSON and removes its writer, without a wait       | In force |

### RW1

- Date: 2026-12-01
- Status: In force
- Question: What does Rallar budget when it limits what a product sends?
- Options: not recorded
- Decision: Two budgets. One for bytes on the wire (player data usage, server egress) and one for bytes before
  compression (parse time, memory and battery on phones). Each budget is stated twice.
- Reason, as the plan states it: Compression must not hide waste.
- Code and tests: `plans/active/rallar-wire.md`
- Source: `plans/active/rallar-wire.md`, "Product decision"

### RW2

- Date: 2026-12-01
- Status: In force
- Question: Whose traffic does Rallar Wire govern?
- Options: not recorded
- Decision: Rallar is the subject. Grumpy Town is the example workload that shows the effect, and other apps in the
  repository serve as further examples when one is needed. Application protocols, such as Grumpy Town's checkpoint
  format, are outside.
- Reason not recorded
- Code and tests: `plans/active/rallar-wire.md`
- Source: `plans/active/rallar-wire.md`, "Product decision"

### RW3

- Date: 2026-12-01
- Status: In force
- Question: Who owns the wire meter and the budgets?
- Options: not recorded
- Decision: The Rallar black box is in the loop. The meter and the budgets are black-box capabilities.
- Reason, as the plan states it: So a recipe run reports wire cost the same way it reports delivery.
- Code and tests: `plans/active/rallar-wire.md`
- Source: `plans/active/rallar-wire.md`, "Product decision"

### RW4

- Date: 2026-12-01
- Status: In force; amended by RW30
- Question: How does the ALM envelope change for Rallar Wire?
- Options: not recorded
- Decision: The ALM envelope changes as planned work. No migration code is written and no app needs a migration.
  The repository stays consistent: every producer, decoder, test, recipe and document moves to the new envelope in
  the same change.
- Reason not recorded
- Code and tests: `plans/active/rallar-wire.md`, `docs/rallar-alm-upgrade-rule.md`
- Source: `plans/active/rallar-wire.md`, "Product decision"

### RW5

- Date: 2026-12-23
- Status: In force; RW32 sets the number
- Other entries: confirms RW2
- Question: "Whether the Grumpy Town guest budget before compression moves to what the platform alone can reach, or
  Grumpy Town's move to value channels comes into this plan as the example's own change."
- Options: the two the question names. The session recommended the first: "Keep the app out of scope and move the
  budget to what the platform alone reaches".
- Decision: "record all four recommendations as rulings in the plan". The guest budget before compression is what
  the platform alone reaches with the app unchanged, set from the meter's figure for the platform's own encoding
  levels. Grumpy Town's move to value channels is a line in `plans/backlog.md`.
- Reason, as the recommendation gives it: The ruling of 2026-12-01 (RW2) made Rallar the subject and put application
  protocols outside; a budget the platform cannot meet without an app change reverses that. Grumpy Town stringifies
  its snapshot and then its frame before the platform adds two levels of its own.
- Code and tests: `plans/active/rallar-wire.md`, `plans/backlog.md`,
  `apps/grumpy-town/src/match/agreement/match-snapshot.ts`,
  `apps/grumpy-town/src/match/realtime/town-match-transport.ts`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW6

- Date: 2026-12-23
- Status: In force
- Question: "How the meter measures compressed bytes on the wire: a proxy, server socket counters, or a Derived
  figure only."
- Options: the three the question names. The session recommended: "A byte-counting proxy in the black-box run, with
  the Derived deflate figure kept beside it".
- Decision: "record all four recommendations as rulings in the plan". A byte-counting pass-through proxy between
  agent and API gives the measured figure per connection. Deflating the recorded frames is kept beside it as a
  derived cross-check and is the only per-topic figure on the wire. On-the-wire budgets are per receiver, so they
  rest on the proxy.
- Reason, as the recommendation gives it: A browser's WebSocket API and Playwright's frame events report a payload
  after decompression, and the server's counter measures the text before it. A proxy counts real bytes without
  touching either end and works the same for browser and headless agents. No server counter of compressed bytes was
  found, and one would depend on Bun internals.
- Code and tests: `plans/active/rallar-wire.md`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW7

- Date: 2026-12-23
- Status: In force; its conditions are met since 2026-12-29 (D1463, D1133)
- Question: "Whether the envelope version lands before or after ALM 1.0 and the hosted upgrade rehearsal."
- Options: before, or after. The session recommended: "After ALM 1.0 and the hosted rehearsal row".
- Decision: "record all four recommendations as rulings in the plan". The envelope version of RW4 lands after the
  last ALM 1.0 exit criterion and the hosted row of the upgrade rehearsal (D1133). The meter, compression, the
  duplicate snapshot page, silent liveness and room deltas do not wait for it; a payload shape any of them changes
  follows the upgrade rule.
- Reason, as the recommendation gives it: About 250 files build or parse `payload.resource` as a string, and a
  change that wide makes each open 1.0 exit criterion harder to close. Rewriting the captured frames shows
  compression takes the Grumpy Town guest from about 60 KiB/s to about 4.7 KiB/s on the wire without the envelope,
  which adds a further drop to about 2.9 KiB/s.
- Code and tests: `plans/active/rallar-wire.md`, `docs/rallar-alm-upgrade-rule.md`,
  `packages/shared/al-contracts/al-contract.ts`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW8

- Date: 2026-12-23
- Status: In force, not carried out: RW30 keeps `audit` in the message, so the check stays
- Question: "What replaces the `audit.createdBy` check once `audit` leaves the envelope."
- Options: not put as options. The session recommended: "Drop it with no replacement, after one confirmation".
- Decision: "record all four recommendations as rulings in the plan". The comparison of `audit.createdBy` with
  `id.senderId` goes with `audit` and nothing replaces it. The condition: the envelope change first confirms that no
  producer relies on the two differing. If one does, that intent gets an explicit field and the maintainer is asked
  again.
- Reason, as the recommendation gives it: The publication proof classes `audit` as `excluded`, so the field is
  unsigned and the comparison proves nothing a signer attests. Both readers go on to check topic, type, expiry,
  targets and revisions.
- Code and tests: `packages/shared/api/state-snapshot-page.ts`,
  `packages/shared-web/browser/state-cache/is-rtc-topology-current-state-message.ts`,
  `packages/shared/al-contracts/publication-proof/al-publication-proof.ts`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW9

- Date: 2026-12-24
- Status: In force; RW30 sets the envelope number
- Question: "The budget numbers above, after slice 1 reruns the workloads."
- Options: not put as options. The session recommended: "Confirm the envelope and payload rows now; leave the traffic rows provisional until slice 1".
- Decision: "Record all five". The envelope around a small room message (≤ 300 B) and a payload of N bytes of JSON (≤ N + envelope), both before compression, are confirmed. Each traffic budget is set from the meter's figures, and none fails a run before then.
- Reason, as the recommendation gives it: The first two are design targets that new measurements do not change. The traffic rows depend on the workload.
- Code and tests: `plans/active/rallar-wire.md`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW10

- Date: 2026-12-24
- Status: In force
- Question: "Whether compression keeps a shared context per connection (best ratio, more memory per socket) or resets per message."
- Options: the two the question names. The session recommended: "One context per connection, using Bun's `dedicated` mode, with reset per message as the per-deployment fallback".
- Decision: "Record all five". API-v1 keeps one compression context per connection with Bun's `dedicated` compressor. Reset per message (Bun's `shared` compressor) is the per-deployment fallback. The medium-scale run confirms CPU and memory before `dedicated` becomes the default.
- Reason, as the recommendation gives it: With synthetic frames on Bun 1.4.5, one run per mode, `dedicated` left 8% of the bytes at about 236 KiB per connection, and `shared` left 25% at about 7 KiB. At 25% the Grumpy Town guest would land near 15 KiB/s and miss the 6 KiB/s target.
- Code and tests: `plans/active/rallar-wire.md`, `apps/api-v1/src/runtime/to-api-bun-serve-options.ts`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW11

- Date: 2026-12-24
- Status: In force, amended by RW25: the published copy stays, unannounced
- Question: "Whether director liveness may be derived from the session lease alone, or the director needs its own published lease."
- Options: the two the question names. The session recommended: "Derive it from the session lease; keep a loss anchor on the server only".
- Decision: "Record all five". Members derive director liveness from the director's session lease. The copy in group metadata is no longer published. The server keeps the director's last lease end, unpublished, to date a loss.
- Reason, as the recommendation gives it: The liveness check already requires the director's session lease to be live, so the metadata copy is redundant for members, who learn renewed leases from their own heartbeat's HTTP response. A loss never starts after the lease the director last held, so the server still needs that value.
- Code and tests: `packages/shared/api/group-director.ts`, `packages/shared/api/room-directors/room-director-succession-presence.ts`, `packages/shared-web/browser/director/room-director-operations.ts`, `packages/shared-web/game/director/room-director-succession-runtime.ts`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW12

- Date: 2026-12-24
- Status: In force
- Question: "Whether a recipient copy may omit `targets.groupRef` when the route already names the room."
- Options: omit it, or keep it. The session recommended: "No, keep it".
- Decision: "Record all five". A recipient copy keeps `targets.groupRef`.
- Reason, as the recommendation gives it: The route's `contextId` holds only the `groupId`, and the same `groupId` can exist in several applications or workspaces. Recipients also check snapshot pages and topology messages against `groupRef`. It is about 100 B and repeats in every frame, so a per-connection context should compress most of it away.
- Code and tests: `packages/shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-recipient-copy.ts`, `packages/shared/api/state-snapshot-page.ts`, `packages/shared-web/browser/state-cache/is-rtc-topology-current-state-message.ts`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW13

- Date: 2026-12-24
- Status: In force
- Question: "Which platform example with no game in it is the second standing workload."
- Options: not put as options. The session recommended: "A new two-member idle room recipe, then the same room with small messages".
- Decision: "Record all five". Two browser agents share a room with no director on the default 20 s heartbeat: idle first, then sending small room messages.
- Reason, as the recommendation gives it: The idle part fills the idle budget at the default heartbeat, which was not measured, and the messages test the envelope budget. The existing room scoreboard test brings a director and a clock whose traffic would be counted too.
- Code and tests: `plans/active/rallar-wire.md`
- Source: [PR #1313](https://github.com/intact-software-systems/ar-eye-hunter/pull/1313); the maintainer's answer
  in the session that reviewed the plan

### RW14

- Date: 2026-12-25
- Status: In force
- Question: "Should I build compression into API-v1 on a new draft, with context kept in both directions?"
- Options: build it that way, or not. RW10 had settled only what the server sends; the session recommended keeping a
  context for what clients send too.
- Decision: "Build compression". API-v1 sets Bun's `compress` and `decompress` both to `dedicated`. The per-deployment
  fallback of RW10 sets both to `shared`.
- Reason, as the recommendation gives it: In the compression trial it took a host's upload from 9.5 to 2.1 KiB/s for
  about 42 KiB more memory per connection.
- Code and tests: `apps/api-v1/src/runtime/to-api-bun-serve-options.ts`,
  `apps/api-v1/test/runtime/web-socket-compression.test.ts`
- Source: the maintainer's answer in the session that ran the compression trial

### RW15

- Date: 2026-12-25
- Status: In force
- Question: "Should I lower the limit to 1 MiB in PR #1374?"
- Options: lower the largest WebSocket message API-v1 accepts from Bun's default of 16 MiB to 1 MiB, or keep it. The
  session recommended lowering it.
- Decision: "Lower it to 1 MiB". API-v1 and both game servers set `maxPayloadLength` to 1,048,576 bytes, counted after
  decompression, and close a connection past it. A frame from 128 KiB to 1 MiB is still dropped silently (D1030).
- Reason, as the recommendation gives it: On Bun alone, one connection sending the largest compressed frames took the
  server to 185 MB at 16 MiB and 58 MB at 1 MiB. The limit does not bound the CPU: at any limit about 1.5 to 2 MB/s of
  upload can keep one process busy. Closing a connection that keeps sending refused frames is a possible follow-up.
- Code and tests: `apps/api-v1/src/runtime/to-api-bun-serve-options.ts`,
  `apps/api-v1/test/runtime/web-socket-compression.test.ts`
- Source: the maintainer's answer in the session that ran the compression trial

### RW16

- Date: 2026-12-25
- Status: In force
- Question: "Do you want to accept the frame-size hints as they are?"
- Options: accept that a compressed frame's size can hint at repeated content; send link setup (RTC signaling)
  messages uncompressed, which protects only what the server sends; or use `shared`, which misses the 6 KiB/s target.
  The session recommended accepting.
- Decision: "Accept the hints". Compression keeps its context for every message, signaling included.
- Reason, as the recommendation gives it: An attacker needs to see the encrypted frame sizes, a seat in the room and many
  guesses. The secrets in reach are worth little: join code and invitation verifiers are part of the group state sent to
  members, and an ICE password does not decrypt a link. From reading the code; the attack was not tried. It
  needs another look if an access token or other long-lived secret is ever sent over the WebSocket.
- Code and tests: `apps/api-v1/src/runtime/to-api-bun-serve-options.ts`
- Source: the maintainer's answer in the session that ran the compression trial

### RW17

- Date: 2026-12-25
- Status: In force
- Question: "Should I build it with my three picks?", on a client that keeps sending messages the server drops.
- Options: which messages count (only those over 128 KiB, or every refused one); when to close (the tenth within 10
  seconds, or the first); whether the client may reconnect at once (yes with a log line, or no for a minute). The
  session recommended the first of each.
- Decision: "Build with all three". The tenth message over 128 KiB within 10 seconds closes the connection with code
  1009 and one warning in the log, and the client may reconnect at once.
- Reason, as the recommendation gives it: Rallar Web never sends such a message, one mistake of another client does not
  disconnect it, and blocking a login needs state shared between server processes. Measured with 5,000 small messages
  that each unpack to 1 MiB: 20 to 22 ms of server CPU with the close, 3,724 and 3,795 ms without. It does not stop a
  client that reconnects each time or opens many connections.
- Found after the ruling: the options did not include the cost of messages of 128 KiB or less, which the close does not
  count. 5,000 of exactly 128 KiB take 2.5 to 3.4 s of server CPU for 0.83 MB of upload, and the connection stays open.
- Code and tests: `apps/api-v1/src/runtime/oversized-socket-messages.ts`,
  `apps/api-v1/test/runtime/create-json-web-socket-events.test.ts`
- Source: the maintainer's answer in the session that ran the compression trial

### RW18

- Date: 2026-12-25
- Status: In force
- Other entries: amends D934, D1024
- Question: "Should I build this read limit, for accounts and guests?", on messages of 128 KiB or less that the capacity
  gate refuses only after they are parsed.
- Options: limit how many bytes of refused messages a connection may have read; only check the size once, faster, which
  leaves most of the cost; close a connection after many refusals, which can hit a busy honest client; or leave it. The
  session recommended the first.
- Decision: "Build the read limit". Besides what the gate admits, the server reads at most 1 MiB a second of refused
  messages per connection, with a burst of 2 MiB. Past that a refused message is dropped unread, without an
  `overloaded` reply. The connection stays open. It covers accounts and guests, and dropped messages count under an
  existing refusal counter.
- Reason, as the recommendation gives it: 5,000 messages of exactly 128 KiB cost 2.4 s of server CPU as text and 15.8 s
  as small objects; a prototype took 0.4 s and 0.6 s. A client within the limits sees no difference. One that sends 2,500
  acknowledgements a second got 19 `overloaded` replies instead of 50. The guest part had no prototype when this was ruled.
- Past the limit, a refused frame gets no `overloaded` reply even if it would decode, which D934 and D1024 promised.
- Effect: the limit takes its figures from `connection.frameBytes`, so raising that raises both. The guest part is built
  and shares the accounts' gate. A client with 2,500 acknowledgements a second of their usual 1,070 bytes gets 24
  replies in 10 seconds instead of 108.
- Not covered: many connections at once, each within its limits; clock requests, which are answered before the gate.
- Code and tests: `WsQueueBoxServerConnectionCapacity`, `WsQueueBoxServerSocketIngress`; pull request 1400
- Source: the maintainer's answer in the session that ran the compression trial

### RW19

- Date: 2026-12-26
- Status: In force
- Question: "Accept up to about 1 second longer to resume after a lost host on slow machines, and merge PR 1401 when
  green?", on renewing the client session every 20 s instead of with every room renewal.
- Options: accept the longer wait; keep the change on hold. Lowering Grumpy Town's room lease to 10.5 s and waiting for a
  faster takeover were offered earlier. The session recommended accepting.
- Decision: "Accept and merge 1401". It replaces the slice's condition that a lost host is noticed no later than today.
- Reason, as the recommendation gives it: an idle page in a room renewed each second receives 0.35 KiB/s instead of
  about 6.2 over its WebSocket before compression, and a moving guest 20% fewer compressed bytes per match frame. The cost
  shows only after a lost host on a slow machine: play resumed after 13.87 s instead of 12.95 s (+0.92 ± 0.52 s, two
  standard errors) at 1.7 of 4 cores, and +0.08 ± 0.50 s at full speed.
- Cause of the wait: the room renewal used to wait for the client renewal, so the 11 s lease reached the server already
  aged. It now lasts close to its configured time.
- Code and tests: `packages/shared-web/browser/session/browser-session-heartbeat.ts`,
  `packages/tests/shared-web/session/browser-session-heartbeat-recovery.test.ts`; pull request 1401
- Source: the maintainer's answer in the session that ran the compression trial

### RW20

- Date: 2026-12-26
- Status: In force
- Question: "May heartbeat answers be compressed although they contain the join code's hash?"
- Options: accept it; or remove the hash from what members receive first, a separate change that delays the compression. The
  session recommended accepting.
- Decision: "Accept the hash risk". What the size of a compressed heartbeat answer can reveal is accepted, as RW16 accepts it
  for WebSocket messages. It covers the two heartbeat answers only.
- Reason, as the recommendation gives it: an attacker needs to see a member's encrypted traffic and to get their own text into
  the room many times, and the answer holds the same group state the WebSocket already compresses. In a room of two that renews
  each second, a member receives about 1.9 KiB/s instead of 5.4. The attack was not tried.
- Limit: the rule is a closed list. An answer that carries an access token or another credential is not added to it.
- Code and tests: `scripts/hosted-rallar/controller/rallar-controller-role.sh`,
  `packages/tests/hetzner/hosted-api-compression.test.ts`; pull request 1438, merged 2026-12-27
- Source: the maintainer's answer in the session that ran the compression trial

### RW21

- Date: 2026-12-26
- Status: In force; amended by RW26, which sets the number
- Question: "The idle traffic budget: should the 2 KiB/s limit also count HTTP traffic such as heartbeats, not only WebSocket
  traffic?"
- Options: count HTTP; or count the WebSocket only. The session recommended counting HTTP.
- Decision: "yes". An idle member of a two-member room that renews each second receives at most 2 KiB/s on the wire, WebSocket
  and HTTP together, headers included. It replaces the proposed 0.3 KiB/s for that row.
- Reason: 0.3 KiB/s cannot be met once HTTP counts, because one request a second costs about 0.45 KiB/s received with an empty
  answer (Derived). With compressed heartbeat answers the member receives 1.84 to 1.92 KiB/s (Measured, pull request 1438).
- Not decided: the numbers for the default 20 s renewal. RW23 sets the budget before compression for this row.
- Code and tests: the daily check of RW26's limits (PR 1590)
- Source: the maintainer's answer in the session that ran the compression trial

### RW22

- Date: 2026-12-27
- Status: In force; amended by RW26; RW33 sets the number
- Question: "Do you accept the two budgets: 850 bytes per Town match frame, and 6 KiB/s idle before compression?" This entry is
  the first of the two; RW23 is the second.
- Options: accept both; discuss them first. The session recommended accepting both.
- Decision: "Accept both budgets". Everything a moving Grumpy Town guest receives over the WebSocket, divided by the match
  frames it received, is at most 850 B on the wire. It replaces the proposed 4 KiB/s for that row.
- Reason, as the recommendation gives it: the rate per second differs too much between runs to test against, because the game
  sends 7 to 10 match frames a second. Per match frame the wire meter measured 761 to 777 B. The budget sits just above that,
  so it catches a regression and does not ask for a new saving.
- Not decided: this row's budget before compression (RW5).
- Code and tests: the daily check, now at RW28's limit (PR 1519, PR 1599)
- Source: the maintainer's answer in the session that ran the compression trial

### RW23

- Date: 2026-12-27
- Status: In force; amended by RW26, which sets the number
- Question and options: as in RW22, whose question names both budgets.
- Decision: "Accept both budgets". An idle member of a two-member room that renews each second receives at most 6 KiB/s before
  compression, WebSocket and HTTP together, headers included. RW21 sets the same row on the wire.
- Reason, as the recommendation gives it: a member receives about 5.4 KiB/s today (Measured, pull request 1438). The budget
  sits just above that, so it catches a regression and does not ask for a new saving.
- Code and tests: the daily check of RW26's limits (PR 1590)
- Source: the maintainer's answer in the session that ran the compression trial

### RW24

- Date: 2026-12-26
- Status: In force; amended by D1467, which lowers the longest room presence from 24 hours to five minutes
- Questions: "Longer custom join codes: should they have a higher minimum length?" and "A limit on how long a connection can
  claim to be present: should there be a maximum?"
- Options: set each limit, or leave the value to the client. The session recommended both limits.
- Decision: "yes" to both. Setting a custom join code needs at least 12 letters or digits, and a connect or heartbeat keeps a
  room presence for at most 24 hours after the server's time. The two values, and shortening a longer presence instead of
  refusing it, are the session's choice.
- Limits: a shorter code set earlier admits until it expires or is replaced. A client session's lifetime is not covered.
- These are input limits, not a traffic rule; the questions came up in this plan's work.
- Code and tests: `packages/shared-server/rallar-system/group-state/policy/group-join-code.ts`,
  `packages/shared-server/rallar-system/presence/presence-lease.ts`; pull request 1463, merged 2026-12-27
- Source: the maintainer's answer in the session that ran the compression trial

### RW25

- Date: 2026-12-27
- Status: In force
- Other entries: amends RW11
- Question: "May the leader's expiry time stay in the room data, without being announced on every renewal?"
- Options: A, keep it and stop announcing renewals; B, RW11 in full, which takes it out of the room data; C, do nothing. The
  session recommended A.
- Decision: "A". A renewal that only moves the director's lease end stores it, raises no room revision and publishes nothing. An
  appointment, a loss and a recovery are published as before.
- Reason, as the recommendation gives it: both designs save the same, about 25% of what a moving Grumpy Town guest receives
  (Derived from recordings of 2026-12-24). A page already gets the current lease with every heartbeat answer. Without the stored
  time, a survivor could not date the loss of a director whose connection died silently, for up to about a minute.
- Condition: takeover is no slower than before, and two claimants still give one director, both shown by test. The maintainer is
  asked again before the merge.
- Asked again on 2026-12-30: "Shall I merge PR #1474 once its checks are green?" Told with it: takeover 53 ms sooner on average, one-sided
  95% upper end 36 ms (limit 250), 74 runs a side; two claimants give one leader; about a quarter less for each match frame; a silent player can
  stay listed up to one renewal longer, a little over a second in Grumpy Town and up to about 20 s at the default interval, which was
  announced more than 1 s late in 5 of 53 runs against 1 of 45 on `main`; rooms with few players were not measured. The session
  recommended to merge it and then build a repair for all rooms. Options: merge when green, or build the repair first. Answer: "Merge 1474 when green".
- Code and tests: PR 1474
- Source: the maintainer's answer in the session that ran the compression trial

### RW26

- Date: 2026-12-28
- Status: In force; RW33 sets the Town number on the wire and RW32 before compression
- Other entries: amends the numbers of RW21, RW22 and RW23
- Question: "Do you accept these three budgets?" They were put with the measurement as "Idle room of two, compressed: 2,250 B per
  renewal", "Idle room of two, before compression: 7,500 B per renewal" and "Grumpy Town match message, compressed: 700 B".
- Options: "Accept all three", recommended; "Keep the 6 KiB limit", which first needs lighter renewals.
- Decision: "Accept all three".
  - An idle member of a two-member room that renews each second receives at most 2,250 B on the wire and 7,500 B before
    compression for each renewal, WebSocket and HTTP together, headers and preflights included.
  - Everything a moving Grumpy Town guest receives over the WebSocket, divided by the match frames it received, is at most 700 B on
    the wire.
- Reason: the earlier numbers rested on figures that were too low (idle, 5.4 KiB/s before compression) or out of date (Town, 761 to
  777 B). Measured on 2026-12-28, room of two, three 60 s windows on `main` at 450e00d0b2 with the rollout's Caddy configuration, TLS
  and HTTP/2 in the path: 2,047 to 2,060 B on the wire and 7,068 to 7,074 B before compression a renewal. Town: 584 to 612 B a frame,
  three runs at 52c04e6ce.
  - Found afterwards: in that Town workload the guest soon stood at a wall. With both players walking back and forth, `main` at bd1fcde745
    gives 614 to 640 B a frame (nine runs), so the limit stands 9% above the highest.
    On GitHub's machines eighteen runs gave 608 to 662 B, 5% below the limit.
  - The limits stand 6 to 15% above the highest runs the maintainer saw. They catch a setback and ask for no new saving.
  - A renewal, not a second, because a slower connection renews less often: 100 ms more round trip lowered the figure per second by
    16% and moved the one per renewal by 1% (one run).
- At one renewal a second the idle limits equal 2.2 and 7.3 KiB/s, looser than RW21 and RW23.
- Not decided: whether a run over a limit blocks a pull request; until the maintainer answers, the check only reports. Nor the budgets
  of larger rooms, of the 20 s renewal, and of a Town guest before compression (RW5).
- Code and tests: Town, `packages/shared-test/wire-meter/wire-budgets.ts` and `.github/workflows/wire-budget-observation.yml` (PR 1519);
  the idle room, the same files (PR 1590)
- Source: the maintainer's answer in the session of the Rallar Wire plan

### RW27

- Date: 2026-12-30
- Status: In force
- Question: "Shall I merge PR #1574 once it's green, although it missed its limit?"
- Options: merge when green, or leave it out. The session recommended to merge it.
- Told with it: a moving Grumpy Town guest receives 7.2% less for each match frame, and the limit fixed beforehand was 8%; a moving
  host sends 12% less; a small message costs about a third less (calculated from recorded messages); the leader's announced
  renewals explain about half of the gap to the expected 10%; a new measurement after PR 1474 would be a second try at a missed
  limit and does not count as a pass; in logs a message's three ids look alike unless one was set on purpose.
- Decision: "Merge 1574 when green". A message names its trace and its resource by the random part of its own id, unless the
  sender names them.
- Reason, as the recommendation gives it: the saving showed in all three pairs of runs, the format does not change, and the browser
  code gets simpler.
- Code and tests: PR 1574
- Source: the maintainer's answer in the session that works on the plan

### RW28

- Date: 2026-12-31
- Status: Number replaced by RW33 (410 B); that a slow run above the limit counts as exceeded stays in force
- Question: "Shall I lower the Grumpy Town limit from 700 to 460 B?"
- Options: "Lower it to 460 B", recommended; "Keep 700 B". The maintainer first asked for an explanation and was told what the check
  measures, that it blocks nothing, that 460 B is about 5% above the highest of 24 runs, that a feature which rightly sends more can
  turn it red, and that the number is easy to raise again.
- Decision: "Lower it to 460 B". Everything a moving Grumpy Town guest receives over the WebSocket, divided by the match frames it
  received, is at most 460 B on the wire. It replaces RW26's 700 B.
- Reason, as the recommendation gives it: since pull requests 1474 and 1574 a guest receives 410 to 437 B. At 700 B the loss of either
  would not show. Without 1574 the same traffic read 459.5 to 470 B and without 1474 558 to 583 B (nine runs each), and every set of
  three such runs would have turned the check red. The limit follows a rule set before the runs: the highest run plus 5 to 9%.
  The same rule called a setback caught only when all its runs exceed the limit. The loss of 1474 meets that. The loss of 1574 does
  not: seven of nine runs were above. The recommendation used what the check does instead, red on one run of three, and did not say
  that this differed from the rule.
- With it goes the rule that a run above the limit counted as not measured below 8 match frames a second. Unchanged traffic is
  about 442 B at 7 a second and at most 454 to 463 B from the dearest parts of all runs (Derived), and no slower run is judged.
- One run can miss a setback as small as the loss of 1574 from about 11 match frames a second on, because a faster game reads lower:
  the two runs below the limit had 11.1 and 12.3. At the 8 to 11 a second of GitHub's machines it should show better (Derived, no such
  run was made there). A limit for a frame alone would show it at any pace; it is not proposed yet.
- Not decided: whether a run over a limit blocks a pull request, as in RW26.
- Other entries: amends the Town limit of RW26, which amended RW22
- Code and tests: `packages/shared-test/wire-meter/wire-budgets.ts` (PR 1599)
- Source: the maintainer's answer in the session that works on the plan

### RW29

- Date: 2026-12-31
- Status: In force
- Question: "Should I leave late departures as they are, or build the small repair?"
- Options: "Leave departures as is", recommended; "Build the small repair".
- Decision: "Leave departures as is". A member who drops out silently is announced by the next renewal of another member after the lease
  end, as RM12 states. No work is queued ahead of that end.
- Reason, as the recommendation gives it: with an 11 s lease the repair as built gained 0.28 s in a room of two, 0.15 s in a room of
  three and nothing in a room of eight, for about 180 lines and 11 to 12 KB more for each remaining page and departure in rooms of
  three and eight. With the default lease of 120 s it gained 4.9 s in a room of two (Measured, 2026-12-30). A smaller version was not
  built or measured.
- Reviewed again the same day for Rallar as a whole, at the maintainer's request; the recommendation stays. The path runs only for a
  page that vanishes without closing its connection. The lease is nearly the whole wait: with the default policy the notice came about
  121 to 123 s after the last renewal instead of 122 to 131 s, and with 11 s about 11.3 instead of 11.5 s in a room of two (Derived from
  the same runs). A product that needs a quicker notice sets a shorter lease, as Grumpy Town (11 s) and Dropworks (15 s) do. A reason to
  open it again: a product that keeps a long lease and is hurt by those seconds.
- Other entries: confirms RM12
- Code and tests: none; the repair was never published
- Source: the maintainer's answer in the session that works on the plan

### RW30

- Date: 2026-12-31
- Status: In force; amended by RW31, which joins releases 2 and 3 and keeps the reader of JSON
- Question: "Should I build the slimmer message format, rolled out in steps?" The message before it said that the answer also settles that
  the payload stays text inside Rallar (changes RW4), that the header limit of a small message becomes 700 B (changes RW9), readable
  field names, and three releases.
- Options: "Build it in steps", recommended; "Drop the slimmer format".
- Decision: "Build it in steps".
  - On the browser WebSocket and the RTC data channel a message becomes a short JSON header, a line break and the payload's own text.
    A field that repeats another or holds its default is left out; a field that is absent although it has a default is marked.
  - The message in memory, its signatures, every stored row and the links between servers keep today's form.
  - Release 1 reads both forms and writes today's. Release 2 writes the slim one. Release 3 deletes the reader of today's form.
  - A small note's envelope is at most 700 B instead of 300 B.
- Reason, as the recommendation gives it: a walking Town guest receives 12% less on the wire and 32% less before compression, a host sends
  24% less on the wire, small notes cost about a quarter less (Derived from 9,930 recorded messages, all restored exactly). The bar was 10%
  or 20%. One-letter names add about one point for a guest. Pages and server do not go out together: 1 h 43 min apart for pull request
  1574, and a switch in one step would break games for about that long.
- Other entries: amends RW4 (payload as a value, one change without a transition) and RW9 (300 B)
- Code and tests: release 1, the reader, is PR 1611, merged on 2027-01-01 (`packages/shared/al-contracts/wire-form/parse-al-wire-text.ts`).
  The writer is PR 1656 (`to-al-wire-text.ts` beside it). Releases 2 and 3 are one change there (RW31), so no choice of form for each
  connection was ever merged
- Source: the maintainer's answer in the session that works on the plan

### RW31

- Date: 2027-01-01
- Status: In force
- Other entries: amends RW30 (release 3)
- Question: "Keep the code that reads messages sent as JSON?"
- Options: "Keep reader, remove JSON writer", recommended, with a wait until about 31 January; "Keep both"; "Delete the JSON reader".
- Decision: "Option A. Not sure what it means. Explain", and after the explanation: "We don't have to wait, no need for migration. It is
  only agents and me that know about these public apps." Release 3 deletes the code that writes messages as JSON and the choice of form for
  each connection. The code that reads JSON stays. Nothing waits for old tabs.
- Reason, as the recommendation gives it: heartbeats and some app data on the data channel are JSON too and need the same reader. The
  writer has no use once every page reads the slim form.
- Cost: a tab opened before release 1 and not reloaded since stops receiving messages until it is reloaded. Found after the decision, in
  the review of PR 1656: an installed Fjordfall starts its stored build first, so a reload does not help there. Whoever last opened it before
  release 1 gets no messages in the next visit, until every Fjordfall tab was closed and it is opened again. Playing alone is not affected.
- Measured on a copy of PR 1656: without the reader 144 of 2,064 messaging tests fail, many only because the test itself sends JSON.
  Without the writer there are 14 production lines less and the page's size is the same; the tests of that copy were not run.
- Where: in PR 1656 itself, chosen in the session that works on the plan, which the maintainer had left to judge it. The choice of form
  for each connection had not been merged, so a pull request of its own would have merged code only to delete it.
- Code and tests: PR 1656. One writer, `toALWireText`, is what the page, the server and the data channel send with
  (`packages/shared/al-contracts/wire-form/to-al-wire-text.ts`); `packages/tests/shared/websocket/slim-form-on-a-socket.test.ts` and
  `packages/tests/shared/webrtc/slim-form-on-a-data-channel.test.ts` state it for each carrier
- Source: the maintainer's answers of 2027-01-01 in the project thread on release 3
