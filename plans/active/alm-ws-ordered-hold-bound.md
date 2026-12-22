# ALM ordered WebSocket track: the unbounded hold and the send lost below 32 others

Written 2026-12-22 on `main` at `8da451b`, ordered by D1106 (2026-12-16) and D1159. This is evidence and design. No
product code is written or approved here. Pull request: #1243. The pull request that builds or drops the fixes deletes
this file.

A _hop-ordered track_ is one sender session's messages under one `orderingKey` in one room. The WS server delivers a
track in order and _holds_ a copy that arrives above a missing one. The _origin_ is the browser session that sends.

## 1. The two faults, reproduced

A real origin outbound runtime writes to the real WS server; the test reads what the room's other member receives. Tests:
`ws-queue-box-server-hop-order-loss.test.ts` (memory) and `ws-hop-order-loss.test.ts` (PostgreSQL). All ten fail on
`main`.

| Case                                                                                                          | Should arrive      | Arrives on `main`, both stores |
| ------------------------------------------------------------------------------------------------------------- | ------------------ | ------------------------------ |
| (a1) `chat-3` never arrives, origin keeps sending unreceipted                                                 | 1, 2, 4, 5, ...    | 1, 2                           |
| (a2) the same, origin stops after `chat-5`                                                                    | 1, 2, 4, 5         | 1, 2                           |
| (a3) `chat-7` shows 3 to 6 missing, then only 5 arrives                                                       | 1, 2, 5, 7         | 1, 2                           |
| (b1) `chat-2` and its repairs lost, 33 values of one key follow over 17 s, `chat-2` arrives late              | `chat-2`, in order | 1, 35                          |
| (b2) no frame lost: the socket is closed 17 s, the same sends queue, it opens within `chat-2`'s 30 s lifetime | 1, 2, 35           | 1, 35                          |

- (a) loses messages, it does not only delay them: a held message whose own lifetime ends is never delivered. In one in-memory run `chat-3` was lost, 4 and 5 were held, and the origin sent `chat-6` 34 s later: 1, 2 and 6 were delivered.
- (a) has no bound: in one in-memory run the origin sent 145 messages over 84.8 s and the peer still had 2.
- (b2) needs `chat-35` to be written before `chat-2`, which the test forces. The queued sends retry on separate timers, so
  it also happens by chance: with the socket opened at a random moment `main` lost `chat-2` in 2 of 48 in-memory runs
  with 33 values queued and in 0 of 48 with 10.
- The limits page says the 32 sends "ended or were replaced". A send that ended by its lifetime leaves the origin's
  index and does not count. Replaced sends count, and so do sends whose receipt completed.

## 2. Who is exposed

D1129 holds at `8da451b`: no app, game, example or shared-web internal path sets `orderingKey` or `seq` on a send
(browser builder: `packages/shared-web/browser/messages/browser-rallar-message-sender.ts:740` and `:770`). The test
lanes, one Hetzner manifest and a perf script do open such tracks. **Today neither fault can reach a user.**

Hop order is still a documented 1.0 option of a browser send (`docs/rallar-alm-guide.md:332`,
`docs/rallar-api-reference.md:2685`), at most 2 sends a second for each track.

| Mode, hop-ordered                        | (a)                                                                   | (b)                              |
| ---------------------------------------- | --------------------------------------------------------------------- | -------------------------------- |
| `ws`, no receipt (the lane-send default) | exposed                                                               | exposed with a `supersedenceKey` |
| `ws`, receipted                          | waits until the lost send ends (about 8 s) and the origin sends again | exposed with a `supersedenceKey` |
| `rtc-with-ws-fallback`                   | as `ws`, for sends handed over to WS                                  | as `ws`                          |
| `rtc`                                    | not exposed                                                           | not exposed                      |

Unordered, edge-order, unicast and live sends open no such track.

Two days before this was ordered, D1129 paused the ordered-delivery plan's slice 6, which is this same server path. The
reasons it records: missing messages over a WebSocket are largely hypothetical, the path has no production sender, and
the work "would add a write outside AppInbox". It names a production browser sender of hop order as what would reopen
the paused work. It pauses slices 4 and 5 too, which change the browser's sender of such a track, the code (b)'s fix changes; that part is the analysis session's reading of the ruling, not the maintainer's words. So a fix of either fault reopens a paused path. Against that, D1159 is the later ruling, and there the maintainer did not choose "State both as limits".

## 3. How a browser session already does it

A session that waits for a missing message asks again at about 1 s and 3 s, gives up 7 to 10.5 s after the gap opened,
tells its app a skip with the reason `gave-up`, and refuses the message if it comes later. The WS server runs the same
timers from the same constants (`gapRenewalIntervalsMs`), but its last timer ends the hold only on a track that has
delivered nothing (`al-inbound-gap-renewal.ts:138`). Above a position it asks once more and stops.

## 4. Fault (a): options

**A0. Keep it as a stated limit.** No code. An unreceipted track stays silent for as long as the origin keeps sending: each new message names the one before it, which is held too. It moves again only when the origin sends after every earlier send's lifetime has ended. What was held until then is lost. A `receiver` receipt helps only in part: the sender's app is told about 8 s after the lost send, and the held messages are delivered if the origin sends again before they expire. If it does not, they are lost too (one run: `chat-2` lost, `chat-3` held, next send after 34 s, 1 and 4 delivered), and the recipient's app is never told. Edge order has no such hold.

**A1. The server's last timer ends any gap that an at-least-once message revealed.** The bound is 7 to 10.5 s, the session's own. The track moves on at its
lowest live held copy, through the code that already ends a hold at a track's start. The timer runs again at once until
its whole range is settled; the first trial did not, and (a3) stayed stuck. Two points are open for whoever builds it:

- A gap that a best-effort message revealed has no timer, so the track still waits without bound, and later at-least-once messages do not start one (31 sends, 2 delivered).
- The trial runs the timer again at once after every answer that ended nothing, not only after a commit. A lasting refusal would then loop until the copy expires. The build must keep a delay for those.

A1's price is late messages. With 3 missing and 4 and 5 held, `chat-3` arriving after 12 s, inside its 30 s lifetime:

|         | Delivered                    | Told                               |
| ------- | ---------------------------- | ---------------------------------- |
| `main`  | 1, 2, 3, 4, 5                | nothing                            |
| A1      | 1, 2, 4, 5; `chat-3` refused | nothing                            |
| A1 + T1 | 1, 2, 4, 5; `chat-3` refused | the recipient's app: `gave-up 3-3` |

A late unreceipted send gets the server's report that it dropped it, and the origin's app hears nothing. A receipted one
has normally ended at the origin already, `receipt-exhausted` about 8 s after its send.

**A1 with telling (T1).** The server puts the given-up range on the first copy after it, in a new optional field, and the
recipient's app is told `gave-up` for that range at once. Older builds refuse an unknown field (shown with the unmodified
decoder), so readers ship one release before the server writes it, as D1140 did.

**T2, telling without a new field.** The first copy names the missing message as its predecessor and the recipient runs
its own wait. It tells about 7 s later, and in one case named a message never sent to that recipient. Not recommended.

**A3. The origin passes it.** Once the server's fourth request for a send went unanswered, the origin's next copy states
that it awaits only what lies below that send. No new server write. It leaves (a2) and (a3) stuck, and does nothing for a
client that states no carrier prior.

**A2, not built: a later arrival passes an old gap.** The track's row holds no age for its gap, so it needs a new stored
field, and it also leaves (a2).

|                                 | A0        | A1                                                 | A1 + T1                             | A3                                   |
| ------------------------------- | --------- | -------------------------------------------------- | ----------------------------------- | ------------------------------------ |
| (a1), (a2), (a3)                | fail      | pass, both stores                                  | (a1) and (a2)'s shapes pass, memory | only (a1) passes, memory             |
| Shared source                   | none      | 4 files, +10 -9                                    | T1 adds 10 files, +81 -18           | 1 file, +15 -1                       |
| Added cost per ordinary message | none      | none: 24 statements per held arrival, as on `main` | none                                | one browser read per lower live send |
| Recipient's app is told         | no        | no                                                 | yes                                 | no                                   |
| A live message that is late     | delivered | refused after 7 to 10.5 s                          | refused, and told                   | refused                              |
| Existing tests that change      | none      | 10, which pin today's rule                         | 2 more                              | not run                              |

A1's cost when a hold ends, on PostgreSQL: one transaction of two statements, then the held copies go out in order.

| Held copies                | First delivered after the gap | All delivered after that |
| -------------------------- | ----------------------------- | ------------------------ |
| 14, sent at the legal rate | 8.7 s                         | 0.5 s                    |
| 60, rate limit lifted      | 9.6 s                         | 2.2 s                    |
| 250, rate limit lifted     | 22.9 s                        | 9.1 s                    |

At the legal 2 sends a second about 25 copies can gather before the bound, so the last two rows are stress figures. In
the 250 run the hold ended only after the 22.4 s fill stopped. A likely cause is that each arrival moved the track and the
end's commit had to run again; that was not diagnosed. In the corrected trial a lost commit spends none of the timer's 20
attempts, so the timer cannot run out of them.

What T1 does not do: it stays silent when the first copy after the gap is not addressed to a recipient, or when every
held copy has expired. The server never saw the lost message, so a recipient can be told of one that was not meant for
it. The server must refuse the field on a browser's own frame; the trial did not build that.

### The database write of A1

**This writes outside AppInbox.** It departs from "AppInbox is mandatory for incoming database mutations". A0 and A3
write nothing new.

Write 1, the end of the hold, in the approved transport store `alm-inbound-admission`:

- Rows in `runtime_state_store`: the track's `ordering` row (its position), its `delivered` row (its progress) and the
  `buffered` row of each released copy. Rows in `resource_inbox`: one `release-buffered` work row for each released copy.
  When every held copy has expired, only the `ordering` and `delivered` rows.
- The `renew-gap` timer row in `resource_inbox`, written today, gets a longer expiry: the track's, not the message's.
- Incoming path: a WebSocket message that reveals a gap arms the timer; the timer's work row, claimed by the inbound
  worker, does the write.
- Transaction: the store's own (`PSqlAdmissionWorkBackend.write`). First conditional guard: the written row whose key
  sorts first, updated only at the revision read. That is a released copy's `buffered` row, or the `delivered` row when
  every copy has expired.

Write 2, with T1 only, widens rows written today and adds none:

- The first released copy's `buffered` row holds the range in its existing `missingRanges`, in write 1.
- The forwarded message's row carries the new optional field: `resource_inbox`, type `WS_OUTBOX`, topic
  `AL_OUTBOUND_MESSAGE`. Path: the release hands the copy to the router, which enqueues it. Transaction: a later one, of
  the store `alm-outbound-admission`. First guard: an outbound version row, updated only at the revision read.

What AppInbox would cost instead: measured as a floor. The smallest existing AppInbox command took 10 statements in 8
transactions and about 17 ms (two series, idle database, test worker), and keeps a command row and a result row. A closer figure is D1147's, for the receipt record's `end`, which also writes one state row and one work row: 17 round trips against 7, three transactions against one, about 9 ms more for each on a local database. The end of a hold itself was not built on AppInbox: the store opens its own transaction, so its writes would first need a form that takes AppInbox's.

The same rows are written today when a hold ends at a track's start. That describes the write; it does not approve it.

## 5. Fault (b): options

The origin tells the server what it still awaits by walking down its lower sends. It stops after 32 and then says
"nothing".

**B0. Keep it as a stated limit.** No code. An app avoids it by giving latest-wins values their own `orderingKey`.

**B1. Walk on to the first awaited send.** The limit goes.

**B2. B1, and read a replaced send once.** When a higher send of the same key was already read, a lower one is known to
be replaced, so its own row is enough.

|                                               | B0 (`main`)    | B1              | B2                                             |
| --------------------------------------------- | -------------- | --------------- | ---------------------------------------------- |
| (b1), (b2), memory                            | fail           | pass            | pass                                           |
| Shared source                                 | none           | 2 files, +8 -42 | 2 files, +16 -43                               |
| Reads for one send above 60 values of one key | 125 + 72 queue | 228 + 140 queue | 98 + 10 queue                                  |
| The same send, IndexedDB test double          | 24.5 ms        | 29.9 ms         | 9.6 ms                                         |
| Reads above 250 values, a stress figure       | 125 + 72 queue | 798 + 520 queue | 288 + 10 queue                                 |
| Send on a track with no key                   | 23 + 6 queue   | same            | same                                           |
| Existing tests that change                    | none           | not run         | 4: two pin the limit, two pin the walk's shape |

At the legal rate and the default 30 s lifetime a track has about 60 live sends. A stream of confirmed receipted sends
reads two rows for each lower live send, so past 32 it reads more than `main`; that is from the code. Both options change
only what the browser reads. Neither writes to the server's database or changes the wire.

With A1 as well, (b1) changes meaning: the server gives `chat-2` up at the bound and refuses it when it comes, so its
test must then expect a told skip. (b2) passes with A1 and B2 together, in memory and on PostgreSQL.

## 6. Recommendation

No production app can meet either fault today, and fixing either reopens a path D1129 paused.

- **(b): fix it with B2.** It removes code, writes nothing on the server, needs no rollout, and is faster than `main` on
  the stream that has the fault. (b2) needs no lost frame, only a closed socket.
- **(a): keep it as a stated limit for 1.0, and build A1 with T1 when a production browser first sends hop order**, the
  condition D1129 records. The fix is 14 files, a wire field over two releases and a widened database write, and it
  refuses late messages that `main` delivers. A1 without T1 is small, but it trades a silent wait for a silent loss.
  The cost of waiting: an app that starts using the documented option before then can lose messages without being told.
  The guide should say so beside the option, and point to edge order.

The two are independent.

## 7. The questions, as they will be put

> **(a) One lost message can silently stop an ordered WebSocket stream.** If a message never reaches the server, the
> server holds everything sent after it on that stream. This lasts as long as the sender keeps sending, and each held
> message is lost when its own lifetime ends (30 s by default). Nobody is told. Reproduced in memory and on PostgreSQL.
> No production app sends such a stream today, but it is a documented 1.0 option. What should we do?
>
> - "Keep the limit for 1.0 (Recommended)": No fix now. The guide gets a warning and points to edge order, which does not
>   hold messages this way. The fix is built when a production browser first sends such a stream, the condition D1129
>   records for reopening this work. Until then an app that uses the option can lose messages without being told.
> - "Give up and tell the app": After 7 to 10.5 s the server moves on, as a browser already does, and the receiving app is
>   told which messages were given up. A given-up message that arrives later is refused; today it would be delivered. 14
>   files and a new message field, shipped over two releases. It covers at-least-once messages; best-effort ones need more
>   work. This writes outside AppInbox and departs from "AppInbox is mandatory for incoming database mutations". In the
>   approved store `alm-inbound-admission`, in that store's own transaction, a timer that a WebSocket message started
>   writes the stream's position and progress rows, the row of each held message and one work row for each. The timer's own
>   work row is kept longer than today. In `alm-outbound-admission`, the forwarded message's outbox row carries the new
>   field.
> - "Give up and tell, through AppInbox": The same for the app, but the server's give-up runs as an AppInbox command. Not
>   built or measured for this write. For a similar one (D1147) AppInbox took 17 database round trips instead of 7 and
>   about 9 ms more. It happens once for each give-up. The store's writes must first be changed to run in AppInbox's
>   transaction. Two writes would still be outside AppInbox: the timer's longer-kept row, and the new field on the
>   forwarded message's outbox row.
> - "Give up without telling": As the second option without the new field: 4 files, one release, and the same write
>   outside AppInbox to `alm-inbound-admission` only. Messages are then skipped with nobody told.

> **(b) An older message can be lost behind newer values.** On an ordered WebSocket stream, a message still waiting to be
> sent can be lost once more than 32 newer values that replace each other were sent after it, for example while the
> connection was down for 17 s. It happens when the newest value goes out first after the connection returns: 2 of 48 trial
> runs. Nobody is told. Reproduced in memory and on PostgreSQL. No production app sends such a stream today. What should
> we do?
>
> - "Fix it in the browser (Recommended)": The browser looks past 32 to the first message still waiting. 2 files, less code
>   than today, no server write and no message format change. With 60 values waiting, a send took 9.6 ms instead of 24.5 ms
>   in a test database. It changes the sender code that D1129 paused work on.
> - "Keep the limit": No code. An app avoids it by putting replaceable values on their own stream.

## 8. Checks behind this

**Corrections after the answers (2026-12-22).** The maintainer answered (a) "Keep the limit for 1.0 (Recommended)" and
(b) "Fix it in the browser (Recommended)". B2 then ran in a real browser (two Chromium pages, IndexedDB, the API server
in memory), which corrects three statements above:

- (b2) is not what a real outage does. After 18 s without a socket the browser writes its waiting messages within about
  0.2 s of the reconnect, before the server has the sender back in the room, and they are refused `membership-fenced`.
  Unordered messages are lost the same way, with or without B2 (6 outage runs with B2: `chat-2` arrived in one). Held
  until the sender was back, 1, 2, 35 arrived with B2 and 1, 35 on `main` (one run each).
- "Nobody is told" is wrong for (b): the receiving browser's app is told `gave-up` for the gap. The sender is not told.
- "Nobody is told" holds for (a) only without a receipt; see A0.

With the frames of message 2 dropped on the way, as in (b1), the app got all 35 in order with B2 (4 of 4 runs) and only 1
and 35 on `main`.

- `packages/tests/shared/alm` and `packages/tests/shared/services`: `main` fails only the new cases. A1 fails (b1), (b2)
  and the 10 tests above. B2 fails the (a) cases, the 4 tests above and 3 that timed out while an in-process database
  started; run again, those passed, one of them with a longer limit.
- A receipted `chat-2` lost as in (b2) on `main` is not reported as acknowledged: its receipt lists the recipient as
  outside the audience, `complete: false`.
- Not run: a real browser, a cluster of servers, T1 or B2 alone on PostgreSQL, T1 on (a3).

## 9. Two neighbouring limits, measured with the same tools

**A gap renewal after the first-hop wait ran out** (limits page, R10). It happens. A receipted `chat-2` lost all its
frames for 8.3 s, with `chat-3` held behind it; 12 runs each for `receiver` and `all-logical-recipients`, in memory.

- The sender's app is told `receipt-exhausted` 8.0 s after the send.
- The server's last request came 7.4 to 10.5 s after the send. In 19 of 24 runs that was after the send had ended, and
  none of the 19 was served. The message is missed in all 24.
- The recipient's app is told nothing. `chat-3` waits until the origin sends again, and is then delivered with no notice of `chat-2`. In the 12 runs where the origin stopped, it had not been delivered when the run ended, 12.5 s after the send.
- It depends on the receipt. Without one, the last request was served in all 8 of 12 runs where it came after the link
  healed. `group-leader` was not run.

**Retained admissions that stop being retried** (limits page, R18). It no longer happens at that load, since #885. The
probe's own shape, five publishers at 2 sends a second for 20 s at +5 ms, PostgreSQL, one run at a time:

| Code             | Runs | Sends retained | Stopped, never admitted | Sends handed on   |
| ---------------- | ---- | -------------- | ----------------------- | ----------------- |
| #927             | 3    | 29, 28, 36     | 3, 0, 2                 | 28, 48, 22 of 200 |
| just before #885 | 2    | 24, 11         | 4, 0                    | 25, 41 of 200     |
| #885             | 2    | 0, 0           | 0                       | 200 of 200        |
| `main`           | 4    | 0 in each      | 0                       | 200 of 200        |

- The retries did not give up: the sends ran out of time. A stopped send had used 1 to 3 of its 20 attempts when its 30 s
  lifetime ended, some waiting up to 28 s for a worker that was behind. One ended as not retryable, which was not traced.
  None of them drew a receipt. The retry delays alone add up to about 31 s after ten attempts, so a send that lives 30 s
  can never use 20.
- `main` still does it if overloaded: with the server's per-track rate limit lifted and one track at 10 sends a second,
  107 of 180 and 133 of 184 retained rows were never completed; 27 and 49 of those sends had drawn a receipt, so they were admitted. Only 5 and 1 of the 200 sends were handed on. With the limit in place the same load retained 3, all admitted; the limit refuses most of the rest, and 7 of 200 were handed on.
- One track at 2 sends a second, the rate a browser may send: 3 runs, 40 of 40 delivered, none retained.
