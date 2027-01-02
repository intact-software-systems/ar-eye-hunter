# Rallar Black-box Test Schemas And Capabilities

`packages/shared-test/rallar-bb-test/schema.ts` is the machine-readable contract
for browser-agent commands and recipes. It sits beside
`rallar-black-box-test-contracts.ts`:

- `rallar-black-box-test-contracts.ts` defines the TypeScript runtime contract.
- `schema/rallar-black-box-command-fields.ts` is the one list of the fields each
  command and each nested command object may carry, which of them are
  required, and the shared enum values. The JSON Schema, the capability
  metadata, and the control-command validator all read it; the compiler rejects
  a schema branch whose properties differ from it.
- `schema.ts` defines the JSON Schema objects for UI validation,
  control-server documentation, runner handoff, and distributed-run manifests.
- `schema/rallar-black-box-command-capabilities.ts` defines the command
  capability metadata.
- `schema/json-schema-validation.ts` is the browser-safe JSON Schema validator.

Runtime parsing and distributed artifact analysis must stay aligned with these
schemas. For black-box control/distributed-run behavior, update
`control-protocol.ts`, `control/validate-rallar-black-box-test-command.ts`,
`control-snapshots.ts`, `distributed-artifact-analysis.ts`, and generated
manifest JSON together so the browser agent, CLI analyzer, SPA, and Hetzner
workflow agree. The control-command validator deliberately does not import the
JSON Schema or the capability metadata, so the headless agent bundle carries
neither.

## Schema Catalog

The exported catalog is `RALLAR_BLACK_BOX_SCHEMA_CATALOG`.

It currently contains:

- `RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA`
- `RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA`
- `RALLAR_BLACK_BOX_CONTROL_COMMAND_ENVELOPE_SCHEMA`
- `RALLAR_BLACK_BOX_DISTRIBUTED_RUN_MANIFEST_SCHEMA`

`packages/shared-test/black-box-runner/schema.ts` owns the separate
`BLACK_BOX_RUNNER_SCENARIO_RECIPE_SCHEMA`. That schema describes runner
scenarios with `variables`, `connections`, and `steps`. It intentionally stays
provider-neutral and does not mirror Rallar facade internals.

The distributed-run manifest and lifecycle contract are documented in
`packages/shared-test/rallar-bb-test/docs/distributed-run-contract.md`.

Prompting guidance for using these schemas with AI recipe generation is in
`packages/shared-test/rallar-bb-test/docs/ai-recipe-prompt-guide.md`.

Schema compatibility guidance for AI prompt authors and external tools is in
`packages/shared-test/rallar-bb-test/docs/schema-compatibility-guide.md`.

Composite browser-agent primitive planning is documented in
`packages/shared-test/rallar-bb-test/docs/rallar-bb-test-composite-primitives-iterations.md`.

Composite result paths, flat summaries, trees, timelines, and redacted display
entries are documented in
`packages/shared-test/rallar-bb-test/docs/composite-result-contract.md`.

Runtime diagnostic payloads for WS/RTC warnings and adapter recoverable
failures are documented in
`packages/shared-test/rallar-bb-test/docs/runtime-diagnostic-contract.md`.

## Wait Since Cursor

`wait.match.sinceEpochMs` ignores events recorded before that wall-clock stamp.

A wait scans the whole event buffer and answers with the newest match, so a scenario that
legitimately produced the same event earlier cannot say which occurrence it means. The cursor is how
it says so: capture a stamp before the step that should produce the event, and pass it on the match.
Without it a pin can be satisfied by history rather than by the behaviour under test, which is the
same hazard `absent: true` carries in the other direction.

## Wait History From A Command

`wait.match.sinceCommandIdPrefix` starts the wait's history at the first event whose `commandId` starts with the
prefix, and at the next event when none does yet. It resolves once, when the wait starts. Conformance cells that share
one page name their commands under a cell prefix, so a wait sees only its own cell's history rather than an earlier
cell's traffic. Beside an owner's own history start, such as a barrier's, the later of the two wins. A prefix wait needs
a history that has evicted nothing: retained events cannot prove that the oldest retained event of the prefix was its
first, so under a `recent` history the wait fails with `RALLAR_BLACK_BOX_HISTORY_UNAVAILABLE` after the first eviction.

## Wait Numeric Floors

`wait.match.payloadMinimums` maps payload paths to floors: every path must reach a number at or above its floor in
the same event, so a page that reached one revision but not the other does not match. A floor is a finite number or
exactly one `{resultCache.<commandId>.<path>}` reference with the `wait.timeoutFrom` grammar below, resolved once
when the wait starts. A reference naming no finite number fails the wait with `RALLAR_BLACK_BOX_WAIT_INVALID`, and any
other text is refused when the recipe is loaded.

## Wait Counts

`wait.count` takes the form of the WS and RTC waits' `count`: an exact non-negative integer, or a `{min,max}` range
with either end. A wait without it ends at its first match, so two identical events read as one. A counting wait holds
its whole window instead, then counts the matching events its history holds: it passes, with `value.count`, only when
the number is the count or falls in the range, and otherwise fails with `RALLAR_BLACK_BOX_WAIT_COUNT_MISMATCHED`.
With `timeoutMs: 0` it reads the history once. A count beside `absent: true`, or one that names no bound, is refused
when the recipe is loaded.

## Wait Result References

A `{resultCache.<commandId>.<path>}` token in `wait.match.contains` stands for the string or number
an earlier command of the same runtime returned at that path, for example
`{resultCache.<send commandId>.value.msgId}`. The wait resolves every token once, when it starts, and
reports the resolved match in the details of a failure. A token naming no string or number value fails the wait
with `RALLAR_BLACK_BOX_WAIT_INVALID` and the unresolved reference in its details. This is how a
recipe pins a wait on an identity it cannot know when it is authored, such as the msgId a send was
given.

`wait.timeoutFrom` is exactly one such token naming an epoch in milliseconds; the timeout then counts from
that epoch instead of the wait's start. An `absent: true` wait so closes a quiet window that opened
before it: the ALM scale recipes count the layout quiet window from
`{…layout-readiness.value.acceptedHeldSinceEpochMs}`, the page's own clock when it first held the
accepted layout at the readiness group revision, and a layout that settled earlier is checked against
the buffered events and released at once. The accepted overlay's `updatedAtEpochMs` is no anchor: it is
the server's planning time, before the promotion. An epoch later than the wait's start counts from the
start, so the wait never outlasts its own timeout. A recipe whose `timeoutFrom` is not one token, which a
loop child may key by `{loop.index}`, `{loop.iteration}`, `{loop.elapsedMs}` or `{loop.commandIndex}` and
by no other placeholder, is refused when it is loaded; at run time a token naming no finite number fails
the wait with `RALLAR_BLACK_BOX_WAIT_INVALID`.

`formation.readiness` reports `acceptedHeldSinceEpochMs` beside the formation summary and omits it while
no layout is accepted, so the scale recipes gate the stable-layout loop on its presence and fail within
seconds when no layout is accepted. The loop also requires `heldReshape.reading` to be `none`, so it waits
out a reshape the gate holds; its limit is the setup allowance plus 60 000 ms, one hold at the default
policy's upper bound.

## Formation Commands

`formation.command` and `formation.readiness` drive the shipped browser room
formation handle, so both are browser-only and both address exactly one room.

`formation.command` issues one of the eight lifecycle commands (`plan`,
`connect`, `activate`, `reconfigure`, `pause`, `resume`, `reset`, `start`) and
returns the group snapshot receipt beside the room formation summary. `layout`
belongs to `connect` and `landing` to `reconfigure`; naming either on any other
command is refused rather than dropped, so a mis-addressed field is reported
instead of silently losing the fence or the landing it asked for.

`formation.readiness` delegates to the browser's canonical event-driven room
wait and returns the summary captured when that wait resolves. It observes the
page: it never refreshes the room and never opens lanes, which is what makes it
evidence about the browser rather than about the harness that drove it. Once
the page's layout has settled it also reads the formation view, the one server
read it makes. It resolves when the room's transport state is `open` **and** the room has at
least one desired peer, because an accepted layout with no desired peers reads
`open` immediately and would satisfy a bare state check vacuously.

Once the page's accepted layout has been held for 3 500 ms with no planned
layout pending, the observation also reads the formation view and reports
`heldReshape` with `reading` `none`, `layout-stale` or `held`. Only `none` says
the room owes nothing: the view states no held reshape and `layoutStale`
false. `layout-stale` says the view states no hold but the server has planned
past its accepted layout, as at the instant a hold is released and before the
page holds the reshaped layout. Before the layout settles, or when the read
fails, `reading` is `not-read` with `because` (`layout-not-settled` or
`view-read-failed`); a failed read does not fail the observation. The read
shares the command's own `timeoutMs`: a read that outlasts it fails the command
with the timeout, as any command does, and a stable-layout wait reads again at
its next poll, so `view-read-failed` reports only a read that fails within the
command's time. A `held` reading is repeated without a read until its
`opensAtEpochMs`, while the page holds the same accepted layout it was read
under, and forgotten once the page's layout is no longer settled.

Unlike `rtc.connect`, whose room fields are each independently optional, a
formation command must name its room: an exact `roomRef`, or an
`applicationId` together with a `roomId`. `workspaceId` defaults to `default`
in the browser runtime's own room resolution, not in the control protocol.

## Rooms Leave

`rooms.leave` takes no field of its own: the page leaves the room its connection names through its own
`rallar.rooms.leave`, as an application's page does, so the page's room cache holds the leave's answer. It
returns `{ roomId, memberStatus }`, the page's own member status in that answer (`left`), or `null` when the
answer names no snapshot or no member of the page. A leave the server writes for the page from outside it, such
as the `http.request` self-membership write the ALM `fenced-rejection` cell sends, leaves the page unaware of its
leave: the server refuses the left page's room read and pushes the room's state only to its members.

## Capability Metadata

`RALLAR_BLACK_BOX_COMMAND_CAPABILITIES` has one entry for every
`RALLAR_BLACK_BOX_TEST_COMMAND_KINDS` value:

- command kind and human title
- required and optional fields, taken from the command field definition
- supported provider modes
- supported runtime surfaces
- live-service requirements
- expected artifacts/evidence
- a validating example command

The capabilities are the source for UI help, catalog filtering, and future
distributed recipe preflight checks.

A control agent's own registration carries a second, separate capability
document. `decodeControlAgentCapabilities` requires the `crdt`, `assertions`
and `messaging` blocks, rejects unknown CRDT transports, assert operators and
message carriers, and rejects the registration outright when any block is
absent or malformed. The identity around it must name `sessionLabel` and
`updatedAtEpochMs`, and a reported `location` must carry its `precision`. The
`messaging` block looks like this:

```json
{
  "supported": true,
  "carriers": ["ws", "rtc", "rtc-with-ws-fallback"],
  "faults": true,
  "storageCounters": true,
  "reload": true
}
```

An agent built before the ALM commands landed therefore cannot register against
a current control server.

## ALM Commands

Fourteen command kinds drive the Application Layer Messaging surface. All fourteen are
browser-only: the in-process runner adapter refuses them with the
`browser-only-command` code rather than translating one into an `rtc.send`, and
that refusal fails the step.

`messages.send` takes `carrier` (`ws`, `rtc`, `rtc-with-ws-fallback`), `typeId`
and `payload`, and optionally `connection`, `topicId`, `purpose`, `publication`, `roomRef`, `scope`, `principalId`,
`recipientPeers`, `exceptPeers`, `recipientPrincipalIds`, `reliability`, `ack`, `ownership`, `resourceId`,
`durability`, `onStorageUnavailable`, `ttlMs`, `orderingKey`, `seq`, `handleId`, `minSnapshotVersion`, `qos`,
`maxRepairs`, `supersedenceKey`, `toPeer` and `observe`. It returns `{ handleId, msgId, carrier, status, reason?, traceId, corrId }`:
the handle's `traceId`, the trace the page minted for this send, and its `corrId`, the send's own `msgId` unless the
send named one.
The page's `rallar.browser.messages.send_completed` diagnostic also states `expiresAtMs`, the deadline of the send's
handle, which the command's value does not. Both deadlines are on the sender's estimate of the server's clock, taken at
the earliest server time it allows, so they err early; an event's `atEpochMs` is the page's own clock.
`orderingKey` and `seq` pass to the product send: a room send that names `orderingKey` without `seq` is sequenced by
the page's outbound from the track's head, which both carriers of the session share, and a stated `seq` at or below
that head is refused `unsupported` before any carrier, so a recipe that states sequences states each one above the
last it sent on that key.
`recipientPeers` (one or two of `receiver`, `recipient-b`, each once) is a fixed audience by lane role; the
`leader-ack` scenarios' `leader-outside-list` cell below states how the page resolves both roles. A role the page
cannot resolve fails the send `peerUnresolved`, and two roles that resolve to one session refuse it.
`exceptPeers` takes the same roles, resolved the same way, and names the room's sessions the send skips: the page hands
the product's typed send `{ exceptPeerIds }`, a room send to every other live session but those. Over `rtc` alone the
product refuses an except-list asking a `receiver` or `all-logical-recipients` receipt `unsupported` at the origin,
since the RTC origin freezes no audience that names only its exclusions (D756); over `rtc-with-ws-fallback` that refusal
hands the send to WS, and over `ws` the server resolves the room minus the list.
`recipientPrincipalIds` (1–256 distinct principal ids, `{principal:<role>}` placeholders substituted when the recipe
is created) is a fixed audience by principal: the page resolves it at send time to the room's live sessions whose
principal is listed, its own session excluded, and a list no such session answers fails the send before any handle
opens. A send names at most one of `toPeer`, `recipientPeers`, `exceptPeers`, `recipientPrincipalIds` and
`scope: 'principal'`; the page refuses two.
`reliability` (`fast`, `best-effort`, `at-least-once`) passes unchanged to the product's send; `fast` takes no receipt, order
or durability.
`purpose` (`command`, `notification`, `live`) is the purpose of the typed channel the page opens for the send; absent,
a send that names `toPeer` opens a `command` channel and any other a `notification` one. `publication`
(`{ cadenceMs, retainNewest, drain: { messages, bytes } }`, each a positive integer within the product's
`AL_PUBLICATION_POLICY_LIMITS`) is the live channel's pacing (D466, D472): it is required with `purpose: 'live'` and
refused with any other purpose, by the page and, for its limits, by the control validator. A live send stages in the
page's publication stage, so its first state is `staged` and the command returns then, before any carrier admission;
the product refuses a live send that names no `resourceId` (its stream), or asks for `reliability: 'at-least-once'`,
an `ack` other than `none`, `seq`, `orderingKey` or `ownership: 'exclusive'`, before a handle opens.
`ownership` (`shared`, `exclusive`) and `resourceId` pass unchanged to the product's typed send options of the same
names; absent, the send is `shared` on a fresh resource id, as a product send is. A recipe that names a
`resourceId` lets two agents' sends meet on one resource key, which an exclusive claim needs.
`durability` (`volatile`, `local-checkpoint`, `local-outbox`, `local-inbox`) declares the typed
channel's durability; absent, the send is volatile. `onStorageUnavailable`
(`refuse`, `volatile`) is the channel's choice when its storage cannot hold a
durable send: `refuse` fails the send with `failure.kind: 'storage-unavailable'`,
`volatile` admits it once more without storage and names the lost durability on
the observation's `durabilityDowngrade`; absent, the send refuses.
`handleId` defaults to the command's own `commandId`, and every later delivery
command addresses the send through that handle. Supersedence (`key`) is not part of
this release, and neither is a literal peer id (`toPeerId`), which no recipe knows
when it is written; naming either one fails recipe validation. `toPeer` addresses
one peer by its lane role instead: `server` is the id the WS server answers as
(`serverPeerId()`, learned from `/api/config`), and `receiver` is the one other
live session of the connection's room, read from the page's cached roster with the
page's own session left out, whatever its principal, since hosted agents may share one. In a room of several it is
the session `recipientPeers` names `receiver`: the one other live session of another principal, or the room's leader
among several. The page resolves the role at send time and hands the
product's typed send `{ peerId }` on a channel opened with purpose `command`, the
purpose a product addresses one peer with; the recipe's own `ack` still wins. A role
the page cannot resolve (no server id, or a roster where neither rule names one session) fails the command with
`RALLAR_BLACK_BOX_ALM_PEER_UNRESOLVED` and opens no handle. `toPeer: 'server'` is
carried over WS only, because the server is no RTC peer (C9): on `ws`, and on
`rtc-with-ws-fallback`, which sends it over WS at once under the checks `ws` applies, the
product sends it to the server; on `rtc` the product's typed send refuses it before
admission with a validation error of code `unsupported`, which carries no page prefix, so
an ordinary send fails with `RALLAR_BLACK_BOX_ALM_INVALID_COMMAND_INPUT`, opens no handle and
puts nothing on either carrier; a send that states `observe: 'call-refused'` returns that
refusal as its value instead (below). The page resolves no role until that send and does
not pre-check the carrier; `server-command` runs on `ws` and `rtc-with-ws-fallback`, and
`server-command-refused-at-call` on `rtc`.

`observe: 'call-refused'` (the only value) witnesses a send the product refuses at the
call, with the meaning `rtc.send`'s `observe: 'rejected'` has: only the product's
validation refusal of the call (an error `isRallarValidationError` accepts) is the
send's value, `{ handleId, carrier, callRefusal }`, where `callRefusal` lists every
issue of that refusal in the product's order as `{ path, code }`, without its message
text. Such a send opens no handle. A call that opens a handle fails the command with
`RALLAR_BLACK_BOX_ALM_SEND_NOT_REFUSED`; any other failure, of the call or of the
page before it (a role it cannot resolve, for one), fails the command as it fails an
ordinary send. A replay names no `observe`: the control validator and the page refuse it
beside `replayOnCarrier`.

`minSnapshotVersion` is a harness floor on the room snapshot a receiver must hold
before it admits the send: `{ absolute: n }`, or `{ aboveCurrentBy: n }`, which
the page resolves at send time against the sender's own cached room version (the
floor the product stamps when a send states none). Either `n` is a positive
integer, and exactly one form is named. The page passes the absolute floor to the
product's typed send option `minSnapshotVersion`, which the room target carries
over RTC and over the fallback carrier; the product still stamps the higher of
that floor and the sender's own version. Absent, the send states no floor and the
product stamps the sender's version. `aboveCurrentBy` fails the send when the
sender has no cached snapshot for the room.

`qos` is `{ ack: { algo } }`, where `algo` is `none`, `hop`, `subtree` or
`receiver`, and nothing else is named. The page passes it to the
product's typed send option `qos`, the caller's QoS request, which the envelope
carries and which overrides the ack algorithm `ack` implies; a stated `maxRepairs` joins it there. Absent, the product
normalizes the QoS the delivery options imply. The conformance recipes use it on
every `rtc` or `rtc-with-ws-fallback` recipe send that asks for
`ack: 'receiver'`, whichever carrier the send starts on: until the RTC overlay
tracks logical receipts it refuses `receiver`, so those sends ask for `hop` by
name and keep reading hop receipts. `ws` recipe sends keep `receiver`, the
logical algorithm.

`maxRepairs` is an integer of at least 1: the retransmits each receiver's gap requests may draw for the message. The
page sends it as `qos: { repair: { algo: 'retransmit', opts: { maxRepairs } } }`, beside a stated `qos.ack` in the
same request. Absent, the product's repair budget applies.

`supersedenceKey` is a string that makes the send latest-wins: it replaces the earlier open sends of the same key. The
page sends it as `qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey } } }`, beside a stated `qos.ack`
and `maxRepairs` in the same request. Absent, the send requests no supersedence.

A replay is the other shape of `messages.send`: it names `replayOnCarrier:
{ handleId, carrier }` (`carrier` is `ws` or `rtc`), optionally `connection`, and
nothing else a send would. `carrier`, `typeId`, `topicId`, `payload`, `purpose`, `publication`, `roomRef`,
`scope`, `principalId`, `recipientPeers`, `exceptPeers`, `recipientPrincipalIds`, `reliability`, `ack`, `ownership`,
`resourceId`, `durability`, `onStorageUnavailable`, `ttlMs`, `orderingKey`, `seq`, `handleId`, `minSnapshotVersion`,
`qos`, `maxRepairs`, `supersedenceKey` and `toPeer` are each refused beside it, by the control validator and by
the page, because the replayed envelope already fixes them. It is a harness
capability, not a product path: the product falls back to its second carrier only
after an `unroutable` verdict or a `refused` `unsupported` one (an ack algorithm the
first carrier cannot track), so one logical message never reaches both. The page
reads the envelope the earlier handle's first carrier captured and admits that
same envelope through the named carrier's own admission call, the one a fallback
makes. It returns `{ handleId, msgId, carrier, verdict, reason? }`: the named
handle, that carrier's admission verdict (`admitted`, `duplicate`, …) and the
verdict's detail when it has one. The sender's two outbounds keep separate sent
rows, so the replay reads `admitted`. A replay opens no handle of its own, but the
replay carrier's settlements land on the earlier handle, so a later
`messages.receipts` for it is not first-carrier evidence. A replay the page cannot
perform (no connected session, or the capturing carrier no longer retains the
envelope) fails with `RALLAR_BLACK_BOX_ALM_REPLAY_UNAVAILABLE`.

`messages.control` is a harness capability, not a product path. It names `carrier`
(`ws` or `rtc`), `typeId` (an `al.control.*` id), `msgId`, `ackedMsgId` and `toPeerId`,
and optionally `connection` and `logicalRecipientPeerId`, the recipient the ACK speaks
for; absent, it is the page's own session, which the page fills in once it knows its
session. The page builds, under the authored `msgId`, the ACK envelope its own session
would send for `ackedMsgId` to `toPeerId`, that message's sender, naming that
recipient and carrying `proof: null`, and swaps in `typeId`, so the addressee's
admission outcome names this one control, and so a recipe can send a control version its addressee does not support.
The envelope carries the trace of `ackedMsgId`, read from the message the page
received (the last 16 of each type it holds) or, failing that, from the handle of a
message this page sent; a control never mints a trace. A page that holds `ackedMsgId`
by neither refuses the control with verdict `refused`, reason `acked-message-unknown`,
no `traceId`, and admits nothing.
The envelope goes through the carrier admission a product control takes. It returns
`{ msgId, typeId, carrier, verdict, reason?, traceId? }`: the control's own msgId, the
trace the envelope carried, and that carrier's verdict, which says only whether this
page's carrier took the control:
`admitted`, or another admission verdict such as `duplicate` for a msgId this page's
store already holds. The addressee records its own `admission-outcome` for the control, which is
the verdict a recipe asserts on the addressee's page. `msgId`, `ackedMsgId`, `toPeerId`
and `logicalRecipientPeerId` may name `{resultCache.<commandId>.<path>}` tokens, the same tokens a
`wait` resolves in `contains`, such as
`{resultCache.<wait>.value.event.payload.senderId}` of an earlier message wait. A
token no earlier command returned fails the command as invalid input. A page with
no connected session fails with `RALLAR_BLACK_BOX_ALM_RAW_CONTROL_UNAVAILABLE`.

`messages.awaitReply` names `handleId`, an earlier `messages.send` handle, and `timeoutMs`, which it requires,
and optionally `connection`. It waits for the one reply to that request, matched on the reply's `replyToMsgId`, and
returns a payload-free value: `{ handleId, status, state, corrId }`, with `status` one of `replied`, `timeout`,
`aborted`, `undelivered` and `unanswerable`, `state` the request's lifecycle state when the wait ended and `corrId` its
correlation;
`replied` adds `reply: { msgId, replyToMsgId, corrId, senderId, typeId, traceId }`. What the reply carried stays in the page.
The page ends its wait 250 ms before `timeoutMs`, so a `timeout` is the command's value and never its failure, unlike
`messages.observe`; the first timeout ends every wait of the request, and a reply arriving after it is dropped with a
`reply-late` inbound diagnostic whose `cause` is `timed-out`. A request whose lifecycle ends terminal in any state other
than `acknowledged`, or `transport-accepted` with no receipt to wait for, reads `undelivered`. A request on a topic WS
cannot carry reads `unanswerable` at the call, whatever its state and before any wait: its reply would travel WS on that
topic. The value does not carry the issues the product states with it. A handle the
page never sent, or no longer retains, fails the command as invalid input. Replies travel over WS only.

`messages.reply` names `typeId`, `index`, `payload` and `handleId`, and optionally `connection`. The typed channel
recorder keeps the last 16 messages of each type the page received, oldest first, and a duplicate copy counts as an
arrival; `index` (from 1) picks one of them. The page replies with `payload` through that message's own `reply()`: a
WS unicast to the request's sender session under the request's correlation, in its room, on the `command` purpose's
delivery defaults. `handleId` names the reply's own handle, so `messages.observe` and `messages.receipts` follow its
delivery. It returns `{ handleId, msgId, replyToMsgId, traceId, corrId }`; the reply inherits the request's trace
and correlation. An `index` past the arrivals the page holds fails the command
with `RALLAR_BLACK_BOX_ALM_REPLY_REQUEST_UNRECEIVED` and sends nothing. The page forgets its arrivals when its
connection closes.

The `receipted-audience` conformance scenarios run on three agents: `sender`,
`receiver` and `recipient-b` (D45). Every send asks for `all-logical-recipients`. The
sender reads its receipt only after the scenario window and, on its own page, the
observe of its handle at the ending it expects, which resolves at any terminal
state; it never polls `acknowledged` on another page. It pins the state the
handle ended in (`acknowledged` for a receipt that completes, `expired` for one
that ends timed out), the receipt mode and the length of each recipient list. Every send payload names its carrier, and the raw ACK
of `unknown-ack-version` its own authored msgId, so a wait in a combined recipe that
runs every carrier on one page never matches an earlier carrier's event. Its
recipe metadata `almReceiptRoles` names, per send handle, the recipient roles the
receipt confirms, leaves unconfirmed and records outside the audience
(`confirmed`, `unconfirmed`, `outsideAudience`); the expected roles are the three
together. The identity assessment joins each list to the sessions of those roles
after the run, reading the receipt the handle ended in: the sender's last read of
that handle, after any mid-window read. In every conformance cell, a receipt read
whose recipient lists a role asserts follows, after its send, an event that
settles those lists: a terminal observe of the handle (a non-empty list of
`acknowledged` and `expired`), or the role's own `committed` `control-admission`
of the control that confirms a recipient of the send (an `al.control.ack.v3` over
an rtc leg, over `ws` the server's `complete` `al.control.receipt.v1`). A refusal
of another control proves no such commit, and a window only lets time pass.

- `aggregated-receipt`: both recipients are confirmed. Over `ws` the sender also
  waits for its committed `control-admission` of `al.control.receipt.v1`; that is the
  first receipt frame, the `admitted` one, and the `acknowledged` observe and read
  prove the `complete` one.
- `missing-recipient-retry`: `recipient-b` holds its ACK back with a fault it keeps
  armed until it is released. A one-shot `drop` would not lose the ACK: the RTC
  channel settles a dropped frame `not-ready` and its sender resubmits it 50 ms
  later.
  - Over `rtc` and `rtc-with-ws-fallback`, `recipient-b` releases the ACK only once
    the origin's retried copy reaches it as a duplicate. The receiver proves no
    retried copy ever reaches it, and the receipt confirms both recipients.
  - Over `ws` the cell proves whom the WS server's live resend targets, and its
    limit 7 ([WS server README](../../../shared/services/ws-queue-box-server/README.md)).
    The room topic fans out live-only, and the fault loses the ACK of `recipient-b`.
    The publishing server sends the copy again, every ACK timeout within the
    send's 7.5 s lifetime, to the recipient its receipt has not counted:
    `recipient-b` waits for that copy as a ws duplicate and then releases the
    fault, and the receiver proves no retried copy reaches it. A page answers a
    duplicate with no ACK, so the receipt ends timed out: the handle reads
    `expired`, with the receiver confirmed and `recipient-b` unconfirmed. A
    browser fault cannot drop an incoming copy, so the lane cannot make a resend
    repair a lost copy; completion through a resend is proven by the PostgreSQL
    integration test
    `packages/tests/shared-server/rallar-system/websocket/router/rallar-server-ws-live-path-resend-postgres.test.ts`.
    The server resends only where a live publication is wired: the PostgreSQL API
    the full scope runs on has one, the memory API has none, and a full-scope run
    of this cell over `ws` there fails its retried-copy wait.
- `unknown-ack-version` (`rtc`, `rtc-with-ws-fallback`): `recipient-b` answers the
  send with a raw `al.control.ack.v2`, the id Slice 8 retired, through
  `messages.control` and asserts its own carrier took it (`verdict` `admitted`),
  and the sender waits for its own `admission-outcome` of that authored msgId
  refusing it `rejected`/`unsupported`.
  The authored msgId is the carrier and scenario followed by the msgId of the send it
  answers, which both pages read from their own result cache, so a re-run on a page
  whose store survived submits a new control rather than a `duplicate`. Over `ws` the
  WS server refuses that frame before any relay, which stays a unit pin of the
  server.
- `unsigned-ack-refused` (`rtc`, `rtc-with-ws-fallback`, full scope): `recipient-b`
  answers the send with a raw `al.control.ack.v3` through `messages.control`, naming
  its own session (the field omitted) with `proof: null`, over the `rtc` leg both
  carriers admit the send on, and asserts its own carrier took it. The sender waits
  for its outbound `control-admission` of that authored msgId reading `rejected`
  with `proofRefusal` `missing-proof` (`toControlProofRefusalWait`: matched up to
  the reason's start and by `data.proofRefusal`, since the page's own signed ACK
  usually lands first and the reason then begins "AL control was already
  admitted"). The signed ACK the page sends of its own completes the receipt in
  either order: the handle reads `acknowledged` with both recipients confirmed.
- `forged-recipient-ack` (`rtc`, full scope): `recipient-b` holds its ACK back
  with a fault it keeps armed until it is released, and cues the receiver, which
  learns `recipient-b`'s session from the cue's `senderId`. Once the send reaches
  it, the receiver submits a raw `al.control.ack.v3` whose
  `logicalRecipientPeerId` names that session, with `proof: null`. The sender waits
  for the origin's `rejected` `control-admission` of it with `proofRefusal`
  `missing-proof`. That refusal runs before any await, while the receiver's
  genuine ACK commits only after its signature check, so the refusal can
  overtake it: the sender also waits, in its cell's history, for its own
  `committed` `control-admission` of an `al.control.ack.v3` answering the send,
  which before the release can only be the receiver's. Only then does it read
  its receipt mid-window and assert it is not yet
  `acknowledged` (at least one recipient unconfirmed, at most one confirmed), then
  cues `recipient-b` to release; the receipt ends `acknowledged` with both
  recipients confirmed. Its cues travel on a type of their own
  (`<scenarioKey>-cues`), so the cell's type carries the send alone, which the
  receipt window and the receivers' counts read. Over `rtc` alone, since a WS
  fallback would complete the held leg and hide it.
- `frozen-audience-membership`: `recipient-b` holds its ACK back and closes its
  connection once the send reaches it, which clears the fault. The receipt keeps it
  expected and reports it unconfirmed (D43), and the handle reads `expired`.
  `recipient-b` reconnects only after the send has expired, as the same session.

A fifth scenario, a relay in front of `recipient-b` whose hop list names the relay
while the recipient list names `recipient-b`, is deferred (R-S2c-ii-10): only the
group owner can override the topology, and under `tree` which of three sessions sits
in the middle is a hash of their ids, so no run can pin the relay. A unit pin proves
the hop-versus-recipient property until the harness can place a relay.

The local lane runs these scenarios as the `three-agent family over <carrier>` test,
three pages in one run. The Hetzner manifest
`22-alm-conformance-3-agent.json` (pattern `one-sender-two-recipients`) runs every
carrier's scenarios in one combined recipe per role. Nothing in that combined recipe
orders `recipient-b` arming its ACK hold for the next scenario before the sender's
next send. `recipient-b` arms it once its previous scenario's absence window has
ended, a window that started at the arrival; the sender sends once its own window,
which started at its admission a little earlier, and its receipt read and asserts
are done. The margin is the sender's extra local steps against the arrival latency,
milliseconds rather than a barrier. The local lane runs each scenario with its own
connect, and there the hold lands seconds before the send. A lost race on Hetzner
reddens the scenario (an ACK that should have been held confirms `recipient-b`); it
never makes one green.

The `membership-fence` conformance scenarios (`scenarios/membership-fence/`) run on the
same three agents, over `ws` and `rtc`, in the full scope. Every room send carries the
roster of its sender's cached room snapshot as `targets.rosterVersion`, beside
`minSnapshotVersion`; a received message event's `data` states it as `rosterVersion`
right after `typeId` (absent for a unicast, or for a room send whose sender cached no
snapshot), an ordered copy's `seq` after `payload`, and then `expiresAtMs`, the message's own
deadline (`constraints.expiresAtMs`, absent for a message without one); `traceId` and `corrId` are its last two keys, so the serialized prefix a wait matches
on is unchanged. The roster moves by the self-service membership route the ensure step
already uses: `leave-roster` writes `{ status: 'left' }` for the page's own principal,
which advances the group's roster and snapshot versions, and the next scenario's
`ensure-member` joins it again. The three-agent run starts `recipient-b` only once the
receiver has connected, so the receiver's prologue creates the run's group and owns it:
the roles that leave (`recipient-b`, the sender) are never its only owner, whose own
leave the server refuses `last-owner`. A removed member could not rejoin itself, and
only the owner removes one, so no cell removes.

- `fenced-delivery`: the sender's room send reaches both recipients. Nothing moves the
  roster inside the cell, so each recipient reads the group snapshot over HTTP after
  the arrival (`read-roster`, `GET .../groups/<groupId>`) and waits for the arrival of
  the cell's type whose `rosterVersion` equals that read's `body.group.rosterVersion`
  (`roster-stamp`, a `{resultCache...}` token in `contains`).
- `fenced-catch-up`: the sender floors its first send `{ aboveCurrentBy: 1 }` and waits
  for the `al.control.nack.v5` that refuses it `not-yet-in-sync`; only then does it send
  the cue, an unfloored second send. Over the RTC carriers a recipient refuses the copy
  and the sender commits its NACK. Over `ws` the server retains the send as a pending admission
  and answers an advisory NACK, which the sender leaves not handled, so the wait matches
  the NACK's arrival with no outcome. `recipient-b` leaves the group once the cue reaches
  it, which moves the snapshot to the floor: over the RTC carriers the sender's next copy
  is admitted, over `ws` the server's replay finds the floor met and delivers the retained
  send. The receiver receives the floored send once (`received-floored`) and nothing
  beyond the two sends. Over the RTC carriers the receiver first waits for its own
  `admission-outcome` refusing the floored send `rejected` with a reason starting
  `not-yet-in-sync`. Over `rtc-with-ws-fallback` the cell reads the delivery, whichever
  carrier made it, and asserts the handle's state over `ws` alone.
- `fenced-rejection` (`ws` only): the sender leaves the group and then sends. The WS
  server, at or beyond the send's roster, finds the sender no longer an active member,
  refuses the send and NACKs it `membership-fenced`. The sender waits for the committed
  NACK, observes the handle `rejected` and asserts `failure.kind: 'relay-rejected'`,
  `relayRejection.relay: 'trusted-server'` and `relayRejection.reason:
  'membership-fenced'`; neither recipient receives the send. Over `rtc` a sender's own
  room authority refuses its send once its cache holds the leave, before any frame
  leaves the page, and the harness holds no page's inbound group-state stream, so the
  receiver's fenced NACK over RTC stays a unit pin.

The hosted manifest 22 withholds the three cells, so it stays as recorded: its combined
recipe keeps one prologue for every scenario, so a member that left would miss every
later cell.

The `leader-ack` conformance scenarios (`scenarios/leader-ack/`) run on the same three
agents, in the full scope, and prove a room send that asks `ack: 'group-leader'`. The
receiver owns the run's group, so its own page may appoint itself the room's director
with `director.appoint`, and it ends an appointment of its own with `director.resign`.
The RTC origin resolves the leader from the room snapshot its own page holds, so before
it sends the sender polls `director.status` with `refresh: true` until
`directorStatus.active` reads what the cell needs. The scale recipes' readiness loops ask
`refresh: 'when-absent'` instead: the page re-reads the room over REST only while it holds
no snapshot of the room, because the state sync keeps a held snapshot current and a cohort
polling the API for it is harness load, not evidence.

- `leader-confirms` (`ws`, `rtc`, `rtc-with-ws-fallback`): the receiver appoints itself;
  once the sender reads the director active, its room send asks for the leader. The
  receiver receives it once and confirms it, `recipient-b` never receives it, and the
  receipt reads `acknowledged` in the `leader` mode with the receiver alone expected.
  The receiver resigns after its window.
- `no-leader-refused` (`ws`, `rtc`): the receiver resigns any appointment of its own;
  once the sender reads no active director, the send ends `rejected`. Over `rtc` the
  origin refuses it from its own snapshot: `failure.kind: 'refused'`,
  `failure.reason: 'no-leader'`, no carrier attempt. Over `ws` the server NACKs the one
  attempt: `failure.kind: 'relay-rejected'`, `failure.rejection.relay:
  'trusted-server'`, `failure.rejection.reason: 'no-leader'`. Neither recipient
  receives it.
- `leader-outside-list` (`ws` only): the receiver appoints itself and the sender lists
  `recipientPeers: ['recipient-b']` alone, a list that leaves the leader out; the server
  NACKs the send `no-leader` as above, and neither recipient receives it. The page
  resolves `recipient-b` to the one other live session of another principal that is
  not the room's leader. Both roles read the room's other live sessions of another
  principal: `receiver` is the one such session, or the room's leader when there are
  several, and `recipient-b` the one beside the leader.

The hosted manifest 22 withholds the leader cells too, so it stays as recorded.

The `claim` conformance scenarios (`scenarios/claim/`) run on the same three agents, in
the full scope, and prove an exclusive send's claim on its resource key. Each cell
names the resource `claim-<carrier>-<scenarioKey>`, so every send of the cell meets on one
key and no cell meets a key another carrier's cell may still hold. A recipient role may
send: `recipient-b` sends on its own connection, and its handle id names the role.

- `claim-first-wins` (`ws`, `rtc-with-ws-fallback`): the sender's exclusive room
  broadcast with `ack: 'all-logical-recipients'` is confirmed by `receiver` and
  `recipient-b` in the receipt window, and its `attemptCarriers` reads `['ws']` on both
  carriers, since an exclusive send takes WS under every strategy but `rtc`. Once
  `recipient-b` has received that message, it sends its own exclusive broadcast on the
  same resource and reads the verdict `rejected`: `failure.kind: 'relay-rejected'`,
  `failure.rejection.relay: 'trusted-server'`, `failure.rejection.reason:
  'held-by-other'`, one attempt. `recipient-b` then reads that no second copy arrives for
  the rest of its window, so its page stays until its ACK of the exclusive claim has left.
- `claim-expires-reclaims` (`ws` only): the sender holds an exclusive claim with `ttlMs: 3000` and pins
  no receipt, since its short exclusive claim may end `acknowledged` or `expired`; its evidence is
  its admission and receiving the reclaim. `recipient-b` receives that send, holds
  3500 ms past it as a `messages.received` absence (no second copy arrives), and its own
  exclusive send on the resource is admitted and delivered to the sender and the receiver;
  it reads its receipt `acknowledged` after its own absence window and its observe of the handle.
- `claim-refused-on-rtc` (`rtc` only): the RTC origin refuses the sender's exclusive
  send, which ends `rejected` with `failure.kind: 'refused'`, `failure.reason:
  'unsupported'` and no carrier attempt.

The hosted manifests 18 and 22 withhold the claim cells, so they stay as recorded.

The `reply` conformance scenarios (`scenarios/reply/`, D445) run in the full scope with a browser responder, since
the API server has no generic reply topic. Replies travel over WS only, and a reply to a room request routes on the
room id. The sender reads the identity of a reply from the value its `messages.awaitReply` stated: a `wait` on the
adapter's `rallar.bb.messages.reply_awaited` diagnostic for that command, whose `contains` names the request's
`{resultCache…}` msgId, since an `assert` compares with no token.

- `reply-correlated` (`ws`, `rtc`, `rtc-with-ws-fallback`, the addressed family): the sender's `command` to `toPeer:
  'receiver'` reads `replied`; the reply's `replyToMsgId` and `corrId` and the request's `corrId` are the request's
  msgId, the reply takes the request's type, and its `senderId` is the session the request's receipt confirmed. The
  receiver replies to its one arrival and reads its reply `acknowledged`.
- `reply-timeout-late` (`ws`, addressed): the sender's reply wait reads `timeout` after 1000 ms on an `acknowledged`
  request. Only then does it release the receiver with a second `command`; the receiver replies to the first, and the
  sender waits for its own `reply-late` inbound diagnostic with `cause` `timed-out`.
- `reply-undelivered` (`ws`, addressed, the `deadline-expiry` pattern): a WS drop fault held until released keeps the
  request, whose `ttlMs` is 7500, from its only carrier, and the receiver never receives it. The sender arms its reply
  wait at admission, with a timeout beyond the deadline; the lapsed deadline ends the wait `undelivered` on the
  `expired` request.
- `reply-first-wins` (`ws`, three agents): a room request asking for `all-logical-recipients`, which both recipients
  answer. The sender reads `replied` once and waits for at least one `reply-late` with `cause` `replied` (a
  diagnostic wait counts no events; the slot admits only one reply); after its receipt
  window it finds the reply's `senderId` among the recipients its receipt confirmed. Each recipient reads its reply
  `acknowledged` and keeps its page through a closing window.

The `fast-delivery` scenario (every carrier, three agents, full scope) sends two messages with `reliability: 'fast'` on
`app.alm-conformance-fast`, which the lane's API server lets pass one (`allowsFast` in
`RALLAR_ROOM_SCOPED_WS_TOPICS_JSON`): the first to the whole room, the second to the same room narrowed to the
receiver's principal. The payload's `audience` tells them apart. Over `ws` and `rtc-with-ws-fallback` each is one WS
attempt, the receiver gets both once and `recipient-b` the first alone; over `rtc` the page refuses both `unsupported`
and nobody receives one. `test:rallar:full-stack:postgres:alm:cluster` runs it with each of the three pages on an API
process of its own and compares `fastMessages.counts` of the processes before and after: the sender's process sent each
message over both its links, the receiver's process received two and wrote two, and `recipient-b`'s received two and wrote one. That no store holds a fast
message is not the cell's to show: `fast-message-delivery.test.ts` does.

A reply from a session the unicast request did not address is dropped as `reply-wrong-responder`. No product path
sends one, so that case is pinned at the matcher's unit level, not in a cell. The hosted manifests 18 and 22 withhold
the reply cells, so they stay as recorded.

The `topic-subscription` conformance scenarios (`scenarios/topic-subscription/`) prove the
granted topic's elections: a session receives `room.alm-conformance-granted`, which the lane's API
profile installs, only while it holds `subscribe` and an election its current connection
generation asserted. They run in the full scope over every carrier. Over `ws` the server's
intersection of grants and elections decides who receives, so a receipt expects only the elected
sessions. Over `rtc` and `rtc-with-ws-fallback` a receipted granted send starts on RTC as a signed
room multicast frozen to the live sessions whose principal holds `subscribe`: a frozen session
without an election forwards, delivers nothing to `subscribe(listener)` and answers
`not-subscribed`, so the receipt records it outside the audience and expects the confirmed
recipients plus the outside ones. Four of them form the `four-role` family: the receiver owns the room
and grants, the sender and `sibling` are two sessions of user A, and `publisher-b` is user C, a
second producer. The owner's grants name each grantee as `{principal:<role>}`, which recipe
creation substitutes from `principalIdsByRole` (the lane passes its opened agents' client ids;
a placeholder no entry resolves throws). A grant is retried until its grantee has joined, and an
election until it is `active`. A producer publishes until one copy is confirmed by every
subscriber, or probes so before a publication it sends once, whose one send waits 15 s for the page's
durable outbound lane to admit it, where a probe's and a cue's sends wait 5 s; a role tells another it reached a
step with a cue, a members-topic send under the cell's type that the waiting role hears through
the channel its own first cue send opened. Connection generations are compared with `wait`s on
the result events of `messages.subscriptions` and of the subscription rows read, whose
`contains` names a `{resultCache…}` generation.

- `subscription-delivery`: the receiver and the sibling elect to receive; the sender's and
  `publisher-b`'s publications reach both, and neither producer, granted but not subscribed,
  receives the other's. Over the RTC carriers each copy freezes the other producer in, which
  ends outside its audience.
- `subscription-token-count`: the receiver's two tokens hold one election and one row; releasing
  the first lapses it alone, a publication still arrives, and releasing the last deletes the row,
  so the next publication reaches the subscribed sibling and not the receiver.
- `subscription-revoke-disconnected`: revoke while disconnected. The sibling's product socket
  drops, a probe publishes until the receiver alone is expected, a publication leaves while the
  socket is down, and the receiver then revokes the principal's
  `subscribe`. The reopened socket's re-assertion is refused and a second publication follows.
  The receiver receives both, the sibling neither, and the lane fails a receipt that confirms the
  sibling. The sender reads each receipt once its publication's handle has ended, which no later
  confirmation changes, not after a pause. A clean close removes the sibling's live generation at once, so no dispatch is held
  for it; the held-dispatch revocation is proven server-side by
  `apps/api-v1/test/services/ws-room-granted-delivery.test.ts` ("a revoke between enqueue and
  dequeue skips the revoked session at the awaited hold"; "a held row for a session whose
  generation changed is not sent when its socket opens").
- `subscription-ordered-entry` (`ws`, `rtc`, `rtc-with-ws-fallback`): a late subscriber enters each
  producer's track at its first copy. Both producers publish `p1` and `p2` on a page-minted track keyed by the
  cell (no `seq`) that the receiver alone confirms; the receiver relays that both were confirmed, and only then
  does the unelected sibling elect and receive `p3` of each, never `p1` or `p2`. Its inbound `ordering-position`
  event reads `entered` with prior `0` per track over `ws`, and `witnessed` for `p1` and `p2` over the RTC
  carriers, which freeze it into those copies. No receiver asks a producer for a repair: no gap NACK and no
  repair control reaches either producer; a timer's retransmission of an unacknowledged copy is no such request.
- `subscription-ordered-omission` (`ws`, `rtc`, `rtc-with-ws-fallback`): an exclusion reads as an omission. The
  sibling receives `p1` and `p2`; the receiver revokes the sender principal's `subscribe` alone, so `p3` and
  `p4` reach the receiver and never the sibling, then grants it back; the sibling releases its first election,
  elects anew and receives `p5`, whose `ordering-position` event reads `omitted` with prior `2` per track, with
  no gap NACK and no repair control at either producer.
- In these three cells the receiver, which a copy must find current, writes nothing after the sibling's
  election, so the sibling's cue that it elected (`entered`, `resubscribed`, `reentered`) is its ordering
  point: the receiver reads the room's head after that cue, waits until it applied that head, then cues
  `<cue>-applied-by-receiver`, and the producers wait for that cue before they publish after the election. In
  `subscription-ordered-reconnect` the reopened socket also re-asserts the sibling's room presence, which re-plans
  the room's layout, and a page that has not accepted the new layout has no route to or from the sibling, so a copy
  is retried as a repair: there the receiver first runs the settle's formation poll again
  (`reentered-formation-poll`) before its head read; the re-entered sibling, once it heard the receiver's cue, reads
  the room's head, waits until it applied it and cues `reentered-applied-by-sibling`; and each producer, once it
  heard both cues, reads the room's head and waits until its own page applied it. In `subscription-ordered-entry`
  and `-omission` the sibling keeps its socket and its presence, so the layout does not change, and its page holds
  its own election from the response its subscribe asserts `active` before it cues. Over the RTC carriers a copy
  freezes the live sessions whose principal holds `subscribe` in the producer's own snapshot, so in
  `subscription-ordered-omission` each producer also reads the room's head after the receiver's cue and waits until
  its own page applied it (`regrant-head`), which carries the re-grant, before it publishes `p5`; it does so over `ws`
  too, as it does for the revoke's head before `p3`. No cell waits a fixed margin for the election's delta.
- `subscription-ordered-reconnect` (`ws`, `rtc`, `rtc-with-ws-fallback`): a reconnect reads as an omission. Both
  producers publish `p1` and `p2` to the receiver and the sibling on their page-minted tracks; the sibling's product
  socket closes; the producers probe until the receiver alone is expected and publish `p3` and `p4` to it. A closed
  page hears no cue, so the sibling's reopen is its continuation: a recipe the lane starts on the role a
  continuation names (`AlmConformanceContinuationDefinition.role`, here the sibling) once its gate holds, here the
  receiver's cue that `p4` was confirmed. The continuation reopens the socket, waits for the token to read `active`
  under the new connection generation, for its subscription row and for its own room presence under that
  generation (the page restored it) and cues `reentered`; the producers probe
  readiness and publish `p5`, which the sibling receives with `ordering-position` `omitted` prior `2` per track and
  without `p3` or `p4`. The sibling holds its election until both producers' `p5` publications end, and no receiver
  asks a producer for a repair: no gap NACK and no repair control reaches either producer.
- `server-ordered-entry` (`ws`, same-principal, full): a principal's second session reads its first client-state event
  as `entered`, prior 0, on the server's producer track.
- `server-ordered-gap-repair` (`ws`, same-principal, full): the page asks the server. The sender writes its
  principal three times; the sibling's page loses every copy of the second write's client-state event
  (`product-socket` `withholdReceived`) until the page admitted its own repair request for sending. The request
  names the lost sequence alone, the application gets that event after the admission and before the third, and
  exactly three events of these writes. These events ask for no receipt, so no receipt retry can fill the gap.
  The page sends a gap NACK beside the request and the server answers either, so the cell does not tell which
  of the two brought the event.

`subscription-successor` runs in the `same-context` family over `ws` alone: the harness holds one RTC peer per
session, so over `rtc` and `rtc-with-ws-fallback` its successor page would wait for RTC readiness while the owner page
still holds the session's peer. The successor page opens while the
owner page still runs, once the owner read its own generation, and its connect replaces the
owner's socket. The successor's election moves the session's row to its generation; the owner's
token reads `lapsed`, its release sends nothing, and an explicit unsubscribe naming the owner's
generation answers `not-subscribed`, so the row stays the successor's, which the receiver's
publication then reaches. No hosted manifest carries these cells (S2ii-R3).

The `granted-rtc` conformance scenarios (`scenarios/granted-rtc/`) prove the signed RTC path of
`room.alm-conformance-granted`. The receiver owns the room: it elects itself to receive and writes every
further member's grant or revoke before it grants the sender, so the sender's snapshot names the grant only once
the receiver can hear it. They run in the full scope over `rtc`, where no refusal or lost copy is handed to WS;
`granted-rtc-revoked-publisher` runs over `rtc-with-ws-fallback` as well. Every send states its `ack` and
reliability. No hosted manifest carries them (D505).

- `granted-rtc-delivered` (two-agent): an `ack: 'none'` publication reaches the receiver's election over RTC
  (`data.transport: 'rtc'`).
- `granted-rtc-receipted-delivered` (two-agent): the sender publishes asking `all-logical-recipients` until one
  copy's receipt expects the receiver alone and it confirms (expected 1, confirmed 1, outside 0, `acknowledged`),
  and the copy arrives over RTC.
- `granted-rtc-unicast-delivered` (two-agent): the sender's `toPeer: 'receiver'` send asks `ack: 'receiver'` on a
  `notification` channel, which RTC freezes as a multicast of one; one copy's receipt expects the receiver alone
  (expected 1, confirmed 1, outside 0), and the copy arrives over RTC.
- `granted-rtc-missing-proof` (two-agent): a `strip-proof` rewrite deletes each signed frame's proof, the
  receiver drops it `unauthorized: missing-proof`, and the publication is absent.
- `granted-rtc-publish-refused` (two-agent): the subscribe-only receiver publishes through the `messages.rtc`
  lane entry, with no channel of its own (`rtc.send` with `transport: 'messages.rtc'` and `observe: 'rejected'`);
  only its snapshot's grant makes the send granted, and the page refuses it `no-publish-grant` before any carrier,
  with no attempt.
- `granted-rtc-revoked-publisher` (two-agent): `publication-1` is confirmed, the owner revokes the sender's
  `publish` and cues, and `publication-2` settles `rejected` with `failure.reason: 'no-publish-grant'`, refused
  by the sender's snapshot once the revoke's delta lands; the receiver never receives it.
- `granted-rtc-forged-sender` (three-agent): a `forgeSender` rewrite names each signed frame as recipient-b's live
  session and registered key, so the receiver and recipient-b each drop it `unauthorized: invalid-signature`, and
  the publication is absent.
- `granted-rtc-not-subscribed` (three-agent): recipient-b holds `subscribe` but takes no election, so the sender's
  grant-narrowed audience freezes it in. The sender publishes until one copy's receipt expects both recipients,
  the receiver confirmed and recipient-b outside the audience, its handle `acknowledged`; recipient-b waits for
  its RTC admission of the copy and then for the publication's absence.
- `granted-rtc-list-delivered` (three-agent): `recipientPrincipalIds: ['{principal:receiver}']`; recipient-b holds
  `subscribe` and an election but the list leaves it out (expected 1, confirmed 1, outside 0). Recipient-b asserts
  the publication's absence and makes no admission assertion, since a tree layout may route it a copy to forward.
- `granted-rtc-list-non-holder` (three-agent): `recipientPrincipalIds` names the receiver's principal and
  recipient-b's, but recipient-b holds `publish` alone, so the frozen audience leaves it out silently (expected 1,
  confirmed 1, outside 0); recipient-b asserts the publication's absence. A grant only adds permissions and the
  room's three-agent cells share it, so the owner revokes the `subscribe` an earlier cell granted recipient-b before
  it grants the sender.
- `granted-rtc-list-lane-roles` (three-agent): `recipientPeers: ['receiver', 'recipient-b']`. The receiver directs
  the room, so the page resolves the list through the leader rule: `receiver` to the leader, `recipient-b` to the
  session beside it. The lane starts the sender after both recipients connected, and the sender refreshes its
  snapshot until it reads the leader active before it publishes; both hold `subscribe` and an election (expected 2,
  confirmed 2, outside 0), and each copy arrives over RTC. The receiver resigns at its end.
- `granted-rtc-principal-delivered` (same-principal): `scope: 'principal'`, `principalId: '{auth.clientId}'`. The
  owner grants the sender's principal `publish` and `subscribe`, so the sender's sibling, elected, receives the copy
  over RTC and confirms it (expected 1, confirmed 1, outside 0); the receiver, elected but of another principal, is
  absent from the audience and asserts the publication's absence.
- `granted-rtc-relay-only` (three-agent): the receiver's start state PUTs `{ topologyKind: 'tree', degreeLimit: 2,
  meshParamK: 1 }` to the room's topology config through `http.request` (`roomTopology: 'reshaped'`), so the three
  pages form a path; in the lane every page then holds the path before `armed` (the runtime diagnostic contract's
  lane cell settle), and the sender connects with `connect.minReadyPeers: 1`, since a path leaf has one next hop. The receiver holds
  `subscribe` and an election and recipient-b `publish` alone, so the sender's `ack: 'none'` publication is frozen
  to the receiver; the sender publishes until the receiver hears it. Recipient-b delivers nothing whether the path
  puts it in the middle, where it forwards the frame, or at a leaf, where the frozen audience routes it no copy, so
  it asserts the publication's absence and no admission. Each page records its overlay next hops in a `health`
  read, which names the layout the run drew; the cell asserts neither which agent relays nor the hop count, and the
  relay fixture (`packages/tests/shared/multicast/rtc-relay-overlay-fixture.ts`) proves a publisher-only relay's
  admission on every run. The
  receiver deletes the topology config once every page recorded its hops, since the room's three-agent cells
  share it.
- `granted-rtc-ordered-relay` (three-agent, `rtc`, after `granted-rtc-relay-only` on the same path config): the
  sender publishes a receipted (`all-logical-recipients`, at-least-once) track it mints (`orderingKey`, no
  `seq`): `p1`, then `p2` held at the transport, then `p3`, and releases `p2` only after its repair dispatch
  commits. The hold starts only once `p1`'s receipt reads `acknowledged` (`observe-acknowledged-1`, asserted by
  `assert-reached-1`), so the receiver entered the track at `p1` whichever next hops the layout gave the sender; a
  carrier's acceptance settles at the first next hop alone. The receiver receives `p1`–`p3`, its `ordering-position` for `p1` reads `entered` with prior `0`, and no
  `omitted` event appears. Recipient-b, a publish-only peer, asserts the publications' absence and records its next
  hops; a frame frozen to the receiver reaches it only when the path puts it in the middle, so it asserts no
  admission. The drawn layout is recorded, and when recipient-b is the middle the gap NACK it forwards is in the
  run's evidence, reported and not asserted; the relay fixture
  (`packages/tests/shared/multicast/rtc-relay-gap-repair.test.ts`) is the blocking proof of the relay's forward: it
  forwards the leaf's own signed gap NACK, which the origin verifies before it repairs the gap.

The `room-rtc` conformance scenarios (`scenarios/room-rtc/`) prove that an ordinary room send, on the members topic
with no grant, rides RTC signed and is judged by each page it reaches. They run in the three-agent family, full scope,
over `rtc` and `rtc-with-ws-fallback`, after the granted cells that keep the room's topology. Each forges its frames
with the same `rewrite` fault the granted cells use. Each page that publishes first holds a rewrite naming its own
principal, which resolves only once its room snapshot names its own live session and registered key: until then
the page cannot sign, so the send is refused `unsupported` and, under `rtc-with-ws-fallback`, WS would carry it
unrewritten. No hosted manifest carries them.

- `room-rtc-missing-proof`: a `strip-proof` rewrite deletes the proof of each `ack: 'none'` room send the sender
  signed; the receiver and recipient-b each drop it `unauthorized: missing-proof`, and the publication is absent
  on both.
- `room-rtc-forged-sender`: a `forgeSender` rewrite names each signed `ack: 'none'` room send as recipient-b's live
  session and registered key; the receiver and recipient-b each drop it `unauthorized: invalid-signature`, and the
  publication is absent on both.
- `room-rtc-forged-ordered-sequence` (S2): recipient-b publishes `ack: 'none'` on the cell's ordering key, minting
  its sequence, under a `forgeUnsignedSender` rewrite naming the sender, so each forged copy states the sender's id
  and the next sequence of the sender's track, the first sequence 1, and carries no proof. The receiver drops one
  `unauthorized: missing-proof` and cues; recipient-b releases its rewrite and cues `released`; only then does the sender send
  sequence 1 of the track asking `ack: 'receiver'`, which ends `acknowledged`. The receiver receives it, its
  `ordering-position` reads `entered` with prior `0` on the sender's track, no `omitted` event appears, and no forged
  copy is delivered.

The topic-policy conformance scenarios (`scenarios/topic-policy/`, two-agent, full scope, on every carrier the
carrier matrix names) prove that the sender's page asks the topic policy the API server advertises in `/api/config`
before any carrier takes a send. Their connects declare no granted selector, so each send's channel is a members one.
No hosted manifest carries them.

- `granted-topic-send-without-grant`: the receiver, which owns the room, revokes every permission of its own on
  `room.alm-conformance-granted`, waits until its page applied the revoke, and sends once (`ack: 'none'`) on it over
  the cell's carrier. The page refuses it at the origin: `rejected`,
  `failure: { kind: 'refused', reason: 'no-publish-grant' }`, `attempts` 0. The sender page receives no copy.
- `live-publication-on-outbox-topic`: the sender publishes once on the paced cells' live channel (`purpose: 'live'`,
  one retained) onto `room.alm-conformance-granted`, whose fanout on the lane's API server is `outbox`, over the
  cell's carrier. The page asks the fanout before the topic's participation, so the sender needs no grant, and refuses
  the send before it is staged: `rejected`, `failure: { kind: 'refused', reason: 'unsupported' }`, `attempts` 0. The
  receiver receives no copy.
- `payload-over-declared-topic-limit`: the sender sends once (`ack: 'none'`) on `room.crdt` with type
  `rallar.crdt.update.v1`, whose declaration on the lane's API server states a `maxPayloadBytes` of 16 KiB (its CRDT
  sync types state 64 KiB, the page's own limit), over the cell's carrier, with a payload over that limit and under
  the page's own 64 KiB. The page refuses it at the origin:
  `rejected`, `failure: { kind: 'refused', reason: 'oversized' }`, `attempts` 0, so no CRDT handler of the server sees
  it. The receiver only connects: the update topic's fanout is `none` and no receiver page opens its type, so it
  asserts no absence.
- `room-scoped-send-without-room`: the sender sends once to the world (`scope: 'world'`, `ack: 'none'`, no `roomRef`)
  on `app.alm-conformance-room-scoped`, which the lane's API server declares `scope: 'room'` with `members`
  participation and fanout `none` (`RALLAR_ROOM_SCOPED_WS_TOPICS_JSON`), over the cell's carrier. An `app.` topic,
  because the page refuses a world send on a `room.` topic at the call (`world-on-room-topic`). The page refuses it at
  the origin, as the router would: `rejected`, `failure: { kind: 'refused', reason: 'unauthorized' }`, `attempts` 0.
  The receiver only connects.

`receipted-relay-path` (`scenarios/relay-path/`, three-agent, `rtc`, full scope)
sends a non-granted receipted multicast through the forced path. The receiver owns
the room, so its start state PUTs the path config the granted path cells use
(`{ topologyKind: 'tree', degreeLimit: 2, meshParamK: 1 }`, one shared topology
command, from `roomTopology: 'reshaped'`), and every page connects with `connect.minReadyPeers: 1`. Once the sender
says it listens, the receiver cues `start`; then the sender and the
receiver each send one `receiver`-receipted (`all-logical-recipients`) multicast
with no grant, hear the other origin's one send, record their overlay next hops in
a `health` read and read their own receipt after their window: `acknowledged`, two
recipients expected and confirmed. `recipient-b` is a pure recipient: it hears
both sends, records its next hops and ends on an absence as long as either origin's
window. The receiver DELETEs the config once it has read its own receipt and the
sender has cued that it read its. Three sessions in a tree of degree at most two
form a path, so whenever both sends route on one planned path at least one origin
is a leaf and its send is relayed, the far leaf's signed ACK forwarded back. The
PUT only requests the reshape, so in the lane's settle every page reads its own
health until its accepted layout is the tree its own head read names or one that replaced it
(`reshape-in-force`), then waits out the
forwarding window of the replaced layout (`replaced-layout-forwarding`, half the
overlap the server states), before `armed`. Each origin's receipt names the
hops it confirmed through; the cell asserts neither which agent relays nor through
which hop. After the run the identity assessment fails the cell unless at least one
origin's ending receipt confirms both recipients through one hop: the sender
recipe's metadata `almRelayedReceiptOrigins` names each origin by its role and the
handle of its send, as `almReceiptRoles` names a send's recipient roles. Its
`almReceiptRoles` pin describes the sender's send. It runs before
`granted-rtc-relay-only`, `granted-rtc-ordered-relay`, `relayed-gap-renewal` and
`relayed-unreceipted-gap-renewal`: the five close their family because each reshapes
the room's topology until its own last step. No hosted manifest carries it, nor the
two `receipted-audience` cells above.

`relayed-gap-renewal` and `relayed-unreceipted-gap-renewal` (`scenarios/relay-path/`,
three-agent, `rtc`, full scope) run on the same path. Every page states its peer id
on the cue channel before the owner cues `start`; then the sender and the owner each
originate an ordered track of three on an ordering key of its own (`ack: 'receiver'`
in the first cell, `ack: 'none'` in the second), wait until both receivers entered the
track at the first, hold the second send by its message id and send the third. Each
origin releases its hold only once its outbound `control-admission` diagnostics
committed a gap request numbered 3 or later (2 or later in the unreceipted cell) from
each receiver, matched by the receiver's peer id and the request number as a floor: a
later request can commit first. Both request waits share one hold budget of 30 s,
counted from the end of the origin's third send (`timeoutFrom`): the 10.5 s the
receivers' renewal schedule takes at its most stretched, and 19.5 s for the relay and
the origin's commit, a remainder the cell asserts nothing about. Its margin in the
receivers' own clock is narrower: request 3 leaves 3 to 4.5 s after the gap opened and
a receiver gives the gap up from 7 s, so between the latest request 3 and the earliest
give-up about 2.5 s remain for the relay, the origin's commit and release, and the
repair's way back. Every receiver enters
each origin's track at the first, releases the third from its buffer and hands it to
its application (the release's `dispatch-decision` reads `port-returned`), and omits
nothing; that wait counts the track budget from the page's entry into the track: the
budgets of the origin's commands from its first send's admission to its release, plus
30 s. Each origin reads its three handles `acknowledged` (`transport-accepted`
unreceipted), the held send's within a release budget of 30 s from the start of its
read. Each send states a lifetime, the sum of the origin's command budgets from the
held send to its handle with the hold counted once, so the held send outlives the
hold, the release and the repair. Every role's run budget is extended by the track
budget, the cell's longest step. Each origin reads its accepted layout right before
its hold and right after its release (`path-before-hold`, `path-after-release`), two
reads that assert nothing. The lane's scripts start the API with an RTT re-plan age of
120 s, far longer than any hold measured, so an RTT re-plan is not expected under a
hold; the age is not a bound the budgets guarantee. After the run the identity assessment
fails the cell unless one origin's recorded request wait names a `nackFromPeerId`
other than its `nackLogicalRecipientPeerId`, a request a relay carried: the sender
recipe's metadata `almRelayedGapRenewalOrigins` names each origin by its role, the
lowest request number and its waits. Beside it, `assessAlmLayoutHeld` fails the cell
when an origin's two layout reads differ on any key of the layout identity, naming the
role, the key and both values, from the recorded results whether the origin's recipe
passed, failed or was cancelled. No hosted manifest carries either. A cell of the two that fails
during its hold leaves its sends alive for up to their lifetime, holding each origin's durable lane,
so the lane now waits them out before the next cell on the same pages starts ("A failed cell's
sends" in `alm-observation-artifact.md`); whether that removes the CI knock-on is to be confirmed on CI.

A scenario definition's optional `connect.minReadyPeers` sets the readiness its roles' connects wait for;
absent, each connect waits for every other agent of the cell.

The `cross-carrier-duplicate` conformance scenario (`cross-carrier-duplicate-rtc-then-ws`) replays the first RTC
send's envelope on WS over `rtc-with-ws-fallback`, and its receiver waits for the `admission-outcome` that refuses the
second copy as `not-handled`/`duplicate`, on either carrier. Neither carrier's
`transport-accepted` is the receiver's admission (over RTC it is the frame leaving the sender's data channel), so the
WS copy may commit first. The reverse order does not run: the product never admits a message on RTC while its WS
admission lives (D56), and the receiver's refusal in both arrival orders is a unit test
(`alm-cross-carrier-duplicate-outcome.test.ts`). The Hetzner two-agent manifest runs the scenario.

The `ordering-resync` conformance scenario runs over every carrier. The sender sends seq 1, then
seq 300 on the same ordering key, a gap wider than the repair window, and the receiver receives the
first send once and never the second. The verdict on the gapped send is asserted where it is made.
Over `rtc` and `rtc-with-ws-fallback` the receiver is that hop, and an RTC frame states each
recipient's prior (`ordering.priorSeqByRecipient`), so a bare jump from seq 1 to seq 300 reads as an
omission there. The RTC sender therefore observes seq 1 `acknowledged` (the receiver holds position 1),
pauses 600 ms so the ordered track rate refuses neither of the next two sends, holds seq 299 by the message id its send returned and never releases it (a late copy would be an
omission; it expires held), and sends seq 300, whose record names 299, a sequence the receiver never
received, 298 past its position. The receiver waits for its own RTC `admission-outcome` refusing the
send as `not-handled`/`resync-required`. Over `ws` the WS server
is that hop: it keeps its own ordering track, refuses the gapped send without relaying it, and NACKs
the sender, so the sender waits for its `rallar.browser.alm.outbound_diagnostics`
`control-admission` of that `al.control.nack.v5`, pinned on the gapped send's msgId through a wait
result reference. The sender admits that NACK as the word of its trusted server and states the
relay rejection (`relayRejection: { relay: 'trusted-server' }`); the send requested no ACK, so its
handle is already `transport-accepted` and keeps that state. When the lane's catalog input names
`recoveryOwner: 'record'`, the receiver's connect carries `rallar.recoveryOwner: 'record'` (below) and the
RTC receivers add two waits on `rallar.browser.alm.storage` for the one `recovery-owner-invoked` event:
`recovery-owner-invoked` matches the event's kind and the cell's ordering key, `recovery-owner-cursor`
the cursor it handed the owner (`lastContiguousSeq: 1`, `expectedSeq: 2`, `observedSeq: 300`, carrier
`rtc`); the sender's peer id sits between them in the emitted order, so one `contains` cannot span both.
Over `ws` the relay refuses the gapped send before the receiver sees it, so no owner is invoked there: the
`ws` receiver ends on `no-recovery-owner-invoked`, an `absent: true` wait for the same kind and ordering
key. It follows the receiver's absence window and reads the cell's history from its first event, so the
page stated no invocation in that window or in the wait's own 5 s.
The hosted combined recipe shares one connect across its cells and names no owner, so manifest 18 carries
neither the field nor the waits.

The `ordering-gap-repair` conformance scenario runs over `ws`, `rtc` and `rtc-with-ws-fallback`
(the `ordered-gap-repair` capability of `ALM_CARRIER_MATRIX` names it there) and repairs an in-window gap by range. The sender sends seq 1 and
proves it left (`observe-transport-accepted-1`, asserted `transport-accepted` or `acknowledged`; a room of two pages
gives the sender one next hop, so the carrier's acceptance orders seq 1 first), arms the native hold of its type on each carrier the cell can hold,
sends seq 2, then holds that one message by the id its send returned (`hold-message-2-<carrier>`, a
`fault.inject` whose `match.msgId` names `{resultCache.<send-2>.value.msgId}`) and releases the hold of
the type, so seq 3 passes while seq 2 stays held across every retransmission. The hop reads the gap and
NACKs the range `2-2`: over `ws` the relay, over the RTC carriers the receiver. The sender waits for its
`control-admission` of that `al.control.nack.v5` as `committed`, pinned on seq 3's msgId (`gap-nack`), then for
the `commit-phases` of the retransmission the hint dispatched (`repair-dispatch-2`: seq 2's msgId, the cell's
typeId, `"origin":"repair"`), and only then releases the message hold: under the hold the original is
resubmitted as well, so a release right after the NACK would deliver seq 2 even if the hint were never served.
The receiver receives the first send once, all three within the send budget, and never a fourth. Over the RTC
carriers the receiver is the hop that buffers seq 3 behind the gap, and it proves the order with two waits on
`rallar.browser.alm.inbound_diagnostics` for the one `claim-settled` event of the `release-buffered` claim that
handed seq 3 to its channel: `release-buffered-track` matches the effect id's head `release:<ordering key>%3A`
(the cell's track), `release-buffered-3` its tail `%3A0:3` followed by the `null` identities and
`"payloadKind":"release-buffered"` (seq 3 of epoch 0); the sender's peer id sits between them inside the
URI-encoded track key, so one `contains` cannot span both. Three arrivals and a released seq 3 together say seq
3 waited in the ordered-delivery buffer until seq 2 arrived. Over `ws` the relay is that hop: it buffers seq 3
and releases it after the repaired seq 2, out of the receiver page's sight, so the `ws` receiver sees the three
arrive in order and carries no release wait (had it reordered them itself, it would have had a release of its
own to show). Over `rtc-with-ws-fallback` the held seq 2 stays on RTC only while the release comes before its
third `not-ready` attempt, about 100 ms after the send (D56); a slower release hands it to WS, held there too until
the release, and its WS copy states the origin's record of the track (T1), so the server delivers it at once and the
receiver releases seq 3 behind it all the same. The receiver's release waits hold on either path; the cell proves
the order across either path and does not record which one a run took.

The `repair-exhausted` conformance scenario runs over `ws`, `rtc` and `rtc-with-ws-fallback`, on
three agents: a sender and two receivers. Over `rtc` each receiver orders the track itself and is a requester of its
own; over `ws` the server orders the track and is the one requester. It is the gap repair whose message hold is never
released. The sender opens the gap only once both receivers cued that they delivered seq 1 (D630): that cue is its
ordering point, and it waits for no carrier acceptance of seq 1. Every send states `maxRepairs: 1`, a budget of one
retransmit per requester. Each requester reports the gap once seq 3 arrives, and each first report spends that
requester's own one retransmit, still held. The sender sends seq 4 too, whose arrival reports the gap again at each
requester; that report repeats its requester's first request number and charges nothing (D573). The range stays
missing, so each requester renews it 1 to 1.5 s after it went missing; the first renewal, a request numbered 2, finds
its requester's budget spent, and the sender settles seq 2. The sender observes seq 2's handle `failed` within its
10 s observation budget and asserts `failure.kind: 'skipped'` with `failure.reason: 'repair-exhausted'`, read from the
carrier matrix's cell of the carrier the cell runs over. The
settlement ends the message: its last command, `no-repair-commit-after-failed-2`, an absent wait on
`rallar.browser.alm.outbound_diagnostics`, reads no `commit-phases` event of seq 2 with `origin: 'repair'` and
`commitOutcome: 'committed'` in the 5 s from the wait's own start, a few events after the handle read `failed`. The
exhausting renewal's own commit, which ends the message, precedes the settlement, so the wait starts its history at
its own first event (`sinceCommandIdPrefix` is its own command id). The lane sees a dispatch's commit, not its frame:
whether a frame left the page is not in the snapshot. Both receivers receive the first send once and prove the
absence of a second, since seq 3 and seq 4 wait for a seq 2 that never arrives: in each receiver's own buffer over
`rtc`, and in the server's over `ws`, which delivers no frame of a track past a sequence it
still waits for. The hold stays
until the page ends: a release would let the second frame reach a receiver inside its
absence window. Over `rtc-with-ws-fallback` the cell asserts the matrix's other outcome for the carrier: the
sender holds seq 2 on its RTC leg alone (`hold-2-rtc`), so its third `not-ready` attempt hands it to WS (D56), whose
copy closes the gap; the sender observes seq 2 `acknowledged`, asserts the cell's `carrierFallback` (`rtc` to `ws`,
`not-ready`) and then lifts the hold, and each receiver reads the four sends once, in order (D630, T1). Both cells are withheld from the hosted
manifests, as the checkpoint cells are; they run in the local lane and in the observation's full read.

Five fault stream cells run in the full scope of the two-agent family (D669), withheld from the hosted manifests too.
Every send of each names the cell's ordering key, and every send but `seeded-loss-unreceipted-stream`'s names
`ack: 'receiver'`. `lost-stream-start` runs over `rtc` and `ws`: the sender holds send 1 by its message id, sends 2 and 3, and releases
the hold once it admitted a gap NACK about its track, which a later send reaching the track's ordering hop before the
first causes, and committed a repair of send 1 (the repair dispatch's `commit-phases` event, stated even while the hold
keeps the frame), so the cell fails where the origin cannot serve the gap; the hop opens the track at its start, holds
the later sends and asks for the first. Over `ws` the WS server's initial-window gap already recovered send 1 before
the receiver's entry rule changed, so `ws` is a regression guard and `rtc` the evidence. The receiver reads
three arrivals in sequence order (`ascendingBy: 'seq'`) and proves the absence of a fourth, since send 1 can arrive
twice, by the repair and at the release; it proves that no copy was dropped as stale, and the sender reads all three
handles `acknowledged`. `lost-stream-start-bounded` runs over `rtc` alone, since the WS server hop orders the track
by another rule: it proves the bounded hold. The sender holds send 1 by its message id, sends 2 and 3 and waits for the
gap NACK about its track, then keeps the hold until the receiver cues that it entered (a cue on the cell's own cue
type, which the sender subscribes in its arming run). The receiver, a browser session, gives the gap up 7 to 10.5 s
after it opened and states no `entered` position for it; it waits for its app to be told `started-here` for 1, which
every run of the cell records (only the lane runs it, and the lane records track breaks). It then reads 2 and 3 in
sequence order within a budget that covers the give-up, cues,
proves the absence of a third arrival while the sender releases send 1, and reads send 1 dropped as stale, which
it does not answer. The sender reads handle 1 `failed` once its receipt is spent. `ordering-skips-told` (in the range repair cells, over `rtc` alone) holds
send 2 by its message id, sends 3 with a 4 s lifetime and 4 with the default once the receiver cued that it delivered
1; the receiver gives 2 up, finds 3 past its lifetime, and reads 1 and 4 in order and nothing more; it waits first
for its app to be told `gave-up` for 2 and `held-message-expired` for 3, as every run of the cell records. The sender
releases 2 only once the receiver cued the fourth. `seeded-jitter-stream` runs over `ws` alone, since an RTC channel applies no
delay: a seeded jitter of 0 to 80 ms is held on the cell's data frames while twenty sends are sent and each read
acknowledged. Two facts prove the jitter disturbed the stream: its release must read at least twenty delayed frames
(`acted.delay`, one per send), and the sender must have admitted a gap NACK about its track, which the server sends
only when a later sequence reached it first. The receiver reads twenty arrivals in sequence order and proves the
absence of a twenty-first. `seeded-loss-stream` runs over `ws` and `rtc`, where one hop carries the track: a seeded
loss of 25 % (seed 7) is held (`until-cleared`) on the cell's data frames while twenty sends are sent and admitted,
then released; the release must read at least one dropped frame (`acted.drop`), and every handle is then read
`acknowledged`. Over `rtc` send 1 is acknowledged before the loss is armed, so the receiver enters the track at its
start. The receiver reads twenty arrivals in sequence order and proves the absence of a twenty-first.
`seeded-loss-unreceipted-stream` runs over `ws` alone and holds the same loss over nineteen sends with `ack: 'none'`,
each admitted; the release must read at least one dropped frame, and only then is send 20 sent. The loss ends before
the last send because a later frame always reveals a gap, while a lost last frame under `ack: 'none'` is a stated limit,
pinned by `lost-repair-frame-stream.test.ts`. The receiver reads twenty arrivals in sequence order and proves the
absence of a twenty-first.

The `not-yet-in-sync` conformance scenario (`not-yet-in-sync-expires`) runs over
`rtc` and `rtc-with-ws-fallback`. Its receiver first waits for its own RTC
`admission-outcome` refusing the send as `rejected` with a reason starting
`not-yet-in-sync`; that refusal writes no rows, sends the sender a NACK and
refreshes the receiver's room once. The send states `{ absolute: 999999 }` with
the 7.5 s expiry lifetime; the receiver proves absence for the rest of that
lifetime and past it, and the sender observes `expired`. Delivery once the
version advances is `fenced-catch-up`'s.

The fallback family runs over `rtc-with-ws-fallback` only (D56, D63–D66), two agents each.
`fallback-within-deadline` (smoke) arms an RTC `drop` fault on the sender's own frames of the send until
the scenario ends; the third consecutive `not-ready` attempt hands the message to WS, the sender observes
`acknowledged` with `attemptCarriers` containing `rtc` and `ws` and `attemptOutcomes` containing `not-ready`
(an admission-time fallback leaves no `not-ready` row), and the receiver delivers it once and
waits for its `admission-outcome` `committed`/`admitted` on carrier `ws`. `receipt-exhausted-fallback`
(full) holds the receiver's RTC ACKs; the RTC receipt runs out of retries after about 8 s and hands the
message over, the receiver refuses the WS copy as `not-handled`/`duplicate` and, its first admission
having been on RTC, sends its own ACK again over WS (R-S3b-1), and the sender observes `acknowledged`
within a 15 s budget. `no-fallback-after-deadline` (full) holds the
receiver's RTC ACKs on a 7.5 s send, which expires before the RTC receipt budget ends: the sender
observes `expired`, and no `admission-outcome` on carrier `ws` reaches the receiver for the whole window.
The lifecycle keeps one attempt row per send-prepared row, overwritten on each retry: `attemptOutcomes`
shows the last outcome per row, not a count of retries, so `fallback-within-deadline`'s three consecutive
`not-ready` RTC attempts settle inside one attempt entry (`attemptOutcomes` reads `[not-ready, sent]`, not
three `not-ready` entries).

The `server-originated` cell (`ws`, smoke, two-agent family) proves that a send the server originates carries the trace
of the request that caused it. Its definition's `messageSelector` `{ topicId: 'group-state.event' }` replaces the
scenario channel on both connects, so both pages hear the server's group-state deltas. The sender leaves the group and
rejoins it through the self-service membership route, each request under its own `x-request-id`
(`alm-ws-server-originated-sender-trace-left`, then `-trace-active`), and asserts that each response echoes it. The
receiver waits for each delta as a `rallar.browser.ws.message` whose `data.topicId` is `group-state.event` and whose
envelope trace `data.traceId` and event trace `data.payload.event.traceId` both equal the request's. No page sees the
server record its ACK, so it repeats `GET /api/admin/operations/realtime` (the lane's receiver, `bob`, is a platform
admin under `prod-in-memory`) with the settle's poll budget until the entry below holds, then reads it once more and
asserts with `matchesShape` that `almReceipts.diagnostics.messages` holds an entry with the
rejoin's trace and `lastSettlementKind` `acknowledgement`. Those entries are process-local, so the cell runs in the
one-process local lane: hosted manifest 18 withholds it, since its combined connect carries the scenario topic's
selector. The identity assessment joins the echo, the one receiver wait that names each trace, the delta's `msgId`, and
the admin entry of the last trace, confirmed by the receiver's own session. The traces are the same in every run, since
neither a wait's `payloadFields` nor an assert's `expected` resolves placeholders, so an API process that outlives one
run may still list an earlier run's entry under the trace, which then also ends the poll early; the session join, not
the recipe assert, scopes the entry to the run.

The congestion cells run in the two-agent family, in the full scope, after its other cells (D187). Each holds the
sender's own carrier at its high watermark with a transport `fault.inject` of action `backpressure` on the cell's
`typeId`, `remaining: 'until-cleared'`, sends one room send with `ack: 'receiver'`, and releases the hold with
`remaining: 0`; it reads the page's counter of its decision from `stats` (`rallar.congestion.<counter>` above 0),
which no earlier cell of the family raises. `backpressure-hands-over` (`rtc-with-ws-fallback`) holds the RTC leg and
sends `reliability: 'best-effort'` (priority 0; the harness's channel purposes default to at-least-once): the RTC
leg is refused `congested` and the send handed to WS at admission, so it ends `acknowledged` with `attemptOutcomes`
`[refused, sent]`, `attemptCarriers` `[rtc, ws]` and `attemptRefusalReasons` `[congested]`, and `handedOver` above
0; the same send also counts in `dropped`, since the RTC admission drops it first. The receiver delivers it once and
reads its `admission-outcome` `committed`/`admitted` on carrier `ws`. `backpressure-refused` (`rtc`) sends the same
best-effort send, which ends `rejected` with `failure: { kind: 'refused', reason: 'congested' }` and `attempts` 0,
with `dropped` above 0, and the receiver proves for the whole window that nothing reaches it.
`backpressure-deferred` (`ws`, `rtc`) sends `reliability: 'at-least-once'` (priority 5, which `drop-low` keeps),
waits on the outbound diagnostics topic for the page's `congestion` `defer` of that send (`cause` `backpressured`,
`priority` 5, the `msgId` the send returned), reads the send's receipt while it is held and asserts `submitted` is
`false`, releases the hold, and observes `acknowledged` with `attemptOutcomes.0` `sent` and every row `sent`
(`matches` `^sent$` on `attemptOutcomes`), and `deferred` above 0. There is one attempt row per next hop of the
carrier (an RTC sender keeps the peers of earlier cells as ready hops), each overwritten on its retry, so the
counter, not `attemptOutcomes`, shows the `not-ready` submissions. Under `rtc-with-ws-fallback` three of them would
hand the send to WS, so the cell runs on single carriers. Hosted manifest 18 withholds all three, so it stays as
recorded. The cells live in `conformance/alm/scenarios/congestion/`.

The fairness cells run last in the two-agent family, in the full scope, after the congestion cells (D192).
`own-share-under-inbound` (`ws`, `rtc`; its ledger is carrier-independent, and the lowered-limit reconnect is not stable
under `rtc-with-ws-fallback`'s readiness) closes the receiver and reconnects it with `rallar.almVolatileLimits` `{
maxAdmissions: 20, maxBytes: 4194304 }`, so its own share is 10 (D189). The receiver then sends a ready message, which
the sender waits for with one readiness budget in its window. The receiver repeats it in a `loop` with `until:
'first-success'` (up to five, each followed by an 8 s `messages.received` of one flood arrival, so the five outlast the
sender's 30 s connect readiness and its 10 s send), since a message that arrives before the sender's connect has
subscribed its channel is acknowledged unseen (over `ws` the receiver's reconnect can finish first); the repeats and its
own send stay under the share. The sender then sends 20 at-least-once room sends with `ack: 'none'` and a 30 s `ttlMs`
in a `loop` with `intervalMs: 75` (at most about 13 a second, under the RTC lane's 20 a second limiter, which the
receiver's own ACKs share) whose budget is the 30 s an arrival counts, each naming its own handle by
`{loop.index}`; they ask for no receipt, so all 20 arrive within the arrivals' own 30 s counted lifetime instead of each
waiting out an ACK. The budget is that lifetime: a flood that outlasts it could not hold all 20 counted at once.
Arrivals alone then hold the receiver's total at the bound, so its own room send, which asks for a receiver receipt, is
admitted only under the share: it is `acknowledged`, and its `stats`, read once the receiver has counted all 20
arrivals, reads `rallar.alm.inbound.admissions` `gte` 20, `rallar.alm.own.admissions` `lt` 10 and
`rallar.alm.overloaded` false; it then reconnects without the field. `buffered-track-drains` (`ws` and `rtc`) sends seq
1 on one ordering key and observes it `transport-accepted`, so it opens the receiver's track; it then holds seq 2 by the
message id its send returned (the type's hold covers it until that id is known), sends seq 3 to
66 on both carriers (64, ruled 2026-12-19) as literal bare send commands (a loop index counts from 0 and a sequence is not substituted),
each followed by a 75 ms absence wait as the pause, all in one iteration of a `loop` whose budget is 2,000 ms a send,
and releases seq 2, which alone is observed admitted; it then cues `released-2`. Over `ws` the later sends leave as they
are sent, at most about 13 a second, and the server buffers them: released together, a fast page passed the server's
send rate of 20 a second and burst of 40, and seq 66, refused, had no later sequence to show its gap (gate run
51271651884). Over `rtc` the sender holds the type while they are sent and releases it before seq 2, so they leave
together and the receiver's gap opens only then. The `rtc` cell assumes the gap closes before a browser session's 7 to
10.5 s wait runs out: a premise, not a promise; over `rtc` it failed in hosted run 50596648729 and in `main`'s 50666729901 (the sender
resent the held backlog out of sequence order; its fix, #1214, is paused by D1129). The sends leave in sequence order, since a stated sequence
at or below the track's head is refused `unsupported`; the hold reorders their arrival. Seq 1 goes first so the
receiver opens the track with no gap and the cell exercises the buffered drain alone: holding seq 1 instead would make
the receiver open at 0 and ask the sender for seq 1, a repair this cell does not observe. All carry `ack: 'none'`,
since the receiver cannot acknowledge a buffered sequence before seq 2 arrives, and one
`ttlMs` derived from the sender's commands: seq 2, the earliest send still live at the drain, must outlive the held
block that carries its own send and the faults that move its hold to its message id, the loop's budget, its release and
admission, the cue, and the receiver's count. The lifetime is the harness's budget, not a drain time: a 64-message
buffer drains within the default 30 s lifetime on the real runtime
(`packages/tests/shared-web/websocket/browser-web-socket-buffered-track.test.ts`). The receiver waits for the sender's
`released-2` cue, with a wait that covers the sender's body up to the cue, its storage baseline included, and then
counts the 66 in a verdict's window; the count reads every arrival its page logged, those before the count started too.
Each role's recipe runs that cue wait longer than an ordinary one. Over `rtc` the receiver buffered the track, so it
also waits for an inbound `effect-drain` whose `promoted` count is above zero (D190, D785): a `loop` with `until:
'first-success'` tries `"promoted":1` to `"promoted":9`, one leading digit per iteration, against the page's event
history. `promoted` counts every delivery a batch ran by hand-on, but in this cell the track's in-order copies arrive
one at a time, so every hand-on the receiver reads is of a buffered release. Over `ws` the WS server is the hop that buffers the track and releases it when seq 2 arrives, so the receiver
reads the 66 arrivals and no promotion: the server NACKs the gap at each later frame's arrival; those reports are one
attempt per requester (D573), and the server asks again while the gap stands, up to its fourth and last request, each a
new attempt. The default budget of 4 covers them, with none to spare, so the held seq 2 does not settle
`repair-exhausted` and the release delivers it. `churn-bounded-tracks` (`rtc`, where the receiver is the one hop that orders a track) closes the sender and
reconnects it with the production count and byte limits and `maxTracks: 560`, since each of its tracks counts in its own
ledger, sends seq 1 on 280 ordering keys of its own (`alm-rtc-churn-bounded-tracks-{loop.index}`: the cap of 256 and a
margin) in a `loop` with `intervalMs: 75`, observes the last one `acknowledged`, within its 30 s lifetime, and closes: over `rtc`
`transport-accepted` is the frame leaving the data channel, and the receiver, the track's one hop, acknowledges it
once admitted, so a close right after `transport-accepted` could lose the last frame. The loop's pace is
the runner's storage latency, so both roles are bounded by progress, not by a budget per send: each send's own 10 s
timeout bounds its iteration and the loop's 600 s timeout is only a ceiling, and the receiver counts the 280 as they
arrive with a `messages.received` whose window covers the sender's body up to its last track, its storage baseline
included (each role's recipe runs that much longer than an ordinary one), and whose `stallMs` is the time the sender
may take to reach its first track: its baseline, its reconnect and one send. The count reads the arrivals logged
before it started too, and needs no cue from the sender, which leaves once its last track is acknowledged. The receiver then
waits in its cell's history for the memory store's `ordering-tracks` statement of 256 (the eviction pass a newly opened track
runs after its admission commit states it, not the delivery the arrivals count), and its `stats` reads
`rallar.alm.orderingTracks` both `lte` and
`gte` 256 (D191): the sum of every store that stated a count since the receiver's last `close`, where the 280 volatile
tracks fill the memory store to the cap and the cell sends nothing durable, so the IndexedDB store adds none. Hosted
manifest 18 withholds all three, so manifests 18 and 22 stay as recorded. The cells live in
`conformance/alm/scenarios/fairness/`.

The paced cells prove the live channel's publication stage over every carrier, in the smoke scope, on the two agents
(D469, D472, D477–D479) and, for `paced-isolation-lists`, on the three, before the congestion and fairness cells. Each
sender opens `purpose: 'live'` with its own `publication` at a cadence of 2 000 ms and sends one specimen `{ specimen:
'paced', seq }`, on the `resourceId` `alm-<scenarioKey>` unless a cell names a stream of its own. The cadence is set by
CI evidence (main run 40875760473, `ws`): the lead send's admission took 244 ms there and a loop of five sends 305 ms,
so a 500 ms cadence let the loop straddle the second opportunity. Send 0 stages on the idle lane and the sender observes
it `transport-accepted` within half the cadence, before any other send stages: the idle lane's opportunity runs on the
session engine's next pass, which a send staged 10 ms later can precede, and a stage that held send 0 until the lane's
first boundary would miss that budget, so the observation proves the idle lane admits at once. A `loop` with
`intervalMs: 10` then sends 1 to its count; iteration `n` (`{loop.iteration}`, from 1) names the handle of send `n` and
carries `seq` `n` as a number, since a loop writes a string that is only that placeholder as the iteration's number.
Every send after the lead states a `ttlMs` one cadence past the opportunity that carries it, since the live channel's
own 1 000 ms would expire it before its first; send 0 keeps the live channel's own lifetime in every cell, so a cell's
short `ttlMs` never races the lead's admission or arrival.

`paced-latest` (one value retained, a drain of 8 messages) sends 1 to 5: sends 1 to 4 end `superseded` with `attempts`
0, each displaced by the next before the lane's next opportunity, which admits send 5; the receiver holds seq 0, then
seq 5, and no third arrival within 4 s. `paced-newest-n` (three retained, a drain of 2) sends 1 to 4: send 4 is still
`staged` when the sender observes it, send 1 ends `superseded`, the second opportunity admits sends 2 and 3 and the
third send 4; the receiver holds seq 0, then seq 2 and 3, then seq 4, and no fifth arrival within 4 s. `paced-expiry`
(one retained, a drain of 8) sends 1 with a 100 ms `ttlMs`: send 1 ends `expired` with `failure.kind: 'expired'` and
`attempts` 0; the receiver holds one arrival and none within the next 4 s.

`paced-capacity` closes the sender and reconnects it with `rallar.almPublicationLimits` `{ maxStreams: 64,
maxStagedValues: 2, maxStagedBytes: 4194304 }` (the stage's constants but the value count) and sends 1 to 3 each on a
stream of its own (`alm-paced-capacity-{loop.iteration}`): send 3 ends `rejected` with `failure.kind: 'refused'`,
`failure.reason: 'capacity'`, `failure.limit: 'staged-values'` and `attempts` 0, and the next opportunity admits sends 1
and 2. The sender then holds one cadence, so the restoring close never drops a frame its socket took, and reconnects
without the field; its receiver's first count also owns one RTC readiness budget. `paced-cancel` (two retained, a drain
of 8) sends 1 and 2 on one stream and cancels send 1 with `messages.cancel` before the next opportunity: send 1 ends
`cancelled` with `attempts` 0, and the receiver holds seq 0, then seq 2, and no third arrival.

`paced-fairness` (two retained, a drain of 1 message) sends 1 and 2 on the lead's stream and send 3 on
`alm-paced-fairness-b`, as single sends: a stream an opportunity served goes to the end of
the turns, so the receiver holds seq 1, then seq 3, then seq 2, where a selection that always started at the first stream
would deliver seq 2 before seq 3. `paced-isolation-resources` (one retained, a drain of 8) sends 1 and 2 on two
resources of the one channel (`alm-paced-isolation-resources-{loop.iteration}`): neither displaces the other, both end
`transport-accepted`, and the receiver holds seq 0, then seq 1 and 2, and no fourth arrival.

`paced-isolation-lists` (three agents; one retained, a drain of 8) proves a fixed list is part of the stream. The
receiver appoints itself the room's director and the sender waits until its own snapshot reads the director active, so
`recipientPeers: ['receiver']` names the leader among the two sessions of other principals (and `recipient-b` the one
beside it). Send 0 lists the receiver; send 1 lists the receiver and send 2, on the same resource, lists `recipient-b`,
so had the lists shared a stream send 2 would have displaced send 1: both end `transport-accepted`, the receiver holds
seq 0, then seq 1, and no third arrival, and `recipient-b` holds seq 2 alone. The receiver resigns after its window.

The cells prove the stage's selection, not delivered history: values of one stream share the latest-wins key, so two
values admitted at one opportunity may still be conflated at carrier admission or on receipt under backpressure; the
drain budget bounds the work per opportunity, it does not promise delivered history, and `paced-newest-n` reads its
sends 2 and 3 on an unloaded carrier. Each receiver count spans the sender's send budget, the opportunity that carries
the count's last arrival, and one cadence more. The receiver orders its arrivals by reading, right after an arrival
count, that the later specimen is still absent: a `wait` with `absent: true` whose `timeoutFrom` is the arrival it
awaited right before (`{resultCache.<arrived-seq-n>.value.event.atEpochMs}`) and whose `timeoutMs` is half the cadence
(D481's bounded window). A window of one cadence opened at the read's start went red on every cell and carrier of the
local lane, since it spans the next opportunity's arrival; a receiver that reads late checks the window against its
history at once, so it has until that arrival to resolve its count. The observation names no replacement message id,
since the delivery lifecycle keeps none; each `superseded` observation's `reason` instead contains the stage's own
detail (`displaced it before its opportunity`), which a supersedence at carrier admission does not carry.

Hosted manifest 18 carries every two-agent paced cell (D481). A cell whose sender closes reconnects it, so
`paced-capacity` runs with the `capacity` blocks, after every other cell. Manifest 22 withholds `paced-isolation-lists`
until a hosted run proves the paced send shape on three agents. The cells live in
`conformance/alm/scenarios/publication/`.

The addressed family runs on two agents, in the full scope, as its own Playwright test per carrier (R-S3c-ii-2,
R-S3c-ii-5); each scenario declares it as its `laneFamily`. The lane proves the addressee's receipt, not the addressing:
on two agents a room send yields the same receipt, so the addressing is pinned by unit tests. `ws-unicast-receipt` (a
historical id: it runs over every carrier: the sender sends a `command` to `toPeer: 'receiver'`) and observes
`acknowledged` under the `receiver` mode with one expected and one confirmed recipient; its recipe metadata
`almReceiptRoles` pins the receipt to the `receiver` role, which the identity assessment joins to the receiver's session
after the run. `unicast-fallback` (`rtc-with-ws-fallback`) drops the sender's own RTC frames of the unicast until the
third `not-ready` attempt hands it to WS; the sender reads `attemptCarriers` containing `rtc` and `ws` and
`carrierFallback` `{ from: 'rtc', to: 'ws', reason: 'not-ready' }`, and the receiver receives the copy and reads its
`admission-outcome` `committed`/`admitted` on carrier `ws`. `server-command` (`ws` and `rtc-with-ws-fallback`, the carriers the
matrix names) sends a `command` to `toPeer: 'server'` and observes `acknowledged` on the server's own ACK, while the
receiver proves for the whole window that nothing reaches it; over `rtc-with-ws-fallback`, where the browser routes the
send to WS at once, the sender also reads its one attempt, over `ws`, and no `carrierFallback`, and that carrier's cell
is withheld from the hosted manifests. `server-command-refused-at-call` (`rtc`, the carrier the matrix names; full
scope only, and withheld from the hosted manifests) sends a `command` to `toPeer: 'server'` with `observe:
'call-refused'`: the product's typed send refuses it at the call (C9), and the sender asserts the returned refusal holds
one issue, at the cell's `path` with its `code` (`$.peerId`, `unsupported`). Its receiver runs no body: a send to the
server reaches no room member however it ends, so no window there could fail. `capacity` runs over every carrier: the sender closes, reconnects with `rallar.almVolatileLimits` `{
maxAdmissions: 1000, maxBytes: 36000 }`, waits 31 s for reconnect publications to begin, then polls the session
ledger every 500 ms for at most 30 s until its occupied bytes are at most 8 KB. It then sends two ≈13.4 KB messages (a 12 000-byte filler) that are
admitted and acknowledged, and a third that ends `rejected` with `failure: { kind: 'refused', reason: 'capacity' }` and
`attempts` 0, so no fallback; then it closes and reconnects without the field, restoring the constants. The close keeps
the membership, and the reconnect joins the room again, so the lowered session counts the platform's own state sync it
admits inbound (about 26 KB in 6 entries in the local lane, larger in a long-lived hosted room) for at most 30 s; the 31
s wait alone cannot establish headroom because state can arrive after reconnect completion. The bounded ledger
check accounts for those late admissions and fails setup if headroom never becomes available. The limit is three fillers, so the two counted sends
alone refuse the third, and the second keeps at least 9 180 bytes of headroom. Its receiver's window adds one readiness
budget, the 31 s initial window and the 30 s headroom bound, since the sender reconnects and waits before it sends. In manifest 18 the three `capacity`
blocks run after every other block. Two more cells of the family prove the age limit over every carrier and the track limit over `ws` and
`rtc-with-ws-fallback`, and
manifest 18 withholds both, so it stays as recorded. `capacity-age` keeps the sender's connection and constants and
sends one message with `ttlMs` `AL_VOLATILE_SESSION_MAX_AGE_MS + 1_000` (301 000): it ends `rejected` with `failure: {
kind: 'refused', reason: 'capacity', limit: 'age' }` and `attempts` 0, and the receiver proves for the whole window that
nothing reaches it. `capacity-tracks` fills the track bound with ordered world broadcasts: an ordered room send is minted on the
durable lane (D529) and a peer send carries no ordering, so a world broadcast is the one browser send the outbound
volatile track bound judges, and an RTC page sends none, so the cell runs over `ws` and `rtc-with-ws-fallback` only. It
closes, reconnects with `rallar.almVolatileLimits` naming the four production limits but `maxTracks: 2` and sends three
at-least-once world broadcasts on `app.alm-conformance.world` with `ack: 'none'` (a world broadcast names no logical
recipient to acknowledge it), each `seq` 1 on an ordering key of its own (`alm-<carrier>-capacity-tracks-<index>`), so
each would open one track: the third ends `rejected` with
`limit: 'tracks'` and `attempts` 0; right after the refusal, while both sends still hold their tracks, it reads `stats`
and asserts `rallar.alm.usage.tracks` 2, `rallar.alm.limits.maxTracks` 2 and `rallar.alm.overloaded` false (a ledger
reading at a bound, as `own-share-under-inbound` reads its pools); the first two end `transport-accepted`; then it
reconnects without the field. A received message never opens a counted track, so it needs no wait for the rejoin's
state sync. Its receiver listens on the room's topic, so it runs no command of its own: it completes the room the
sender's connect waits for. The three cells live in
`conformance/alm/scenarios/volatile-bound/`, beside `ordered-track-rate` below.

`ordered-track-rate` (`full` only, withheld from the hosted manifests) proves the browser's ordered track rate (R1) at
the shipped figures, 2 sends a second with a burst of 2, over `ws`, `rtc` and `rtc-with-ws-fallback`, the carriers of
the matrix row `ordered-track-past-its-rate`. A lane page keeps its session from cell to cell, so the sender's prologue
closes and connects without `rallar.almOrderedTrackRate`. The sender offers three ordered room sends on one key at once,
in one `parallel` command, each without a `seq`: the third ends `rejected` with `failure: { kind: 'refused', reason:
'capacity', limit: 'ordered-track-rate' }` and no carrier attempt. After a 600 ms pause, one refill at the shipped
figures and a margin, a fourth send is admitted at the sequence the refused one would have taken. The receiver reads
exactly three copies, at sequences 1, 2 and 3 in arrival order, and omits nothing; the two sends of the burst mint in
commit order, so no fact orders them by their call. On every carrier the hop after the sender can admit sequence 2
before 1 and ask for 1, so the sender allows a gap NACK that asks for sequences 1 and 2 alone, if it admits one as
`committed`, dispatches a repair of the cell's type, and both sends end `acknowledged` (D1195). A gap NACK that asks for
any other sequence, rejected or not, asks for a message never sent and fails the cell; so does a request with no repair,
or with one for a message no hop confirmed. The repair's own commit is not claimed: when the original message arrives
first, its ACK has ended the message and the commit is `not-attempted`. The repair's `commit-phases` names no sequence
and not what raised it: that the message asked for arrived is the receiver's claim.

Lane cells whose producers send past the shipped rate on one key by design (`buffered-track-drains`, the fault stream
and range-repair cells, `granted-rtc-ordered-relay`, `relayed-gap-renewal` and the ordered topic-subscription cells)
name `orderedTrackRate: { figure: 'raised' }` in their definition. Their producers' prologue closes and connects with
`rallar.almOrderedTrackRate` at 1 000 sends a second, burst 1 000, a figure no cell's sends reach (ruling 6,
2026-12-02). `ordering-resync` cannot raise it, so its RTC sender pauses 600 ms after seq 1's acknowledgement, before
seq 299 and seq 300 (ruling 7, 2026-12-02).

The same-context family runs, in the full scope, as the `same-context family over <carrier>` Playwright test. Its
scenarios declare a fourth role, `successor`: a second page opened in the sender's own browser context, so it shares
the sender's IndexedDB and the `auth.session` in `localStorage`, under a control agent of its own. That page skips the
login screen, and its recipe connects with `rallar` `{ username: '', password: '', restoreSession: true }`, so it
restores the sender's session rather than signing in afresh. Over the RTC carriers its connect waits for one ready
peer, as the sender's and the receiver's do, since both pages are one session and so one peer. The two pages are never connected at once: the
server keeps one WebSocket per auth session and a second upgrade closes the first with `connection-replaced`, which
ends the first page's connect: it does not reconnect, and the second page sends what the first had admitted
(`full-stack-two-page-session.spec.ts`). These scenarios are about a page that closed, so the lane starts the
receiver, runs the sender's recipe, closes the sender's page from Playwright, and only then runs the successor's
recipe, whose prologue waits out the owner page's last work lease before its connect; no control command closes a page. For `flush-on-hide` the lane
ends the sender's page instead by firing its `freeze` event, waiting 250 ms and crashing it over CDP (`Page.crash`), so
no `pagehide` listener and no later timer of that page runs. No `reset` runs on a successor
page, since it would clear the storage both pages share. Each scenario opens its own successor, which owns the session
for the next one. The Hetzner entries select their scenarios by lane family (`two-agent` and `addressed` for manifest
18, `three-agent` for manifest 22), so neither carries this family: a hosted agent has no second page in its context.

`messages.observe` waits on the in-page message handle; `messages.receipts` reads
its current lifecycle without waiting. The shared states are `submitted`,
`staged` (a live send waiting in its publication stage), `rejected`, `pending-authority`, `accepted`, `queued`,
`transport-accepted`, `acknowledged`, `expired`, `superseded`, `failed`, `cancelled`, and `unobservable`.
Carrier settlements update the handle directly. Observations include
`submitted`, `attempts`, `attemptOutcomes`, `attemptCarriers`, `relayRejection`, `carrierFallback`, `failure`,
`receiptMode`, `confirmedHopPeerIds`, `unconfirmedHopPeerIds`, `expectedRecipientPeerIds`,
`confirmedRecipientPeerIds`, `unconfirmedRecipientPeerIds`, `refusedRecipientPeerIds`,
`outsideAudienceRecipientPeerIds`, `reason`,
`attemptRefusalReasons`, `backpressured`, `enqueued`, and `durabilityDowngrade` (`{ requested, cause }`, present
only on a send its channel downgraded to volatile because storage could not hold it). `attempts` counts every attempt
row, including a carrier admission that never reached the transport: an `unroutable`
leg, or a `refused` leg the fallback carrier took over. `attemptOutcomes` lists
the outcome of every settled row in attempt order. `attemptCarriers` names the carrier of each of
those settled rows, index for index, so a hand-over reads `rtc` rows then a `ws` row. `attemptRefusalReasons` lists
the reason of every `refused` row in attempt order, so a leg refused `congested` and handed to WS names its cause. `receiptMode` is the latest
receipt's mode (`hop`, `subtree` or `receiver`), absent until a receipt
settles. Under `hop` and `subtree` the recipient lists equal the hop lists.
Under `receiver` the recipient lists count the frozen logical audience:
`expectedRecipientPeerIds` is that audience (never the origin), and
`acknowledged` means every one of them confirmed. A granted RTC publication also
lists in `outsideAudienceRecipientPeerIds` the frozen recipients that answered
`not-subscribed`, and in `refusedRecipientPeerIds` those that refused it in
their own word (a terminal NACK such as `expired` or `membership-fenced`): its
expected list is the confirmed, unconfirmed, refused and outside lists together,
and it is `acknowledged` once every expected recipient is confirmed or outside,
one is confirmed and none refused. A WS origin's refused list is always empty. An origin alone in its room is
acknowledged at admission with every recipient list empty; a receipted send to a
list that names nobody in the room is `rejected` (`unauthorized`) instead. The hop lists are then the
local hop view of the origin: `confirmedHopPeerIds` are the next hops whose own
completion ACK arrived, `unconfirmedHopPeerIds` the rest of the next hops the
send went through. A relay in front of a recipient is a confirmed hop while the
recipient is a confirmed recipient. A WS origin names no hop, so both hop lists are
empty there. `relayRejection` is present once a hop refused a retained send with
an admitted `resync-required` NACK: `{ relay: 'peer', peerId }` for an RTC hop or
an addressee, or `{ relay: 'trusted-server' }` for the WS server, which is never
named. The rejection ends the send `rejected` and its receipt with it, so a
multi-recipient receipt keeps the recipient evidence it had at that moment. A send
that tracks no receipt is already `transport-accepted`, which is terminal for it,
when the NACK arrives: it keeps that state, and the rejection lands as evidence
only, in `relayRejection`.

`failure` is present once the send ended `rejected`, `failed` or `expired`, and says why, typed:
`refused` with the carrier's `reason` (`capacity`, a session over its volatile bound, never hands
the send over; `congested`, a carrier at its high watermark with no fallback carrier left), `relay-rejected` with its `rejection`, `admission-failed`, `storage-unavailable` with
its `cause` (`missing`, `open-failed`, `quota`, `closed`, `evicted`,
`transaction-failed`, `checkpoint-lag` or `superseded`: the durable store wrote nothing), `skipped` with its
`reason`, `unroutable` with its `reason`, `attempt-failed` with its `outcome`, `receipt-exhausted`
with its `cause` (`budget`, or `hop-refused` with `refusals`, each `{ peerId, reason }`, every refusal of the
receipt in the order admitted), or `expired`.
`reason` keeps the prose; a receipt-less send refused late keeps `transport-accepted` and no failure.

`carrierFallback` is present once the strategy handed an admitted message to its second carrier (D56):
`{ from, to, reason, atMs, detail }`, with `reason` one of `not-ready`, `not-yet-in-sync-exhausted` and
`receipt-exhausted`. A refusal at admission, such as the volatile bound's `capacity`, is no hand-over, so it
leaves `carrierFallback` absent and `attempts` at 0. A `congested` refusal under `rtc-with-ws-fallback` is a
hand-over at admission, not of an admitted message: it leaves `carrierFallback` absent and a `refused` RTC row before
the WS row.

`backpressured` is true when a carrier
refused admission for its own rate limit or open circuit, never when it simply
had no peer: it counts admission refusals (`rate-limited`, `circuit-open`), not
channel backpressure, which reads as a `congested` refusal or deferral and the
`stats.rallar.congestion` counters; `enqueued` is true once a durable admission put the message in a
carrier queue.
A terminal state ends a wait even when it was not requested; a true timeout
reports the last state. A send waits for admission until the earlier of the
command's timeout and absolute deadline (5,000 ms when it names neither, zero
once the deadline has already passed), independently of the message TTL.

`messages.cancel` stops the owner's remaining attempts for a live handle;
it preserves terminal evidence and cannot recall a submitted frame. Handles
survive transport reconnects. The ledger reads every handle through the browser
session's delivery registry, which alone bounds how long an observation is kept.
The registry applies its bounds only when a later send opens a new delivery, and no
timer evicts anything: that send drops terminal handles whose terminal state is more
than 60 seconds old, then drops the oldest handles beyond 512 entries (terminal ones
first, and a live one ends `unobservable` for its own waiters). A terminal handle
therefore stays readable until the first send after its 60 seconds. Once the
registry drops a handle, including while an observe waits on it, and after a
reload, observe, receipts, and cancel return `unobservable` with no attempts or
hop lists, never an invented failure. The ledger projects handles and performs no
admission-storage polling.

`messages.received` counts inbound messages of a `typeId` (optionally one
`msgId`). It scans the **whole** inbound event log rather than a trailing
window, so a scenario that legitimately produced the same message earlier needs
a distinct `typeId` to say which occurrence it means. A presence claim settles
as soon as `count` is reached; `absent: true` holds the full `windowMs` and then
passes only when fewer than `max(count, 1)` messages arrived. Its result
lists each matched copy's `msgId`, `traceId`, `corrId`, `transport` and, for an
ordered copy, `seq` (its sequence on its sender's track, absent otherwise) as
`received`, in arrival order and uncapped; its `rallar.bb.messages.received`
diagnostic carries only `typeId`, `msgId`, `count`, `observed` and `absent`,
never the copies. A matched copy whose `traceId` is missing or outside the trace
grammar, or whose `seq` is no number, fails the command as an invalid runtime result.

`ascendingBy` names a field of each copy's payload and claims an order: the
field is a finite number in every matched copy and strictly ascends in arrival
order, so a copy out of order, a repeated value and a copy without the field all
fail the claim. The count is judged first; a count that is met with the claim
failed ends `RALLAR_BLACK_BOX_ALM_MESSAGES_NOT_ASCENDING`. The result and the
diagnostic then carry `ascending`, a boolean, and neither is present when no
order was claimed. An absence claim has no order: command validation refuses
`ascendingBy` beside `absent: true`.

`stallMs`, a positive integer of milliseconds, bounds a presence claim by its progress
as well as by its window: the count also fails once `stallMs` passes with no new copy
since the command started or since its latest copy. A new copy is a matching event the
page logged after the newest one the count saw, so a `recent` event history that evicts
older copies does not read as a stall. The result and the `rallar.bb.messages.received`
diagnostic then carry `stall: { stallMs, stalled }`, `stalled` saying whether the stall
window ended the count, and a stalled count's failure message names the window. A count
whose copies keep arriving may then take its whole `windowMs`, so a slow runner lengthens the count without failing it while a stopped sender still fails
it within `stallMs`. An absence claim holds its whole window: command validation refuses
`stallMs` beside `absent: true`.

`ageFrom` names a field of each copy's payload, a top-level field like `ascendingBy` and not a path,
that holds the epoch in milliseconds at which the copy was sent (a paced sender writes it with
`{loop.atEpochMs}`). The result and the diagnostic then carry
`sampleAge: { from, ageMs, unrecordedSamples }`, and neither is present when no age was asked for.
`from` repeats the field. `ageMs` is a bounded histogram on the publication stage's age bounds
(`AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS`, the bounds of `selectionAgeMs`) with one sample per matched
copy: the agent's clock when its event log recorded the copy, less the number the payload holds at
that field. A copy with no finite number there, the unresolved text of a placeholder included, or one
stamped after it arrived has no age the histogram records: it adds one to `unrecordedSamples` and is
never clamped into a bucket, so `ageMs.count + unrecordedSamples` equals `observed`. The reading
claims nothing and fails no count; a recipe that needs every copy aged asserts `unrecordedSamples`
itself. The age is taken across two clocks, the sender's and this agent's, so between machines every
sample also carries their offset unless `clockFrom` is named, and it covers only the copies that
arrived. A `recent` event history that evicted a copy has dropped its sample with it. An absence claim
asks for no copy: command validation refuses `ageFrom` beside `absent: true`.

`clockFrom`, beside `ageFrom`, is the `commandId` of an earlier `clock.offset` of this agent, for stamps
that are on the API's clock (a sender's `loop` writes them with its own `clockFrom`). Its `offsetMs` is
added to each arrival before the age is taken, and `sampleAge` then holds
`clock: { toleranceMs, zeroedSamples, lowestAgeMs }`. `toleranceMs` is this agent's
`uncertaintyMs` and 252 ms, the most a sender's can be. An age below zero by no more than that is one the
offsets cannot tell from 0: it is recorded as 0 and counted in `zeroedSamples`. One further below stays
unrecorded. `lowestAgeMs` is the lowest age before any was recorded as 0, unrecorded ones included, or
`null` when no copy held a number. The command fails with `RALLAR_BLACK_BOX_CLOCK_REFERENCE_UNRESOLVED`
before it waits when no `clock.offset` of that id returned an offset, and command validation refuses
`clockFrom` without `ageFrom`. A `clockFrom` cannot name a `clock.offset` inside a loop: a loop's child runs
under an id of its iteration.

`clock.offset` measures this agent's clock against the API's and takes no field of its own: `timeoutMs`
bounds the whole measurement. It makes eight attempts of at most 1 s each, 100 ms apart, with no session. The
first reads `GET /api/config` for the identity of the API's clock, and so does each after it until one read
succeeds; an attempt that knows the identity asks `GET /api/time`. Each answer bounds the offset by its whole
round trip, and the value is the one of the shortest: `{ reference: 'api-time', offsetMs,
uncertaintyMs, measuredAtEpochMs }`, the last the agent's own clock at the reading. `offsetMs` is the
API's clock less the agent's, so a time of the agent plus `offsetMs` is on the API's clock, within
`uncertaintyMs` either way. An answer whose round trip is over 498 ms, an error answer and an answer of another clock
identity give no reading. With none at all the command fails with
`RALLAR_BLACK_BOX_CLOCK_OFFSET_NOT_MEASURED` and no value, its message naming why. An `http.request` of the same route
could not stand in: no command subtracts one result from another, and one request alone cannot be the
shortest of several.

`fault.inject` schedules a scripted `drop` for the next `remaining` matching
frames on the `ws` or `rtc` carrier; `{ delayMs }` and `not-ready` are `ws` only
(the `rtc` carrier accepts `drop` and `backpressure`), and `not-ready` answers a
matching submission not ready. `backpressure` (either transport carrier)
makes the carrier read its channel at its high watermark when it plans a
matching origination and when it submits a matching frame; each such read
consumes one of `remaining`. Two actions are seeded, so a run repeats on every
machine: `{ loss: { ratio, seed } }` (either transport carrier) drops the share
`ratio`, above 0 and at most 1, of the matching frames, and
`{ jitter: { minDelayMs, maxDelayMs, seed } }` (`ws` only) delays every matching
frame by a whole number of milliseconds within its bounds. Each injected fault
draws from its own sequence, one number per matching frame; `remaining` counts
the frames the fault acted on, so a frame a loss let pass consumes nothing and
leaves no observation. A loss over `rtc` is a drop the channel reports to its
sender, whose owner resubmits the frame 50 ms later; a loss over `ws` is silent.
The matcher reads the
**AL envelope**, not the recipe's own fields: `match.typeId` compares against
`payload.typeId`, `match.msgId` against `id.msgId` — or, for an ACK, NACK or
repair, against the original message id parsed out of the control payload's own
`resource` JSON — and `match.controlType` selects the ACK, NACK or repair type
id. A top-level `typeId` never matches.

A transport `fault.inject` returns `{ faultId, injected, acted }`. `acted` counts
the frames the fault of that `faultId` has acted on so far, by decision: `drop`,
`delay`, `rewrite`, `not-ready` and `backpressure`, each a whole number, zero
when none. It is read after the injection, so the release of a fault
(`remaining: 0`) reads the fault's totals, and a recipe proves its fault acted by
asserting a floor on `resultCache.<release>.value.acted.drop`. The counts live
with the page's connection and add up across every arming of one `faultId`,
while a seeded draw starts again at each arming: a close or a reload starts
the counts again. `acted`
carries no frame and no payload. A storage or product-socket injection returns
`{ faultId, injected }` alone.

On the `rtc` carrier, `action: { rewrite }` writes each matching frame in place of the frame the page signed:
`'strip-proof'` deletes its publication proof, `{ forgeSender: { principal } }` names that principal's one
live session in the page's room snapshot as the frame's sender and that session's registered key id in the
proof, keeping the signature, and `{ forgeUnsignedSender: { principal } }` names that session as the sender and
deletes the proof. The page resolves the principal at injection and fails the command when its snapshot holds no
live session of it, more than one, or, for `forgeSender`, a session with no registered key. A rewrite on any
other carrier is refused.

`messages.subscribe` names a `subscriptionId` (and optionally `connection`) and elects the page's
session to receive the granted topic its connection's message selector names (`access:
'granted'`), keeping the token under that id. It returns `{ subscriptionId, status }` once the
token leaves `pending`, or 250 ms before the command's budget with the status it holds: `active`,
`refused`, `lapsed` or `pending`. The token's handler does nothing; the connect's own subscription
records every delivery, so `messages.received` and message waits stay the evidence of arrival.
An id whose token is still `pending` or `active` refuses a second subscribe; once refused or
lapsed, subscribing it again takes a new token. `messages.unsubscribe` releases the token under
an id and returns its status, `lapsed`; the last token of a topic releases the election on the
server. `messages.subscriptions` returns `{ connectionGenerationId, subscriptions }`: the open
product socket's connection generation, `null` while it is closed, and each held token's
`subscriptionId`, `topicId` and `status` in the order taken. A close releases every token.

`fault.inject` with `carrier: 'product-socket'` names `faultId` and `action` and neither
`match` nor `remaining`. `close` disables the page's WS reconnect and closes its product socket
(code 4000, `black-box-socket-drop`), as a dropped network would; `reopen` enables reconnect and
opens a new authorised socket, which the server stamps with a new connection generation, and
the product re-asserts the page's elections under it. A recipe reopens every socket it closes.
`{ withholdReceived: <text> }` keeps from the page every frame its product socket receives whose JSON text contains
the text, each later copy of the same message included, as if the network had lost them; the server is told
nothing. `receive-all` ends it; a reconnect does not. No withheld frame is handed over afterwards.

`fault.inject` with `carrier: 'storage'` faults the AL-owned IndexedDB
operations instead: `match.owner` is `al-admission` or `al-work`, and
`match.kind`, when present, narrows it to one operation kind (the kinds
`storage.counters` reports). `action: 'fail'` rejects the operation with an
`UnknownError` `DOMException`, `action: 'quota'` rejects a write (`write`,
`work-write`, `work-reserve`, `work-release`, `work-cleanup`) with a
`QuotaExceededError` and lets reads through, and `{ delayMs }` holds the
operation. A rejection's message names its `faultId`
(`Scripted storage quota fault <faultId>`, `Scripted storage fault <faultId>`),
so the `detail` of the storage failure a store reports on
`rallar.browser.alm.storage` reads back to the fault. The decision lands before the operation's own request:
before its transaction opens, before a read inside a read session that is already open, or between a reservation's
finished read and its write, so a fault never leaves half a write. The operation is still counted by `storage.counters`. Replacing
the same `faultId` with `remaining: 0` releases it, and `close` clears every
storage fault with the transport faults.

`storage.counters` reads the AL-owned IndexedDB operation counters as
`{ total, byOwner: { 'al-admission', 'al-work' }, byKind, workProbeCount,
workNonProbeCount, reset }`, and `reset: true` reads and then clears them.
`reset` echoes whether this reading cleared the counters, so the next reading
counts from zero. `workProbeCount` is the durable owners' idle probes —
`byKind['work-page']` plus `byKind['work-probe']` — and `workNonProbeCount` is
every other `al-work` operation. The counters count IndexedDB only; a memory
store never moves them.

A storage window is two readings around the work it measures: a
`storage-window-open` reading with `reset: true`, the scenario's commands, then
a `storage-window` reading without a reset that the assertions read (each
command id carries the scenario and role). `volatile-default` asserts
`byOwner.al-admission` and `workNonProbeCount` equal to 0 on the sender and the
receiver, with the probes reported beside the zero (D55); `durable-opt-in` sends
with `durability: 'local-inbox'` and asserts `byOwner.al-admission` above 0 on
both pages. The receiver's window closes after its arrival and before a trailing absence
window, so its acknowledgement has left before the scenario ends. The scripted storage observer and transport fault
port are attached only when the active connection names an application, so both
`storage.counters` and `fault.inject` refuse a connection without one instead of
reporting zeros.

`storage-unavailable` runs over every carrier and holds a `quota` storage fault on both owners of the sender's page:
`al-admission` writes and every `al-work` write, each under its own fault id. Both ids start with the cell's type id
followed by `.quota-`, which no other cell's ids share. The work owner is held too because a work release that commits
records a recovery point: during the hold no write of the page can read a store healthy. Under the hold the first
send, on the default channel, must fail with `failure.kind: 'storage-unavailable'`, `failure.cause: 'quota'` and
`submitted: false`; the second, with `onStorageUnavailable: 'volatile'`, must be admitted with `enqueued: false` and a
`durabilityDowngrade` of `{ requested: 'local-outbox', cause: 'quota' }`. A wait between them reads a store's
`health` turn `failing` with a `lastFailure` whose detail names one of the cell's fault ids. Both holds are then
released, the third send must be admitted with `enqueued: true`, and a last wait reads a store `healthy` with that
failure still its last. The receiver gets the second and the third payload, each naming its carrier, and never the
first. Two residuals remain. The fault port is page-wide and the rtc and fallback cells share one overlay store, so
the waits are tied to the cell, not to a store: they cannot show which store turned, nor that a store left alone stayed
healthy. And the healthy wait proves only that some store recovered after the release: a release of an earlier cell's
leftover rows can read it healthy, so the third send's own commit is proven by `assert-enqueued-3`, not by the wait.

`durable-takeover` runs over every carrier in the same-context family. The sender's page holds its carrier with the
same native hold as `delivery-reload`, sends one durable original with `ack: 'receiver'` and a `ttlMs` of the
absence window plus 60 s (above one 10 s lease, the 16.6 s recovery bound and a whole successor connect), and proves
it admitted, enqueued, retained and unsubmitted. Over `rtc-with-ws-fallback` it then polls its receipt until a WS
attempt follows the hand-over to WS, so the WS row is committed before the page ends. Its last commands send a
second durable message under the same hold, with the marker `durable-takeover-cancelled`, prove it retained and cancel
it, asserting `cancelled`, then wait at most 750 ms for the page's `message-end-stored` outbound diagnostic of that
message with `endedReason: 'cancelled'` (`cancel-stored-2`, matched by its msgId and reading the cell's history, since
the end can be stored before the wait starts). A cancel whose end is not stored in time fails there, named, rather
than at the receiver's absence wait. The lane then closes that page, a few hundred milliseconds after the wait and
before the cancelled message's 2 s receipt timer (`first-hop-timeout` over WS, `ack-timeout` over RTC) is due, so the
timer row outlives the page and the successor finds the message's end stored. Under the hold the row stays reserved until its lease ends, so a successor's prologue first waits out one
lease and a margin (an absent wait on a topic nothing emits) before it connects: its takeover's first batch then
claims the row rather than finding it leased. The successor connects with the restored session, waits for the one
`recovery` of the store that held the original (`browser-rtc-overlay` over `rtc`, `browser-ws-client` otherwise)
reading `restored`, the store id embedding the session its own connect restored, and asserts that outcome's
`claimed` above 0. The receiver waits for the carrier-tagged original over the sender's connect plus the original's
lifetime. An absence wait on the cancelled marker follows; it also reads arrivals retained before it, and fails
when the successor's restored timer, finding the cancelled send's row gone, charges the attempt and sends the
message again. A last absence window proves no second copy of the scenario's type arrives. A takeover while the owner's lease still
stands, recovered by a later batch at the lease end plus at most 16.6 s, is not run by the lane: that path claims in a
batch that reports nothing, and the server keeps one socket per auth session, so the successor cannot connect before
the owner's page is gone.

`checkpoint-recovery` runs over every carrier as a paired reload, like `delivery-reload`. The sender holds its carrier,
resets the storage counters, sends one `local-checkpoint` original with `ack: 'receiver'` and the same lifetime as the
takeover's, proves it admitted, enqueued, retained and unsubmitted, waits out the checkpoint interval (1 s) and a
margin, and asserts the counters' `byKind.write` above 0: the send path writes nothing, so that write is the
interval's checkpoint. It then reloads; the reload's own `pagehide` flush is best effort and not what the cell proves.
The reloaded page waits out one lease (the checkpoint holds the row reserved), reconnects with the restored session,
reads the old handle `unobservable` and the checkpoint store of the held original `restored` with `claimed` above 0.
The receiver proves the original absent before the reload, receives it once after, and proves no second copy.
`checkpoint-lag` is described with the storage diagnostics. `flush-on-hide` runs over `ws` and `rtc` in the
same-context family: the owner page holds its carrier, sends one `local-checkpoint` original and ends its recipe at
once, inside the interval; the lane fires the page's `freeze` event and crashes it, and the successor restores the
checkpoint store with `claimed` above 0. A headless page is never hidden and CDP `Page.setWebLifecycleState` freezes no
visible page, so the cell drives the event the flush listens for, not a frozen page; that the write is the flush's and
not the interval's rests on the lane ending the page inside the interval. Over `rtc-with-ws-fallback` a held original
moves to the WS lane at no known moment, so the cell does not run there. All three are `full` only and withheld from
the hosted manifests, so manifests 18 and 22 are unchanged.

`agent.reload` asks the control agent to reload its page and resume the run. The
agent records the run id, its agent id and the command ids it already completed
in `localStorage` under `rallar-bb-agent-resume`, replays that record on
re-register, and the coordinator continues from the next command. On the
`spa-local` surface nothing reloads and the command only records the request.

### The `messages.ws` Connect Transport

`rtc.connect` accepts `transport: 'messages.ws'` beside `realtime` and
`messages.rtc`. It subscribes the typed inbound channel over the WebSocket and
opens no RTC lane, which is what lets the `ws` carrier run without a peer. It is
a connect-only transport: `rtc.send` accepts `realtime` and `messages.rtc` only.

### The lane-only `rallar.almVolatileLimits` connect field

`rtc.connect.rallar.almVolatileLimits` names `maxAdmissions` and `maxBytes` and may name `maxAgeMs` and `maxTracks`,
each a positive integer, and nothing else; any other shape fails the connect with
`rallar.almVolatileLimits must name maxAdmissions and maxBytes and may name maxAgeMs and maxTracks, each a positive integer.`
An age or track limit the field leaves out reads its constant (`AL_VOLATILE_SESSION_MAX_AGE_MS`,
`AL_VOLATILE_SESSION_MAX_TRACKS`), so a two-field value lowers the count or byte limit alone. It is validated in
the page only: the recipe schema and the control validator treat `rallar` as a free record, so a malformed value fails
its `rtc.connect` rather than the recipe. It lowers the ALM volatile bound (D74) of the session this connect
initialises: the page holds it and hands the browser session a read port that the session reads once, when it
initialises. It is a harness capability, never a `rallar.connect` option. A facade that is already connected keeps the
bound its session read, and a connect that names the field on a live facade has no effect until its next session, so a
recipe closes the connection before a connect that names the field, and closes and reconnects without it to restore
the constants (`AL_VOLATILE_SESSION_LIMITS`).

### The lane-only `rallar.almPublicationLimits` connect field

`rtc.connect.rallar.almPublicationLimits` names `maxStreams`, `maxStagedValues` and `maxStagedBytes`, each a positive
safe integer, and nothing else. It lowers the publication stage limits (D477) of the session this connect initialises
the way `almVolatileLimits` lowers the volatile bound: the page holds the value and the browser session reads it once,
when it initialises, so a recipe closes the connection before a connect that names the field. A connect that names
none initialises its session with the product defaults (`AL_PUBLICATION_STAGE_LIMITS`: 64 streams, 1 000 values,
4 MiB), so closing and reconnecting without it restores them. Every value must name all three fields; any other shape
fails the connect with each issue `decodeALPublicationStageLimits` names, as `path: message` joined by a space, for
example `$.almPublicationLimits.maxWindowMs: Expected only maxStreams, maxStagedValues and maxStagedBytes.` or
`$.almPublicationLimits.maxStagedBytes: Expected a positive safe integer.`; a value that is not an object fails with
`$.almPublicationLimits: Expected a publication stage limits object.` Like `almVolatileLimits` it is validated in the
page only and is a harness capability, never a `rallar.connect` option. A value it refuses at capacity settles its
handle `rejected` with `failure.reason` `capacity` and `failure.limit` naming the limit, and writes a `refused`
`publication-staging` diagnostic (`runtime-diagnostic-contract.md`).

### The lane-only `rallar.almOrderedTrackRate` connect field

`rtc.connect.rallar.almOrderedTrackRate` names `sendsPerSecond` and `burst`, each a positive safe integer, and nothing
else. It sets the ordered track rate (R1) of the session this connect initialises the way `almPublicationLimits` sets
the publication stage limits: the page holds the value and the browser session reads it once, when it initialises, so
a recipe closes the connection before a connect that names the field. A connect that names none initialises its
session with the shipped figures (`AL_ORDERED_TRACK_RATE_LIMITS`: 2 sends a second, burst 2). Any other shape fails the
connect with each issue `decodeALOrderedTrackRateLimits` names (through the shared `decodePositiveIntegerLimits`), for
example `$.almOrderedTrackRate.burst: Expected a positive safe integer.` or `$.almOrderedTrackRate.window: Expected
only sendsPerSecond and burst.`; a value that is not an object fails with `$.almOrderedTrackRate: Expected an ordered
track rate limits object.` It is validated in the page only and is a harness capability, never a `rallar.connect`
option. A send past the rate settles its handle `rejected` with `failure.reason` `capacity` and `failure.limit`
`ordered-track-rate`.

### The lane-only `rallar.recoveryOwner` connect field

`rtc.connect.rallar.recoveryOwner` is `'record'` or absent; any other value fails the connect. Like
`almVolatileLimits` it is validated in the page only, since the schema and the control validator treat
`rallar` as a free record. `record` declares a recovery owner on the typed channel the connect subscribes
for its `typeId` and `topicId`: the harness's recording owner, which states each invocation as a
`rallar.browser.messages.recovery_owner_invoked` diagnostic carrying the cursor it was handed. The browser
states the same invocation as `recovery-owner-invoked` on `rallar.browser.alm.storage`, which is what the
`ordering-resync` receiver waits for. A connect with a `messageSelector` subscribes the lanes directly and
opens no channel, so it declares no owner; absent, the channel declares none and a message the receiver can
no longer order is dropped, as a product channel does by default.

### The lane-only `rallar.trackBreakListener` connect field

`rtc.connect.rallar.trackBreakListener` is `'record'` or absent; any other value fails the connect. Like
`recoveryOwner` it is validated in the page only. `record` subscribes the page's
`rallar.messages.onOrderingTrackBreak` listener once, whatever the connect subscribes, and states every skip the app
is told of as a `rallar.browser.messages.ordering_track_break` diagnostic whose `data` is the skip itself:
`orderingKey`, `senderId`, `epoch`, `fromSeq`, `throughSeq`, `reason` and `carrier`. The close releases it with the
page's other subscriptions. The lane sets it on each recipient's connect when its input says `trackBreakListener:
'record'`, and a cell waits for a told skip by `payloadFields` on those fields, never by key order. A recipient that
waits for none ends its cell with two absent waits of `timeoutMs` 0 after its closing `stats`, `none-told-on-track`
and `none-told-on-key`: they read the cell's own history for a told skip whose `orderingKey` starts with the cell's
`alm-<carrier>-<scenarioKey>` prefix or is the bare scenario key, and fail the cell on one. Absent, the page listens
for none, and a skip the browser tells reaches no listener of the cell.

### The lane-only `rallar.rejoin` connect field

`rtc.connect.rallar.rejoin` is `'after-suspension'`, `'none'` or absent, which reads as `none`; any other value fails
the connect. Like `recoveryOwner` it is validated in the page only. With `none` a page whose server clock ended its
connection comes back only when something on the page connects, as a send does; a page that only receives stays away.
`after-suspension` starts the product's `startRejoinAfterSuspension` once the connect is in its room, as the games do:
the page connects and joins the connect's `roomId` again through the product, not through a second `rtc.connect`, which
the page refuses. The page's subscriptions, connection name and event log stay as they are. The product tries
at once and then after waits of 0.5 s doubling to 8 s, each at random down to half of that, with at most 30 s for each
attempt. It waits while the page is hidden or offline, and gives up after 15 minutes of trying, or at once on a 401, 403
or 404. The connect's `timeoutMs` does not bound an attempt, as the games
state none. The page's `close` ends it.

The same way back serves the connect itself. When the page was hidden or offline at any time during the connect and the
connect or its room join then fails, the command goes on: the page comes back once it is shown, joins, and the connect
succeeds, within its own command's `timeoutMs`. A connect that fails on a page shown all the time fails as before.

The page states each step as a `rallar.browser.rejoin.*` diagnostic, whose `atEpochMs` is the page's own clock:

- `disconnected`: `reason`, the product's text, and `rejoins`, false for an end the page does not come back from by
  itself (`connection-replaced`).
- `attempt_started`: `attempt`, counted on through every disconnect of the connect, and `connectState`, the page's
  state then. `attempt_failed` has the `attempt`, the `error`, and `roomJoin` where it had come to
  its join.
- `connected`: `connectedBy`, `rejoin` when an attempt found the page idle and connected it, `operation` when something
  else on the page had connected it or was connecting it. The room is not entered yet.
- `connect_interrupted`: the `rtc.connect` itself failed on a page that was hidden or offline meanwhile, with the
  `error`, and `roomJoin` where it had come to its join. The attempts that follow are this connect's.
- `completed`: an `attempt` is connected and in the room, with the last `connectedBy` and its `roomJoin`; absent for a page that was
  resumed without having been disconnected. An `operation` that connects a page after it gave up is followed by no
  `completed`: the product restores the room of a page that an outage disconnected, not of one that was hidden.
- `gave_up`: the last `attempt` and its `error`. Nothing more is attempted.
- `resume_requested`: `window.__blackBoxRallar.resumeConnection()` was called, which a process outside the page can do
  while the page's recipe is running. The page tries at once, with 15 minutes again. The call resolves once it asked,
  and rejects on a page whose connect states no rejoin.

### The lane-only `rallar.roomJoinAttempts` connect field

`rtc.connect.rallar.roomJoinAttempts` is a whole number of at least 1: how often the connect may ask each request
of its room join, admission and presence, while the server answers 503. Every repeat has the first one's request id, so it asks for the result of the same join and
adds none. Any other answer fails the connect at once. Absent, the join is asked once, the product's default. Any other
value fails the connect, in the page only. `rallar.timeoutMs` bounds each ask, and the command's `timeoutMs` all of them.

A connect with a room states its join under `data.roomJoin`, whether the field is set or not: `answered503`,
`askedAgain` and `durationMs`, the time of the whole join with its repeats. It stands in
`rallar.browser.connect.phase_completed` or, for a join that failed, `phase_failed` of the phase `room-join`, and in
`rallar.browser.rejoin.connect_interrupted`. The way back asks as often, and states the join of each attempt in its
`attempt_failed` or `completed`. `computeRoomEntries` adds these up for a run, with the returns.

### The `rallar.messageSelector.access` connect field

`rtc.connect.rallar.messageSelector.access` is `'granted'`, `'members'` or absent, which reads as
`members`; any other value fails the connect. Like the other `rallar` fields it is validated in
the page only. `granted` makes the room channel the page opens on the selector's topic a granted
one: a `messages.send` on that topic opens it so, and `messages.subscribe` elects on it. Every
other channel the page opens is a members one, and a granted selector subscribes no RTC lane: a granted RTC
copy reaches the page only through an election, whose token records it.

### A `fault.inject` that holds one message

A transport `fault.inject` whose `match.msgId` names `{resultCache.<commandId>.<path>}` resolves the token
against an earlier command's result before the fault is armed, as `messages.control` resolves its
identities; the usual case is the `msgId` a `messages.send` returned, which holds that one message across
its retransmissions while every other frame of the type passes. A token no earlier command returned fails
the `fault.inject`.

## RTC Connect Readiness

`rtc.connect.readiness` applies the readiness policy for the selected
transport before the command returns successfully. Its defaults are
`minReadyPeers: 1`, `timeoutMs: 5000`, and `intervalMs: 100`. The command-level
timeout should be longer than the readiness timeout so connection setup does
not consume the readiness budget.

Both `realtime` and `messages.rtc` use the product's canonical `rtc.waitForRoom`
operation. Success requires an accepted layout and an `open` or `partial` room
transport with the requested minimum ready peers. Open global lanes alone do
not establish room readiness.

For `realtime`, the `browser-rallar` runtime used by browser control agents and
`rallar-remote-browser` distributed runs performs an immediate exact-room state
and topology refresh, and no more than one refresh per second while waiting.
Refresh receives cancellation and the remaining readiness deadline; transient
refresh errors are retried and permanent errors fail. Room waits are bounded
by the next refresh opportunity and the same overall readiness deadline.

For `messages.rtc`, the runtime performs one exact-room refresh and then waits
for room readiness. This path does not retry the refresh. Neither path uses
global health as its success criterion. `messages.ws` opens no RTC lane and
normally has no RTC readiness request.

The command or its active `configure` command must therefore resolve either an
exact `roomRef`, or `applicationId` plus `roomId`; omitted `workspaceId`
defaults to `default`. Preflight emits a warning rather than an error when that
identity is not recipe-resolvable because simulated providers and external
runtime configuration can remain valid. `refreshRoom` and `waitForRoom` are
internal runtime bridge operations, not recipe commands or public
command-schema fields.

## RTC Send Boundary And HTTP Result Evidence

`rtc.send` has no `expect` field on the control path: the command schema and
`validateRallarBlackBoxTestCommand` reject it, because no agent runtime ever
evaluates it and a control-dispatched recipe carrying it would validate green
while asserting nothing. The `RallarBlackBoxTestRtcSendCommand.expect`
TypeScript field exists only for the in-process black-box-runner adapter,
which calls `runtime.run` directly and records runner-side expectations.
Distributed delivery expectations belong in `wait` and `assert` commands.

A typed `messages.rtc` send fails its `rtc.send` on a handle that ends `rejected`, `failed`, `expired`, `cancelled`
or `superseded`. `observe: 'rejected'` reverses that for a send a recipe expects to be refused: a rejected handle is
the command's value, its `message` carrying the handle's `failure` and `attempts`, and any other end of the send
fails the command with `RALLAR_BB_RTC_SEND_NOT_REJECTED`. The command schema, the control validator and the page
read `observe` through one decoder, and `rejected` is its only value. The field is carrier-neutral, read whatever the
`transport`: a `realtime` send ends in a lane result, never a rejected handle, so `observe: 'rejected'` always fails it.

A `{resultCache.<commandId>.<path>}` token in an `http.request` body stands for the string or
number an earlier command returned, as in a wait's `contains`; a token naming none fails the
command before the request leaves.

`http.request` results record `url`, `status`, `statusText`, `ok`, the full
response header record, and the decoded body. Every recorded result value,
failure detail, and the mirrored `rallar.bb.http.response` event passes the
runtime redaction pipeline, so sensitive header and body names (authorization,
cookie, token, ticket, and the other default key substrings) appear as
`<redacted>` in results, events, failures, and artifacts. Header evidence is
therefore assertable from recorded results without extra capture options.

## Wait Absence

`wait` with `absent: true` asserts non-delivery: the agent holds the full wait
window (`timeoutMs`/`deadlineEpochMs`, default 5000 ms — an absence claim is
only as strong as the time spent listening), then scans the whole event
buffer once. Any matching event — buffered before the wait started or arriving
during the window — fails the command with
`RALLAR_BLACK_BOX_WAIT_ABSENCE_VIOLATED` and the offending redacted event in
the result value and error details; an empty scan succeeds with
`matched: false, absent: true`. Past events match by design, exactly like
positive waits. `absent` accepts only `true`; schema and control validation
reject other values. Semantics mirror the black-box-runner's `expect.absent`
waits. Pair every absence wait with a same-scope positive control delivery so
a broken transport cannot masquerade as proven absence. Evaluation lives in
`wait/wait-for-event.ts`; match semantics live in `wait/wait-event-match.ts`.

## Recipe Barrier

`barrier` stops an agent until every participant of the started distributed run has reached the same
`barrierId`. The agent records `rallar.bb.barrier.arrived` (`barrierId`, `timeoutMs`, `participants`),
which its control client forwards like any event, and completes on the control server's
`rallar.bb.barrier.resolved`. Absent `participants`, every agent the run started takes part; present,
the role names resolve through the run's start links. The server opens the window at the first
arrival and decides once: `released`, or `failed` with `timed-out`, `participant-failed` (a missing
participant's run already failed), `not-a-participant`, `conflicting-arrival` (another `timeoutMs` or
participant set), `unknown-participant-role` or `no-distributed-run`, naming the arrived and missing
agents. A late participant hears the recorded verdict; a late outsider, or a late arrival naming
another `timeoutMs` or participant set, fails alone with `not-a-participant` or `conflicting-arrival`
while the recorded verdict stands for the participants. The agent waits `timeoutMs` plus a 10 s grace
and fails `RALLAR_BLACK_BOX_BARRIER_TIMEOUT` (naming the barrier, the window and the grace) only when no
resolution came; a failed resolution is `RALLAR_BLACK_BOX_BARRIER_FAILED`. When the recipe deadline
ends the wait first, the barrier fails `RALLAR_BLACK_BOX_RECIPE_TIMEOUT` with the deadline, and a
cancelled recipe leaves it `cancelled`. A barrier id is single-use per control run
(`RALLAR_BLACK_BOX_BARRIER_REUSED` on the same page). Barrier state is in-memory on the control server:
a restart forgets open barriers. Outside a control agent nothing resolves the barrier.

To coordinate teardown, end each participant's recipe with the same barrier and set
`runOnFailure: true` on that command. A failing agent skips the remaining regular commands
under fail-fast and arrives before automatic failure cleanup. Its first failure remains the
recipe error even if the barrier times out. The barrier result appears after the failed result.
The enclosing deadline still bounds the wait and explicit cancellation still stops it.
Use this on a final top-level command in a single uninterrupted recipe execution. Standalone
barriers and barriers nested in loops, parallel groups or child recipes cannot declare
`runOnFailure: true`. Coordination cannot defer explicit closes, cleanup of nested recipes
or failures in earlier execution segments.
The arrival includes `terminal: true`. The controller uses this to fail a prerequisite barrier
with `participant-failed` when a required participant has already reached teardown under the
same distributed start command. This also applies when the prerequisite opens later. The
participant still counts toward the terminal barrier. Ordinary and terminal arrivals for the
same barrier id disagree. Use a controller that understands terminal arrivals with these recipes.

Triage. Barrier state is keyed by control run and barrier id, not by distributed run: a second
distributed run reusing a control run id (an operator `--control-run-id` override, or a re-dispatch
with an explicit run id) hears the first run's recorded verdicts for the same generated ids, so give
every distributed run its own control run id; the hosted workflows already do (`gh-<run>-<attempt>`,
`main-<run>-<attempt>-<manifest>`). One role's failure cascades: every other role then fails the next
`<scenario>-start` barrier with `participant-failed`, so a combined run shows one root failure and a
barrier failure per other role. The cause is the earliest failed command that is not a `barrier`.
The fleet report files every `RALLAR_BLACK_BOX_*` code, barrier failures included, under `readiness`
(its guidance matches `ack` before `barrier`, and each code contains "bl**ack**"), so read a barrier
failure's `error.details.reason`, not the fleet category.

## Assert Operators

`assert` evaluates a dot-path `source` over the runtime evidence roots
(`state`, `config`, `lastResult`, `events`, `messages`, `diagnostics`,
`reports`, `recent*`, `stats`, `failures`, `resultCache.<commandId>`).
Operators:

- `equals` / `notEquals` / `contains` / `exists` — historical semantics kept:
  `notEquals` passes when the path is missing, and `gte` / `lte` accept only
  values that are already numbers.
- `equals` names an expected value or a comparison source, never both and
  never neither. With `expected` it compares the path with that value. With
  `comparisonSource` it compares two evidence paths and passes only when both
  paths exist and hold the same JSON value, so a missing path on either side
  fails; the result value then carries `actual`, `comparisonActual`, `exists`
  and `comparisonExists`.
- `gte` names an expected number or a comparison source, never both. With
  `comparisonSource` it passes only when both paths exist, both hold numbers,
  and the source's number is at or after the compared one; a non-number on
  either side fails without coercion. Only `equals`, `gte` and
  `sameUniqueStringSet` take a `comparisonSource`; `sameUniqueStringSet`
  always takes one.
- `gt` / `lt` / `between` — runner-comparator parity: values and bounds are
  coerced with `Number(...)` and must be finite; `between` takes an inclusive
  `[low, high]` pair and fails on a malformed pair.
- `length` — exact length of an array or string; anything else fails.
- `matches` — regular-expression source tested against a string value, or
  against every member of a non-empty array of strings; any other value or an
  invalid pattern fails the assert instead of throwing.
- `matchesShape` — `json-compare` `compatible` mode: the expected shape is a
  subset the actual value must satisfy with equal values; extra object keys
  and extra array elements in the actual value are allowed.
- `matchesShapeComplete` — `compatible-complete` mode: like `matchesShape`
  but arrays must be complete, so an unexpected array element fails. Extra
  object keys are still allowed in both shape modes.

Failing asserts fail the command with `RALLAR_BLACK_BOX_ASSERT_FAILED`; the
result value and error details carry the redacted `expected`/`actual`
evidence. Evaluation lives in `assert/assert-value-operators.ts`.

## Loop Until Polling

`loop` with `until: 'first-success'` is the distributed twin of the runner's
`http.poll-until`: every attempt runs the child commands in order and stops
the attempt at its first failing child; the loop exits successfully on the
first attempt in which every child succeeds. Between failed attempts the
agent sleeps `intervalMs x backoffMultiplier^n` (optional `backoffMultiplier`
of at least 1, default 1, flat). Exhausting `count`, `durationMs`, or the
command deadline fails with `RALLAR_BLACK_BOX_LOOP_UNTIL_EXHAUSTED` carrying
the attempt count and the last failing (redacted) child result.
`continueOnFailure` contradicts until mode and is rejected at every
boundary; `backoffMultiplier` without `until` is rejected too. Pacing
iteration entries record the backoff-aware schedule, so drift/jitter
observability stays valid; configured thresholds still evaluate on success.
Orchestration lives in `loop/loop-until.ts`.

## Group Assertions

Distributed run manifests may declare a `groupAssertions` block evaluated
coordinator-side by the control server after every dispatched recipe result
completed — invariants over the collected evidence of every targeted agent
(`allMatch`, `noneMatch`, `countMatching`, `allEqual`, `allEqualWithin`).
Typed sources are `{ recipeId, commandId, path }`; predicates reuse
`assert/assert-value-operators.ts`, so the agent and coordinator vocabularies
cannot drift. Contract, participation rules, and failure codes live in
`distributed-run-contract.md`; evaluation lives in
`distributed/group-assertions-evaluation.ts` with the schema branch in
`distributed/rallar-black-box-group-assertions-schema.ts`.

### Comparison Vocabulary Boundary

Three comparison vocabularies exist deliberately, and a fourth is prohibited:

- `isSameJsonValue` (`wait/wait-event-match.ts`) — `JSON.stringify` equality;
  the agent-side match primitive behind `wait` matching and the historical
  `equals` / `notEquals` / `contains` assert operators.
- `json-compare` (`CompareJson`) — structural shape modes behind
  `matchesShape` (`compatible`) and `matchesShapeComplete`
  (`compatible-complete`); its `exact` mode matches arrays
  order-insensitively.
- `deepEqualJson` (`distributed/group-assertions-aggregates.ts`) — group
  agreement equality for `allEqual`: object-key-order insensitive,
  array-order sensitive. Explicitly not `isSameJsonValue` (which is
  key-order sensitive via serialization) and not `json-compare` `exact`
  (which is array-order insensitive).

Pick the vocabulary by claim: event matching -> `isSameJsonValue`; shape
containment -> `json-compare` modes; cross-agent agreement ->
`deepEqualJson`. The assertion-outcome parity and group-assertion
conformance suites pin these semantics.

## Validation

Use `validateJsonSchema(schema, value)` from `schema/json-schema-validation.ts`
for lightweight browser-safe validation, and
`formatJsonSchemaValidationErrors(errors)` for operator-facing errors.

`validateRallarBlackBoxTestCommand(value)` from
`control/validate-rallar-black-box-test-command.ts` is the control-path
admission check that the control server, the browser control agent and the
remote-browser adapter share. It reports every issue it finds as `messages`,
and as one line each in `error`, with nested issues prefixed by the path of the
recipe or composite child that holds them; route-ID issues are also returned as
structured `issues`. Missing required fields are reported from the command field
definition, except where a field's own rule words the absence more precisely.
Per-family field rules live beside it in `control/`, and the ALM command rules
in `alm/validate-alm-control-command.ts`. The control path does not admit
`crdt.*` commands.

Recipe format validation is strict: the recipe schema, the control-command
validator and local runtime execution all reject a recipe, including a nested
or inline one, whose `schemaVersion` is missing or is not `1`. There is no
compatibility decision, warning, or conversion for unversioned recipes.

Current automated coverage validates:

- every capability example
- app-local SPA recipe examples
- local recipe fixtures
- composite fixture authoring for `loop`, `parallel`, `wait`, and `assert`
- Manual Rallar recipe snippets
- Flow Builder SPA recipe exports
- Flow Builder black-box-runner scenario exports
- Run Manager command presets
- every shared-test black-box-runner example recipe
- control-server OpenAPI command examples
- control command envelopes
- distributed-run manifest examples
- distributed-run lifecycle states, domain validation, and rollup behavior
- distributed-run barrier synchronization, timeout, disconnect, cancellation,
  and scheduled-start orchestration
- group-member to control-agent matching and target-policy filtering
- recursive schema-authoring hints for child commands inside `loop`,
  `parallel`, `recipe.load`, and `recipe.run`
- composite result flattening, source recipe paths, parent/child trees,
  failure summaries, and redacted display entries
- runtime diagnostic normalization, wait/assert matching, browser-adapter
  ingestion, and known live WS/RTC console warning bridging
- composite conformance recipes, provider rows, live requirements, and compact
  report artifacts
- the v1 golden compatibility corpus for valid recipes, invalid recipes,
  distributed manifests with inline recipes, and representative AI-generated
  examples
- group-assertion contract validation, rollup integration, and a conformance
  case per aggregate with a deliberately-broken control
- JSON examples in the schema compatibility guide

## Compatibility Rules

Treat schema changes as public command-center contract changes.

- Every `rallar-bb-test` recipe must include `schemaVersion: 1`, including
  nested and inline recipes. Missing or unsupported versions are invalid.
- Author or regenerate explicit v1 input before dispatch; no automatic conversion
  or saved-recipe migration is provided.
- Distributed run manifests should include `schemaVersion: 1`, and inline
  recipes inside manifests must include `schemaVersion: 1`.
- Adding optional fields to an existing command is compatible.
- Tightening a field type is a breaking change unless all shipped recipes and
  examples already satisfy it.
- Adding a new command kind requires:
  - a TypeScript command type in `rallar-black-box-test-contracts.ts`
  - its fields in `schema/rallar-black-box-command-fields.ts`
  - capability metadata
  - a command schema branch
  - control-command validation, or an explicit refusal, in `control/`
  - at least one validating example
  - command-center and runtime tests
- Removing or renaming a command kind is breaking and should require an
  explicit migration note.
- Runner scenario schema changes should preserve the generic HTTP/WS/RTC/ASSERT
  boundary. Do not add Rallar-specific facade operations to the runner core.

CRDT command kinds are browser-agent commands, not runner-core operations.
`crdt.open`, `crdt.apply`, `crdt.read`, `crdt.sync`, `crdt.health`,
`crdt.wait`, `crdt.undo`, `crdt.redo`, `crdt.close`, and `crdt.destroy` delegate to the
browser Rallar CRDT facade through the optional runtime `crdt` surface. Runner
scenarios may reference these as `crdt.*` steps only when the selected provider
can forward them to a browser agent.

Composite command kinds are browser-agent orchestration primitives. `loop` and
`parallel` may contain child commands from the same `rallar-bb-test` vocabulary,
but they must stay transport-neutral and bounded by the exported composite
limits. Runtime execution for `loop` is available for sequential repeated child
commands. Runtime execution for `parallel` is available for bounded concurrent
groups with sequential child commands inside each group.

A `loop` writes its placeholders into every string of a child command before
the child runs: `{loop.index}` (zero-based, counted over every child the loop
has run), `{loop.iteration}` (from 1), `{loop.commandIndex}` (the child's
zero-based position in `commands`), `{loop.elapsedMs}` (milliseconds since the
loop started) and `{loop.atEpochMs}` (the agent's clock in epoch milliseconds).
A string that is exactly one placeholder becomes that number; a placeholder
inside a longer string is written as text. `elapsedMs` and `atEpochMs` come
from one clock read, taken when the child is resolved. A loop that names
`clockFrom`, the `commandId` of an earlier `clock.offset`, writes `atEpochMs` on
the API's clock instead, by adding that command's `offsetMs`; `elapsedMs`, the
pacing and every command's own times stay on the agent's. It runs no child and
fails with `RALLAR_BLACK_BOX_CLOCK_REFERENCE_UNRESOLVED` when no such command
returned an offset. A `wait.timeoutFrom`
reference may be keyed by the first four, not by `{loop.atEpochMs}`.

Schema-authoring views and catalog previews should inspect nested child
commands recursively. A top-level `loop` or `parallel` can still require live
Rallar services when a child command uses `rtc.*`, `ws.*`, or `http.request`.
The same recursive rule applies to inline recipes under `recipe.load` and
`recipe.run`.

`loop` and `parallel` results can be normalized with the exported helpers in
`composite-results.ts`. Callers can turn nested composite output into a stable
flat tree order, chronological timeline, parent/child tree, failure summary,
and redacted display entries without knowing runtime internals. Result paths
start at `$`; source recipe paths map back to command templates such as
`$.groups[0].commands[0]` while runtime paths include loop iterations and
parallel group IDs.

Loop results also include load-oriented observability. `value.pacing` records
requested interval/rate, actual iteration timestamps, elapsed time, drift,
jitter, skipped iterations, and cancelled iterations. `value.sends` records
send counts, success ratio, duration statistics, queued/enqueued/backpressure
counts, dropped/replaced payload counts, per-transport failure counts, and raw
send observations when the adapter can expose them. `loop.thresholds` can fail
the parent command with `RALLAR_BLACK_BOX_LOOP_THRESHOLD_FAILED` when achieved
rate, drift, jitter, send success ratio, or backpressure evidence misses the
configured limits. The `stats` command mirrors the latest loop under
`stats.load` without raw iteration or send observation arrays for SPA and
artifact summaries.

A browser agent's `stats` result also carries its page's session ledger under
`stats.rallar.alm`: `{ usage: { admissions, bytes, oldestAgeMs, tracks },
own: { admissions, bytes }, inbound: { admissions, bytes },
limits: { maxAdmissions, maxBytes, maxAgeMs, maxTracks }, overloaded,
repliesHeld, replyWaitsOpen, publication, ordering, congestionEpisodes, edgeOrder, orderingTracks, deliveredMarkers }`. All but the last two are read at the
command from `rallar.messages.readUsage()` (D180): `usage` holds the totals of the ledger's
two pools, `own` and `inbound` each pool (D189), and `overloaded` says the
smallest next own send would be refused at the count or byte limit.
`publication` is the connect's publication stage report (D480): `{ lanes, streams, staged, stagedBytes,
limits: { maxStreams, maxStagedValues, maxStagedBytes }, counters: { staged, superseded, expired, refused,
cancelled, admitted, deferred }, figures: { selectionAgeMs, selectionToAdmissionMs, drainMessagesPercent,
drainBytesPercent, submittedOpportunities, missedOpportunities, unrecordedSamples } }`. `lanes` counts the lanes the connect has opened, one per live channel route
it staged on (an emptied lane stays open until the stage stops); `streams`, `staged` and `stagedBytes` are what the
stage holds now; `limits` are the session's stage limits, lowered by `rallar.almPublicationLimits`; each counter is cumulative over the
connect, one per value the stage settled that way, with `admitted` the values its opportunities handed to a carrier
and `deferred` the values each opportunity left for a later one, summed over the opportunities. A connect that
staged no live value yet reports zeros with its limits. An `assert` reads it as
`latestStats.rallar.alm.publication.counters.refused`.
`figures` (D651) holds four bounded histograms, each `{ upperBounds, bucketCounts, count, sum, min, max }` with
`min` and `max` null while `count` is 0: `selectionAgeMs` and `selectionToAdmissionMs` on the stage's age bounds and
`drainMessagesPercent` and `drainBytesPercent` on its percent bounds, and three counts. Whenever `unrecordedSamples`
is 0, `selectionAgeMs.count` equals `counters.admitted` and the other three `count` fields equal
`submittedOpportunities`; the stage counts a sample a histogram refuses in `unrecordedSamples`. An `assert` reads one
as `latestStats.rallar.alm.publication.figures.submittedOpportunities`; the paced conformance cells read the equalities
with a `comparisonSource` path. A page answer whose histogram has other bounds, or whose counts disagree with its
buckets, fails the stats command.
`ordering` is `readUsage().ordering`, required: `{ entered, omitted, witnessed, beforeEntry }`, the
`ordering-position` events the connect's inbound admissions stated on either carrier, cumulative over the
connect and counted per event, not per distinct copy.
`congestionEpisodes` is `readUsage().congestionEpisodes`, required: `durationMs`, a bounded histogram on
`AL_CONGESTION_EPISODE_BOUNDS_MS` of how long each message a carrier deferred waited, from its first deferral to the
settlement of the attempt that was not deferred again; `openEpisodes`, the deferred messages no settlement has ended;
and `unrecordedSamples`, the episodes the connect could not measure. It is cumulative over the connect and across both
carriers. A page answer whose histogram has other bounds, or whose counts are not counts, fails the stats command.
`edgeOrder` is `readUsage().edgeOrder`, required: what the page's edge-ordered channels keep at the read — `streams`
(the sender streams it follows, at most 256), `heldMessages` (messages held for their turn, at most 256 a stream),
`evictedStreams` (records of the streams the stream cap pushed out, at most 256), `sendStreams` (the streams it minted
as a sender, at most 256) and `openSends` (its open sends and stated holes, each gone by its send's deadline) — and
three counts cumulative since the page loaded, across its connects: `lateDrops`, `gaps` and `heldDropped`. An `assert`
reads one as `latestStats.rallar.alm.edgeOrder.heldMessages`. A page answer whose block is absent or holds a value that
is not a count fails the stats command.
`orderingTracks` is the page's own, not the facade's: the sum of the latest
`ordering-tracks` count each inbound store stated on the `storage` diagnostics
port since the page's last `close` (D191; 0 before a store opened a track) — the same block reaches
`health`'s `stats`, the `rallar.bb.stats` event and `latestStats`, so an
`assert` reads it as `latestStats.rallar.alm.usage.admissions`. The block is
absent before the page's connect completes, on a runtime that drives no Rallar
page, and in the control client's final report, its browser census stats and the
stats it sends as its socket opens or while no recipe runs, which read no page. A
page answer that is not a whole report fails the `stats` command, naming each bad
field. While a recipe runs, the control client's periodic stats carry the same
page readings, so a run records them over time without a stats loop. There each of the three readings stands alone: one
that fails or gives no answer within 1.5 s is left out, the others are sent, and the failure is published once, until a
reading succeeds, as a `rallar.bb.stats_reading_failed` diagnostic. The next interval reads the page again, but a
reading with three answers outstanding is not asked a fourth time.

Beside it, `stats.rallar.congestion` carries the page's congestion counters,
`{ dropped, deferred, handedOver }` (D186): one count per `congestion` outbound
diagnostic of the page, `drop`, `defer` or `hand-over`, on either carrier and for
either cause. `deferred` counts every message the page held at submission, relay
forwards and controls included, not only its own sends. The counters belong to
the connection: a `close` resets them, and the block is absent while the page is
not connected, in the same places `rallar.alm` is absent. An `assert` reads it as
`latestStats.rallar.congestion.deferred`.

The same block carries the page's RTC hand-off protections, `rateLimited`,
`circuitOpen` and `queuedBytesHighWater`: the first two count the messages of
each hand-off of the page's own sends and controls that the RTC carrier's
per-session rate limiter or open circuit breaker refused (relay forwards and
retransmissions bypass both), from its `rtc-handoff-refusal` outbound
diagnostics; `queuedBytesHighWater` is the most bytes an RTC data channel of the
page held queued (`bufferedAmount`) when a submission read it, from its
`rtc-queued-bytes-high-water` diagnostics. All six counters are counted before
the `almDiagnostics` flag is read, so they hold with the diagnostic stream off,
and a page answer missing any of them fails the `stats` command.

`stats.rallar.rtcPaths`, absent in the same places, says how the page reaches
each RTC peer it knows: `{ sessionId, peers: [{ peerId, connectionState,
candidatePairId, localCandidateType, remoteCandidateType, bytesSent,
bytesReceived }] }`. The candidate types are the browser's own (`host`, `srflx`,
`prflx`, `relay`) and the bytes are those of the selected pair, which start again
from zero on another pair; all of them are absent before a pair is selected. A
page that knows no peer answers an empty list. The block holds no address, port
or server name. It only records, so it fails no `stats` command: where the page's
answer is not whole, fails or takes longer than 1.5 s, the block is left out and a
`rallar.bb.stats_reading_failed` diagnostic says why.

`rtc.stream` is the high-rate RTC traffic primitive. Use it when a recipe wants
to model a realtime stream, such as 100 frames at 20 Hz, without expanding that
stream into hundreds of sequential `rtc.send` commands. A stream command owns
frame scheduling inside the browser agent, sends frames against a fixed
wall-clock cadence, and returns one aggregate result with planned, attempted,
completed, failed, dropped, and backpressured frame counts. It also records
send duration percentiles (`p50Ms`, `p95Ms`, `p99Ms`, and `maxMs`), achieved
schedule/completion Hz, pacing drift, jitter, threshold failures, and sampled
frame observations. Typed RTC sends and frames wait for admission within the earlier
command timeout or absolute deadline; an otherwise unbounded send uses a 5,000 ms
admission budget. Message TTL remains independent. Frame observations report
`queued` from lifecycle state, `enqueued` from durable admission, and
`backpressured` for rate-limited or circuit-open admission, never for no-route: the
stream's backpressure count counts those admission refusals, not channel backpressure.
`queued` and `enqueued` are absent when a frame has no decoded typed-message send result.

`rtc.stream` differs from `loop` plus `rtc.send`: `loop` intentionally awaits
each child command and is best for deterministic command-rate workflows,
retries, and evidence trees. `rtc.stream` schedules frames without waiting for
the previous frame to finish before scheduling the next one, so it is the right
shape for realtime performance baselines. Keep using plain `rtc.send` for
single-message smoke tests, provider parity checks, NACK diagnostics, and flows
where each send should be a distinct command result.

Stream payloads support stream placeholders after normal config/session
placeholders are resolved: `{stream.index}`, `{stream.iteration}`,
`{stream.elapsedMs}`, `{stream.scheduledElapsedMs}`, and
`{stream.commandId}`. Recipes must provide `count` or `durationMs`, and
`intervalMs` or `rateHz`. `maxInFlight` bounds memory and backpressure; frames
above the in-flight limit are recorded as dropped instead of creating unbounded
promises. `rtc.stream.thresholds` can fail the command when delivery,
backpressure, latency, drift, or jitter misses configured limits.

Composite conformance coverage lives in `composite-conformance.ts`. It defines
the representative `loop`, `parallel`, `wait`, `assert`, cancellation, and
negative delivery recipes plus provider rows for deterministic local,
browser-rallar, and remote-browser/control-server execution. The companion
report shape compares expected recipe behavior with observed command results,
diagnostics, redacted failures, provider capability differences, and compact
composite summaries.

`wait` is a browser-agent evidence primitive. It observes current and future
runtime events, messages, diagnostics, stats, reports, and results without
reimplementing Rallar behavior. Match fields are intentionally simple: event
kind, topic, command ID, connection, transport, severity, and payload-path
`equals`, `contains`, or `exists`. Wait results include the matched event after
the standard redaction pipeline. If neither `timeoutMs` nor `deadlineEpochMs`
is supplied, the runtime uses a 5 second default timeout.

Cancellation and deadlines are part of the runtime contract. `recipe.cancel`
requests cancellation through the active runtime abort signal, so waits, loop
interval sleeps, browser HTTP requests, WebSocket open waits, and browser
Rallar RTC/WS calls can stop before their ordinary timeout when supported by
the host API. Failed, cancelled, or timed-out `recipe.run` execution invokes
the optional runtime cleanup hook; the browser adapter uses that hook to close
owned WebSockets, detach listeners, and close the browser Rallar runtime.

Direct duplicate commands still use `commandId` replay for idempotent retries.
Child commands inside a new `recipe.run` are executed with cache bypass, so a
second recipe run with the same child `commandId` values does not inherit stale
results, messages, sockets, or RTC state from a failed or cancelled prior run.

WS/RTC runtime diagnostics should use
`toRallarBlackBoxRuntimeDiagnostic(...)` before they are recorded as
`kind: "diagnostic"` evidence. The payloads always expose
`diagnosticSchemaVersion`, `diagnosticTypeId`, `topic`, `severity`, `message` and
the producing `source`, plus the `transport`, connection/group/peer identifiers
and structured `data`/`error` details a diagnostic concerns. `wait` can match these diagnostics by event fields and payload paths,
and `assert` can read them through `diagnostics` or `recentDiagnostics`.
No application payload enters a page-level diagnostic: the console-warning
bridge sends only a fixed `pattern` token and `source: 'console.warn'` as
`data`. No `ws.send` result carries a copy of the sent payload: over the Rallar
signaling socket it is `{ connection, via, rallar, sendObservation }` and its
`rallar.browser.ws.send_completed` diagnostic omits the payload too; over a raw
browser WebSocket it is `{ connection, sendObservation }`. Message evidence
(`kind: "message"` events and wait results) keeps its payloads as the assertion
surface. The sentinel-payload guard
`packages/tests/shared-test/rallar-browser-runtime/payload-free-diagnostics.test.ts`
proves both halves: the page's diagnostics exclude a sentinel payload, and its
message evidence keeps it.

`assert` is a small browser-agent evidence check. It reads only whitelisted
runtime sources: `state`, `config`, `currentConfig`, `lastResult`, `events`,
`messages`, `diagnostics`, `reports`, `recentEvents`, `recentMessages`,
`recentDiagnostics`, `latestStats`, `stats`, `failures`, and `resultCache`.
Supported operators are the full set documented under "Assert Operators"
above, from the historical `equals` / `notEquals` / `contains` / `exists` /
`gte` / `lte` through the extended `gt` / `lt` / `between` / `length` /
`matches` / `matchesShape` / `matchesShapeComplete`. It is not a JavaScript
evaluator; source strings are dot paths into those read-only roots. Assertion
values and errors pass through normal redaction.

Distributed-run manifests can opt into a control-server barrier:
`"barrier": { "enabled": true, "timeoutMs": 5000 }`. The barrier is not a new
browser-agent command kind; the control server queues ordinary `health`
commands linked with the distributed `barrier` phase and treats their successful
results as `barrier.ready` evidence before auto or scheduled starts proceed.

## Ownership

`rallar-bb-test` owns browser-agent command and recipe schemas.

`black-box-runner` owns scenario schemas for external runner recipes.

`apps/rallar-black-box` should consume these schemas for JSON editors,
preflight validation, catalog badges, and distributed-run authoring. The SPA
should not keep separate command-shape validators except for UI-specific checks.

`apps/rallar-black-box-control-server` should expose the shared command schema
in OpenAPI and validate inbound command payloads before queueing.
