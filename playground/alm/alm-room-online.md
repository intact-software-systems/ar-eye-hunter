# A room stays online on a bad network

Trial for the plan [Adaptive ALM](../../plans/active/alm-adaptiveness.md), sections 5.1, 5.2 and 7. It builds on [the trial of sending less](https://github.com/intact-software-systems/ar-eye-hunter/pull/1415) (D1379). Decision id reserved: D1447. Local only; nothing here is approved to ship.

**The question.** When a player's network is bad for a while but still carries messages, does the player stay in the room?

**What is known, from that trial** (`main` of 2026-12-26): over `ws` the page lost its connection in all 30 judged runs, about 70 s into the bad time. The page itself ended it, because its clock requests had failed for 50 s (`MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST`, D1199). Messages still came through at that moment, late.

## The rules of the comparison

Written on 2026-12-28 on `main` 664c41f6f, after one short trial of the instrument (15 s of bad time) and before any counted run and any product code. A later change is dated and says why.

### What is compared

| Name | What it does                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------------ |
| A    | `main` 664c41f6f                                                                                                         |
| K1   | The plainest repair: a connection that still brings messages is not ended because clock requests fail                    |
| K2   | K1, and after the same 50 s the page gives up what needs the exact time, such as hosting. Only if K1 fails the slow host |
| P    | The best of these, and the traffic that keeps the room online goes first. Only if the others are not enough              |

K2 is expected to be needed: D1199 has the 50 s for a host whose answers take 1.5 to 2.5 s. Such a host also carries messages, so K1 cannot tell it from the case here. If a run shows that, K1 is out.

### What decides

- **Named measure:** the share of the bad time in which the weak player is in the room, as its app sees it: from the loss until it has entered again counts as away.
- **Smallest gain worth having:** 10 percentage points over A.
- **Clear:** five pairs, the arms alternating. The mean of the five differences is further from zero than 2.78 times their standard deviation divided by the square root of 5 (D1347). No second look.
- **Places:** `ws`, `rtc` with fallback and `rtc` alone, each judged alone. The deciding place is `ws`.
- **The simplest wins** unless another is clearly better by 5 points somewhere and nowhere clearly worse by 5.

### What must not get worse

Each of these rules a way out, whatever it gains.

1. **A dead connection is found as quickly.** The player's path drops everything without closing. The time until the page ends the socket is at most 2 s longer than A's largest, in five runs each. D1199 states 11.5 to 26.5 s.
2. **A slow host is replaced as quickly.** Answers of the host take 1.5 s, and in a second case 2.5 s, from a good start. The time until another player hosts is at most 5 s longer than A's largest, in three runs each. The game is Dropworks, where D1199 measured it.
3. **The clock's claims stay true.** At every second the page's earliest and latest possible server time enclose the server's real time, on one machine with one clock. No message is given to the app after its lifetime that A would have dropped.
4. **A good network costs nothing:** no connection lost, no command lost, `live` in time less by at most 1 point.
5. **What is sent still arrives:** `command`s to and from the weak player in time not clearly fewer than under A.
6. **The healthy players:** their `live` between them in time less by at most 1 point.

### Conditions

One weak player, whose whole traffic passes one queue in each direction. "Mostly `live`": 8 `live` of 2,600 bytes, one `notification` and one `command` of 600 bytes a second from each player, letters that hardly compress.

| Condition            | Players | The weak path                                   | Runs of each arm                                         |
| -------------------- | ------- | ----------------------------------------------- | -------------------------------------------------------- |
| Bad for 2 min        | 3       | 160 kbit/s, 1 s of queue, 120 s, then free      | 5 on each carrier, judged                                |
| Bad for 10 min       | 3       | the same for 600 s                              | 1 over `ws`, read, since players stay 10 minutes or more |
| Larger rooms         | 5 and 8 | as full as with 3: less for each player to send | 3 over `ws`, read as a range                             |
| Good                 | 3       | no limit, 60 s                                  | 3 on each carrier                                        |
| Dead path, slow host | 2 or 3  | see above                                       | see above                                                |

- **Void:** a peer link was missing before the bad time, a page crashed, or the machine was more than 90 % busy. Void runs are listed and run again.
- One run at a time, nothing else on the machine.
- **Rooms of 2 to 200:** only 2, 3, 5 and 8 are run. Anything beyond is calculated from the counted traffic and says so.
- Everything is one machine without loss and without added delay, unless a condition names it. No phone, no mobile network.

### Differences from the trial before

- The server runs with `RALLAR_DB_PUBSUB=disabled`. Since #1460 links between servers need certificates, and here there is one server.
- The page counts every frame by its type, on the WebSocket, the direct links and HTTP. That is new and the same in every arm.
