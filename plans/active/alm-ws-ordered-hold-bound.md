# ALM ordered WebSocket track: the unbounded hold and the send lost below 32 others

Written 2026-12-22 on `main` at `8da451b`, ordered by D1106 (2026-12-16) and D1159. This is evidence and design. No
product code is written or approved here. Pull request: #1243. The pull request that builds or drops the fixes deletes
this file.

A _hop-ordered track_ is one sender session's messages under one `orderingKey` in one room. The WS server delivers a
track in order and _holds_ a copy that arrives above a missing one. The _origin_ is the browser session that sends.

## 1. The two faults, reproduced

A real origin outbound runtime writes to the real WS server; the test reads what the room's other member receives. Tests:
`ws-queue-box-server-hop-order-loss.test.ts` (memory) and `ws-hop-order-loss.test.ts` (PostgreSQL). All eight fail on
`main`.

| Case                                                                                                          | Should arrive   | Arrives on `main`, both stores |
| ------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------ |
| (a1) `chat-3` never arrives, origin keeps sending unreceipted                                                 | 1, 2, 4, 5, ... | 1, 2                           |
| (a2) the same, origin stops after `chat-5`                                                                    | 1, 2, 4, 5      | 1, 2                           |
| (b1) `chat-2` and its repairs lost, 33 values of one key follow over 17 s, `chat-2` arrives late              | `chat-2` too    | 1, 35                          |
| (b2) no frame lost: the socket is closed 17 s, the same sends queue, it opens within `chat-2`'s 30 s lifetime | 1, 2, 35        | 1, 35                          |

- (a) has no bound: in one in-memory run the origin sent 145 messages over 84.8 s and the peer still had 2.
- (b2) is new and is the more realistic form of (b). The queued sends retry on separate timers, so `chat-35` may be
  written before `chat-2`. The test fixes that order. With the socket opened at a random moment, `main` lost `chat-2` in
  2 of 24 in-memory runs with 33 values queued and in 0 of 24 with 10 queued.
- The limits page says the 32 sends "ended or were replaced". A send that ended by its lifetime leaves the origin's
  index and does not count. Replaced sends count, and so do sends whose receipt completed.

## 2. Who is exposed

D1129 holds at `8da451b`: no app, game, example or shared-web internal path sets `orderingKey` or `seq` on a send
(browser builder: `packages/shared-web/browser/messages/browser-rallar-message-sender.ts:740` and `:770`). Rallar Data,
presence, heartbeats, CRDT and the examples were checked by search only. The test lanes, one Hetzner manifest and a perf
script do open such tracks.

Hop order is still a documented 1.0 option of a browser send (`docs/rallar-alm-guide.md:332`,
`docs/rallar-api-reference.md:2685`), at most 2 sends a second for each track.

| Mode, hop-ordered                        | (a)                                  | (b)                              |
| ---------------------------------------- | ------------------------------------ | -------------------------------- |
| `ws`, no receipt (the lane-send default) | exposed                              | exposed with a `supersedenceKey` |
| `ws`, receipted                          | waits until the lost send ends       | exposed with a `supersedenceKey` |
| `rtc-with-ws-fallback`                   | as `ws`, for sends handed over to WS | as `ws`                          |
| `rtc`                                    | not exposed                          | not exposed                      |

Unordered, edge-order, unicast and live sends open no such track. The two "receipted" cells are read from the code.

## 3. How a browser session already does it

A session that waits for a missing message asks again at about 1 s and 3 s, gives up 7 to 10.5 s after the gap opened,
tells its app a skip with the reason `gave-up`, and refuses the message if it comes later. The WS server runs the same
timers from the same constants (`gapRenewalIntervalsMs`), but its last timer ends the hold only on a track that has
delivered nothing (`al-inbound-gap-renewal.ts:138`). Above a position it asks once more and stops.

## 4. Fault (a): options

**A1. The server's last timer ends any gap.** The bound is 7 to 10.5 s, the session's own. The track moves on at its
lowest live held copy, through the code that already ends a hold at a track's start. A message that arrives later is
stale, as today.

**A1 with telling (T1).** The server puts the given-up range on the first copy after it, in a new optional field, and the
recipient's app is told `gave-up` for that range at once. Older builds refuse an unknown field (shown with the unmodified
decoder), so readers ship one release before the server writes it, as D1140 did.

**T2, telling without a new field.** The first copy names the missing message as its predecessor and the recipient runs
its own wait. It tells about 7 s later, and in one case named a message never sent to that recipient. Not recommended.

**A3. The origin passes it.** Once the server's fourth request for a send went unanswered, the origin's next copy states
that it awaits only what lies below that send. The server then passes it by its present rule. No new server write. It
frees nothing when the origin has stopped (a2 stays red), and does nothing for a client that states no carrier prior.

**A2, not built: a later arrival passes an old gap.** The track's row holds no age for its gap, so it needs a new stored
field, and it also leaves (a2).

|                                 | A1                                                 | A1 + T1                                 | A3                                   |
| ------------------------------- | -------------------------------------------------- | --------------------------------------- | ------------------------------------ |
| (a1), (a2)                      | both pass, both stores                             | both pass, memory                       | (a1) passes, (a2) fails, memory      |
| Shared source                   | 4 files, +7 -8                                     | T1 adds 10 files, +81 -18               | 1 file, +15 -1                       |
| Added cost per ordinary message | none: 24 statements per held arrival, as on `main` | none                                    | one browser read per lower live send |
| Recipient's app is told         | no                                                 | yes, 27 ms after the release in one run | no; the origin could be told         |
| Existing tests that change      | 9, which pin today's rule                          | 2 more                                  | not run                              |

A1's cost when a hold ends, on PostgreSQL: one transaction of two statements. The held copies then go out in order.

| Held copies                | First delivered after the gap | All delivered after that |
| -------------------------- | ----------------------------- | ------------------------ |
| 14, sent at the legal rate | 9.7 s                         | 0.5 s                    |
| 60, rate limit lifted      | 9.7 s                         | 2.3 s                    |
| 250, rate limit lifted     | 29.1 s                        | 10.0 s                   |

At the legal 2 sends a second about 25 copies can gather before the bound, so the last two rows are stress figures. In
the 250 run the hold ended only after the 24 s fill stopped. A likely cause is that each arrival moved the track and the
end's commit had to run again; that was not diagnosed.

What T1 does not do: it stays silent when the first copy after the gap is not addressed to a recipient, or when every
held copy has expired. The server never saw the lost message, so a recipient can be told of one that was not meant for
it. The server must refuse the field on a browser's own frame; the trial did not build that.

### The database write

**This writes outside AppInbox.** It departs from "AppInbox is mandatory for incoming database mutations".

- Rows, recorded from the trial on PostgreSQL. In `runtime_state_store`, store `alm-inbound-admission`: the track's
  `ordering` row (its position), its `delivered` row (its progress) and the `buffered` row of each released copy. In
  `resource_inbox`: one `release-buffered` work row for each released copy. The `renew-gap` timer row, written today,
  gets a longer expiry: the track's, not the message's.
- T1 widens two of these writes and adds none: the `buffered` row's existing `missingRanges` holds the range, and the
  outbound message row in `alm-outbound-admission` carries the new optional field.
- Incoming path: a WebSocket message that reveals a gap arms the timer; the timer's work row, claimed by the inbound
  worker, does the write.
- Transaction: the store's own (`PSqlAdmissionWorkBackend.write`). First conditional guard: update the lowest released
  copy's `buffered` row only if its revision is the one read.
- What AppInbox would cost instead: measured as a floor. The smallest existing AppInbox command took 10 statements in 8
  transactions and 17.5 ms (median of 40, idle database, test worker), and keeps a command row and a result row. That
  would come on top of the write itself, once for each gap given up. The hold's end was not built on AppInbox: the
  store opens its own transaction, so its writes would first need a form that takes AppInbox's.

The same rows are written today when a hold ends at a track's start. That describes the write; it does not approve it.

## 5. Fault (b): options

The origin tells the server what it still awaits by walking down its lower sends. It stops after 32 and then says
"nothing".

**B1. Walk on to the first awaited send.** The limit goes.

**B2. B1, and read a replaced send once.** When a higher send of the same key was already read, a lower one is known to
be replaced, so its own row is enough.

**B-tell. Keep the limit and tell the origin's app.** Not built. The message is still lost.

|                                               | `main`         | B1              | B2                                             |
| --------------------------------------------- | -------------- | --------------- | ---------------------------------------------- |
| (b1), (b2), without A1, memory                | fail           | pass            | pass                                           |
| Shared source                                 |                | 2 files, +8 -42 | 2 files, +16 -43                               |
| Reads for one send above 60 values of one key | 125 + 72 queue | 228 + 140 queue | 98 + 10 queue                                  |
| The same send, IndexedDB test double          | 24.5 ms        | 29.9 ms         | 9.6 ms                                         |
| Send on a track with no key                   | 23 + 6 queue   | same            | same                                           |
| Existing tests that change                    |                | not run         | 4: two pin the limit, two pin the walk's shape |

At the legal rate and the default 30 s lifetime a track has about 60 live sends. With 250, B2 took 46.0 ms against 68.2
on `main`. A stream of confirmed receipted sends reads two rows for each lower live send, so past 32 it reads more than
`main`; that is from the code. Both options change only what the browser reads. Neither writes to the server's database
or changes the wire.

With A1 as well, (b1) changes meaning: the server gives `chat-2` up at the bound, so its late arrival is refused and the
other values are delivered meanwhile. (b2) passes with A1 and B2 together, in memory and on PostgreSQL. (b1)'s test must
then expect a told skip.

## 6. Recommendation

(a): A1 with T1. (b): B2. They are independent. B2 without A1 is safe, but leaves (a) as it is.

## 7. Checks behind this

- `packages/tests/shared/alm` and `packages/tests/shared/services`, 5,884 tests: `main` fails only the four new cases.
  A1 fails (b1), (b2) and the 9 tests above. B2 fails (a1), (a2), the 4 tests above and 3 that timed out while an
  in-process database started. Those 3 files were run again: all passed but one, which passed with a longer limit.
- A receipted `chat-2` lost as in (b2) on `main` is not reported as acknowledged: its receipt lists the recipient as
  outside the audience, `complete: false`.
- Not run: a real browser, a cluster of servers, T1 on PostgreSQL.
