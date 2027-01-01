# Fifty players at once

Real pages of Grumpy Town, Dropworks, Rallar Table and Fjordfall, played by many players in the same moment against one
shared API. The verdict is about players: were all of them in play together for the whole time, did every one of them
act, and was each action shown to the others in time?

```sh
DATABASE_URL=postgres://app:app@127.0.0.1:5432/appdb node tests/playwright/fifty-players/run-fifty-players.ts --players 8 --play-seconds 60
```

There is no npm script for it, because each change to the root `package.json` starts the hosted distributed tests on the
live servers once it is on `main`.

It needs a PostgreSQL server, Bun and Playwright's Chromium. It creates a database of its own there and drops it. The exit
code of a local run on one machine, and of `--merge`, is 0 only when the verdict passed. One machine of several, and every
live machine, exits 0 once its file is written, whatever the file says: only the merge decides.

| Word                   | Default | Meaning                                                                                                                                  |
| ---------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `--players`            | `50`    | Players of all machines together, an even number, at most 50 for live. 50 are 7 tables of 2, and 3 rooms of 4 in each of the other games |
| `--play-seconds`       | `600`   | How long all of them play together, at most 1800                                                                                         |
| `--machine 2/16`       | `1/1`   | This machine plays the second of sixteen shares; no room is divided                                                                      |
| `--start-at 2027-01-…` | at once | When all machines start to play, with its zone; needed with several machines                                                             |
| `--merge`              |         | Joins the machine files in the output folder into the verdict                                                                            |
| `--target`             | `local` | `live` plays the deployed games, and starts only with `--maintainer-approved-live-run`                                                   |

## What it does

1. `local` builds the four games for production and starts three API processes on one database behind a relay that gives
   each request to the next process, as the hosted servers do.
2. It gathers one room after another through the controls a person uses. Players of Grumpy Town and Dropworks come as
   guests; those of Rallar Table and Fjordfall make an account. Where the server asks for an invitation code,
   `RALLAR_BLACK_BOX_INVITATION_CODE` holds it.
3. Each room prepares its first action in the last minute before the start, and all play in the same window. A machine
   that is ready only after the start does not play, and its file says so. One that begins after the start opens nothing. One player acts, and the time runs until the last of the others' pages shows it:

   | Game         | Action                                               | Over and over                                 |
   | ------------ | ---------------------------------------------------- | --------------------------------------------- |
   | Grumpy Town  | A player starts to walk                              | A new round when one ends                     |
   | Dropworks    | A player draws a dot, or takes it back               | All drop the board every 12 turns             |
   | Rallar Table | A player finishes a move of checkers                 | A rematch with the sides changed              |
   | Fjordfall    | A player takes the driver's seat, and then leaves it | The host resets the world, pauses and resumes |

   The players of a room act in turn. A page of Grumpy Town draws everyone but tells the test the place of one other player
   only, the first in the match. So all others watch the first player, and the first player watches the second. For the
   rest their own page has to show the place that the directing player confirmed.
4. `tmp/perf/fifty-players/` gets one file for each machine, and `report.md` and `verdict.json` once they are joined. They
   name no account, invitation, room code or address.

A room is lost when a page crashes, a page hangs, or an action is not shown within 15 s. It does not stop the others. The
run fails when a room was lost, when not all planned players were in play together for the whole time, when a room stood
still for more than 60 s, or when a machine left no file. From 120 s of play on, which gives everyone a turn, it also fails
for a player who never acted. WebSocket closes, page errors (name and count), API answers 429 and 5xx and
clock requests without an answer are listed and do not decide: a page that connects again in time has done its job. Times
are reported and not judged: of the actions, of the API's answers, and until a room is full. A step into a room may take
90 s, so that slow servers show in those times. For a lost room the report also lists how the links between its pages stood. The report also times what the players
send each other through the server, from socket to socket. A game message can live for only a second, so a slow way keeps
a guest from ever reaching the host. Messages seen by no other page are not all losses: a newer value may have replaced one,
only the server reads some, and a first player may still be alone.

Pictures of the pages of a lost room are in `tmp/fifty-players-lost`. They can show a room code, so they leave the machine
that took them only in the encrypted file of a live run.

## Several machines

One room for each machine: 16 for 50 players. The machine draws every page without a graphics card, and when its processors
are all busy, the times say more about the machine than about the server. On 4 processors, 8 and 10 players in small rooms
passed with the processors 85 % to 100 % busy, 12 passed once in seven tries, and one room of Grumpy Town beside one of
Fjordfall, 4 players each, lost the second.

`.github/workflows/fifty-players.yml` divides the players over runners and joins their files. It starts only by hand. A
rehearsal gives every runner servers of its own, so it proves the division and the verdict, and not one server under all
the players. The machines wait until each of them has a runner, and play twelve minutes after the last one got its own. When
the last one comes more than an hour after the first, nobody plays. To repeat a rehearsal, re-run all its jobs: the failed
ones alone would play without the others, or not at all. Machines that wait hold their runners back from everyone else, so
start it when GitHub's queue is short.

## A live run

**Only with the maintainer's approval of that one run**; a second attempt of the same run is refused, also when nobody
played since a runner was missing. While the machines wait and play, hosted test runs and rollouts of the servers wait.
Everyone can read this repository's runs, so no live figure appears there: each runner uploads its file, its log and the
pictures of a lost room encrypted, and whoever started the run joins them. That file is filled up to
8 MiB, which holds the pictures of one room: with one room for each machine its size tells nothing. A machine's step lasts until a minute after the window, also when its room was lost at once.
What everyone can still see is that nobody played since a runner was missing, the size of an encrypted file, a machine that ended early since it began after the whole
window, and a red step where the test itself broke down before it wrote its file. Make a key for this run, and give only the certificate to the workflow, as `result_certificate`:

```sh
umask 077 && mkdir -p tmp/live-result && cd tmp/live-result
openssl req -x509 -newkey rsa:3072 -nodes -days 7 -subj /CN=fifty-players -keyout key.pem -outform DER | base64 -w0
```

Once all machines are done, from the root of the repository:

```sh
rm -rf tmp/perf/fifty-players
gh run download <run> --dir tmp/live-result/files
for file in tmp/live-result/files/*/*.cms; do
  openssl cms -decrypt -binary -inform DER -in "$file" -inkey tmp/live-result/key.pem | tar -x --ignore-zeros --exclude='*.log'
done
node tests/playwright/fifty-players/run-fifty-players.ts --merge
```

Without the `--exclude` the log of the last machine is `tmp/fifty-players-live.log`. Remove `tmp/live-result` afterwards.

It leaves behind on the live servers, since the test cleans up nothing: 26 accounts for 50 players (14 of Rallar Table, 12
of Fjordfall), their sessions and those of the guests, and 16 rooms with what was made in them.

What it does not show:

- The players of one room share a runner and its network.
- A runner has no graphics card, and live it draws the full picture of Grumpy Town. Whether it carries four such pages is
  not measured, since a rehearsal draws the small test picture.
- Fjordfall plays in a small window. In a larger one, the host's page drew about one picture a second.
- The clocks of the runners are trusted: they decide when all start, and whether all played at once.

## What a local run does not show

- Servers and pages share one machine: no distance, no slow network, no phone.
- Grumpy Town uses its test picture (`coarse-picture`), since servers and pages share one machine.
- A local API lets anyone register, has other request limits than the hosted one, and no certificate or edge network in
  front of it.
