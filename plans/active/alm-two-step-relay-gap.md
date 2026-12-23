# ALM: messages missed two steps below a relay, the options measured

Written 2026-12-23. Asked for by [D1175](../../docs/decisions/alm/d962-onwards.md#d1175): "Design and size it first
(Recommended)". It holds no product code and approves none. The trials ran on `a0e7809b3` (#1245) and are not kept.

**Status: waits for the maintainer's ruling.** The pull request that builds an option, or that closes the question,
deletes this file.

## The question in short

A _relay_ is a member's page that passes messages on to other members. A member joins or moves below a relay. The
member between them has already confirmed a message sent just before, so the relay counts that branch as done. The
sender's resends (after about 2, 4 and 6 s) reach the relay, which passes them to nobody. The new member misses the
message. This is the _two-step_ case.

- On plain `rtc` the sender is told `failed` (`receipt-exhausted`) after about 8 s. The member is not told.
- On `rtc-with-ws-fallback` the message arrives over WS, 8 to 9.6 s after the send. In 8 of
  today's 13 such cases the sender's handle still ended `expired`, although the member got the message.

**Recommendation: state it as a limit for 1.0.** The loss is small (10 of 5,879 pairs, 0.17 %, with someone joining or
leaving every 6.5 s), the sender is told on plain `rtc`, and the fallback delivers. The reason is **not** that the
fixes failed: both seem to work, but the test was too small to prove it. Most of what they left is a second gap, the
relay's 60 s sweep. If plain `rtc` losses matter more than that, choose the last option in the table, which has not
been measured.

## The options

A _pair_ is one message and one member who should get it. D686 is the rule that a message whose receipt has ended is
never sent again.

|                                           | State it as a limit                    | A: the relay resends to a confirmed child                                 | B: the relay replays to a newly placed member                                                | A or B, with the sweep fix                                             |
| ----------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| What it does                              | Nothing; the limits page has the entry | A resend also goes to a child that confirmed, if someone below it has not | A relay keeps the last 10 s of messages and replays one when a new member is placed below it | Also keeps the relay's stored copy until the last resend can have come |
| Two-step misses, plain `rtc`              | 10 of 5,879                            | 3 of 5,861                                                                | 3 of 5,974                                                                                   | **Not measured.** The sweep was behind 2 of A's 3 and 2 of B's 3       |
| Extra traffic                             | None                                   | None seen                                                                 | About 0.6 % more data frames and 6 % more ACK frames                                         | Not measured                                                           |
| Changes D686                              | No                                     | **Yes**                                                                   | Not in the trial                                                                             | As A or B                                                              |
| Files in the trial                        | 0                                      | 3, one of them the outbound end guard                                     | 1, reaching into another class's private parts and checking the layout every 100 ms          | At least 2 more                                                        |
| New state                                 | None                                   | None                                                                      | A 10 s buffer in memory on every relay                                                       | More relayed messages held in memory                                   |
| Existing tests that fail (128 in 5 files) |                                        | 8, mostly pins of D686's rule                                             | 7: the two-step pin, and 6 that expect a resend B makes unnecessary                          |                                                                        |
| Database writes outside AppInbox          | None                                   | None; browser rows only                                                   | None; browser memory only                                                                    | None                                                                   |

What a real build costs is not measured. It needs its own tests and reviews, and A needs D686 amended.

## Figures

Real browsers, real WebRTC, the real API with in-memory storage, nothing injected. 24 runs of 90 s, 8 for each arm, 7
pages, someone joining or leaving about every 6.5 s. The arms' order changed from round to round. The main figure and
the test were written down before any result was read. No run crashed, stalled or was void.

|                                                         | Today (#1245)   | A               | B               |
| ------------------------------------------------------- | --------------- | --------------- | --------------- |
| Plain `rtc`, pairs                                      | 5,879           | 5,861           | 5,974           |
| **Missed, two-step (the main figure)**                  | **10** (0.17 %) | **3** (0.05 %)  | **3** (0.05 %)  |
| Per run                                                 | 2 0 3 0 3 0 1 1 | 1 1 1 0 0 0 0 0 | 0 1 0 0 2 0 0 0 |
| Chance of such a drop with no real effect (one-sided)   |                 | 0.09            | 0.11            |
| Missed, the relay's copy was swept before a resend came | 6               | 3               | 0               |
| Missed, never sent at all                               | 0               | 4               | 0               |
| Missed, every cause                                     | 16              | 10              | 3               |
| Fallback, two-step: arrived only over WS                | 11 of 5,806     | 4 of 5,775      | 2 of 5,898      |
| Fallback: missed                                        | 0               | 0               | 0               |
| Delivered twice                                         | 0               | 0               | 0               |
| RTC data frames for each message                        | 4.56            | 4.55            | 4.59            |
| ACK frames for each message                             | 8.61            | 8.46            | 9.11            |
| Late RTC arrivals (over 0.5 s): median, 95th percentile | 0.76 s, 2.34 s  | 2.06 s, 3.90 s  | 0.87 s, 2.27 s  |

The case set up on purpose, 3 rooms for each arm, plain `rtc`: missed 3 of 3 today, 1 of 3 with A and 1 of 3 with B. In
both rooms that still missed, a relay's sweep had released its copy.

### How to read them

- **The planned test does not show a drop**, for A or B. The usual bar is 0.05.
- **Measures chosen after the data was seen all point the same way.** Two-step misses whose copy had not been swept: 9
  today, 1 with A, 1 with B (0.03 each, one-sided). Two-step over both strategies: 21, 7 and 5 (0.06 each). These are
  hints, not results.
- **Pairs near a join or leave are left out, and the answer depends on how many.** A pair is dropped when the member
  left within about 9 s of the send, or the sender left from 3 s before to 9 s after it. That is about 30 % of all
  pairs, by the same rule for each arm. If a sender only has to stay for 2.5 s, one resend, the counts are 13, 4 and 3
  and the chances 0.02 for each. With 6.5 s they are 11, 4 and 3, and 0.16 and 0.09.
- **A second correction was made after reading.** Pairs whose member had left 9 to 11 s before the send but was still
  listed were taken out: 3 of A's misses, 2 of them two-step, and all 7 fallback misses (6 of B's, 1 of today's).
- **An error was found in review and corrected.** The first version of this file gave A 6 two-step misses. Three were
  one message that its sender never sent (`planner-drop`), which no relay ever had. Four such messages occurred in the
  24 runs: one in each arm over the fallback, where WS delivered it within 0.8 s, and this one on plain `rtc`, where
  the sender was told `failed` at once. Why the sender had no route was not looked into.
- **The rate varies.** #1245's own two runs, in rooms of 5 to 8, gave 13 two-step misses in 2,896 pairs (0.45 %). None
  of those was a message never sent.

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

**The sweep, what a fix would be:** the sweep runs every 60 s and releases every finished copy whatever its age. It
would keep one whose message has a `receiver` or `leader` receipt until the sender's last resend can have come, about
10 s. That is a small change in `evict-terminal-volatile-inbound-messages.ts`, but the function has no clock and the
stored row no arrival time, so both have to be added. A copy that is spared stays until the next sweep, up to about 60 s
longer; at each sweep that is about 10 s worth of relayed messages in browser memory. Not built and not measured. It
writes nothing to a database.

## A starved relay page

Seen while measuring: in an earlier series, not used for any figure above, whole rooms missed messages for many
seconds. In the runs traced, one page had run out of processor time; only what that page sent or passed on was held back, and the members
below it got nothing. It was reproduced on `main` (`c5968f0bb`) by slowing one relay page with Chromium's CPU throttle.

| Slowdown, length | Messages it held back (each tried again many times) | Disconnected | Received after the slowdown ended | After `connect()` and `rooms.join()` | Others, plain `rtc`, first 24 s: missed |
| ---------------- | --------------------------------------------------- | ------------ | --------------------------------- | ------------------------------------ | --------------------------------------- |
| 4x, 40 s         | 0                                                   | No           | Yes                               | Not needed                           | 0 of 370                                |
| 8x, 25 s         | 61                                                  | After 24.5 s | Nothing                           | First message after 1.4 s            | 33 of 360                               |
| 8x, 40 s         | 137                                                 | After 24.0 s | Nothing                           | First message after 1.0 s            | 109 of 365                              |

- The page is told: `disconnected`, with the reason `server-clock-ended: Remote clock observation has expired.` It
  connects again by itself about 1 s later, but outside its room, and gets nothing until it joins again. Whether a
  visible but busy page should be disconnected at all is open as D1199, which another session owns.
- The other members' misses went on until about 26 s (15 of 55 pairs from 24 to 26 s). After that they missed nothing:
  0 of 3,980 pairs over both strategies. The fallback missed nothing at any time.
- So a starved relay can cost the members below it messages for up to about 26 s. Then the room heals, and the page has
  to enter it again.
- Three runs, `main` only, today's retry times only. A slower retry of held-back ACKs was not tried.

## Not shown

- Larger rooms, PostgreSQL, phones and real networks.
- Either shape over a `leader` receipt, or with ordered messages.
- That A or B lowers the misses: with rates this low, it would take many more runs.
- A or B together with the sweep fix, which was not built.
- A figure for each join, which the plan for the runs had promised.
