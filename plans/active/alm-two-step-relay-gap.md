# ALM: messages missed two steps below a relay, the options measured

Written 2026-12-23. Asked for by [D1175](../../docs/decisions/alm/d962-onwards.md#d1175): "Design and size it first
(Recommended)". It holds no product code and approves none. The trials ran on `a0e7809b3` (#1245) and are not kept.

**Status: waits for the maintainer's ruling.** The pull request that builds an option, or that closes the question,
deletes this file.

## The question in short

A member joins or moves below a relay. The member above it has already confirmed a message sent just before. The
sender's resends reach the relay, which passes them to nobody, so the new member misses that message.

- On plain `rtc` the sender is told `failed` (`receipt-exhausted`) after about 8 s. The member is not told.
- On `rtc-with-ws-fallback` the message arrives over WS, about 8 s late. None was lost.

**Recommendation: state it as a limit for 1.0, with the figures below.** Neither trial fix was shown to lower the
two-step misses, the loss is small, and the sender is told every time. If the question is opened again, start from
shape B together with the sweep fix below.

## The options

|                                  | State it as a limit                    | A: the relay resends to a confirmed child                                 | B: the relay replays to a newly placed member                                                |
| -------------------------------- | -------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| What it does                     | Nothing; the limits page has the entry | A resend also goes to a child that confirmed, if someone below it has not | A relay keeps the last 10 s of messages and replays one when a new member is placed below it |
| When the member gets it          | Not over RTC                           | At the next resend, about 2 s                                             | Soon after it is placed, about 1 s                                                           |
| Changes D686                     | No                                     | **Yes**: an ended message may be sent again                               | Not in the trial                                                                             |
| Files in the trial               | 0                                      | 3, one of them the outbound end guard                                     | 1, reaching into another class's private parts                                               |
| New state                        | None                                   | None                                                                      | A 10 s buffer in memory on every relay                                                       |
| Focused tests on the trial       |                                        | 4 of 100 failed; they pin D686's rule                                     | 100 of 100 passed, on the first version, before it was narrowed                              |
| Database writes outside AppInbox | None                                   | None; browser rows only                                                   | None; browser memory only                                                                    |

A real build of A or B needs its own tests, reviews and a wider test run. That cost is not measured.

## Figures

Real browsers, real WebRTC, the real API with in-memory storage, nothing injected. 24 runs of 90 s, 8 for each arm, 7
pages, someone joining or leaving about every 5 s. The arms' order changed from round to round, and nothing else ran
on the machine. The main figure and the test were written down before any result was read.

|                                                         | Today (#1245)   | A               | B               |
| ------------------------------------------------------- | --------------- | --------------- | --------------- |
| Plain `rtc`, message-and-recipient pairs                | 5,879           | 5,861           | 5,974           |
| **Missed, two-step (the main figure)**                  | **10** (0.17 %) | **6** (0.10 %)  | **3** (0.05 %)  |
| Per run                                                 | 2 0 3 0 3 0 1 1 | 4 1 1 0 0 0 0 0 | 0 1 0 0 2 0 0 0 |
| Chance of a drop this large with no real effect         |                 | 0.33            | 0.11            |
| Missed, every cause                                     | 16              | 10              | 3               |
| Fallback: arrived only over WS                          | 18 of 5,806     | 11 of 5,775     | 7 of 5,898      |
| Fallback: missed                                        | 0               | 0               | 0               |
| Delivered twice                                         | 0               | 0               | 0               |
| RTC data frames for each message                        | 4.56            | 4.55            | 4.59            |
| ACK frames for each message                             | 8.61            | 8.46            | 9.11            |
| Late RTC arrivals (over 0.5 s): median, 95th percentile | 0.76 s, 2.34 s  | 2.06 s, 3.90 s  | 0.87 s, 2.27 s  |

The case set up on purpose, 3 rooms for each arm, plain `rtc`: missed 3 of 3 today, 1 of 3 with A, 0 of 3 with B, and
1 of 3 with the narrowed B that the 24 runs used. In the runs that still missed, a relay's sweep had released its copy.

### How to read them

- **Neither drop is shown.** The usual bar is a chance below 0.05. B's drop over every cause has a two-sided chance of
  0.03, but that measure was chosen after the data was seen, so it is a hint and not a result.
- **The rate varies.** #1245's own two runs, in rooms of 5 to 8, gave 13 two-step misses in 2,896 pairs (0.45 %).
- **One correction was made after reading.** Pairs whose member had already left 9 to 11 s before the send, but was
  still listed, were taken out. That removed 3 of A's misses, 2 of them two-step, and every fallback miss (6 of B's, 1
  of today's). With them, A has 8 two-step misses.
- **Each miss was labelled by two methods**, one from the layout and one from what the pages above the member logged.
  They agreed on every two-step miss on plain `rtc`.

## The neighbouring gaps

The outcome is the same for each: the message is missed on plain `rtc` with the sender told, or arrives over WS about 8
s late.

| Gap                                                                                               | How often                                 | A                                          | B                      |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------ | ---------------------- |
| The relay's 60 s sweep released its copy before the resend                                        | 7 of 5,879 pairs, 1 of them also two-step | Not closed: 5 of 5,861                     | Not closed: 2 of 5,974 |
| D1126 limit 3: the relay's one copy past its receipt's end is lost                                | Only with injected loss, 5 of 5           | Not run                                    | Not run                |
| D1126 limit 4: a resend to an old child and a new member is refused whole                         | Only with injected loss, 5 of 5           | Not run; likely closed, read from the code | Not run                |
| A member that lost its own first copy moves below a former sibling                                | Not seen in browsers; a mesh test pins it | Not run                                    | Not run                |
| A relay without a row whose new parent is neither the sender nor the peer it had the message from | Not seen in browsers; a unit test pins it | Not run                                    | Not run                |

**The sweep, what a fix would be:** keep the copy of a message with a `receiver` or `leader` receipt until its sender's
last resend can have come, about 10 s, instead of releasing it at the next sweep whatever its age. It is one condition
in `evict-terminal-volatile-inbound-messages.ts` and holds at most about 10 s more of relayed messages in browser
memory. Not built and not measured. It writes nothing to a database.

## A starved relay page

Seen while measuring: in an earlier series, not used for any figure above, whole rooms missed messages for many
seconds. In the runs traced, one page had run out of processor time; only its own sends were held back, and the members
below it got nothing. It was reproduced on `main` (`c5968f0bb`) by slowing one relay page with Chromium's CPU throttle.

| Slowdown, length | Its own sends held back | Disconnected | Received after the slowdown ended | After `connect()` and `rooms.join()` | Others, plain `rtc`, first 24 s: missed |
| ---------------- | ----------------------- | ------------ | --------------------------------- | ------------------------------------ | --------------------------------------- |
| 4x, 40 s         | 0                       | No           | Yes                               | Not needed                           | Not read                                |
| 8x, 25 s         | 654                     | After 24.5 s | Nothing                           | First message after 1.4 s            | 33 of 360                               |
| 8x, 40 s         | 1,619                   | After 24.0 s | Nothing                           | First message after 1.0 s            | 109 of 365                              |

- The page is told: `disconnected`, with the reason `server-clock-ended: Remote clock observation has expired.` It
  connects again by itself about 1 s later, but outside its room, and gets nothing until it joins again. Whether a
  visible but busy page should be disconnected at all is open as D1199, which another session owns.
- From 26 s on, the other members missed nothing: 0 of 3,980 pairs over both strategies.
- So a starved relay can cost the members below it messages for up to about 24 s. Then the room heals, and the page has
  to enter it again.
- Three runs, `main` only, today's retry times only. A slower retry of held-back ACKs was not tried.

## Not shown

- Larger rooms, PostgreSQL, phones and real networks.
- Either shape over a `leader` receipt, or with ordered messages.
- That A or B lowers the misses: with rates this low, it would take many more runs.
