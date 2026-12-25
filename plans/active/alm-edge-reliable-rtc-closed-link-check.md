# Does a closed link defeat a resend in a real mesh room?

A check for [the plan](alm-edge-reliable-rtc.md), item 4 of its slice 2, ordered in
[D1372](../../docs/decisions/alm/d962-onwards.md#d1372). Under D1370 an RTC room send without a receipt to fewer than
half of the room takes one shortest path to each recipient.

**No result yet.** This file states what will be run and what will count, before the first counted run.

## Written before the counted runs

Seen already, in three short trial runs that do not count (seeds 1,901 and 1,902): a dead end did occur, in the runs and for the
pairs that the routing rule predicts, and a mesh kept its layout. So the criteria below are not blind to the direction,
only to the size and to how regular it is.

**Room.** 16 pages, the server's default mesh, one message a page every 10 s, 90 s of sending, the pages read 32 s after. One link
of the accepted layout is closed 15 s or more after the start for 50 s, and nothing else is disturbed. Machine: 4 cores, nothing else
running. The arms of a round share a seed, and their order turns.

**Which link.** The layout and the platform's own rule for the next hop are used to compute what each closed link would do.
`dead-end` takes the link that leaves most pairs without a way although both its ends know that it is closed. So those runs show what a
bad link does, not how often a link is bad. `busiest` takes the link that most single paths cross. How often a link is bad is
calculated from every layout that the runs record.

**How it is closed.** `closed`: one page ends the connection as the platform does, the other hears of it, and no new one can come up because
the browsers do not learn each other's address. `silent`: every packet between the two pages is dropped (`iptables`), and no new
connection can come up.

**Probe.** One page sends another one a message every 100 ms, without a receipt, to live 1 s, to that recipient alone: the form of
AR Eye Hunter's position relay. The pair is one whose path uses the link, and where possible neither is an end of the link.

| Set | Fault, link            | Joins and leaves | Rounds, seeds | Arms                                   |
| --- | ---------------------- | ---------------- | ------------- | -------------------------------------- |
| A   | `closed`, `dead-end`   | none             | 5, 200 to 204 | `today`, `today-fallback`, `ends-only` |
| B   | `silent`, `busiest`    | none             | 5, 210 to 214 | the same                               |
| C   | `closed`, `dead-end`   | every 6.5 s      | 3, 220 to 222 | the same                               |
| D   | `closed`, 180 s closed | none             | 2, 230, 231   | `ends-only`                            |

**A run is valid** when no frame came over the link from 0.5 s after it was closed until it was released. A round is void when a page had a
rate or congestion refusal or the machine was more than 90 % busy. One exception: a congestion refusal at an end of the closed link
does not void a round, because a dead link fills that page's queue. It is reported.

**What counts, by set A:**

- **The dead end is real** when in at least 4 of 5 rounds the probe lost copies of which the copies 2, 4 and 6 s later, the times of
  the ledger's resends, were lost too, and the frame record shows that they stopped at a page before the closed link.
  It is **not real** when that happens in at most 1 round. Otherwise it is open.
- **It lasts** when the median of the probe's longest outage is more than 8 s, the time after which a message is given up. It is **short**
  when that median is under 2 s, before the first resend.
- **It hurts the new design** when `ends-only` tells more messages `failed` that every recipient had, among those sent while the link was
  closed, than `today` does, in at least 4 of 5 rounds, or misses more pairs.

Set B gives the same figures for a link that dies in silence, set C shows whether a new layout ends the dead end, and set D how long it lasts
when nobody comes to help. With 5 rounds the smallest possible one-sided p is 1 in 32, so sizes are rough and C and D are hints.
