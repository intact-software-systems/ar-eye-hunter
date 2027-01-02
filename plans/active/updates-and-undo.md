# Updates without an interruption, and a way back

Status: slices 1 ([D1516](../../docs/decisions/alm/d1516.md)), 2 ([D1519](../../docs/decisions/alm/d1519.md)), 3 ([D1517](../../docs/decisions/alm/d1517.md)) and 7 ([D1524](../../docs/decisions/alm/d1524.md)) are built. The other slices are proposed; their [questions](#questions-for-the-maintainer) come first.

## Problem

1. Each rollout of the API stops all three servers at once, so every player loses the connection.
2. Going back takes several steps by hand, and the next push to `main` rolls forward again. A database change has no way back.
3. The rollout does not wait for `main`'s tests, by the maintainer's choice ([D1441](../../docs/decisions/alm/d1441.md)).
   So a bad release can be live before a test is red, and going back must not wait for tests.

Vision: a merge interrupts nobody for longer than a second, and one tap on a phone takes a bad release back and keeps it there.
"Nobody for longer than a second" is not met yet: with slice 3 at most 7.8 s without an answer were measured live, and with slice 7 at most 5.6 s.

## What was checked

At `59d6e29a1`. "Run" means tried here: three API processes, one local PostgreSQL 16 with all 29 migrations, and Caddy with the
server's balancing settings. Six test sockets stood for players and returned at the page's pace (at once, then after 0.5, 1, 2, 4 s). "Old" is `68ce653a3`,
one day and 212 server files earlier. "Read" means read in code or a record.

### A rollout before slice 3

Read, in `08-rollout-controller.sh`: the new build is installed and checked while the old one serves. Then all servers
stop, the test page is published, the backup settings are applied, the migrations run, and all start. Caddy then waits for its next health check, every 5 s.
Recorded earlier on the live servers: they answered again 9 to 13 s after the stop. The players were away longer, which was not recorded. Up to 79 merges in five days could cause one.

| Run here                                           | No answer to a read | Each player was away             | Commands that failed |
| -------------------------------------------------- | ------------------: | -------------------------------- | -------------------: |
| All stop, 8 s of other work, all start             |               9.6 s | 12.7 to 12.9 s                   |             29 of 49 |
| All stop, all start, nothing in between, two runs  |               0.8 s | 2.0 to 2.8 s                     |              3 of 47 |
| One after another, same build, two runs            |               0.6 s | 0.1 to 1.5 s, one to three times |             4 of 268 |
| One after another, back to the old build, two runs |               0.3 s | 0.1 to 0.7 s, up to three times  |             6 of 128 |

Most of the interruption is the work between stop and start. With one server
replaced at a time, a command failed when it met the closing server (502). Whether a game sends it again was not checked.

### Shorter stop, measured

Run on 2027-01-01 with the whole script in an Ubuntu 24.04 container with systemd: real builds, PostgreSQL 16 with the 29 migrations, three API processes, Caddy with the
server's Caddyfile. Six signed-in sockets returned at the page's pace; `/api/time` was read about every 50 ms. Two of the eight runs without a migration and the runs
with a dead server are of the final script; the others are of earlier states of it, which differ in how they ask about waiting migrations or in the limit for one try.
Not every run counts for both columns. In one of the five runs before the change only three of the six sockets were measured (they fit the range), and in another one, and in one of the eight after it, none. So "away" comes from three and seven runs.

| Step between the stop and the players' return, before |         Took | Must it be inside the stop?                                                 | Now                                          |
| ----------------------------------------------------- | -----------: | --------------------------------------------------------------------------- | -------------------------------------------- |
| Stop three servers                                    |       0.18 s | yes                                                                         | inside                                       |
| Publish the test page, write its audit file           |       0.15 s | no: only Caddy reads the page, and only later rollouts read the audit file  | copied before, put in place during the start |
| Backup settings, which are not set up here            |       0.01 s | only when they restart PostgreSQL                                           | before, else inside                          |
| Environment file, units, `daemon-reload`              |       0.25 s | yes: a server that ends before the stop must start again as the old build   | inside                                       |
| Ask the store, `prisma migrate deploy`                |       1.27 s | only when a migration waits: no old server runs on a store while it changes | not run when none waits; else inside         |
| Write and check the Caddyfile                         |       0.06 s | no: only Caddy reads it                                                     | during the start                             |
| Start three servers, one command each                 |       0.52 s | yes, but one command loads the units once                                   | inside, 0.15 s                               |
| The first server answers                              | 1.1 to 1.7 s | yes                                                                         | inside                                       |
| Caddy asks again whether a server is up               |        4.0 s | no: it had asked while they started, and next asks 5 s later                | it reloads when all answer, and asks at once |

| Run                                                                    |                                 No answer to a read | Each socket was away                                            |
| ---------------------------------------------------------------------- | --------------------------------------------------: | --------------------------------------------------------------- |
| Before, five runs                                                      |                                        7.4 to 7.7 s | 9.7 to 10.5 s                                                   |
| After, no migration waits, eight runs                                  |                                        1.5 to 2.6 s | 1.6 to 4.0 s                                                    |
| After, one migration waits                                             |                                               2.6 s | 3.9 to 4.1 s                                                    |
| After: `undo`, two runs                                                |                                        1.6 to 1.7 s | 2.8 to 3.7 s                                                    |
| After: `release the hold`                                              |                                               1.6 s | 2.6 to 3.1 s                                                    |
| After, one server of three never starts, two runs; they end red        | 1.3 to 1.6 s, and short gaps until 4.0 s in one run | 1.9 to 4.0 s, 0.2 to 0.4 s more when Caddy reloads at the end   |
| After, one server of three accepts and never answers; the run ends red |                                              14.1 s | 3.7 to 12.3 s for five of six; no return recorded for the sixth |
| After, and Caddy asks every second (question 4), two runs              |                                        1.5 to 1.8 s | 2.7 to 3.7 s                                                    |
| Before, and Caddy asks every second                                    |                                               3.7 s | 4.8 to 4.9 s                                                    |

When a server never starts, it takes up to about 7 s when Caddy's own question falls in the stop; no run here met that. To a server that accepts and never answers
Caddy sends requests until it counts as down, and a request waits there. Who returns through the first server before the slowest one answers is cut once more by
the reload: the answers were up to 0.3 s apart here, and about 2 s on the live servers.

When a server answers, a socket still waits for its next try and for a server that has just started. Some sockets moved to another server for about 0.1 s before the last one stopped.

Measured at three live rollouts on 2027-01-01 and 2027-01-02, by asking `/api/time` from outside about every 0.7 s:

| Rollout                    | Between the last good answer and the next | From the stop to the last server's answer |
| -------------------------- | ----------------------------------------- | ----------------------------------------- |
| Before slice 3 (d32b9fe50) | at most 14.3 s                            | 13 s                                      |
| With slice 3 (25d869935)   | at most 7.8 s                             | 6.7 s                                     |
| With slice 7 (3a2d2d218)   | at most 5.6 s                             | 5.6 s                                     |

One rollout each, and answers to a read, not the time players were away. With slice 3 about 5.7 s of the 6.7 s was the three servers starting together, with slice 7 about 4.6 s of the 5.6 s.
A trial here with three servers on two cores: the last one ready after 1.9 s as today, 1.4 s with a code cache made before the stop, and 1.0 s from one bundled file.

### Prepared servers, measured

Run on 2027-01-01 like the run above, with slice 3 in both columns: whole rollouts with the scripts before and after slice 7 in turn. The server, PostgreSQL, Caddy and the script shared the named
number of processor cores, and the six sockets ran on others. Medians, with the lowest and the highest.

| What                                                  |              Without |            Prepared |
| ----------------------------------------------------- | -------------------: | ------------------: |
| **Two cores**, seven runs each                        |                      |                     |
| From the start to the last server's answer            |   2.0 s [1.9 to 2.8] |  1.6 s [1.5 to 2.0] |
| From the stop to the last server's answer             |   2.4 s [2.2 to 3.2] |  2.0 s [1.8 to 2.4] |
| No answer to a read                                   |   3.1 s [1.8 to 3.4] |  1.8 s [1.3 to 2.1] |
| Each socket was away                                  |   4.0 s [2.3 to 4.8] |  3.3 s [2.4 to 3.9] |
| **One core**, six runs each, of a build that was kept |                      |                     |
| From the start to the last server's answer            |   5.4 s [4.0 to 6.3] |  3.9 s [3.1 to 5.8] |
| From the stop to the last server's answer             |   6.3 s [5.1 to 7.7] |  4.6 s [3.6 to 7.3] |
| No answer to a read                                   |  8.5 s [6.1 to 10.0] | 5.7 s [4.4 to 10.0] |
| Each socket was away                                  | 11.1 s [6.8 to 14.5] | 9.7 s [7.0 to 14.8] |

The servers answer sooner by about 0.4 s with two cores and about 1.5 s with one. The times with one core are nearest to the live ones (5 s to start, 6.7 s from the stop), so about 1.5 s less
there is an estimate; the question said about 2 s. With one core the runs differ by more than the gain, and one of the six without it was faster than three of the six with it.
The read and the sockets also wait for Caddy's and the page's next try, so their gain jumps. What is left is mostly the start itself and, for a player, the servers' links to each other.

### What each game loses in about 10 s (read, from earlier runs)

| Game         | What happens                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Grumpy Town  | It pauses. The round went on in every local run of 10 to 20 s; after about 30 s it ends.                                                    |
| Dropworks    | It came back 5.8 s after a failure of about 20 s ended (one run) and lost nothing in two other runs.                                        |
| Rallar Table | The match waits and the page returns by itself, in up to 25 s ([D1473](../../docs/decisions/alm/d1473.md)).                                 |
| Fjordfall    | The round goes on for the host. Building waits. A guest away for over 15 s cannot return to a round that is closed to late joiners (D1473). |

### Can old and new servers run side by side?

The maintainer allowed it on 24 December: "Yes, one after another" (D1261). It is not built, and the
[upgrade rule](../../docs/rallar-alm-upgrade-rule.md) still says to stop all servers.

One day apart it worked (run): all links came up, 50 of 50 signals and 50 of 50 fast messages arrived in each direction, and commands and
room reads worked. An old server leaves a command that it does not know in the queue: tried 0 times, still waiting. A new server takes it.

What forbids it, for the first four rows in **some** releases only:

| What                                                                                                                     | Effect while both run                                                      | Checked                                                                                |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The link's protocol version (`REPLICA_LINK_PROTOCOL_VERSION`, now 4). Two merges from 28 to 30 December changed it       | no link, so signals and fast messages between old and new servers are lost | recorded run: 0 of 50 ([D1426](../../docs/decisions/alm/d1426.md))                     |
| Notices between servers are refused when they hold an unknown field                                                      | the other server's players miss live messages                              | read                                                                                   |
| Stored messages, receipts and queued commands are read with an exact list of fields                                      | that message or command fails                                              | read; the [limits page](../../docs/rallar-alm-limits.md#upgrade-skew) lists past cases |
| A migration that takes something away or rewrites rows                                                                   | old servers fail until they are replaced                                   | read                                                                                   |
| The rollout script: one environment file, one page folder, one store mark that keeps all servers down during a migration | it cannot replace one server                                               | read                                                                                   |

Known to work with one server away: the gate's proofs stop, freeze and kill one of three processes, and manifests 32 and 33 passed
8 of 8 local runs with one stopped for 30 s (read).

### Going back

With slice 1, [the handbook](../../docs/server-handbook.md#a-release-made-it-worse) needs two taps. Before it: disable a workflow, cancel its waiting runs, start another
with the right commit, check, revert, enable again. The build before the running one stays on the server, so going back
downloads and builds nothing.

- Run: old servers started on the new database, one after another, and served the same room, sockets and messages. The old build's `prisma migrate
  deploy` ends well on a newer database ("No pending migrations to apply").
- Run: a command that only the new build knows stays in the queue without an end. By the code it runs when the newer build returns, however late (not run).
- Read: the web pages stay on the newer release, and a newer page can refuse an older API (limits page).

Three migrations came since 1 December. The code before them works with each: `20261230120000` adds two indexes (run), `20261224120000` adds a column that
may be empty and `20261222120000` changes a counter's step (both read). Older ones would break the rule below: `20260902150000` rewrites queued rows,
`20260723170000` makes columns required.

### Caddy asks every second, measured

Run on 2027-01-02 for question 4: the Caddyfile that `write_rallar_role_caddyfile` writes, Caddy 2.11.9, three API processes, PostgreSQL 16, and two players of Dropworks in a browser.
Each time all servers stopped together for about 6 s and Caddy went on, without a reload.

| Caddy asks | Stops | From the last server's answer to the player's return | The player was away |
| ---------- | ----: | ---------------------------------------------------- | ------------------- |
| every 5 s  |     5 | 1.4 to 5.4 s, over 2 s after two of the five         | 7.2 to 11.3 s       |
| every 1 s  |     5 | 1.3 to 1.7 s                                         | 7.1 to 7.5 s        |

Is the reload at the end of a rollout still needed? It loads the new Caddyfile, so yes. Is its moment still right? The same servers stopped for about 2 s, and `/api/time` was read about every 50 ms:

| Caddy asks | Caddy reloads             | Times | From the last server's answer to the first good read |
| ---------- | ------------------------- | ----: | ---------------------------------------------------- |
| every 1 s  | when every server answers |     5 | 0.05 to 0.11 s                                       |
| every 1 s  | right after the start     |     5 | 0.26 to 0.39 s                                       |
| every 1 s  | not                       |     5 | at most 0.86 s                                       |
| every 5 s  | when every server answers |     3 | at most 0.14 s                                       |
| every 5 s  | right after the start     |     3 | 4.3 s                                                |
| every 5 s  | not                       |     3 | at once: no question of Caddy fell in the stop       |

So the reload stays where it is. A stop that is shorter than the interval can pass between two questions; then Caddy never takes the servers out of use.
That is likelier with 5 s than with 1 s, and the price of 5 s is the long wait when a question does fall in the stop.

## Options

| Option                                                                                                  | Players                                             | Price                                                                                             |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1. Leave it                                                                                             | over 13 s at each rollout                           | none                                                                                              |
| 2. Shorter stop: other work before it, no migration step when none waits, Caddy reloads when all answer | 2 to 4 s here; live at most 7.8 s without an answer | small, in one script                                                                              |
| 3. Always one after another                                                                             | at most about 1.5 s, up to three times              | releases like those of 28 and 30 December lose messages while both run                            |
| 4. One after another when the release is proven to fit its neighbour, else option 2                     | the same at most releases                           | a gate lane, a few minutes for each API change; a changed stored form takes two or three releases |

For going back: (a) as today; (b) one button that returns to the build before and holds all rollouts. Undoing
migrations too would lose what was saved since, so it is set aside.

## Recommendation

First (b), then option 2, then option 4 if the rest is still too long. Going back comes first because of point 3 above. Option 2
promises nothing about versions. Option 4 and a safe way back need the **same** proof, that two neighbouring releases can use one database.

The smallest useful first slice is the button with the hold.

**Rule for migrations.** A release may add a table, an index, or a column that may be empty or has a default, and may let text be longer. Removing, renaming, making
required or rewriting waits until the build before it no longer needs the old form. The maintainer chose this for the database only ([D1519](../../docs/decisions/alm/d1519.md));
the form of stored messages stays as the upgrade rule says.

## Slices

| Slice                                  | What                                                                                                                                                                               | Accepted when                                                                                                                     | Tests                                                                                                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1. Undo button and hold, built         | [D1516](../../docs/decisions/alm/d1516.md) says how. `undo` refuses a migration that the build before may not stand (slice 2)                                                      | two builds on one local PostgreSQL: back, held, released. Still open: two taps on a phone                                         | `undo-api-rollout-script.test.ts`, `undo-api-update-workflow.test.ts`                                                            |
| 2. Migrations keep the way back, built | [D1519](../../docs/decisions/alm/d1519.md) says how. One judge for the gate and for `undo`; a file may name the pull request since which every build works with it                 | passed: it judges the 29 migrations as a person does, 20 keep the way back. Still open: the first new migration on a pull request | `judge-migration.test.ts`, one or more for each kind of statement; `check-migrations.test.ts`; `undo-api-rollout-script.test.ts` |
| 3. Shorter stop, built                 | [D1517](../../docs/decisions/alm/d1517.md) says how. Question 4 is not needed for it                                                                                               | passed: at most 4.1 s away in the local run with all steps. Live: at most 7.8 s                                                   | `rollout-stop.test.ts`; the run above, by hand                                                                                   |
| 4. Neighbour check                     | A gate lane runs `main`'s build and the new one on one database, both ways, then goes back                                                                                         | red for the link change of 30 December, green for the pair above                                                                  | those two pairs                                                                                                                  |
| 5. One after another                   | Only when slice 4 was green for the running and the new commit: replace a server, wait for its health, links and Caddy, then the next. If it does not start, two old ones serve on | no read fails, nobody is away for over 2 s at a time, a match in each of the four games goes on                                   | a broken new build; the four games in a browser; the 502 of a closing server                                                     |
| 6. The page goes back too              | The button also returns the web pages                                                                                                                                              | a page opened after an undo connects                                                                                              | a new page against the old API                                                                                                   |
| 7. Prepared servers, built             | [D1524](../../docs/decisions/alm/d1524.md) says how. The configuration check, before the stop, leaves Bun's translated code, and the API servers start from it                     | the servers cannot write the code, and a missing or damaged file only costs time: passed here. Live: at most 5.6 s                | `prepared-server-code.test.ts`, `translated-code-cache.test.ts`; the run above, by hand                                          |

## Questions for the maintainer

1. May a button undo the last API release and hold later ones until you release them? **Answered on 2027-01-01: "Yes, undo and hold"**
   ([D1516](../../docs/decisions/alm/d1516.md)).
2. May the server keep the build before the running one? **Answered on 2027-01-01: "Yes, keep it"**, for about 1 GB more disk all the time
   ([D1516](../../docs/decisions/alm/d1516.md)).
3. Shall every database change keep the version before it working, so undo always works? **Answered on 2027-01-01: "Yes, for the database"**
   ([D1519](../../docs/decisions/alm/d1519.md)). Stored messages stay outside: undo can lose messages and commands under way.
4. **May Caddy check the servers' health every second in place of every 5 s?** Asked again on 2027-01-02 ([D1531](../../docs/decisions/alm/d1531.md)). It was withdrawn on 2027-01-01 because since slice 3
   a rollout gains nothing from it. That still holds, but every other restart of all servers does. Yes (recommended): players are back at most about 1.7 s after the servers, here.
   No: up to 5.4 s here.
5. **Shall servers be replaced one after another when the check allows it?** It opens again when players are away for over about 5 s live, or
   when games lose rounds. With slice 3 a rollout left at most 7.8 s without an answer live, with slice 7 at most 5.6 s. How long players were away was not recorded. Here one after another cost a
   player 0.1 to 1.5 s, up to three times; the shorter stop costs 1.6 to 4.0 s once, for much less work. Yes, now. No: the short stop is enough.
6. **May slice 1 be tried once on the live server at a quiet time?** Yes (recommended): two restarts. No: the first try is the first emergency.
7. Shorten the stop at updates further, by preparing the new servers before it? **Answered on 2027-01-01: "Yes, prepare them first"**
   ([D1524](../../docs/decisions/alm/d1524.md)). The other options were one prepared file, which our tests would not run, and leaving it.

## Not checked

Slice 7 on the live servers, how long players are away there (only answers to a read were measured), a real page or game while one server is replaced, builds with different stored forms, load, and how long an undo takes there (9 to 15 s in the local run with a kept build).
