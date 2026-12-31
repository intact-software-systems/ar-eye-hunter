# Sending less when every route is bad: a trial

A trial for [Adaptive ALM](../../plans/active/alm-adaptiveness.md) (D1379). It asks whether a room stays alive longer, and
whether important messages arrive better, if ALM sends less, least important first, when every route of a player is bad at
once. The maintainer, 2026-12-26: "yes, start the trial of steps 2 and 3". The steps as named to the maintainer:
"2. sent less when every route is bad, dropping the least important messages first; 3. protected the traffic that keeps a room
online, whatever else has to wait."

**Nothing here goes into the product.** The rules are switches in a throwaway copy. Two repairs of the measuring stand on the branch of [#1415](https://github.com/intact-software-systems/ar-eye-hunter/pull/1415), which is closed without merging, as commits of their own, 90a9e5b1c with its test corrected in 630e6545e, and 43d354d3f, marked not to be merged from there. If the trial shows no clear gain, the plan
needs a smaller promise.

**Since then:** the trial is finished and nothing of it is built. One of its open points is followed up: a room that stays online on a bad network, with the 50 s
rule ([D1447](../../docs/decisions/alm/d1447.md#d1447): three forms were measured, none is recommended). A `command` that is given up while it still has time, a weakness of [the severe baseline](alm-severe-baseline.md), is on trial in [#1512](https://github.com/intact-software-systems/ar-eye-hunter/pull/1512).

## The answer

**Nothing adaptive was shown to help.** Every part that won is a fixed figure: 10 s, 500 and 1,500 ms, 8 KiB. The one way that read slice 1's link estimate (E) stopped nearly all `live` and `notification`s between the healthy players over `rtc`
and was dropped after its screening. Over `ws` its one run was good (weak `command`s 64 %, 39 % today) and was not followed up. The largest gain measured is not from sending less either, and **no repair is proposed for it yet**: a change of the lane brings the `live` between healthy players beside a weak one, in a room of 8 over `rtc`, from 27 to 99 % in time (+72 points, clear beyond 23), and 34 to 99 % in 57 later sessions of each). Over `rtc` alone it did not harm the weak player during the bad time (65 sessions of each). A review then found that it slows the connection after the bad time; see "No form of the lane repair passes".

Measured on one machine, 120 s of bad time, narrow paths without loss, one weak player, text that hardly compresses. Rooms of 3 (judged) and of 8 in which 3 send (three to eight sessions a case).

The names used here: **R** waits 10 s for a receipt, not 2 s, before it sends again. **O** refuses `live`, and later `notification`, when the server's answer is late. **L** refuses `live` when
8 KiB wait in a channel over `rtc`. **S** is a limit at the server: no `live` copy into a connection that already holds 8 KiB. A **relay** is a player that passes messages on for others. The **lane** is the one queue in
which a page's messages to all its neighbours wait their turn. "In time" is 30 s for `command` and `notification`, 1 s for `live`.

- **Step 2, sending less: yes for `command`s in a room of 3, but only together with sending again later.** Refusing `live` alone changed little (screening, one run each). The weak player's `command`s in time, against today, in points:

  | Carrier  | Browser alone       | With the server's limit, R + S | With both, R + O + S |
  | -------- | ------------------- | ------------------------------ | -------------------- |
  | `ws`     | +17.0 ± 1.6 (R + O) | **+23.5 ± 3.6**                | +44.0 ± 4.6          |
  | Fallback | +46.1 ± 7.7 (R + O) | +9.4 ± 6.4                     | +52.9 ± 5.8          |
  | `rtc`    | +16.8 ± 3.3 (R + L) | has no part there              | has no part there    |

  All but R + S with fallback pass the 10 points asked for. **So the server's part matters over `ws`; with fallback the browser alone gives most of the gain.**
- **Over `ws` a later resend and the server's limit, without O, is the one judged way that passes the 10 points and for which no price was found:** its `command`s and `notification`s both gain 23.5 points, to 69 to 73 % in time, its own `notification`s stay at 65 to 72 %, and the healthy players keep all their `live`.
  A later resend alone gains 7.3 ± 3.2 there, below the 10. R + S does not bring the player back sooner (+4.0 ± 8.2). **It was run in this one condition only:** not on a good network, with too much of the important messages, with a short queue or in a room of 8.
- **Step 3, protecting the traffic that keeps the room online, was not tried as worded.** No way orders or protects that traffic. Staying online for longer was measured as a result of sending less:
  - **Over `ws` nothing prevented the loss.** In all 30 judged runs, whatever the way, the page lost its connection 70 s into the bad time. With R + O + S it is back in the room sooner, after 13 to 17 s and not 28 to 51 s.
  - **With fallback R + O + S avoided the loss in 3 of 10 runs**: in 3 of the first 5 and in none of the 5 made later. R + S, R + O, R alone and today avoided it in none of 5 each.
  - Over `rtc` alone no judged run lost the connection. In rooms of 8 some did.
- **The price is high for the weak player's own `notification`s.** Over `ws`, O lets 3 to 5 % of those it sends arrive in time, with or without the server's part, against 58 to 68 % today. The averages of 47 to 49 % under "Results so far"
  hide that, because what it receives rises to 90 to 95 %. With fallback there is no such fall: 57 to 73 %, against 25 to 66 % today.
- **The healthy players pay in some cases.** Under R + L on "too much" over `rtc` their `live` falls from 94 to 99 % to 31 to 39 %. Under R + O + S in a room of 8 with fallback it falls from 70 to 100 % to 39 to 83 % (at the wrong re-plan age, see there).
- **In a room of 8 over `ws`**, under R + O + S, the weak player's `command`s rise from 50 to 61 % to 86 to 88 %. Its `notification`s fall from 50 to 62 % to 23 to 24 %.
- **In a room of 8 over `rtc` something else comes first.** On unchanged code one weak player takes most of the `live` from the healthy ones, and sending less showed no gain there (three to five runs, at the wrong re-plan age).
  Two causes: its full channel fills the lane of its neighbours, and it is a relay. A repair of the lane helps with the first, but no form of it passed. A mesh from 5 players takes away the second, but failed its rule in a healthy room and costs 1.6 times the bytes.
- **How much is possible:** an app that sends no `live` at all had every `command` and `notification` in time and never lost its connection, on all three carriers, on unchanged code (mostly `live`, one run each).

**The smaller promise that these figures carry:** on a full link, in a small room, ALM gets more `command`s through in time. They do not carry "keeps the room online", nor any promise for `live` to and from the weak player. Over `ws` it is a choice between the two ways: more `command`s and back in the room sooner, or its `notification`s kept.

### What the maintainer is asked to decide

Nothing here is decided by this report. Gains and prices as above.

1. **The promise.** Does the plan promise the smaller thing above, or keep "the room online" as an aim that is not shown?
2. **R.** A later resend as the default? An application can ask for 10 s today, for each send. Not shown for networks that lose packets.
3. **O.** May the browser refuse `notification`s to save `command`s? Over `ws` it nearly silences the weak player's own; the coordinating session holds that this rules O out, whatever the average. With fallback its own do not fall, and O gives nearly all of the gain. So the question stands for each carrier.
4. **S.** May the server refuse a `live` copy to a full connection? The plan has no ruling for the server (section 5.5). Over `ws` R with S is the plainest way that passed, without O and its price.
5. **The lane repair: nothing to decide yet.** The cause is proven and the gain for healthy players is large, but no form passed its rule. See "No form of the lane repair passes".
6. **The two repairs of the measuring**, which each change one existing test.
7. **May a player with a full link be a relay?** The mesh was one answer and did not pass.
8. **The 50 s rule** (D1199): may it go on ending a slow connection that still carries `command`s? See "What ends the connection".

### Browser alone, and with the server

Room of 3, judged, lowest to highest run. Healthy `live` is at 100 % in all.

| Carrier  | Measure of the weak player      | Today      | R + O        | R + O + S    |
| -------- | ------------------------------- | ---------- | ------------ | ------------ |
| `ws`     | `command`s in time              | 43 to 50 % | 60 to 67 %   | 89 to 92 %   |
| `ws`     | In the room                     | 58 to 77 % | 67 to 79 %   | 86 to 89 %   |
| `ws`     | Its own `notification`s in time | 58 to 68 % | **4 to 5 %** | **3 to 5 %** |
| `ws`     | `notification`s to it in time   | 26 to 38 % | 50 to 54 %   | 90 to 95 %   |
| Fallback | `command`s in time              | 36 to 50 % | 89 to 93 %   | 92 to 100 %  |
| Fallback | In the room                     | 58 to 73 % | 80 to 91 %   | 91 to 100 %  |
| Fallback | Its own `notification`s in time | 25 to 66 % | 58 to 60 %   | 57 to 73 %   |
| Fallback | `notification`s to it in time   | 36 to 48 % | 96 to 99 %   | 97 to 100 %  |

- **"Connected" in this report means in the room**: from the loss until the app has entered the room again it counts as away. The rules did not say so beforehand, and the gain depends on it. R + O + S against today, in points:

  | Counted as connected                 | `ws`                      | Fallback                           |
  | ------------------------------------ | ------------------------- | ---------------------------------- |
  | In the room (used here)              | +22.2 ± 10.3              | +35.7 ± 7.6                        |
  | The WebSocket is open                | +10.7 ± 8.1, barely       | +12.4 ± 7.6                        |
  | The server's own list has the player | **+1.3 ± 4.0, not clear** | +7.0 ± 1.4, below the 10 asked for |

- With fallback R + O alone gains +24.4 ± 8.5 in the room, so it passes without the server. Over `ws` it gains +8.3 ± 5.0 and does not.
- On the path used here the server writes each `live` copy to the connection at once and does not look at how full it is. That is what S adds.

### What ends the connection

- All 37 losses in the first 55 judged runs had one reason: the page's clock requests over the open WebSocket kept failing for **50 s** (`MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST`, D1199). The first failed about 17 s into the bad time. An earlier
  text here named the 1 s limit on the uncertainty of the clock. That was wrong: by itself it would hold for about 8 minutes.
- **Who set it and why:** the coordinating session on the maintainer's behalf, on 2026-12-23 (D1199). The clock alone would hold its last reading for about 8 minutes, and meanwhile messages that live 1 s are lost: in Dropworks a slow host was never replaced in 460 s without
  this limit, after about 70 s with it. The figure is 1.5 times the longest run of failures in ordinary play. The maintainer ruled on the limit at entry in #1268; a question on the 50 s itself is not recorded.
- **The connection worked when it was ended.** The 20 s before each loss, over `ws` today: 54 to 77 copies from the weak page still reached the others, about 12 s old. Nothing reached its app in time, because what came down was some 30 s behind. Under R + O + S 66 to 125
  messages reached it in those 20 s, 6 to 9 s old. The rule sees a slow connection, not a broken one.
- **Clock requests first on the uplink would not be enough.** Under R + O that uplink was empty (its messages arrived after 20 to 40 ms) and the connection was lost all the same, because the answer waits in the download. That queue is the server's.
- **Nor, it seems, the clock over HTTP.** Between 20 s and the loss, or 70 s where there was none, the page's ordinary HTTP calls took 2.3 to 4.5 s at the median; 3 of 156 stayed under the 875 ms that a first reading may have. That a clock request would fare the same is inferred. The narrow path itself is too full while anyone sends that much.
- **Is it the right level?** Inferred from the above, no run: the rule ends everything, while only what depends on the exact time is lost. A `command` that lives 30 s still got through. Ending the use of `live` and giving up hosting, but keeping the
  connection for `command`s, would fit better; it would touch every reader of the time and needs a design. Raising the 50 s alone would bring back the case of the slow host. The maintainer's to decide.
- **The shares hold for 120 s of bad time only.** With a cut after 70 s, a shorter or longer bad time gives other shares.
- S shortens the download's queue only as far as the server sees it, not what the operating system holds. K, a smaller send buffer there, did no better than S together with O (one run over `ws`, one with fallback). Without O its one run over `ws` (R + K: `command`s 82 %, `notification`s 82 %, in the room 81 %) was above all five judged runs of R + S. They were not run side by side, so that is a hint for a next run, not a result. Not tried: a server that holds back every kind of message above 8 KiB, so that a clock answer never waits behind much.

### What R costs, and two forms of it

**Where a copy really is lost, R repairs it later: after 10 s and not 2 s.** These paths lose nothing, so that price is not measured, and R is
not shown to be good for a network that loses packets. Two runs would show it: `rtc` on "poor" of the severe profile, which loses packets, and a `ws` server that refuses sends as `overloaded`.
D262 found no gain for an adaptive retry before. R also slows the server's own second copies, since the server waits for the longer of the message's figure and 2 s. Read from the code, not run:

- **(a) The timeout follows the measured time to a receipt** (section 5.3, first row). Works for every carrier and stays at 2 s on a good path. But a send that was repeated gives no sample, so past 2 s it learns nothing (open question 10). It needs a
  floor, a ceiling and a state.
- **(b) No second copy into the same WebSocket while the first is unanswered on it.** It needs no estimate and no figure, since an open WebSocket keeps the order and loses nothing. It stops the page's copies, not the server's. It would break these cases unless they are handled:
  - **Refusal:** after `overloaded` the send must be offered again, and today only the timer does that. Past a budget the server refuses without any answer; then nothing would send it again.
  - **Reconnect and server restart:** the connection is new, so the copy must go again.
  - **A frame that the server took and never answered** on an open connection would never go again.

(b) is the plainer one for `ws` and says nothing for `rtc`. Neither was built.

### What each way adds

Counted in the throwaway copy, tests not included.

| Way               | Lines         | Constants                        | State                                                            |
| ----------------- | ------------- | -------------------------------- | ---------------------------------------------------------------- |
| R                 | none          | one figure changes (2 s to 10 s) | none                                                             |
| L                 | about 5       | 8 KiB                            | none                                                             |
| O                 | about 30      | 500 ms and 1,500 ms              | the send time of each unanswered `command` and `notification`    |
| S                 | about 5       | 8 KiB                            | none; a product form must read the purpose, not search the frame |
| Lane repair (P+R) | 41, 7 removed | 20 ms                            | when each full channel was last tried                            |
| Mesh from 5       | one setting   | 16 to 5                          | none                                                             |

### Larger rooms, calculated and not run

The judged mix, everybody sends: 8 `live` of 2,600 bytes, one `notification` and one `command` of 600 bytes a second. The weak player takes 20 kB/s. Content only, without envelopes and receipts.

| Players | For the weak player, all messages | Without any `live` | Share of its path without `live` |
| ------- | --------------------------------- | ------------------ | -------------------------------- |
| 3       | 44 kB/s                           | 2.4 kB/s           | 12 %                             |
| 8       | 154 kB/s                          | 8.4 kB/s           | 42 %                             |
| 50      | 1,078 kB/s                        | 59 kB/s            | **294 %**                        |
| 200     | 4,378 kB/s                        | 239 kB/s           | **1,194 %**                      |

- **Past 17 sending players at most, dropping `live` is not enough** on such a path: the rest alone fills it. With envelopes (a `command` of 600 bytes is a frame of about 1,600 characters before compression) and receipts it is fewer. A
  large room needs fewer senders, smaller messages or a smaller audience.
- What a page holds back for sending is bounded whatever the room: up to 256 KiB in its WebSocket (13 s of the weak path) and up to 64 KiB for each `rtc` neighbour, at most five (16 s together). What waits at the server for the weak player was not measured.
- O looks at the oldest unanswered send once for each message over `ws`, whatever the size of the room, and holds one entry for each `command` and `notification` that waits: about 60 here (two a second, 30 s). S reads one number for each copy.
- **Nothing is shown for 50 to 200 players**, and 30 only without browsers.

### What is kept

As text, so that nothing of it is built or shipped, and not on `main`, on the branch of [#1415](https://github.com/intact-software-systems/ar-eye-hunter/pull/1415): [the switches with the browser harness](https://github.com/intact-software-systems/ar-eye-hunter/blob/1ae6f3e3631dde09e1344e1fc4681bae28294305/playground/alm/alm-shed-trial-patches/trial-switches-and-harness.patch) and [the lane repair](https://github.com/intact-software-systems/ar-eye-hunter/blob/1ae6f3e3631dde09e1344e1fc4681bae28294305/playground/alm/alm-shed-trial-patches/lane-repair.patch) alone (P+R). None of the forms of the lane repair there is proposed.
Both apply to `edc4ba15d`. The raw files of the runs are not kept: they stay in the session's container and go with it.

### Follow-ups, not started

- Slice 1 keeps the share of resends for each carrier, not for each peer; its latency over `rtc` is for each peer. A rule for one weak peer needs the first for each peer too.
- The election of a director assumes 150 ms where no round-trip time is known (`packages/shared-web/game/director/election.ts`).

### The screening, one run each

Weak player's `command`s / `notification`s in time / in the room / healthy `live`, in %. On "mostly `live`". It chose what went on and proves nothing alone. A dash: not run on this mix.

| Way           | `ws`                        | `rtc`                       | Fallback                    |
| ------------- | --------------------------- | --------------------------- | --------------------------- |
| A             | 39 / 39 / 59 / 100          | 79 / 79 / 100 / 96          | 45 / 46 / 75 / 100          |
| L             | 42 / 42 / 58 / 100          | 78 / 76 / 100 / 99          | 53 / 54 / 59 / 100          |
| T             | -                           | 88 / 24 / 100 / 97          | -                           |
| E             | 64 / 27 / 79 / 100          | 89 / 2 / 100 / 4            | -                           |
| O             | 58 / 25 / 68 / 100          | -                           | 56 / 44 / 58 / 100          |
| R             | 53 / 52 / 68 / 99           | 85 / 84 / 100 / 91          | 51 / 51 / 59 / 100          |
| R + L         | -                           | 96 / 97 / 100 / 95          | -                           |
| R + O         | 66 / 28 / 78 / 100          | -                           | 92 / 82 / 86 / 100          |
| R + O + S     | 90 / 49 / 88 / 100          | -                           | 89 / 78 / 87 / 100          |
| R + O + K     | 92 / 50 / 89 / 100          | -                           | 91 / 76 / 87 / 100          |
| K             | 55 / 55 / 64 / 100          | -                           | -                           |
| R + K         | 82 / 82 / 81 / 99           | -                           | -                           |
| W             | 75 / 74 / 100 / 31          | -                           | 81 / 46 / 95 / 100          |
| W + S         | 100 / 85 / 100 / 38         | -                           | 86 / 48 / 100 / 100         |
| R + W         | 75 / 75 / 100 / 22          | -                           | 91 / 68 / 93 / 100          |
| R + W + S     | 75 / 74 / 100 / 19          | -                           | -                           |
| **No `live`** | 100 / 100 / 100 / no `live` | 100 / 100 / 100 / no `live` | 100 / 100 / 100 / no `live` |

"No `live`" is an app that sends none, on unchanged code. On "too much" the same gave 100 / 100 / 100 over `ws`, 52 / 51 / 100 over `rtc` and 35 / 38 / 59 with fallback: there `command`s and `notification`s fill the path by themselves.

## The rules of the comparison

Written and committed after the harm was measured on unchanged `main` and before any run of a rule. A later change is dated
and says why.

### The ways compared

Limits are bytes unsent in ALM's channel to a peer, or in the page's WebSocket.

| Name | What it does                                                                                                                              |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| A    | Today: `live` is refused at 64 KiB unsent over `rtc` and 256 KiB over `ws`; everything else waits there                                   |
| N    | `live` only while nothing is unsent. Its next value takes the place of the one refused, so this is "`live` replaces its own unsent value" |
| L    | `live` only below 8 KiB                                                                                                                   |
| T    | In order: `live` below 8 KiB, `notification` below 24 KiB, `command` as today                                                             |
| Q    | A smaller queue for all, without an order: everything below 16 KiB                                                                        |
| E    | By slice 1's link estimate: `live` refused from 300 ms of receipt latency, `notification` from 1,500 ms                                   |
| S    | At the server: a `live` copy is not written to a player's WebSocket that holds 8 KiB unsent. Alone, and with the best rule of the browser |

- A refused send ends `rejected` with `congested`, today's typed value. None is dropped silently by the browser. S drops a copy
  without telling its sender; `live` asks no receipt today, so its sender learns no more about one that arrives expired.
- E reads the mean latency. A send resent after 2 s gives no sample, so where more than half are resent it reads as 2 s.
- S acts at the server, where the plan rules nothing adaptive yet (section 5.5). It is a fixed limit and a trial.

### What decides

- **Step 2, sending less.** Named measure: the share of the `command` copies to and from the weak player, due in the bad time,
  that arrive within their 30 s. A command the page could not offer because it was disconnected counts as due.
  Smallest gain worth having: **10 percentage points** over A.
- **Step 3, keeping the room online.** Named measure: the share of the bad time in which the weak player is connected.
  Smallest gain worth having: **10 percentage points**.
- Deciding places: `ws`, `rtc` and `rtc` with fallback, each judged alone. None decides for the others.
- **Watched:** the share of `notification` and `live` that arrive in time; commands reported failed that everyone had; the
  time until both `live` and `command` arrive again after the network is good; what the two healthy players receive from each
  other; the uplink's use.
- **Harm on a good network:** `live` arrives less by more than 1 point or is older at the median by more than 20 ms; a command
  is lost; a connection is lost; or more than 1 % of the `live` sends are refused.
- **A step is dropped** where no way passes its gain clearly, or where every way that does harms the good network.
- **The simplest wins.** E is taken over a fixed limit, and T over L or N, only if it is clearly better by 5 points of the named
  measure somewhere, and nowhere clearly worse by 5. For T and E against L the place is also "important too much" below.

### Conditions

One player of three is weak: everything it sends and receives, peer connections, WebSocket and HTTP, passes one queue in each
direction. All three send. Messages are 1,400 bytes of random letters.

| Condition          | The weak player's path, each direction          | Each player sends a second                    | Ways               |
| ------------------ | ----------------------------------------------- | --------------------------------------------- | ------------------ |
| Too much           | 160 kbit/s, 1 s of queue, for 120 s, then free  | 8 `live`, 2 `notification`, 2 `command`       | all, then the best |
| Important too much | the same                                        | 8 `live`, 8 `notification`, 2 `command`       | A, L, T, E         |
| Short queue        | the same with 300 ms of queue                   | as "too much"                                 | A, the best        |
| Good               | no limit, 60 s                                  | as "too much"                                 | A, the best, E     |
| Overloaded page    | no limit; one page's processor slowed six times | as "too much"                                 | A, the best, E     |
| Larger room        | 160 kbit/s for one player                       | set so that the weak path is as full as above | A, the best        |

### Runs

1. **Screening:** one run of each way on "too much". It only picks which ways go on, and none of its runs is counted after.
2. **Judging:** A, the best fixed way and E, five new runs of each for each carrier on "too much", in blocks of one run of
   each way; the order turns by one place from block to block. Other conditions get three blocks and are read as a range, not
   judged, except harm, which counts whenever it shows.
3. A difference is **clear** when the mean of the five differences, block by block, is further from zero than 2.78 times their
   standard deviation divided by the square root of 5 (D1347). There is no second look.
4. A run is void only when a peer link was missing before the network turned bad, a page crashed, or the machine was more than
   90 % busy. Void runs are listed and run again.

**Deviations from section 7 of the plan.**

- Not the severe profile's relays, but a network of its own in the operating system for each player. The relays limit each
  connection by itself, so a player's routes would not share one full path, and they hold up to 256 KiB themselves, which hides
  a lower limit on `ws` from the browser.
- This kernel cannot add delay or lose packets on purpose, so there is neither beyond what the full queue causes.
- A run has no seed: there is nothing to draw. Blocks take the place of seeds.
- Two runs go on at a time on one machine of four processors.

**Changes after the screening on "too much", 2026-12-26, before any judging run.** Refusing `live` alone won nothing there. Two
reasons are likely, and neither says that shedding cannot help:

- The mix gave it little to win: commands and notifications, with their receipts and resends, probably nearly fill that path by
  themselves. **A second mix, "mostly `live`"**: 8 `live` of 2,600 bytes and one `notification` and one `command` of 600 bytes a
  second. It becomes the deciding condition for both steps. "Too much" stays and is reported beside it.
- Over `ws` the unsent bytes do not show the queue. **A way W** counts the bytes sent since the newest message the server has
  answered: `live` below 8 KiB, `notification` below 12, `command` below 16. Over `rtc` it is T. It needs no estimate.
- **The ceiling**: an app that sends no `live` at all, with the build of A. No rule that sheds `live` can be expected to beat it.
- The server's timing log is off in every run from here on, because two busy runs side by side used 83 to 88 % of the machine.
  If a judging run still passes 80 %, runs go on one at a time.

**A second addition, 2026-12-26, after byte counts of the screening and before any run of it.** In one run of A on "too much" over
`ws`, 49 % of the bytes the weak page handed to its WebSocket were copies it had already handed to the same WebSocket, and 28 %
of what it received; over `rtc` 16 and 18 %. A WebSocket loses nothing, so such a copy only makes the queue longer. This is the
"server's second copies" of the baseline's report, on the sender's side too.

- **R**: a `command` and a `notification` wait 10 s for their receipt before they are sent again, not 2 s. The send option for
  it exists, so R changes no product code. It is the plain form of "timing follows the path" (section 5.3 of the plan): a fixed
  figure, chosen as the 30 s lifetime over the three tries. It refuses nothing.
- **R with the best way that refuses** is run too, since each may need the other.
- R is judged as a way of step 2 and of step 3, with the same measures and thresholds. If R alone reaches what refusing reaches,
  within 5 points, R is the simpler one and shedding is not needed for that gain.
- The two runs at a time used 92 % of the machine, so **the judging runs go on one at a time**.

**A third addition, 2026-12-26, after the screening on "mostly `live`" and before any run of it.** W kept the weak player
connected all the time over `ws` in its one run, against 58 % under A, but the two healthy players' `live` fell from 100 to 31 %:
a fast link also has more than 8 KiB unanswered when answers come twice a second. That is harm, so W is not judged.

- **O** asks for time and not bytes. Over `ws` it reads how long the oldest `command` or `notification` handed to the socket has
  waited for the server's first answer; an answer to a later one counts for it too, since a WebSocket keeps the order. `live`
  is refused from 500 ms, `notification` from 1,500 ms, `command` never. Over `rtc` it is L. The two times are chosen: half and
  one and a half times the 1 s that a `live` message lives and a clock answer may take.
- **The judging runs** are A, R, O, R with O, and R with O and S, on "mostly `live`"; over `rtc`, where S has no part, A, R, T and R with
  L. E is not judged: in its screening runs it stopped nearly all `live` and `notification` between the two healthy players over `rtc`.

**The last addition, 2026-12-26, after the screening of O and before any run of it.** Over `ws` O emptied the weak page's upload
and the connection was lost all the same: its download stayed full, and with S the clock answers still took 4 to 10 s. The server's
own count of unsent bytes misses what the system's send buffer holds, as the browser's does.

- **K** is S on a server whose system keeps at most 16 KiB of unsent bytes for each connection (`net.ipv4.tcp_notsent_lowat`, a
  setting of the machine and not of Rallar), so that S sees the queue. Its figure is chosen.
- **The judging runs, final:** on "mostly `live`", five blocks: over `ws` and with fallback A, R, R with O, and R with O and K;
  over `rtc` A, R and R with L. O without R and T are left out: in the screening each was behind the same rule with R, or paid with most of the
  notifications. If K does not do better than S in its screening, S takes its place.
- On the good network and on the overloaded page: A and the last way of each carrier. On "too much" and with the short queue: the
  same two.
- If no way keeps the player connected, step 3 is reported as not shown, whatever step 2 does.

**After the judging runs and one block of the other conditions, 2026-12-26, before any run of these ways.** In two single runs a way
that did well for the weak player took `live` from the two or six healthy ones: on "too much" over `rtc` R with L (39 % of their `live` in time,
A 99 %), and with fallback in the room of 8 (39 %, A 100 %). In the room of 8 over `rtc` A itself gave 27 %. In
these runs a healthy page's own `live` ended `superseded`, and its log counted 100,000 to 160,000 deferrals in 150 s: a copy
held back by the weak player's full channel is tried again every 50 ms. The suspicion is that these tries fill the lane that all peers
share. Two plain changes test it, over `rtc` and with fallback:

- **D**: a `live` copy whose next hop's channel is full, or past L's limit, ends there. It is not held and tried again.
- **B**: a copy held back by a full channel is tried again after 500 ms, not 50.
- First single runs in the room of 8 and on "too much": B and D alone, and each with the way judged. They only choose.
  If one keeps the healthy players' `live`, it is judged against A and against the way without it in five new blocks.
- The other conditions run one at a time too, not side by side. "Important too much" is dropped: it was there to
  tell T and E from L, and neither went on.
- The larger room is 8 players of whom 3 send, the weak one among them, on "mostly `live`".

**A third plain change, 2026-12-26, after a test of the lane without browsers and before any browser run of it.** In that test
most of the copies held at the full channel were `command` and `notification`, so D can end only a small part of the tries. B breaks three tests:
a lone held copy would wait ten times as long, and so would its hand-over to the server.

- **P**: the copies held for one full channel take turns, 50 ms apart, and none waits more than 500 ms. A lone held copy keeps today's 50 ms.
- P joins the single runs beside B and D. The room of 8 over `rtc` under A is run at least five times, with a control in which no
  player is weak. That is a weakness of `main` and is reported apart from the two steps.
- That test ran on the same machine during block 2 of the other conditions and used up to 88 % of it together with a run. Those runs are kept and marked.

**The room's layout, 2026-12-26, after five sessions of the room of 8 over `rtc` under A with their control, and before the runs named here.**
With a weak player 22 to 68 % of the healthy players' `live` came in time, without one 100 % in all five. Two faults of these runs
were found while reading them:

- The trial's server was started with a re-plan age of 120 s, the value of the ALM lane's scripts. The product's default is 15 s. All runs
  of the room of 8 over `rtc` and with fallback up to here have it. A room of 3 connects every pair, so the judged runs are not touched.
- The runs did not record who is connected to whom. A room of 8 is one tree, so a healthy player whose path leads through the
  weak one loses its `live` whatever the sender's lane does.

The case is run again at 15 s: five sessions with the weak player and five without, in turns, one at a time. Each page now also
records its neighbours, the unsent bytes for each and who handed on whose message. Read from that, for each `live` message
between two healthy players in the bad time:

- **through weak**: the weak player lies on the path. No change of the lane can help it; that is a question of the layout.
- **beside weak**: the weak player is not on the path, but the sender or a relay on it also serves the weak player. This is where the lane can do harm.
- **clear**: neither. A loss here has a cause not yet named.

Every session gets a row of its own. Only the share "beside weak" that comes late speaks for a repair of the lane, and a repair form is
run in the browser only if that share is large at 15 s. A fourth plain form joins the lane test: held copies are woken when the
channel drains (`bufferedamountlow`) instead of being tried again on a clock. D is left out of the browser runs: it ends messages
instead of delivering them. A form that makes fewer of the weak player's `command`s arrive is a trade to be ruled on, not a repair.

**Three checks after the ten sessions at 15 s, 2026-12-26, written before their runs.** All under A, room of 8, 15 s. They explain; they judge nothing.

- **Why a weak relay stays.** The pages also record each round-trip probe on their channels, and the trial's server prints each report it gets and
  each decision of the planner with its reason. Nothing it decides is changed.
- **The weak player's place.** It was always the third to join. Two sessions in which it joins last, two in which it joins second, over `rtc`.
- **Fallback.** Three sessions with the same split by path, for `command` as well as `live`: the earlier ones with fallback had the 120 s age and
  no record of the paths.

**How a repair of the lane is chosen, 2026-12-26, after the lane test without browsers and before any browser run of a repair.**

- **P is out.** In the lane test with one slow channel and receipts on, 72 to 79 % of the weak player's `command`s came in time, 95 % under A.
- **P+** is P in which `live` steps back while a reliable copy waits for its turn. **W** here is the form woken by `bufferedamountlow`, not the
  byte window of the same letter above. Each may get one adjustment in the lane test before the browser runs, and none after them.
- **The lane test must hold at 8 and at 30 players**, one channel stuck or slow, three runs each: in every run at least 90 % of the `live` for the
  other channels in time, and the weak player's `command`s and `notification`s on average not more than 5 points below A. A form that fails is
  not run in the browser.
- **The browser runs:** room of 8 over `rtc`, 15 s, A and each form that is left, five blocks, one at a time, the order turned from block to block. The weak
  player joins last: it is then more often a leaf, and there is more to see "beside weak". A session in which less than 10 % of the healthy
  pairs are "beside weak" says nothing on the lane; it is kept, shown and followed by one more, three more in all at most for each way.
- **A form passes** when its "beside weak" share in time is clearly above A's and by at least 10 points, and the weak player's `command`s and
  `notification`s are not more than 5 points below A's on average. The layouts differ from session to session, so the sessions are not paired: clear
  means that the difference of the means is more than 2.31 times the root of the sum of the two squared standard errors.
- **Between two that pass**, P+ is taken, as it has the smaller change, unless W is clearly better by at least 5 points in "beside weak" or in the
  weak player's `command`s, in the browser or in the lane test at 30. If none passes, no repair is proposed.
- The chosen form gets one session without a weak player and one with receipts on. "Through weak" is shown beside every result.
- Rooms above 30 with receipts are not covered: the lane test itself is overloaded there. That limit goes into the report.

**A mesh from 5 players, 2026-12-26, written before any browser run of it.** Asked by the coordinating session after the planner table: no new rule and no new field, only
the threshold `RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE`, 5 and not 16.

- **Four ways:** today; the lane repair; the mesh; both. The lane form is the one that the rule above picks. If it picks none, the coordinating session is asked first.
- **Runs:** room of 8 over `rtc`, 15 s, "mostly `live`", senders are players 1, 2 and 3, and player 3 is the weak one. Five blocks, one run at a time, the order turned.
  The price is read in a wholly healthy room: three runs each for today and the mesh, one each for the two others.
- **Better:** healthy `live` in time, all healthy pairs of a run together, is on average at least 10 points above today's, and the difference is clear: more than 2.31 times
  the root of the sum of the two squared standard errors. "Both" is better than the mesh alone, or than the repair alone, by the same measure.
- **No harm to the weak player:** its `command`s and `notification`s are not more than 5 points below today's on average. More than 5 points and clear means it fails;
  more than 5 points and not clear is reported as undecided, not as a pass. Its own `live` and whether it stayed connected are shown.
- **No harm to a healthy room:** `live`, `command` and `notification` in time at least 99 % in every run with the mesh.
- **The price, shown and not judged:** bytes sent and received by each page, the most and the mean, receipts, and processor. Calculated beforehand: 1.55 times the copies.
- A run above 90 % processor is void and repeated once. The lowest run of each way is shown beside the mean.
- Not covered: 5, 12 and 15 players in browsers, joining and leaving, dead connections in a small mesh, a room with a leader, and more than one weak player.

**R with S and without O, 2026-12-27, written after the review of the results and before any judging run of it.** O nearly stops the weak player's own `notification`s over `ws`, and in its one screening run R with K
kept them. So the plainer way without O was left out too early.

- Room of 3, "mostly `live`", over `ws` and with fallback, five blocks, R + S beside a new run of R + O + S, one at a time, the order turned.
- **R + S replaces R + O + S** if its `command`s in time are not more than 5 points lower on average and its `notification`s are higher by at least 10 points, clearly, by the 2.78 rule on the five differences.
- Against today it is judged with the earlier runs of A, not paired: at least 10 points and more than 2.31 times the root of the sum of the two squared standard errors, for `command`s and for the time in the room.
- The weak player's own `notification`s and those to it are shown apart. Void runs as before.

**Does the lane repair harm the weak player? 2026-12-27, written before any of these runs.** So far -3.7 ± 14.7 points on its `command`s, which leaves the question open.

- **Runs:** 32 new sessions of today and 32 of P+R, in pairs, the order alternating, one at a time. The same set-up and the same builds as "The lane repair in the browser". The 13 earlier sessions of the two ways are not added, since their outcome is known.
- **No look at an outcome before all are made.** Until then only whether a file was written is read. The judging script was written before and tried on the earlier sessions only.
- **Every run is shown.** One over 90 % processor is void as before, and one without a result is a crash; each is made again once at the end and listed. The result with the void ones counted is given too. A crash is no reason to stop.
- **What is judged:** the `command`s, and apart from them the `notification`s, to and from the weak player that come in time. The interval is the difference of the two means plus and minus 2.0 times the root of the sum of the two squared standard errors.
- **No harm shown:** for both, the whole interval lies above -5 points. If it also lies below 0, that is said as a small loss.
- **Harm shown:** for either, the whole interval lies below 0 and the difference is 5 points or more.
- **Still undecided:** everything else. Then no further session is made for this question, the doubt goes to the maintainer as it is, with the lower end of the interval as the largest loss not ruled out, and P+R is not called harmless.
- **Chance of an undecided end:** with the spread seen so far the interval would be about ±5.0 points. A repair that does no harm at all is then cleared only about every second time. About 65 sessions of each would make it four in five.
- **The weak player's place.** Beside it, by its number of neighbours in the last second before the bad time, when no lane was full yet and the repair could have changed nothing: a leaf has one, a relay more. The same intervals are given for each place, and once
  with both ways weighted to the same mix of places. **The plain interval decides.** If only the weighted one clears both, the report says: undecided by the rule, cleared once the place is taken into account.
- What it sends and what is sent to it are shown apart, with the healthy players' `live` and `command`s.
- **Changed on 2026-12-27 03:15 UTC: 65 sessions of each way and not 32.** Asked for by the coordinating session. Reason: a repair that does no harm should be cleared four times in five, not every second time. 7 sessions were
  made by then, and no outcome of any had been read. There is no look in between. If the container ends before the last one, what is complete is counted and that is said; no result shortens it. All else stays as written above.

**The lane repair with fallback, 2026-12-27, written before any browser run of it with fallback.** Asked for by the coordinating session, as a condition of proposing the repair. A test without browsers showed a possible cost: a send held at a full channel is
handed to the server after its third refused try, and with the repair the tries of many held sends lie further apart (0.1 s today, up to 2.0 s with 50 held at once, 6.8 s with 170).

- **Runs:** room of 8 with fallback, 15 s, the weak player joins last, otherwise as "The lane repair in the browser". Five sessions of today and five of P+R in pairs, the order alternating, and three of each in a wholly healthy room. They start after the
  sessions on the weak player's harm. Void as before, repeated once. One session of today is made first to try the new timing on the page; it is not counted.
- **Judged by purpose:** `command`, `notification` and `live` in time, each for the weak player (to and from) and for the healthy pairs, P+R against today, by the difference of the means and 2.31 times the root of the sum of the two squared standard errors.
- **Gain:** healthy `live` at least 10 points higher, and clear.
- **Cost:** any of the six more than 5 points lower and clear. More than 5 lower and not clear is undecided. In the healthy room every purpose in at least 99 % in every run of P+R; if a run of today is below that too, the two are shown side by side and it is undecided.
- **The hand-over,** for each `command` and `notification` of a page's own that a full channel held and that went to the server: the time from the first refused try until it was handed over. Shown for each session and together: how many, half, 95 % and the longest. **If P+R's 95 % value is
  more than 1 s above today's, that is a cost to report even if everything came in time.** Copies that a relay holds for others have no hand-over and are not in this figure.
- **Nothing is tuned after a cost.** It goes to the coordinating session first.
- Five sessions of each find only large differences. What is not found is not called absent.

**Handing over by age, 2026-12-27, written before any browser run of it.** With fallback P+R handed over too late. The coordinating session chose the next form as a local trial, called P+R+H here. If it fails, P+R is kept for `rtc` alone and copies with fallback keep today's three tries.

- **H:** when a copy of a message with fallback is refused, a clock of 0.15 s starts for that copy. If the copy has not left by then, the message goes to the server. The count of three tries in a row ends. A try that sends another copy of the same message, or a receipt from another neighbour, no longer starts the count again.
- **0.15 s is fixed now and is not changed after the runs.** Today half of the three tries took 0.16 s in the browser and 0.1 s without one.
- **Over `rtc` alone nothing changes** against P+R: only messages with fallback have the clock. So those 130 sessions stay valid.
- **Runs:** 36 pairs of today and P+R+H with the weak player and 3 pairs in a healthy room, all new, set up as "The lane repair with fallback", the order alternating, about 3.7 hours. No outcome is read before the last. Void as before, repeated once and listed. If the container stops, what is complete is counted and that is said.
- **Why 36:** from the spread of the five pairs, a gain of 10 points in healthy `live` is seen four times in five with 12 pairs. The messages to the weak player need 42 pairs to rule out a loss of 5 points as often. 36 is what fits into four hours with the healthy room.
- **The interval** is the difference of the means plus and minus 2.0 times the root of the sum of the two squared standard errors.
- **It fails** if one of these holds:
  - the 95 % value of the hand-over, over all sessions and measured as before, is more than 1 s above today's;
  - one of three is 5 points or more below today, clear or not: the weak player's `command`s, its `notification`s (each to and from it), and the `command`s and `notification`s of the two healthy senders to it, taken together;
  - healthy `command`s or `notification`s are 5 points or more below today;
  - in the healthy room a purpose is below 99 % in a run of P+R+H and not in one of today.
- **"No loss" is said only** where the whole interval lies above -5 points. Otherwise the largest loss not ruled out is given. A smaller loss that is clear is named.
- **Gain for healthy `live`:** at least 5 points and the whole interval above 0. The rule before asked for 10. Even a true gain of 10 would miss that every second time, however many pairs there are; so the size that counts as a loss counts as a gain here. Whether 10 is reached is said too.
- **Without that gain** P+R+H is not proposed for messages with fallback, even if it does not fail.

**Joining one after the other, 2026-12-27, written before any run of it.** Asked for by the coordinating session. Under H a copy that waits for a neighbour whose channel is not open yet hands its message to the server after its first wait of at most 4 s, where today it can take three.

- **Runs:** 10 pairs of today and P+R+H, the order alternating, after the 36 pairs. Eight players join a healthy room with fallback, one every 5 s; the first, second and fifth send the usual load from their own join on. Void as before. One session is made first to try the script and is not counted.
- **Counted** from the first join until 15 s after the last: the share of `command`s and `notification`s handed to the server, and the bytes of these two kinds that all pages receive, over both carriers together and over the server alone. Doubled copies show in the first of these two.
- **It goes into the proposal as a cost** if the share handed over is at least 5 points higher and clear, or the bytes over both carriers are at least 10 % higher and clear. The figures are given in any case.
- It does not decide whether P+R+H fails.

**Which games use the repaired code,** read in the code of `main` at `1ee562edc`, not run. It sends ALM messages over `rtc`, alone or with fallback.

| Game          | ALM messages with fallback                                                                              | ALM messages over `rtc` alone                                                                  | Touched  |
| ------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------- |
| AR Eye        | The host's frames of all positions (`live`), its events and snapshots; the players' actions to the host | A player's position passed on to the host; the host's sign of life while its WebSocket is down | **Yes**  |
| Relic Hunters | None found                                                                                              | An extra copy of the room's state between players, to repair a gap                             | A little |
| Dropworks     | None found                                                                                              | None found                                                                                     | No       |
| Grumpy Town   | None found                                                                                              | None found                                                                                     | No       |

- Relic's commands and the match messages of Dropworks and Grumpy Town go over `ws`. All four games send their fast motion over `realtime` lanes, data channels of their own that do not pass through ALM.
- **So for the games the rows with fallback count most, and mainly for AR Eye.** The gain shown so far is over `rtc` alone.

**The number kept for the lane repair's decision was D1434.** No such entry was written, since no repair is proposed. The patches still say D1418, which another pull request took. They stay as they are while the switch session measures them.

**What is expected of the four arms on a returned link, 2026-12-27, 18:35 UTC, written before any run of way 1 in a browser and before any result of the running block of `main` against the ceiling was known here.** The coordinating session's rule judges; these are only the expectations, so that the runs can refute them. The cells: 5 s of silence with fallback, 60 s over `rtc` alone, 7 pages, the same seeds.

A try costs about 0.75 ms of the lane (measured without browsers), so the lane is full at about 1,300 a second. A page makes up to 54 confirmations a second that differ in content (calculated for 9 receipted messages a second and 5 neighbours).

| Arm                             | Held at most, expected               | Tries a second they ask for           | Expected result                                                      |
| ------------------------------- | ------------------------------------ | ------------------------------------- | -------------------------------------------------------------------- |
| `main`                          | 1,300 and more, as seen              | 20 for each held one, far too many    | Fails in nearly every run, as seen                                   |
| Way 1: life of 8 s              | 400 to 600                           | 8,000 and more, still far too many    | **Fails** in most runs: the jam is there within 8 s, before any ends |
| Ceiling: no turn over 1 s ahead | A few hundred; if it grows, no bound | 50 to 60 up to 50 held, then one each | Passes in most runs; a run with about 1,000 held would fail          |
| Both                            | 400 to 600                           | 400 to 600, under half the lane       | **Passes** in every run, and no slower than the ceiling alone        |

- **What would refute it:** way 1 alone passes; both together fail in any run; or a page with way 1 holds clearly more than 600 confirmations. The last would mean that repeats weigh more than taken here, or that senders repeat longer than 8 s.
- **What the recorder should show on `main`:** most held confirmations differ in content, at least two of three; and most of those held at 30 s after the return are older than 8 s.
- **Least sure:** the 60 s over `rtc` alone. There a page's own messages have no fallback, wait up to 30 s and are not touched by way 1.

**What came, for `main` and the ceiling** (2026-12-27, 20:24 and 20:31 UTC; runs and scripts of the switch session, not reviewed there and not repeated here):

- **5 s with fallback: the ceiling passes,** 10 of 10 well in time; `main` bad in 10 of 10.
- **60 s over `rtc` alone: the ceiling fails.** Well within 15 s in 1 of 10, five not within the 120 s watched, and a page left in 6. `main` is bad in 10 of 10. I had expected "passes in most runs". The reason I gave for a failing run does hold: 731 to 1,525 copies were held in the nine bad runs, 362 in the good one, and one try a second for each filled the lane (1,008 to 1,266 a second).
- **So the ceiling alone is no repair for this case.** The runs with way 1 are below.
- **The recorder on `main`, one run each cell:** of the held confirmations 46 % (5 s) and 56 % (60 s) differ in content. I had expected at least two of three, so repeats weigh more than I took. 17 and 24 % were first held more than 8 s after the first one for the same message. Every one stated a life of 30 s.
- The second thing I expected of the recorder, that most of those held 30 s after the return are older than 8 s, is not among the figures sent.

**The same 60 s cell with way 1: neither form passes** (22:48 UTC, 30 runs of the switch session, seeds 1 to 10, its independent check still under way):

| Arm                  | Well within 15 s | Most copies held in one second | A page left in |
| -------------------- | ---------------- | ------------------------------ | -------------- |
| `main`               | 0 of 10          | 495 to 1,574                   | Not sent       |
| Way 1 alone          | 0 of 10          | 500 to 943                     | 7              |
| Way 1 on the ceiling | 5 of 10          | 147 to 1,269                   | 1              |

- **Way 1 alone fails, as expected. Both together had to pass in every run and did not:** the five others were well after 25, 25, 35, 90 and more than 120 s. By what I wrote before the runs, that refutes my expectation for both. Way 1 also held more than the 400 to 600 I expected.
- **With both, the amount held divides the runs without overlap:** 147 to 597 in the five good ones, 1,052 to 1,269 in the five bad ones. That fits the bound counted without browsers, where 500 held is carried and 1,000 is not. It does not say which is cause and which is effect.
- **Why more than 1,000 are held when confirmations end after 8 s:** not because ended ones stay on the lane; see below. New ones must have come faster than I counted.
- **So no form of the lane repair is proposed for this case.**

**Do ended confirmations leave a full lane in time? Yes; the patch has no fault here** (2026-12-27, without browsers, both patches together, one channel full throughout, own runs, not reviewed). Confirmations were put straight on the lane of a page with the memory store. A browser page uses the same store for them, as a confirmation is always volatile.

| New a second | Held at once   | Condition                                                             | Tried after their end |
| ------------ | -------------- | --------------------------------------------------------------------- | --------------------- |
| 50           | 400            | The lane keeps up                                                     | 0                     |
| 100          | 800            | The lane keeps up                                                     | 0                     |
| 130          | 1,040          | The lane keeps up                                                     | 0                     |
| 150          | 1,200          | The lane keeps up                                                     | 0                     |
| 160          | 1,280          | The lane keeps up                                                     | 0                     |
| 150          | 1,223 to 1,547 | 1 ms more for each try: the lane never catches up, about 650 a second | 0 of 16,068 tries     |
| 150          | up to 1,474    | The same, and every 5 s the page stands still for 3 s                 | 0 of 13,308 tries     |

- **The amount held is the new ones a second times 8 s.** So the 1,052 to 1,269 of the bad runs need 130 to 160 new ones a second. I had calculated at most 54. The recorder on `main` saw 40 to 200 a second in the first 10 s after the return. That it is so in the bad runs is inferred; the recorder run will show it.
- **So the 30 runs judged a form that works as designed, and their verdict stands.** 8 s is too long for that many, or too many are made.
- **Beside it: on a lane that never catches up some ended rows stay in memory,** 51 to 424 of 2,157 to 3,094 with the patches, 32 with the pauses. They are never tried, and the rows that stay were claimed just before their end (seen in one run, where I read their state). `main` does the same: 55 of 575 with a life of 8 s. They cost memory only, and a clean-up takes them; see below.
- Not covered: the mesh with several pages at this amount. With pages in between, at most about 240 were held, also none tried after its end.
- The instrument: [`ended-confirmations-probe.test.ts.txt`](https://github.com/intact-software-systems/ar-eye-hunter/blob/1ae6f3e3631dde09e1344e1fc4681bae28294305/playground/alm/alm-shed-trial-patches/ended-confirmations-probe.test.ts.txt). No failing test was needed, as nothing failed.

**A restart, 2026-12-27, 03:18 UTC.** The container restarted after 7 harm sessions. Today's session of pair 4 was cut off without a result and is made again. The database was started again with the same settings, and nothing else changed.

## Results so far

State of 2026-12-27, after an independent recount from the raw files. It reproduced nearly every figure; what it corrected is changed below or marked. Shares are of the messages due in the 120 s of bad time: `command` and
`notification` in time within 30 s, `live` within 1 s. Ranges are the lowest and the highest run. "Weak" is to and from the weak player,
"healthy" between two others.

### The lane repair does not harm the weak player, judged

Over `rtc`, room of 8, 65 sessions of today and 65 of P+R on 2026-12-27, the first recorded at 02:56 and the last at 09:05 UTC. None was void (processor at most 89.97 %, the limit is 90) and none crashed apart from the one the restart cut off, so nothing was repeated. The outcomes were read once, after the last one.

| In time, mean                                | Today  | P+R    | Difference, points | Whole interval |
| -------------------------------------------- | ------ | ------ | ------------------ | -------------- |
| `command`s, to and from the weak player      | 73.3 % | 78.5 % | +5.2 ± 4.9         | +0.3 to +10.0  |
| `notification`s, to and from the weak player | 73.5 % | 78.1 % | +4.6 ± 4.9         | -0.3 to +9.4   |
| `command`s it sends                          | 83.4 % | 89.6 % | +6.2 ± 7.0         | -0.8 to +13.2  |
| `command`s sent to it                        | 38.0 % | 39.5 % | +1.5 ± 4.2         | -2.7 to +5.7   |
| `notification`s it sends                     | 83.8 % | 89.1 % | +5.3 ± 7.0         | -1.7 to +12.2  |
| `notification`s sent to it                   | 37.5 % | 39.6 % | +2.1 ± 4.2         | -2.1 to +6.3   |
| Healthy `live`                               | 53.2 % | 86.9 % | +33.6 ± 8.5        | +25.2 to +42.1 |
| Healthy `command`s                           | 86.2 % | 90.4 % | +4.2 ± 6.9         | -2.7 to +11.1  |

- **By the rule: no harm shown.** For `command`s and for `notification`s the whole interval lies above -5 points. The doubt left by the earlier -3.7 ± 14.7 is settled for `rtc` alone.
- **It is not called a gain for the weak player.** No rule for a gain was written, and part of the difference is chance: it was a relay in 25 sessions of today and in 20 of P+R, before the repair could have changed anything.
- **By its place,** today against P+R:

| Weak player | Sessions | Its `command`s             | Its `notification`s        | Healthy `live`               | Healthy `command`s          |
| ----------- | -------- | -------------------------- | -------------------------- | ---------------------------- | --------------------------- |
| Leaf        | 40, 45   | 83.7 to 84.4 %, +0.7 ± 1.4 | 83.8 to 84.7 %, +0.9 ± 1.4 | 59.2 to 98.6 %, +39.3 ± 7.5  | 99.2 to 99.3 %, +0.1 ± 2.0  |
| Relay       | 25, 20   | 56.6 to 65.1 %, +8.5 ± 7.7 | 57.2 to 63.3 %, +6.1 ± 7.4 | 43.6 to 60.6 %, +17.0 ± 15.9 | 65.6 to 70.6 %, +5.0 ± 12.8 |
| Same mix    | 65, 65   | +3.4 ± 2.8                 | +2.7 ± 2.7                 | +31.6 ± 7.4                  | +1.8 ± 4.6                  |

- **The gain for the healthy players is seen again in these new sessions.** Their `live` on paths **beside** the weak player came in time to 34 % today and 99 % with P+R, +65 points, clear beyond 7, in 57 sessions of each with at least 10 % of the pairs there. Earlier it was 27 and 99 % in 7 and 5 sessions. No rule was written for looking at this here. **Through** the weak player it stays at 1 and 2 %.
- **What the repair does not cure:** a weak player that is a relay. Then only 61 % of the healthy `live` and 71 % of the healthy `command`s come in time with it, on average. The place was a relay in 45 of 130 sessions.

### The lane repair with fallback has a cost: the hand-over comes later, judged

Room of 8 with fallback, 16 sessions on 2026-12-27 from 09:09 to 09:54 UTC, five pairs with a weak player and three in a healthy room. None void (processor at most 77 %), none crashed.

| In time, mean (lowest session) | Today           | P+R             | Difference | Clear beyond |
| ------------------------------ | --------------- | --------------- | ---------- | ------------ |
| Weak player's `command`s       | 43.8 % (16.1 %) | 51.9 % (50.0 %) | +8.1       | 16.4         |
| Weak player's `notification`s  | 43.8 % (17.1 %) | 52.1 % (51.0 %) | +8.3       | 15.9         |
| Weak player's `live`           | 0.4 % (0.0 %)   | 0.6 % (0.2 %)   | +0.2       | 0.4          |
| Healthy `command`s             | 100 % (100 %)   | 100 % (100 %)   | 0          |              |
| Healthy `notification`s        | 100 % (100 %)   | 100 % (100 %)   | 0          |              |
| Healthy `live`                 | 87.2 % (71.8 %) | 98.2 % (92.1 %) | +11.0      | 12.5         |

- **Cost by the rule: the hand-over comes later.** From the first refused try until the server gets it, 95 % took at most 0.6 s today and 4.1 s with P+R, 3.4 s more where 1 s was allowed.

| Held, then handed over | How many | Half within | 95 % within | Longest |
| ---------------------- | -------- | ----------- | ----------- | ------- |
| Today                  | 1,474    | 0.16 s      | 0.63 s      | 2.2 s   |
| P+R                    | 692      | 0.40 s      | 4.05 s      | 8.2 s   |

By session, half and 95 % in seconds: today 0.25 and 0.92, 0.23 and 0.53, 0.16 and 0.22, 0.13 and 0.22, 0.13 and 0.19; P+R 2.03 and 4.21, 0.25 and 0.78, 1.19 and 2.94, 0.46 and 2.16, 0.28 and 0.98.

- **No purpose came in time less often by the rule.** The +8 points of the weak player rest on one session of today in which it was a relay with five neighbours (16 %).
- **The gain for healthy `live` is not shown with fallback:** +11.0 is above the 10 asked for but not clear.
- **The healthy room passes:** 99.9 to 100 % for every purpose in all six sessions, and nothing was handed over.
- **Looked at afterwards, no rule for it.** Of the 2,400 `command`s and `notification`s of the two healthy senders 794 went to the server for a full channel today and 138 with P+R. 1,206 and 1,873 went there only because no receipt came, about 8 s after they were due.
  So with P+R more of them take the slow way. Those that reached the weak player in time were 41 % today (31 to 49) and 37 % with P+R (28 to 47); that is not a clear difference.
- **Nothing was tuned.** The question what to do went to the coordinating session.

### Handing over by age does not fail, but its gain is too small to propose it, judged

Room of 8 with fallback, 78 sessions on 2026-12-27 from 10:00 to 13:42 UTC: 36 pairs with a weak player and 3 in a healthy room. None void (processor at most 84 %), none missing. No outcome was read before the last.

| In time, mean (lowest session)      | Today           | P+R+H           | Difference   |
| ----------------------------------- | --------------- | --------------- | ------------ |
| Healthy `live`                      | 89.1 % (59.1 %) | 94.0 % (59.4 %) | +4.83 ± 4.90 |
| Healthy `command`s, `notification`s | 100 % (100 %)   | 100 % (100 %)   | 0            |
| Weak player's `command`s            | 49.2 % (38.2 %) | 46.1 % (15.8 %) | -3.0 ± 4.0   |
| Weak player's `notification`s       | 49.0 % (37.4 %) | 46.3 % (16.5 %) | -2.7 ± 4.1   |
| Healthy senders' two kinds to it    | 38.8 % (21.2 %) | 41.9 % (29.6 %) | +3.2 ± 3.2   |
| Weak player's `live`                | 0.5 % (0.0 %)   | 0.5 % (0.0 %)   | -0.1 ± 0.1   |

- **It does not fail.** The hand-over is no longer late: 95 % within 0.24 s, 0.45 s today. No mean is 5 points or more below today. In the healthy room every purpose came in time in 100 %.
- **"No loss" for the weak player cannot be said.** Its `command`s and `notification`s are 3 points lower on average; a loss of up to 7 points is not ruled out.
- **The gain asked for is missed, both parts by a little:** healthy `live` +4.83 where 5 was asked for, and the interval reaches from -0.1 to +9.7. So by the rule written before the runs **P+R+H is not proposed for messages with fallback.**
- **Next, as laid down before the runs:** P+R only for messages over `rtc` alone. Copies with fallback keep today's three tries.
- **That form is written and not measured in a room with fallback** ([`lane-repair-rtc-alone-main-1ee562edc.patch`](https://github.com/intact-software-systems/ar-eye-hunter/blob/1ae6f3e3631dde09e1344e1fc4681bae28294305/playground/alm/alm-shed-trial-patches/lane-repair-rtc-alone-main-1ee562edc.patch)). There two kinds of copies still take turns, shown in the code and for confirmations in a test: a relay's copies for others, because it does not know the sender's fallback, and every page's confirmations.
  Confirmations that wait longer may be why P+R sent more messages to the server for a missing receipt (1,206 to 1,873, above). That is a supposition. So 36 pairs with fallback are to decide on it, with their rule written first, once the code is final.

| Held, then handed over | How many | Half within | 95 % within | Longest |
| ---------------------- | -------- | ----------- | ----------- | ------- |
| Today                  | 6,731    | 0.17 s      | 0.45 s      | 2.5 s   |
| P+R+H                  | 7,388    | 0.19 s      | 0.24 s      | 4.2 s   |

- **Looked at afterwards, no rule for it.** The place of the weak player in the layout weighs more than the repair. Where it had one neighbour (27 sessions of today, 23 of P+R+H) its `command`s came in time in 50 and 52 %, and healthy `live` in 92 and 99 %.
  Where it was a relay (9 and 13 sessions) its `command`s came in time in 45 and 36 %, healthy `live` in 79 and 85 %. Why it was a relay more often with P+R+H, by chance or not, is not known.
- **Why the gain is smaller than over `rtc` alone** (+34 there): with fallback, today's healthy `live` is at 89 %, not at 53 %. There is less to win.

### Players joining one after the other cause no more server traffic, judged

Eight players join a healthy room with fallback, one every 5 s, on 2026-12-27 from 13:43 to 14:14 UTC. 10 sessions of today and 10 of P+R+H, none void (processor at most 59 %), none missing. One session before them tried the script and is not counted.

| From the first join until 15 s after the last    | Today    | P+R+H    | Difference |
| ------------------------------------------------ | -------- | -------- | ---------- |
| Share of `command`s, `notification`s handed over | 2.4 %    | 2.3 %    | -0.1 ± 0.9 |
| Bytes of these two kinds received, both carriers | 3,057 kB | 3,046 kB | -11 ± 41   |
| The same over the server alone                   | 88 kB    | 79 kB    | -8 ± 29    |

- **No cost by the rule.** All that were handed over went for a missing receipt, none for a refused copy. So the side effect feared for a late neighbour did not show here.
- The form it was asked for is not proposed any more, so the figure is for information.

### No form of the lane repair passes, judged

An independent review of the code on 2026-12-27 found faults that the browser sessions could not show, because there the channel stays full for the whole bad time and only that time is counted. All were repeated in tests without browsers, with today beside them.

- **After the channel has room again, held copies still wait for their old turn** (P+R in every form). 100 held with a lifetime of 1.5 s, room after 0.3 s: 100 arrive today, 60 with P+R. 400 held for 30 s: the last leaves 0.05 s after the drain today, 8 s with P+R.
- **Turns outlive their messages.** After 100 reliable messages a second for 20 s, a `live` value offered 3 s after the drain waited 18 s with nothing held. At 20 and 40 a second this did not happen. Nobody has shown a real room reaching that load.
- **The form for `rtc` alone still changed messages with fallback:** a page's own `live` stepped back for held confirmations and could go to the server although the direct path was free.

**Two cures were tried in the lane test without browsers.** The rule was written before each round: in every run at least 95 % of the healthy `live` within 1 s in the last 20 of 60 s, and the weak `command`s not more than 5 % fewer than P+R's. That bar is stricter than the 90 % of the first lane test.

- **Ceiling:** no turn lies more than 1 s ahead. 2 s was out before: 40 of the 100 above expired.
- **Waiting:** held copies wait together and keep their row claimed, as copies for a closed channel do today. One look every 50 ms lets the longest held run once there is room. In round 1 a look let 16 run. In round 2 it lets one run, and each copy the channel takes lets the next one run.

| Healthy `live` in time, last 20 s, each run | 8 stuck            | 8 slow           | 30 stuck           | 30 slow                | Rule       |
| ------------------------------------------- | ------------------ | ---------------- | ------------------ | ---------------------- | ---------- |
| Today, round 1                              | 58, 63 %           | 73, 81 %         | 10, 0 %            | 9, 14 %                |            |
| P+R, round 1                                | 100, 100 %         | 99.5, 99.8 %     | 97.1, 99.5 %       | 99.7, 97.4 %           |            |
| Ceiling, round 1                            | 99.8, 100 %        | 98.7, 99.2 %     | **94.4**, 98.9 %   | 98.7, 97.2 %           | **Failed** |
| Waiting with 16, round 1                    | 100, 100 %         | 98.5, 99.7 %     | 100, 99.7 %        | 99.2, **78.3 %**       | **Failed** |
| P+R, round 2                                | 99.3, 99.5, 99.8 % | 99.5, 100, 98 %  | 99.2, 99.7, 96.6 % | 95, 98.4, 98.5 %       |            |
| Waiting one by one, round 2                 | 99.5, 100, 99.5 %  | 100, 100, 99.7 % | 99.2, 100, 99.3 %  | 99.8, 99.2, **89.6 %** | **Failed** |
| Free channel, round 2                       | 100, 100, 100 %    |                  | 100, 100, 99.8 %   |                        |            |

- **Each fails in one run, always with 30 players**, where the test process used 78 to 113 % of a processor. The controls with a free channel are at 99.8 % and more, so by the rule the misses count. With the older 90 % the ceiling would pass and the waiting form would miss by 0.4 points. That was seen afterwards and does not change the verdict.
- Weak `command`s in the slow runs: no cure below P+R by more than 3 %.

| Tests without browsers and load, after the drain | Today  | P+R   | Ceiling 1 s | Waiting one by one |
| ------------------------------------------------ | ------ | ----- | ----------- | ------------------ |
| 100 held, lifetime 1.5 s: arrived                | 100    | 60    | 100         | 100                |
| 400 held: the last leaves after                  | 0.05 s | 8.0 s | 1.0 s       | 0.14 s             |
| 100 a second for 20 s: reliable ones sent after  | 94     | 0     | 0           | 94                 |
| The same: a `live` value waits                   | 0      | 18 s  | 0           | 0                  |

- **The waiting form also fails nine existing tests**, six of them on newer values that replace held ones. Whether the form or the tests' expectations are at fault was not looked into. The ceiling failed no existing test but three that compare a whole result, which has a new field; five files could not be loaded in that copy.
- **So by the rule no repair is proposed.** What stands: the cause (one lane for all neighbours, about 1,200 tries a second for one full channel), the size of the harm (healthy `live` 53 % in time over `rtc`, 87 % with P+R), and four forms as patches with their figures. The waiting form behaves best after the drain, the ceiling is the smallest change.
- **Reopened for another case, 2026-12-27.** The coordinating session decided, before it knew round 2, that a miss there does not end the work. Its other trial measured players whose direct links return after a silence, on `main`, checked by a reviewer of its own: after 5 s of silence the room was bad for the whole
  60 s watched in 5 of 5 runs, over `rtc` alone after 60 s of silence for 75 to more than 120 s in 5 of 5. That weighs more than a weak player's full link. The final form is judged there against `main`, by a new rule written before its first run.
- **The waiting form is out, for a fault of its own.** While it holds a value its row stays claimed, and a newer value of the same ordered stream is not admitted until the hold ends. In a test with five values of one ordered stream, each to replace the one before, 20 ms apart into a full channel:

  | Channel free after | Today and ceiling      | Waiting form                                                         |
  | ------------------ | ---------------------- | -------------------------------------------------------------------- |
  | 0.1 s              | only the newest, 10 ms | all six go out one after the other, the newest 2.2 s after the drain |
  | 0.8 s              | only the newest, 10 ms | the last two go out                                                  |
  | 4.1 s              | only the newest, 10 ms | nothing within 6 s after the drain                                   |

  An old value never left after a newer one, and without an ordering key only the newest left. So six of the nine failing tests show a real fault. The other three check an inner step: that a refused try is stated and tried again after 50 ms. A cure would have to change how the queue admits over a claimed row, which is not small.
- **The final form is the ceiling.** It keeps the claim, the statement of each refused try and the replacing as they are. Its patch now has three new tests, each seen to fail without it, and corrected texts. It is still not proposed.
- **A second independent review found the three earlier faults cured and left the code as it is.** Own copies with fallback behaved in order and time exactly as on `main`. What it measured without browsers and what stays open:
  - Live values that reach a free neighbour, of 40, `main` and ceiling: 200 confirmations held 1 and 40; 500 held 0 and 40; 1,000 held 0 and 0. Several full channels add up: 3 with 100 each 1 and 40, 3 with 333 each 0 and 0.
  - A backlog of more than 64 KiB leaves in steps up to 1 s apart: 1,000 copies of 2 kB on a 10 Mbit/s link in 12 s, 2.4 s on `main`. On links of 1 Mbit/s and less there is no difference.
  - Many held best-effort streams still fill the lane, as on `main`.
- **Checks of the ceiling's patch on 1ee562edc:** 35,388 tests of the shared, browser and black-box trees pass; 15 of the black-box runner fail, the same 15 as on unchanged `main` in this container. Types, style and changed format are clean. The ALM lane's smoke scope passes in browsers over `ws`, `rtc` and fallback.
  Not run: the full scope of that lane, PostgreSQL, and the other browser suites.

### Why a page holds so many confirmations

Asked for by the coordinating session: on `main` one page held 1,300 to 1,400 copies in one second after a silent link returned, nearly all confirmations. Read in the code of `main` at 1ee562edc and shown in tests without browsers. Nothing is built.

- **A relay answers its parent in full, and again for every repeat.** With L neighbours below it, it sends L+2 confirmations for a message and L+1 more for each of up to 3 repeats, each with a new id, also while the same ones are still held. From a child it takes each statement only once.

  | 20 messages in 5 s, no confirmation gets through for 5 s | 3 neighbours | 4 neighbours | 5 neighbours |
  | -------------------------------------------------------- | ------------ | ------------ | ------------ |
  | Confirmations made                                       | 215          | 288          | 365          |
  | Different in content                                     | 80           | 100          | 120          |

- **Each is about 1 kB,** so about 62 fill a channel to its limit of 64 KiB.
- **Each may be held for 30 s from its own making.** The sender gives a message up after its first copy and 3 repeats, 2 s apart, about 8 s. A confirmation after that is refused.
- **What weighs most in the jam is not counted yet.** With 9 receipted messages a second a relay with 5 neighbours makes up to 54 different confirmations a second, and up to 189 with all repeats (calculated). Seen in the jam: 25 to 45 a second more held, and about 30 a second leaving. That is near the 54, so there the long life seems to weigh more than the repeats (inferred).
  A [recorder](https://github.com/intact-software-systems/ar-eye-hunter/blob/1ae6f3e3631dde09e1344e1fc4681bae28294305/playground/alm/alm-shed-trial-patches/held-confirmations-recorder-main-1ee562edc.patch) is ready that counts it.
- **Rulings:** a confirmation stands only for the same statement, neighbour and carrier (D596, D601, D606), and each stays signed by its author (D582). None on the life of a confirmation over `rtc` was found. #1373, not merged, plans to send several in one frame, not for today's path.

| Way to hold fewer                                                   | Held at most, calculated for the case above | What it costs                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------- |
| Today                                                               | 1,620 different, 5,670 with all repeats     |                                                                                  |
| 1. A confirmation ends when its message's sender must have given up | 432 different, 1,512 with all repeats       | One that would still have counted after a delay at the sender is lost            |
| 2. None is added while the same statement is held for the neighbour | 1,620                                       | A list of what is held; nothing is lost                                          |
| 1 and 2                                                             | 432                                         | Both                                                                             |
| 3. All of one answer in one frame                                   | about a sixth of each                       | A new form on the wire, with every signature; the largest change; overlaps #1373 |

### Confirmations that end when their sender has given up, a trial patch

Way 1 of the table above, for `rtc` alone, kept apart from the ceiling: [the patch](https://github.com/intact-software-systems/ar-eye-hunter/blob/1ae6f3e3631dde09e1344e1fc4681bae28294305/playground/alm/alm-shed-trial-patches/confirmation-life-main-1ee562edc.patch) applies to `main` and on top of the ceiling's. Not proposed; not yet run in browsers.

- **The rule:** a confirmation ends after the wait of its sender, one timeout for the first copy and one for each repeat, read from the message's own policy; 8 s by default. Never after the message itself. A relay gives what it passes on the life its child stated, counted anew on its own clock. No new form on the wire: each already states a deadline, 30 s for all today.
- **Effect without browsers:** one message, 3 neighbours, the channel to the parent full throughout. The relay states 15,430 steps of tries today and about 4,200 with the change; the last is gone after 14 s, not 36 s. With 20 held, an expired one costs one note and no read, claim or try; today they go on at 400 claims a second.
  **The first 8 s of a jam are not relieved by it.**
- **Tests:** held ones are not sent once they are of no use (fails on `main`); one just in time still completes the receipt; one after the end is refused by the sender, on `main` too; a longer wait asked for by the message is followed; the answer to a late sender's repeat has its full life.
- **An independent review found two faults, both cured.** A relay judged the child's deadline on its own clock, so a sender that waits less than the clocks differ could lose its receipt; now all are completed with clocks -1 to +5 s apart, as on `main`. And one that ended before it was handed over broke the round of the others.
- **What it can cost, by the review:** a sender more than about 6 s late in its last wait can lose a receipt, or one whose repeats never arrive. At 1 and 3 s late no loss was seen. At 8 s late some were completed later, with the next repeat.
- **Its limit:** an app that gives its pages another policy by code, not on the message, is not seen by the relay. The browser package does not offer that.

### How far the forms carry as the room grows

Asked for by the coordinating session, before anyone proposes a form. Counted without browsers on 2026-12-27: layouts from the server's own planner (players join one after the other, no round-trip times; a tree below 16 players, a mesh with at most 5 neighbours from there on, 3 to 5 layouts a size), and the real page code in every player. Every receipt completed. Traffic as in the runs on a returned link: each publisher 3 messages a second that ask for a receipt.

**A relay passes on one confirmation for every player beyond it, not one for each neighbour.** So their number grows with the room. One message in a room of 200 makes 2,867 different ones, up to 152 on one link.

Held for one link of a relay with 5 neighbours (7 players: the most neighbours there are) after 5 s of silence, all repeats answered. Mean, and the range over layouts and choices of publishers:

| Players | 3 publishers, busiest relay | 3 publishers, middle relay | 3 of 7 players publish, busiest relay | The same, middle relay |
| ------- | --------------------------- | -------------------------- | ------------------------------------- | ---------------------- |
| 7       | 211 (150 to 369)            | 202                        | as before                             | as before              |
| 15      | 499 (285 to 936)            | 468                        | 855                                   | 855                    |
| 30      | 988 (636 to 1,395)          | 453                        | 1,740                                 | 1,293                  |
| 50      | 1,575 (990 to 2,718)        | 549                        | 3,600                                 | 2,616                  |
| 100     | 3,346 (2,595 to 4,227)      | 632                        | 11,073                                | 6,045                  |
| 200     | 6,368 (4,242 to 7,644)      | 668                        | more, not counted                     |                        |

For 7 players the browsers showed 160 to 223 at 5 s after the return, so the count fits there.

- **What each form carries, in copies held by one page:** `main` about 65 (each asks 20 times a second, the lane is full at about 1,300 refused tries; a real send costs more); the ceiling 500 shown, 1,000 fails, between them not known. Way 1 changes nothing in the first 8 s, so alone about 65, and with the ceiling 500 to 1,000.
- **So the ceiling stops helping, with 3 publishers:** 7 players fine; 15 at the edge, some layouts are over it; from 30 on the busiest relay is over it, a middle one is not up to 50 and at the edge from there on. With publishers that grow with the room it is over from 15 on.
- **Way 1 counts when a jam lasts.** At most, all repeats answered, busiest relay: 7 players 700 held and not 2,600; 15 players 1,700 and not 6,500. From 15 on both are too many.
- **With publishers that grow with the room the confirmations are too many also without any silence, shown in the next section.**
- **Only way 3 makes the number independent of the room:** one frame for each answer gives about 80 frames for 9 messages a second and 5 s, whatever the size. The bytes still grow, since each confirmation keeps its signature.
- **So the ceiling, with or without way 1, can be proposed for small rooms at most:** shown at 7 players, likely to about 10, uncertain at 15. Rooms from 30 on need fewer confirmations, not better waiting.
- Not counted: more than one silent link, the messages themselves beside the confirmations, round-trip times in the layout, relays that are slow, other traffic than this.

### Healthy larger rooms: a page that passes on receipts falls behind

Asked for by the coordinating session: "The maintainer should hear only what is shown." On 2026-12-27, on `main` at 1ee562edc. Every frame that reaches one page in the counted rooms is recorded and played into that one page in real time for 30 s: the real page code, receiving, admitting, passing on, signing. All channels are open and empty, nothing is silent or lost. Each publisher sends 3 messages a second that ask the whole room for a receipt.

**An independent reviewer repeated it in headless Chromium,** built as for a page and with a page's own stores. These are the figures to use, one 2.3 GHz server core, nothing else running:

| Room and page | Publishers | Confirmations to send a second | Sent a second | Typical time until all for a message are sent | Main thread | Result                        |
| ------------- | ---------- | ------------------------------ | ------------- | --------------------------------------------- | ----------- | ----------------------------- |
| 50, busiest   | 3          | 198                            | 197           | 0.09 s                                        | 60 %        | Keeps up                      |
| 50, middle    | 12         | 267                            | 267           | 0.05 s                                        | 84 %        | Keeps up                      |
| 30, busiest   | 5          | 285                            | 284           | 0.07 s                                        | 84 %        | Keeps up                      |
| 30, busiest   | 7          | 429                            | 344 to 352    | 3 to 3.5 s                                    | 100 %       | Falls behind                  |
| 50, middle    | 21         | 483                            | 322           | 7.5 s                                         | 100 %       | Falls behind                  |
| 50, busiest   | 8          | 642                            | 311           | 15 s                                          | 100 %       | Falls behind                  |
| 30, busiest   | 13         | 702                            | 336           | 14 s                                          | 100 %       | Falls behind                  |
| 50, busiest   | 21         | 1,329                          | 259           | 39 % sent in time at all                      | 100 %       | Falls behind, most never sent |

- **What may be said:** "In a replay in headless Chromium on one 2.3 GHz server core, with nothing else running, a page relaying receipted messages kept up at about 280 confirmations a second and was seconds behind at about 430. In the one 50-player layout tested, with 21 players each sending 3 receipted messages a second, both pages tested fell behind."
- **The cost follows the frames, not the confirmations as such:** 1.2 to 1.4 ms of the main thread for each frame in or out, 700 to 800 a second. Nearly all frames here belong to receipted messages; nothing follows from this for `live`.
- **The first version of this section had figures from Node,** with longer delays (7 s for the case with 7 publishers) and a processor share that counted other threads too. The order of the cases is the same.
- **Too harsh and too kind:** a child's confirmations arrive in one burst; 5 ms apart the page sends 15 % more. On the other side the publishers are evenly spaced, nobody repeats, and no game runs beside it.
- **Not shown:** other layouts, slower devices, phones, real data channels, rooms of 100 and 200.

**Where the time goes,** by profile, own figures in Node and the reviewer's in Chromium:

| Share of the busy time                                                       | Node        | Chromium    |
| ---------------------------------------------------------------------------- | ----------- | ----------- |
| Checking the shape and size of messages, about 14 full checks for each frame | 50 and 55 % | 51 and 46 % |
| Of these: rows read back from the page's own memory                          | 27 and 31 % | 28 and 23 % |
| Of these: values the page has just built or is about to write                | 18 and 19 % | 18 and 19 % |
| Times, through the Temporal polyfill                                         | 9 and 8 %   | not split   |
| Finding and claiming work                                                    | 8 and 7 %   | not split   |
| Signatures                                                                   | 3 and 2 %   | not split   |
| Diagnostics, and the test itself                                             | under 1 %   | not split   |

- **The repeats are by design, not by accident:** the store hands out no row unchecked, whatever the store (`al-admission-decoder.ts`), and one decoder serves memory, IndexedDB and PostgreSQL. No ruling was found that rows in memory need it, and none against it. **So whether memory needs it is an open question for the maintainer, not a fault.** Part of the share is reading the stored text, which is needed.
- **What it could give:** about a tenth more confirmations a second, not more. An earlier single run gave a better figure (0.4 s behind and not 3 to 3.5 s); three runs each did not repeat it. See "Checking a message once, a design on paper".

**Who meets it today,** read in the code, not played. Of our games only AR Eye asks for receipts over `rtc` in a room.

- Its shots and hits go to the director alone, so one confirmation of a recipient each, not one of each player. A player fires at most 8 to 10 a second. In a room of 16 no page should come near the limit, also with everyone firing (estimate from the layout).
- For the whole room it asks twice a match, at its start and end. Its poses, combat ticks and snapshots ask for none.
- Arenas made in its lobby have no limit of 16 players; the server's default is 256.
- Relic, Dropworks and Grumpy Town ask for none over `rtc`.
- **An app on the platform meets it sooner:** `room.message('name')` opens a `notification` channel, and a plain send on it asks every player of the room for a receipt.

### Copies of one message from two relays: a fault, and a player loses nothing

A page keeps a message for later ("retains" it) when all three tries to write it were lost to other writes. If a second relay then brings the same message, the page compares the two copies whole. The list of the pages a copy has passed (`diagnostics.visitedPeerIds`) differs by path, so the page takes the second copy for a damaged record and throws `ALAdmissionCorruptionError` (`retainPending` in `al-inbound-message-admission.ts`).

- **Shown by failing tests on `main` 46c9f3b51** ([`retained-copy-from-two-relays-tests-main-46c9f3b51.patch`](https://github.com/intact-software-systems/ar-eye-hunter/blob/1ae6f3e3631dde09e1344e1fc4681bae28294305/playground/alm/alm-shed-trial-patches/retained-copy-from-two-relays-tests-main-46c9f3b51.patch)): at the runtime with the memory store and with IndexedDB, and at a whole page in a mesh. So it is no matter of the store.
- **What a player loses: nothing.** The message is delivered once and passed on, and its receipt completes. What is left is one error on the console, and no confirmation at once to the second relay; it gets none at once either when the two paths are equal and nothing is thrown.
- **In Chromium, by replay in rooms of 30 and 50:** none in 2,340 messages. Writes were lost 4,140 times, never three times in a row for one message.
- **With 30 % of the tries lost on purpose** (room of 30, 300 messages): 111 copies retained or met as retained, 20 refused. Four runs with the refusal and four without it: all 300 messages delivered in each of the eight; 251 to 262 receipts complete with it, 244 to 267 without. The receipts that are missing come from the lost tries, not from the refusal.
- It needs a mesh with paths of different length. No repair is made: the coordinating session keeps it on the backlog (`plans/backlog.md`). A repair would leave the passed pages out of the comparison, as an earlier ruling did for the origin's word to the server; everything else must still be equal.

### Checking a message once, a design on paper

Nothing of this is built, and the coordinating session accepted that it is not. The figures come from throwaway copies in Chromium: page `n3` in a room of 30 (instrument: [`confirmation-capacity-replay`](https://github.com/intact-software-systems/ar-eye-hunter/blob/1ae6f3e3631dde09e1344e1fc4681bae28294305/playground/alm/confirmation-capacity-replay/README.md)).

**What is repeated.** For each frame in or out a page checks a whole message about 18 times (205,740 checks, 5 publishers, 20 s).

| What is checked                                                            | Share | Is it needed?                 |
| -------------------------------------------------------------------------- | ----- | ----------------------------- |
| The very same object, checked a moment before                              | 52 %  | No, if it cannot have changed |
| A new object with the same text, mostly the page's own work row read again | 33 %  | Once for each row read        |
| A text not seen before: from the network, or just built                    | 15 %  | Yes                           |

**The size is not all the walk checks.** The same walk alone refuses a payload that is not JSON, a route name over 128 characters, more than 64 hops, more than 64 passed pages, lists over 256 entries, and fields that run code when read. So "leave out the size count" would leave out those too.

**What each way gives** (7 publishers, 429 confirmations a second due; three runs each, today's form six):

| Way                                                                             | Confirmations a second | Weakens a check? |
| ------------------------------------------------------------------------------- | ---------------------- | ---------------- |
| Today                                                                           | 326 to 343, mean 334   |                  |
| 1. Remember the checked object                                                  | 340 to 373, mean 354   | No               |
| 2. The same, and remember a work row's content while the row is the same object | 364 to 374, mean 370   | No               |
| 3. The same count, computed more cheaply                                        | 327 to 339, mean 333   | No, and no gain  |
| 4. No count anywhere (an upper limit, not a proposal)                           | 341 to 404, mean 378   | Yes, everywhere  |

So checking less gives about a tenth at best, and the page still falls behind at 429 a second. Runs differ by up to 10 %, so 1 is a small gain and 2 a likely one.

**Where the size is known already:** at a frame from the network, before it is parsed (`validateSerializedALMessageSize`), and at a row, whose text is there to be measured. Neither replaces the walk, for the reason above.

**The way I would take, if any: 1, and 2 with it.**

- A message the page has checked in full and frozen is remembered by the object itself. Asked again about that object, the check answers at once. Any other object, also a copy with one field changed, is checked in full.
- Only objects the decoder made itself, from a text, may be remembered. An object handed in by a caller would have to be frozen, and that is not the decoder's to do. The throwaway copy froze every checked object: all 12,828 tests of `packages/tests/shared` pass with it. The stricter form was not measured and can give less.
- The code has this for queue rows already: "one row object decodes once" (`decodedMessageRows`, #670, D287). Way 2 uses it for inbound work rows.
- **What still gets the full check once:** each frame from another page or the server, each row at each read that gives a new object, each message just built.

**What the stores keep.**

- IndexedDB gives a new object at each read, so each read is checked as today. The gain there is only the repeats after the read. Not measured with IndexedDB rows alone.
- PostgreSQL the same: each row read is a new object and gets the full check.
- The memory store may hand out the same row object; that is where way 2 helps.

**The check on reading must stay.** I would not leave it out.

**Rulings and tests that name it.**

- D361 (ruling R4): "the read-side JSON-safety walk is dropped on stored rows; wire decodes and the write side keep it." That was another walk, over values that `JSON.parse` had made, and it could refuse almost nothing (D353). It does not cover this one, which can refuse much.
- D287: a queue row is decoded once and passed on. D351, D362: no copies in decoders.
- `al-admission-decoder.ts`: "Called once for each present record before it leaves the storage boundary."
- Tests: `al-message-resource-limits.test.ts` holds each limit and that a caller's values are not changed; `al-inbound-admission-preparation.test.ts` holds that a message which grows over the limit by its deadline is refused before it is written. The grown message is a new object, so way 1 keeps this.
- No ruling found that asks for the count to be repeated on the same object.

**Tests it would need first:** a changed copy of a remembered message is checked again; a remembered message cannot be changed; a caller's object is never frozen; a damaged row is refused at each new read.

**My advice:** do not build it for the size of rooms. Confirmations that end with their sender's wait, and one frame for all confirmations of an answer, remove work and not only make it cheaper. It is worth doing only as a tidy-up.

**The recorder on both patches together, 60 s over `rtc` alone** (2026-12-28, 00:37 UTC; one run each for seeds 5 and 4, by the switch session, not reviewed). Neither run jammed for long this time, so a bad run is still not recorded.

|                                                        | Seed 5                                | Seed 4                         |
| ------------------------------------------------------ | ------------------------------------- | ------------------------------ |
| Well again after                                       | 20 s                                  | 15 s                           |
| Most copies held                                       | 999                                   | 405                            |
| New held confirmations a second, steps of 2 s          | 30, 138, 220, 153, 135, 72, 66, 27, 0 | 14, 100, 122, 87, 95, 31, 7, 0 |
| Confirmations the busiest page wrote in the first 16 s | 2,319                                 | 1,580                          |
| Of these, content it had written before                | 1,345 (58 %)                          | 548 (35 %)                     |
| Of these, while the earlier one still waited           | 643                                   | 221                            |

- **No confirmation was tried after its end,** in a browser too. The last try of those that never left came 3 ms or more before the end.
- **The new ones come as fast as the amount held asked for:** 135 to 220 a second for 8 s in seed 5. My 54 was too low.
- **Repeats fill the lane.** The returning page sends each message about three times, and each copy draws the whole round again: at the median 22 frames for 7 different contents in seed 5. A frame has 1,350 bytes; these were 77 and 38 % of what that page sent.
- **What follows for the ways, calculated and not run:** leaving out a confirmation while the same one still waits (way 2) would save 28 and 14 % of those written. One frame for each answer (way 3) would send at best about 3 frames for a message in seed 5 and not 22. The switch session reckons with less, 1,680 held frames down to about 610 and half of the bytes left, since not all confirmations leave together.
- **So way 2 is not designed further:** alone it saves too little, and the repeats that come after the first one has left stay.

### How large one frame for all confirmations of an answer gets, on paper

Counted with the frame format of the bundling trial (`al-ack-bundle.ts` on `claude/alm-bundled-confirmations`): the message once, then for each confirmation its author, state, time and own signature. How many confirmations cross a link comes from the layouts of the server's planner counted above. Nothing was run.

One confirmation alone has about 1,290 bytes; in a common frame each further one adds about 330, of which its signature is 86 and its key's name 43. So never less than about a quarter of today's bytes is left.

| Players | Confirmations of one message on its busiest link, mean and most | Today, KB | One frame, KB | Bytes left on that link | Bytes left in the whole room |
| ------- | --------------------------------------------------------------- | --------- | ------------- | ----------------------- | ---------------------------- |
| 7       | 6, 7                                                            | 7.8, 9.1  | 2.8, 3.1      | 35 %                    | 54 %                         |
| 15      | 14, 15                                                          | 18, 19    | 5.4, 5.8      | 30 %                    | 47 %                         |
| 30      | 27, 41                                                          | 35, 53    | 9.7, 14       | 27 %                    | 45 %                         |
| 100     | 97, 157                                                         | 126, 204  | 33, 52        | 26 %                    | 41 %                         |
| 200     | 200, 283                                                        | 259, 367  | 67, 95 in two | 26 %                    | 39 %                         |

- **Against our own limits:** a payload may have 64 KiB and a list 256 entries. About 210 confirmations fit in one frame. Up to 100 players one frame is enough; at 200 the busiest links need two, and the trial's code splits by itself.
- **Against the data channel:** it takes a new frame while fewer than 64 KiB wait, and calls itself free again at 16 KiB. (The 64 KiB is the high mark, not the low one.) From about 47 confirmations one frame alone is over the low mark. The largest frame is about 67 KB; Chromium's limit for a message is 256 KiB, from general knowledge and not checked here.
- **On a slow link of 160 kbit/s,** one full round for one message at the mean takes about 0.1 s at 7 players, 0.5 s at 30, 1.6 s at 100 and 3.3 s at 200; today 0.4, 1.7, 6.3 and 13 s. The wait for a confirmation is 2 s. So at 200 players one frame still comes too late there, and at 100 there is room for one message at a time.
- **This is the best case.** It takes all confirmations of a message as leaving together. In the trial a work round hands over at most 16, so a frame carries at most 16: 13 frames and 79 KB for the mean at 200 players, not 67. And they do not all arrive at once: that trial calculated about half of the bytes left with marks 25 ms apart (52 % at 15 players, 46 % at 50).
- **The signatures set the floor.** Fewer bytes than this need fewer signatures, which is another design.

### Ended rows that stay in memory: bounded, on `main` too

Asked for by the coordinating session; `main` 1ee562edc without browsers, own runs, not reviewed. **Nothing grows without end, so there is no failing test and no backlog entry.**

- **What takes them:** the lane sweeps its whole memory at most once every 60 s, when it looks for work (`evictWhenDue` in `al-outbound-store-lane.ts`; its README states it).
- **An hour with one channel full** (simulated time): 20 confirmations a second with a life of 8 s, 36,000 of them: at most 160 ended rows waiting at any look, and no more in the last minutes than in the first. 8 a second with today's life of 30 s: at most 16. The looks were 290 s apart, 12 in the hour.
- **On a lane that never catches up** (real time, 190 s, 150 a second): up to 1,939 ended rows waiting, back to about 100 to 360 soon after each sweep. With both patches, 125 s: up to 909.
- **All rows together** reach about 21,000 there just before a sweep, mostly finished ones. That is what one minute of that many confirmations leaves.

| What happens                      | Are the ended rows taken?                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The channel gets room again       | Not by that. At the next message after the 60 s, all at once                                           |
| The channel closes                | The same                                                                                               |
| Time alone, nothing sent          | No: 100 to 190 s later the same rows were there. None are added either                                 |
| The session's sender is shut down | Not by that. By its documentation the memory goes with the session; not measured                       |
| The page leaves the room          | Not run. The memory belongs to the session, not to the room, so I expect the next message to take them |

### A room of 3, judged

"Mostly `live`", one player with 160 kbit/s each way, five blocks, 55 valid runs, processor at most 62 %.

| Carrier  | Way       | Weak `command` | Weak player connected | Weak `notification` | Healthy `live` | Wrongly failed of 360 |
| -------- | --------- | -------------- | --------------------- | ------------------- | -------------- | --------------------- |
| `ws`     | A         | 43 to 50 %     | 58 to 77 %            | 42 to 50 %          | 100 %          | 60 to 68              |
| `ws`     | R         | 50 to 58 %     | 66 to 74 %            | 50 to 59 %          | 100 %          | 3 to 6                |
| `ws`     | R + O     | 60 to 67 %     | 67 to 79 %            | **27 to 29 %**      | 100 %          | 0                     |
| `ws`     | R + O + S | 89 to 92 %     | 86 to 89 %            | 47 to 49 %          | 100 %          | 0                     |
| `rtc`    | A         | 75 to 78 %     | 100 %                 | 75 to 78 %          | 100 %          | 217 to 233            |
| `rtc`    | R         | 81 to 86 %     | 100 %                 | 83 to 87 %          | 98 to 99 %     | 123 to 150            |
| `rtc`    | R + L     | 90 to 95 %     | 100 %                 | 89 to 95 %          | 97 to 100 %    | 41 to 99              |
| Fallback | A         | 36 to 50 %     | 58 to 73 %            | 36 to 51 %          | 100 %          | 51 to 88              |
| Fallback | R         | 46 to 58 %     | 58 %                  | 47 to 57 %          | 100 %          | 43 to 48              |
| Fallback | R + O     | 89 to 93 %     | 80 to 91 %            | 78 to 79 %          | 100 %          | 0 to 9                |
| Fallback | R + O + S | 92 to 100 %    | 91 to 100 %           | 77 to 86 %          | 100 %          | 0 to 2                |

- R with O and S against A, in points: `command` +44.0 ± 4.6 over `ws` and +52.9 ± 5.8 with fallback, connected +22.2 ± 10.3 and +35.7 ± 7.6 (in the room, see "Browser alone, and with the server").
  All clear by the rules above. S works at the server; without it the gain in `command` over `ws` is +17.0 ± 1.6, and connected stays below the 10 points asked for.
- `live` to and from the weak player stays at 0 to 7 % whatever is done, except 11 to 16 % under R over `ws`, with or without S. What it sends itself over `ws` comes to 7 to 13 % today, 21 to 30 % under R and 2 to 3 % under O; what it receives to about 1 %.

### R with S and without O, judged

Room of 3, "mostly `live`", five blocks beside new runs of R + O + S, 20 valid runs on 2026-12-27, processor at most 57 %. Lowest to highest run.

| Carrier  | Way       | Weak `command`s | Weak `notification`s | Its own `notification`s | In the room | Healthy `live` |
| -------- | --------- | --------------- | -------------------- | ----------------------- | ----------- | -------------- |
| `ws`     | R + S     | 69 to 72 %      | 69 to 73 %           | 65 to 72 %              | 66 to 72 %  | 100 %          |
| `ws`     | R + O + S | 89 to 92 %      | 48 to 49 %           | 3 to 5 %                | 86 to 89 %  | 100 %          |
| Fallback | R + S     | 52 to 60 %      | 52 to 60 %           | 42 to 53 %              | 58 to 59 %  | 100 %          |
| Fallback | R + O + S | 91 to 97 %      | 77 to 82 %           | 56 to 65 %              | 84 to 95 %  | 100 %          |

- **By the rule R + S does not replace R + O + S:** its `command`s are 20.4 ± 3.0 points lower over `ws` and 40.5 ± 4.8 lower with fallback; 5 were allowed. Its `notification`s are 21.4 ± 2.1 higher over `ws` and 25.5 ± 4.9 lower with fallback.
- **Against today, over `ws`, it passes for `command`s:** +23.5, clear beyond 3.6, and `notification`s gain the same (clear beyond 3.8). In the room +4.0, not clear. With fallback `command`s gain +9.4, which is below the 10 asked for, and the time in the room does not gain (-3.2, not clear).
- The new runs of R + O + S repeat the earlier ones, but with fallback the connection was lost in all five, where the first five had two losses.

### The other conditions, three runs each

A against the last way of its carrier (R + O + S; over `rtc` R + L).

| Condition        | Carrier  | Weak `command`         | Weak `notification` | Healthy `live`              |
| ---------------- | -------- | ---------------------- | ------------------- | --------------------------- |
| Good network     | all      | 100 %, 100 %           | 100 %, 100 %        | 100 %, 100 %                |
| One slowed page  | all      | 100 %, 100 %           | 100 %, 100 %        | 91 to 100 %, 96 to 100 %    |
| Too much         | `ws`     | 41 to 42 %, 80 to 87 % | 41 to 43, 42 to 48  | 100 %, 100 %                |
| Too much         | `rtc`    | 51 to 52 %, 55 to 59 % | 50 to 51, 56 to 59  | **94 to 99 %, 31 to 39 %**  |
| Too much         | Fallback | 24 to 27 %, 57 to 71 % | 24 to 26, 37 to 46  | 100 %, 100 %                |
| Short queue      | `ws`     | 57 to 61 %, 92 to 93 % | 57 to 61, 50 to 51  | 100 %, 100 %                |
| Short queue      | `rtc`    | 74 to 82 %, 94 to 99 % | 78 to 80, 96 to 99  | 99 to 100 %, 100 %          |
| Short queue      | Fallback | 44 to 53 %, 100 %      | 44 to 53, 87 to 89  | 100 %, 100 %                |
| Room of 8        | `ws`     | 50 to 61 %, 86 to 88 % | 50 to 62, 23 to 24  | 99 to 100 %, 100 %          |
| Room of 8, 120 s | `rtc`    | 58 to 86 %, 58 to 91 % | 58 to 87, 57 to 90  | **22 to 68 %, 14 to 49 %**  |
| Room of 8, 120 s | Fallback | 49 to 51 %, 96 to 98 % | 50 to 52, 60 to 81  | **70 to 100 %, 39 to 83 %** |

For "one slowed page" the last column holds all pairs: the healthy ones among themselves have 100 %. In the room of 8 with fallback the healthy `command`s fell from 100 % to 93 and 94 % in two of three runs. Some runs of block 2 went on beside another test (see the rules).

"120 s" are the runs with the wrong re-plan age. A over `rtc` in the room of 8 has five runs.

### A weak player harms the healthy ones in a room of 8, on unchanged code

`rtc`, A, 15 s re-plan age. Without a weak player, 99 to 100 % of the healthy `live` came in time in all five sessions.
With one, each session, and where the loss lies in points of all healthy `live`:

| Weak player joins | Its neighbours      | Healthy `live` in time | Lost through it | Lost beside it | Path not seen |
| ----------------- | ------------------- | ---------------------- | --------------- | -------------- | ------------- |
| third             | 1                   | 19 %                   | 0               | 81             | 0             |
| third             | 4                   | 8 %                    | 80              | 6              | 6             |
| third             | 1                   | 70 %                   | 0               | 29             | 0             |
| third             | 1, moved once       | 87 %                   | 0               | 12             | 0             |
| third             | 4                   | 16 %                   | 81              | 0              | 2             |
| last              | 1                   | 61 %                   | 0               | 36             | 0             |
| last              | 2, later 1          | 42 %                   | 10              | 46             | 0             |
| second            | 1                   | 84 %                   | 0               | 15             | 0             |
| second            | 3 for 115 s, then 1 | 24 %                   | 64              | 8              | 4             |

- **Beside** costs healthy players mostly `live`: 98 to 100 % of their `command`s came in time there in eight sessions, 90 % in the ninth.
- **Through** costs them `command`s too: 15, 15, 19 and 28 % in time in the four sessions with such a path.
- **A relay's place hurts the weak player itself.** Of the `command`s to and from it 82 to 87 % came in time in the five sessions in which it had one neighbour,
  33 to 68 % in the four in which it was a relay for some or all of the time.
- **With fallback the server carries what a weak relay loses.** Three sessions; in one the weak player was on a healthy path: all 177 `command`s and 178 `notification`s
  whose path went through it came in time, all over `ws`, and 50 % of the `live`. All healthy `live` in the three: 96, 62 and 90 %.
- `live` is timed from when it was due. In one session with fallback a healthy page beside the weak player was so busy that it offered its messages up to
  38 s late. The machine was 88 % busy, so that is not yet put down to the product.

### Why a weak relay stays

- The round-trip probe travels in the channel that is full. Where the weak player's link was measured at all, the probes stopped within seconds of the bad time, and the
  server kept the last 1 to 2 ms for up to 60 s, without weighing its age. After that it had no value, which starts nothing.
- After five probes without an answer a page never probes that link again, also when the network is good. Shown by a test on the real class
  for ten good minutes; a repair of three lines waits for the maintainer, as it changes one line of an existing test. (Added on
  2026-12-30: ruled and repaired since, by itself, D1485.)
- A true reading would not be enough. On the real planner, 40 seeded rooms of 8 without a leader for each case, the weak relay became a leaf in 0 % when every link of the
  layout had a reading, and in 23 to 63 % when about 60 % of the healthy links had one. A link nobody measured weighs as much as the slowest measured one, so the
  way around the weak player looks as slow as the way through it, and the rule of 25 % refuses. If the weak player is the leader: 0 %.
- In a room of 30, a mesh by default, no healthy player depended on the weak one alone.

### Most links of a larger room are never measured

Found while asking why the planner's records lacked readings. It needs no weak player.

- In eight sessions of the room of 8, before the bad time, 25 of 57 links of the layout carried no probe. The server's own reports agree in the three sessions compared.
- A page picks the peers it measures from the planned layout. When the layout becomes the accepted one, that record is emptied, and the page picks up to five
  peers of the whole room by a hash, the fallback meant for "no layout yet". `docs/rallar-rtc-rtt-reporting.md` says otherwise.
- **Since when:** #381 of 2026-08-31 split one record into a planned and an accepted one, emptied the planned one on acceptance, and let the pick read the planned one. Before it
  there was one record.
- **Size, calculated:** a link is measured with a chance of about 5 / (N - 1): all links up to 6 players, 71 % at 8 (56 % seen), 17 % at 30, 2.5 % at 200.
- **Repair:** one reading of "the layout to measure" for the three places. The test with 30 players fails on `main` and passes with it.
- **The pick must not go in alone.** With readings on every link the planner moved no weak relay to a leaf in the seeded rooms above, with readings on some it moved 23 to 63 %. The
  fault behind that is the planner's rule for a link nobody measured, not the better reading.
- **Other readers of the planned record** (read, not run): dialling reads both records; the sending side and the room formation handle want the plan that is ahead, and nothing is what they
  expect after acceptance. None was found that goes wrong the same way.

- **A limit left as it is:** the page cuts its pick to the limit before it leaves out the links the other side measures. A limit below its number of neighbours can so leave a link
  unmeasured. With the defaults, 5 and 5, it does not happen.

**Where the repairs are.** As two commits on the branch of #1415, with their tests. They are kept there only so that they are not lost: #1415 is closed without merging. A pull request of
their own is cut from them if the maintainer allows it.

**Both repairs in the browser.** Room of 8 over `rtc`, the weak player joins last, 150 s of good network after the bad time. The pick is repaired in all four sessions, the
probe that goes on in two:

| Session        | Processor  | Layout links measured before the bad time | Probes on the weak link                 | First reading after the bad time |
| -------------- | ---------- | ----------------------------------------- | --------------------------------------- | -------------------------------- |
| Pick alone     | 93 %, void | 8 of 8                                    | until 1 s, then none to the end (274 s) | none                             |
| Pick alone     | 69 %       | 7 of 7                                    | until 1 s, then none to the end (274 s) | none                             |
| Pick and probe | 83 %       | 8 of 8                                    | again from 126 s, every 5 s             | 171 s                            |
| Pick and probe | 71 %       | 7 of 7                                    | again from 126 s, every 5 s             | 131 s                            |

- At 171 s the answers came late because the other side's channel stayed nearly full until then: its backlog outlived the bad time by 50 s, and a full channel drops the answer.
- During the bad time neither repair gives a true reading, and the healthy players' `live` is no better: 48 % (pick alone), 37 and 56 % (both). The weak player was no relay in these sessions.
- Each repair changes one existing test, which is the maintainer's to rule on. The probe: the last line of "reports a missing peer after exactly the configured unanswered ping
  threshold", that no further ping leaves. The pick: "notifies with final desired and canonical degree-limited RTT peers" gave the page an accepted layout and expected the hashed peer; its limit
  goes from 1 to 2 and it expects the layout's neighbour. The other 1,509 tests of the 79 files around the pick pass, and 1,386 in 91 files around the probe.

**Which earlier numbers rest on such readings.**

- Not slice 1's link estimates: they come from receipts and refusals of ALM's own messages, not from these probes.
- Not runs with up to 6 players: every link is measured there. The severe baseline (3 players) and the judged room of 3 stand.
- In part, rooms of more than 6 over `rtc` or with fallback: every room of 8 here, the 7-player rows of the switch comparison (#1413) and the rooms of 8 of the lifetime
  trial (#1414). What was counted there is real, but the layout under it was planned with readings of only part of the links.
- Not followed up: the game code that elects a director takes a round-trip time as input (`packages/shared-web/game/director/election.ts`), 150 ms if none is given.

### The lane test without browsers

One page with real queues and one full channel, receipts on, three runs each, 2026-12-26. "Stuck" takes nothing, "slow" 20 kB/s. Each number is one run.

| Form                                      | `live` to other channels, stuck, 8 | the same, 30       | Weak `command`s in time, slow, 30 | Typical wait of these |
| ----------------------------------------- | ---------------------------------- | ------------------ | --------------------------------- | --------------------- |
| A                                         | 11 to 54 %                         | 4 to 7 %           | 98.9, 97.3, 98.9 %                | 6.7 s                 |
| P+                                        | 99.7, 98.3, **50.5 %**             | **79, 34, 64 %**   | 99.4, 98.3, 97.8 %                | 3.9 to 4.9 s          |
| W                                         | 99.4 to 100 %                      | 96 to 99 %         | **87.6, 91.2, 92.3 %**            | 13.6 to 13.8 s        |
| **P+R**: P+ with one try per 20 ms        | 100, 100, 100 %                    | 99.2, 100, 98.5 %  | 97.0, 97.8, 97.8 %                | 5.3 to 5.4 s          |
| **W+E**: W without copies of what is over | 100, 100, 100 %                    | 99.7, 99.7, 98.6 % | 99.7 % in all three               | 9.6 s                 |

- **By the rule above P+ and W fail; their adjusted forms P+R and W+E pass** and go to the browser.
- P+ fails because its tries grow with the copies held: about 320 a second at 170 copies. P+R makes 50 a second however many there are.
- W waits long because it still sends copies whose message is over. W+E takes these out. Its sender is still told "receipt ran out" for 595 to 599
  of about 720 reliable messages, P+R's for 138 to 181.
- Size: P+R 41 lines added, 7 removed, one file, one constant. W+E 69 and 12, four files, and one state more.
- **Limit:** at 30 players A was so loaded that it sent fewer messages, and it ran for a shorter time. Its row there is not a clean comparison for the weak player.
- Inferred, not measured: with 170 copies held, one copy under P+R waits about 3.4 s between two tries, and its hand-over to `ws` can take several seconds.

### The lane repair in the browser

Room of 8 over `rtc`, 15 s, the weak player joins last, 19 sessions on 2026-12-26, one at a time, processor at most 86 %. "Beside weak" is healthy `live` whose sender or
relay also serves the weak player. In brackets: that share of all healthy pairs.

| Session | A: beside weak | A: weak `command`s | P+R: beside weak | P+R: weak `command`s | W+E: beside weak | W+E: weak `command`s |
| ------- | -------------- | ------------------ | ---------------- | -------------------- | ---------------- | -------------------- |
| 1       | (8 %)          | 87 %               | 100 % (33 %)     | 86 %                 | 77 % (50 %)      | 85 %                 |
| 2       | (none)         | 82 %               | 99 % (92 %)      | 88 %                 | (none)           | 82 %                 |
| 3       | 64 % (20 %)    | 85 %               | 100 % (33 %)     | **55 %**             | 72 % (39 %)      | 81 %                 |
| 4       | (none)         | 85 %               | 100 % (17 %)     | 82 %                 | 79 % (45 %)      | 83 %                 |
| 5       | 15 % (68 %)    | **75 %**           | 98 % (67 %)      | 86 %                 | 75 % (17 %)      | 81 %                 |
| 6       | 17 % (76 %)    | 84 %               |                  |                      | 92 % (78 %)      | **78 %**             |
| 7       | 31 % (31 %)    | **81 %**           |                  |                      |                  |                      |
| 8       | 10 % (57 %)    | 83 %               |                  |                      |                  |                      |
| Mean    | 27 %           | 83 %               | **99 %**         | 79 %                 | **79 %**         | 82 %                 |

- **Both forms pass; P+R is taken.** Beside weak: P+R +72 points (clear beyond 23), W+E +52 (clear beyond 24). Weak `command`s: -3.7 and -1.3 points, `notification`s -3.8 and
  -1.8; the rule allows 5. W+E is not better by 5 points anywhere, so the smaller change is taken.
- **Bold `command`s:** sessions in which the weak player passed messages on for others. P+R's session 3 is one: 55 % of the weak player's `command`s, and of the healthy pairs that go
  **through** it 0 % of the `live` and 23 % of the `command`s came in time. A's sessions 5 and 7: 0 and 1 % of that `live`, 19 and 46 % of those `command`s. No lane repair changes that case.
- Without session 3 P+R's weak `command`s are at 85.2 %. The limit of this comparison: how often the weak player becomes a relay is chance here, and the few sessions do not even it out.
- Sessions with less than 10 % beside weak are shown and left out of that mean, as the rule says; three more were run for A and one for W+E.
- **"No harm to the weak player" was not proven by these runs, only not contradicted. Since settled for `rtc` alone with 65 sessions of each, see "The lane repair does not harm the weak player, judged".** The -3.7 points have an uncertainty of ±14.7. If there is no real difference, about 32 sessions of each kind would narrow that to 5 points, some 4 hours; if the
  real one is -3.7, about 470 of each, which is out of reach. Nearly all of the uncertainty comes from the sessions in which the weak player was a relay. Without these it is +0.8 ± 3.4, inside the 5 points; that choice was made after seeing the figures. And 7 of 9 of these `command`s are its own sends. Of those sent **to** it only 21 to 57 % came in time under A, 17 to 52 % under P+R and 13 to 35 % under W+E.
- The recount judged "beside" from the neighbours and not from fresh copies, which a stuck lane does not make. It gives 71 and 24 % for A's sessions 3 and 7, 75 and 79 % for W+E's sessions 3 and 5, and "clear beyond" 26 and 27. The verdict is the same.
- W+E's session 6 had pairs through the weak player too: 2 % of their `live` and 21 % of their `command`s in time. Receipts were on in every session, since `command` and `notification` ask for them; a session of its own was not made.

### Do more true readings help the planner?

The real planner code with invented rooms, no browser and no messages, 2026-12-26. One relay's lane is full for 60 s and gives no reading. After that it
has room now and then, and a reading, if there is one, says 2,000 ms. **Each cell:** share of rooms in which the weak relay is a leaf 180 s after
the lane filled · median seconds until then · new layouts an hour in a healthy room. Two values are calm links / links with the values of our own
browser recordings, which jump up to 1.9 s. **(i)** weighs a link nobody measured by the median of the measured ones, not by the slowest.

| A tree of         | 8 (40 rooms)                   | 30 (40 rooms)                  | 200 (10 rooms, recorded values) |
| ----------------- | ------------------------------ | ------------------------------ | ------------------------------- |
| Neither repair    | 33/60 % · 79/85 s · 0/4.1      | 13/13 % · 70/79 s · 0.1/0.6    | 0 % · none · 0/0                |
| Probe goes on     | 38/48 % · 77/86 s · 0/4.1      | 13/8 % · 70/79 s · 0.1/0.6     | 0 % · none · 0/0                |
| Pick repaired     | 30/65 % · 74/84 s · 0/0.4      | 55/68 % · 77/80 s · 0.2/6.7    | 80 % · 85 s · 3/36              |
| Both              | **0/10 %** · none/97 s · 0/0.4 | **5**/90 % · 62/89 s · 0.2/6.7 | 100 % · 84 s · 3/36             |
| Neither, with (i) | 5/25 % · 77/74 s · 0.1/9.5     | 8/30 % · 25/36 s · 0.5/7.8     | 10 % · 34 s · 0/9               |
| Probe, with (i)   | 50/53 % · 79/82 s · 0.1/9.5    | 23/33 % · 82/57 s · 0.5/7.8    | 10 % · 34 s · 0/9               |
| Pick, with (i)    | 13/35 % · 81/87 s · 0.1/14.3   | 23/93 % · 72/83 s · 0.7/52     | 100 % · 84 s · 3/71             |
| Both, with (i)    | 53/60 % · 81/81 s · 0.1/14.3   | 93/100 % · 80/75 s · 0.7/52    | 100 % · 84 s · 3/71             |

- **A tree is the default only from 5 to 15 players.** From 16 on the default is a mesh. There nobody became a leaf, and nobody depended on the weak player.
  The columns for 30 and 200 hold only for a room that asks for a tree.
- **At 8 no combination is clearly better than today.** Both repairs with (i) reach 21 and 24 of 40 rooms, today 13 and 24 (Fisher p = 0.11 and 1.0).
- **Both repairs without (i) are clearly worse than today at 8**: 0 and 4 of 40 rooms (p < 0.001 each). The fault is in the planner's rule: one slow
  true reading makes every untried link weigh as much, so no other layout looks better. So the two together must not go in without a change of that rule. The probe repair alone is not worse (38 and 48 % against 33 and 60 %); it is the maintainer's to rule on, by itself.
- (i) alone is clearly worse at 8 too: 2 and 10 of 40 (p = 0.003 each).
- **No combination acts while the lane is full.** At 8 at most 2 rooms in 40 changed in the first 60 s, today's planner among them. The server keeps an old reading for 60 s, and a full lane gives no new one.
- A healthy page that is quiet for 5 minutes loses its place as a relay in 73 % of rooms of 8 today (recorded values), with (i) in 28 to 40 %.
- The new layouts an hour at 30 come from 20 rooms. Hour figures at 200 come from 2 or 3 rooms of 20 minutes. Recorded values come from rooms with a weak player on one busy machine, so the second
  numbers for new layouts are likely too high for a real healthy room (inferred).

Two more ways were tried on the same bench, at 8, recorded values, the pick of today / every link read:

| Way                                                               | Silent relay a leaf in 120 s | Median seconds   | A healthy quiet page loses its place | Lines |
| ----------------------------------------------------------------- | ---------------------------- | ---------------- | ------------------------------------ | ----- |
| Today                                                             | 53/50 %                      | 81/81            | 73/73 %                              |       |
| (ii) a link of the layout silent for 15 s counts as 1,000 ms      | 65/58 %                      | 49/74            | 78/75 %                              | 33    |
| (i) and (ii)                                                      | 53/65 %                      | 46/37            | 60/70 %                              | 40    |
| (iii) the page says that a lane is full, the planner makes a leaf | 100 %                        | 5, by assumption | as today                             | 22    |

- (iii) alone finds the weak relay every time. **Its danger:** where the healthy neighbours are the ones to report the full lane, they became the leaves
  and the weak player stayed needed in every room of 8. A page that says "full" and "free" every 20 s caused 26 new layouts in 10 minutes in a mesh of 30.
  It needs a new field in a message, and limits that nobody has measured.
- **A weak leader stays a relay** under (i) and (ii) (0 to 3 %). (iii) leaves it one link; the longest way then grows from 2 to 4.5 hops at 8. A room has a
  leader while an appointed director is present; AR Eye, Grumpy Town and Dropworks appoint one, none was found in Relic.
- What today's rule rests on: D230 for the 25 % and 10 ms, D205 and D659 for the weight of a link nobody measured. No decision was found for the 60 s and the 30 s.
- During the work another test reset this code by mistake, twice. The runs above start after that, and the main ones at 8 were repeated with a checksum of the code.

### What a mesh from 5 players would change, calculated

**Where the tree comes from:** a plan of 2026-06-03 (`plans/rallar-rtc-topology-tree-mesh-plan.md` at `36c0795d8`) states star to 4, tree from 5 to 15 and mesh from 16. It gives a
reason for the star's end (at most 3 links) and for the limit of 5 links, which holds for tree and mesh. It gives none for a tree and not a mesh from 5 to 15, and no measurement.
No entry in the decision record sets it. It is a setting of the server and of a room, so a change of the default is small.

The real planner and the real choice of next hops, 40 rooms each, no browser. Today's tree → mesh. Each player is taken as the weak one in turn. Calm links; "a/b" is calm / recorded values.

| Players                                               | 5         | 8         | 12           | 15           |
| ----------------------------------------------------- | --------- | --------- | ------------ | ------------ |
| Healthy pairs with no way around the weak player      | 28 → 0 %  | 20 → 0 %  | 16 → 0 %     | 15 → 0 %     |
| The same, worst-placed weak player                    | 80 → 0 %  | 81 → 0 %  | 77 → 0 %     | 75 → 0 %     |
| Links of a page, mean                                 | 1.6 → 2.8 | 1.8 → 3.3 | 1.8 → 3.5    | 1.9 → 3.6    |
| Copies of one value, whole room                       | 4 → 5.2   | 7 → 10.9  | 11 → 19.4    | 14 → 26.3    |
| Copies the weak player passes on, one value from each | 2.4 → 2.4 | 5.3 → 7.6 | 9.2 → 15.9   | 12.1 → 22.7  |
| Copies the busiest page sends, one value from each    | 10 → 9    | 27 → 21   | 47 → 36      | 60 → 48      |
| Receipts for one `command` (3 to 5 rooms)             | 11 → 12   | 18 → 26   | 35 → 72      | 44 → 149     |
| Longest shortest way in hops                          | 3.2 → 2.0 | 3.9 → 3.0 | 4.7 → 3.5    | 5.3 → 4.1    |
| New layouts an hour, healthy room                     | 0/0.4 → 0 | 0/4 → 0   | 0.1/12.6 → 0 | 0.1/11.9 → 0 |

- **The mesh takes away the dependence completely; the price is 1.3 to 1.9 times the copies** as planned, for the weak player too. The run of the real sending code gives more: 1.45, 1.5, 1.9 and 2.3 times. What that does to a weak player's full lane is not calculated: only a run can tell.
- **No page chooses a way.** It sends to every neighbour that the copy does not already name as visited. The first copy to arrive counts and is passed on, later ones are dropped. So
  nothing has to notice that the weak player is slow. `live` and a room's `command`s go the same ways.
- The first copy does not always take the shortest way: at 12 and 15 players it took 5.1 and 6.2 hops in the mesh against 4.7 and 5.3 in the tree, though fewer milliseconds.
- When the weak player passed nothing on, exactly the pairs without a way around it were missed, in all 800 cases tried.
- What a mesh gives up: a reported dead connection changes its layout only when the room would fall apart ([limits](../../docs/rallar-alm-limits.md)); in a tree every report does.

### A mesh from 5 players in the browser, and the one table

Room of 8 over `rtc`, 15 s, player 3 weak, 34 sessions on 2026-12-26 and 27, one at a time. Mean, and in brackets the lowest run. "Repair" is P+R, "both" is P+R with the mesh.

| With one weak player                | Today       | Repair      | Mesh alone        | Both          |
| ----------------------------------- | ----------- | ----------- | ----------------- | ------------- |
| Valid runs of those made            | 5 of 5      | 5 of 5      | **0 of 10**       | 4 of 6        |
| Healthy `live` in time              | 35 % (9 %)  | 80 % (64 %) | void: 66 % (32 %) | 98.5 % (98 %) |
| Healthy `command`s in time          | 70 % (53 %) | 89 % (77 %) | void: 100 % (100) | 100 % (100 %) |
| Weak player's `command`s            | 57 % (35 %) | 80 % (71 %) | void: 64 % (31 %) | 66 % (44 %)   |
| Weak player's `notification`s       | 58 % (36 %) | 82 % (78 %) | void: 65 % (36 %) | 65 % (42 %)   |
| Weak player's own `live`            | under 1 %   | under 1 %   | under 1 %         | under 1 %     |
| Weak player in the room, lowest run | 90 %        | 100 %       | void: 81 %        | 84 %          |
| Sent by a page, mean and most       | 5.9, 19 MB  | 10.9, 40 MB | void              | 14.7, 39 MB   |
| Receipts sent by a page in 120 s    | 1,246       | 1,981       | void              | 1,826         |
| Processor                           | 75 %        | 79 %        | 91 to 97 %        | 87 %          |

| In a wholly healthy room         | Today            | Repair  | Mesh alone             | Both    |
| -------------------------------- | ---------------- | ------- | ---------------------- | ------- |
| Runs                             | 3                | 1       | 3                      | 1       |
| `live` in time, each run         | 100, 100, 99.8 % | 99.9 %  | 99.6, **97.8, 97.7 %** | 99.2 %  |
| `command`s and `notification`s   | 100 %            | 100 %   | 100 %                  | 100 %   |
| Sent by a page, mean             | 17.2 MB          | 17.1 MB | 27.5 MB                | 27.0 MB |
| Receipts sent by a page in 120 s | 1,647            | 1,669   | 2,465                  | 2,513   |
| Processor                        | 67 %             | 66 %    | 80 %                   | 87 %    |

By the rule written before:

- **The repair passes.** Healthy `live` +45 points, clear beyond 29. **About half of that is chance of the layout:** pairs through the weak player were 39 % of the healthy pairs today and 19 % with the repair. Without them it is 62 to 96 %, +34 and not clear (42). The better evidence is the +72 beside the weak player, above. The weak player's `command`s are 22 points higher, not clear (23).
- **The mesh fails in a healthy room:** two of three runs are below the 99 % asked for in every run. Runs at 15 players, planned for the case that the room of 8 passed, were not made.
- **The mesh alone with a weak player cannot be judged here.** All five runs and their five repeats were over 90 % processor. Its figures above are shown and not used.
- **Both against today:** healthy `live` +63.5 points, clear beyond 22. The weak player's `command`s +9, not clear.
- **Both against the repair alone:** healthy `live` +18.1 points and **not clear** (18.7). The weak player's `command`s -13 and its `notification`s -17, neither clear: undecided, and not a pass.
  One run of "both" and its repeat are void, so it stands on four runs.

What the runs show beside the rule:

- **The mesh does take away the dependence.** In every valid run of "both" all healthy `command`s arrived, also where the first copy came through the weak player; there 98 to 99 % of the `live` was in time.
  With the repair alone the weak player was a relay in three of five runs. Of the healthy pairs through it 20, 11 and 4 % of the `live` and 68, 48 and 26 % of the `command`s were in time.
- **Why `live` misses in a healthy room:** of 988 missed copies in the three mesh runs, 987 belong to a value that its own page replaced by a newer one before it was sent. None of these values reached anyone, and the next
  was offered at most 350 ms later. They were not lost on the way. Eight pages share four processor cores here, and the mesh keeps them busier. Whether one page on a device of its own replaces as many is not known.
- The price in a healthy room is 1.6 times the bytes, as calculated (1.55), and 1.5 times the receipts.
- That the weak player gets less because the mesh sends more copies into its full lane is inferred, not measured.
- (iii), the page that says that its lane is full, was not run in a browser. It stays on paper with its dangers, above.

### Not shown

- Loss and delay of the network are not covered: the paths are only narrow. What R costs where a copy is really lost is therefore open.
- One machine, 3 and 8 players, one weak player, text that hardly compresses. Real game messages compress far better over `ws`.
- That the full lane causes the loss "beside" is shown in a test without browsers, and the repair's gain in browsers supports it. The lane repair ran in browsers only in rooms of 8.
