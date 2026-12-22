# A room message sent right after a reconnect is refused: evidence and options

Status: evidence only, no product code changed. Measured on 2026-12-22 at `main` `ecbd2b0553`. The fix waits for a
ruling, which is to be recorded as D1176.

## The fault

A page loses its WebSocket for a moment. Room messages sent meanwhile wait in the browser. When the socket opens again,
the browser writes them before the server has the sender back in the room. The server refuses them with
`membership-fenced`. Nothing sends them again.

## Where the order is decided

The browser already has a gate for this. `computeBrowserWsRoomSubmissionIneligibility`
(`packages/shared-web/browser/websocket/compute-browser-ws-room-submission-ineligibility.ts`) holds a room send until
the page's own presence row is live. It reads the cached room snapshot. Just after the socket opens, that cache still
shows the row of the **closed** connection, so the gate lets the send through. The row names its connection
(`connectionGenerationId`), but the gate does not look at it.

One run, times from the socket opening: the stale row is still cached at 0 ms, the server's removal arrives at 182 ms,
and the row for the new connection arrives at 282 ms. A message written before 182 ms is refused. Between 182 and
282 ms the gate holds, as it should.

- The gate came with #570 (2026-09-22). The row got its connection id in #670 (2026-10-17). The gate was not updated.
- The presence restore (`rooms/entry/presence-reconnect.ts`, `needsPresenceRestore`) does compare the id, since #845.
- **The server's refusal is right.** D145 and D146 rule that the WS server fences every missing live session.
- Neither the limits page nor the decision record states this fault.

## Method

The real browser object in Chromium, against API-v1 in memory and on PostgreSQL. A TCP proxy in front of the sender
cuts the connection. A second page in the room records what arrives. "Stale" means that the cached row still named the
closed connection when the message was written. The machine has 4 cores and was busy (load 4 to 18), so the times are
rough. The counts are what matter.

## Results on `main`

**It happens at every length of outage.** Unreceipted best-effort sends, sent during the outage:

| Outage | In memory, runs with a refusal | PostgreSQL, runs with a refusal | PostgreSQL, sends lost to the refusal |
| ------ | ------------------------------ | ------------------------------- | ------------------------------------- |
| 0 s    | 8 of 8                         | 6 of 8                          | 6                                     |
| 0.5 s  | 8 of 8                         | 6 of 6                          | 12                                    |
| 2 s    | 4 of 4                         | 4 of 4                          | 162 of 315                            |
| 5 s    | 4 of 4                         | 3 of 4                          | 113 of 313                            |

The PostgreSQL rows are at 5 sends a second. At 1 send a second PostgreSQL lost none at 0 and 0.5 s, because few sends
fell in the window, 62 of 64 at 2 s and 64 of 64 at 5 s. A run at 0 s can also lose a message that was on the wire
when the connection was cut; that is not this fault.

**It hits every kind of room send over the WS server.** 18 s outage, 1 send a second, 3 runs each:

| Send                              | PostgreSQL, refused | In memory, refused | What the sender's app sees                 |
| --------------------------------- | ------------------- | ------------------ | ------------------------------------------ |
| no receipt, at-least-once         | 15 of 93            | 61 of 96           | `transport-accepted`: not told             |
| no receipt, RTC with WS fallback  | 29 of 94            | 89 of 94           | `transport-accepted`: not told             |
| all recipients                    | 30 of 94            | 89 of 95           | `rejected`, `membership-fenced`            |
| all recipients, durable           | 2 of 94             | 27 of 100          | `rejected`                                 |
| all recipients, RTC with fallback | 89 of 94            | 90 of 93           | `rejected`                                 |
| receiver                          | 87 of 93            | 90 of 96           | `rejected`                                 |
| all recipients, `order: 'edge'`   | 84 of 93            | 89 of 95           | `rejected`                                 |
| group leader (director intent)    | not run             | 3 of 3             | `failed` after about 16 s                  |
| live publication                  | 2 of 93             | 3 of 93            | not told; the others expired, as they must |

No send recovers by itself. The share differs from run to run because it is a race. No message written with a
fresh row was refused for membership.

**Ordered sends (`orderingKey`) lose almost everything, mostly for another reason.** After 18 s, all of them were lost,
and so were the sends made after the page was back. Few of those were refused for membership. The server allows 2
hop-ordered sends a second, burst 4, which the limits page states, and a waiting batch exceeds that. The held batch also
leaves in random order. This belongs with #1243.

## Who is exposed

- **CRDT over WS: the worst case.** The edit made during the outage is refused. Every later edit builds on it, so the
  other member sees none of them until the author's page calls `sync()`. 2 of 2 runs. The author's page shows one
  pending update and no failure. (Measured with the scratch patch described under "Other findings".)
- **Director relay.** An intent fails after about 16 s and the app is told, 3 of 3. An unreceipted output is lost while
  `sendOutput` answers `sent`, 2 of 2.
- **Relic Hunters, run through a drop:** nothing lost. "Submit Plan" pressed during the outage was accepted in 2 of 2
  runs. Relic sends the command to the server itself, not to the room.
- **AR Eye Hunter, Dropworks, Grumpy Town: read, not run.** AR Eye sends intents and outputs through the director relay,
  so it is exposed as above. Dropworks' guests repeat their commands on every beat, and Grumpy Town repeats its
  agreements about once a second, so both should recover.

## Options

**A. The gate also compares the connection id (recommended).** A room send waits until the page's own row names the
socket that is open now. While that socket's id is not known yet, it waits.

- Files: `compute-browser-ws-room-submission-ineligibility.ts`, `create-browser-web-socket-queue-box.ts` and
  `connection/initialise-browser-middleware.ts` (the id's reader is created before the queue instead of after it), and
  their tests. No server change, no message change, no database write.
- Built outside the branch and run on PostgreSQL: **64 runs, 2,871 sends, 0 refused for membership** (`main`: 754 in 64
  runs). No message arrived twice, and none out of order.
- CRDT: all edits arrived without `sync()`, 2 of 2. Director intent: arrived, 2 of 2.
- What a fixed page still loses: messages whose lifetime ends during the outage (told, `expired`), and unreceipted
  sends in a batch above the server's rate limit of 20 a second (not told, a stated limit). At 5 sends a second and 2 s
  that was 92 of 321.
- Ordered sends without a receipt stay as they are: 44 of 45 lost at 2 s, against 42 of 45.
- **A member removed for good during the outage:** nothing it sent arrived, 2 of 2. The server's check is unchanged. The
  sender is told later, though: `expired` when the message's lifetime ends, instead of `rejected` at once. A send
  without a receipt is now told as well; on `main` it is not.
- **Pages in several rooms.** The gate judges each message by its own room's row, so it does not assume one room per
  page and keeps no "back in the room" state of its own: the row stays the one source. D1177 rules that a page restores
  every room it was in. Until that is built, sends to a room that is not restored would wait and expire instead of being
  refused; after it, they go out when their room is back. Read in the code, not run.

**B. Send again after a `membership-fenced` refusal.** Every held message costs an extra round trip, an unreceipted send
has no owner that could send it again, and a real refusal looks the same as this one. Not built.

**C. The server accepts an active member whose session is missing.** This reverses D145 and D146 and weakens the refusal
that must stay. Not built.

**D. Clear the page's own row when the socket closes.** The same effect as A, but every other reader of the room
snapshot would see the player leave on each short drop. Not built.

## Other findings

1. **CRDT room edits of a self-registered account are never stored.** The server refuses each with
   `authorization-scope-denied` and sends no answer. `create-api-crdt-document-authorizer.ts` looks for the member by
   username, while rooms store members by client id. Every other route uses the client id. No outage is needed: 5 of 5 runs
   without one, in memory and on PostgreSQL. The reason was read from the stored result on PostgreSQL. With a scratch change of that one comparison, edits were accepted in 2 of 2. #1181 also changes
   that file.
2. **Any outage over about 1.5 s costs about 15 s without a socket.** The page asks for a ticket at 0, 0.5 and 1.5 s.
   Two failures open the page's own circuit breaker for 10 s (`DEFAULT_WS_TICKET_CIRCUIT_BREAKER`), and the next try
   comes at about 15.5 s.
3. **Seen once in 64 runs with option A, never in the runs on `main`:** the page ended its connection 7 s before the
   network was back, connected again, and never rejoined the room. The messages then waited. What ended the connection
   is not known. It happened while the socket was still closed, so option A is an unlikely cause but is not ruled out.
