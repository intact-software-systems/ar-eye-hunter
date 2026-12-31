# One busy page of the room bench in real Chromium

The room bench (`../room-bench/`) gives a page all the processor time it wants. So it cannot say whether a real page keeps
up with its room. This check does, for one page: the bench writes down all that the page gets and sends, and the same page
code then runs in Chromium and gets it again, whole and at the same times. Its signatures, WebSocket and data channels are
real. A second page plays all its neighbours.

A page **keeps up** when 95 % of the confirmations due are sent while messages still come, and half of the messages have
their last confirmation within 500 ms.

## Record

From the root of the repository. One round, 30 pages, one sender, page `p5`:

```sh
BENCH="node_modules/.bin/tsx tests/playwright/alm/edge-reliable-rtc/room-bench/main.ts"
ROOM="--pages 30 --round 40000 --interval 1000 --churn 10000 --seconds 90 --drain 32 --senders first-page --record p5"

$BENCH --out tmp/edge/record/30-40000-1000-t $ROOM --arm today-fallback
$BENCH --out tmp/edge/record/30-40000-1000-eb $ROOM --arm ends-joining --ack-timeout 500 --min-wait 500 --resends 1
```

Each page named by `--record p5,p6` gets a file `<page>.jsonl` beside the run's. A name that no page had ends the run with
an error, after its files are written.

| Pages | Round | `--churn` | Pages recorded | `--interval`, `--seconds`, `--drain`   |
| ----: | ----: | --------: | -------------- | -------------------------------------- |
|    30 | 40000 |     10000 | p5, p6         | 1000, 90, 32; 100, 10, 10; 50, 5, 10   |
|    50 | 40100 |      6000 | p28, p30, p45  | 1000, 90, 32; 200, 20, 10; 100, 10, 10 |
|   100 | 40200 |      3000 | p16, p29       | 1000, 90, 32; 250, 25, 10              |

A higher rate needs a recording of its own: none is played faster than it was made.

**T and EB** run from this branch. **O** (several ACKs in one frame) is not in it. It needs only the product code of commit
`ddc4113b`, on the branch `claude/alm-bundled-confirmations`. In a second checkout of this branch, with its own `npm ci`:

```sh
git fetch origin claude/alm-bundled-confirmations
git merge --no-commit ddc4113b          # stops with conflicts, in tests/ only
git checkout HEAD -- tests packages/tests
```

Then record and replay with T's options there. The replay always runs the page code of the checkout it is in, so record and
replay in the same one.

## Replay

```sh
node_modules/.bin/tsx tests/playwright/alm/edge-reliable-rtc/chromium-replay/main.ts \
    --recording tmp/edge/record/30-40000-1000-t --page p5 --out tmp/edge/replay/30-1000-t-p5-0.json
```

- `--drain 10`: seconds after the last message in which the page may still confirm.
- `--stop 20`: ends that many seconds after the page opened, to try the check out.
- `--joining-counts-held on`: "EB with the limit", fed with EB's recording.
- `--chromium <path>`: another browser program than the one that `npx playwright install chromium` gives. The published
  runs used Chromium 159.0.8154.112; the replay's file names its version (`chromium`). Processor shares of two versions are
  not to be compared.

It takes as long as the recorded run. When a link that the first messages need does not open, it ends with an error and
without a file: such a run counts for nothing, so start it again.

**A run that counts** needs a machine that does nothing else. Make three runs of each way, and take the ways in turn:
T, EB, T, EB, T, EB, and not all runs of one way first. The processor shares hold for one machine at one time; compare
ways only within such a series.

## Read

```sh
node_modules/.bin/tsx tests/playwright/alm/edge-reliable-rtc/chromium-replay/summarize-replays.ts tmp/edge/replay
```

It prints one csv row for each replay in the folder. A replay must be named `<pages>-<interval>-<way>-<page>-<run>.json`,
with `t`, `o`, `eb` or `ebl` (EB with the limit) as the way and runs from 0. It reads the recording again, from the path in
the replay's file.

A confirmation is **not due** when the sender no longer asks for it, or when the bench sent it more than one second after
its message. It is left out of the count and of the time. The columns "as first read" leave it out of the count alone, as
the reader did at first. A message without its last confirmation counts as late.

## Limits

- Linux only: the processor time comes from `/proc`.
- One page, one machine, one round. The neighbours answer as on the bench and take no time to work. There is no limit on
  the network's upload, no phone, and no game beside the page.
- It adds a line to one product source while it bundles it, and stops when its text has changed
  (`bundle-replay-scripts.ts`).
- Known fault, cause unknown: on `p16` at 100 pages one link never opens, late in the run and in every way. The replay does
  not stop for it, and holds back what came over that link, so fewer confirmations count as sent.
