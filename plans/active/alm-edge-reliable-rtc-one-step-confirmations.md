# Several confirmations handled in one step: a trial on bundling

It goes on from [several confirmations in one frame](alm-edge-reliable-rtc-bundled-confirmations.md). The maintainer was asked "Shall I have one-step handling of bundled confirmations tried, for measurement only?" and answered "Try one-step handling" (2026-12-28). **Nothing here is approved to ship**, and no pull request belongs to it. In every comparison B is bundling alone, at `81b9fb7a`.

## In short

- **State: only the evidence, step 1. No product code is changed.**
- **The gain depends on the size of the room.** At best, one step for a whole bundle lets a relay page keep up with about 16 % more than bundling alone at 15 pages, 31 % at 30 and 41 % at 50. The mark to go on was 20 %.
- **Why:** it saves only on confirmations that arrive together. At 15 pages in browsers two frames in three bring just one.
- **A second place to save was found:** the page checks the form and size of the same message again and again, 17 times for one confirmation. That takes 17 % of its time, whether confirmations come alone or together.

## Step 1: what one confirmation costs today, with bundling

**How it was measured.** One relay page alone in Chromium, room of 30, memory stores, as in the earlier trial. For each of 300 messages one child sends one bundle of 0, 1, 2 or 12 confirmations while nothing else happens. The page's busy time gives the cost, and exact call counts of the same code give the repetition. Only counts of functions that never wait are used, as the browser counts the others once for each wait.

| Confirmations in the bundle | Busy ms for the message | For the confirmations |
| --------------------------: | ----------------------: | --------------------: |
|                           0 |                    17.1 |                       |
|                           1 |                    22.3 |                   5.2 |
|                           4 |                    26.8 |                   9.7 |
|                          12 |                    38.5 |                  21.4 |

The first confirmation costs about 5 ms alone, and **each further one in the same bundle about 1.5 ms**. In a busy page the first is cheaper, as several messages share its rounds of work.

**The way of a bundle of k through the relay:**

| Step                                           | Runs for a bundle of k               | What it repeats                                         |
| ---------------------------------------------- | ------------------------------------ | ------------------------------------------------------- |
| Read the frame, take the bundle apart          | 1                                    |                                                         |
| Rebuild each confirmation as a message         | k                                    | the envelope: message, both neighbours, origin          |
| Ask whether the sender may send it             | k                                    | the same neighbour, the same room                       |
| Read the message's state: five stored values   | k, and k again inside the commit     | the same owner, waiting list and all earlier statements |
| Compare with the earlier statements            | k                                    | nothing: each needs it                                  |
| Write the state, one commit                    | k                                    | the whole list of statements, longer each time          |
| Offer it to the sending side, which declines   | k                                    | the same message, not ours                              |
| One queue row to pass it on: write, pick, read | k, picked in rounds of at most 16    | the envelope again; the row is read three to four times |
| Join and sign over to the sending side         | 1 for each neighbour, message, round |                                                         |

**Exact counts for one further confirmation in a bundle**, over a list of up to 12 statements:

| What                                         | Times | Truly needed |
| -------------------------------------------- | ----: | -----------: |
| Check of a whole message's form and size     |    17 |            0 |
| Read of a statement's fields                 |    40 |      about 6 |
| Decoding of a signature's text to check form |    82 |     about 12 |
| Admission decision                           |     1 |            1 |
| Fingerprint of a key                         |    16 |            0 |

"Truly needed" is what one step for the whole bundle would leave by my count of the code, not a measurement.

**The relay does not check the player's signature.** It checks only that the text has a signature's form, and passes it on; the author of the message checks it before it counts. So today does it, and one step would not change it.

### The best case

To see the saving in a busy page, the replay got frames of the sizes that the three busiest relays really received, and then the same frames with only their first confirmation. The difference is all the work of the further ones. Six pairs of settings, three runs each:

| Frame sizes taken from | Mean size there | Frames that bring just one | Saved for each further confirmation |
| ---------------------- | --------------: | -------------------------: | ----------------------------------: |
| Browsers, 15 pages     |            1.44 |                       69 % |                       1.5 to 2.2 ms |
| Bench, 30 pages        |            2.08 |                       56 % |                       1.4 to 1.7 ms |
| Bench, 50 pages        |            2.74 |                       50 % |                       1.3 to 1.4 ms |

That agrees with the 1.5 ms above. The page spends about 2.85 ms for each confirmation in all, the messages themselves included. **Calculated** from these, how many more confirmations a second the page would keep up with:

| Room               | If a further one were free | If it still costs 0.2 ms | 0.4 ms | If half of the saving is reached |
| ------------------ | -------------------------: | -----------------------: | -----: | -------------------------------: |
| 15 pages, browsers |                       19 % |                 **16 %** |   13 % |                              7 % |
| 30 pages, bench    |                       38 % |                 **31 %** |   25 % |                             13 % |
| 50 pages, bench    |                       50 % |                 **41 %** |   32 % |                             17 % |

- **0.2 ms is an estimate**, from the time of the steps that must stay. It was not measured.
- **Browsers join less than the bench** at the same size, so the rows for 30 and 50 pages may be too kind.
- **Even free, it stays under 20 % at 15 pages.**

### The other place to save

Checking the form and size of a whole message takes **17 % of the busy page's time**, the same share with single and with bundled confirmations. A message is checked where it arrives, and then again at nearly every step inside the page: when it enters the store, when its row is written, picked, read and run, and several times on the sending side. If all checks after the first could go, the page would keep up with at most 20 % more, in rooms of every size. Not all can: what comes out of a stored row must be checked once. How many could go was not looked at in detail.

### The date library

Measured only, nothing changed. It takes **16 % of the busy page's time**, 15 % of the cost of a further confirmation. Nearly all of it is for queue rows: turning a time into a date and back when a row is written (3.6 %), reading when a row is due (2.5 %), working out which rows gave up (1.3 %), what a claim lasts (1.2 %) and in what order rows go (1.0 %).

The figures are in [the runs' folder](alm-edge-reliable-rtc-bundled-confirmations-runs/): `one-step-best-case.csv`, and the changed replay in `chromium-replay.patch`.
