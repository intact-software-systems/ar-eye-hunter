# Fifty players at once

Real pages of Grumpy Town, Dropworks, Rallar Table and Fjordfall, played by many players in the same moment against one
shared API. The verdict is about players: were all of them in play together for the whole time, and did every other
player's page show each action in time?

```sh
DATABASE_URL=postgres://app:app@127.0.0.1:5432/appdb npm run perf:fifty-players -- --players 8 --play-seconds 60
```

It needs a PostgreSQL server, Bun and Playwright's Chromium. It creates a database of its own there and drops it. The
exit code is 0 only when the verdict passed.

| Word                   | Default | Meaning                                                                                                             |
| ---------------------- | ------- | ------------------------------------------------------------------------------------------------------------------- |
| `--players`            | `50`    | Players of all machines together, an even number. 50 are 7 tables of 2, and 3 rooms of 4 in each of the other games |
| `--play-seconds`       | `600`   | How long all of them play together                                                                                  |
| `--machine 2/7`        | `1/1`   | This machine plays the second of seven shares; no room is divided                                                   |
| `--start-at 2027-01-…` | at once | When all machines start to play; needed with several machines                                                       |
| `--merge`              |         | Joins the machine files in the output folder into the verdict                                                       |
| `--target`             | `local` | `live` plays the deployed games, and starts only with `--maintainer-approved-live-run`                              |

**Never start a live run without the maintainer's approval of that one run.** It loads what real players use.

## What it does

1. `local` builds the four games for production and starts three API processes on one database behind a relay that gives
   each request to the next process, as the hosted servers do.
2. It gathers one room after another through the controls a person uses. Players of Grumpy Town and Dropworks come as
   guests; those of Rallar Table and Fjordfall make an account. Where the server asks for an invitation code,
   `RALLAR_BLACK_BOX_INVITATION_CODE` holds it.
3. All rooms play in the same window. One player acts, and the time runs until the last of the others' pages shows it:

   | Game         | Action                                               | Over and over                      |
   | ------------ | ---------------------------------------------------- | ---------------------------------- |
   | Grumpy Town  | The first player starts to walk                      | A new round when one ends          |
   | Dropworks    | A player draws a dot, or takes it back               | All drop the board every 12 turns  |
   | Rallar Table | A player finishes a move of checkers                 | A rematch with the sides changed   |
   | Fjordfall    | The last guest takes the driver's seat, or leaves it | The host resets the world after it |
4. `tmp/perf/fifty-players/` gets one file for each machine, and `report.md` and `verdict.json` once they are joined. They
   name no account, invitation, room code or address.

A room is lost when a page crashes or an action is not shown within 15 s. It does not stop the others. The run fails when
a room was lost, when not all planned players were in play together for the whole time, or when a machine left no file.
WebSocket closes, page errors and API answers 429 and 5xx are listed and do not decide: a page that connects again in
time has done its job. Times are reported and not judged.

## Several machines

A machine with 4 processors carries about 8 players, because it draws every page without a graphics card. When its
processors are all busy, the times say more about the machine than about the server.

`.github/workflows/fifty-players.yml` divides the players over runners and joins their files. It starts only by hand. A
rehearsal gives every runner servers of its own, so it proves the division and the verdict, and not one server under all
the players.

## What a local run does not show

- Servers and pages share one machine: no distance, no slow network, no phone.
- Grumpy Town uses its test picture (`coarse-picture`), since a full one is too heavy without a graphics card.
- A local API lets anyone register, has other request limits than the hosted one, and no certificate or edge network in
  front of it.
