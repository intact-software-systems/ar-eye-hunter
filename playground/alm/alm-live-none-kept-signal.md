# Telling a sender that a player keeps none of its live values

Decision: [D1432](../../docs/decisions/alm/d1432.md#d1432). For app developers: [the API reference](../../docs/rallar-api-reference.md). The scenario it answers, in the maintainer's words of 2026-12-26: "An app configures time-to-live on live messages to be 250 milliseconds. However, let's say there is a group of 5 an none of them can receive any data due to them being further away latency wise."

It was built and measured in three steps. The first form named one sender a report (2026-12-26). The second names all senders lost on a channel (2026-12-27). The third is the second with four rules removed (2026-12-28). **The third is what the code does.** The first two were never on a shared branch.

## 1. The rule

- A page counts, for each sender and channel (room, topic and type), the live values it refused as expired. A kept value ends the count, and so does a pause of more than 3 s between two refused ones.
- When the refused values span 3 s and are at least three, the sender is due.
- The page then sends one report for that channel, with every sender due on it, 256 at most. It sends at most one report a second. What must wait goes with the next refused value; there is no timer.
- A sender that was told is due again 30 s and a random part of 30 s later. The random part keeps the players of a room from all repeating in one second.
- Only `live` values that asked for no receipt count, and an `rtc` value only when its origin's signature holds.

## 2. The message

- A NACK with the reason `none-kept`, over `ws`, whatever carried the values. It names the room, topic and type, and each sender with `lateByMs`: how far past its deadline the newest refused value came. The sender set that deadline and the receiver judged by it, so no other clock enters.
- The server judges each named sender by the authority that admits a live value: only a sender whose value on that topic in that room would reach the reporter now is told. It reads the room once a report. Each sender gets a copy that names it alone.
- One connection may send two reports a second, four at once. One connection is written ten a second, ten at once, and of these each reporting session has a share: three at once, and one more every two seconds. What is over is dropped. Nothing is answered, so a refusal shows nothing about who exists.
- **Writes outside AppInbox: none.** Neither the server nor a page stores a report. In a session with 69 reports on the present code, PostgreSQL's whole statement log, 2.8 million lines with all parameters, holds none of their ids and not the word `none-kept`. The same was found for 1,936 reports of the second form.

## 3. What counts as success

Written before the sessions they judge; a pair is "lost" when the receiver refused at least three values over 3 s and kept none between them.

| Question                                   | Success                                                                                                                                                                             |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First heard, `ws`                          | Each sender with a lost player hears of one within 5 s of the first refused value                                                                                                   |
| No false alarm                             | No report about a sender of whom a value was kept in the 3 s before; no report at all on a good network and on a full uplink that still delivers                                    |
| An app that acts, `ws`                     | The worst-off player's share of values rises by at least 10 points                                                                                                                  |
| No cost while well                         | Against pages of `main`: the worst-off player's share and the age of what it shows not worse by 5 points or 50 ms, with the 95% interval of the pairs inside that; else "not shown" |
| `rtc` and the fallback                     | Reported, not judged                                                                                                                                                                |
| Who may be reached, no row, older versions | No session that such a value would not reach; no statement names a report; an older server or page refuses it and nothing else changes                                              |

A session counts when 99% of its pages' sends were on time; one that misses this is run again whole.

## 4. Results of the present code

Forty browser sessions on 2026-12-28, five a case, five players, one machine with a local API and PostgreSQL. The pages and the server were built from this branch on `main` 108c58853; the pages without the warning from that commit itself, on the same server. All sessions count (99.2% at the least), none was run again. Another agent recomputed the figures from the raw files.

| Question                                            | Result                                                                                                                                                                                                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First heard, `ws`, all five 350 ms apart            | **Met.** 25 of 25 senders, after 3.4 to 4.5 s. All 100 lost pairs were told and heard by 4.5 s                                                                                                                                                                                 |
| First heard, `ws`, one of five far                  | **Met.** 20 of 20 senders, after 3.3 to 4.4 s                                                                                                                                                                                                                                  |
| No false alarm                                      | **Met.** None of 696 names in 563 reports. No report on the good network, nor on the full uplink of 15 kB/s over `ws`, which still delivered. 151 reports on the full uplink of 30 kB/s over `rtc` and the fallback, where whole pairs were lost, and all of them true         |
| An app that acts, `ws`, 350 ms                      | **Met.** The worst-off player went from 0% to 87 to 100% of the values, with lifetimes of 430 to 503 ms and values 413 ms old in the median. In the session with 87% values came later than the new lifetime for some seconds: the 50 ms of margin in the example were too few |
| An app that acts, fallback                          | The worst-off player from 0% to 14 to 63%                                                                                                                                                                                                                                      |
| An app that acts, `rtc`                             | The worst-off player from 0% to 4 to 25%, with nearly all lifetimes at the example's limit of 1,000 ms. **It helps little there.** 16 pairs over `rtc` and 12 over the fallback were told and still kept nothing                                                               |
| Told, `rtc` and fallback, 350 ms                    | 40 and 60 of the 100 pairs that kept nothing. The others got no copy at all, so there was nothing to report. Every sender heard of at least one player, over `rtc` 3 of 25 only after 5.3 s                                                                                    |
| No cost, good network                               | **Met.** Worst-off player's share, with less without: `ws` +1.4 ±3.5 points, `rtc` and fallback 0.0. Age of what it shows: -8 ±13, 0 ±3 and -5 ±8 ms                                                                                                                           |
| No cost, full uplink, `ws` at 15 kB/s               | **Met.** Share -0.1 ±1.5 points, age 0 ±1 ms                                                                                                                                                                                                                                   |
| No cost, full uplink, `rtc` and fallback at 30 kB/s | **Not shown.** Over `rtc` the worst-off player keeps nothing with and without it; over the fallback +2.5 ±19 points                                                                                                                                                            |
| One report a second                                 | The shortest gap was 997 ms by the machine's clock                                                                                                                                                                                                                             |

These sessions ran the example of the API reference. They did not repeat a stall, eight players or two far players; those were measured with the forms before (section 5). No loss lasted long enough for a repeat after 30 to 60 s, which is shown in simulation only.

**Repeated once on `main` 664c41f6f,** with the share of each reporter: over `ws` the last sender heard after 4.4 s with all five far and 4.3 s with one far; none of 97 names in 74 reports was false; the app that acts brought the worst-off player from 0% to 99.8% over `ws`, 36% over the fallback and 17% over `rtc`. On the good network all values arrived on all carriers and nothing was reported. The session of the pages without the warning beside it missed the rule of 99% twice (98.8 and 98.6%), so this repeat gives no comparison of cost; the values arrived there too.

**In a simulation with fake clocks,** without the 0.35 s of the way: with ten values a second and 5, 50 and 200 players, one to all of them far, every sender first hears within 4.2 s, on a second channel within 5.2 s, and with one value a second within 5.1 s. So with the way added, a second channel and a slow one miss the 5 s by up to half a second.

## 5. Results of the second form that still stand

Measured on 2026-12-26 and 27; the parts they concern did not change after.

- **Large rooms.** Sender and server parts were measured without browsers, in rooms of 50 and 200; no browser session had more than eight players. When all of 200 players lose each other, about 4 s after the loss begins the server judges 200 reports with 39,600 names in one second: 0.55 to 0.74 s of CPU without sockets and PostgreSQL, and 2,400 to 3,200 messages written. After that about nine reports and 880 messages a second as long as the loss lasts.
- **Many far players are heard one by one.** A sender is told of ten at once. With 50 players all losing each other half the pairs are heard after 40 to 47 s, and 22% within 30 s; with 200 it is 47 to 49 s and 6%. All are heard within about 65 s.
- **Size.** 1.4 kB with one name, 4.8 kB with 50, 15.4 kB with 199, 19.5 kB with 256. On an uplink of 15 kB/s the 199 names take a second.
- **Reads.** 1.01 room statements a report with one name and 1.00 with seven, on PostgreSQL, for a topic open to members. For a granted topic this is held by a test with 199 names and was not run on PostgreSQL.
- **Who may be reached.** In 4,000 random rooms the same sessions were reached by all three forms, and no copy named another sender. A stranger, a room that was left and a granted topic without `subscribe` reach nobody.
- **Mixed versions.** Run against the server of commit b102a2eb4: it refuses the report as malformed, keeps the socket open after 200 in a row, writes nothing and answers nothing. An older page neither reports nor is harmed by a server that has this.

## 6. Why one report names several senders

With one name a report and one report a second, a player that is far alone went through the senders one by one. Until the last sender heard of it:

| Players | Far | One name         | Several names    |
| ------- | --- | ---------------- | ---------------- |
| 5       | 1   | 6 s, simulated   | 4.4 s, browsers  |
| 5       | 2   | 5.3 s, browsers  | 4.4 s, browsers  |
| 50      | 1   | 51 s, simulated  | 4.0 s, simulated |
| 200     | 1   | 201 s, simulated | 4.0 s, simulated |
| 5 or 8  | all | 4.6 s, browsers  | 4.4 s, browsers  |

The price is in section 5: with more than ten far players most pairs wait for a repeat. With one name the median was 27 s for 50 players all losing each other, and is now 40 to 47 s; for 200 it was 102 s and is now 47 to 49 s. That the server spends less is not shown.

## 7. Holes that stay

Each is an entry on [the limits page](../../docs/rallar-alm-limits.md#carriers), and none is worked on.

- **Behind an `rtc` relay that drops the expired copy, the player sees nothing and reports nothing:** 60 of 100 lost pairs at 350 ms with a lifetime of 250 ms, and 16 of 29 with 1,000 ms.
  - **The app still noticed.** In all 100 cases of a sender in a segment at 350 ms (section 4: `rtc` and fallback, with and without the acting app) the sender heard of at least one player, the first on the way that got the copies too late. Once the app had lengthened its lifetime, the next ones got copies and reported themselves: of the 28 pairs that then still kept nothing none was silent. What is missing at first are the names of those behind.
  - **The next step, if the names are wanted, costs nothing on the wire:** the sender's page holds the room's whole relay layout (`nextHopsBySessionId`), so at a report it can work out who is reached only through the reporter. The true sentence is "nothing reaches these by way of that player", not "these keep nothing". Not built.
  - **Nobody refuses at all in two cases,** counted as stretches of 3 s or more in which a player got no copy. A relay kept the values but the player behind it got none: 0 of 1,627 stretches in the sessions since the first form, and at most 17 of 739 in the older sessions of the lifetime trial (pull request #1414), which had other lifetimes. No player got any copy, so the values were lost at or near the sender: 93 of the 1,627, 79 of them on a full uplink of 30 kB/s.
- A sender on another API process is not told.
- The server cannot tell whether a report is true. The share of each reporter keeps a few false ones from holding back true ones; many sessions of one room together still can.
- One member can make the server write up to 256 messages with one report.

## 8. The plainer alternative: the app sets a longer lifetime itself

By reading and by the measurements of the trial (pull request #1414), nothing run anew.

An app needs no signal to avoid the scenario over `ws`: it sets `ttlMs` to the greatest age at which a value is still worth showing. The default of 1,000 ms already is that for motion, and with 350 ms between players over `ws` it delivered everything where 250 ms delivered nothing. No app in this repository sets less for `live`. The measured price is that
older values are shown. An app that wants a shorter lifetime can measure each player today: it sends a player a request, takes the time until the reply (`handle.awaitReply`), and adds a margin to half of it. That half is wrong by half the difference between the two ways: 90 ms with 20 ms one way and 200 the other. Receipts of another purpose are less use for this: over `ws` the latency in
`readLinkEstimateDiagnostics()` is one figure for the connection, so one far player is lost in the mean, and that read is diagnostic and outside 1.0. The page's clock calibration covers only its own way to the server. **What such an app cannot see:** that a player keeps nothing, since a `live` handle reads `transport-accepted` either way, and I found no public read that tells the receiving app why it
shows nothing; a player who becomes far, or whose link fills up, between two measurements, or whose live values wait in a queue that a small request does not meet; and over `rtc` the way through relays that the live values take, since a reply travels over `ws`. There a longer lifetime helps little in any case: at 350 ms neither 1,000 ms nor the signal repairs it. And it helps only the app whose author
reads the limits page: one that sets 250 ms without knowing this still gets nothing and is not told. In a room of 200 it is also 199 requests and replies for each sender and round.
