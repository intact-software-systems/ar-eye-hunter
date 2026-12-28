# How many confirmations a second one page keeps up with

A replay of recorded frames against the real relay code of one page, alone in headless Chromium. It is a trial's instrument, not a product test, and nothing in CI runs it.

## What runs

- **Page code:** the frame arrives as text at a native channel stand-in and goes through decoding, admission, checking the publication's signature, the stores, passing the message on, making and signing the page's own confirmation, passing on the others' and handing the frames to the channel. The bundle is minified, with `NODE_ENV` production.
- **Stores:** the browser's memory pairs for volatile messages, inbound and outbound, with the session's budget. No IndexedDB.
- **Frames:** one receipted message for each of several publishers is recorded in a mesh under a fake clock, as page `n3` or another gets it. The replay makes new ids and times and signs each message anew. `K` publishers send 3 messages a second each, evenly spread. A child's confirmations come 20 ms after the page passed the message to it.
- **Network:** none. The channel always has room and sending costs only `JSON.stringify`.

## Run it

`TREE` is a checkout or export with `packages/`, `package.json`, `tsconfig.json`, `vitest.config.ts`, `.nvmrc` and `node_modules`. `OUT` is an empty folder.

1. In the tree: `patch -p1 < test-fixtures.patch`. It opens channels for all pages, not seven, and lets a wait work under a fake clock. Without it nothing is recorded.
2. Copy `record-frames.test.ts.txt` to `packages/tests/shared/multicast/zz-record-frames.test.ts` in the tree and run it there:
   `LAYOUTS=<here>/layouts.json OUT=$OUT RECORD="30/0:n3:0,2,5,7,9,12,14,16,18,21,23,25,28" npx vitest run --project unit packages/tests/shared/multicast/zz-record-frames.test.ts`
   It appends to `$OUT/rec-30-0-n3.jsonl`, so run it once for each folder.
3. `TREE=... OUT=... node build.ts`
4. `TREE=... OUT=... REPLAY=30/0:n3:7:20 node run.ts`: room, page, publishers, seconds. `CHROMIUM` names the browser's program if Playwright does not find it. `PROF=name` also writes a processor profile, which slows the page.

For 50 pages: `50/0`, page `n16`, publishers 0,2,5,7,10,12,14,17,19,21,24,26,29,31,33,36,38,40,43,45,48.

## Read it

- `ackDue`: confirmations the page owed a second. `ackSentDuring`: those it handed over while messages still came. `ackFramesOut`: the frames they took; with bundling fewer.
- `half`, `95%`: from the arrival of a message to its last confirmation, among messages that were finished.
- `main-thread task`: share of the time the main thread was busy.
- **"Fell behind"** was read, not computed: `ackSentDuring` clearly below `ackDue`, the main thread at 100 %, and `half` in seconds and not tenths. Set your own mark before you compare two trees.
- **Time for one frame:** the busy time divided by all frames, in and out (`all frames`).

Figures of 2026-12-27 for `main` 1ee562edc, 30 pages, page `n3`, 20 s, Node 26.15.1, Chromium 159, four cores of an Intel Xeon at 2.3 GHz, nothing beside it: 285 due, 269 to 283 sent, `half` 0.1 to 0.2 s; 429 due, 326 to 343 sent in six runs, `half` 2.4 to 2.8 s. Single runs differ by up to 10 %, so alternate the trees and take at least three of each.

## What it does not show

- **For bundled confirmations: only half of the change.** The frames that come in are recorded behind the fixture, which has already taken bundles apart, so they arrive as single confirmations. Only what the page sends is bundled. To measure both, put the incoming ones of one child together first (`toALAckBundles`) in `replay.ts`, where `acks` is made.
- No loss, delay, full channel or repeats, and no confirmation of a message sent again.
- No game, no picture, no other traffic, no real connection: encryption and the browser's network work are missing. A real page has less time.
- One machine and one page; no phone, no slowed processor.
- The confirmations that are played in keep their recorded signature. The relay does not check it, only the message's author does, so the cost at the author is not measured.
- Which part of the time goes to what comes from a sampled profile. Leaving a part out gave less than its share there: about half of the time went to checks, and leaving out most repeats gave a tenth.
