# A resend wait that follows the measured confirmations: the trial, prepared

An adjustment of today's way of [reliable RTC delivery](alm-edge-reliable-rtc.md): relays confirm hop by hop and the page that sent the message, the origin, sends it again. Only its wait is no longer always 2 s. The maintainer was asked "Shall I start preparing the trial now, without building anything yet?" and answered "Prepare the trial" (2026-12-30).

**Status: prepared, nothing built and nothing run.** Building needs a new yes. Code is cited from `main` at a296d4bf4. Figures are marked **measured**, **calculated** or **assumed**. "The bench" is the [room simulated without a browser](alm-edge-reliable-rtc-large-room-bench.md); "the two ends" is the plan's new design, in which relays keep no receipts.

## In short

1. **The textbook rule does not fit as it is.** Replayed on recorded times, TCP's wait with a least wait of 0.5 s resends 1.7 times as often as today on the mobile-like network. The least wait has to stay at 2 s (calculated).
2. **With 2 s as the least wait it halves the resends** on mobile-like and cuts them by 95 % on poor (calculated, three players). It brings nothing sooner on a good network.
3. **What is late on a good network waits for the server, not for a resend.** Sooner needs an earlier hand-over, so there are two variants.
4. **A doubled wait must be kept until a clean sample comes.** Otherwise the page never learns that its network is slow: on poor, 17 of 20 estimates had no sample for over 40 s at the end of the bad minute (measured).
5. **The rule has a strong, simpler rival: no resend at all, and the server after 2 s.** It was the earliest of the ways measured on the good and the poor network at 7 pages. It has to be in the comparison, and may win.

## The rule

**Scope of the trial:** the origin's own `receiver` sends over `rtc-with-ws-fallback` that carry no order and no wait of the app's own. All others stay as today, for the reasons below.

For each recipient the origin keeps in memory a smoothed confirmation time, its variation, and a **learned wait**, 8 s at most.

- **Sample:** the time from a message's first copy leaving to that recipient's confirmation, only if the message was sent once and RTC had not ended. It sets the learned wait to the smoothed time plus four times the variation (RFC 6298, RFC 9260).
- **Miss:** a wait ran out. The learned wait of each recipient who still owes becomes at least **twice the time that was waited**. That holds until their next sample. The end of RTC is a miss too and counts the message's **first** wait; a wait in which every copy was still queued is none.
- **At the send** the message gets its figures and keeps them. `L` is the longest learned wait among the recipients it names. Somebody without a sample or a miss counts as the longest in the room, or as 2 s if there is none. `L` is at most half of the message's life.

| Variant                               | First resend after | Second resend               | RTC ends and the server takes over |
| ------------------------------------- | ------------------ | --------------------------- | ---------------------------------- |
| Today                                 | 2 s                | after 2 s more, and a third | 8 s                                |
| **W**, the wait only; the simpler one | `L`, at least 2 s  | after twice that            | 8 s, as today                      |
| **WH**, the hand-over follows as well | as W               | as W                        | 4 × `L`, at least 2 s, at most 8 s |

A resend due at or after the end is left out. The 8 s are counted as today, from the start of the first wait.

**An example.** A player usually confirms after 0.3 s, so `L` is about 0.9 s. A message is lost. W sends it again at 2 s, and the learned wait becomes 4 s. If that copy is lost too, the next goes at 6 s, the learned wait becomes 8 s, and the server gets the message at 8 s. With WH the server gets it at 3.6 s, after the one resend, and the learned wait is 4 s. A message sent meanwhile has `L` of 4 s: W sends it again at 4 s. The first message confirmed without a resend brings `L` back.

**A late answer** after a miss closes the message for that player as any other does. It gives no sample, since nobody knows which copy it answers, and does not take the doubling back.

**Why at least 2 s.** On mobile-like a confirmation takes 0.2 s at the median, but one in twenty 1.4 to 3.1 s, because of the stalls (calculated from recorded times). A short wait learned between two stalls is wrong in the next. The server's own resend also refuses less than 2 s (`compute-ws-queue-box-server-live-resend-entry.ts:45`).

**Why at most 8 s.** A relay gives its record up after four waits of 2 s, somewhat later if a resend reached it in time. After that it passes no copy on to a child it had already sent to (`is-al-outbound-ended-for-dispatch.ts:77`; the test that pins it, `rtc-relay-late-placed-child-receiver-repair.test.ts`, passes on Node 26). Only a child that a newer layout placed there since still gets one.

**What is left out, and why**

- **`rtc` alone.** A learned wait of 8 s means no resend, and there no server steps in: a lost copy would never be repaired. In the replay that is 77 % of the messages on poor.
- **Ordered sends.** Receivers hold what follows a gap for a fixed time. The director's outputs wait 3 s, "covers the first retry" at 2 s (`browser-director-output-channels.ts:18`). A resend at 4 s would come after the gap was given up.
- **An app's own `qos.ack` time or `qos.retry` count.** Recognised in the message's own `qos`, before the defaults are merged in.

## What the code does today

| Place                    | What it uses                                                                                                                                                                                                                             | In the trial                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Defaults                 | 2,000 ms and three resends for `at-least-once` (`normalize-al-qos-policy.ts:246`, `:322`, `:328`), at most 30 s and eight (`:111`, `:112`)                                                                                               | The start                     |
| The origin's receipt     | Takes both from the policy (`to-al-outbound-tracking-plans.ts:23`). Each deadline charges a try and waits the same time again (`al-outbound-repair-admission.ts:272`, `compute-al-outbound-attempt-deadline.ts:29`)                      | **Changed**                   |
| Every new dispatch       | A resend, or a repair that a refusal (NACK) asks for, writes the wait and the deadline **again from the policy** (`transition-al-outbound-pending-ack.ts:127`, `:130`). A doubled wait would be lost here                                | **Changed**                   |
| Copies still queued      | The first wait starts anew while all are queued, or when the first leaves (`read-al-outbound-receipt-deadline.ts:32`)                                                                                                                    | Stays                         |
| A relay's record         | The same 2 s and three tries. At its deadline it sends again only to a child that answered "not yet in sync" (`al-outbound-repair-admission.ts:219`)                                                                                     | Stays                         |
| The hand-over            | The spent receipt, so 4 × 2 s (`resolve-al-delivery-fallback-trigger.ts:74`). A missing route, a full channel at the send or three tries that found it not ready, or a player who answered "not yet in sync" too often, hand over sooner | W stays, WH changes the first |
| Page to server, after it | 2 s and three tries until the server answers (`ws-queue-box-client-receipt-tracking.ts:51`)                                                                                                                                              | Stays                         |
| Server to the players    | Again after 2 s or longer, three times at most (`compute-ws-queue-box-server-live-resend-entry.ts:45`); its own sends as the origin's (`ws-queue-box-server-outbound-planning.ts:238`)                                                   | Stays                         |
| The end                  | The message's own life, 30 s for a `command` (`resolve-al-channel-send-defaults.ts:28`)                                                                                                                                                  | Stays                         |

An app's figures travel in the message, so relays and the server read them too. The learned wait stays in the page and never goes on the wire. A wait of 0 still means no receipt.

### What a round trip is here

- **For a `receiver` receipt a slow player does not slow the confirmations of others.** This corrects the assumption the preparation started from. A relay passes each player's confirmation up when it comes (`transition-al-pending-ack.ts:154`, `compute-al-inbound-control-admission.ts:150`). Only its own `subtree-complete` waits for all below it (`transition-al-pending-ack.ts:207`), and the origin counts players. The time still grows with the number of hops.
- **But a message has one timer**, so it waits for the slowest player it names.
- **Who can measure:** the origin, for each recipient. A relay could for its neighbours, but has no use for it, since it does not resend by itself.
- **It is measured already.** `main` keeps a smoothed time and variation for each recipient with the same constants, as a diagnostic nothing acts on (`al-outbound-link-estimates.ts`, D1314). It takes no more samples from a message once it was resent, or once a first copy found its channel not ready (`:451`). It has no doubling.
- **The slower figures of the platform do not replace it.** #1568 found that a ping every 5 s misses a queue that fills in under a second.
- **Bundled confirmations** add up to 25 ms at each relay, 0.2 s over eight of them (calculated).

### Start, changes and pauses

| Moment                                | What happens                                                                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| First messages of a page              | 2 s and 8 s, as today                                                                                                             |
| Somebody joins                        | The longest learned wait in the room, until their first sample or miss                                                            |
| New layout                            | Kept. A longer way shows as variation or as a miss                                                                                |
| Long pause                            | Kept while the recipient is in the room. The diagnostic forgets after 60 s, but where 100 pages take turns each sends every 100 s |
| Recipient leaves, or the page reloads | Dropped. Nothing is stored: at most 256 recipients, three numbers each                                                            |

## The check against recorded times

**Raw times could be had, but not from the branches**, which hold sums only. The hosted runs of the severe-environment profile of 2026-12-25 (run 51801966296, 9da1c8327) keep their files until 2027-01-24. Read here: `rtc` alone, since the reading needs all traffic on one path; five seeds each, three players, a command a second from two pages, 60 s of the bad phase, 150 s on mobile-like.

**How.** A confirmation has no time in the files. Links are ordered, so it came between the player's previous and next message on the same way back. The table takes the earliest. On the good network that agrees with the page's own figure, 17 ms (measured), and later readings do not. With the latest reading W moves by 1.2 resends for 100 messages at most, and stays below today in every seed. **Does it hold?** Today's rule, replayed with the middle reading, gives 103, 1,482 and 1,077 resends on mobile-like, poor and narrow, against 114, 1,453 and 1,050 tries charged in the runs (measured; for both players, the replay sees one).

| Resends for 100 messages, calculated           |  Good | Mobile-like |   Poor | Narrow (30 kB/s) |
| ---------------------------------------------- | ----: | ----------: | -----: | ---------------: |
| Today                                          |     0 |         6.7 |    244 |              170 |
| Server at 2 s, no resend                       |     0 |           0 |      0 |                0 |
| Fixed 0.5 s, two resends, server at 1.5 s      |     0 |        31.2 |    199 |              196 |
| Fixed 4 s, one resend                          |     0 |         1.2 |     80 |               67 |
| Textbook, at least 0.5 s                       |     0 |        11.3 |     15 |               14 |
| **W**                                          |     0 |     **3.5** | **11** |            **9** |
| W, doubling not kept                           |     0 |         5.5 |    101 |               65 |
| **WH**                                         |     0 |     **3.2** | **11** |            **9** |
| **Needless hand-overs, % of all: today and W** |     0 |           0 |     51 |              0.3 |
| WH                                             |     0 |         1.7 |     51 |              0.3 |
| Server at 2 s                                  |     0 |         5.5 |     83 |               92 |
| Confirmation time, median, seconds             | 0.017 |         0.2 |     10 |              4.7 |

- On good, mobile-like and narrow every message came, and a resend queues behind the first copy on the same link. So most of these resends were probably needless; the files do not say which copy arrived.
- **W's gain on mobile-like is uneven:** 0.4 to 0.9 of today's resends by seed. On poor and narrow it is 0.03 to 0.07.
- [The script](alm-edge-reliable-rtc-resend-wait-replay/replay-resend-waits.ts) and [its figures by seed](alm-edge-reliable-rtc-resend-wait-replay/replay.csv) are beside this page.

**What it cannot say.** Three players who stay, and one recipient a sender. The recorded times are taken as given, though fewer resends would make a full link faster. It says nothing of lateness.

**Lateness, from earlier browser runs (measured):**

- On the good network, 185 of 187 late messages to a joiner at one or two hops were repaired by the resend at 2 s, and 183 of 185 at three or more by the server at 8 s ([page](alm-edge-reliable-rtc-bench-lateness.md)). So **W should show no gain there**, and may add a few late ones: after a miss, the next message to that player waits 4 s.
- With the server at 2 s no pair was later than 3 s at 7 and 15 pages in the valid rounds, 2.6 s at most. But two of its seven runs at 15 pages collapsed, with thousands of late pairs, one of 14 today. At 30 pages it was later than today: 59 pairs over 3 s against 29, and the server sent on 15 copies a message, not 2 ([page](alm-edge-reliable-rtc-early-handover.md)).
- **On poor the server at 2 s was the best of all:** 409 pairs later than 3 s against 1,429 today, and a fifth of the CPU. W and WH keep 8 s there. They promise less load, not that gain.
- All of these handed over to the whole room. Since #1473 only the missing players get the message from the server, so that rival is cheaper now.

## How it can go wrong

| Danger                                     | What the rule does, and what is left                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needless resends                           | At least 2 s and a kept doubling. Left: one for each message under way when a long stall begins                                                               |
| **Late repairs: W's price**                | After a slow phase a copy that is really lost is repaired after 4 s, or by the server at 8 s, until the next sample. The replay has too few losses to show it |
| A burst after a stall                      | All open messages run out together, as today. Each is sent again once, and later ones wait longer                                                             |
| Very different networks in one room        | A message waits for its slowest player. In a room with one slow player a joiner is repaired later than today, and WH hands over at 8 s for all                |
| Never learning                             | Above 8 s no sample can come, as RTC has ended. The wait stays at 8 s: no resends, the server at 8 s as today                                                 |
| A relay's own wait                         | Stays 2 s with three tries. It fits only because RTC ends at 8 s                                                                                              |
| **An earlier hand-over feeds an overload** | For WH and the rival. Collapses were seen, within chance of today's. WH goes back to 8 s when confirmations slow down; whether that is enough is not shown    |
| A player leaves before confirming          | Their miss goes with them. Their message is still sent again, as today                                                                                        |
| A short-lived message                      | `L` is at most half its life, so the doubling alone never keeps it from being sent again. With less than 8 s to live it may end before a hand-over, as today  |

## The work of Adaptive ALM

**The owner of #1512 agrees with the split:** they decide when a wait starts and what a queued copy costs, this trial how long it is; nobody else works on a measured wait. By its own rules #1512's form B did not pass, and a second trial of it is set, so **this trial does not count on it.** B would widen what `attempt-deadline/` already does on `main`. From the code the split holds, with four places to settle if both ever meet:

1. **The end.** B keeps a message while a copy waits at an open, full channel, up to 30 s. Here RTC ends at 8 s. Proposed: a copy that still waits moves the end.
2. **What a resend leaves out.** B sends no second copy where one left less than `timeoutMs` ago. After a doubling that has to be the present wait.
3. **The time between tries.** `computeALOutboundAttemptDeadline` in that folder adds the same `timeoutMs` each time. A growing wait can be set by its caller; that has to be shown in the build, or agreed with them.
4. **Its way P**, a measured wait for `rtc` alone, aims at fewer false `failed` and ends up to 30 s later. That is another trial. What both could share is the estimate.

**Related trials:** #1567 tests 10 s in place of 2 s on the server's WebSocket copies to a full connection, the same question on another path. No figures yet.

**Rulings of [that plan](alm-adaptiveness.md) that bind this one:** adaptive behaviour ships after ALM 1.0 (ruling 4); an app's figure is a target within bounds (ruling 1); only the sending page adapts (section 5.5); the figures are fixed at admission and recorded with the message (principle 4). D262 found no gain in an adaptive retry, one more reason for a fixed rival. Its open question 10, what moves a wait up when a slow path gives no samples, is answered by the kept doubling.

## The comparison

### First, before anything is built

Two browser rounds each of today's code at 7 and 15 pages on the good and at 7 on the two bad networks, over `rtc-with-ws-fallback`. **To record for each send:** when each copy left, over which link, which try and why; when each confirmation came; when each player got the message. The replay then has joins, leaves and relays in it.

- **W and WH are dropped** if W's resends there are above two thirds of today's on mobile-like, or above one third on poor. Whether F alone is still worth comparing is asked again then.
- **WH is dropped** if fewer than two thirds of the sends at 15 pages would end RTC before 3 s, so `L` under 0.75 s. It could not hold mark 4 then. All that is known is that `acknowledged` takes 0.37 s at the median there, and 1.7 s at 30 pages (measured).

### The ways

| Way               | What it is                                                                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **T**             | Today, as `main` then is                                                                                                                                                                                                                                                                                                 |
| **F**, best fixed | No resend over RTC, the server after 2 s. One setting for every network, and the best measured one. Needs the small change of the [early hand-over trial](alm-edge-reliable-rtc-early-handover.md) (29 lines there for one resend; F needs none), since `qos.retry` of 0 would also stop the resends after the hand-over |
| **W**, **WH**     | As above                                                                                                                                                                                                                                                                                                                 |

The other fixed waits are not run again. 0.5 s with the server at 1.5 s gave no pair later than 3 s on the good network (bench, two rounds at 7 pages and one at 15; the "Fairness" part of the comparison page on `claude/alm-large-room-today`), but resends far more than today on the bad ones (calculated). 4 s leaves joiners waiting.

### The runs

| Where    | Network, pages                        | Rounds | Judges                                 |
| -------- | ------------------------------------- | -----: | -------------------------------------- |
| Browsers | Good, 7                               |     10 | Lateness                               |
| Browsers | Good, 15                              |      8 | Lateness, and collapses                |
| Browsers | Good, 30                              |      4 | A hint only                            |
| Browsers | Mobile-like, 7                        |      8 | Needless resends, lateness             |
| Browsers | Poor, 7                               |      8 | The same                               |
| Bench    | Good, 7 and 15                        | 40, 20 | Truth, traffic, and why pairs are late |
| Bench    | Good, 30, 50, 100, one sender and all |      5 | Truth, traffic, the busiest page       |

- **The bench flatters WH and F from 15 pages on.** Its pages take no time, so confirmations stay fast. It judges neither bad networks nor busy pages.
- 38 browser rounds of four ways are 152 runs of 122 s, 5.2 hours without forming the rooms (calculated).
- The ways of a round share a new seed, and their order turns. Joins, leaves, size and pace are those of the [early hand-over](alm-edge-reliable-rtc-early-handover.md#the-settings-set-before-the-runs), half of the leavers closing the tab. The network changes at the first message, so learning is part of what is measured.
- **Void**, with all ways of its round: a machine more than 90 % busy, a rate refusal, traffic beside the relays, or on the good network a refusal for a full channel. Replaced once by the next seed. Reported by the way that was too busy, since hand-overs may be the cause.
- The two rounds above also set the final number of rounds and count for nothing else. Somebody who does not know the ways recomputes the figures.
- **A possible further cell: full uplinks**, 500 kbit/s and 7 players. The session of #1514 counted 377 receipted `rtc` messages of the page with most links: 1,702 first and 1,125 further copies, 7.5 a message (measured, five runs, not recounted). "First" is itself taken from the number of links. Three further copies a message would fit three resends, but the files hold neither a copy's time nor its cause. Before it becomes a cell, one run must show what share of them are resends after a receipt wait. It would run with fallback.

**A needless copy** is a resend over RTC, or a copy from the server after a hand-over, for a recipient who already had the message. The two are also shown apart, since F has only the second kind. **What decides:** on the bad networks needless copies for each message, on the good one pairs later than 3 s.

### Marks, set before any run

Against T. A gain counts when chance would show it in at most one case of twenty: p at most 0.05, one-sided, by flipping the signs of the differences between rounds. "Worse" means the same the other way.

1. **Truth:** misses no pair where T misses none, gives nothing twice, tells no wrong `acknowledged`, and tells not worse often that a message was undelivered though everybody had it.
2. **Fewer needless copies:** on mobile-like at most two thirds of T's, on poor at most one third.
3. **Not later anywhere:** the 99th percentile, the slowest, and the share later than 3 s on good, 5 s on mobile-like and 15 s on poor are not worse.
4. **Sooner on good:** pairs later than 3 s at most one third of T's, at 7 and at 15 pages.
5. **Traffic:** the busiest page, all RTC bytes and the server's copies at most a quarter above T's. Where T has under two server copies a message, half a copy more is allowed.
6. **Collapses at 15 pages**, more than 1,000 pairs later than 3 s, void rounds included: with two more than T a way fails, with one more it is undecided.
7. **A single lost copy on a good network waits no longer than today** for its first repair, if nobody the message names had a miss since their last sample, or passed one on to a newcomer. How often a longer wait delayed a repair is reported, and mark 3 judges it. **No `command` reaches its deadline without a second try because its wait had doubled.** Both also as tests.

**First each way alone:** it **fails** if it clearly misses a mark, truth first; else it is **undecided** if a mark cannot be judged; else it **holds**.

**Then the first line that fits:**

| No. | Result                                           | Verdict                                                                                     |
| --: | ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
|   1 | F, W or WH hold all seven                        | The simplest of them: F, then W, then WH. A later one only if it is better                  |
|   2 | F holds all, but for mark 5 at 30 pages and more | A way for rooms up to 15, reported with its limit; W and WH are then judged for larger ones |
|   3 | W or WH hold all but mark 4                      | Lighter on bad networks and no sooner on good ones. W before WH                             |
|   4 | Else                                             | None, or undecided. Today stays                                                             |

- **Better** is a gain in what decides on at least one network, and worse on none.
- F wins for all sizes only if the 30-page browser rounds do not speak against it, as the earlier ones did. The bench alone cannot clear it there.
- If a simpler way is undecided, that is said beside the winner.

## What it costs

|              | W                                                                                                                        | WH, on top                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Lines        | About 200 without tests (assumed)                                                                                        | About 30 (assumed)                                  |
| State        | Three numbers a recipient, in memory                                                                                     | When RTC ends, one more number in the receipt's row |
| Timers, wire | None new                                                                                                                 | None new                                            |
| Stored rows  | Same shape, if the next wait follows from the first one, the number of tries and the fixed 8 s. To be shown in the build | The check of a saved row's shape changes            |

**Files:** a small one for the learned waits in `packages/shared/alm/outbound/link-estimate/`, using `packages/shared/measurement/smoothed-estimate.ts`; `browser-outbound-link-estimates-sink.ts`, which already sees each send and confirmation; `al-policy.ts` and `normalize-al-qos-policy.ts`, whose live step is where figures are meant to adapt and be noted; `to-al-outbound-tracking-plans.ts`, `transition-al-outbound-pending-ack.ts` and `al-outbound-repair-admission.ts`; for WH `al-runtime-state-snapshots.ts` and `al-outbound-admission-validation.ts`. Nothing at a relay, at the server or on the wire. **Database writes outside AppInbox: none.**

**What the large-room trial teaches.** Its way E has such a wait in `tests/playwright/alm/edge-reliable-rtc/ledger/edge-round-trips.ts` (69 lines; not in `packages/shared-test`). Taken over: the longest wait of those named, at least twice the time waited after a miss, the doubling kept, forgetting who left. Its readers named no fault in that file; one found that resends had been noted for the wrong recipients, so that needs a test here. E waits at least 0.5 s, for newcomers too.

## If the large-room comparison is decided first

- **Today's way with bundling wins:** W and WH go on top of it. The 25 ms are in what they measure. T, F, W and WH then all run on that code.
- **The two ends win:** nothing here is built. Two findings go there: the kept doubling is right, and E's least wait of 0.5 s probably costs it needless resends on mobile-like (from the textbook line above; not run for E).
- **Neither:** this comparison stands by itself.

## Open questions

1. **W and WH, or W alone?** Both, until the first look says whether WH can reach its mark. It is W plus one number.
2. **Is F to be in it, though it is not a measured wait?** Yes. If one fixed line does as well, the rule is not worth its state.
3. **An app that set its own wait: as today, or a target the rule may move?** As today in the trial. Ruling 1 of Adaptive ALM says "target within bounds", so it is asked again before anything ships.
4. **Should relays wait longer, so that a resend after 8 s can work?** No. That is a decision of its own, and the server covers the case.
5. **Ordered sends and `rtc` alone later?** Only if a variant wins, and then each with its own limit: 2 s for ordered sends while receivers wait 3 s, and a wait of 4 s at most for `rtc` alone, so that one resend always fits.

## Not checked

- Nothing was run in a browser or on the bench for this page. Whether fewer resends make a full link faster is a hope.
- The recorded runs are of 2026-12-25, before #1473, of three players and over `rtc` alone.
- That the browser hands an app's own `qos` on unchanged on every way of sending was read, not tested.
- `leader`, `hop` and `subtree` receipts.

**Two agents that did not write this page checked it, one after the other.** The first went through it against the code and the raw files. It rebuilt the replay with code of its own and got the same figures. It found that the rule as first written was not the rule that was replayed, that `rtc` alone and ordered sends would be harmed, that F had been the wrong rival, and marks that chance would have broken. A second one read the corrected page and found a mark that W could not have passed by its own rule, and a verdict that could never have chosen W over F. All are corrected above.
