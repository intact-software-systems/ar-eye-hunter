# ALM topic-policy advertisement (A7)

Queue item 6 of `plans/active/alm-v1-production-readiness.md`, a 1.0 Blocker: "A client cannot
learn a topic's fanout or participation before it sends" (D482, D517). This file is the design and
the slice list. The pull request that completes it deletes it, as `plans/README.md` requires.

Evidence is marked **read** (read in the code at `8d6d07993`) or **run** (a test run on this
branch).

## 1. How each carrier decides today

A topic's policy is declared on the WS server and nowhere else. A declaration is
`ws.defineTopic({ topicId, typeId?, scope?, fanout?, maxPayloadBytes?, participation, ... })`; the
router adds `defaultFanout` (`live-only`) and `allowImplicitUserTopics` (`true`), and a proxy rule
may add a fanout of its own (**read**:
`packages/shared-server/rallar-system/websocket/router/rallar-server-ws-topic-registry.ts`,
`rallar-server-ws-router.ts:423-502`). Every declaration is made while the server is composed;
nothing declares or removes a topic after start, though the registry does not forbid it (**read**:
the callers of `defineTopic`, `removeTopic` and `proxy` outside tests).

- **WS** decides at the server's ingress, after the send. It refuses an unknown topic, a granted
  topic's publication that names no room, a payload over the topic's limit, and a live publication
  on a topic whose effective fanout is `outbox`; the room authorizer then refuses a publisher that
  holds no `publish` on a granted topic.
- **RTC** decides in the page, from what the page itself knows. A topic is granted when a typed
  channel of the page declared `access: 'granted'` or the cached room snapshot holds a grant row
  that names the topic (**read**: `browser-granted-topics.ts`, D517). The page knows no fanout.
- **`rtc-with-ws-fallback`** is RTC until a hand-over, then WS, so it gives either answer.

The browser reads `/api/config` once per connect (**read**: `initialise-browser-middleware.ts:304`)
and keeps `serverPeerId` from it; nothing in it, in the room snapshot or on the socket states a
topic's policy.

## 2. Where the answers differ

| # | Send                                                                                                             | `ws`                                                                                                        | `rtc`                                                                 | After this plan                                                          |
| - | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1 | A member's send on a topic the server declares `granted`, where no channel declares it and no grant row names it | refused `no-publish-grant` by the server, after the send                                                    | carried unsigned to every room member                                 | refused `no-publish-grant` at the origin on every carrier                |
| 2 | A live publication on a topic whose effective fanout is `outbox`                                                 | NACK `unsupported` after the send; the live handle stays `transport-accepted`, the refusal is evidence only | delivered                                                             | refused `unsupported` at the origin on every carrier                     |
| 3 | A channel declared `access: 'granted'` on a topic the server treats as `members`                                 | delivered to every member                                                                                   | signed, and refused by any receiver that reads the topic as `members` | refused `unsupported` at the origin on every carrier                     |
| 4 | A grant row that names a topic the server does not declare `granted`                                             | the topic stays `members`: everyone publishes and receives                                                  | the topic is granted: a publisher needs `publish`                     | `members` on every carrier                                               |
| 5 | A send on a topic the server does not carry (implicit topics off, or a type a granted topic's definitions omit)  | NACK `no-route` after the send; a receiptless handle stays `transport-accepted` with no evidence            | delivered                                                             | the WS leg is refused `unsupported` at the origin; RTC stays (by design) |
| 6 | A send on a topic whose fanout is `none`                                                                         | the server's handlers take it; nobody else receives it                                                      | delivered to the room's peers                                         | stays (by design)                                                        |
| 7 | A payload over a declared topic's `maxPayloadBytes` and under the page's own limit                               | NACK `overloaded` after the send                                                                            | delivered                                                             | not changed here; a question for the maintainer (section 7)              |
| 8 | A send that names no room on a topic declared `scope: 'room'`                                                    | NACK `unauthorized` after the send                                                                          | no such send: an RTC send names a room                                | not changed here                                                         |
| 9 | A send the topic's `validate` or `authorize` callback refuses                                                    | NACK after the send                                                                                         | delivered                                                             | stays: the callbacks are server code and cannot be advertised            |

Rows 1 and 2 are the two A7 names; row 1 is the most important, because it is an authorization
difference. Both are pinned as the page behaves today in
`packages/tests/shared-web/messages/publication/browser-topic-policy-dispatch.test.ts` (**run**: 4
passed); the WS server's answers are pinned in
`packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-ingress-refusal.test.ts`
(row 2) and `apps/api-v1/test/services/ws-room-granted-delivery.test.ts` (row 1) (**read**). The
slice that builds the send-time decision turns the page's pins.

Why rows 5 and 6 stay on RTC (**read**):

- Row 5: an RTC topic id is any route id, not only `app.*` or `room.*`
  (`browser-message-input-validator.ts:423-433`), and Relic's authority client sends on
  `relic-hunters.authority`, which its server neither declares nor could carry
  (`apps/relic-hunters-v1/src/game/rallar-game-authority-adapter.ts:20`). A topic the WS server
  does not carry is a peer-only topic.
- Row 6: the CRDT topics declare `fanout: 'none'` for an update and the browser sends the same
  update over both carriers (`install-rallar-crdt-ws-topics.ts:114-145`,
  `browser-crdt-transport.ts`). A fanout says what the WS server does with its copy.

## 3. The design

**What is advertised.** The WS server's topic declarations, as data: the router's `defaultFanout`
and `allowImplicitUserTopics`, each declared topic's `topicId`, `typeId` where it names one,
`participation` and `fanout`, and each proxy rule's selector, fanout and `suppressDefaultFanout`.
No callback, no `serverProducerIds`, no payload limit. It is one value,
`RallarServerWsTopicPolicy`, in `packages/shared/api/ws-topic-policy/`.

**One rule, asked twice.** Three pure functions move from the registry and the router into that
folder, written over the declarations: which declaration a message's topic and type meet, whether
the server carries the topic at all, and the fanouts an admitted message is published on. The
server's ingress asks them of its own registry, as it does today. The page asks them of the
advertised value. Neither side keeps a copy of the rule.

**Where a client reads it.** In the `/api/config` response, as the required field
`wsTopicPolicy`, beside `serverPeerId`. The page already reads that response on every connect,
before it builds a carrier, so there is no extra round trip and no send can precede it. A server
that serves its own `/api/config` (Relic) states its own router's policy.

**How it stays current.** Declarations are fixed when the server is composed, so the policy
changes only with a deploy. The page reads it again at every connect. A page that stays open
across a deploy keeps the old policy until it connects again, and until then the server's own
refusal answers, after the send, as it does today: the server stays the authority and the page's
check is an early copy of it. This is one more cost of a skew, listed under "Upgrade skew" in
`docs/rallar-alm-limits.md`.

**What the send does with it.** The dispatch judges every leg before its carrier admits it, where
it already refuses a granted send without `publish`. A refusal settles the handle `rejected` with
a `refused` failure and no attempt.

- **Participation.** A topic is granted at a page exactly when the advertised policy declares it
  `granted`. The page's own channel declarations and the snapshot's grant rows no longer decide it,
  and `BrowserGrantedTopics` is deleted. The dispatch, the signing RTC carrier, relays and
  receivers all read the advertised policy, so a lane send on a granted topic needs `publish` on
  every carrier (row 1) and a grant row cannot make a topic granted on RTC alone (row 4). A typed
  channel whose `access` disagrees with the policy is refused `unsupported` (row 3).
- **Fanout.** A live publication (best-effort, volatile, latest-wins: the server's own predicate,
  on the built envelope) on a topic whose effective fanouts include `outbox` is refused
  `unsupported` on every leg (row 2).
- **A topic the WS server does not carry** is refused `unsupported` on a WS leg (row 5). An RTC
  leg carries it. Under `rtc-with-ws-fallback` the send rides RTC, and a hand-over ends it
  `rejected` at the origin instead of a silent NACK.

Under `rtc-with-ws-fallback` a first leg refused `unsupported` is tried on the other carrier, as
any `unsupported` leg is, and the same rule refuses it there.

**What the carrier matrix says afterwards.** Three new capabilities, each cell proven by a unit
test over all carriers and, where the lane can stage it, a lane cell:

- `granted-topic-send-without-grant-row`: refused by the origin, `no-publish-grant`, on `ws`,
  `rtc` and `rtc-with-ws-fallback`. Lane cell: a member with no grant sends on the lane's granted
  topic through the raw lane.
- `live-publication-on-outbox-topic`: refused by the origin, `unsupported`, on all three. Lane
  cell: a live send on the lane's granted topic, whose fanout is `outbox`.
- `topic-ws-does-not-carry`: refused by the origin, `unsupported`, on `ws`; delivered on `rtc`;
  delivered on `rtc-with-ws-fallback` while RTC carries it. Unit tests only: the lane's server
  allows implicit topics.

Section 5.7 of the 1.0 plan gains two by-design rows (a peer-only topic, a fanout of `none`).

**What the API reference says afterwards.** The live-refusal paragraph no longer says "the
browser cannot refuse earlier": it states the origin refusal and keeps the server's refusal as
the answer to a page with an older policy. The channel `access` paragraph says the server's
declaration decides whether a topic is granted, and that a channel's `access` must agree with it.
`ws.defineTopic` under Server Application says its declarations are advertised in `/api/config`.
OpenAPI gains `wsTopicPolicy` on `ApiConfig`, with a black-box recipe that reads it.

## 4. Decisions taken under the maintainer's overnight instruction of 2026-12-02, to be confirmed

Each is the option I would have recommended in a dialog. None adds, moves or widens a database
write: the advertisement is read from memory and served by an existing read route.

1. **Where does a client read the policy?** Options: (a) a field of `/api/config`
   (Recommended); (b) with the room snapshot; (c) a frame the server sends when a socket opens;
   (d) a new read route. **Taken: (a).** The policy is the deployment's, not a room's, so (b)
   would repeat it in every snapshot and make it look like room state; (c) adds a wire message and
   an ordering question before the first send; (d) adds a round trip. Cost if wrong: one DTO
   field, one decoder and two server compositions move.
2. **What is advertised: the declarations, or answers?** Options: (a) the declarations, so the
   page runs the server's own functions (Recommended); (b) one resolved answer per topic; (c) only
   the granted topic ids and the outbox topic ids. **Taken: (a).** A proxy rule may select by type
   alone, so (b) and (c) cannot state every answer. Cost if wrong: the value's shape changes; the
   functions stay.
3. **What decides that a topic is granted at a page?** Options: (a) the advertised policy alone;
   the channel declaration and the grant-row inference are deleted, and a channel that disagrees
   is refused (Recommended); (b) the advertised policy in addition to the two inferences.
   **Taken: (a).** (b) keeps rows 3 and 4 and three sources for one fact. Cost if wrong: a page
   that relied on a grant row or on its own declaration to make a topic granted over RTC, with no
   server declaration, now sends it as `members` or is refused; the server never treated such a
   topic as granted.
4. **Is a live publication on an `outbox` topic refused over RTC too?** Options: (a) refused on
   every carrier (Recommended); (b) delivered over RTC, stated as a by-design difference.
   **Taken: (a).** A7 names this send as the parity defect, and under the fallback strategy (b)
   leaves one send with two outcomes. Cost if wrong: an application that publishes live over RTC
   on an `outbox` topic is refused; no product topic is one, and the lane's workload already
   avoids it.
5. **Where does the refusal surface?** Options: (a) at the origin, on the handle: `rejected`,
   `refused`, no attempt, as a granted send without `publish` ends today (Recommended); (b) thrown
   at the call. **Taken: (a).** The dispatch holds the built envelope, so it asks the server's own
   predicate; it covers typed channels, raw lanes and a fallback leg in one place. Cost if wrong:
   the refusal moves to the call and the three matrix rows change their `by`.
6. **A topic the WS server does not carry.** Options: (a) refuse the WS leg at the origin and
   leave RTC (Recommended); (b) refuse on every carrier; (c) leave it to the server. **Taken:
   (a).** (b) breaks Relic's peer-only topic. Cost if wrong: one condition.
7. **How does the policy stay current?** Options: (a) read at every connect, the server's
   refusal answers a stale page, the skew is listed (Recommended); (b) the registry refuses a
   declaration after `install()`; (c) a policy version on each NACK and a re-read; (d) a push on a
   reserved topic. **Taken: (a).** Declarations change only with a deploy, and the upgrade rule
   already governs a page that outlives one. Cost if wrong: a page that never reconnects after a
   deploy keeps the refusal after the send for the topics that changed.

## 5. Slices

Each is test first, one commit or more, pushed.

1. **The policy and its rule, shared.** `packages/shared/api/ws-topic-policy/`: the value, its
   decoder, and the three functions. The registry and the router ask them; the router gains the
   read of its policy. The router's tests stay green unchanged.
2. **The advertisement.** `wsTopicPolicy` on `ApiConfigResponse`, served by API-v1 and by Relic,
   in OpenAPI, read by a black-box recipe, decoded by the browser and kept on the connect's
   middleware.
3. **The send-time decision.** The dispatch's refusal, the granted reader built from the policy
   at connect, `BrowserGrantedTopics` and its threading deleted. The pins of section 2 turn.
   Public API snapshots and bundle budgets, measured on a tree merged with `main`.
4. **Parity proofs.** The three matrix capabilities, their unit tests and the two lane cells.
5. **Documents.** The API reference, the limits page, the 1.0 plan's A7 entries and rulings, the
   product description's sentence on the live refusal. This file is deleted.

## 6. What this does not change

- No database write, no AppInbox command, no entry of `docs/app-inbox-direct-write-registry.md`.
- No gate constant or assertion.
- The WS server's refusals: every one stays, with its code and its NACK reason.
- `RtcGrantedTopicReader` in `packages/shared/multicast/publication/` keeps its shape (#1005
  changes that folder).

## 7. A question for the maintainer, not decided here

Row 7: should a declared topic's `maxPayloadBytes` be advertised and bind a send before it leaves
the page, and on RTC as well as WS? It is neither fanout nor participation, and whether a WS
ingress limit binds an RTC frame is a product choice. Until it is ruled the server's `overloaded`
NACK answers, after the send. Row 8 can ride the same answer.
