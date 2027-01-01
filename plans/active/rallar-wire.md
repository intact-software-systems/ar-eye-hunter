# Rallar on the wire

## Product decision

Rallar sends far more bytes than the information it carries. A guest in a two-player Grumpy Town
round receives about 60 KiB/s from the Rallar server over its WebSocket. Rewriting the captured
frames shows the same information fits in about 3 KiB/s. A room member who does nothing still
receives about 10 KiB/s of presence and state bookkeeping in that room, whose presence policy
renews every second.

**Rallar Wire** is the platform's promise about that cost: every Rallar product keeps the bytes it
sends proportional to what changed, and the platform can show what each product costs on the wire.
It is a contract across existing products, a meter, and two budgets. It is not a new transport and
it adds no package of its own.

The maintainer decided the following on 2026-12-01 (RW1 to RW4 in `docs/decisions/wire.md`):

- **Two budgets.** One for bytes on the wire (player data usage, server egress) and one for bytes
  before compression (parse time, memory and battery on phones). Compression must not hide waste.
- **Rallar is the subject.** Grumpy Town is the example workload that shows the effect. Other apps
  in the repository serve as further examples when one is needed. Application protocols, such as
  Grumpy Town's checkpoint format, are outside this plan.
- **The Rallar black box is in the loop.** The meter and the budgets are black-box capabilities,
  so a recipe run reports wire cost the same way it reports delivery.
- **The ALM envelope changes as planned work.** No migration code is written and no app needs a
  migration. The repository stays consistent: every producer, decoder, test, recipe and document
  moves to the new envelope in the same change.

The maintainer ruled the following on 2026-12-23, accepting four recommendations from a review of
this plan ("record all four recommendations as rulings in the plan"; RW5 to RW8):

- **The Grumpy Town budget moves; the app stays outside.** The guest budget before compression is
  what the platform alone reaches with the app unchanged, set from slice 1's "platform levels only"
  figure. Grumpy Town's own move to value channels is a line in `plans/backlog.md`, not work of
  this plan.
- **Compressed bytes are measured by a proxy.** A byte-counting pass-through proxy between agent
  and API gives the Measured figure per connection. Deflating the recorded frames is kept beside it
  as a Derived cross-check, and is the only per-topic figure on the wire. On-the-wire budgets are
  per receiver, so they rest on the proxy.
- **The envelope version lands after ALM 1.0.** It follows the last 1.0 exit criterion and the
  hosted row of the upgrade rehearsal. The meter, compression, the duplicate page, silent liveness
  and room deltas do not wait for it; a payload shape any of them changes follows the upgrade rule.
- **The `audit.createdBy` check goes with `audit`, with no replacement.** The publication proof
  classes `audit` as `excluded`, so the comparison with `id.senderId` proves nothing a signer
  attests. The condition: the envelope change first confirms that no producer relies on the two
  differing. The topology producers stamp `createdBy: 'rallar-server'`, and their `id.senderId` was
  not read in the review. If one does rely on it, that intent gets an explicit field and the
  maintainer is asked again.

The maintainer ruled the following on 2026-12-24, accepting five more recommendations ("Record all
five"; RW9 to RW13):

- **Two budget rows are confirmed, the traffic rows are provisional.** The envelope (≤ 300 B) and
  payload (≤ N + envelope) rows stand. Each traffic row is set from slice 1's figures, and none
  fails a run before then.
- **One compression context per connection.** API-v1 uses Bun's `dedicated` compressor. Resetting
  per message is the per-deployment fallback. The medium-scale run confirms CPU and memory before
  `dedicated` becomes the default.
- **Director liveness is silent.** The lease end stays in group metadata, and a renewal is not announced (RW25).
- **A recipient copy keeps `targets.groupRef`.** The route's `contextId` holds a bare `groupId`,
  which can exist in several applications and workspaces.
- **The second workload is a new two-member room recipe** with no director and no game, on the
  default 20 s heartbeat: idle first, then sending small room messages.

## Evidence

Each figure below carries one label. **Measured**: captured from a running system. **Derived**:
computed by rewriting the captured frames, with no changed code running. **Not measured**: read
from source only, or not observed in the sample.

### Method

A local API-v1 (`prod-in-memory` profile) served a built Grumpy Town. Two headless Chromium
contexts registered, created a town, readied and started a round. Playwright recorded every
WebSocket frame on both pages for 10 s with nobody moving and 10 s with both players moving. RTC
was available, so live poses and controls travelled peer to peer and are not in these figures. The
probe is not in the repository; slice 1 makes it repeatable.

### What a room member receives (Measured)

| Receiver                 | Rate      | Largest parts                                                                       |
| ------------------------ | --------- | ----------------------------------------------------------------------------------- |
| Guest during a round     | ~60 KiB/s | app checkpoint proposals 72%, Rallar state sync 16%, small app and relay frames 11% |
| Host during a round      | ~14 KiB/s | Rallar state sync 80%, app acknowledgements 20%                                     |
| Either, platform traffic | ~10 KiB/s | arrives whether or not anything in the room changed                                 |

Guest frames in one 10 s window:

| Message                               | Frames | Bytes each | Share |
| ------------------------------------- | ------ | ---------- | ----- |
| `grumpy-town.match.frame` proposal    | 21     | ~20,800    | 73%   |
| `client-state.snapshot`               | 10     | ~5,400     | 9%    |
| `group-state.event`                   | 6      | ~5,570     | 5%    |
| `grumpy-town.match.frame` ack/commit  | 30     | ~1,510     | 7%    |
| `app.grumpy-town.authority.heartbeat` | 14     | ~1,250     | 2%    |
| `client-state.event`                  | 5      | ~1,640     | 1%    |

### Where the bytes come from

1. **No compression (Measured).** API-v1 passes no `perMessageDeflate` option to Bun
   (`apps/api-v1/src/runtime/to-api-bun-serve-options.ts`), and no shared package compresses a
   message. Deflating the captured guest stream with a shared context leaves 7–8% of it.
2. **Nested string encoding (Measured).** `ALPayload.resource` is a JSON string
   (`packages/shared/al-contracts/al-contract.ts`). An app that sends a string, or a product that
   nests another JSON string inside, pays for every quote again at each level. One proposal: 8,533 B
   of snapshot became 10,409 B of frame, 13,471 B of `resource` and 20,603 B on the wire. State
   snapshot pages nest three levels: the snapshot inside `chunk`, the page inside `resource`
   (`packages/shared/api/state-snapshot-page.ts`). Two of the proposal's levels are the app's own
   (Not measured, read from source): Grumpy Town stringifies the snapshot
   (`apps/grumpy-town/src/match/agreement/match-snapshot.ts`) and then the whole frame before it
   hands it to the channel (`apps/grumpy-town/src/match/realtime/town-match-transport.ts`). The
   platform adds the other two: `resource`, and the frame around it.
3. **A fixed envelope of about 1,010 B per message (Measured).** A 370 B acknowledgement travels
   as a 1,510 B frame. The envelope repeats the sender and creation time in `audit`, repeats the
   expiry in `constraints` and `qos.expiry`, names `contentType` on every message, and gives each
   recipient the `recipientPeerIds` list and the full `groupRef`.
4. **A liveness signal produces full state (Measured).** Each session heartbeat is a client
   mutation that publishes a whole `ClientSnapshot` and a `ClientEvent`
   (`compute-client-mutation-result.ts`, `toClientStateSync`). The only fields that change are
   heartbeat timestamps. The default interval is 20 s
   (`packages/shared-web/browser/session/browser-session-heartbeat.ts`); a room's presence policy
   can shorten it, and Grumpy Town renews every second (`apps/grumpy-town/src/online/town-server.ts`).
   The ~10 KiB/s of platform traffic is therefore this room's figure, not a platform constant. A
   room on the default interval receives about 0.3 KiB/s (Measured in the second round below).
5. **The same page arrives twice (Measured; gone in a steady room by the second round).** Each
   `client-state.snapshot` reached one session as a principal broadcast and again as a unicast,
   2–12 ms apart, with the same transfer identity. `state-snapshot-page.ts` materialized both
   audiences.
6. **A room delta carries the whole room (Measured).** Each `group-state.event` for a session
   heartbeat carried the complete `group` record with its metadata, every active session id, and the
   changed session with its publication key as a JWK. The director's lease expiry lives in group
   metadata (`packages/shared/api/room-directors/`), so each director heartbeat changes the
   metadata and every member receives the event. In the capture only the director's heartbeat
   published it: a renewal that changes nothing else is already silent
   (`compute-heartbeat-group-presence.ts`, `isPureLeaseRenewalHeartbeat`).
7. **Egress accounting was partial (Measured; repaired by the meter, PR 1391).** Against the bytes two browsers received,
   `wsEgressBytesByTopicId` held 73% in a room of small messages and 60% with NACKs, 100% in a Grumpy Town round. It
   missed receipts, NACKs and clock replies, and counted UTF-16 units. Guest sockets were counted; the direct send
   of reconnect hydration was not observed.

### What the fixes are worth (Derived)

The captured frames were rewritten step by step. Rates are over both 10 s windows.

| Step applied to the capture                                     | Guest      | Host       |
| --------------------------------------------------------------- | ---------- | ---------- |
| As captured                                                     | 59.6 KiB/s | 13.5 KiB/s |
| Duplicate snapshot page removed                                 | 56.7       | 10.3       |
| Payloads nested as JSON objects, one level                      | 33.2       | 9.2        |
| `audit`, `contentType`, recipient list, repeated expiry removed | 31.4       | 8.5        |
| Deflate on the capture as it is                                 | 4.7        | 0.9        |
| Deflate after all of the above                                  | 2.9        | 0.8        |

Stopping heartbeat-driven snapshots and events, and sending room deltas that carry only the change,
are not in this table. They remove most of the remaining host figure.

The idle rows count HTTP too (RW21). With PR 1401 an idle member receives 0.35 KiB/s before compression and 0.03 on the wire
over the WebSocket (Derived); HTTP adds about 5.5 KiB/s. The 1 s row (now 2,250 B a renewal, RW26) is met with PR 1438, live on the hosted
API since 2026-12-27 (1.84 to 1.92, Measured on a local server; the hosted server was not measured).

Two rows need care before a budget rests on them:

- **The nesting row may include the app's own levels.** The platform can remove only the two levels
  it adds (finding 2). With Grumpy Town unchanged, a proposal would still carry the app's string
  inside a string: roughly 14 KB a frame where the capture has 20.6 KB and the snapshot is 8.5 KB
  (estimated from finding 2's sizes, not derived from the capture). Slice 1 derives this row twice:
  platform levels only, which sets the budget, and all four levels.
- **Both deflate rows use one shared context for the connection.** A context reset per message
  compresses small frames far less. The shared context is the ruled choice (RW10) and the reset is
  the fallback, so slice 1 derives both.

### Compression modes in Bun (Measured, synthetic frames)

Bun 1.4.5 sent 120 mixed frames, averaging 3.3 KB and shaped like the capture's, to a raw socket
that counted bytes. Memory is resident growth over 1,000 idle connections that each received one
frame. One run per mode, on 2026-12-24; the probe is not in the repository.

| `compress` mode              | Bytes left | Memory per connection |
| ---------------------------- | ---------- | --------------------- |
| off                          | 100%       | ~7 KiB                |
| `shared` (reset per message) | 25%        | ~7 KiB                |
| `64KB`                       | 16%        | ~184 KiB              |
| `dedicated`                  | 8%         | ~236 KiB              |

Setting `perMessageDeflate` is not enough: every mode left the frames uncompressed until each `send`
call also passed its compress argument.

### Second evidence round, 2026-12-24

Twenty-seven recordings, three of each scenario, on an in-memory API with a repeatable harness
(`scripts/platform/perf/wire-capture/`, on branch `claude/rallar-wire-evidence`). Each figure is the
median. Where it differs from the sections above, this round is the newer one: the server changed
between the two.

What a member carries now, in KiB/s (Measured; the deflate columns are Derived, recomputed on 2026-12-25 with the zlib
that Bun uses, because the first figures came from Node's and were too low for server traffic):

| Member                     | WS received | reset deflate | shared context | HTTP received |
| -------------------------- | ----------- | ------------- | -------------- | ------------- |
| Grumpy Town guest, moving  | 58.2        | 11.4          | 4.8            | 4.5           |
| Grumpy Town host, moving   | 9.1         | 3.5           | 0.8            | 4.7           |
| Idle room of 2, 1 s        | 5.9         | 1.8           | 0.3            | 7.7           |
| Idle room of 8, 1 s        | 5.0         | 1.5           | 0.3            | 13.4          |
| Idle room of 2, 20 s       | 0.3         | 0.1           | 0.03           | 0.3           |
| Idle room of 8, 20 s       | 0.3         | 0.1           | 0.03           | 0.7           |
| Sender of 5 notes a second | 9.5         | 5.1           | 0.9            | 0.2           |

What each fix saves of the received WebSocket bytes on its own (Derived). The proposed bar is 20% of
the uncompressed bytes or 10% of the bytes left by a shared context:

| Fix                                     | Best case for it  | Uncompressed | Compressed | Clears the bar                    |
| --------------------------------------- | ----------------- | ------------ | ---------- | --------------------------------- |
| Compression, shared context             | guest, moving     | 92%          | -          | yes                               |
| Silent liveness                         | guest, moving     | 10%          | 39%        | yes, at a 1 s heartbeat only      |
| Silent liveness                         | host, moving      | 69%          | 60%        | yes, at a 1 s heartbeat only      |
| One receipt per message                 | sender of notes   | 47%          | 30%        | yes; not in the slices yet        |
| Platform payload as a value             | guest, moving     | 25%          | 15%        | yes; 8% compressed after liveness |
| Lean envelope                           | receiver of notes | 20%          | 8%         | borderline; 3% and 3% for a guest |
| Room event without unchanged room facts | guest, moving     | 2%           | 9.5%       | no; nothing left after liveness   |
| One copy of a snapshot page             | any steady room   | 0%           | 0%         | no: the second copy is gone       |

- **The idle cost is the heartbeat interval.** At the default 20 s an idle member receives 0.3 KiB/s,
  below the 1 KiB/s at which silent liveness was to be reconsidered. Grumpy Town renews about every
  2 s in practice. Slowing it would also cut its HTTP traffic, which silent liveness does not; the
  price is in how soon the room notices a host that is gone. That trade is not measured.
- **Heartbeat responses grow with the room.** The group heartbeat answers with 5.8 KB in a room of two
  and 15.4 KB in a room of eight. They, not the WebSocket, are the largest idle cost at 1 s.
- **Receipts outweigh the messages they confirm.** A sender receives two of about 970 B, `admitted`
  and `complete`, for each 1,000 B note, and the receiver answers it with an acknowledgement of
  1,070 B. Whether a caller relies on `admitted` is not checked.
- **Little of a repeated payload changes** (Measured, by JSON field): 19% of a client snapshot, 11% of
  a host heartbeat's room event, 52% of a client event, whose payload is mostly new ids and times.
- The app's own two string levels would take another 27% off the guest's uncompressed bytes after
  every platform fix (26% compressed). RW5 leaves them to the app.

### Compression trial, 2026-12-24

An unchanged API-v1 with compression switched on by a preload, real Chromium pages, and a proxy that
counted each connection's bytes. Medians of three rounds. With compression off, the count matches the
frames to within 1.5%.

| Mode                              | Town guest receives | Town host sends | Note sender receives | Note receiver sends |
| --------------------------------- | ------------------- | --------------- | -------------------- | ------------------- |
| off                               | 70.1 KiB/s          | 61.3 KiB/s      | 9.6 KiB/s            | 5.3 KiB/s           |
| reset per message                 | 12.5 (20% left)     | 10.5 (20%)      | 5.2 (55%)            | 2.7 (51%)           |
| context for what the server sends | 4.8 (8%)            | 9.5 (20%)       | 0.9 (9%)             | 2.8 (51%)           |
| context in both directions        | 4.5 (8%)            | 2.1 (4%)        | 0.9 (9%)             | 0.6 (12%)           |

What it costs the server, from one recorded round played to and from 300 sockets on Bun alone:

| Mode                              | CPU to send, per guest second | CPU to receive, per host second | Memory per connection |
| --------------------------------- | ----------------------------- | ------------------------------- | --------------------- |
| off                               | 0.05 ms                       | 0.06 ms                         | 21–59 KiB             |
| reset per message                 | 0.67 ms                       | 0.13 ms                         | ~24 KiB               |
| context for what the server sends | 1.40 ms                       | 0.13 ms                         | ~311 KiB              |
| context in both directions        | 1.33 ms                       | 0.09 ms                         | ~353 KiB              |

- **The computed figures hold on a real connection.** With Bun's zlib they put the guest at 4.8 KiB/s and
  the reset mode at 11.4.
- **RW10 decides only what the server sends.** Bun's `decompress` option decides what browsers send.
  Its `dedicated` setting takes a host's upload from 9.5 to 2.1 KiB/s for about 42 KiB more per
  connection. API-v1 uses it (RW14).
- **A thousand connections cost about 300 MiB more than today**, and compressing for one guest takes
  about 0.14% of a core. This is Bun alone on a four-core machine, not a medium-scale API run.
- **Browsers read every message back unchanged.** Chromium echoed 6,000 recorded and random messages
  in each mode without a difference, and Bun refused a small frame that unpacked past its size limit.
- **API CPU did not separate the modes.** One in-memory API used 50–100% of a core for two members in
  every mode, `off` included. That load is not compression, and its cause is not known.

### Compression in API-v1, 2026-12-25

API-v1 built with compression as its own setting (`RALLAR_WS_COMPRESSION`), no preload. The same proxy
counted one round of each workload per mode, in KiB/s:

| Member                | Off  | `shared` | `dedicated` |
| --------------------- | ---- | -------- | ----------- |
| Town guest, received  | 77.4 | 13.7     | 5.0         |
| Town host, sent       | 68.2 | 11.3     | 2.2         |
| Note sender, received | 9.5  | 5.2      | 0.9         |
| Note receiver, sent   | 5.4  | 2.7      | 0.7         |

The medium-scale gate passed in all four runs, its constants unchanged (2,842 operations, no failure):

| Run         | CPU of the three APIs | Highest resident memory of one API |
| ----------- | --------------------- | ---------------------------------- |
| on, first   | 170 s                 | 439 MB                             |
| off, first  | 170 s                 | 449 MB                             |
| on, second  | 204 s                 | 425 MB                             |
| off, second | 217 s                 | 438 MB                             |

- **On and off do not differ beyond the spread between runs**, which meets RW10's condition for
  `dedicated` as the default. That gate holds at most 14 sockets per API, so it says nothing about
  memory with hundreds of them. The estimate above, about 350 KiB per connection, stands for that.
- **Compression passes a TLS Caddy proxy** configured like the hosted one: the client negotiated it and
  received compressed frames with the context kept.
- **A small hostile frame costs more than before.** At Bun's default limit a 16 KiB frame unpacked to 16 MiB and took
  about 8 ms of CPU. API-v1 now closes a connection whose message is over 1 MiB (RW15), which bounds the memory. The
  tenth message over 128 KiB within 10 seconds closes the connection (RW17). A client that reconnects each time, or
  opens many connections, is not stopped.
- **CPU per connection was not bounded.** 5,000 messages that unpack to exactly 128 KiB took 0.83 MB of upload and
  2.5 to 3.4 s of server CPU, and the connection stayed open (Measured, with this repository's socket code and capacity
  gate on Bun, no database). The gate refuses nearly all of them, but only after they are parsed and decoded. Without
  compression the CPU is the same (3.2 s) and the upload 655 MB. The read limit (RW18, PR 1400, merged 2026-12-26) brings the same flood to 0.5 to 0.6 s.

### The wire meter, 2026-12-25

`npm run perf:wire` (PR 1391) runs both workloads and writes the tables. KiB/s for one member; the room is the mean of
four runs per mode, Town of six runs off and four on. `dedicated` is counted by the proxy (Measured):

| Member                      | Off                 | `dedicated`      |
| --------------------------- | ------------------- | ---------------- |
| Idle room, 20 s, received   | 0.33                | 0.03             |
| Note sender, received       | 9.02                | 0.90             |
| Note receiver, sent         | 4.90                | 0.62             |
| Town guest moving, received | 80.6 (68.9 to 88.1) | 7.0 (6.8 to 7.2) |
| Town host moving, sent      | 70.6 (60.1 to 77.4) | 3.3 (3.2 to 3.3) |

- **A Town rate does not repeat; bytes per match frame do.** The guest's KiB/s differ by up to 36% between runs, because
  the game sends 7 to 10 match frames a second. Divided by the match frames it received, everything a moving guest
  receives is 9.5 to 9.9 KB before compression (at most 4.6% apart) and 761 to 777 B on the wire.
- **The 6 KiB/s target is missed by the number of frames.** Compression leaves about 8%, as in the trial. At 772 B a
  frame, 6 KiB/s holds 8 frames a second; these runs had 9.2 to 9.4.
- **Heartbeat responses cost more than the socket in an idle room:** 0.44 KiB/s, about 4.5 KB each.
- **Platform levels as values** (Derived) would save 24% before compression and 11% on the wire for a Town guest.

### Not measured

- RTC data-channel frames, including the envelope a realtime room send carries.
- What a heartbeat's HTTP response needs to carry. It returns room snapshots, and it is how a member
  learns the leases others renewed
  (`packages/shared-web/browser/state-cache/group-heartbeat-snapshot-adoption.ts`).
- NACKs, and steady-state topology pushes (two frames of ~4,600 B appeared during setup only).
- Postgres-backed delivery, more than one API instance, and real networks.
- CPU and memory cost of compression on phones, and on a server with hundreds of sockets.
- Compression through Cloudflare or another load balancer in front of the hosted servers.

## Wire rules

Every Rallar product follows these. A product that cannot follow one records the reason beside its
budget.

1. **Bytes follow change.** Periodic traffic carries what changed since the receiver's last known
   revision. A full snapshot is for first sync, reconnect and repair.
2. **Liveness is silent.** Renewing a lease, a heartbeat or a presence window publishes nothing
   unless something a receiver acts on has changed. Receivers compute expiry from a lease they
   already hold.
3. **One encoding level.** A structured value is never carried as a JSON string inside another
   JSON document.
4. **Static facts cross once.** Keys, group descriptions, map or schema identities and policy
   values are sent when they change, not with every delta.
5. **One copy per session.** A session receives a publication once, whichever audiences it belongs
   to.
6. **A recipient copy carries what the recipient needs.** Routing facts the server used to choose
   the audience stay on the server.
7. **Compressed by default.** Every WebSocket connection negotiates compression. Budgets are still
   stated before compression as well as after.
8. **Metered.** Every frame a product sends is counted in real bytes by topic and direction, and a
   black-box run reports it.

## What each Rallar product does

| Product and owner                                                                           | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Rules      |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| **API-v1 shell** (`apps/api-v1`)                                                            | Negotiates `permessage-deflate` on every WebSocket with one context per connection (RW10), with the option visible in the serve options and a threshold below which small frames are sent as they are. Every `send` above the threshold passes the compress argument. Reports compression CPU and per-socket memory at medium scale before it becomes the default. Considers the same for large HTTP responses once they are measured.                                                                                                                                                                                                                                                                                                                                                                                                                          | 7          |
| **ALM envelope** (`packages/shared/al-contracts`)                                           | Ships one new envelope version. `payload.resource` carries a JSON value, not a string. `contentType` goes. `audit` goes once each reader has another source: most read `audit.createdTs` and already fall back to `id.ts`, but `state-snapshot-page.ts` and `is-rtc-topology-current-state-message.ts` compare `audit.createdBy` with `id.senderId` as a check, and that check goes with `audit` once no producer is found to rely on the two differing (ruled 2026-12-23). Expiry is stated once. The publication proof's field classes (`publication-proof/al-publication-proof.ts`) are restated for the new shape, since the proof signs `payload`, `constraints` and `qos`. The proof signs `resource` as a string today; signing a JSON value needs one canonical serialization that every signer and verifier shares, which is a design step of its own. | 3, 6       |
| **WS delivery** (`packages/shared/services/ws-queue-box-server`)                            | The recipient copy already drops `proof` (`to-ws-queue-box-server-recipient-copy.ts`). It also drops `recipientPeerIds` and other audience-selection fields the recipient does not use, and keeps `targets.groupRef` (RW12). Counts every outbound frame in real bytes: live, outbox, receipts, NACKs, hydration and guest sockets.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 5, 6, 8    |
| **Client state sync** (`packages/shared-server/rallar-system/client-state`, `state-sync`)   | A page renews its client session every 20 s, whatever its room lease (PR 1401). A principal's own sessions get one copy of a page. Snapshot pages carry the snapshot as a value, one level.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 1, 2, 3, 5 |
| **Group state and presence** (`packages/shared-server/rallar-system/group-state`)           | `group-state.event` carries the changed members and sessions plus revisions. The `group` record travels only when its own version changes. A session's publication key travels when the session appears. Lease-only renewals stay silent, as pure presence heartbeats already do.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 1, 2, 4    |
| **Director** (`packages/shared/api/room-directors`, `packages/shared-web/browser/director`) | The director's lease end stays in group metadata, and a renewal that only moves it raises no room revision and is not announced (RW25, which amends RW11). `watchDirector` reports director changes, not renewals; a claim reads the room first. The relay heartbeat is reviewed against rule 2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 2, 4       |
| **Topology** (`packages/shared-server/rallar-system/topology`)                              | Measured first. If a steady room receives repeated full topology snapshots, a recipient gets its own next hops and the changes, not every session's.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 1, 6       |
| **Receipts and controls** (`packages/shared/al-contracts/al-control.ts`)                    | Measured first with a receipt-bearing workload. Peer-id lists in receipt controls are a candidate for rule 6.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 6          |
| **Browser facade** (`packages/shared-web/browser/messages`, `realtime`)                     | Typed channels send values, so an app never stringifies a payload itself. Exposes per-topic byte counters for both directions so an app developer can see what a room costs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 3, 8       |
| **Realtime over RTC** (`packages/shared/rtc`, `packages/shared/multicast`)                  | Measured first. The envelope rules apply to RTC frames; data channels get no transport compression, so rule 3 and rule 6 matter more there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 3, 6, 8    |
| **Rallar black box** (`packages/shared-test`, `apps/rallar-black-box`)                      | Owns the wire meter. Browser agents record received and sent bytes by topic and carrier; the server's egress counters join the run artifact; artifact analysis reports both budgets and fails a recipe that names a budget and exceeds it. The Recipe Console shows the table.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 8          |

Application protocols are outside this plan. An app benefits without changing: compression, the
envelope, state sync and presence are platform traffic. What Rallar offers an app is the value
channel, the byte counters and these rules as guidance in `docs/`.

## Budgets

The envelope and payload rows are confirmed (RW9). RW26 sets the 1 s idle row and RW28 the Grumpy Town row on the
wire. The other traffic rows are provisional: the maintainer confirms the numbers before any of them gates a run. Each budget is stated twice: bytes before compression, and bytes on the wire.

| Budget                                                   | Now (Measured)                                            | Proposed before compression          | Proposed on the wire                 |
| -------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------ | ------------------------------------ |
| Platform traffic to an idle member, 1 s presence renewal | 7,180 B before compression, 2,075 B on the wire a renewal | ≤ 7,500 B a renewal with HTTP (RW26) | ≤ 2,250 B a renewal with HTTP (RW26) |
| Platform traffic to an idle member, default 20 s renewal | Not measured                                              | set after slice 1                    | set after slice 1                    |
| Envelope around a small room message                     | ~1,010 B                                                  | ≤ 700 B (RW30)                       | reported, no budget                  |
| Wire bytes for a payload of N bytes of JSON              | up to 2.4 × N                                             | ≤ N + envelope                       | reported, no budget                  |
| Grumpy Town guest in a round, app protocol unchanged     | ~60 KiB/s                                                 | set after slice 1                    | ≤ 460 B per match frame (RW28)       |
| Platform traffic per member as a room grows from 2 to 8  | Not measured                                              | grows linearly                       | grows linearly                       |

Both idle rows are for a two-member room. The Grumpy Town row's budget
before compression is what the platform alone reaches (ruled 2026-12-23): slice 1's "platform levels
only" figure replaces the 30 KiB/s first proposed, which may have assumed the app's own string levels
gone.

## Next two slices

1. **The wire meter (built, PR 1391).** Server egress and browser ingress agree within 2.1%, the proxy matches the frames
   within 1.4%, two runs of the room agree within 5%, and a Town guest's bytes per match frame within 4.6%. Missed: a
   Town rate within 10%. Not met: RW3. Playwright page hooks count the bytes, not the browser agent, and the run's
   artifact does not hold them. That increment waits until a budget needs it (RW9).
2. **A short room lease does not renew the client session each round.** Browser only. The evidence of 2026-12-25 replaced
   "a renewal publishes no client snapshot or event":
   - A client renewal already goes only to the member's own sessions (D244), and only the director's room renewal is
     published. In every window all state sync was one of these two renewals (Measured, in-memory API).
   - In a room that renews each second, the client renewals are 97% of an idle member's compressed bytes and 18% to 25% of
     a moving Town guest's (Derived). The page already has each of those snapshots from its own heartbeat's HTTP
     response (Measured). Pages with a short lease skip the 20 s rule that every other page follows.
   - Silencing them on the server would leave a sequence gap before the next real event, and save 0.02 KiB/s more.
   - Accepted (RW19, PR 1401, merged 2026-12-26): on a slow machine play resumes 0.9 s later after a lost host (12.95 to 13.87 s, 12 and 14 matches,
     Measured); at full speed there is no measurable difference. The room lease used to reach the server aged by the client
     request before it, and now lasts its configured 11 s.
   - Acceptance: one client renewal per 20 s while the room renews each round; the idle 1 s room at or below 0.05 KiB/s
     compressed; a lost member noticed no later than now, and play after a
     lost host resumed up to about 1 s later on a slow machine (RW19); a dropped RTC peer recovers in such a room.
     Town is judged by replay and message counts, because its frame rate differs between runs.

## Later outcomes

Ordered by measured value, not yet sliced. Each becomes concrete when the meter and the previous
slice's evidence select it.

- **Compressed heartbeat answers: done in https://github.com/intact-software-systems/ar-eye-hunter/pull/1438, merged and live
  on the hosted API 2026-12-27.** A room heartbeat is answered with the whole room, uncompressed: 5.3 KB
  for 2 members, 14.9 KB for 8, 27.7 KB for 16. At a 1 s renewal a member receives, all traffic and headers counted, 5.4,
  14.1 and 25.0 KiB/s.
  - Result (Measured, Caddy 2.11.9, in-memory API, room of two): 5.39 to 5.41 KiB/s before, 1.84 to 1.92 after. Rooms of
    8 and 16 were measured only with the first, wider rule: 3.5 and 5.3 KiB/s.
  - The rule names two answers: the `POST` heartbeats of a client and of a group session. Compressing the snapshot reads
    too added nothing visible in this workload, so they wait until the meter shows that they matter.
  - It matches the request target as Caddy forwards it, `{uri}`. Caddy decodes `%2F` before a `path` match, so other routes
    could reach a match on the path (Measured).
  - Caddy and not API-v1: a few lines, no work in the Bun process, about 0.07 to 0.15 ms per answer saved there. So a local,
    self-hosted or CI server answers uncompressed, and the daily budget run for the idle room has the hosted Caddyfile in its path (PR 1590).
  - A test runs the written Caddyfile in a real Caddy and sends all 144 operations of the OpenAPI document through it,
    because `caddy validate` accepts rules that compress too much or nothing.
  - Grumpy Town (1 s) and Dropworks (2.5 s) gain. AR Eye renews at the default 20 s. Relic uses the games host, which has no
    such rule; a short renewal there would need one.
  - It lowers the wire bytes only.
  - Accepted (RW20): what the size of these compressed answers can reveal, the join code's hash included.
- **The idle room measured again, 2026-12-28** (`main` at 450e00d0b2, 1 s renewal, three 60 s windows a size, the rollout's own Caddy
  configuration with TLS and HTTP/2 in the path, preflights counted; all Measured, medians of what one member receives):

  | Members | Wire, a renewal | Wire, KiB/s | Before compression, a renewal | Before compression, KiB/s |
  | ------- | --------------- | ----------- | ----------------------------- | ------------------------- |
  | 2       | 2,059 B         | 1.91        | 7,073 B                       | 6.56                      |
  | 4       | 2,654 B         | 2.45        | 10,356 B                      | 9.57                      |
  | 8       | 3,829 B         | 3.48        | 16,736 B                      | 15.22                     |

  - RW21 was met by a little and RW23 was not: 6.56 KiB/s against 6. The 5.4 KiB/s behind RW23 was too low; why is Unproven. RW26
    replaces both with limits a renewal.
  - HTTP is 97 to 99% of it: the renewal answer, and a preflight for each renewal because the request id is in its path.
  - Bytes a renewal is the better guard. With 100 ms more round trip the room of two fell 16% in KiB/s and changed 1% a renewal
    (one run), so a slower server would pass a limit per second. Between runs it varies by at most 0.6%.
  - A check must also hold the number of renewals, the members listed, both compressions, TLS with HTTP/2, and count preflights.
    The daily check does (PR 1590, 71243ed9a6, 2026-12-31).
- **An answer with the leases only, if the idle budget asks for it.** While the revision is unchanged only the lease times
  differ; the body would be 200 B instead of 5.3 KB, and a member would receive about 0.7 KiB/s (Derived), against 1.9 with
  compression. A full answer
  every 20 s must remain, because it repairs what a page missed. It helps only products with a short lease.
- **Survivors take over when they may: measured, waits for the maintainer.** It is a Grumpy Town change (RW5 leaves that app
  outside), so it is no slice of this plan and would be its own pull request. The page reads the room when the claim falls
  due instead of at its next one-second read; the claim and its write are unchanged.
  - Measured, host cut to play resumed, mean of two build pairs ±2 standard errors: -0.44 ± 0.24 s at full speed,
    -0.11 ± 0.58 s at 2 of 4 cores and -0.23 ± 0.77 s at 1.7 (neither shown).
  - It does not make up for the heartbeat change's delay on slow machines: `main` to both changes is +0.59 ± 0.72 s at
    2 cores and +0.63 ± 1.07 s at 1.7.
  - One behaviour changes: a host silent for 11.5 to 12.5 s can keep its seat today by luck of the poll, and would lose it.
  - Seen on the way, cause not sought: on plain `main` at 1.7 cores, play did not resume within 60 s in 2 of the 48 matches.
- **A director's renewal is no longer announced (RW25): merged on 2026-12-31 (PR 1474, 621a02d57d), on the hosted API since 06:13 UTC.** The lease end stays in group metadata, but
  a renewal that only moves it raises no room revision and publishes nothing.
  - Measured in Grumpy Town, three 20 s windows a side: a moving guest receives 438 to 471 B per match frame on the wire, against
    582 to 612 on `main`, and no room event, against 18 or 19.
  - Two claimants still give one director, in memory and on PostgreSQL.
  - Takeover missed the limit set before the run: 41 runs a side, a mean difference of -25 ms, but an upper bound (one-sided 95%)
    of 381 ms where 250 was the limit. Not shown slower, and not shown as fast. It is measured again, with more runs, on the final code.
  - Measured again on 2026-12-28 and 29 (a56d58b3e5 against `main` at 77c0b804e3, rules fixed before): all three parts passed.
    Takeover, 74 runs a side: 53 ms earlier on average, upper bound 36 ms. A silent guest in rooms of four and eight: published 123 to 597 ms
    after the lease end in 20 of 20 runs (limit 1,000), last unrepaired loss at most 1,293 ms after it (limit 2,000). Match frame: 437 to 468 B
    against 584 to 617.
  - **The late announcements are explained** (108 more runs, 2026-12-29 and 30; checked by an independent reviewer). Only another member's next
    renewal announces a silent guest (RM12). Where all pages send in the same instant, a brief stall of the server puts the renewals in step, and the
    notice waits for the next round of them: over 1.0 s after the lease end in 5 of 53 runs in a room of eight, against 1 of 45 on `main` (p = 0.21);
    0 of 32 where they do not send in step. Part of it is probably the change: on `main` a leader's renewal also led to a new layout, which
    announced the guest in 12 of the 45 runs, and its work did so directly in 4. The bound is one renewal interval plus publishing, as RM12 states.
  - **A repair for the late announcements was built and measured, and is not merged. Decided 2026-12-31: "Leave departures as is" (RW29).** A renewal shortly
    before another member's lease end queues the work for that end. It is a rooms topic, not a wire topic.
    - Measured on 2026-12-30 against PR 1474, limits fixed before the runs. Departure published after the lease end, mean:

      | Room and policy            | Runs a side | Without | With   |
      | -------------------------- | ----------- | ------- | ------ |
      | 2 members, 11 s lease      | 20          | 540 ms  | 262 ms |
      | 3 members, 11 s lease      | 20          | 384 ms  | 238 ms |
      | 8 members, 11 s lease      | 20          | 158 ms  | 178 ms |
      | 2 members, default (120 s) | 6           | 7.0 s   | 2.1 s  |

    - Two limits missed: 279 ms sooner in the room of two where 300 was asked, and one run in the room of three wrote 6 rows where 5 were
      allowed. The set was not repeated. At rest it wrote no row.
    - The remaining page in the room of two sees the departure 176 ms sooner. The price is about 180 lines, and about 11 to 12 KB before
      compression for each remaining page and departure in rooms of three and eight.
    - An independent review recomputed the figures and prefers a smaller version (one member queues one row). The session recommends to leave
      the wait as RM12 states it: at an 11 s lease the gain is a quarter of a second in small rooms and none in a room of eight.
  - A cost found by the review: the renewals also made the server look for members whose lease had ended, once a second. Without
    them a guest who drops out silently is announced 11.5 to 20.7 s after the cut instead of 10.2 to 11.6 s, and in a room of
    eight the pages behind that guest lose unrepaired messages for 17.5 s on average instead of 11.3 s. A room of four lost none.
- **A silent dropout is noticed when the lease ends: merged on 2026-12-28 (PR 1486, f32aac4a82).** It is the condition of the change above, which can now go on. The maintainer decided on
  2026-12-28: "Remove them at once" (RM12, which amends D914). The same gap is on `main` in every
  room without a director. Measured, room of eight, 11 s lease, 5 of 5 runs: the departure is published 9.6 to 28.6 s after the
  lease end, and unrepaired messages are lost until 20.2 to 39.2 s after the cut. Nobody looks until the layout is refreshed (about
  every 30 s) or the expiry sweep runs (every 60 s).
  - Chosen: another member's renewal that finds an ended lease queues the existing summary work, which reads the leases again and
    decides. A prototype published within 0.2 s in 7 of 7 runs, and added no write and no statement at rest (3 runs a side).
  - Not chosen: a durable deadline (writes at rest; worth it only to notice a lone member), a sweep every 5 s (each API process scans
    every session), dead-link reports (none is sent with an 11 s lease, because the page drops the guest first).
  - The build reads only ended leases: 0.32 to 0.35 ms a renewal in a room of 200, against 0.28 to 0.30 before (Measured). At most eight
    members announce one departure. Measured in five runs: published 0.14 to 0.42 s after the lease end, last loss 0.59 to 0.92 s.
  - The price: a member who stalls past the lease and returns is now dropped and listed again within 0.5 s. Their own live updates
    reach the others about 0.75 s later than on `main` (Measured, room of four, five runs a side).
- **One receipt per message: closed, not worth it (2026-12-27).** Dropping `admitted` saves 34% of what a note sender receives,
  which is only 62 B a message on the wire, 0.28 KiB/s at 4.6 notes a second (Derived from one local run; receipts were
  99.8% of the sender's plain bytes, Measured). Any receipt ends the client's first-hop wait. Without `admitted` a recipient
  slower than 2 s makes the client send the whole message again, and one slower than about 8 s turns a message that the
  server holds into a failed one (read from the code; a build without it was not run). Merging the two needs a timer that
  works across API instances for the same saving at best.
- **When a ready change goes in.** The maintainer on 2026-12-28: "I think we should go ahead with the ready PRs once the evidence is clear
  and the branches are green. We don't have to wait for 1.0 cleared." A change whose measured target is missed
  needs the maintainer's word. The envelope version no longer waits either: ALM 1.0 is
  ready since 2026-12-29 (D1463), which also counts the hosted rehearsal (D1133), so both conditions of RW7 are met. Its worth after
  compression is worked out anew before anything is built.
- **Room deltas are dropped for now.** A room event without its unchanged facts saves 9.5% compressed at best, under the
  10% bar, and nothing after silent liveness. The meter decides if they return.
- **The envelope version.** One change across `packages/shared`, `packages/shared-web`,
  `packages/shared-server`, every app, every test and recipe, the public API snapshots, the ALM
  guide, the limits page and the OpenAPI document where it names the envelope. No decoder for the
  old version remains. About 250 files build or parse `payload.resource` as a string today. It
  lands after ALM 1.0 and the hosted row of the upgrade rehearsal (ruled 2026-12-23).
  - **Proposal of 2026-12-30, not decided: a small version, in this order.** Worked out on `main` at ba8373f579 from the recorded frames, with
    today's longer message ids put in. All figures are Derived, as shares of the bytes before compression and on the wire.
    1. _Shared ids, no change of format._ A message carries three unrelated random ids. When the trace and resource id default to the message
       id's random part, a Town guest receives 10% less on the wire, a Town host sends 13.5% less and a small note costs a third less.
       **Merged on 2026-12-31 (PR 1574, ec30a367a2; on the hosted API since 06:51 UTC), though its limit is missed.** Medians of three runs a side: a moving guest receives 7.2% less for each match
       frame (limit fixed beforehand 8%), a host sends 12% less, and a note costs a third less (Derived). About half of the gap to the expected
       10% comes from the leader's announced renewals, on the measured `main` then, gone since PR 1474. The maintainer: "Merge 1574 when green" (RW27).
    2. _One encode and one decode function_ for every carrier, first writing today's text.
    3. _The lean form on the socket and data channel only_: the payload text unescaped behind a short header, repeats and defaults left out,
       smaller receipts. With step 1 a Town guest receives 32% less before compression and 22 to 24% less on the wire (about 1 KiB/s); a note
       costs half. The message in memory, its signatures and every stored row stay as they are, so no pending row is lost, and about 9
       production files change instead of 48. This departs from RW4's payload as a value, so it needs the maintainer's agreement.
    - Step 3 must still save 10% on the wire or 20% before compression.
    - **Worked out again on 2026-12-31: step 3 passes its bar, by a little on the wire. Decided the same day: "Build it in steps" (RW30).** The 22 to 24% above counted step 1's saving
      too. New frames of `main` at 139d6f1ae8 or later, three rounds a workload, each frame written in the lean form and read back: 9,930 of 9,930 came back
      exactly. The model's bytes for today's form match the socket within 1.1%. Medians, shares saved (Derived):

      | Traffic                      | Before compression | On the wire | Wire now, KiB/s | Lean, KiB/s |
      | ---------------------------- | ------------------ | ----------- | --------------- | ----------- |
      | Walking Town guest, received | 32%                | 12%         | 5.09            | 4.48        |
      | Town host, sent              | 32%                | 24%         | 3.29            | 2.49        |
      | Small notes, sent            | 42%                | 26%         | 0.41            | 0.31        |
      | Small notes, received        | 40%                | 24%         | 0.49            | 0.37        |

      The receipts are in today's form there. An idle room gains nothing. One-letter keys add about 1 point on the wire for a guest, so readable keys are the
      better choice. The random message id is the dearest header part left (about 9 points); written shorter it gives 1 to 2 points more.
    - **Step 2 goes into step 3.** Read from the code: each live carrier already encodes in one place and all share one decoder. Alone it removes
      30 to 50 lines and a second decode of each message to a guest. Stored rows and the links between servers keep today's form.
    - An absent signed field and one that holds its default sign differently, and the payload is signed as its exact text. So the lean form marks an
      absent field and never writes the payload anew.
    - Header size: a small note's envelope goes from 1,151 to 654 B with readable keys, so RW9's 300 B becomes 700 B (RW30).
    - The switch is the main cost. For PR 1574 the pages were live 1 h 43 min before the API, so with a strict switch games would fail for about
      that long. Three releases (RW30): the first reads both forms and still writes today's, the second writes the lean one, the third deletes
      the old reader.
    - **Release 1 is pull request 1611, merged on 2027-01-01.** The hosted API runs it since 10:56 UTC that day, the pages
      since 11:29 and the games server with the same deployment (59d6e29a). Every product receiver reads both forms; nothing writes the slim one.
    - Before release 2 writes it:
      - the API and the game servers run release 1 (met on 2027-01-01) and never go back behind it. Pages and headless agents need not: a slim
        text goes to them only once they are known to read it. The control server receives none
      - the test and measuring tools that match raw text read the slim form too. Done: pull request 1643, merged on 2027-01-01 (b08b0d85). Needed first were: the wire meter, `product-socket-receive-fault.ts` and the page tests' frame observers, which else see less and stay
        green. Tools that fail loudly may wait
      - the writer makes the slim text after the scripted fault decision, in the carrier's own send. So the fault port keeps reading today's text, and
        nothing for it goes into the page. Two sends on the socket client (direct and delayed), one on the data channel, which also carries other text
      - the room-send measurement keeps measuring today's form until its stand-in socket says that it reads the slim one
      - only ALM messages get the slim form; heartbeats and app JSON share the RTC channel. The browser socket sends a stored row's text today
      - `browser/rallar.ts` needs room: a writer with the choice below takes about 460 B (Measured, prototype). PR 1624 took 1.4 to 2 KiB out of the
        page (D1506, merged on 2027-01-01). With PR 1611 on top it is 388.3 KiB of 390, which leaves about 1.7 KiB (Measured)
    - **A tab from before release 1, tested on 2026-12-31** (prototype, real sockets, RTC in Chromium):
      - what it does with a slim text: one console error, that message is lost, the connection stays open. A strict switch would lose it every ALM message.
        The page reload removes such a tab only when it reaches a safe point, and some games have no reload
      - so a side writes the slim form to a connection only once it knows the other end reads it, one boolean a connection:
        - socket: a release 2 page always writes slim, and the server answers slim once it has read slim there. In 24 recorded pages this
          took 3 or 4 server messages
        - data channel: the side that opens it sets the channel's `protocol` field to `al5`; the other side then writes slim, and the opener does
          once it has read slim
      - all four pairs of old and new lost nothing, provided every API and game server runs release 1 before any page of release 2 is live, and is
        not rolled back below it. That is the condition for the rollout
      - not run yet: a whole old page against a whole API, Firefox and Safari for `protocol`, guest sockets, a cluster
      - **For release 3:** release 1 pages always write today's form, and heartbeats on the data channel need the same `JSON.parse`. Proposal: release 3
        deletes the writer of today's form and the choice for each connection, and keeps that one reading branch. It changes RW30, so the maintainer decides
    - A room of 200 over RTC gains little: a frozen audience list makes a small note 7,930 B, 7,483 B slim (6%; a room of two 45%; Derived, before
      compression, and RTC has none). A shorter audience list is separate work and is measured first.
    - Dropped by the figures: the payload as a value in memory and in rows, canonical signing for it, and `audit` as its own step. An idle room
      gains nothing (0.4% on the wire), and parsing gets cheaper by 0.1 to 0.3 ms a second only.
    - Open for the maintainer then: RW9's 300 B (today about 990 B, lean and readable about 520 to 570 B), readable or short keys, and the switch: with
      a strict switch the games cannot exchange messages until each is deployed, about 35 minutes in the recorded example.
  - **Head start, asked for by the maintainer on 2026-12-27.** RW7 stands: nothing that changes a byte lands before ALM 1.0. Two
    preparations are worth doing now, each proved by comparing every producer's exact text and signing input before and
    after: one reader for a message's creation time (10 uses in 7 files, merged as PR 1469), then one builder and one decoder for `resource`
    (about 20 hand-written producers and 28 parse sites). The types, proof classes, tests, recipes and documents wait,
    because they would go stale.
  - **300 B is not reachable with readable keys and `groupRef`** (Derived from recorded frames). A small note's envelope is 960 B
    today and 490 B with every field gone that repeats another or holds a default. One-letter keys would give 298 B. RW9's
    number goes back to the maintainer.
  - On the wire a note falls from 133 to about 62 B with a kept context, and the two receipts from 181 to about 121 B. What is left
    is mostly random ids, so the trace id, a second UUID a message, matters more there than the names of fields.
  - **A leaner receipt belongs to it.** Kept as an ALM message it is 440 to 499 B, above the 256 characters under which API-v1 does
    not compress, so that threshold can stay. Going below it would cost more on the wire until the threshold falls too.
  - **RW8's condition is met** (read from the code): every production producer sets `audit.createdBy` to the sender, topology
    included. `audit.createdTs` does differ from `id.ts` in topology hydration and view resync, so the change must say which
    time `id.ts` carries.
  - `serializeCanonicalJson` can sign a value, but it refuses dates, `undefined` in arrays and collections over 256 entries, and took
    409 µs for a 22 KB value against 32 µs as a string (one small run).
  - AppInbox, AppOutbox and WS outbox rows are ALM messages too. A pending row of the old version would fail after the change, room
    deadlines among them. What happens to such rows needs a ruling before the change is built.
- **Value channels in the browser facade**, landing with the envelope version.
- **RTC, receipts, topology and HTTP**, each measured before any change.
- **Budgets in the loop.** Black-box recipes name budgets; the hosted distributed run reports wire
  cost per agent; a regression fails the recipe that owns the budget.

## Constraints

- **AppInbox stays the only path for incoming database mutations.** This plan proposes no write
  outside AppInbox. Silent liveness changes what a renewal publishes, not how it is written. If a
  later design wants the server to renew a lease from socket activity, that is a new write path
  and needs the question, the options and the maintainer's answer the mutation doctrine requires
  before any code.
- **The ALM upgrade rule applies to the envelope version.** No wire freeze and no compatibility
  window: a tab on the old build is refused until it reloads, a stored envelope of the old version
  is refused `unsupported`, and no row is migrated. The skew cost is added to the Upgrade skew
  section of `docs/rallar-alm-limits.md` in the same change. The Cloudflare apps and the API
  go out on a `main` push by two workflows, so the window between the two is the skew to state.
  For the read limit (`be34cc8e0`) the API had it at 00:10 UTC, the apps and the games server from
  00:43 to 00:47. Since D1441 each merge that changes the API's code rolls the API out.
- **Signed bytes.** Publication and receipt proofs sign classified envelope fields. Any field the
  envelope version moves or removes is reclassified in the same change, with the proof tests.
- **Convergence gates are not weakened.** No medium-scale constant, operation matrix or assertion
  changes to make a wire change pass.
- **Compression has a cost.** It is adopted on measured CPU and memory, with a size threshold, and
  can be turned off per deployment.
- **Compression can leak through size.** A shared context compresses everything on a connection
  together, so a frame's size can reveal whether content a sender controls repeats a secret in the
  same stream. Two kinds of secret do share a context with messages other room members choose: the
  ICE password and DTLS fingerprint inside RTC signaling, and the SHA-256 verifiers of a join code or
  guest invitation inside group state. Access tokens, socket tickets, TURN credentials, join codes and
  invitation secrets travel over HTTP only (read from the wire contracts, not captured). Reading either
  needs an observer of the encrypted frame sizes who also sends into the room. `shared` keeps nothing
  between messages, for a deployment that must rule it out. The maintainer accepted this (RW16).
- **Rulings are recorded.** The rulings so far are RW1 to RW30 in `docs/decisions/wire.md`. Each
  further ruling becomes the next `RW` entry, in the pull request that first
  acts on it.

## Decisions still open

1. The traffic budgets that remain: the default 20 s renewal, growth from 2 to 8 members, and a Grumpy Town guest before
   compression (RW5). RW26 and RW28 set the others. Also whether a run
   over a limit blocks a pull request: the check reports first, and the question is put after ten clean runs on `main`. The first
   check, for the Town row, is on `main` (PR 1519, 5adc9c4e6c, 2026-12-29); the idle row's too (PR 1590, 71243ed9a6, 2026-12-31).
   - Its first runs on `main` were red twice for a machine a little slower than 8 frames a second, at 640 to 660 B. Since PR 1531
     (ba8373f579, 2026-12-30) a run from 7 a second counts when it is within the limit. The ten clean runs count from there.
   - On GitHub's machines eighteen trial runs gave 608 to 662 B a match frame at 8.1 to 10.5 frames a second (Measured, 2026-12-28).
     Its window opens at the start of the round, where a frame is about 20 B lighter than after 20 s of standing still.
   - Ten clean runs means ten runs within the limit on an unchanged limit and workload, counted for each budget apart: Town's starts again at 460 B. A "not measured" run neither counts nor
     resets, but is reported.
     Two so far for both budgets: 139d6f1a (2026-12-31) and f986c98a (2027-01-01: 414 to 426 B a match frame, 2,073 to 2,087 B a renewal).
   - A match frame costs a walking guest 375 to 392 B, and everything else 380 to 436 B a second at any pace (Derived from 33
     recorded runs since PR 1474 and 1574). So the figure falls when the game sends more often, and one limit a frame cannot tell pace
     from cost.
   - **Measured with walking players after both merges, 2026-12-31** (the repo's own check, sides rotated, the rule for the new limit fixed
     before the runs):

     | Version                              | Runs | B on the wire per match frame |
     | ------------------------------------ | ---- | ----------------------------- |
     | `main` at ec30a367a2, one machine    | 9    | 414 to 428                    |
     | `main` at 324101ffb5, GitHub machine | 3    | 419 to 437                    |
     | `main` with PR 1574 taken out        | 9    | 459.5 to 470                  |
     | `main` with PR 1474 taken out        | 9    | 558 to 583                    |

     One run without PR 1474 failed its own check for walking (59% of the time, more than 60% asked). Everything that is not a match frame
     costs 399 to 422 B a second, against 1,819 to 2,013 without PR 1474.
   - **Decided 2026-12-31: 460 B instead of 700 B** ("Lower it to 460 B", RW28; PR 1599, 139d6f1ae8). It stands 5% above the highest run on `main`. Every set of three runs
     without PR 1474 or without PR 1574 had at least two runs above it, so the check would have turned red each time. Two of the
     nine runs without PR 1574 were not above it, so by the rule fixed before the runs (all runs above) that loss is not caught for sure;
     RW28 says so. A second limit for the rest of the traffic is not needed for these two setbacks.
2. Whether to limit what many connections can cost together. With the read limit (RW18) one connection costs 0.6 to 0.8 s of
   CPU per MB it uploads, but about 20 connections, each within its limits, can still fill one process with some 54 KB/s
   (Derived). No limit on open connections per account, guest or address was found. Clock requests are answered before the
   gate, without a limit (cost Not measured). Not yet put to the maintainer.
