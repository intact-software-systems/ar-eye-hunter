# The dead-link series: how to run your part

Two builds of the Rallar server and page are compared: **main**, and **ours**, in which a page reports a dead link to a neighbour and the
server plans the room around it. Real Chromium pages in a room send updates over WebRTC through three API servers and PostgreSQL. A
link, a player or a server is taken away, and the kit measures who misses updates and for how long. All of it is on this machine.

## Commands, in this order

```sh
MACHINE=two ./setup.sh <ours> <main>          # 1 to 3 min. Or, with trees that are already there: ./setup.sh <ours> <main> <tree of ours> <tree of main>
./series.sh calibrate                         # 9 min
./pack.sh --text calibrate                    # send this back first, and wait for the answer
./series.sh two                               # your list: one, two or three
./series.sh --status                          # where it is
./pack.sh                                     # at the end
```

- You need root, 4 cores, 12 GB of memory, 3 GB of disk, Node 26, Bun, PostgreSQL (installed, need not run), nftables and Chromium.
  `setup.sh` checks this, says what is missing and how to get it, and changes nothing before all is there. It never changes the clone's
  branch or files. All paths are in `env.sh`.
- `series.sh` goes on in the background after the command returns. **Do nothing else on the machine meanwhile**: no tests, no builds.
- It ends itself before 100 minutes are over (`MAX_MIN` in `my.env`). **Call the same line again** then, and after any stop or restart
  of the container: it finds the first missing run by itself.
- `./series.sh --stop` ends it. `./series.sh` alone lists the blocks, their time and the three lists.

## How long

| List | Blocks | Runs | Hours |
|---|---|---|---|
| one | calibrate, stop, gone, leave, lobby, mesh-8, mesh-rest, star | 84 | 3:49 |
| two | calibrate, crash, liar-cost, closed, mesh-15 | 80 | 3:59 |
| three | calibrate, silent, silent-long, 30-crash, 30-cuts, 30-mesh | 78 | 4:03 |

Runs that do not count are run again at the end of their block, so add about a tenth.

## When a run does not count

Each run is a row in `rows/<block>.jsonl`, with `valid` and, if false, `why`. The reasons are in `RULES.md`. The usual ones:

- **V3**: something else used the machine. Stop it. The series refuses to start on a machine that is not calm.
- **V2**: updates were slow before anything happened. The machine is too weak or busy.
- **V10**: the tree had no relay with 3 to 5 players behind it. That is chance; it is run again (not in `calibrate`, where it does no harm).

A bad result is not a reason: a room that loses updates for a minute counts. After five runs in a row that do not count, the series stops
and says so. Then read `last-run.log` in the work folder and send me the reason, rather than changing a limit.

## What to send back

The output of `./pack.sh` (one `.tar.xz` with rows, tables, calibration and log), or `./pack.sh --text <block>` for text under 60 KB per
call. `./pack.sh --unpack <folder> < text` turns the text back into files. The raw data of each run stays in `runs/` of the work folder; keep it
until the series is accepted.

`example-calibration.json` and `example-row.json` are from machine one. Your calibration line is compared with the first by itself, and
your rows must have the same fields as the second.
