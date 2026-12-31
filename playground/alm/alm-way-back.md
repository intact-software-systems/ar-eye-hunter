# The way back into the room after a broken connection

**The shorter way back is not recommended** (D1447). It shows no gain on a bad path, and on a good path no difference that these few breaks can tell. A trial of 2026-12-30 and 31, measured only: no code of it is on `main`. The patch stands at `645d1dccc`, on the branch of [#1513](https://github.com/intact-software-systems/ar-eye-hunter/pull/1513). The figures are in [the values file](alm-room-online-values.csv), table "way back".

**The question.** When a player's WebSocket breaks on a bad link and is open again soon after, how long is the player off the room's list, which step takes that time, and does a shorter way back repair it?

**Where it comes from.** One run of the session of #1512: 5 players, 30 kB a second with loss and stalls. The connection was open again after 1.7 s. Then the page read its own client record (5.6 s), then the room (0.75 s), and only then asked to be let back in. It was on the list again after 8 s. During that time commands are not addressed to the player, and the sender may read `acknowledged` (D1221, stated limit).

**This and the forms of [A room stays online on a bad network](alm-room-online.md) do not compete.** Those keep the page from ending a connection that still carries messages. The way back matters after a connection has really broken. Neither takes anything from the other.

## What the code needs, read on `main` 3f783e11e

`EnteredRoomRestore` (`packages/shared-web/browser/rooms/entry/`) brings a page back in three requests, one after the other:

| Step | Request                       | What the next step uses of it                                                                                                                                          |
| ---- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | The page's own client record  | The id of the new WebSocket connection. The server stamps it there before the socket opens. **The request to return cannot be made without it** (D284)                 |
| 2    | The room                      | Whether the player is still a member, and whether the server already lists the page on this connection. It decides if step 3 is needed. Step 3 carries nothing from it |
| 3    | The request to return (`PUT`) |                                                                                                                                                                        |

- **Neither read uses the other's answer,** so 1 and 2 can go side by side. That is the shorter way back tried here.
- Not tried: step 3 without step 2. The server refuses who is no member, but the page would then write where today it only reads.
- Not tried: the server tells the page the id over the new WebSocket. That would save step 1, and is a change of the wire and so a question for the maintainer.

## The answer

Time off the server's list after a break, in seconds. A break counts if the player was on the list before and the page's socket closed within a second.

| Path | Build   | Breaks | Off the list                                | Mean | From the open socket on, mean |
| ---- | ------- | ------ | ------------------------------------------- | ---- | ----------------------------- |
| Bad  | today   | 9      | 1.2, 1.2, 1.4, 1.6, 1.6, 1.6, 1.6, 1.8, 2.0 | 1.56 | 1.2                           |
| Bad  | shorter | 5      | 1.6, 1.8, 1.8, 2.0, 2.0                     | 1.84 | 1.3                           |
| Good | today   | 4      | 0.8, 1.0, 1.0, 1.2                          | 1.00 | 0.2                           |
| Good | shorter | 4      | 0.8, 0.8, 0.8, 1.0                          | 0.86 | 0.3                           |

- **No gain on the bad path:** the shorter way took 0.28 ± 0.25 s longer (95 % interval over the breaks). That is not read as harm: from the reset to being listed again it is only 0.06 s, there are few breaks, and the list was read every 0.2 s. There is no sign of a gain.
- **Why:** the read that is saved, the page's own record, took 0.03 to 0.5 s. Side by side the two reads share the same full path, so the later of them ends about when both ended before. The room's own answer and the request to return remain.
- **On the good path the request to return starts about 0.01 s earlier,** and the player is listed no sooner after the socket is open.
- **There is little left to win.** On a good path the same break costs about 1.0 s. The bad path adds about 0.6 s.
- **The 8 s that began this were not seen again.** The longest way back after a real break was 2.0 s, and 2.4 s in a discarded run. The run of #1512 also had stalls, which these runs had not.
- **What the player misses meanwhile it never gets, and the sender does not learn it.** On the bad path the others sent 111 `command`s during today's nine breaks; 103 never came and all 103 were read as `acknowledged`. With the shorter way it was 72, 71 and 71. That is the stated limit of D1221, and it, not the 1.6 s, is what a repair would have to be about.
- **The long absences have another cause.** In 2 of today's 3 runs and in all 3 of the shorter ones the page ended its own connection by the 50 s rule. The player was then away for 6 and 8 s today, and for 10, 21 and 52 s with the shorter way. That is the subject of the other report.

**Counted fewer than planned.** Each build should have had 12 breaks. In five the reset did not break the connection, and the page ended it itself 16 to 34 s later by the 50 s rule; in five more the player was not on the list when the break came.

**One set was thrown away.** In the first runs a fault of the instrument let the good path pass without any break, and the shorter build did not start because its server lacked a package. Both were repaired and every run made again, in turn. The three discarded runs of today's build on the bad path had gaps of 1.2 to 2.4 s where the socket broke, like the ones above.

## The rules

Written on 2026-12-30, before the first counted run.

- **Builds:** "today", `main` 3f783e11e, and "shorter", that commit with steps 1 and 2 side by side. The server is the same.
- **Condition:** 5 players over `ws` on PostgreSQL. One is weak: 30 kB a second each way, a queue of 1 s, 1 % of packets lost each way. Each of the others sends `live` of 2,600 bytes four times a second and a `command` of 256 bytes twice a second, with a receipt from every player. That is more than the weak path carries.
- **The break:** 20 s after the path turns bad and every 40 s after that, every TCP connection between the weak player and the server is reset for 0.3 s, seen by both ends. Four breaks a run, three runs of each build, in turn: 12 breaks each.
- **Measured for each break,** from the reset on: the page sees the close; the socket is open again; begin and end of each of the three requests; the server's list has the player again, read five times a second past the weak path. Commands of the others sent while the player is off the list, how many the player never gets, and how many of those the sender reads as `acknowledged`.
- **The same on a good path,** one run of each build, as the reference.
- **Read, not judged by one figure:** the median and the range of the time off the list, and the difference with its 95 % interval over the breaks. "Enough" would mean a gap near that of the good path. How much is left is said in seconds and in commands.
- A break counts if the player was on the list before it. A page that ends its own connection because its clock failed (the 50 s rule) is counted apart.
- **Not run:** stalls, more players, `rtc`, a real mobile network.
