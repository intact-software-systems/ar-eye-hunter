# A `command` is kept while it has time: the second trial

**Stopped by the maintainer on 2026-12-31 ([D1446](../../docs/decisions/alm/d1446.md)). Nothing of it is built or merged.** What was tried stands at `9b3610794`, on the branch of [#1512](https://github.com/intact-software-systems/ar-eye-hunter/pull/1512), with the harness and the readers in [`playground/alm/command-kept/`](https://github.com/intact-software-systems/ar-eye-hunter/tree/9b3610794/playground/alm/command-kept).

The rules are [the second trial's](alm-command-kept-second-rules.md), committed before any run. [The first verdict](alm-command-kept-trial.md) stands beside this one. A is `main` at 664c41f6, B is 140148bb, unchanged.
With B a copy that waits in the page, because a player's connection is full, no longer uses up one of the three tries that a `command` has over `rtc`.

**The places,** all with five players in a tree. E2: everybody on a poor network. E3 and E4: one weak player, who in E3R and E4R is a relay for another and in E3E and E4E stands at an end. E4 has ordered commands too.

## In short

**By the letter B does not pass this trial either, and it is not proposed for merging. By the rules there is no third trial.**

- **Ordered commands are not shown safe.** With the weak player at an end of the tree, B missed 65.0 ordered copies a run and A 56.3. The difference is +8.7 [-7.2, +24.6], and safe meant below 20. It is not shown to
  be worse either. With the weak player as a relay, B missed clearly fewer.
- **One limit is broken.** At E3E the outbound work for each copy that arrived in time is clearly more with B, by 4.8 %.
- **The gain is real.** In all five places B missed clearly fewer `command` copies: about half as many at three of them and about a third fewer at the other two. Between healthy players it never missed more.
- **Beside the rules' verdict, an ordered `command` was told `acknowledged` though a player had missed it** 52 times with B and once with A at E4E, and never with B and 11 times with A at E4R.

**Recomputed.** Someone who had only the raw files and the two pages of rules, and wrote their own scripts, reached the same verdict and the same figures. One number they counted otherwise; see number 4.

## The deciding numbers

Mean of a run, B less A, pair by pair; the interval is shared over places where the rules say so.

| No. | What, and copies due a run                     | Place | A     | B     | Difference            | Safe below | Word           |
| --- | ---------------------------------------------- | ----- | ----- | ----- | --------------------- | ---------- | -------------- |
| 1   | Ordered copies missed, of 400                  | E4R   | 168.5 | 146.1 | -22.4 [-35.0, -9.7]   | 20         | Safe           |
| 1   |                                                | E4E   | 56.3  | 65.0  | +8.7 [-7.2, +24.6]    | 20         | **Not shown**  |
| 2   | `command` copies missed, of 600                | E2    | 159.2 | 80.8  | -78.4 [-101.4, -55.4] | 30         | Safe           |
| 2   |                                                | E3R   | 177.7 | 115.4 | -62.3 [-84.6, -40.0]  | 30         | Safe           |
| 2   |                                                | E3E   | 37.6  | 24.2  | -13.4 [-18.8, -8.0]   | 30         | Safe           |
| 2   | of 400                                         | E4R   | 118.7 | 61.1  | -57.6 [-83.8, -31.4]  | 20         | Safe           |
| 2   |                                                | E4E   | 25.3  | 13.6  | -11.6 [-14.9, -8.4]   | 20         | Safe           |
| 3   | The same, between healthy players              | E3R   | 67.6  | 53.3  | -14.3 [-19.0, -9.6]   | 15         | Safe           |
| 3   |                                                | E4R   | 36.0  | 21.9  | -14.1 [-17.8, -10.3]  | 7.5        | Safe           |
| 3   | None missed in any run                         | E3E   | 0     | 0     | 0                     | 15         | Safe           |
| 3   | None missed in any run                         | E4E   | 0     | 0     | 0                     | 7.5        | Safe           |
| 4   | Outbound work, ms for each copy in time        | E2    | 84.8  | 78.2  | -6.6 [-14.3, +1.2]    | 8.5        | Safe           |
| 4   |                                                | E3R   | 73.0  | 71.0  | -2.0 [-6.4, +2.4]     | 7.3        | Safe           |
| 4   |                                                | E3E   | 47.5  | 49.8  | +2.3 [+1.2, +3.3]     | 4.7        | **Broken**     |
| 4   |                                                | E4R   | 197.9 | 181.5 | -16.4 [-31.7, -1.1]   | 19.8       | Safe           |
| 4   |                                                | E4E   | 120.2 | 124.9 | +4.7 [-3.5, +12.9]    | 12.0       | Not shown      |
| 5   | A wrong word that breaks, or a second delivery | all   | 0     | 0     | none                  | -          | Holds          |
| 6   | The gain: `command` copies missed, at 95 %     | E2    | 159.2 | 80.8  | -78.4 [-94.4, -62.4]  | -          | Clear, by half |

- **Number 1 at E4E.** The differences of the 14 pairs spread by 27.5 copies, less than the 35 that the rules feared. So it is not only noise that keeps it from being shown safe; the mean itself leans the wrong way.
  In runs 1 to 14, A: 80, 64, 57, 48, 46, 53, 58, 83, 44, 50, 32, 83, 56, 34; B: 64, 49, 64, 69, 88, 48, 62, 69, 73, 84, 54, 36, 59, 91.
- **Number 4 was counted in two ways.** The rules' wording is every copy until the last deadline, and the recomputation did that: E3E is broken, +1.7 ms or 5.7 % [+1.1, +2.2], and E4E is shown safe, +2.9 [-1.3, +7.1], below 7.2. The table follows
  the script that was committed with the rules, which counts the copies of the bad phase only. E3E is broken in both, so the verdict is the same.
- **At E3E its two boundaries meet:** clearly more, and by less than 10 %. The rules say that "clearly more" breaks.

## The runs

All 116 runs count: none failed, none was void, no layout changed and every layout was read. 43 rooms formed in another form and were thrown away before anything was measured, 19 with A and 24 with B.

[Every figure of every run](alm-command-kept-second-values.json), by place, figure and build, block 1 first, as [`compare-rooms.ts`](https://github.com/intact-software-systems/ar-eye-hunter/blob/9b3610794/playground/alm/command-kept/room/compare-rooms.ts) printed it. The raw files are not kept in the repository, so a figure that is not there cannot be computed later.

## Reported, not deciding

- **The wrong `acknowledged` on ordered commands** is clearly more with B at E4E: +3.6 a run [+0.8, +6.5]. None is a case of D1221. In each, the receiving page had already given the message up, told its
  application so (`gave-up`), and handed over a later one. By reading the code, not by a test: such a page answers the late copy as one that it was never owed (`before-entry`), and the sender then counts the player as outside the audience. A's sender has mostly
  given up by then and says `failed`; B's still waits, and hears it. The [limits page](../../docs/rallar-alm-limits.md) said that such a message ends `failed`; here it did not always, with either build. [D1494 (#1602)](https://github.com/intact-software-systems/ar-eye-hunter/pull/1602) has repaired it since, but not where the server answers for a player; no run here had the repair.
- **`failed` or `expired` though everybody was served** is clearly less with B for `command`s at E2, E3E, E4R and E4E (86.7 to 50.0 a run at E3E, 56.9 to 22.7 at E4E), and for ordered ones at E4R and E4E. At E3R it is not clear.
- **Clearly worse at 95 %,** where about one line in 40 is by chance: `command`s within 5 s at E3E (59.5 to 58.1 %), and bytes up at E3R (+1.3 %) and E4R (+2.5 %).
- **Not clearly different:** `live` in time, for healthy players and the weak one; `command`s refused; ordered messages out of order. No message was left without a last word.

**The outbound work in all, for the maintainer.** It is clearly more with B in every place, at 95 %. This is not judged here, and not written as passed.

| Place        | E2     | E3R     | E3E    | E4R    | E4E    |
| ------------ | ------ | ------- | ------ | ------ | ------ |
| More, with B | +8.9 % | +11.9 % | +7.3 % | +6.5 % | +4.3 % |

It is time that passed and not processor time, and most of it is looking again at a copy whose channel is still full.

## Found after the figures were seen

None of this changes a verdict.

- **Where B's missed ordered copies at E4E come from.** To the weak player B missed fewer, 26.0 to 19.9 a run; from the weak player it missed more, 30.3 to 45.1.
- **The refusals for lack of a route have a cause that fits, and it is not B.** The first trial had five, all with B, and could not say why. Here there were 10 with A in one run and 2 with B in another, all of a weak relay, and in a third run, of A,
  `live` messages only. The room's layout and the server's list never changed. A page's copy of the room is readable for 60 s unless a heartbeat renews it, and on the 8 kB/s path the heartbeat's answer took 6 to 17 s.
  In all three runs more than 60 s passed between two renewals, and the refusals ended when the late answer came. No run forced it, so it fits and is not proved. Nothing was built for it.

What both trials leave open is in [the first report](alm-command-kept-trial.md#what-stays-open).

## Limits of this trial

- Rooms of five in one form, whose layout stands still. Nothing is said about rooms whose layout moves, other sizes, or a bad phase longer than 50 s.
- One machine, one browser build, local servers.

**Database writes outside AppInbox: none.**
