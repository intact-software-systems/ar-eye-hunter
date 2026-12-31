# A resend wait that follows the measured confirmations: the trial, prepared

An adjustment of today's way of [reliable RTC delivery](alm-edge-reliable-rtc.md): relays confirm hop by hop and the page that sent the message, the origin, sends it again. Only its wait is no longer always 2 s. The maintainer was asked "Shall I start preparing the trial now, without building anything yet?" and answered "Prepare the trial" (2026-12-30).

**Status: prepared, and [today's code looked at](#the-first-look-what-it-showed) in eight browser rounds.** By the rules set before them W stays and WH drops. The maintainer was asked "Shall I start the 8 short browser runs for smarter waiting?" and answered "Start the 8 short runs" (2026-12-31). Nothing of W, WH or F is built. Building needs a new yes. Code is cited from `main` at a296d4bf4. Figures are marked **measured**, **calculated** or **assumed**. "The bench" is the [room simulated without a browser](alm-edge-reliable-rtc-large-room-bench.md); "the two ends" is the plan's new design, in which relays keep no receipts.

## In short

1. **The textbook rule does not fit as it is.** Replayed on recorded times, TCP's wait with a least wait of 0.5 s resends 1.7 times as often as today on the mobile-like network. The least wait has to stay at 2 s (calculated).
2. **With 2 s as the least wait it halves the resends** on mobile-like and cuts them by 95 % on poor (calculated, three players). It brings nothing sooner on a good network.
3. **What is late on a good network waits for the server, not for a resend.** Sooner needs an earlier hand-over. Of the two ways to do that, WH dropped out in the [first look](#the-first-look-what-it-showed), and F is left.
4. **A doubled wait must be kept until a clean sample comes.** Otherwise the page never learns that its network is slow: on poor, 17 of 20 estimates had no sample for over 40 s at the end of the bad minute (measured).
5. **The rule has a strong, simpler rival: no resend at all, and the server after 2 s.** It was the earliest of the ways measured on the good and the poor network at 7 pages. It has to be in the comparison, and may win.
6. **An earlier hand-over has a price:** the server's message stores write more often outside AppInbox, which needs the maintainer's own answer before F is built. By the first look W hands over somewhat more often too. And with a silent server they may lose what today repairs. A cell of its own decides that.
7. **On the poor network the queue on a link moves lateness, but no single limit is right.** The browser tells a page of unsent bytes only [in steps of 100 KiB](#why-the-links-stand-still-they-do-not-the-browsers-number-does), so our limit of 64 KiB means "full until empty". A [higher limit made messages later](#the-higher-limit-messages-come-later) in all eight rounds. A [lower one is ruled out](#16-kib-in-rooms-ruled-out-by-repeated-bursts-on-the-good-network) by repeated bursts on the good network.
8. **F has the best case for a trial, and one thing to clear first:** its two collapses at 15 pages lost pairs. [Side by side](#f-w-and-16-kib-side-by-side).

## The first look, set before its first counted run

Written on 2026-12-31 after three trial rounds that do not count, and before any counted one. Today's way alone runs. No switch, no code of W, WH or F, no hosted run.

**What runs.** The product of `main` at 1476ad98f, without any change; the trial's harness of this branch is laid over it. `rtc-with-ws-fallback`, `today-fallback`, the API on PGlite, 90 s of sending and 32 s of waiting after it, 200 bytes, somebody leaves and somebody joins every 6.5 s, half of the leavers close the tab and half crash.

| Network, pages | A page sends every | A pair counts if both stay | Rounds       | In place of a void one, in this order |
| -------------- | -----------------: | -------------------------: | ------------ | ------------------------------------- |
| Good, 7        |                1 s |                        9 s | 60000, 60001 | 60002, 60003                          |
| Good, 15       |              2.5 s |                        9 s | 60100, 60101 | 60102, 60103                          |
| Mobile-like, 7 |                1 s |                       31 s | 60200, 60201 | 60202, 60203                          |
| Poor, 7        |                4 s |                       31 s | 60300, 60301 | 60302, 60303                          |

The seed is the round's number and 1,000. They run one after the other, alone on the machine (4 cores, 15 GB).

**Void** is a round with one of these, as `computeVoidReasons` finds them: the machine more than 90 % busy on the mean of the round, a rate refusal, traffic beside the relays, or on the good network a refusal for a full channel. The next number takes its place. If both of them are void too, the network has no result, and that is the result. A round that is slow, late or ugly without one of these counts. Void rounds are named with their reason.

**Recorded for each copy** on a data channel: the message, the page that wrote it and the next page, when it was handed to the channel, the bytes the channel then still held, when it came out at the other end, the try, and why it was written: first copy, resend after a receipt wait (with its number), a repair that a refusal asked for, or passed on. **When it left the channel cannot be seen by a page**; the bytes in front of it stand for that. **For each message:** each confirmation and its time, when and why the server took over, when each player got it and by which carrier. **For each round:** how busy the machine was in each second, the API's processor time, the rows each table got every 5 s, and what the network did. All of it is noted in the harness; the product is not touched.

**The two rules by which W and WH drop,** unchanged from [below](#first-before-anything-is-built), and how they are read:

1. **W and WH are dropped** if W's resends are above two thirds of today's on mobile-like, or above one third on poor. Both counts come from the same replay of the same messages, both rounds together. A resend is one message sent again after a wait, to however many next pages.
2. **WH is dropped** if fewer than two thirds of the sends at 15 pages would end RTC before 3 s, so `L` under 0.75 s. Counted are all messages that RTC took, both rounds together.

**How the replay treats what the old one did not have.** Each player's first copy is traced back over the relays to the sender's try that caused it. A confirmation that needed no resend keeps its time. One that needed the nth comes as long after the first replayed resend that is no earlier. A player who has left stays unconfirmed; tries go on being charged for them, but no copy is written, as in the product. Messages that went to the server at once, for want of a route or an open channel, are left out. **A second reading** says that every confirmation after a resend needed it. That is the most that can be said for resends, and hard on W. The first reading decides; if the second would decide otherwise, that is said beside the result.

**A resend is needless** if no player had the message first through it. Shown apart: everybody who still owed a confirmation had the message already when it was sent; it came by another copy later; only players who had left still owed. **A hand-over is needless** in the same sense, for the server's copies.

**Known before the counted rounds, from the trial rounds:** the replay of today's rule gives the resends really sent for 266 of 270 messages on mobile-like and 150 of 151 on good. On mobile-like W had about half of today's resends by the first reading and nine tenths by the second. 15 pages kept the machine 66 % busy, with single seconds above 90 %.

## The first look, what it showed

Eight rounds on 2026-12-31, 60000 to 60301 as set above. **None is void and none was replaced.** The machine was 33 to 45 % busy at 7 pages and 69 and 71 % at 15. There, 13 and 10 of 122 seconds were above 90 %, so 15 pages fit, but not with room to spare. What the replay says is calculated, and so are the drop rules; the rest is measured. **No round was run without the recording**, so its own cost is not measured; matching the text takes about 6 µs a frame (measured apart).

### What drops

| Rule                                                    | Limit               | First reading, which decides | Second reading | Result       |
| ------------------------------------------------------- | ------------------- | ---------------------------: | -------------: | ------------ |
| W's resends on mobile-like, against today's             | two thirds          |            25 % (121 of 486) |           50 % | **W stays**  |
| W's resends on poor, against today's                    | one third           |              7 % (42 of 567) |            8 % | **W stays**  |
| Sends at 15 pages for which WH would end RTC before 3 s | at least two thirds |          38 % (386 of 1,022) |           38 % | **WH drops** |

- **WH misses its limit in both rounds,** 29 and 46 %. The median learned wait there is 1.3 and 0.8 s, not under 0.75 s. A message waits for the slowest of about 13 players. The busy machine is part of it, but not all: of those sent while the machine was below 80 % busy from 2 s before to 1 s after, 40 and 52 % would end in time.
- **W and WH do the same on mobile-like and poor,** since the learned wait there is above 2 s.
- **On the good network W does little:** 77 resends against 105 at 7 pages, 98 against 141 at 15. That is where today's late copies are, and it was expected.
- **Left to compare are today, F and W.** Whether to build them is the maintainer's question, and it has to name the server's writes, F's and W's.

**How far the replay can be trusted.** With today's rule it gives the number of resends really sent for 3,322 of 3,353 messages. That shows that it keeps its books right, not that it foretells W: the confirmations are those of a room under today's rule. An agent that did not make it built it again from the written rule, with the same figures. No reading that fits the rule turned a decision. The nearest was the second one, W on mobile-like at 50 % where the limit is 67 %.

**What W's few resends mean on poor:** for 166 of 199 messages the learned wait is 8 s, so W sends nothing again and leaves them to the server at 8 s. There it is close to F with a later hand-over. **What it loses:** of the messages that a resend did bring to somebody, W sends none again for 9 of 11 on poor and for 11 of 47 on mobile-like. Those players would wait for the server.

### Were today's resends needless

| Of 100 resends                                                                            | Good, 7 | Good, 15 | Mobile-like |     Poor |
| ----------------------------------------------------------------------------------------- | ------: | -------: | ----------: | -------: |
| Resends, and for 100 messages                                                             | 111, 10 |  141, 14 |     492, 45 | 578, 207 |
| Somebody had the message first through it                                                 |      27 |       17 |          10 |        2 |
| **Needless as defined above: nobody did**                                                 |  **73** |   **83** |      **90** |   **98** |
| - all who owed had it already, or it was under way from an earlier copy, or they had left |      10 |       10 |          81 |       24 |
| - tried in vain: it came by a later try or the server, or never                           |      63 |       73 |           9 |       74 |

- **On mobile-like the wait is too short.** Four of five resends were for somebody who had the message or was about to get it. That is what W is for.
- **On the good network the wait is not the fault.** Most resends there go to somebody no copy reaches yet, a joiner or one who is leaving. A longer wait saves some of them and repairs nobody sooner.
- **On poor "in vain" mostly means that no copy was written.** The server was first at a player 729 times. In 230 of these an RTC copy came later, 2 to 3 s at the median. In 488 of the other 499 no page ever wrote a copy to that player. The next part shows why that may be.

### A relay that tries again and again

**Found by the agent that checked the figures, and counted again here.** On the bad networks one relaying page a round tries copies again without writing any:

| Round             | Tries that found a channel not ready, all pages | Of these one page | How busy its main thread was |
| ----------------- | ----------------------------------------------: | ----------------: | ---------------------------: |
| Good, all four    |                                     3 to 6 each |                   |                              |
| Mobile-like 60200 |                                           4,071 |             3,825 |                         40 % |
| Mobile-like 60201 |                                           1,992 |             1,776 |                         26 % |
| Poor 60300        |                                          26,376 |            23,905 |                         44 % |
| Poor 60301        |                                          16,550 |            16,028 |                         48 % |

**It is not one copy spinning, and not the 1 ms wait of `rtc-held-child-copies.ts:288`,** as this page first said. Counted copy by copy, no try of these four rounds follows the last within 5 ms. Each copy asks again after 50 to 70 ms at the median, and up to 94 copies wait at once. The next part finds out why.

### The full channel: what is run, set before the runs

Asked by the coordinating session, evidence only; no change of the product, no pull request. A trial round (91000, poor, not counted) wrote down the product's own words for each refusal: 5,808 of 5,811 were "RTC channel ... is backpressured", with 65,692 to 66,775 bytes held where the limit is 65,536.

**The rounds:** poor, 7 pages, all settings as in the first look, numbers 61000 and 61001, each run three ways one after the other, in turning order:

- **A:** newest `main`, e8ea4cf38.
- **B:** ae5320929, the commit before #1399.
- **C:** as A, but a copy that finds its channel full asks again after 500 ms in place of 50. A switch in the harness, by a patch of `RtcOutboundSubmission` in the page.

**Read as follows.** It is **new** with #1399 if B has under a tenth of A's refusals in both rounds. The tries **cost** the page if the main thread of the page with most refusals is lower with C than with A in both rounds. Pairs later than 3 s, hand-overs and missed pairs are told for all, but two rounds cannot decide them. The void rules are those of the first look.

**The test's bound, set before it is written:** while a channel stays full, a waiting copy may ask at most once a second, and once more when the channel has room again.

### The full channel: what was found

Six rounds on 2026-12-31, none void. Measured, if not marked otherwise.

**1. Which check refuses.** `isBackPressured` in `qrtc-data-channel.ts:1261`: the channel holds 64 KiB or more. `deferBackpressuredSend` in `rtc-outbound-submission.ts` then answers `not-ready` with `AL_SUBMISSION_NOT_READY_RETRY_MS`, 50 ms. In the rounds of `main` that is 23,829 of the 24,134 refused tries of the trial's messages, each with 65,542 to 67,393 bytes held. The 1 ms wait of a held copy caused 17. Confirmations that find the channel full ask the same way and are the larger part, 98,679 answers of 122,508. **It is ruled so:** D185, "submission answers `not-ready` with a 50 ms retry on both carriers".

**2. The test.** `packages/tests/shared/multicast/rtc-relay-full-channel-retries.test.ts`: product code from the arriving frame on, fake timers, a relay with five copies for a child whose channel is full for ten seconds. **1,015 refused tries where the bound set before is 55.** It stands as an expected failure, so that the suite stays green. All five copies leave once there is room, which is a test of its own. Tried in a scratch copy with another wait: 105 at 500 ms, and the bound holds at 1 s.

**3. It is not new.** The commit before #1399 fails the test with the same 1,015, and its rounds had 107,770 answers against 122,508.

| Poor, 7 pages, rounds 61000 and 61001       | A: `main`     | B: before #1399 | C: `main`, 500 ms |
| ------------------------------------------- | ------------- | --------------- | ----------------- |
| Answers "full", confirmations included      | 46,022 76,486 | 58,531 49,239   | 5,648 9,528       |
| Main thread of the page with most of them   | 20 % 27 %     | 46 % 51 %       | 7 % 20 %          |
| Main thread of all pages together, seconds  | 72 57         | 92 75           | 43 37             |
| Pairs later than 3 s                        | 51 % 48 %     | 43 % 49 %       | 51 % 59 %         |
| Hand-overs at the end of RTC                | 85 78         | 78 87           | 85 94             |
| Missed among the counted pairs, given twice | 0 0           | 0 0             | 0 0               |

**4. What it costs: processor time. Whether it costs more, two rounds cannot tell.** With the longer wait, the busiest page and all pages together were busy for less time in both rounds, all pages by 39 and 36 %. By the rule set before, the tries cost the page. Part of that is the recording's own work at each answer, not measured. Pairs later than 3 s and hand-overs were no better with C, and in one round worse, 59 against 48 % and 94 against 78.

**The channels seem to stand still. (They do not: [the browser's number does](#why-the-links-stand-still-they-do-not-the-browsers-number-does), as found the same day.)** On `main` 95 and 97 % of the answers came while the channel's held bytes had not changed by one byte for more than 3 s, up to 29 s at a stretch. The stalls that the poor network makes last 5 s at most. The links are not dead: frames came the other way meanwhile, and some sent before still came out. Why they stand so long is **not known**. A sender that backs off after repeated losses would fit; that is a guess. #1514 is about live values while a link stands still, so it meets the same state.

**5. How it ends.** By itself: the channel gets room, or the relay's record ends after 8 s, or the message's life does. Of 262 copies of messages that `main` found refused at least once, 76 left later, after up to 9.8 s. For 173 the player got the message another way, and 11 players had left. Two never came. Their sender had left, but their channel stayed full until the relay's record ended, so the full channel alone would have lost them.

**A second way to lose a copy, found on the way.** Once a relay knows that the sender is gone, it does not send a copy that still waits, though the channel has room again. It is told "Awaiting room session authority" (`resolve-rtc-room-peer-denial.ts:58`) and asks until its record ends.

- **Shown by a test** in the same file, for a closed tab and for a leave alike. **Seen in the rounds** with B and C, where the relay wrote other frames to the same players meanwhile.
- Messages of this kind that somebody who stayed never got: on `main` 2 with 6 players, though for these the full channel is cause enough; before #1399 4 with about 10, with C 2 with 7. They are a part of what is lost at a leave: 5 messages and 19 players on `main`, most of which no relay had.
- **This follows the rulings in force.** D1017 answers "Yes, leave forwarding unchanged" for a sender that leaves, and D1482 keeps it. To change it is the maintainer's question. The relay alone would not do: the next page refuses the frame too once it knows that the sender is gone.
- **The counted pairs of the first look do not hold such losses,** as they count a sender only if they stay. So no mark of the comparison sees them, for any way.

**6. Who else is there.** No open pull request changes `rtc-outbound-submission.ts`, `rtc-held-child-copies.ts` or `compute-rtc-backpressure.ts`. #1514 adds to `qrtc-data-channel.ts` how long bytes have been unsent and does not change the refusal. #1512 gives the overlay manager a view of open channels, #1567 and #1593 are at the WebSocket.

**7. The simplest correction, on paper only.** A wait of its own for a full RTC channel, 1 s in place of 50 ms, in `deferBackpressuredSend` alone. That meets the test's bound; C's 500 ms does not. 1 s was not run in a round.

- **Gain:** with 500 ms, over a third of the pages' processor time on poor. No gain in lateness is shown.
- **Risk:** a copy leaves up to a second after there is room, and so does a confirmation, which is four of five answers. The origin sends again after 2 s, so late confirmations can cause resends. An own message goes to the server after three refusals, about two seconds later than today. To begin with short waits would need the number of tries there, which that place does not have. It departs from D185, so it needs the maintainer.
- **The fuller one:** hold the copies in memory for each channel and wake them when it drains, as `RtcHeldChildCopies` does for a closed one. No asking at all, but more to get wrong.
- **What it would not repair:** late pairs on poor and the lost copies. **Recommended: leave it as it is.**

**How long a player who left stays named.** In the first look until 1.4 s after the leave at most, 0.5 s on good; in these six rounds until 2.2 s. Crashed pages and closed tabs do not differ clearly. So it is the time the news takes, **not a lease running out**. Here the machine closes a crashed page's connection at once; a phone that loses its network would be named for longer, and was not tried.

**For the comparison of F and W.** Only today's way ran, so whether the asking costs F and W the same is not known; they would probably have fewer copies waiting. What matters more is that on poor a resend waits behind everything that is queued on the link already. That speaks for an early hand-over and a short queue rather than for tuning the wait. **This is a conclusion from today's way, not a measurement of F.**

**Checked by a second agent that did not make it.** It counted the figures again and corrected five statements of the first version, among them why the two copies on `main` were lost, the 500 ms, and the reading of D1482. All is worked in. A second trial round (91001, B, 12 s) only checked that the harness runs there.

### Why the links stand still: how it is read, set before the counted runs

Two bare pages, one ordered data channel, messages of 1,400 bytes, **no Rallar code**, Chromium 159. The bench is `tests/playwright/alm/edge-reliable-rtc/standing-link/`. Trial runs came first and changed the question: with delay on the way the sending page is told most of the time that nothing leaves, **while messages keep arriving at the other page**. So the browser's own number, `bufferedAmount`, is on trial as well.

**The ways:** our lane's relay; a second relay written for this, which shares no code with it; and the kernel, two network namespaces with a cable between them. This kernel has no `netem` and cannot delay, so it takes part with loss and stalls only. **The network** is the profile's poor one, whole or with one part left out: its delay, its loss, its stalls, or the overtaking that comes of giving each packet a delay of its own. **Two loads:** the channel kept at 64 KiB by the browser's number, as the product's limit does, and 28 kB a second without a look at it. Eight networks, two loads, seeds 1 to 3, 60 s each.

1. **Our relay is at fault** if, in all three seeds, it carries less than half or more than twice what the other carrier does under the same settings: the second relay for the whole poor network, the kernel without delay.
2. **The browser's number is wrong** where, in all three seeds, more had arrived than the page was told had left in over a tenth of the samples.
3. **A real silence** is one of more than 3 s in which nothing arrives though something is on its way. The browser's own back-off matters if such silences outside the stalls take over a tenth of the time in at least two seeds.
4. **A part of the poor network brings it about** if leaving that part out halves the figure in all three seeds.

### Why the links stand still: they do not, the browser's number does

48 runs on 2026-12-31, read by the rules above. Measured, if not marked otherwise.

| Seeds 1 to 3, channel kept at 64 KiB  | Arrived, kB a second | Page told that nothing leaves | More had arrived than "had left" | Real silence over 3 s |
| ------------------------------------- | -------------------- | ----------------------------- | -------------------------------- | --------------------- |
| Our relay, poor                       | 7.6, 6.3, 10.2       | 99, 99, 96 % of the time      | 93, 93, 86 % of the samples      | 24, 37, 13 %          |
| Second relay, poor                    | 7.4, 8.2, 9.0        | 99, 99, 96 %                  | 90, 81, 94 %                     | 32, 27, 20 %          |
| Second relay, poor, nothing overtakes | 7.1, 7.7, 7.2        | 99, 99, 99 %                  | 82, 93, 84 %                     | 22, 24, 28 %          |
| Second relay, no stalls               | 10.9, 11.6, 11.6     | 98, 98, 93 %                  | 91, 89, 84 %                     | none                  |
| Second relay, no loss                 | 13.3, 11.7, 14.9     | 89, 85, 78 %                  | 81, 90, 91 %                     | 19, 31, 19 %          |
| Our relay, no delay                   | about 1,000          | 9, 19, 10 %                   | 28, 0, 37 %                      | 10, 20, 10 %          |
| Kernel, no delay                      | about 1,000          | 9, 19, 10 %                   | 49, 16, 17 %                     | 10, 20, 10 %          |

The same networks with 28 kB a second offered, whatever the number said, give the same picture ([all 48](alm-edge-reliable-rtc-resend-wait-replay/standing-link/figures.jsonl)).

1. **Our relay is not at fault.** It carries 0.8 to 1.1 times what the second one does, and what the kernel does.
2. **The browser's number is wrong for seconds.** Up to 63 kB more had arrived than the page was told had left. It handed 387 to 614 large packets a run to the relay in the time in which the page was told that nothing left, never more than 3.0 s apart.
3. **Why:** WebRTC tells the page of a drop only after more than 100 KiB, or at zero: `kMinBufferedAmountDiffToTriggerCallback = 100 * 1024` in `pc/sctp_data_channel.cc` (read from a mirror of its main; the commit and the Chrome version that began it were not found). The mark a page sets, `bufferedAmountLowThreshold`, stays in the page's part of the browser. So `bufferedamountlow` came at zero with a mark of 0, 16 and 48 KiB alike. **A limit below 100 KiB is all or nothing.** The coordinating session saw the same steps with a script of its own.
4. **There are real silences too,** 13 to 37 % of the time on poor. All but three of those looked at touch a stall and outlast it, up to 10 s for one of 4.9 s, since the browser then tries again only every 3 s at most. Without stalls there was none. By the rule set before, the back-off outside stalls does not matter.
5. **What makes these links slow is the delay:** 250 ms on average each way and loss leave about 10 kB a second. Without loss it is a quarter to four fifths more, without delay a hundred times.

**In the poor rooms the links also had real work waiting.** In the six rounds 61000 and 61001, only in 1 to 8 % of the refusals had every earlier message copy arrived at that child; confirmations, about half of the bytes, are not in that count. In the 64 KiB rounds of the next part it is 0 to 6 % in six rounds, and 26 and 50 % in two. **In one of those a link hung for 40 s** (62001, p6 to p5) with 66,464 bytes told and no message copy arriving, longer than the bench ever showed. So the bench shows that the number is wrong and the link alive; it does not show that no link in a room ever hangs.

### A higher limit: how it is read, set before the runs

Poor, 7 pages, settings as before, `main` at 8d7f955d3, numbers 62000 to 62002, each twice in turning order: the product's limit of 64 KiB, and 256 KiB by a patch in the page. 256 KiB is more than two of the browser's steps.

1. The wrong number or the low limit **causes the refusals** if they fall under a tenth in all three rounds.
2. It **explains lateness** if the share of pairs later than 3 s falls by 10 points or more in all three rounds. Less is reported and called not shown.
3. **The price** is told for all three: pairs missed and given twice, messages lost when a sender leaves, hand-overs, pairs later than 8 s, the slowest pair, the most bytes unsent. Three rounds do not decide it.

**Added while the first rounds ran and before any figure of them was read,** at the wish of the coordinating session:

- **Eight pairs, 62000 to 62007.** The three rules above stay for the first three. Over all eight, 256 KiB is **less late** or **later** if chance would show such a difference of the share later than 3 s in at most one case of twenty (signs flipped, two-sided). **"No difference"** is said only if the whole range that holds 95 % of 4,000 redraws of the rounds lies within 5 points either way. Anything else is **undecided**.
- **What is lost at a leave:** message copies that a page had written to a channel and that never came out there, for each player who closed the tab or crashed, and of their own messages those that somebody who stayed never got.

### What the wrong number costs: how it is read, set before the runs

The bench of two bare pages again, 60 s, seeds 11 to 15. The sender offers a `live` value every 125 ms and a `command` every second over one ordered, reliable channel, as the product does. While the channel counts as full, only the newest `live` value waits, 1 s at most, and commands wait in order; both ask again every 50 ms. A message has 1,400 bytes, on narrow 5,000. **Networks:** good, poor and narrow (30 kB a second a link) of the profile, through our relay.

**Four signs for "full":** what the page is told, from 64 KiB, as today; the same from 256 KiB; what the other page has not confirmed, from 64 KiB, with the number of bytes received sent back every 100 ms; and the bytes that the transport had not sent by `getStats`, from 64 KiB, read every 100 ms.

1. **Called full although bytes leave:** the share of the time in which the sign says full while the other page went on receiving within the last second. Told for each sign and network.
2. **`live` values:** the share that came within 1 s of being made. A sign **does harm** against another if it is lower in all five seeds.
3. **`command`s:** the share that came within 3 s, and the longest. Read in the same way.
4. **The good network:** if today's sign never says full there, the wrong number does nothing on it.

**A follow-up, set after the 60 runs of the four signs were read and before its own.** Today's sign did better for commands than the true ones at 64 KiB, so the size of the limit is on trial too: `told-16` and `confirmed-16`, the same signs from 16 KiB, on poor and narrow with the same seeds. Read as above: a sign **does harm** against today's if the share of commands within 3 s, or of `live` values within 1 s, is lower in all five seeds, and it is **better** if one of them is higher in all five and the other not lower in all five.

### The higher limit: messages come later

Eight pairs on poor, none void. Measured; the differences and their ranges are calculated. [Figures](alm-edge-reliable-rtc-resend-wait-replay/channel-limit/limit-256.jsonl).

| 256 KiB against 64 KiB                                               | Mean difference | Range of 95 % |     p | By round                                    |
| -------------------------------------------------------------------- | --------------: | ------------: | ----: | ------------------------------------------- |
| **Later than 3 s,** points                                           |       **+12.6** |   8.2 to 16.9 | 0.008 | 13.7, 17.4, 3.7, 4.0, 21.2, 19.2, 12.0, 9.6 |
| Later than 8 s, points                                               |           +17.3 |  11.5 to 22.2 | 0.008 | later in all eight                          |
| Median arrival, seconds                                              |            +2.2 |    1.4 to 3.0 | 0.008 | later in all eight                          |
| Hand-overs at the end of RTC                                         |             +24 |      20 to 28 | 0.008 | more in all eight                           |
| Hand-overs since the channel took nothing                            |             -28 |    -34 to -22 | 0.008 | fewer in all eight                          |
| Main thread of all pages, seconds                                    |             -24 |    -32 to -17 | 0.008 | less in all eight                           |
| At a leave: copies written to a channel that never came out          |             +17 |     0.8 to 34 | 0.125 | undecided                                   |
| At a leave: players who stayed and never got a message of the leaver |            +2.6 |    0.3 to 5.5 | 0.125 | undecided                                   |

- **By the rules: 256 KiB is later.** It does not explain lateness, it adds to it. Nothing was missed among the counted pairs, given twice or told wrongly, with either.
- **The refusals** fell to 0, 19, 0, 64, 0, 71, 3 and 0 % of those with 64 KiB: under a tenth in five rounds of eight. The rule asked for all of the first three, and the second had 19 %. So the links are at times really full too, and the wrong number is not the only cause of the relay that asks again and again.
- **Why the low limit helps** (read from the same rounds, not a test of its own): an own message that is refused three times goes to the server. With 64 KiB 620 pairs went that way within 1.5 s; 95 % of them came by the server, at 0.8 s in the middle, and 8 % later than 3 s. With 256 KiB it was 89. A message that waits for the end of RTC comes at 5.3 s in the middle, and at 7.3 s with 256 KiB, so the longer queue delays those as well.
- **The slowest pair** took 11.0 to 13.6 s with 64 KiB and 10.7 to 13.7 s with 256. The most bytes unsent before a send were 65 kB and 207 to 262 kB.

### What the wrong number costs, and a lower limit

80 runs of the bench, five seeds each: 60 as set before, 20 of the follow-up, which ran four pairs at a time and not eight. **The checking agent ran today's sign and the two of 16 KiB again side by side,** with the same outcome in all five seeds. [All figures](alm-edge-reliable-rtc-resend-wait-replay/standing-link/signs.jsonl). Smallest and largest of the five seeds:

| Sign for "full"                         | Poor: `command` within 3 s | Poor: `live` within 1 s | Narrow: `command` within 3 s | Narrow: `live` within 1 s | Full though bytes leave, poor and narrow |
| --------------------------------------- | -------------------------: | ----------------------: | ---------------------------: | ------------------------: | ---------------------------------------: |
| **Told, 64 KiB: today**                 |                 40 to 56 % |               8 to 19 % |                  98 to 100 % |                  3 to 4 % |                     20 to 31, 45 to 46 % |
| Told, 256 KiB                           |                 14 to 25 % |               3 to 13 % |                          7 % |                       3 % |                     14 to 17, 35 to 36 % |
| Confirmed by the other side, 64 KiB     |                 18 to 25 % |               2 to 15 % |                   93 to 96 % |                       3 % |                     16 to 26, 78 to 83 % |
| Transport's bytes by `getStats`, 64 KiB |                 12 to 23 % |               1 to 14 % |                     5 to 7 % |                       3 % |                      5 to 20, 84 to 89 % |
| **Told, 16 KiB**                        |             **56 to 74 %** |          **22 to 52 %** |                    **100 %** |            **16 to 17 %** |                     19 to 30, 60 to 64 % |
| **Confirmed, 16 KiB**                   |             **67 to 79 %** |          **24 to 38 %** |                    **100 %** |                  **59 %** |                     29 to 40, 97 to 98 % |

- **On the good network the wrong number does nothing:** in no run did any sign say full there, and every `command` came within 3 ms.
- **On poor and narrow today's channel counts as full for 36 to 51 % of the time,** and bytes went on leaving in most of it. On narrow it was mostly not absurd: in 0 to 1 % of those looks less than 16 KiB had not arrived, on poor in 14 to 28 %. Of the `live` values 35 to 50 % were never handed to the channel; that alone is no fault, since on these links the newest is what counts.
- **But the two signs nearer to the truth do worse for `command`s at 64 KiB than the wrong one,** in all five seeds on both networks. Full until empty keeps the queue short by accident. A limit that lets 64 KiB stand keeps them in front of every new message: six seconds on a link of 10 kB a second. What a correct `bufferedAmount` would do was not tested: the confirmed bytes also count what is under way.
- **In this bench the size of the limit is what counts.** At 16 KiB both signs are better than today by the rule set before: `command`s in time and `live` in time higher in all five seeds on poor, and on narrow `live` in all five with `command`s no worse.
- **What the bench is not:** the product. Its `live` keeps the newest value for a second and asks again; the product's typed `live` goes to the server at once when every hop is full, or is refused under `rtc` alone, and `rallar.realtime` has a lane of its own. Its `command`s wait in one line without an end and without a server; the product tries each by itself, for 8 s at most. And it has **no confirmations,** which are 73 % of the refusals in the 64 KiB rooms and about half of the bytes. With 16 KiB they would be refused more often. That could cost what the bench gains.
- `getStats` is no way out: the channel's `bytesSent` counts a message when the page hands it over (read in the source), and the transport's counts repeats and headers, so it runs ahead of the truth.

### Which product decisions read the number

| Place                                                                            | What goes wrong                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The refusal from 64 KiB (`isBackPressured`, `qrtc-data-channel.ts:1261`)         | Refuses until the channel is empty, not until it is below 64 KiB. **Test**                                                                                                                                                                           |
| The low mark of 16 KiB (`bufferedAmountLowThreshold`, `:1038`)                   | Passed unseen. A lane that keeps a waiting value, as `realtime` with the same marks, lets it leave only at zero. **Test**                                                                                                                            |
| Every hop full when a new own message is planned (`compute-rtc-backpressure.ts`) | Says so too long. It decides for priority 0 alone, as a best-effort `live`: that goes to the server at once, or is refused under `rtc` alone. A `command` has priority 5 and goes on. It never happened in the 16 rounds, which send only `command`s |
| The highest unsent bytes seen (`rtc-outbound-submission.ts`)                     | A diagnostic: right as a peak, since it goes up at once                                                                                                                                                                                              |
| Lanes of the game kit from 16 to 256 KiB (`shared-web/game/transport/lanes.ts`)  | Those under 100 KiB as above. Read, not run                                                                                                                                                                                                          |

The test is `packages/tests/shared/webrtc/rtc-data-channel-stepped-unsent-bytes.test.ts`, with a stand-in that tells its bytes as Chromium does. Two expected failures, and a third that holds: a limit of 256 KiB is told in time.

**Which browsers:** the step came into WebRTC on 2024-03-22 (2c1cfd047; its message says it makes `bufferedAmount` "correct"). WebKit's copy has it, so Safari may well do the same; its behaviour was not tried. Firefox has a code of its own without such a step. All three were read in mirrors of their main. The source of the pinned Chromium 159 could not be reached; its behaviour shows the step. The Chrome version that first had it was not found.

### Candidates for a correction, on paper

Nothing is built. Each changes what D184 and D185 rule, so it is the maintainer's to decide.

1. **A lower limit, 16 KiB, by the browser's number.** One figure. In the bench better than today for both kinds on poor and narrow. It depends on the step. What it does in a browser without one was not tried. Costs: more refusals, of confirmations above all; more messages that go to the server early. **That widens how often the registered ALM stores write outside AppInbox on an incoming path, so it would need the maintainer's own answer,** as F and W do. Measured since, below.
2. **What the other side has not confirmed, 16 KiB.** True in every browser, and best on narrow. Costs: the receiving page has to tell how much it got, ten times a second here, or in what it sends anyway; a change on the wire.
3. **A higher limit.** Not recommended: later in all eight rounds, and worst for `command`s in the bench.

**The first was then tried in rooms and is [ruled out](#16-kib-in-rooms-ruled-out-by-repeated-bursts-on-the-good-network):** repeated bursts on the good network come late with it. In this bench the short queue was the gain for both kinds, not the true number.

### What real networks would do, and the earlier figures on poor

- **The profile calls its own figures for poor "chosen",** from #1268: 100 to 400 ms one way, a new draw for each packet, 5 % loss, stalls of 1 to 5 s about every 15 s. No published source stands behind them. **The delay and the loss** make the links slow, about 10 kB a second. **The stalls** make the real silences. **The overtaking** that comes of a new draw for each packet made a small one: without it a link carried 5 to 20 % less, partly since keeping the order adds delay. How common it is on real lines was not looked up.
- **Proposed, not changed:** a cell with the same delay and loss without stalls, to tell the two apart, and a delay with a source.
- **The earlier figures on poor stand as measured.** No broken relay is in them. They show what Chromium does. Firefox would differ, by its source.
- **They may favour a way all the same.** Today's way under `rtc-with-ws-fallback` turns a full channel into an early hand-over to the server, and gains by it. A way without that exit, as the two ends or `rtc` alone, only loses a try. So a comparison on poor between ways with and without a server exit holds for the limit of 64 KiB and not in general. How large that is was not measured.
- **For F:** it hands over after 2 s whatever the channel says, and would need the accident of a full channel less. That is a further reason to compare it. It is still not a measurement of F.

**Checked by an agent that did not make it.** It showed the wrong number again with a relay and a script of its own, and counted all tables again with the same figures. It corrected the reading of the every-hop-full check, the 889 pairs first given above (269 of them had no route), and how far the bench speaks for the product. A trial of 20 s (seed 900) of the four signs came before their counted runs and is not in the figures.

### 16 KiB in rooms: how it is read, set before the runs

Asked by the coordinating session. Newest `main`, unchanged; the limit is set by the same patch in the page, for every channel. Each round is run with 64 and with 16 KiB one after the other, in turning order, the other settings as before.

| Network, pages | A page sends every | Rounds         |
| -------------- | -----------------: | -------------- |
| Poor, 7        |                4 s | 63000 to 63007 |
| Mobile-like, 7 |                1 s | 63100 to 63103 |
| Good, 7        |                1 s | 63200 to 63203 |
| Good, 15       |              2.5 s | 63300 to 63303 |

The void rules are those of the first look; a void round takes its pair with it, and the next number takes its place. Differences are 16 less 64 KiB, by pair.

1. **Truth first.** A pair missed, a message given twice or a wrong end with 16 KiB, in a round where 64 KiB has none, is looked into one by one and told. One that the limit caused **rules 16 KiB out**.
2. **Lost at a leave:** players who stayed and never got a message of somebody who left. Read as 3.
3. **Lateness on poor,** pairs later than 3 s: **sooner** or **later** if chance shows such a difference in at most one case of twenty (signs flipped, two-sided); **no difference** only if the range of 95 % of 4,000 redraws lies within 5 points either way; else **undecided**.
4. **Mobile-like** has four pairs, which cannot prove anything alone: it **points** one way if all four do, else undecided.
5. **On good only harm can show.** The margin is 0.3 points of the pairs later than 3 s, as much as today's whole share. **Harm** if all four pairs are later and the mean is above the margin; **no harm** only if the whole range lies within the margin; else undecided. For 7 and 15 pages apart.
6. **The server's price:** messages handed over, by reason; pairs that the server brought; rows inserted for a message, by table. It is **too dear** by the limit of mark 6: more than a quarter above 64 KiB, or 2.5 rows where that has under five.
7. **Confirmations:** refusals, the time from a player's having a message to the sender's knowing it over RTC, and resends for which everybody who owed had the message.
8. **Large frames,** by reading and a test: if one larger than the limit could never leave, that rules 16 KiB out.
9. **A link that hangs:** a channel on which nothing arrives for 20 s while copies are refused is named with its round. Not searched for.

**Large frames, added after the twenty pairs were read and before these runs.** Good network, 7 pages, 60 s, every page each 10 s, nobody is spared: **64000 and 64001**, sixteen messages of 2,000 bytes in one task, about 60 kB on each link, as a match's start sends; **64100 and 64101**, one message of 55,000 bytes. Each with 64 and with 16 KiB. 16 KiB is **ruled out** if a message is missed, given twice or told wrongly because of it, or if the share later than 3 s rises by more than 0.3 points in both rounds of a kind. Told besides: refusals, messages that go to the server for them, and the time to arrive.

### 16 KiB in rooms: ruled out by repeated bursts on the good network

48 rounds, none void by `computeVoidReasons`, base caee6870b for both limits. That check counts a message's final refusal, not one that is asked again. Read by the words of the void rule, a refusal for a full channel on the good network, all 16 KiB rounds at 15 pages and all four rounds of sixteen messages would be void; they are what is on trial here, so they count. Measured; differences and ranges are calculated. All values by round, with hand-overs by reason and rows by table: [compared](alm-edge-reliable-rtc-resend-wait-replay/channel-limit/rooms-compared.txt).

**The base has not #1593** (dcfebe622, a message's final word after a reconnect), which came to `main` later. In all 48 rounds each page took one ticket for its WebSocket, and every new socket takes a new one, so no page came back over a new connection. It also notes a hand-over a little later than before, alike for both limits. It should not matter here.

**What rules it out: every page sends sixteen `command`s of 2,000 bytes in one task, every 10 s for a minute,** about 57 kB on each link each time, on the good network at 7 pages.

| Good, 7 pages, two rounds each                   | 64 KiB       | 16 KiB           |
| ------------------------------------------------ | ------------ | ---------------- |
| **Sixteen messages in one task: later than 3 s** | **0, 2.2 %** | **19.3, 29.3 %** |
| Median arrival, seconds                          | 0.28, 0.30   | 0.71, 1.29       |
| Handed over because the channel took nothing     | 0, 67        | 161, 155         |
| Counted pairs that the server brought            | 0, 17 %      | 33, 35 %         |
| Resends                                          | 43, 136      | 620, 823         |
| Refusals, confirmations included                 | 535, 978     | 35,397, 57,088   |
| Rows a message                                   | 3.2, 6.0     | 9.8, 11.6        |
| Players who missed a leaver's message            | 0, 0         | 31, 12           |
| One message of 55 kB: later than 3 s             | 1.2, 0 %     | 0.6, 0 %         |

- **By the rule set before, more than 0.3 points in both rounds, 16 KiB is out,** as one figure in the product of today. Of the counted pairs nothing was missed, given twice or told wrongly.
- **One burst is not late.** Of the pairs sent in the first 20 s, 2 of 1,680 came later than 3 s; in the last 10 s it was 57 and 64 %. **So this is no picture of a match's start,** which happens once and in recordings of AR Eye Hunter put 20 to 54 KiB on a link (D1448's plan page). A single start would be somewhat slower with 16 KiB, 0.44 and 0.61 s at the median against 0.34 s, and not late.
- **What builds up is work on one relay.** In each 16 KiB round one page made 96 % of all refusals and was busy for 75 and 79 % of its main thread; the others that stayed 22 to 37 %. Nearly all refusals are of confirmations and of copies it passes on, which do not go to the server after three refusals but ask again every 50 ms, up to 161 times for one copy. That this storm is the cause is read from the counts and not tested. The size of the effect is this machine's, on which all pages share four cores.
- **A single large message is no problem:** a channel that is empty takes any size. A test shows it.
- **Today's 64 KiB has the same edge,** only further out: 2.2 % in one of its two rounds.

**The twenty pairs, one message at a time.** Mean of the rounds, 64 and then 16 KiB:

| Network, pages, pairs | Later than 3 s | Difference, 95 %              | By the rule                                          | Later than 8 s | Pairs by the server | Rows a message | Resends for 100 messages | Players who missed a leaver's message, a round |
| --------------------- | -------------- | ----------------------------- | ---------------------------------------------------- | -------------- | ------------------- | -------------- | ------------------------ | ---------------------------------------------- |
| Poor, 7, eight        | 45.0, 38.6 %   | -6.4 (-11.4 to -0.7), p 0.070 | **Undecided**, towards sooner; fewer lost at a leave | 20.4, 10.4 %   | 44, 45 %            | 25.5, 24.6     | 202, 168                 | 11.6, 4.6                                      |
| Mobile-like, 7, four  | 6.0, 6.4 %     | +0.4 (-1.4 to 2.7)            | **Undecided**                                        | 0.3, 0.6 %     | 7, 12 %             | 6.6, 7.9       | 48, 58                   | 7.8, 5.0                                       |
| Good, 7, four         | 0.49, 0.61 %   | +0.12 (0.01 to 0.23)          | **No harm**                                          | 0.48, 0.59 %   | 2, 2 %              | 5.1, 5.1       | 13, 14                   | 1.3, 1.8                                       |
| Good, 15, four        | 0.58, 0.51 %   | -0.08 (-0.12 to -0.04)        | **No harm**                                          | 0.57, 0.50 %   | 1, 2 %              | 7.9, 8.0       | 18, 18                   | 1.0, 1.0                                       |

- **Truth:** no pair missed, nothing given twice, no wrong `acknowledged` and no wrong `failed` in any of the 40.
- **On poor fewer messages are lost at a leave,** by the rule set for it (p 0.039). Pairs later than 8 s fell by half as well (-10 points, p 0.016), which had not been named to decide.
- **On mobile-like the price is the server's:** 19 % more rows a message, 9 to 36 % by round, under the limit of a quarter on the mean; nearly twice the pairs over the server; 21 s more of the pages' main thread; more than twice the refused confirmations. All four pairs point that way.
- **Confirmations** did not come later in a way that shows, on any network. Resends for messages that everybody had rose on poor in six of eight rounds and on mobile-like in one of four.
- **Links that hung** for over 20 s: two rounds with 64 KiB (63000, 63004) and one with 16 (63002), all on poor. The cause is still open.
- **Not in these rooms: `live` values.** All messages are `command`s. Since 16 KiB is out, no run with `live` is proposed.

**What is left of the idea.** A short queue is good for a slow link and bad for a relay with much to pass on. It would take a limit that follows the link, a waiting line in the page in place of refusals, or a cheaper way for a relay to ask again. The last could be tried soonest, since the harness has a switch for that wait. **Not recommended before F.**

### F, W and 16 KiB side by side

"Earlier" is the [early hand-over trial](alm-edge-reliable-rtc-early-handover.md) of 2026-12-26 and 27, before #1473: it handed over to the whole room, on an older base. Its figures and those of today's rounds are not of the same runs.

|                        | **F:** no resend, server after 2 s                                                                                                                                                                                                        | **W:** learned wait                                                                  | **16 KiB:** lower limit                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Poor, 7                | Sooner: 409 pairs later than 3 s against today's 1,429, or 14 against 46 % (measured, earlier)                                                                                                                                            | 7 % of today's resends, 8 % by the stricter reading (calculated). Lateness unknown   | Later than 3 s 39 against 45 %, undecided; later than 8 s 10 against 20 %; fewer lost at a leave (measured) |
| Mobile-like, 7         | **Sooner: 2 pairs later than 3 s in five rounds,** one resend 361 on the same seeds, today 563 in six other rounds (measured, earlier, not in turning order)                                                                              | 25 % of today's resends, 50 % by the stricter reading (calculated). Lateness unknown | No gain shown (measured)                                                                                    |
| Good, 7 and 15         | No pair later than 3 s in the valid rounds; at 7 pages five rounds, not in turning order (measured, earlier)                                                                                                                              | No gain expected (calculated)                                                        | No harm one message at a time; repeated bursts of all pages: 19 and 29 % late (measured)                    |
| Good, 30               | Later than today: 59 against 29 pairs (measured, earlier)                                                                                                                                                                                 | Unknown                                                                              | Unknown                                                                                                     |
| **Truth**              | **Two of seven runs at 15 pages collapsed and missed 29 and 719 pairs,** one of 14 today without a missed pair. Within chance (p 0.25), not cleared (measured, earlier). In another trial one of 36 runs of today collapsed and missed 31 | Unknown                                                                              | No counted pair missed in 48 rounds (24 with 16 KiB)                                                        |
| **The server's price** | Hand-overs at the end of RTC on mobile-like 3.6 times today's; 2 to 5 rows a message more (calculated)                                                                                                                                    | Those hand-overs 1.1 to 2.1 times today's on mobile-like (calculated)                | Rows a message: 19 % more on mobile-like, 2 to 3 times with repeated bursts, 4 % fewer on poor (measured)   |
| Code                   | Under 30 lines (assumed; one resend took 29)                                                                                                                                                                                              | About 200 lines (assumed)                                                            | One figure                                                                                                  |
| Main risk              | Lost pairs in a collapse from 15 pages on; a silent server                                                                                                                                                                                | Repairs a lost copy later after a slow phase; a silent server once the wait is 8 s   | One relay overrun by copies that ask again                                                                  |
| Not measured           | Anything since #1473, which hands over to the missing players only; a silent server                                                                                                                                                       | Everything but the replay                                                            | `live`, 30 pages                                                                                            |
| Standing               | **Best case for a trial, with truth at 15 pages as its first mark**                                                                                                                                                                       | Second: fewer resends, no sign yet that anything comes sooner                        | **Out**                                                                                                     |

**All three can make the ALM stores write more often outside AppInbox;** 16 KiB did not on poor. They add no write place and no kind of row, but messages go to the server more often, and with them the rows of the registered ALM stores (`alm-inbound-admission`, `alm-receipt-record`, `alm-outbound-admission`) on an incoming path. This repository treats that as widening a write, so each needs the maintainer's own answer before it is built. 16 KiB would also change D184 and D185.

**Recounted by an agent that did not make it.** All figures of the rounds came out the same but one, corrected above. It corrected the reading of the bursts, and two cells for F that this page had wrong: that mobile-like had not been measured, and that the collapses had cost only time.

### Confirmation times

From the first copy leaving to a player's confirmation over RTC; later ones than 8 s cannot be seen, as RTC has ended.

| Network, pages |  Median, s | 95 of 100, s | 99 of 100, s | Later than 2 s |
| -------------- | ---------: | -----------: | -----------: | -------------: |
| Good, 7        | 0.03, 0.04 |   0.08, 0.10 |   0.13, 0.19 |    37 of 6,073 |
| **Good, 15**   | 0.15, 0.11 |   0.73, 0.35 |   1.32, 0.53 |   67 of 13,560 |
| Mobile-like, 7 | 0.85, 0.74 |     4.3, 3.5 |     6.3, 5.5 |   853 of 4,977 |
| Poor, 7        |   3.0, 4.2 |     7.3, 7.7 |     7.6, 8.0 |     190 of 260 |

The two figures are the two rounds. At 15 pages the last player of a message confirms after 0.32 and 0.20 s at the median, and 1.0 and 0.5 s for 95 of 100. On poor only 11 of 279 messages were confirmed by all over RTC.

### When the server took over

| Of all messages                                                     |     Good, 7 |    Good, 15 |  Mobile-like |       Poor |
| ------------------------------------------------------------------- | ----------: | ----------: | -----------: | ---------: |
| At the end of RTC, after 8 s                                        | 46 of 1,143 | 67 of 1,029 | 101 of 1,091 | 180 of 279 |
| - of these needless: all had it, it was under way, or they had left |          30 |          35 |           92 |         44 |
| - only for players who had left                                     |          29 |          30 |           84 |          4 |
| For another reason: no route, or no open channel                    |          12 |           7 |           90 |         80 |
| Rows inserted for a message, all causes                             |         4.9 |         7.8 |          6.3 |         25 |
| **Calculated:** hand-overs at the end of RTC with F                 |          79 |          88 |      **368** |        196 |
| - of these needless, counted as above                               |          23 |          31 |          305 |         48 |
| **Calculated:** the same with W, first and second reading           |      46, 46 |      69, 69 | **111, 209** |   180, 182 |

- **Many hand-overs are only for somebody who is gone:** 147 of 394, and on mobile-like 84 of 101. No rule for the wait changes that. In 89 of the 147 all of them had left before the message was sent, so the sender's list of the room was behind. A finding of its own.
- **F's price is now visible.** On mobile-like it would hand over 368 times at the end of RTC, today 101. With the 90 for other reasons on both sides that is 2.4 times as often. Five of six of them would be needless. On poor it hands over almost everything, as today does already.
- **W is not free of it either:** 111 on mobile-like by the first reading and 209 by the second.
- **Those "for another reason" were not all at once,** as the text before the rounds says: 18 of 90 on mobile-like and 17 of 80 on poor came after 1.9 to 6.3 s, some after resends. They are left out of the replay. With them in, W is at 24 and 6 %.
- **Rows for one hand-over could not be read from these rounds.** Fitted to the rows of each 5 s it comes out between 8 and 26, by how the times are cut. D1378 measured 19 for a `command` through the server at 7 players. With 19, F would insert 4 to 5 rows a message more on mobile-like, and with 8 about 2. Mark 6 allows a quarter more than today's 6.3, so about 1.6. **F would probably miss it there** (calculated).

### For the plan's larger question: today's way on the bad networks

| Two rounds together                                  |    Mobile-like |             Poor |
| ---------------------------------------------------- | -------------: | ---------------: |
| Counted pairs                                        |          3,115 |            1,039 |
| Missed                                               |              0 |                0 |
| Given twice to the application                       |              0 |                0 |
| Told `acknowledged`, though a counted pair missed it |              0 |                0 |
| Told undelivered, though everybody had it and stayed |              0 |                0 |
| The same, but one of them left before the end        |              0 |                4 |
| **Later than 3 s**                                   | **2.4 %** (76) | **51.7 %** (537) |
| Later than 8 s                                       |              3 |              264 |

No missed pair in 3,115 or 1,039 means, at 95 %, fewer than about 1 and 3 in 1,000 if misses were independent. They come in bursts, so the true limit is wider. On the good network nothing was missed, repeated or told wrongly either, and 0.3 % of the pairs were later than 3 s, at 7 (16 of 5,104) and at 15 pages (38 of 12,604). Each of these was later than 8 s, so after RTC had ended.

### What two rounds a room cannot show

- **Nothing about rare things:** a collapse at 15 pages (one round of 14 before), a wrong end, a missed pair.
- **Not whether W is later.** The replay moves confirmations; it does not say what a player would have seen. Marks 3, 4 and 9 stay open.
- **Not what fewer resends do to the network.** The times are those of a room full of today's resends. On poor that hides the most: 260 confirmations are all there is to learn from.
- **How much rounds differ:** 39 and 72 resends in the two good rounds at 7 pages, 279 and 213 on mobile-like. The margins of the marks need the full number of rounds.
- **The bad network starts at the first message,** and pages of one machine have no slow phones among them.
- **On poor few people come and go.** Leaves and joins take turns every 6.5 s, so each comes every 13 s, and not both every 6.5 s as the text before the rounds says. On poor joining took so long that there were only 4 leaves with 4 and 3 joins, against 7 and 6 elsewhere. In 60300 the last player came in only after the sending had ended.

### The full uplink: what it would take

It was not among the eight. The profile's `narrow` caps **each link** at 30 kB/s; a full uplink is one cap for all that a page sends, its links and its WebSocket together. The relays here have no such shared cap. Two ways: a shared budget for each page in the trial's relays, or a network of its own for each page, as the stand of #1567 has it (`player-networks.ts` there: a namespace for each player with one shaped queue, upload only if wanted). The second exists and is the truer one; it needs root and `tc`, which this container was not asked for. After that one round of the first look, then 8 for each way if at least half of a page's further copies are resends after a wait.

### Files

[The figures of each round](alm-edge-reliable-rtc-resend-wait-replay/first-look/figures.jsonl) and the whole records, packed with Brotli, are beside this page. `npx tsx tests/playwright/alm/edge-reliable-rtc/resend-wait/main.ts <files>` gives the figures again.

**Changes after the rounds,** none of them to the two rules, their counts or the replay's way of deciding: "it came by another copy later" is split into a copy sent before the resend, and a later one. Tries that wrote no copy no longer count as resends (17 on mobile-like, 13 on poor). "Needless" is counted alike for today and for the replayed ways. The analysis also reads the packed files.

## Later: over `ws` alone

A proposal of the Adaptive ALM session, passed on by the coordinating one; nothing is built, and the trial's scope stays.

**Finding: the end has to move, not the wait between tries.** The harm there is a wrong `failed`, and W does not cure it. Read from ten recorded runs of three players of whom one has a narrow path (#1567, `runs/narrow/ws-A-1` to `-10` at efdc23502): in each, 63 to 97 of that player's 108 to 144 `command`s that both others got were told `failed` (measured there, recounted here). **All but one of 792 end 8.0 s after the send**, while one in two such commands takes 2.7 to 4.8 s and one in ten more than 12 s. W ends at 8 s as well. A longer wait inside the same 8 s changes the copies and not the verdict.

**What it would take:** the end has to follow the measured times too, up to the message's life. Over `ws` the server sends again and not the page (`compute-ws-queue-box-server-live-resend-entry.ts`), so either the server learns a wait for each player, which goes against "only the sending page adapts", or the page only decides later when to call it failed. The second is smaller, close to their way P, and a trial of its own. Their tables hold when each message came and ended, not when single confirmations came; that would be needed for each player and message, with the time and the number of the server's tries.

**For a first pilot they ask to watch:** the outbound work for a copy at five players, ordered commands with one weak player, wrong `acknowledged`. A slow socket's queue on the server shows itself over ten minutes, not two (#1513, D1447, as reported).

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

| Danger                                     | What the rule does, and what is left                                                                                                                                                                                                                                 |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needless resends                           | At least 2 s and a kept doubling. Left: one for each message under way when a long stall begins                                                                                                                                                                      |
| **Late repairs: W's price**                | After a slow phase a copy that is really lost is repaired after 4 s, or by the server at 8 s, until the next sample. The replay has too few losses to show it                                                                                                        |
| **A silent server**                        | Today three resends over RTC repair a lost copy without a server. F has none, WH can end RTC before its second, and **W has none left either once the wait is 8 s**. Whatever they hand over then goes to a server that does not answer. Judged by a cell of its own |
| A burst after a stall                      | All open messages run out together, as today. Each is sent again once, and later ones wait longer                                                                                                                                                                    |
| Very different networks in one room        | A message waits for its slowest player. In a room with one slow player a joiner is repaired later than today, and WH hands over at 8 s for all                                                                                                                       |
| Never learning                             | Above 8 s no sample can come, as RTC has ended. The wait stays at 8 s: no resends, the server at 8 s as today                                                                                                                                                        |
| A relay's own wait                         | Stays 2 s with three tries. It fits only because RTC ends at 8 s                                                                                                                                                                                                     |
| **An earlier hand-over feeds an overload** | For WH and the rival. Collapses were seen, within chance of today's. WH goes back to 8 s when confirmations slow down; whether that is enough is not shown                                                                                                           |
| A player leaves before confirming          | Their miss goes with them. Their message is still sent again, as today                                                                                                                                                                                               |
| A short-lived message                      | `L` is at most half its life, so the doubling alone never keeps it from being sent again. With less than 8 s to live it may end before a hand-over, as today                                                                                                         |

## The work of Adaptive ALM

**Reported on 2026-12-31:** the maintainer stopped #1512 ("Stop this version"); its record is to be `docs/decisions/alm/d1446.md` and was not found on a branch yet. If it stands, the four places below fall away.

**The owner of #1512 agrees with the split:** they decide when a wait starts and what a queued copy costs, this trial how long it is; nobody else works on a measured wait. By its own rules #1512's form B did not pass, and a second trial of it is set, so **this trial does not count on it.** B would widen what `attempt-deadline/` already does on `main`. From the code the split holds, with four places to settle if both ever meet:

1. **The end.** B keeps a message while a copy waits at an open, full channel, up to 30 s. Here RTC ends at 8 s. Proposed: a copy that still waits moves the end.
2. **What a resend leaves out.** B sends no second copy where one left less than `timeoutMs` ago. After a doubling that has to be the present wait.
3. **The time between tries.** `computeALOutboundAttemptDeadline` in that folder adds the same `timeoutMs` each time. A growing wait can be set by its caller; that has to be shown in the build, or agreed with them.
4. **Its way P**, a measured wait for `rtc` alone, aims at fewer false `failed` and ends up to 30 s later. That is another trial. What both could share is the estimate.

**Related trials:** #1567 tests 10 s in place of 2 s on the server's WebSocket copies to a full connection, the same question on another path. No figures yet.

**Rulings**

- **D828, "Keep 2 s, state the limit (Recommended)", does not cover this 2 s.** It asked "does the 2 s floor stay?" after a run of room sends through the server, and stands under "The live-path resend's plan". The limit it states is the server's: "When ACK counting on the server runs more than one ACK timeout behind, the resend sends copies again" (`docs/rallar-alm-limits.md:412`). It rules the server's resend, which stays here. It is no ruling on the origin's wait over RTC.
- **When it may land.** The [plan's](alm-adaptiveness.md) ruling 4 put adaptive behaviour after ALM 1.0. D1449 replaced it on 2026-12-28: "I think we should go ahead with the adaptive behavior into main once the evidence is clear and the branches are green. We don't have to wait for 1.0 cleared." (`docs/decisions/alm/d1449.md` and the plan's own note, both on `claude/quiet-empty-inbound-store`, #1524; not yet on `main`.)
- **Still binding:** an app's figure is a target within bounds (ruling 1); only the sending page adapts (section 5.5); the figures are fixed at admission and recorded with the message (principle 4).
- D262 found no gain in an adaptive retry, one more reason for a fixed rival. The plan's open question 10, what moves a wait up when a slow path gives no samples, is answered by the kept doubling.

## The comparison

**On the bad networks and at 15 pages this is replaced by [one trial of four ways](alm-edge-reliable-rtc-joint-trial.md)** (rules only, 2026-12-31): today, today with bundling, F, and the two ends with joined confirmations. What stands here stays for W, for the silent server and for the marks that page takes over.

### First, before anything is built

**Done on 2026-12-31, without the full uplink:** [what it showed](#the-first-look-what-it-showed). WH is out of what follows.

Two browser rounds each of today's code at 7 and 15 pages on the good and at 7 on the two bad networks, and one at 7 with full uplinks of 500 kbit/s, all over `rtc-with-ws-fallback`.

**To record for each copy:** the message, its sender and the next page; the time it was handed to the link and the time it left; the bytes then unsent on that link; the try, and **why it was written**: first copy, resend after a receipt wait, repair that a refusal asked for, new layout, or passed on for another page. The product's attempt ids already tell the first two apart (`resolveALOutboundAttemptDispatchKind`), but a queued message claimed again reads as a first copy, so a second such id for one message counts as a resend. **For each message:** when each confirmation came, when each player got it, when the server took over. The replay then has joins, leaves and relays in it.

- **W and WH are dropped** if W's resends there are above two thirds of today's on mobile-like, or above one third on poor. Whether F alone is still worth comparing is asked again then.
- **The full uplink becomes a judged cell** if at least half of the further copies of a page's own messages there are resends after a receipt wait. Below that the wait is not their cause.
- **WH is dropped** if fewer than two thirds of the sends at 15 pages would end RTC before 3 s, so `L` under 0.75 s. It could not hold mark 4 then. All that is known is that `acknowledged` takes 0.37 s at the median there, and 1.7 s at 30 pages (measured).

### The ways

| Way               | What it is                                                                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **T**             | Today, as `main` then is                                                                                                                                                                                                                                                                                                 |
| **F**, best fixed | No resend over RTC, the server after 2 s. One setting for every network, and the best measured one. Needs the small change of the [early hand-over trial](alm-edge-reliable-rtc-early-handover.md) (29 lines there for one resend; F needs none), since `qos.retry` of 0 would also stop the resends after the hand-over |
| **W**, **WH**     | As above                                                                                                                                                                                                                                                                                                                 |

The other fixed waits are not run again. 0.5 s with the server at 1.5 s gave no pair later than 3 s on the good network (bench, two rounds at 7 pages and one at 15; the "Fairness" part of the comparison page on `claude/alm-large-room-today`), but resends far more than today on the bad ones (calculated). 4 s leaves joiners waiting.

### The runs

| Where                       | Network, pages                                 | Rounds | Judges                                 |
| --------------------------- | ---------------------------------------------- | -----: | -------------------------------------- |
| Browsers                    | Good, 7                                        |     10 | Lateness                               |
| Browsers                    | Good, 15                                       |     20 | Lateness, and collapses                |
| Browsers                    | Good, 30                                       |      4 | A hint only                            |
| Browsers                    | Mobile-like, 7                                 |      8 | Needless copies, lateness              |
| Browsers                    | Poor, 7                                        |      8 | The same                               |
| Browsers                    | **Silent server:** mobile-like, 7, and poor, 7 |  6, 20 | **Truth. It decides**                  |
| Browsers, API on PostgreSQL | Good, 15, and poor, 7                          |   5, 5 | The server's cost                      |
| Browsers                    | Full uplinks, 7, if the first look says so     |      8 | Needless copies, lateness              |
| Bench                       | Good, 7 and 15                                 | 40, 20 | Truth, traffic, and why pairs are late |
| Bench                       | Good, 30, 50, 100, one sender and all          |      5 | Truth, traffic, the busiest page, rows |

- **The silent server:** from 30 to 60 s after the first message the relay before the server passes nothing on in either direction, for all pages, and the connections stay open. Nobody joins or leaves from 8 s before it until 30 s after it. Two networks, since mobile-like sends four times as many messages and on poor W's wait has grown. Poor needs 20 rounds: with 6, two equal ways would come out undecided one time in three, with 20 about 3 in 100 (simulated with independent misses, so rather more often). The need for this cell is measured: with one player's server connection silent for 30 s, an earlier form that leaned on the server missed 106 of 900 `command` copies, today 24 (`playground/alm/alm-server-path-hold-comparison.md`, D1378). The Adaptive ALM session also names 165 missed against 68 today; that figure was not found on a page.
- **The bench flatters WH and F from 15 pages on.** Its pages take no time, so confirmations stay fast. It judges neither bad networks nor busy pages.
- 86 browser rounds of four ways are 344 runs of 122 s, 11.7 hours without forming the rooms (calculated). The full uplink would add 32 runs.
- The ways of a round share a new seed, and their order turns. Joins, leaves, size and pace are those of the [early hand-over](alm-edge-reliable-rtc-early-handover.md#the-settings-set-before-the-runs), half of the leavers closing the tab. The network changes at the first message, so learning is part of what is measured.
- **Void**, with all ways of its round: a machine more than 90 % busy, a rate refusal, traffic beside the relays, or on the good network a refusal for a full channel. Replaced once by the next seed. Reported by the way that was too busy, since hand-overs may be the cause.
- The first look also sets the final number of rounds and counts for nothing else. Somebody who does not know the ways recomputes the figures.
- **Why the full uplink:** the session of #1514 counted 377 receipted `rtc` messages of the page with most links, at 500 kbit/s and 7 players: 1,702 first and 1,125 further copies, 7.5 a message (measured, five runs, not recounted). "First" is itself taken from the number of links. Three further copies a message would fit three resends, but its files hold neither a copy's time nor its cause.

**A needless copy** is a resend over RTC, or a copy from the server after a hand-over, for a recipient who already had the message. The two are also shown apart, since F has only the second kind. **What decides:** on the bad networks needless copies for each message, on the good one pairs later than 3 s.

### Marks, set before any run

Against T, by round. **A gain** counts when chance would show it in at most one case of twenty: p at most 0.05, one-sided, by flipping the signs of the differences between rounds. **"Not worse"** needs more than a missing p value, since too few runs would let anything pass: the whole range that holds 95 % of 4,000 redraws of the rounds has to lie inside the margin. If it lies wholly outside, the mark is missed. Else it is undecided.

| No. | Mark                                                                                                                                                                                                                                                                      | Margin or limit                                                                          |
| --: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
|   1 | **Truth, server answering:** misses no pair where T misses none, gives nothing twice, tells no wrong `acknowledged`                                                                                                                                                       | None: one case fails                                                                     |
|     | Told undelivered though everybody had it                                                                                                                                                                                                                                  | 1 point of the messages                                                                  |
|   2 | **Fewer needless copies** on mobile-like and on poor; on full uplinks if judged                                                                                                                                                                                           | At most two thirds of T's on mobile-like and full uplinks, one third on poor, and a gain |
|   3 | **Not later anywhere:** share later than 3 s on good, 5 s on mobile-like and full uplinks, 15 s on poor                                                                                                                                                                   | 0.1 point on good, 1 point elsewhere                                                     |
|     | 99th percentile                                                                                                                                                                                                                                                           | A quarter above T's                                                                      |
|   4 | **Sooner on good:** pairs later than 3 s, at 7 and at 15 pages                                                                                                                                                                                                            | At most one third of T's, and a gain                                                     |
|   5 | **Traffic:** the busiest page, all RTC bytes, the server's copies                                                                                                                                                                                                         | A quarter above T's. Where T has under two server copies a message, half a copy more     |
|   6 | **The server's cost:** processor time of the API and of the database, and rows inserted, each for a message                                                                                                                                                               | A quarter above T's. Where T inserts under five rows a message, two and a half more      |
|   7 | **Collapses at 15 pages,** more than 1,000 pairs later than 3 s, void rounds included                                                                                                                                                                                     | 20 points of the rounds                                                                  |
|   8 | **Silent server:** pairs missed, of those sent from 8 s before the silence to its end; no wrong `acknowledged`, nothing twice                                                                                                                                             | 1 point; none                                                                            |
|   9 | **A lone lost copy on a good network** gets its first repair no later than today, if nobody the message names had a miss since their last sample, or passed one on to a newcomer. **No `command` reaches its deadline without a second try because its wait had doubled** | Tests, not runs                                                                          |

- The slowest pair is reported and has no mark, since one value has no range. So is how often a longer wait delayed a repair.
- **Collapses:** 20 points is wide, and with 20 rounds a way equal to today still comes out undecided about one time in four. A real harm of 20 points would almost never show as missed, only as undecided (calculated for one collapse in 14 today). The result says so.
- **A round in which any way collapsed** is left out of marks 3 and 4 for all ways, judged by mark 7 and reported. One collapse holds more late pairs than all other rounds together.
- If the first look shows that a margin cannot be reached with these rounds, rounds are added before the first counted one, or the mark is said to stay undecided.

**First each way alone:** it **fails** if it clearly misses a mark, truth first; else it is **undecided** if a mark cannot be judged; else it **holds**.

**Then the first line that fits** (WH is out since the first look; read these without it):

| No. | Result                                                 | Verdict                                                                                     |
| --: | ------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
|   1 | F, W or WH hold all nine                               | The simplest of them: F, then W, then WH. A later one only if it is better                  |
|   2 | F holds all, but for marks 5 or 6 at 30 pages and more | A way for rooms up to 15, reported with its limit; W and WH are then judged for larger ones |
|   3 | W or WH hold all but mark 4                            | Lighter on bad networks and no sooner on good ones. W before WH                             |
|   4 | Else                                                   | None, or undecided. Today stays                                                             |

- **Better** is a gain in what decides on at least one network, and worse on none.
- F wins for all sizes only if the 30-page browser rounds do not speak against it, as the earlier ones did. The bench alone cannot clear it there.
- **Mark 8 comes before all others.** A way that misses it is out, whatever it gains.
- F and WH need an answer on [their writes](#more-writes-at-the-server-for-wh-and-f) besides. Where W is close to them, that speaks for W.
- If a simpler way is undecided, that is said beside the winner.

## What it costs

|              | W                                                                                                                        | WH, on top                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Lines        | About 200 without tests (assumed)                                                                                        | About 30 (assumed)                                  |
| State        | Three numbers a recipient, in memory                                                                                     | When RTC ends, one more number in the receipt's row |
| Timers, wire | None new                                                                                                                 | None new                                            |
| Stored rows  | Same shape, if the next wait follows from the first one, the number of tries and the fixed 8 s. To be shown in the build | The check of a saved row's shape changes            |

**Files:** a small one for the learned waits in `packages/shared/alm/outbound/link-estimate/`, using `packages/shared/measurement/smoothed-estimate.ts`; `browser-outbound-link-estimates-sink.ts`, which already sees each send and confirmation; `al-policy.ts` and `normalize-al-qos-policy.ts`, whose live step is where figures are meant to adapt and be noted; `to-al-outbound-tracking-plans.ts`, `transition-al-outbound-pending-ack.ts` and `al-outbound-repair-admission.ts`; for WH `al-runtime-state-snapshots.ts` and `al-outbound-admission-validation.ts`. Nothing at a relay, at the server or on the wire. No new kind of write at the server; for how often, see the next part.

**What the large-room trial teaches.** Its way E has such a wait in `tests/playwright/alm/edge-reliable-rtc/ledger/edge-round-trips.ts` (69 lines; not in `packages/shared-test`). Taken over: the longest wait of those named, at least twice the time waited after a miss, the doubling kept, forgetting who left. Its readers named no fault in that file; one found that resends had been noted for the wrong recipients, so that needs a test here. E waits at least 0.5 s, for newcomers too.

### More writes at the server for WH and F

**This writes outside AppInbox.** WH and F add no write place, row family or caller, but they hand over sooner and, by the replay, needlessly more often. So writes on an incoming path happen more often, which this repository treats as widening them. The rule departed from: "AppInbox is mandatory for incoming database mutations". **W as well, though less:** it keeps the 8 s, and the first replay had it hand over exactly as often as today. The first look's replay says 111 against 101 on mobile-like, and 209 by the stricter reading. So the question covers W too.

|                                  |                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Path                             | The page's WebSocket data frame after a hand-over, admitted by the WS server, and the players' confirmations that come back over it                                                                                                                                                                                                                           |
| `alm-inbound-admission`          | The message's admission rows in `runtime_state_store` and its work row in `resource_inbox`; the parked work row of a frame that cannot be judged yet                                                                                                                                                                                                          |
| `alm-receipt-record`             | One head with its deadline work row, one confirmation row for each player who confirms, and the end of the head with its work row                                                                                                                                                                                                                             |
| `alm-outbound-admission`         | The rows of the receipts that the server sends back to the origin, those of a refusal or repair request that comes in, and on a topic with an outbox fan-out those of the message                                                                                                                                                                             |
| Transaction, first guard         | The stores' own transaction, not AppInbox's; first the conditional write of the message's fences, for a head its insert if absent. The parked row is written outside it, by the queue's insert if absent                                                                                                                                                      |
| How many                         | Measured in D1378's trial: a `command` with receipts through the server inserts **15 rows at 3 players and 19 at 7**; one without a receipt 5. For a hand-over to the missing players only: not measured, counted in the runs                                                                                                                                 |
| How often                        | Browser rounds, server at 2 s against today, whole-room hand-over: 749 of 814 messages against 649 of 839 on poor at 7 pages, 224 of 2,575 against 147 of 2,578 on good at 15, **126 of 229 against 19 of 229 on good at 30** (measured)                                                                                                                      |
| Of these needless                | There 19 % of all messages against 15 % on poor, 2 messages against none at 15 pages, 58 against none at 30 (measured). The replay is harsher, since each of its messages waits for one player over `rtc` alone: F 83 % on poor and 92 % on narrow, against 51 and 0.3 % for today and W; WH 51 and 0.3 %, and 1.7 % on mobile-like against none (calculated) |
| What AppInbox would cost instead | Not measured                                                                                                                                                                                                                                                                                                                                                  |

The [registry](../../docs/app-inbox-direct-write-registry.md) lists every row of the three stores and holds them as `approved` for these paths. That is no approval of more. **No code of WH or F before the maintainer's own answer**, the switch on a trial branch included. The question that is put to them now covers F and the two ends, and stands in [the joint trial](alm-edge-reliable-rtc-joint-trial.md#writes-outside-appinbox). The older proposal below was not put:

> This writes outside AppInbox. The rule is "AppInbox is mandatory for incoming database mutations". If a player does not confirm a message in time, your server takes it over after 8 s today. Two ways on trial would do that more often: F always after 2 s, and W, which still waits 8 s but sends less in between. No new kind of row is written, but the server's message stores (`alm-inbound-admission`, `alm-receipt-record`, `alm-outbound-admission`) write more often, partly for messages that would have arrived anyway. A message through the server inserts about 19 rows at 7 players. On a mobile-like network 10 % of the messages go there at the end of the wait today; with F it would be 37 %, with W 11 to 21 %. On a good network with 15 players it is 7 % today, 9 % with F and 7 % with W (calculated from two rounds each). What AppInbox would cost instead: not measured. What may be built, on a trial branch and for measurement only? Nothing ships without another answer.
>
> 1. "Only the wait": W.
> 2. "The wait and the fixed 2 s": W and F.
> 3. "Behind AppInbox": a hand-over that goes through AppInbox. Needs a design of its own; cost not measured.
> 4. "None".

**Recommended: the second.** WH dropped out. W alone could not be told from F, which is simpler and close to it on poor. The answer is also the yes to build that this page still needs. Why a relay asks again and again is understood, and that its links do not stand still. What to do about the length of the queue on a slow link comes first, as it moves lateness on poor more than any wait shown here.

## If the large-room comparison is decided first

- **Today's way with bundling wins:** W and WH go on top of it. The 25 ms are in what they measure. T, F, W and WH then all run on that code.
- **The two ends win:** nothing here is built. Two findings go there: the kept doubling is right, and E's least wait of 0.5 s probably costs it needless resends on mobile-like (from the textbook line above; not run for E).
- **Neither:** this comparison stands by itself.

## Open questions

1. **W and WH, or W alone?** W alone. The first look dropped WH.
2. **Is F to be in it, though it is not a measured wait?** Yes. If one fixed line does as well, the rule is not worth its state. The session that owns the plan agrees (2026-12-30). It needs the maintainer's answer on its writes first.
3. **An app that set its own wait: as today, or a target the rule may move?** As today in the trial. Ruling 1 of Adaptive ALM says "target within bounds", so it is asked again before anything ships.
4. **Should relays wait longer, so that a resend after 8 s can work?** No. That is a decision of its own, and the server covers the case.
5. **Ordered sends and `rtc` alone later?** Only if a variant wins, and then each with its own limit: 2 s for ordered sends while receivers wait 3 s, and a wait of 4 s at most for `rtc` alone, so that one resend always fits.

## Not checked

- No variant was run, in a browser or on the bench. Whether fewer resends make a full link faster is a hope.
- The first replay's runs are of 2026-12-25, before #1473, of three players and over `rtc` alone. The first look's are not.
- That the browser hands an app's own `qos` on unchanged on every way of sending was read, not tested.
- `leader`, `hop` and `subtree` receipts.

**Two agents that did not write this page checked it, one after the other.** The first went through it against the code and the raw files. It rebuilt the replay with code of its own and got the same figures. It found that the rule as first written was not the rule that was replayed, that `rtc` alone and ordered sends would be harmed, that F had been the wrong rival, and marks that chance would have broken. A second one read the corrected page and found a mark that W could not have passed by its own rule, and a verdict that could never have chosen W over F. All are corrected above. The parts on the silent server, margins, cost, writes and rulings came later; a third agent read them once, and its corrections are in.
