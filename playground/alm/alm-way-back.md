# The way back into the room after a broken connection

> **Measuring only.** Nothing here is approved to ship. Local runs, no product change on any branch.

**The question.** When a player's WebSocket breaks on a bad link and is open again soon after, how long is the player off the room's list, which step takes that time, and does a shorter way back repair it?

**Where it comes from.** One run of the session of #1512: 5 players, 30 kB a second with loss and stalls. The connection was open again after 1.7 s. Then the page read its own client record (5.6 s), then the room (0.75 s), and only then asked to be let back in. It was on the list again after 8 s. During that time commands are not addressed to the player, and the sender may read `acknowledged` (D1221, stated limit).

**This and K2 (`alm-room-online.md`) do not compete.** K2 keeps the page from ending a connection that still carries messages. The way back matters after a connection has really broken. Neither takes anything from the other.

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

## The rules

Written on 2026-12-30, before the first run.

- **Builds:** "today", `main` 3f783e11e, and "shorter", that commit with steps 1 and 2 side by side. The server is the same.
- **Condition:** 5 players over `ws` on PostgreSQL. One is weak: 30 kB a second each way, a queue of 1 s, 1 % of packets lost each way. Each of the others sends `live` of 2,600 bytes four times a second and a `command` of 256 bytes twice a second, with a receipt from every player. That is more than the weak path carries.
- **The break:** 20 s after the path turns bad and every 40 s after that, every TCP connection between the weak player and the server is reset for 0.3 s, seen by both ends. Four breaks a run, three runs of each build, in turn: 12 breaks each.
- **Measured for each break,** from the reset on: the page sees the close; the socket is open again; begin and end of each of the three requests; the server's list has the player again, read five times a second past the weak path. Commands of the others sent while the player is off the list, how many the player never gets, and how many of those the sender reads as `acknowledged`.
- **The same on a good path,** one run of each build, as the reference.
- **Read, not judged by one figure:** the median and the range of the time off the list, and the difference with its 95 % interval over the breaks. "Enough" would mean a gap near that of the good path. How much is left is said in seconds and in commands.
- A break counts if the player was on the list before it. A page that ends its own connection because its clock failed (the case of K2) is counted apart.
- **Not run:** stalls, more players, `rtc`, a real mobile network.
