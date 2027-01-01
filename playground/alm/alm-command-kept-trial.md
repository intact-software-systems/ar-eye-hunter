# A `command` is kept while it has time: the first trial

**Stopped by the maintainer on 2026-12-31 ([D1446](../../docs/decisions/alm/d1446.md)). Nothing of it is built or merged.** What was tried stands at `9b3610794`, on the branch of [#1512](https://github.com/intact-software-systems/ar-eye-hunter/pull/1512), with the harness and the readers in [`playground/alm/command-kept/`](https://github.com/intact-software-systems/ar-eye-hunter/tree/9b3610794/playground/alm/command-kept).
This is the first of two trials.

**The question.** Over `rtc` a page sends a `command` again when a player's receipt does not come, three times at most, and gives it up when these tries are used up, after about 8 s of its 30 s. A try is used up even when the copy
still waits in the page because that player's connection is full. So commands are lost, and others are told `failed` though they arrived ([the baseline](alm-severe-baseline.md)). B is the plain correction: a waiting copy uses up no try.

The rules are [on a page of their own](alm-command-kept-rules.md), committed before the code. This page
says what came out. A is `main` at 664c41f6, B is A with the plain correction (140148bb): a try is charged only for a copy that
left the page for that player.

**This verdict stands.** A [second trial](alm-command-kept-second-rules.md) asks one question that this one could not answer. It is a trial of its own and corrects nothing here;
[B does not pass it either](alm-command-kept-second-trial.md).

## In short

**By the letter of the rules B does not pass, and it is not proposed for merging.** With three players on a poor network it
does nearly everything it was built for. With five, it still loses a third fewer copies, and it breaks limits.

- D1, which decides: copies missed fall from 12.8 to 0.4 of 236 a run (18 pairs, clear). The gain asked for was half.
- D2, which must agree: 168.6 to 106.8 of 720 (10 blocks, clear). But the time of the page's outbound work is clearly up, by 9.5 %, and
  there nothing may be clearly worse at any size. In one run 14 commands were told `acknowledged` though a player missed them.
- D4, a weak player with ordered commands beside the others: more copies missed than with A, in both rounds. The counts break limits 1, 4, 5 and 9.

**Recomputed.** Someone who had only the raw files and the rules, and wrote their own scripts, got the same main figures and the same verdict. They read four limits more
strictly than the first evaluation did, and this page follows them: limit 5 at D3, limit 1 at D4, and "not shown" for D3 and H2.

## The figures

Mean of a run; the difference is B less A, with its 95 % interval, pair by pair.

| Place, `command`s of the bad minute                                   | A     | B     | Difference              | Clear |
| --------------------------------------------------------------------- | ----- | ----- | ----------------------- | ----- |
| **D1** (3 players, 18 pairs): copies missed, of 236                   | 12.8  | 0.4   | -12.4 [-15.2, -9.7]     | yes   |
| told `failed` or `expired` though every player got it in time, of 118 | 63.6  | 3.8   | -59.8 [-65.0, -54.6]    | yes   |
| arrived within 5 s, %                                                 | 49.3  | 57.3  | +8.0 [+4.1, +11.9]      | yes   |
| `live` in time, %                                                     | 9.7   | 11.6  | +1.9 [+0.3, +3.6]       | yes   |
| tries charged with no copy sent to any player still owed              | 153.0 | 0.2   | -152.8 [-159.6, -146.0] | yes   |
| outbound work, runs a second                                          | 560   | 406   | -28 % [-35, -20]        | yes   |
| **D2** (5 players, 10 blocks): copies missed, of 720                  | 168.6 | 106.8 | -61.8 [-96.6, -27.0]    | yes   |
| told `failed` or `expired` though every player got it in time, of 180 | 78.4  | 85.7  | +7.3 [-5.0, +19.6]      | no    |
| arrived within 5 s, %                                                 | 23.4  | 21.2  | -2.2 [-5.7, +1.3]       | no    |
| outbound work, ms a second, five pages                                | 856   | 937   | +9.5 % [+5.4, +13.6]    | yes   |

Copies missed in each run. D1, seeds 1 to 18, A: 18, 8, 11, 24, 11, 5, 14, 5, 24, 13, 14, 14, 16, 13, 12, 6, 11, 12; B: 1 at seed 9, 6 at seed 14, else 0. D2, blocks
1 to 10, A: 188, 97, 209, 247, 175, 92, 167, 152, 197, 162; B: 140, 106, 132, 99, 107, 78, 149, 83, 71, 103.

[The figures run by run](alm-command-kept-values.json), by place, figure and build, seed or block 1 first, from the tables of the recomputation. For H2, D3 and D4 the first run is given and, under a name of its own, the mean of both runs of each seed.
The raw files are not kept in the repository, so a figure that is not there cannot be computed later. At D2 the recomputation counts one copy fewer missed with B, in block 2: it arrived within 30 s of its send, but not of the time at which it was due. The recomputation's outbound work at D2 is 853 and 934 ms a second, 3 less than in the table with both builds; the difference is 9.5 % in both.

## The limits

H2, D3 and D4 looked broken at first and ran once more in reversed order, as the rules say. The two differences of a seed are averaged.

| Place          | What was found                                                                                                                                                                                                                                                                                                                                                                                                       | By the letter                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| D1             | Nothing worse                                                                                                                                                                                                                                                                                                                                                                                                        | Holds                         |
| D2             | Work time +9.5 %, clear. Limit 7 itself is 20 %, but at D2 nothing may be clearly worse. Limit 1: 14 commands in one run of ten                                                                                                                                                                                                                                                                                      | **Broken**                    |
| D3             | Limit 5: 5 commands of the weak player refused because its page had no route, 0 with A. Copies missed between healthy players 635 with A, 489 with B; to or from the weak one 1,195 and 699, not clear. Limits 2 and 3 were beyond their figure at first; the final means favour B, +2.2 points each, but the intervals reach past the figure                                                                        | **Broken**, 2 and 3 not shown |
| D4             | Limits 4 and 9: `command` copies missed between healthy players 96 and 168; ordered copies missed 868 and 1,202, skipped as given up 796 and 1,062, though told `acknowledged` when missed 7 and 2. Limit 1: 2 `command`s, and beside them 2 ordered ones that limit 9 counts, sent 0.4 to 0.7 s after the bad minute. Limit 5: sends while the page was away 2 and 4. Limit 2: within 5 s -5.2 points [-19.4, +8.9] | **Broken**, 2 not shown       |
| H1             | Every command `acknowledged` in both. No difference                                                                                                                                                                                                                                                                                                                                                                  | Holds                         |
| H2             | No command missed. Work time +23.6 % [+7.6, +39.6] at first, +17.1 % [+3.2, +31.0] with the second run: under 20 %, but the interval reaches past it                                                                                                                                                                                                                                                                 | 7 **not shown**               |
| H3a, H3b, H3c  | No command missed in any run                                                                                                                                                                                                                                                                                                                                                                                         | Described, no harm seen       |
| H4 (over `ws`) | No command missed, no second copy by the server                                                                                                                                                                                                                                                                                                                                                                      | Holds                         |
| H5             | Not run: no way was chosen                                                                                                                                                                                                                                                                                                                                                                                           | Open                          |

## Beside the rules: what explains it

None of this changes a verdict.

- **The 14 `acknowledged` (D2, B, block 4).** One player's server connection was closed as silent, and the server's room list left that player out for 8 s.
  13 of the 14 commands were sent in those 8 s and one 0.4 s before the first reading without the player, so they were not addressed to that player, and every player they were addressed to confirmed. No other
  D2 run had such a gap. A forced test, one player cut off for 14 or 26 s on a good network, six runs of each build, shows it with A too: 1 command in each of
  two runs, against 3 commands in one run of B, each sent as the player's connection came back. The four at D4 have the same cause: the weak player was off the list for about a second. So it is a limit of `main` today, and still counts as broken here.
- **The longer work at D2.** It is looking again at copies that wait in a full channel (47 and 50 s of the pages' time a run, with A and B) and at receipts that are due (1.4 and 3.5 s). First copies
  sent: 14 % more bytes; second copies: 14 % fewer. Commands stay alive longer, so there is more to look at. For each copy that arrived in time it is 93 and 91 ms, no more than today. That holds for D2: at D4 it was 132 ms with A and 159 with B, both rounds together and the ordered copies counted too, in rooms of different form.
- **The server detour of an open circuit breaker** has no part in it. In the journals of all three-player runs no send was refused by it, in A or in B: measured. In the five-player
  rooms no message of the page's own ended that way: measured. A copy that a relay passes on is not visible there.
- **D3 and D4 depend on where the server places the weak player.** At D3, healthy pairs missed nothing in every run where the weak player was a leaf of the tree, and 37 to 187 copies in every
  run where it was a relay, with A and with B alike. The place is not controlled. At D4 it was a relay in 2 of 6 runs of A and in 4 of 6 of B. In the runs where it was a leaf B
  still missed more, but those are only two. So D4 cannot tell how much of its harm is B's. This was found after the figures were seen.
- **At D4 one page was busy with outbound work more than 84 % of the time in 11 of 12 runs, with both builds**, so the place also measures a page at its limit.

## Limits of this comparison

- Three and five players, one machine, Chromium 1243, not the 1254 that the repository's Playwright names. Nothing was run for 2 players or for more than 5. For those nothing is claimed.
- D1's seeds 12 to 18 ran on another day and another processor model (2.30 GHz, before 2.10 GHz), both runs of each pair on the same one. H2's second run was on the faster one too, its first on the slower.
- What B left at D1 is not spread evenly: of the false words 33 of 68 are of seed 14, the seed with 6 of its 7 missed copies.
- Void: D1 seed 1, both runs, because a hung check of this session used a processor; D1 seed 12, B, because the machine was stopped. Both were found before a figure was read, and both seeds ran anew.
- The last two calibrations of D2 were disturbed by that hung check. Its cap was still kept at 30 kB/s. The calibration of A missed 103 of 720 copies; A's counted runs missed 92 to 247, 169 on average, so the
  place is harder than the calibration said.
- What one reading script says about what the tries were charged for is missing for one run of D1 and for H3c, where the copies cannot be told apart. No named measure uses it.

## The build questions

1. **What holds the copy.** The page's own outbound row, as today, until the message's deadline. The page's existing bound on such rows is unchanged.
2. **One full channel and the others.** Held copies are looked at 20 times a second each, as before. The busiest page made 638 to 1,130 runs a second at D2 with B, and 672 to 1,088 with A.
3. **Relays** keep today's rule for a copy they pass on.
4. **The hand-over to the server** was watched at H2: no command missed, and the server sent 59 copies again with A and 52 with B over ten runs each.
5. **Sizes.** See the limits above.
6. **An earlier word in a certain case**: not examined, because neither L nor T was built.

## What was not built

L, T and P, the ways against the false word, stand on B, and B did not pass. At D1 B left 3.8 false words of 118, so little is left there to
gain. At D2 it left 86 of 180, and in 62 of them every player already had the message when the sender was told.

## What stays open

- **A `command` over `rtc` is still given up after about 8 s of its 30 s when a receipt does not come by then, as with a player whose connection is full, and its sender is often told `failed` when it arrived.** D1346 keeps that limit. The next attempt lets the wait before a
  resend follow how quickly the confirmations really come; whether that helps is not shown.
- **Repaired since: an ordered `command` was told `acknowledged` though a player had missed it,** on `main` at 664c41f6 as well. [The second trial](alm-command-kept-second-trial.md#reported-not-deciding) shows how. B made it clearly more frequent with the weak player at an end of the tree (52 times against 1 in 14 runs), and with the weak player as a relay it came 0 times against 11.
  [D1494 (#1602)](https://github.com/intact-software-systems/ar-eye-hunter/pull/1602) repaired it: a player answers nothing to the late copy of a message it had given up, and the sender reads `failed` or `expired`. Where the server answers for a player it can still happen. B was not run with the repair.
- **Over `ws` B would not have reached the false `failed`.** By reading, B's rule does not act there: only the `rtc` side says which player's connection is full. H4 ran `ws` only to see that B does no harm there.
