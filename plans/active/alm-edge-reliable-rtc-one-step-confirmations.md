# Several confirmations handled in one step: a trial on bundling

It goes on from [several confirmations in one frame](alm-edge-reliable-rtc-bundled-confirmations.md). The maintainer was asked "Shall I have one-step handling of bundled confirmations tried, for measurement only?" and answered "Try one-step handling" (2026-12-28). **Nothing here is approved to ship**, and no pull request belongs to it. In every comparison B is bundling alone, at `81b9fb7a`.

## In short

- **State: the evidence, step 1, is done; one step is being built.** The maintainer chose it over cutting the repeated checks ("Build one-step handling", 2026-12-28).
- **The gain depends on the size of the room.** At best, one step for a whole bundle lets a relay page keep up with about 16 % more than bundling alone at 15 pages, 31 % at 30 and 41 % at 50. The mark to go on was 20 %.
- **Why:** it saves only on confirmations that arrive together. At 15 pages in browsers two frames in three bring just one.
- **A second place to save was found:** the page checks the form and size of the same message again and again, 17 times for one confirmation. That takes 17 % of its time, whether confirmations come alone or together. About 11 of the 17 % guard only against our own code.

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

Checking the form and size of a whole message takes **17 % of the busy page's time**, the same share with single and with bundled confirmations. A message is checked where it arrives, and then again at nearly every step inside the page: when it enters the store, when its row is written, picked, read and run, and several times on the sending side. If all checks after the first could go, the page would keep up with at most 20 % more, in rooms of every size. Not all can.

### Which of those checks could go

Read from the code and shares from two profiles of a busy page with bundling (arrivals single and in twos). **Nothing was changed or run**, so "could go" means only that the value was already checked or was made by our own code. Shares are of the page's busy time and cover the form-and-size check of the whole message, not the other checks at the same place. All files are in `packages/shared`.

| What the check guards                           |  Share | Could go? |
| ----------------------------------------------- | -----: | --------- |
| A frame from outside                            |  1.1 % | no        |
| A stored row, read for the first time           |  2.8 % | no        |
| The same stored row or value, checked again     |  2.7 % | yes, most |
| Only our own code or an already checked message | 10.6 % | yes       |

By calculation, without the last group the page keeps up with about 12 % more, and without the last two with about 15 % more. That is a ceiling.

**From outside, stays:** `admitPeerMessage` in `web-rtc-rx-streamer-service.ts` (0.9 %) and the rebuilding of each confirmation in `al-ack-bundle.ts` (0.2 %), whose new id can make a message too long.

**First reading of a stored row, stays:** the pick of inbound rows in `read-al-inbound-work-selection.ts` (0.6 %), the stored outbound message in `al-outbound-canonical-message.ts` (1.0 %), the copy to send in `al-outbound-effect-validation.ts` when its row is read (0.9 %), the stored inbound message in `al-inbound-canonical-message.ts` (0.2 %) and the row handed to the app (0.1 %). In memory these rows never left the page, but IndexedDB and the server use the same code.

**The same row or value again:**

| Where                                                                 | Share | What happens                                                                  |
| --------------------------------------------------------------------- | ----: | ----------------------------------------------------------------------------- |
| `decodeInboundDurableEffect` in `al-inbound-work-entry.ts`, each read | 1.5 % | checks the message, and `decodeALControlMessage` checks it again a line later |
| `isAdmissionClaim` in `al-session-conversation-look.ts`               | 0.6 % | reads the whole row again only to learn its kind                              |
| `runInboundClaim` in `al-inbound-store-lane.ts`                       | 0.7 % | reads the row that the pick read; safe only if its text is still the same     |

**Only our own code or an already checked message:**

| Where                                                                                                                                                                                                                                                                              | Share | What it checks                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----: | -------------------------------------------------------------------------- |
| Six on one arriving confirmation: `read-al-inbound-message-authorization.ts`, `is-al-origin-acknowledgement.ts`, `al-inbound-control-admission.ts`, `al-outbound-message-runtime.ts` (`readLaneForControl`), `al-outbound-repair-admission.ts`, `al-outbound-control-admission.ts` | 3.3 % | the message that the arrival has just checked                              |
| `validateALInboundWorkWrites` in `al-inbound-work-entry.ts`                                                                                                                                                                                                                        | 1.5 % | the row it has just built, twice over                                      |
| `validateALOutboundMessageAuthority` in `validate-al-outbound-dispatch.ts`                                                                                                                                                                                                         | 1.5 % | our planner's copy; its comparison with the original must stay             |
| Building our own confirmations: `newALControlMessage` in `al-control.ts`, from four places                                                                                                                                                                                         | 0.9 % | what we have just written                                                  |
| `admitIncomingMessage` in `al-inbound-message-runtime.ts`                                                                                                                                                                                                                          | 0.9 % | the arrival's message again; the WebSocket client checks it before as well |
| `readEffects` in `al-outbound-admission-effect-store.ts`                                                                                                                                                                                                                           | 0.8 % | the copy to send before it is stored                                       |
| `validateCanonicalMessages` in `validate-al-inbound-commit-bundle.ts`                                                                                                                                                                                                              | 0.6 % | the message about to be stored                                             |
| `prepareAttempt` in `al-inbound-message-admission.ts`                                                                                                                                                                                                                              | 0.5 % | the message after we added its deadline                                    |
| `validateQueueMessage` in `validate-al-outbound-dispatch.ts`                                                                                                                                                                                                                       | 0.5 % | the row we have just built                                                 |
| `toALInboundMarkedControl` in `sign-al-inbound-receipt-controls.ts`                                                                                                                                                                                                                | 0.2 % | our own confirmation before signing                                        |

**What to mind before any goes:**

- **The simplest cut is the control path:** the six checks and the doubled one in `decodeInboundDurableEffect`, about 5.5 % together with the row just built. They all go through `decodeALControlMessage`, which mixes the check of the whole message with the check of the confirmation in it. The second must still run once.
- **`decodeALControlMessage` and `admitIncomingMessage` are shared** with the WebSocket client and the server, and take any message or value. A caller that relies on their check has to be looked for first; that was not done for the server.
- **A check of our own rows is also a guard against storing a fault for later.** Dropping it moves the discovery from the write to the first read. That is a choice, not only a repeat.
- **At least three test files expect such refusals** and would have to be read: `al-outbound-dispatch-sender-fence.test.ts`, `al-outbound-admission-transactions.test.ts` and `validate-al-outbound-dispatch.test.ts`.

### The date library

Measured only, nothing changed. It takes **16 % of the busy page's time**, 15 % of the cost of a further confirmation. Nearly all of it is for queue rows: turning a time into a date and back when a row is written (3.6 %), reading when a row is due (2.5 %), working out which rows gave up (1.3 %), what a claim lasts (1.2 %) and in what order rows go (1.0 %).

The figures are in [the runs' folder](alm-edge-reliable-rtc-bundled-confirmations-runs/): `one-step-best-case.csv`, and the changed replay in `chromium-replay.patch`.

## Step 2: the form, and the marks set before building

**The form.** A frame of confirmations stays whole through the relay: one admission reads the message's state once, judges each confirmation in turn against the state the ones before it left, and makes one commit with one queue row for all that goes up. The relay's own confirmation keeps a row of its own, since it is signed. A single confirmation goes the same way, as a list of one. The relay checks a signature's form and the author the signature, as today.

**The marks:**

- **The limit of one relay page at 30 pages:** one step (O) must keep up with at least 10 % more confirmations a second than bundling alone (B), or it is not worth its complexity. At 50 pages it is measured too.
- **At 15 pages it must not be worse:** in the page's limit with the frame sizes that browsers bring, and in lateness in browsers, with the three measures and the test of the earlier trial.
- **On the bench** at 30 and 50 pages nothing may be missed, given twice or wrongly told `acknowledged`, and the traffic should not differ from B's.
- **A dropout:** a link closed for 60 s and back, on the bench, with the same marks.
- **Each protection** has a test that fails without it. In memory and in IndexedDB.
- **A round is void** when the machine was more than 90 % busy, by the unrounded figure, and is replaced by the next unused one.

**The counted runs, set before the first of them:** T is today (`bf930d7`), B bundling alone (`81b9fb7a`), O one step.

1. **The limit of one relay page in Chromium**, 20 s a run, three runs of each way and rate, order rotated, nothing else running. Confirmations arrive in frames of the sizes that the three busiest relays really received, 40 ms apart, with the choice of sizes tilted so that their mean is the real one: 2.08 at 30 pages, 2.74 at 50, and 1.44 for 15 pages in browsers, that last on the 30-page relay. T gets the same confirmations at the same moments, one in a frame. A run keeps up as before: 95 % sent in time and half of the messages done within 500 ms; a way keeps up with a rate when two of its three runs do. The rate rises in steps of about 28 confirmations a second until a way has failed twice in a row. **The limit** is the highest rate before the first failure. It is judged at 30 pages.
2. **The same with every row in IndexedDB**, 30 pages, B and O, until each has failed twice in a row, in steps of about 14, as the store is slower.
3. **The bench**, B and O on the same seeds: 30 pages every 45 s, rounds 21300 to 21302; 50 pages every 45 s, 21310 and 21311; 50 pages with one sender every 4 s, 21320 and 21321. T is run on the first round of each. **A dropout:** 30 pages every 45 s with the busiest link closed for 60 s, 21330 to 21332, all three ways.
4. **Browsers, 15 pages**, every 2.5 s: 8 rounds from 21400, each with B, B again and O, O first, second and third in turn; void rounds are replaced by the next, up to 21415. O is compared with B twice as B was with today: the same three measures and test.

**Added after set 1 and 2, before these ran:**

- **IndexedDB again**, B and O at 30 pages. In the first round both ways failed the lowest rate, 14 a second, only because 13 of 14 rounds to less than 95 %. The new round starts at 28 a second, in steps of 14, and compares unrounded counts of confirmations.
- **How often a frame is parked and its retry cut off**, on the bench: the three dropout rounds with O again, counting every parked control, every retry and every hand-over that did not finish.
- **The code of set 1 to 4 is `e546972a`.** A later change only touches the retry of a parked control (hand it over again when it was cut off), so those runs are not repeated in full. The two rounds above run with it (`29653677`), and to show that nothing moved, so do one more limit at 30 pages from 389 a second up, beside the earlier code, and one round of 15 pages in browsers, 21450.
- **All three ways have the hand-over to the server as it was before `f52696030` on main**, which now sends only what is missing. That is fair between them, and none of them is today's main.

**Set 4 again, with less to do, before it ran:** the machine is slower on this day. By round 21413 only one of 14 rounds counted; in the others a run was more than 90 % busy. The rounds up to 21415 stay as they are and are reported. A new set takes 15 pages with a message every 4 s in place of 2.5 s, else the same: 8 rounds from 21500, up to 21519, the same void rule, measures and test. B and O run on `81b9fb7a` and `29653677`.
