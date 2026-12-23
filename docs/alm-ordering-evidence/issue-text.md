# ALM ordering: evidence for every known shortcoming of hop-ordered streams

Nothing here is built. This issue collects the evidence, so that each repair can be decided on figures and start from a red run.

**Scope.** Hop order: a send that names `orderingKey` (or `seq`). Unordered sends have no such hold, and edge order (`order: 'edge'`) is not counted by the track rate.
**Who meets it today.** From reading: no shipped game sends hop order from a browser. The server does: round transitions, group deltas, activation status, the formation timer, topology promotion (D1129). An application built on the API can meet all of it.
**Build and setting, unless a line says otherwise.** `main` at a5148bdd0, 2026-12-23, real Chromium pages, PostgreSQL, one machine with 4 cores, one sender and one receiver in one room, default limits (the lane's own script lifts the server's track limit; these runs did not), message lifetime 290 s, one send a second. "Told" on the sender's side is the last state of the send's handle at the end of the watch; on the receiver's side it is `rallar.messages.onOrderingTrackBreak`.
**Evidence words.** _Reproduced_: run on a5148bdd0. _Earlier build_: run on the `main` of that morning (632665014) or as recorded in the decision. _Read_: from code or records only.
Counts are small (1 to 12 runs a case). They show that a fault exists and its shape, not how often it happens.

## A. A WebSocket stream stops

### A1. One message that never reaches the server stops the stream (D1173)

- **The app sees:** without a receipt, nothing after the lost message arrives, and neither app is told.
- **Figures, reproduced:** message 3 of 20 dropped at the sending page's carrier, watched 45 s after the last send, 3 runs a row, the same result in all three:

| Carrier  | Receipt    | Arrived                             | Sender told about message 3                                                         | Receiver told |
| -------- | ---------- | ----------------------------------- | ----------------------------------------------------------------------------------- | ------------- |
| ws       | none       | 2 of 20                             | no: `transport-accepted`                                                            | no            |
| ws       | `receiver` | 19 of 20, up to 16.4 to 17.7 s late | `failed`                                                                            | `gave-up`     |
| rtc      | none       | 19 of 20, up to 8.3 to 8.7 s late   | still `queued`                                                                      | `gave-up`     |
| rtc      | `receiver` | 19 of 20, up to 7.7 to 8.9 s late   | still `queued`; in 2 of 3 runs one later message reads `failed` although it arrived | `gave-up`     |
| fallback | none       | 19 of 20, up to 7.9 to 9.3 s late   | no: `transport-accepted`                                                            | `gave-up`     |
| fallback | `receiver` | 19 of 20, up to 7.1 to 9.4 s late   | `failed`                                                                            | `gave-up`     |

Recorded in D1173: 145 sent over 85 s, 2 arrived.

- **Cause:** a browser receiver gives a gap up after 7 to 10.5 s (`packages/shared/alm/inbound/session-conversation/compute-al-session-conversation.ts:273`). The WS server has no such end; it holds the later messages until their lifetime ends.
- **Today:** a stated limit for 1.0, D1173; the guide points to edge order.
- **Repair:** a bound at the server, as designed under D1173: 14 files, 4 of them new. **This writes outside AppInbox** (transport rows). What AppInbox would cost instead: not measured. Not approved.

### A2. An app that numbers its own messages and skips a refused one stops its own stream (not on the limits page as a stop)

- **The app sees:** a message past the track rate is refused at the call, and the app is told. If the app then sends its next number instead of the refused one, every later accepted message is lost over ws, and neither app is told about those. **No outage is needed.**
- **Figures, reproduced, ws, no receipt:** 40 sends at 5 a second with `seq` stated: 17 or 18 accepted, **2 arrived**, 3 runs of 3 (one more running). Three quick sends, then one a second, `seq` stated: 18 of 20 accepted, **3 arrived**, 3 of 3.
  Same burst, other cases: ws with `receiver` receipt 18 of 18 accepted arrived, but up to 9.9 to 11.7 s late and with `gave-up` (3 runs); rtc and fallback 18 of 18 at once, with or without receipt (11 runs so far of 12 planned). Where the page numbers the messages (`orderingKey` only), ws delivered 18 of 18 at once (2 runs so far of 3).
- **Cause:** the refused number was never sent, so the server waits for it as in A1. In the stored track the server stood at 3 and held messages 6 to 20; it asked for 4 to 5 eighteen times. A send that skips numbers states no predecessor on purpose (`packages/shared/alm/outbound/admission/sequencing/to-al-outbound-origin-ordering.ts:91`), so the server keeps its own gap rule.
- **Today:** the API reference says to send the refused message again with the same `seq`. It does not say that going on stops the stream.
- **Repairs:** (a) say it in the API reference and on the limits page: text only, no write. (b) The browser refuses a higher stated `seq` while a refused lower one has not been sent again: browser only, no server write; cost not measured. (c) A1's bound also ends it, with A1's write.

### A3. After an outage the released backlog is refused and the stream stays stuck (D1220)

- **The app sees:** what was sent during the outage and what is sent after it is lost.
- **Figures, reproduced, ws:**

| Case                                              | Receipt    | Arrived in each run                         | Sender told                                                                                          |
| ------------------------------------------------- | ---------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 19 held at the page, then released, nothing after | none       | 1 of 20, 1 of 20 (third run running)        | nothing                                                                                              |
| connection closed 18 s, 39 sent                   | none       | 0, 0, 0 of 39                               | nothing                                                                                              |
| connection closed 18 s, 39 sent                   | `receiver` | 32, 33, 32 of 39, up to 29.6 to 34.8 s late | yes for 6, 6 and 6 of the lost (`failed`, `rejected`); in runs 1 and 3 one more was lost untold (B1) |
| connection closed 2 s, 23 sent                    | none       | 22, 21, 22 of 23                            | nothing                                                                                              |
| connection closed 2 s, 23 sent                    | `receiver` | 23, 23, 21 of 23                            | in run 3 one of the two lost: `rejected`; the other one untold (B1)                                  |

In the 18 s runs the server sent 16 to 19 `overloaded` refusals without a receipt and 49 to 55 with one.

- **Cause:** the page sends its whole backlog at once. The server admits 2 a second with a burst of 4 on a track (`packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts:78`, refused in `compute-ws-queue-box-server-send-admission.ts:204`). The refused ones are then asked for once at most (A4).
- **Proof of the cause, earlier build:** 45 held and released, no receipt: complete in 0 of 10 runs as shipped; 3 of 3 with the track limit lifted to 1000; 5 of 5 with burst 64; 10 of 10 with the asked repair below. Connection closed 18 s, 39 sent, five runs each: shipped 0, 1, 0, 0, 0; asked repair 38, 37, 36, 39, 37; burst 64 37, 38, 38, 38, 38. All 14 still missing in those ten runs are B1 (7) or B2 (7).
- **Today:** a stated limit, D1220. The three repairs were put to the maintainer; none was chosen, and this evidence was asked for instead.
- **Repairs:**

| Repair                                                                               | Size                                  | Database write                   | Against a modified client, 18 offers a second for 20 s (unit simulation; 43 admitted today) |
| ------------------------------------------------------------------------------------ | ------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------- |
| Asked repair: a message the server itself asked for is not charged to the track rate | +98/-15 lines, 5 files, memory only   | none                             | 43; 360 of 360 when it skips numbers on purpose (the asks were supplied by the test)        |
| Burst 64 instead of 4                                                                | one default, tests, two pages of text | none                             | 103                                                                                         |
| Timer (A4) alone: 1 of 3 runs complete                                               | not finished                          | **This writes outside AppInbox** | not measured                                                                                |

Burst 64 covers a backlog of about 31 s at 2 a second; a longer outage meets the fault again.

### A4. The server asks only once for a gap below the first message that arrives out of order

- **The app sees:** nothing itself; it is why A3 does not heal.
- **Figures:** pure-function reproduction, earlier build; the function is unchanged on a5148bdd0. The server stands at 1 and 60, 3, 4, 5, 7 arrive: a repeat timer is set only for 59. The missing 2 and 6 get one ask and no timer.
- **Cause:** `computeALInboundNewlyMissingRanges` (`packages/shared/alm/inbound/gap-renewal/compute-al-inbound-gap-renewal.ts:42`) drops every gap at or below the highest number already held. Carrier: ws; the shared rule also runs in browsers, where the give-up bounds the wait.
- **Today:** described on the limits page (the last-message entry); not ruled by itself.
- **Repair:** set the timer for each number found missing. **This writes outside AppInbox**: more `renew-gap` rows and asks in the inbound transport store, 85 timer rows instead of 5 in one compared pair of runs. AppInbox cost not measured. Alone it does not repair A3: 1 of 3 runs complete.

## B. A single message is lost around a reconnect

### B1. A stored message is dropped when its sender has just left (new; the receipt does not tell)

- **The app sees:** the message sent just before the connection drops never arrives. **With a `receiver` receipt the sender is not told either:** the send still read `transport-accepted` at the end of the watch.
- **Figures, reproduced, with the check logged:** 12 connection cuts over ws. Message 1, sent about when the connection closed: dropped by the check in **8**, never stored by the server in 1, arrived in 3. In all 8 the server had stored it. Three of the 8 asked for a receipt, and none of the three was answered.
- **Cause:** before it hands a stored message on, the server checks again that the sender may send. The sender is no longer in the room, and the check answers "completed" (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-inbound-authority.ts:429`, used in `ws-queue-box-server-inbound-delivery.ts:147` and `:183`), so the row ends with no delivery and no refusal.
- **Carrier:** ws. Not tied to order: an unordered send takes the same path (read, not run).
- **Today:** nothing stated, no pull request.
- **Repairs:** (a) hand on a message whose sender was allowed when it was stored, and keep the check for removed or banned members: a security decision; cost not measured. (b) Answer the sender with a refusal, so that a receipt ends `failed`: cost not measured. Whether either adds a write outside AppInbox is not established.

### B2. A message sent right after the page is back is refused `membership-fenced` (#1255)

- **The app sees:** one of the first messages after a reconnect is lost; without a receipt nothing is told, with one it reads `rejected`, `relay-rejected`.
- **Figures, reproduced:** one such refusal in 7 of the 12 cuts. In #1255: 754 sends refused in 64 runs on `main`, 0 with its fix.
- **Cause:** the page counts itself present from its last view of the room (`packages/shared-web/browser/websocket/compute-browser-ws-room-submission-ineligibility.ts:34`) while the server has already ended its presence (`packages/shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts:380`).
- **Carrier:** ws; the WS leg of fallback goes the same way (read).
- **Today:** #1255 is open and ready (D1176).
- **Repair:** #1255. In the browser; no database write according to its text.

### B3. Messages to a member who is away are not sent later, and the receipt still says acknowledged

- **The app sees:** the returning page misses what was sent while it was away, holds what follows, then gets `gave-up`. **A sender with a `receiver` receipt reads `acknowledged` for the messages that member never got.**
- **Figures, reproduced, ws, `live-only` topic:** receiver away 5 s, 30 sent: 25 arrived in 4 of 4 runs (2 more running), messages 8 to 12 missing, later ones up to 7.8 to 9.8 s late. With a receipt all 30 read `acknowledged`.
- **Cause:** a receipt covers the members present when the message is stored; the away page is not among them. Inferred from the result and the documentation, not traced.
- **Messages the server itself publishes (D1221):** recorded there, not run again: 0 of 6 published during an outage arrived, 2 of 6 while reconnecting, 6 of 6 after. The game recovered within 4.5 s in all 18 runs, because it reads its state again.
- **Today:** the server-published case is a stated limit, D1221. That a receipt says nothing about an absent member should be stated beside it.
- **Repairs:** text; or a stored topic, which was not measured for this case.

### B4. The last message of a stream

- **The app sees:** if the last message is lost, no later one reveals it.
- **Figures, reproduced:** message 8 of 8 dropped, 2 runs a case, receiver told nothing in all 12. The sender: ws and fallback without a receipt nothing (`transport-accepted`), with a receipt `failed`; rtc still `queued` either way.
- **Cause:** a gap is found only when a later number arrives (`compute-al-inbound-gap-renewal.ts:46`).
- **Today:** stated limits, D1160 (lost), and #1273's text (refused by the server for capacity; that case was seen once and not repeated here).
- **Repair:** ask for a receipt, as the pages say. A closing marker from the sender: not designed, not measured.

## C. Order

### C1. Two sends right after each other can arrive reversed (D1217)

- **Figures:** quiet page, 60 pairs a carrier, reproduced: 0 of 180 reversed. In a short trial over ws beside heavy other traffic there were 8 reversed steps, not yet checked pair by pair; the full run is **running**. Recorded in D1217: 22 of 2,700 pairs over rtc, 4 of 900 over fallback, 38 of 352 over ws beside traffic, 3 of 6,760 quiet; 0 when each send waits for the one before to be admitted.
- **Cause:** a send whose storage commit loses three times is set aside and numbered when it is admitted later (`packages/shared/alm/outbound/al-outbound-dispatch-admission.ts:576` and `:734`), so the next send can take the earlier number.
- **Today:** a stated limit, D1217.
- **Repair:** number at the call, or hold the track's next send until the set-aside one is admitted. Browser storage only; cost not measured.

### C2. The backlog after an RTC outage is resent out of order (D1160, D1120)

- **Figures:** recorded, not run again: 12 of 66 delivered in one hosted run; in 8 slowed local runs 170 of 528 delivered in order and 354 told as skipped. It follows machine speed.
- **Today:** a stated limit; the sender work is paused (D1129). #1211 and #1215 are closed, unmerged. Green runs on the production test page do not show that it is gone.

### C3. More than 32 behind

- An older message lost behind more than 32 newer values: fixed in the browser by #1243 (D1174). Its tests are on `main` (command below); I did not run them again for this issue.
- Slow resend on relayed RTC, seen 8 to 55 s after the gap opened, so that the receiver has already given up: a stated limit, paused under D1129. Read only.

## D. Hand-over from RTC to WebSocket (D1146, #1237)

- **The app sees:** the receiver is told `gave-up`, and the WebSocket copy that comes later is not delivered.
- **Figures:** read from hosted `main` runs by another session, not by me. All ten red fallback runs since #1204 (2026-12-20 to 23, development page) are the cell `hand-over-mid-stream`. **Nine show the late hand-over:** copies reached WebSocket 3.9 to 15.6 s after the send, with at least one message given up first (runs 50691621379, 50728250786, 51166496026, 51178838355, 51200677785, 51213086513, 51222034002, 51258010841, 51263181669).
- **The tenth, 51235832324, has no known cause:** message 3's receipt wait ended after 10 s, and no recipient recorded a copy.
- **Since the lane moved to the production page:** 1 of 25 runs red over rtc and 1 of 25 over fallback, the latter a fault of the test. This says nothing about #1237: the cell had not failed there before it either.
- **Cause:** three `not-ready` attempts come before the hand-over (`packages/shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts:12`), and each retry could wait for the sender's running batch.
- **Today:** #1237 is merged and shortens that wait; that it closes every case is not shown. Local runs of the cell on a5148bdd0: **running**.
- **Repair:** decide after those runs.

## E. The rate itself

- **The app sees:** past 2 a second (burst 2) the call is refused at once and says so: `rejected`, `capacity`, `ordered-track-rate`. **With numbers given by the page, no accepted message was lost or reversed.**
- **Figures, reproduced:** 60 sends asked for at 10 a second: 15 accepted and delivered, 45 refused (12 runs). At 5 a second: 26 and 34 (9 runs). Same on ws, rtc and fallback, all within 0.1 s.
- **Cause:** `packages/shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts:15`. Deliberate, and stated.
- **Repair:** none proposed. An app that needs 5 or 10 a second uses edge order. With numbers given by the app, see A2.

## F. Related entries on the limits page, read only

| Entry                                       | Effect                                                         | Status       |
| ------------------------------------------- | -------------------------------------------------------------- | ------------ |
| Newer value replaces an unsent one, ws      | recipients wait 6 to 10.3 s; a short-lived newer value is lost | D1216        |
| The same over rtc                           | wait of 7 to 10.5 s for a message never sent                   | D1179        |
| Receipted send given up after about 8 s     | a later recovery does not bring it; the sender is told         | D1172        |
| Live-only hand-over copy without a position | dropped, nothing repairs it                                    | stated limit |
| A slow server                               | a retained send can expire before it is admitted               | stated limit |
| What a hand-over leaves behind              | a recipient can stall until its hold ends                      | D1119        |

One result has no explanation: 45 held with a `receiver` receipt and the timer repair gave 37 of 66 in one run, although the server's track had finished (earlier build).

## G. What a sender with a `receiver` receipt is told

| Case                                                      | Told?                              |
| --------------------------------------------------------- | ---------------------------------- |
| Refused by the page's own rate (E)                        | yes, at the call                   |
| Lost on the way, ws or fallback (A1, B4)                  | yes, `failed`                      |
| Lost on the way, rtc (A1, B4)                             | not within 45 to 60 s: `queued`    |
| Lost after an outage (A3)                                 | yes, `failed` or `rejected`        |
| `membership-fenced` (B2)                                  | yes, `rejected`                    |
| **Dropped because the sender had left (B1)**              | **no: stays `transport-accepted`** |
| **Recipient away (B3)**                                   | **no: reads `acknowledged`**       |
| Given up by the receiver before a late hand-over copy (D) | not measured                       |
| Reversed (C1)                                             | no; it reads as delivered (D1217)  |

## Severity

| Severity | Item         | Why                                                                     |
| -------- | ------------ | ----------------------------------------------------------------------- |
| High     | A2           | whole stream lost without an outage, untold, and the page does not warn |
| High     | A3 (with A4) | nearly everything lost after a long outage, untold without a receipt    |
| High     | A1           | one loss stops the stream, untold without a receipt                     |
| High     | B1           | one message lost; even a receipt does not tell                          |
| Medium   | B2           | one message at a reconnect; fix ready                                   |
| Medium   | B3           | the receipt can be misread; state must be read again                    |
| Medium   | D, C2        | told to the receiver, not silent; follow machine speed                  |
| Low      | C1           | rare on a quiet page; waiting for admission avoids it                   |
| Low      | B4, C3, E, F | stated, with a way round                                                |

## Proposed order of repair

1. Merge #1255 (B2).
2. Write the warnings for A2 and B3. Text only.
3. B1: choose between handing the message on and refusing it visibly. It is the only loss found here that leaves a receipt open.
4. A3 by the asked repair: no database write, and no fixed outage length. Burst 64 is the smaller change with a ceiling of about 31 s.
5. A2 in the browser, if text is not enough.
6. A1 and A4 last: both write outside AppInbox and need their own decision. Step 4 may make A4 unnecessary for outages; A1 stays.
7. D after the local runs. C1 and C2 when D1129's pause ends.

## Running the reproductions

The browser cases need a small change to one lane cell, which I supply as a patch beside this text. With Node 26, Bun and PostgreSQL, on a5148bdd0 with the patch applied and an empty migrated database in `DATABASE_URL`:

```sh
export RALLAR_BLACK_BOX_ALM_FAMILIES=two-agent RALLAR_BLACK_BOX_ALM_ONLY=buffered-track-drains RALLAR_BLACK_BOX_ALM_CARRIERS=ws
# then one of these before the command:
#   A1  ZZ_MODE=lost ZZ_LOST=3 ZZ_N=20
#   A2  ZZ_MODE=burst ZZ_N=20 ZZ_SEQ=1        or  ZZ_MODE=rate ZZ_N=40 ZZ_GAP=200 ZZ_SEQ=1
#   A3  ZZ_MODE=backlog ZZ_N=20               or  ZZ_MODE=cut ZZ_OUT_S=18 ZZ_N=39
#   B1, B2  ZZ_MODE=cut ZZ_OUT_S=2 ZZ_N=23 ZZ_AUTH_LOG=<file>
#   B3  ZZ_MODE=rate ZZ_N=30 ZZ_GAP=1000 ZZ_AWAY=5
#   B4  ZZ_MODE=lost ZZ_LOST=8 ZZ_N=8
#   C1  ZZ_MODE=pairs ZZ_N=60 ZZ_GAP=1000 ZZ_LOAD=13
#   E   ZZ_MODE=rate ZZ_N=60 ZZ_GAP=100
# a receipt: ZZ_ACK=receiver    red until everything arrives: ZZ_EXPECT=<number accepted>
# The npm script lifts the server's track limit to 1000, which hides A3. Run its command without that setting:
CMD=$(node -p "require('./package.json').scripts['test:rallar:full-stack:postgres:alm']" | sed "s/RALLAR_WS_CAPACITY_LIMITS_JSON=[^ ]*//")
bash -c "$CMD --trace off --workers=1 --retries=0"
```

D runs unpatched: `RALLAR_BLACK_BOX_ALM_FAMILIES=three-agent RALLAR_BLACK_BOX_ALM_ONLY=hand-over-mid-stream RALLAR_BLACK_BOX_ALM_CARRIERS=rtc-with-ws-fallback`.
C3 and A1's pinned limit: `npx vitest run packages/tests/shared/services/ws-queue-box-server-hop-order-loss.test.ts`.
A4: call `computeALInboundNewlyMissingRanges` with the server at 1, for 60, 3, 4, 5, 7 in turn, and expect ranges for 2, 6 and 59; today only 59 comes back.
