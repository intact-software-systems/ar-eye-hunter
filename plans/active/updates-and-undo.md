# Updates without an interruption, and a way back

Status: proposed. Nothing is built; the [questions](#questions-for-the-maintainer) come first.

## Problem

1. Each rollout of the API stops all three servers at once, so every player loses the connection.
2. Going back takes several steps by hand, and the next push to `main` rolls forward again. A database change has no way back.
3. The rollout does not wait for `main`'s tests, by the maintainer's choice ([D1441](../../docs/decisions/alm/d1441.md)).
   So a bad release can be live before a test is red, and going back must not wait for tests.

Vision: a merge interrupts nobody for longer than a second, and one tap on a phone takes a bad release back and keeps it there.

## What was checked

At `59d6e29a1`. "Run" means tried here: three API processes, one local PostgreSQL 16 with all 29 migrations, and Caddy with the
server's balancing settings. Six test sockets stood for players and returned at the page's pace (at once, then after 0.5, 1, 2, 4 s). "Old" is `68ce653a3`,
one day and 212 server files earlier. "Read" means read in code or a record.

### A rollout today

Read, in `08-rollout-controller.sh`: the new build is installed and checked while the old one serves. Then all servers
stop, the test page is published, the backup settings are applied, the migrations run, and all start. Caddy then waits for its next health check, every 5 s.
Recorded earlier: 9 to 13 s on the live servers. Up to 79 merges in five days could cause one.

| Run here                                           | No answer to a read | Each player was away             | Commands that failed |
| -------------------------------------------------- | ------------------: | -------------------------------- | -------------------: |
| All stop, 8 s of other work, all start             |               9.6 s | 12.7 to 12.9 s                   |             29 of 49 |
| All stop, all start, nothing in between, two runs  |               0.8 s | 2.0 to 2.8 s                     |              3 of 47 |
| One after another, same build, two runs            |               0.6 s | 0.1 to 1.5 s, one to three times |             4 of 268 |
| One after another, back to the old build, two runs |               0.3 s | 0.1 to 0.7 s, up to three times  |             6 of 128 |

Most of the interruption is the work between stop and start. With one server
replaced at a time, a command failed when it met the closing server (502). Whether a game sends it again was not checked.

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

### Going back today

[The handbook](../../docs/server-handbook.md#a-release-made-it-worse): disable a workflow, cancel its waiting runs, start another with the right commit, check, revert, enable again.
Going back installs and builds again, because a rollout deletes unused builds.

- Run: old servers started on the new database, one after another, and served the same room, sockets and messages. The old build's `prisma migrate
  deploy` ends well on a newer database ("No pending migrations to apply").
- Run: a command that only the new build knows stays in the queue without an end. By the code it runs when the newer build returns, however late (not run).
- Read: the web pages stay on the newer release, and a newer page can refuse an older API (limits page).

Three migrations came since 1 December. The code before them works with each: `20261230120000` adds two indexes (run), `20261224120000` adds a column that
may be empty and `20261222120000` changes a counter's step (both read). Older ones would break the rule below: `20260902150000` rewrites queued rows,
`20260723170000` makes columns required.

## Options

| Option                                                                                               | Players                                              | Price                                                                                             |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1. Leave it                                                                                          | about 13 s at each rollout                           | none                                                                                              |
| 2. Shorter stop: other work before it, no migration step when none waits, a health check each second | 2 to 3 s here; 3 to 5 s on the server is an estimate | small, in one script                                                                              |
| 3. Always one after another                                                                          | at most about 1.5 s, up to three times               | releases like those of 28 and 30 December lose messages while both run                            |
| 4. One after another when the release is proven to fit its neighbour, else option 2                  | the same at most releases                            | a gate lane, a few minutes for each API change; a changed stored form takes two or three releases |

For going back: (a) as today; (b) one button that returns to the build before and holds all rollouts. Undoing
migrations too would lose what was saved since, so it is set aside.

## Recommendation

First (b), then option 2, then option 4 if the rest is still too long. Going back comes first because of point 3 above. Option 2
promises nothing about versions. Option 4 and a safe way back need the **same** proof, that two neighbouring releases can use one database.

The smallest useful first slice is the button with the hold.

**Rule for migrations.** A release may add a table, an index, or a column that may be empty or has a default, and may widen a type. Removing, renaming, making
required or rewriting waits until the build before it no longer needs the old form. The same holds for stored rows and messages: read the
new form first, write it one release later, as for `admittedConnections` (D1140) and the slim message text (RW30).

## Slices

| Slice                           | What                                                                                                                                                                                                                                                                                                                     | Accepted when                                                                                                                        | Tests                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| 1. Undo button and hold         | Each completed rollout notes its commit on the server. A workflow offers `undo` and `release the hold`. `undo` sets a hold and rolls out the commit noted before; a second one goes further back. The hold is a file that the rollout script reads under its lock, so every way to roll out meets it. A held run says so | two taps on a phone return to the build before; a push during the hold changes nothing; releasing it lets the newest commit roll out | script: nothing noted, a waiting run, a failed undo keeps the hold; two builds on one PostgreSQL |
| 2. Migrations keep the way back | A gate check refuses what the rule forbids, unless the file states why. `undo` refuses to cross such a migration                                                                                                                                                                                                         | it judges the 29 migrations as a person does                                                                                         | one for each kind of statement                                                                   |
| 3. Shorter stop                 | Option 2                                                                                                                                                                                                                                                                                                                 | at most 5 s away in the local run with all steps of the script; then measured live                                                   | order of the steps; the run above with a limit                                                   |
| 4. Neighbour check              | A gate lane runs `main`'s build and the new one on one database, both ways, then goes back                                                                                                                                                                                                                               | red for the link change of 30 December, green for the pair above                                                                     | those two pairs                                                                                  |
| 5. One after another            | Only when slice 4 was green for the running and the new commit: replace a server, wait for its health, links and Caddy, then the next. If it does not start, two old ones serve on                                                                                                                                       | no read fails, nobody is away for over 2 s at a time, a match in each of the four games goes on                                      | a broken new build; the four games in a browser; the 502 of a closing server                     |
| 6. The page goes back too       | The button also returns the web pages                                                                                                                                                                                                                                                                                    | a page opened after an undo connects                                                                                                 | a new page against the old API                                                                   |

## Questions for the maintainer

1. **May a button undo the last API release and hold later ones until you release them?** Yes, both (recommended): merges do not reach the API
   meanwhile, and each run says so. Undo alone: the next merge brings the fault back. No: the handbook's steps stay.
2. **May the server keep the build before the running one?** Yes (recommended): undo skips the install; the price is about 1 GB of disk (`node_modules` is 776 MB here). No: undo installs again.
3. **May "no compatibility window" become "a release and the one before it can share a database"?** Yes (recommended): a changed stored form takes two or
   three releases. Only for migrations: undo can lose messages and commands under way. No: a safe undo stays a matter of luck.
4. **May Caddy check the servers' health every second in place of every 5 s?** Yes (recommended): a few more small local requests. No: up to 5 s more at each rollout.
5. **Shall servers be replaced one after another when the check allows it?** Decide after slice 3 (recommended): it is the larger part of the work. Yes, now. No: the short stop is enough.
6. **May slice 1 be tried once on the live server at a quiet time?** Yes (recommended): two restarts. No: the first try is the first emergency.

## Not checked

Live servers, a real page or game while one server is replaced, builds with different stored forms, load, and how long an undo takes.
