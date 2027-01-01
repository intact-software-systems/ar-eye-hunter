# A `command` is kept while it has time: the rules of the second trial

**The trial has ended** (added on 2026-12-31): B does not pass, and [D1446](../../docs/decisions/alm/d1446.md) stopped it. [The report](alm-command-kept-second-trial.md). The rules below are as they were committed before the runs (`b8219f3f`), but for their links.

**This is a new trial, and no correction of the first.** [The first verdict](alm-command-kept-trial.md) stands: by its rules B did not pass. This page was committed before any counted run.

**Why a second one is allowed.** Two of the first trial's places, D3 and D4, compared the builds in rooms of different form. Healthy players missed commands almost only when the
server had made the weak player a relay, and that was so in 6 and 4 of 10 runs of A and B at D3, and in 2 and 4 of 6 at D4. Nothing controlled it, so those places could not say how much of the harm
was B's. This trial asks one thing: **in rooms of the same form, does B harm ordered commands or anybody else?**

- The code is the same: A is `main` at 664c41f6 and B is 140148bb. Nothing is repaired first.
- There is no third trial. What is not shown after the set number of pairs is reported as not shown.
- It measures only. Nothing is merged by its result; the maintainer decides with both results in hand.

## The places

Five players, as in [the first trial's rules](alm-command-kept-rules.md) with the same streams and networks. The form of the room is new, and the bad phase lasts 50 s and not 60.

- **The form.** The server lays the room out. A run counts only if it formed as 3, 2, 1, 1, 1 neighbours: a hub, a relay with one player behind it, and three ends. Another form is thrown away before
  anything is measured, and the room is formed again.
- **The places in it** are numbered: 0 the hub, 1 the relay, 2 and 3 the ends at the hub, 4 the end behind the relay. The weak player and the senders are chosen by place after the room has formed.
- **It stands still.** The server's least age of a layout before a changed round-trip time may replace it is 120 s here, the most it takes, and not the default of 15 s. So this trial says nothing about rooms whose layout moves.

| Id  | Network                                            | Weak player | Senders, by place | Pairs |
| --- | -------------------------------------------------- | ----------- | ----------------- | ----- |
| E2  | As D2: every path 30 kB/s, 5 % loss, stalls        | every one   | 0, 1, 3           | 10    |
| E3R | As D3: one path 8 kB/s                             | 1, relay    | 0, 3, weak        | 10    |
| E3E | As D3                                              | 2, end      | 0, 3, weak        | 10    |
| E4R | As D4: E3R with an ordered `command` a second more | 1, relay    | 0, weak           | 14    |
| E4E | As D4: E3E with an ordered `command` a second more | 2, end      | 0, weak           | 14    |

B changes only a page's own sends into its own full channel. So the weak player always sits beside the hub, and the hub sends: its channel to the weak player is the full one, and its others must not suffer.

- **Why 50 s.** A page whose clock requests go unanswered for 50 s leaves the room, and on the 8 kB/s path that came 59 to 62 s after the start of the bad minute: in 6 of 32 runs of the first trial, with both builds, and in the run of A that was made
  before this page was final. That is another matter (D1199), and it changes the room's layout.

At D2 every player is weak, so there is no weak place to fix, and it has one form and not two.

## What decides

Everything is judged pair by pair with a 95 % interval. **Clear** means that the interval does not hold zero. A number that is judged at several places shares its 5 % over them, which widens each interval.

| No. | What                                                                               | Where           | Broken when                            | Shown safe when the 95 % interval ends below |
| --- | ---------------------------------------------------------------------------------- | --------------- | -------------------------------------- | -------------------------------------------- |
| 1   | **Ordered `command` copies missed**                                                | E4R, E4E        | clearly more at either, each at 95 %   | 5 % of the copies due (20 a run)             |
| 2   | `command` copies missed                                                            | all five places | clearly more, 5 % shared over 5        | 5 % of the copies due                        |
| 3   | `command` copies missed between healthy players                                    | E3 and E4, four | clearly more, 5 % shared over 4        | 5 % of the copies due                        |
| 4   | Outbound work, ms for each `command` or ordered copy that arrived in time          | all five places | clearly more, 5 % shared over 5        | 10 % of A's mean                             |
| 5   | A wrong `acknowledged` that `main`'s limit does not explain, or a second hand-over | all five places | one with B; see below                  | -                                            |
| 6   | At E2: `command` copies missed, the gain                                           | E2              | not clearly fewer than with A, at 95 % | -                                            |

- **Number 1 decides.** If ordered copies missed are clearly more with B at either place, B ends, whatever else it gains. If at either place it is neither broken nor shown safe, the word is "**not shown safe**", and that is final.
- **B passes this trial** only if none of the six is broken and numbers 1 and 3 are shown safe at every place of theirs. If number 2 or 4 is neither broken nor shown safe, that is named beside the verdict with its interval.
- **What 14 pairs can show.** With no true difference, number 1 is shown safe only if the differences of the pairs spread by less than about 35 copies. In the first trial they spread by more, in rooms of different
  form. So "not shown safe" may mean no more than noise, and the report says how wide the spread was.
- **Number 4** counts the work and the copies until the last `command`'s deadline, 30 s after the bad phase, for both builds.
- **Number 5.** An `acknowledged` for a player who was off the server's list, or whose connection was away, within 2 s of the send is the limit that `main` has today (D1221). It is counted for both and breaks nothing, but it is
  named in the verdict if it is clearly more with B. An ordered one is counted beside, since `main` has it when a receiver gives up a gap. Any other one with B breaks, and so does a message handed over twice.
- **Plain counts no longer decide**, except number 5. In the first trial they did for some limits, and with runs as uneven as these, chance alone breaks a plain count about every other time.
- **Reported, not deciding,** each as "clearly worse" or not at 95 %: `live` in time between healthy players and to or from the weak one, copies within 5 s, bytes up, `command`s refused, ordered messages out of order, told `failed` or `expired`
  though everybody was served, and messages without a last word. With about 40 such lines about one comes out clearly worse by chance, and that is said beside them.
- **For the maintainer, not judged here:** the outbound work in all. It may rise because more arrives, and whether that is acceptable is theirs to say. It is not written as passed.

## The runs

- One at a time, nothing else on the machine. The places take turns, both builds of a block in a row, and the order turns from block to block. The number of pairs is fixed.
- **A layout that changes**, from the reading by which the places were given to the last `command`'s deadline, spoils the block, and so do more than 10 readings that failed. Both its runs are replaced by the next free number, at most 6 blocks for each place.
  Replacing must not hide a harm that B causes. So the figures of all blocks with the spoiled ones are given too, and B is "not shown safe" if number 1 or 3 is clearly worse there, or if rooms were spoiled in at least 4 more runs with B than with A over the whole trial.
- **Too few pairs.** A place that ends with fewer than its number of pairs is "not shown safe".
- **A run that fails after its room has formed**, with no cause shown from outside, is a harm of its build. With B it breaks, and it is never void.
- **Void** is otherwise as in the first trial: a room that did not start, or a disturbance from outside. Voids are listed.
- One run of A at each place was made before this page was final, to see that the instrument works there. They are not counted, and no network value was changed after them. The length of the bad phase was, for the reason above, and two more runs of A at E4R checked it.
- An independent review of a first form of this page, before any counted run, found ten faults. The gravest: in three of the four weak places no healthy sender used the weak channel itself. All ten are corrected.
- The figures come from [`compare-rooms.ts`](https://github.com/intact-software-systems/ar-eye-hunter/blob/9b3610794/playground/alm/command-kept/room/compare-rooms.ts), committed with this page. Somebody who gets only the raw files and the two pages of rules recomputes them.

**Database writes outside AppInbox: none.**
