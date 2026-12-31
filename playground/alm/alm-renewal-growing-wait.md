# A wait between failed presence renewals that grows

> **Finished, nothing is built.** A growing wait cuts the requests of a page whose renewals fail, but the form tried missed three of the rules, and a second form was ruled out on paper. Follow-up to the repair in [#1595](https://github.com/intact-software-systems/ar-eye-hunter/pull/1595) (D1492). Measured in simulated time only. The trial's code is not in the repository.

**The question.** When the renewals of a room fail, a page asks again after `retryMs`, 300 ms in Dropworks and 250 ms in Grumpy Town, however often they have failed. While everything fails that is up to 190 and 235 rounds a minute for each page. Can the wait grow without a player losing a room they keep today?

## The rules

Written on 2026-12-31, before any code and any figure of a form.

**Forms,** from simple to less simple; the simplest that passes wins:

- F1: the retry policy the code has, doubling from `retryMs` up to the game's `renewalIntervalMs`.
- F2: the same with a lower maximum, the largest at which rule 1 holds, if there is one.
- F3: as F1, but never longer than a quarter of what is left of the lease once one whole attempt (`requestTimeoutMs`) is taken off, and never shorter than `retryMs`.
- Each with the wait spread at random, down to half of it, but not below `retryMs`.

**1. No room is lost that is kept today.** Dropworks' settings (15 s lease, 2.5 s interval, 2.5 s attempt, 0.3 s retry) and Grumpy Town's (11, 1, 2, 0.25). The server fails from any moment of a renewal cycle on and is well again after any length up to the lease, in steps of 0.1 s. It fails at once, after 0.1 s, after 1 s, or never answers. When it is well it takes 0.05, 1 or 1.5 s to answer. A room is kept if a renewal reaches the server before the lease it holds there ends.

- Every case that is kept today must be kept, at the shortest and the longest spread. One exception, since the moments of the tries shift against today's: the server is well again less than one `retryMs` before the last moment at which a try still helps. There today's page depends on chance too. Those cases are counted.
  **2. The load falls.** Rounds in the first 60 s in which everything fails, at once or after 0.1 s: at most half of today's, for guests and for accounts. With slower failures it must not rise.
  **3. The way back after a longer failure.** Once the lease is over the page asks no later than one `renewalIntervalMs` and one attempt after the server is well. Today it is one `retryMs` and one attempt. That is a price and is shown.
  **4. The rest stays:** a healthy page sends what it sends today, and a page without `groupPresence` is not changed (5 s between its tries, 12 a minute).

If 1 and 2 cannot both hold, that is the result.

**Method:** first a model of the schedule alone, to choose the form. Then the chosen form in `browser-session-heartbeat.ts`, tests first, and the same cases through the real heartbeat with only `fetch` replaced.

## The model, 2026-12-31: rule 1 does not hold to its letter for any form

The schedule alone, no product code yet. Every combination of the rules, at the shortest, the middle and the longest spread.

**What today's page can promise.** Its tries come one attempt and one `retryMs` apart. If the server is well again at least that long before the lease ends, a try always follows in time. If it is well later than that, it depends on the moment whether a try still falls before the end. "In good time" is the first, "the last stretch" the second. It is 0.25 to 2.8 s long.

| Settings  | Form  | Well in good time: rooms kept | In the last stretch: rooms kept, by how the failure looks (at once, after 0.1 s, after 1 s, never) | Rounds in 60 s of failing, mean, in the same order |
| --------- | ----- | ----------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Dropworks | today | all                           | 67, 64, 42, 50 %                                                                                   | 192, 144, 45, 21                                   |
| Dropworks | F1    | 95 to 99.6 %                  | 22, 14, 32, 29 %                                                                                   | 33, 31, 22, 15                                     |
| Dropworks | F3    | **all**                       | 61, 68, 58, 44 %                                                                                   | **49, 44, 24, 15**                                 |
| Grumpy    | today | all                           | 23, 53, 42, 23 %                                                                                   | 236, 169, 48, 27                                   |
| Grumpy    | F1    | 98 to 99.7 %                  | 12, 34, 32, 39 %                                                                                   | 81, 71, 35, 22                                     |
| Grumpy    | F3    | **all**                       | 87, 49, 55, 29 %                                                                                   | **91, 78, 36, 23**                                 |

- **F1 is out:** it loses rooms where the server was well in good time. F2 is out: at every maximum tried (0.6, 0.9 and 1.2 s) it lost rooms outside the exception too.
- **F3 keeps every room whose server is well in good time.** In the last stretch it keeps some that are lost today and loses some that are kept today, about as many in all.
- **To its letter F3 fails rule 1.** The exception written there is one `retryMs`; with slow failures the last stretch is longer, up to one attempt more. Any form that moves the moments of the tries has that. The rule is not changed here afterwards; whether "in good time" is the right reading is a question.
- **Rule 2 holds on average,** for a server with many pages. With the shortest spread at every try Grumpy Town has 129 rounds instead of 236, and 105 instead of 169, which is above half.
- **Rule 3 holds:** after a failure longer than the lease the page asks at the latest 2.5 s after the server is well in Dropworks and 1.1 s in Grumpy Town, 0.4 and 0.3 s today.

## The rules as amended on 2026-12-31, after the model and before any product code

By the coordinating session. The rules above stay as they were written. **Reason:** in the last stretch today's page keeps a room by chance too, so no form that moves the tries can keep the same ones.

1. A server that is well again at least one attempt plus today's `retryMs` before the lease ends finds every room kept. In the last stretch the share kept over all settings together must not fall, and no single setting may lose more than 10 points. The maintainer is told both numbers.
2. With fast failures, at once and after 0.1 s, the **requests** a minute fall at least by half in the mean, in Dropworks and in Grumpy Town, for guests and for accounts. For slow failures and no answer they must not rise. The figure with the shortest spread is reported beside it.
3. The price is stated: asking up to 2.5 s after the server is well when the outage outlasted the lease.

Judged by the real heartbeat and not by the model: requests, with an account's first request failing and a guest's extra read in it. The change stays in one place, and hands the remaining lease to the wait. If F3 misses a rule there, it is reported as missed, and no new form follows.

## F3 through the real heartbeat, 2026-12-31: it misses the rules in three places

The heartbeat of three builds with only `fetch` replaced: `main` 1476ad98f, the repair of D1492, and the repair with F3. "Today" for the last stretch is D1492's build, which keeps the pace of `main`. "Record missing" is a guest whose page has to read its own record, as while a failure lasts.

| Settings  | Who                   | Fails         | Good time, kept: `main`, D1492, F3 | Last stretch, kept: `main`, D1492, F3 | Requests in 60 s, mean: `main`, D1492, F3 | F3, shortest spread |
| --------- | --------------------- | ------------- | ---------------------------------- | ------------------------------------- | ----------------------------------------- | ------------------- |
| Dropworks | Guest                 | at once       | 100, 100, 100 %                    | 59, 59, 48 %                          | 194, 203, 52                              | 69                  |
| Dropworks | Guest                 | after 0.1 s   | 100, 100, 100 %                    | 58, 58, 63 %                          | 146, 152, 46                              | 61                  |
| Dropworks | Guest                 | after 1 s     | 100, 100, 100 %                    | 39, 39, 56 %                          | 45, 45, 26                                | 33                  |
| Dropworks | Guest                 | never answers | 100, 100, 100 %                    | 49, 49, 43 %                          | 21, 22, 16                                | 18                  |
| Dropworks | Guest, record missing | at once       | 72, 100, 100 %                     | 10, 59, 48 %                          | 194, 377, 97                              | 132                 |
| Dropworks | Guest, record missing | after 0.1 s   | 72, 100, 100 %                     | 5, 58, 63 %                           | 146, 283, 86                              | 117                 |
| Dropworks | Guest, record missing | after 1 s     | 83.2, 100, 100 %                   | 38, 39, 56 %                          | 45, 88, 48                                | 61                  |
| Dropworks | Guest, record missing | never answers | 82.7, 100, 100 %                   | 27, 49, 43 %                          | 21, 41, 30                                | 34                  |
| Dropworks | Account               | at once       | 100, 100, 97.5 %                   | 12, 12, 4 %                           | 194, 194, 50                              | 67                  |
| Dropworks | Account               | after 0.1 s   | 100, 100, 97.7 %                   | 6, 6, 9 %                             | 146, 146, 44                              | 59                  |
| Dropworks | Account               | after 1 s     | 100, 100, 99.2 %                   | 41, 41, 17 %                          | 45, 45, 25                                | 31                  |
| Dropworks | Account               | never answers | 100, 100, 99.2 %                   | 33, 33, 39 %                          | 21, 21, 15                                | 17                  |
| Grumpy    | Guest                 | at once       | 100, 100, 100 %                    | 6, 6, 71 %                            | 237, 242, 94                              | 132                 |
| Grumpy    | Guest                 | after 0.1 s   | 100, 100, 100 %                    | 63, 63, 41 %                          | 170, 173, 81                              | 107                 |
| Grumpy    | Guest                 | after 1 s     | 100, 100, 100 %                    | 40, 40, 53 %                          | 48, 48, 37                                | 41                  |
| Grumpy    | Guest                 | never answers | 100, 100, 100 %                    | 22, 22, 27 %                          | 27, 28, 23                                | 25                  |
| Grumpy    | Guest, record missing | at once       | 60.6, 100, 100 %                   | 2, 6, 71 %                            | 237, 450, 175                             | 258                 |
| Grumpy    | Guest, record missing | after 0.1 s   | 60.7, 100, 100 %                   | 10, 63, 41 %                          | 170, 322, 150                             | 212                 |
| Grumpy    | Guest, record missing | after 1 s     | 94.3, 100, 100 %                   | 18, 40, 53 %                          | 48, 91, 68                                | 82                  |
| Grumpy    | Guest, record missing | never answers | 94, 100, 100 %                     | 45, 22, 27 %                          | 27, 51, 43                                | 49                  |
| Grumpy    | Account               | at once       | 100, 100, 99.9 %                   | 3, 3, 11 %                            | 237, 237, 92                              | 130                 |
| Grumpy    | Account               | after 0.1 s   | 100, 100, 99.8 %                   | 17, 17, 11 %                          | 170, 170, 79                              | 107                 |
| Grumpy    | Account               | after 1 s     | 100, 100, 99.8 %                   | 18, 18, 25 %                          | 48, 48, 36                                | 41                  |
| Grumpy    | Account               | never answers | 100, 100, 99.7 %                   | 46, 46, 48 %                          | 27, 27, 23                                | 25                  |

**Missed:**

1. **Rooms in good time, rule 1:** a player with an account whose answers take 1.5 s loses 908 of 19,584 cases with Dropworks' settings and 37 of 8,061 with Grumpy Town's. All are kept today. Every guest's case is kept, and every account's with answers of 0.05 or 1 s. The cause: at 1.5 s each such round is cut before its answer, so the page holds an older lease than the server. It takes the lease for over, and waits 2.5 s while the server's lease still runs.
2. **No setting more than 10 points down in the last stretch, rule 1:** three are: Dropworks, guest, at once, 59 to 47 %; Dropworks, account, after 1 s, 41 to 17 %; Grumpy Town, guest, after 0.1 s, 63 to 41 %. Over all settings together the share does not fall: 34.7 to 35.6 %.
3. **Half the requests, rule 2, for a guest whose record is missing, against `main`:** 194 to 97 is half, but 146 to 86, 237 to 175 and 170 to 150 are not, and with slow failures it rises, 21 to 30 at the most in Dropworks and 48 to 68 in Grumpy Town. There `main` sends only the read until it is answered, and loses the room more often. Against the repair of D1492 it is less than half in all four.

**Held:** for guests with their record at hand and for accounts the requests fall to 26 to 48 % with fast failures, and do not rise with slow ones. The price of rule 3 is 2.5 s and one attempt in Dropworks, 1.1 s and one attempt in Grumpy Town.

**Not done, since the rules are missed:** no further form, no reviews. Two older tests pin the pace of 300 ms and fail on this build: "stores the renewal of a room beside one that cannot be written just now" (26 renewals expected, 8 sent) and "leaves the client session alone while it retries a room" (5 expected, 3 sent). They were not changed.

## F4, 2026-12-31: written down, and not built, since it cannot meet the rules

**F4,** the one more form the coordinating session allowed, against miss 1 only: a page that does not know its lease at the server does not take it for over. While a round was cut without an answer since the last renewal it knows of, it keeps today's pace, for at most one lease length after the last end it knows. Then it slows down as F3. The rules are the same.

**Is miss 2 chance?** Asked for before F4: today's page against itself, with the moments moved by 0.1 s. Read in two ways:

- The failure begins 0.1 s later: at most 2 points of change in any cell. But the tries hang on the last renewal, so this does not move them against the end of the lease.
- The tries themselves come 0.1 s later (`renewalIntervalMs` + 100): Grumpy Town's guest changes by +50 points at once and by -19 after 0.1 s. Every other cell changes by at most 8.3. With 0.2 s Dropworks' guest changes by -41 at once.

So in some cells a tenth of a second of today's own pace decides more than 10 points, and in most it does not. Taken cell by cell, the limit becomes 50 and 19 points in those two and stays 10 in the others. **F3's three misses are still misses then:** 12 against 10, 23 against 10 and 21 against 19. It is not shown to be chance.

**Why F4 fails without being run:** it differs from F3 only where a round was cut. With failures at once or after 0.1 s and answers of 0.05 s none is. So in these cells it does exactly what F3 does:

- Dropworks' guest at once stays 12 points down, and Grumpy Town's guest after 0.1 s 21.
- A guest whose record is missing sends 86 requests against 146 on `main`, and 175 and 150 against 237 and 170. That is not half.

Read from the rule, not run: a player with an account who has had answers of 1.5 s for longer than two leases is past F4's limit when the server fails. Such a page would wait 2.5 s again, and miss 1 would come back.

**The end of this trial.** One form was built and one written down, and neither meets the rules. Nothing goes into the product.
