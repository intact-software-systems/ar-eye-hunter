# RTC: a page that gets an offer from a newer connection replaces its own

A design page for a repair after 1.0. **Fault B is repaired since 2026-12-28 by
[D1423](../../docs/decisions/alm/d1423.md)**, in a way this page did not list: the returned page says that it is
back, and the staying page dials again at once. The rule below for fault A is not built, except that the waiting
page takes a fresh native connection for a newer offer ([D1317](../../docs/decisions/alm/d962-onwards.md#d1317)).
The text below is as it was on 2026-12-23. The maintainer ruled on 2026-12-23 that 1.0
states the slow return as a limit and has no repair for it
([D1240](../../docs/decisions/alm/d962-onwards.md#d1240)), and on 2026-12-28 that the repair of fault B is part of 1.0.
[D1239](../../docs/decisions/alm/d962-onwards.md#d1239) records why the first repair was dropped.

## In short

- After a page crashes and returns, its direct connection to another page can take 11 to 18 s to come
  back. There are two separate faults, A and B below.
- The repair tried for A made one other case worse than `main`, so it was dropped.
- The rule on this page would remove the cause of that failure. It does not help while the other page
  still runs an older version, and it does not repair fault B by itself.
- **Fault B is the common one: every immediate crash return on one side, 17 of 17 runs. About 7 s of its 11 s
  is our own waiting**, after the browser has already reported the connection as disconnected.
- No offers crossed in 270 page returns on `main`. That says little about the repair: it adds offers that
  `main` does not make, and a network outage with both pages alive was not measured.

## Words used here

Two pages have a direct connection. Their session ids decide the roles: the **offering page** starts a
connection, the **waiting page** answers. A page that reloads or crashes returns with the same session
id. The other page is the **staying page**. Every connection a page opens has a **generation**, a number
that grows; every offer and answer carries it.

## The two faults on `main`

**Fault A: the discarded offer.** The returned page is the offering page.

1. The page dies without closing. The staying page notices after some seconds and sends an offer from
   its old connection, to restart it.
2. The staying page then replaces that connection. As the waiting page, it makes no new offer.
3. The returned page answers the first offer. The staying page refuses the answer, because that
   connection is gone.
4. Nobody offers until the returned page's connection attempt fails, about 17 s later.

**Fault B: the slow reaction.** The returned page is the waiting page and comes back at once. The staying
page should offer. For the first seconds its browser still reports the old connection as connected. About
6.9 s into the run it reports `disconnected`, and then our code waits about 7 s more: 5 s
(`DISCONNECT_TIMEOUT_MSECS`) plus the backoff before a restart, in
`packages/shared/webrtc/qrtc-peer-connection.ts`. Only then does it offer. The times are the same in all 17
slow runs; the restart itself was recorded in 13 of them.

## How often

Measured on 2026-12-23. "Slow" is more than 5 s from connecting (lane) or joining the room (local) to an
open link. "Crossed" means that both pages had an unanswered offer out at the same moment.

| Source                                                        | Returns | Crossed | Slow                                 |
| ------------------------------------------------------------- | ------- | ------- | ------------------------------------ |
| ALM lane on `main`, page connects at once                     | 168     | 0       | 0                                    |
| ALM lane on `main`, page connects 9 s or more after it opened | 42      | 0       | 1: 18.6 s (fault A, run 51270685834) |
| Local, ordinary reload                                        | 30      | 0       | 0; slowest 0.92 s                    |
| Local, crash, returns at once                                 | 15      | 0       | 9: 11.3 to 11.8 s (fault B)          |
| Local, crash, returns after 11 s                              | 15      | 0       | 0; slowest 0.97 s                    |

- The lane figures come from 21 of the 25 observation runs on `main` since the lane opened the
  production build of its page (#1266), the carriers `rtc` and `rtc-with-ws-fallback`. The other 4 runs
  could not be downloaded (51321155162, 51319012272, 51306052904, 51280538137).
- Two of the 21 are incomplete: 51336451332 (7 of 12 files) and 51270685834 (10 of 12).
- The local figures are Chromium against the in-memory API, `main` at `5b31db0a2`.
- Earlier the same day, on `81fbc9549`: ordinary reload 0 slow of 40; crash and immediate return 8 of 14;
  crash and return after 11 s 5 of 18 (17.6 to 17.7 s, fault A).
- **Fault B depends on the role.** Over both days' runs, an immediate crash return was slow in 17 of 17
  runs where the returned page is the waiting page, and in 0 of 12 where it is the offering page.
- **Fault A depends on timing.** It needs the return to meet the moment the staying page restarts its old
  connection. All 5 slow runs were with the returned page as the offering page (5 of 11 there).
- On `main` a waiting page's new connection never offers. The repair and the rule below make it offer, so
  crossings can be more frequent with them than in this table.
- Not measured: a network outage with both pages alive, which is where crossing offers are most
  plausible; phones; a real network; how often a page crashes for a real player.

The count was checked on a known case: run 51270685834 shows the refused answer, and with one made-up
offer added to its events the count reports a crossing.

## What was tried for fault A

Two real connection services in one Chromium page, their traffic through a relay that can be cut; not
the full app. "Our page" is the waiting page, which replaces its connection. "Lost" counts sends that
reported `sent` and never arrived, both directions together, before and after the link returned.

| Case                                                                | `main`: link / lost                                                             | Last version tried: link / lost                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------- |
| Both directions cut                                                 | 7.3 to 7.4 s / 3,594 to 3,604                                                   | 0.10 to 0.16 s / 14 to 74                          |
| One direction cut, our close lost                                   | 7.3 to 7.4 s / 3,602 to 3,608                                                   | 0.47 to 0.48 s / 16 to 230                         |
| The other page's answer lost                                        | 7.2 to 7.5 s / 3,548 to 3,578                                                   | 0.26 to 0.28 s / 16 to 128                         |
| Our close reaches the other page                                    | 65 to 77 ms / 0                                                                 | 138 to 161 ms / 0                                  |
| Offers cross, 3 timings                                             | 64 to 136 ms / 0                                                                | 62 to 147 ms, once 405 ms / 0                      |
| Late offer from the old connection, other page reads `disconnected` | 0.13 to 0.28 s / 24 to 26                                                       | 0.10 s / 12 to 14                                  |
| **The same 1 ms after our dial, other page reads `connected`**      | **5 of 11: 0.19 to 0.26 s / 24 to 28; 6 of 11: no link in 60 s / about 30,750** | **6 of 6: 30.1 s / 10,548 to 10,564**              |
| The same 15 ms after our dial                                       | 0 of 3 linked in 60 s / about 30,760                                            | 6 of 6: 30.1 s / 10,550 to 10,560                  |
| Old offer before our dial, other page reads `connected`             | 1 of 3 linked: 0.24 s / 38                                                      | 2 of 6 linked: 0.23 to 0.25 s / 34; 4 of 6 did not |
| Old offer before our dial, other page reads `disconnected`          | 0.13 to 0.27 s / 32 to 38                                                       | 0.13 to 0.27 s / 32 to 36                          |

Six runs a side in a row unless it says otherwise. In the browser, a crash and return timed to hit fault A
linked in 0.71 to 1.26 s in 13 of 13 runs with nothing lost; `main` took 12.9 to 17.8 s in 10 of 10.

The shapes, in the order they were tried, each keeping what the one before it needed:

1. **The replacement offers, and both pages create the data channels.** Each page closes the channel the
   other kept. In the browser 1 to 8 sends of each kind per side were lost in 5 of 5 runs.
2. **The replacement offers and creates no channels.** After a network cut the pair never linked, 12 of
   12 runs: the other page took the offer into its old connection, whose channels still read as open.
3. **The replacement creates the channels when the answer comes from the connection it was linked with
   before.** That repaired the cuts. When both pages' offers passed each other it took 17.2 s, 7 of
   7 runs, where `main` took 0.13 s.
4. **And it refuses a late offer from that connection.** This is the "last version tried" above. It never
   leaves the pair without a link in the bold row, but takes 30.1 s where `main` often needs 0.2 s.

All four work around one thing: **the other page keeps using a dead connection when an offer from a
newer one arrives.**

## The rule

A page keeps the highest generation it has applied from the other page: its **mark**. All three parts
compare with the mark.

1. **Replace.** A page that has a mark and gets an offer above it closes its own connection, opens a new one
   and answers that offer from the new one. This is judged before anything else is done with the offer:
   today an offering page with an unanswered offer of its own would ignore it.
2. **Offer again.** A page that replaces a connection with an unanswered offer for any other reason makes an
   offer from the new one, whichever role it has. It creates no data channels for it; the offering page does.
3. **Refuse the old.** After a replacement for any reason, a page keeps the old mark and refuses offers at
   or below it. An offer above it is a normal first offer for the new connection.

Part 1 wins over part 2: a page that replaces because of an offer answers it and does not offer. In the bold
row our page offers (part 2) and refuses the late offer (part 3); the other page replaces and answers
(part 1). That is reasoning; no row has been run with the rule.

What stays as it is: a restart offer carries the same generation, so it replaces nothing. A connection
that has not yet applied any description has no older generation to compare, so a first link never
replaces anything. Today a higher generation is applied to the existing connection
(`applyInboundOffer` in `packages/shared/webrtc/qrtc-peer-connection.ts`); part 1 changes that line of
the contract in [the topology document](../../docs/rallar-convergent-state-and-rtc-topology.md).

## Fault B needs something else

Neither page offers in fault B, so the rule has nothing to act on. The staying page must act sooner. Four
ways; only the last was tried:

- **When its connection reads `disconnected` and the other page has entered the room again.** It replaces
  the connection at once instead of waiting 7 s. By the times measured, that would bring the link back
  about 5 s after joining instead of 11 s. A connection that is only briefly disturbed is left alone,
  because the other page did not enter again. It changes nothing in how offers are treated.
- **At once, from the room's presence.** Faster, about a second, but it must not act when the other page only
  reconnected its WebSocket, which would close a healthy direct connection. Whether today's fields tell the
  two apart is not known.
- **From an offer by the returned page.** A page's first connection to a peer after it opens offers even in
  the waiting role; the staying page then replaces its dead one by the rule. The cost is more crossing
  offers when two pages open together.
- **After a wait of 1 s, the waiting page offers itself.** Tried together with a shape that is now rejected:
  1.5 to 1.9 s in 9 of 9 immediate returns. It uses up connection attempts, and 1 s is a guess that needs
  measurements at 150 and 400 ms of network delay.

## Older pages

A page runs the version it loaded until it reloads.

- **Older page on the other side.** It never replaces, so part 1 is missing exactly where it is needed.
  The table's bold row then takes 30.1 s (5 of 5 runs of shape 4 against an older page). The new page can
  see the older one when an answer arrives from the old generation, and could then create the data
  channels itself, as shape 3 did. In the bold row no answer arrives, so nothing tells it.
- **Older page on our side.** As `main` in the rows that were run; the 15 ms row has 3 runs, and the row "old
  offer before our dial, `connected`" was not run with an older page on either side.
- So either old pages are gone before part 2 is switched on, or that row is accepted for as long as they
  last. In a room of new pages only, neither applies.

## Tests, and what would prove the rule wrong

The table above is the test list, each row at least 6 runs against `main` on the same day, plus: both
faults in the browser, both roles, three pages in a room, 150 and 400 ms of delay, an older page on each
side, and a media call.

The rule is wrong, and the work stops, if any of these is seen:

- a row slower than `main`, or with more sends lost than `main` in the same row;
- one lost send in a crash return in the browser;
- a data channel that opens twice for one return;
- two pages that keep replacing because of each other: more than one replacement a side for one return;
- a replacement on a restart offer, on a first link, or when only the WebSocket reconnected.

## If a repair is taken up

Fault B is done (D1423). In 24 crash returns after 9 or 11 s on 2026-12-28, 12 in each role, fault A did not show
itself, before D1423 or with it. What follows was written before.

Start with the first way for fault B: it is the common fault, about 7 s of it is our own timer, and the
change does not touch the order of offers. Measure it first as a trial, with crash returns and with short
network outages, and build it only if no case becomes worse than on `main`. Take the rule for fault A after
it, and only after measuring outages with both pages alive.
