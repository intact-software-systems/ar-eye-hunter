# Compare ways to send live values on a narrow link

The harness of the comparison in `plans/active/alm-server-path-second-form.md` (D1448). Real browsers, a real API on PostgreSQL, one narrowed network for each player.
It is on this branch so that other trials can use it, and is taken off before the change lands.

**This copy is untried.** The runs were made with the same code in a working folder; for this copy the paths were made settings. Only `judge.ts` was run from here, on the finished runs: its figures agree with the script that judged them.

## What it needs

- Linux, root (network namespaces, TUN devices, iptables), Node 26, Bun, Chromium, `npm ci` in the repository. No other heavy work on the machine while a run goes.
- PostgreSQL on 127.0.0.1, port 5439, user and password `app`, who may create databases.

| Setting         | Default                 | Meaning                       |
| --------------- | ----------------------- | ----------------------------- |
| `BENCH_WORK`    | `/tmp/live-over-server` | results, logs, wrappers       |
| `BENCH_PG_PORT` | `5439`                  | PostgreSQL's port             |
| `BENCH_CHROME`  | Playwright's Chromium   | the browser, an absolute path |

## One run

From the repository root, `prepare.sh` once after each start of the machine, then one run at a time (about 130 s each):

```sh
bash playground/alm/tools/live-over-server/prepare.sh
node playground/alm/tools/live-over-server/run.ts '{"out":"V240n3-A-1","arm":"A","tree":"/path/to/tree-A","serverTree":"/path/to/tree-A","badMs":60000,"seed":1,"countRows":true,"up":{"bytesPerSecond":30000}}'
```

- `tree` is the checkout whose browser code runs, `serverTree` the one whose API runs. Keep `serverTree` the same for all ways. `arm` is a name only, except `W`: it sends `live` and `command` over the server always.
- `players`, `up` / `down` (`bytesPerSecond`, `loss`) for the weak player, `badReceiver` for a slow receiver, `cut` (the server path silent from, to, in ms), `stall` (the page blocked for, every, in ms), `vanish`, `extra: ["big"]` (a 60 kB message every 10 s).
- The bytes a second are `kbit/s * 125`. The weak player is the one with the most neighbours; it and one neighbour send: `live` 5 a second of about 3 kB, a `command` and an `rtc`-only message each second.
- 15 s good, then the condition for `badMs`, then 32 s for what is still on its way.

## Judging

Five seeds of each way, the order of the ways turned from seed to seed, named `<condition>-<way>-<seed>`:

```sh
node playground/alm/tools/live-over-server/judge.ts V240n3 AHNW
```

`false failures` counts messages sent while the condition holds; the script of the first round also counted those sent before and after it.
