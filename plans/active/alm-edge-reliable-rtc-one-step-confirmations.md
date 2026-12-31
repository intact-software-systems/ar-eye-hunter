# Several confirmations handled in one step: a trial on bundling

It goes on from [several confirmations in one frame](alm-edge-reliable-rtc-bundled-confirmations.md). The maintainer was asked "Shall I have one-step handling of bundled confirmations tried, for measurement only?" and answered "Try one-step handling" (2026-12-28). **Nothing here is approved to ship**, and no pull request belongs to it. In every comparison B is bundling alone, at `81b9fb7a`.

## In short

- **It works and passes its mark.** At 30 pages a relay page keeps up with **about 30 % more** confirmations a second than with bundling alone; the mark was 10 %. With the frame sizes of 15 pages in browsers it is 16 % more. At 50 pages an overloaded page sends about 67 % more.
- **It is not worse where it must not be.** On the bench at 30 and 50 pages, also with a link closed for 60 s, and in 8 counted rounds of 15 pages in browsers nothing was missed, given twice or wrongly told `acknowledged`, and messages were not later, as far as 8 rounds can show.
- **Traffic** is about that of bundling alone, with 4 to 12 % fewer confirmation frames on the bench.
- **Nothing stood in the way:** the rules of D582, D596, D601 and D606 and the caps hold, each with a test. The stored form of old rows is unchanged. A page with an older build drops a stored row that holds a bundle.
- **What it costs:** 403 lines added and 230 taken away in 16 code files of `packages/shared`, and diagnostics that no longer name each confirmation of a frame.
- **Not shown:** a dropout in which repeats pile up as in the recorded ones, browsers above 15 pages, rooms above 50, phones.

**The maintainer chose on 2026-12-30:** "Make it a candidate". Today's way with bundling and one step is a candidate of its own in [the plan's search](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed), measured beside the others. That approves no pull request and nothing for `main`.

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

## Results

T is today (`bf930d7`), B bundling alone (`81b9fb7a`), O one step. The machine was slower in the afternoon than in the morning, so only figures of one set may be compared.

### The limit of one relay page in Chromium

Highest confirmations a second kept up with before the first failure, and what an overloaded page sends (median of each way's last rate):

| Set                                       | T limit   | B limit | O limit (`e546972a`) | B overloaded | O overloaded | More, overloaded |
| ----------------------------------------- | --------- | ------: | -------------------: | -----------: | -----------: | ---------------: |
| 30 pages, mean frame of 2.1 confirmations | 250       |     334 |                  500 |          399 |          514 |             29 % |
| Frame sizes of 15 pages in browsers, 1.45 | not run   |     361 |                  417 |          376 |          430 |             14 % |
| 50 pages, mean frame of 2.7               | below 251 |     390 |                  696 |          410 |          683 |             67 % |

- **Read 30 pages as about 30 % more, not 50 %.** B failed at 361 in two of three runs and then kept up with 389 in all three. From 389 to 500 is 29 %, the same as when overloaded.
- **The page is less busy at the same rate:** at 389 a second and 30 pages 99 % with B and 84 % with O; at 390 and 50 pages 98 and 68 %.
- **Every run** sent all its confirmations in the end.
- **More than step 1 calculated** at 50 pages (41 %). Step 1 took what one more confirmation costs at 30 pages, and assumed the smaller joined frames of that replay.
- **IndexedDB, 30 pages, second round (O on `29653677`):** B keeps up with 28 a second and O with 42, in steps of 14. In the first round both missed the lowest rate by rounding, and the highest rates kept were 42 and 70.
- **One run of one step collapsed:** at 528 a second one of its runs sent only 337 a second, with half of the messages above 6.8 s. No other run in that set fell so far. The overloaded figure is from 556 a second and does not show it.
- **The last code shows no clear difference:** beside each other in the afternoon `e546972a` kept up with 417 and `29653677` with 445, but at 473 a second the last code sent less, 437 against 453.
- **Fewer diagnostics do not flatter O:** at 306 a second the page is 87 to 95 % busy with B and 70 to 76 % with O, with the events kept or thrown away.

### The bench: truth, traffic and the dropout

26 runs, and three more of the dropout on `29653677`. In all of them no pair was missed, none given twice and no message wrongly told `acknowledged`. None was told undelivered though all had it and all stayed; 14 messages with O and 15 with B ended `expired` though everyone had them, each after a recipient had left. The three later dropout runs are the same as the earlier ones in every figure, so they add nothing but the count of parked controls.

| Cell                              | Confirmation frames for a message, T / B / O | RTC kB, T / B / O | Median ms to `acknowledged`, T / B / O |
| --------------------------------- | -------------------------------------------- | ----------------- | -------------------------------------- |
| 30 pages, 21300                   | 274 / 129 / 117                              | 550 / 404 / 390   | 42 / 99 / 103                          |
| 50 pages, 21310                   | 624 / 255 / 227                              | 1,275 / 893 / 864 | 61 / 139 / 137                         |
| 50 pages, one sender, 21320       | 637 / 247 / 232                              | 1,290 / 887 / 879 | 46 / 129 / 134                         |
| 30 pages, link closed 60 s, 21330 | 275 / 123 / 118                              | 561 / 400 / 396   | 40 / 98 / 95                           |
| 30 pages, link closed 60 s, 21331 | 278 / 128 / 117                              | 558 / 403 / 391   | 40 / 94 / 94                           |
| 30 pages, link closed 60 s, 21332 | 264 / 126 / 114                              | 537 / 393 / 380   | 42 / 98 / 97                           |

- **The dropout did not make repeats pile up:** 5 to 7 % of all confirmations were repeats for all three ways, against 4 to 10 % without a dropout. At the page that sent most it was 7 to 13 %, where the recorded dropouts of the Adaptive ALM research had 58 and 35 %. What one step does there is still open.
- **Interrupted retries:** in the three dropout rounds on the last code no control was parked at all. In a check of the counter every 20th commit was made to fail; 297 controls were parked, 120 of them bundles, all 297 were retried and handed over to the end, and nothing was lost.

### 15 pages in browsers

8 counted rounds with a message every 4 s; 21505 and 21506 are void. O runs on `29653677`.

| Measure                     |      B | B again |      O | p for "one step is worse" | Harm that 8 rounds find in 8 of 10 cases |
| --------------------------- | -----: | ------: | -----: | ------------------------: | ---------------------------------------- |
| Pairs later than 500 ms     |  5.2 % |   5.5 % |  6.5 % |                      0.15 | 3.1 points more                          |
| Pairs later than 3 s        | 0.54 % |  0.49 % | 0.55 % |                      0.37 | 0.32 points more                         |
| Median ms to `acknowledged` |    441 |     440 |    425 |                      0.70 | 21 % longer                              |

- **Not worse beyond chance**, but this test is weaker than the earlier one.
- **Traffic:** 28.6 confirmation frames for a message with B, 29.9 with B again, 28.0 with O.
- **The first set, every 2.5 s, has one valid round** of 16 (21403, `e546972a`), as the machine was slower, and **in it one step was the worst of the three**: 5.3 % of the pairs later than 500 ms against 3.1 and 2.7 %, 0.59 % later than 3 s against 0.45 and 0.38 %, median 394 ms against 295 and 339. Counted together with the 8 rounds, which the marks did not foresee, p is 0.10, 0.31 and 0.54: still not beyond chance.
- **In the void rounds of that set** B missed up to 553 pairs in a run and O none. They were too full to count.
- **The one round on the last code beside `e546972a`**, 21450, was void, both 92 % busy, and was not replaced, against the rule for void rounds. Nothing was missed. The last code had more pairs later than 500 ms, 11.2 against 7.8 %.

**The one message that a run called wrongly `acknowledged` was told right.** It is `p8-11` in the void round 21505, with one step. The server's log and the run's record say:

- **The report was true.** The server counted 13 confirmations of 13 recipients and named nobody outside the audience. The page that left, p7, is among them **by a confirmation of its own**, written 9.44 s after the send. An earlier report of this trial said the server acknowledged only for those still present. That was wrong.
- **Why the run called it wrong:** the harness notes that p7 leaves (9.19 s), reads what p7 has received (at 9.24 s or a little later), and only then closes the page. In that gap the server's copy came, and p7 confirmed it. Whether its application was handed the message before the page closed is not recorded; a confirmation has never said that.
- **The 9 s are the harness's**, not the platform's: a recipient counts when it stays at least 9 s after the send (`--pair-stay`). p7 stayed 9.19 s.
- **p7 left as planned:** the harness lets a page leave every 13 s, here at 0, 13, 26, 39 and 52 s. It was no presence lost under the load.
- **Late it was:** no relay had reached p2, p7 and p9, and none had said that it had. They got the message by the server after 9.4 s.

**What main tells the sender when several are missing and one of them left**, tried on `95abc0b3` with a test that is not kept. Two recipients are handed to the server, one leaves the room, the other confirms. The server does not send to the one that left, and does not end the receipt without it:

- The message is never `acknowledged`. It ends `expired` at its deadline.
- After the server's last receipt the sender's handle names the one that confirmed as confirmed, and **only the one that left as unconfirmed**. It is not named outside the audience.
- `wait()` ended before that receipt came, at the sender's own deadline, and still named **both** as unconfirmed: the server reports confirmations only at the end.
- A recipient that is still in the room and does not answer reads exactly the same. The sender cannot tell a page that left from one that is silent.
- On a topic whose copies the server stores, a page that left is named outside the audience instead, and the message can end `acknowledged`; main has a test of that.

## What it changes and deletes

- **One way for all:** a frame of confirmations, or a single one, is one admission, one commit and one row for what goes up. The relay's own confirmation keeps its own row, as it is signed.
- **It deletes** the taking apart of a frame on arrival, and with it one read of five values, one commit and one queue row for each further confirmation.
- **13 of the 17 checks of a whole message** for each further confirmation fell away by themselves. The four left are at the sending side, which is still offered each confirmation alone.
- **Each protection has a test that fails without it**, tried by taking 14 of them out, of which the record of six is kept: judging each against what the ones before it left, one refusal leaving the others, the cap, the wait, the refusal over the WebSocket, a malformed frame, the parked frame and the sending side's answers. Another shows that random frames leave the same state and pass on the same as the same confirmations alone, and one a write that breaks off at its end; both in memory and in IndexedDB. The tests of the cap, the malformed frame and the WebSocket use memory or no store.

## An adjustment that today's way could take alone

**A parked control is offered to the sending side again when its retry was cut off** (`29653677`, 19 lines added and 5 taken away in `al-inbound-store-lane.ts`). Before, the retry found the admission committed and ended there, so the relay's own copy of the message ended unconfirmed after about 8 s. The author was told right all the same, as what the control says goes up with the commit. It applies to a single confirmation too, where the README and a test had recorded it as a known gap. Tests: one with a frame of three in `rtc-relay-ack-bundle.test.ts`, one with a single confirmation in `al-inbound-control-storage-unavailable.test.ts`; both fail without it.

## Reviews, and what failed or was not run

- **Two sub-agents reviewed the code**, one of them only crash and conflict cases. They found no confirmation counted but not passed on, nor the reverse. Mended after them: a comparison that could block a page for up to 460 ms with 256 altered confirmations, one test that did not prove its title, missing tests, a diagnostic without its message, and the retry above.
- **Known and left:** a refused confirmation in a frame of which others are taken is named in no diagnostic; the events for each confirmation at arrival are gone for frames; a signer that throws, which the real one does not, now loses the whole frame until it is repeated.
- **Tests:** the tests of `alm`, `multicast`, `al-contracts` and `services` in `packages/tests/shared` fail in two files, as with bundling alone. One of them, `al-inbound-acknowledgement-evidence.test.ts`, fails by 2 to 6 tests from run to run with the 25 ms wait, in both ways; the page on bundling said three.
- **Not run:** the conformance lane, Bun and PostgreSQL suites, any hosted run.

The figures of every run are in [the runs' folder](alm-edge-reliable-rtc-bundled-confirmations-runs/): `one-step-page-limit.csv`, `one-step-bench.csv` and `one-step-browsers-15-pages.csv`, each with its commit; `one-step-diagnostics.csv` (B on `81b9fb7a`, O on `e546972a`); and `one-step-parked-count.csv`, with the counting change to `6f93ccaa` in `one-step-parked-count.patch`.

## Rooms of old and new tabs, for the draft pull request

Run on 2026-12-31 for [#1612](https://github.com/intact-software-systems/ar-eye-hunter/pull/1612), on the bench without a browser: 15 pages, one message about every 4 s from each, 40 s of sending, rounds 0 to 2. The old pages run `main` as it was at `894c8f8a7`, the new ones the same with the patch of `4f8e891e6`. Figures in `deploy-mix.csv`, the change of the bench in `deploy-mix-bench.patch` (`MIX` names the new pages, `NEW_ROOT` their checkout) in [the runs' folder](alm-edge-reliable-rtc-bundled-confirmations-runs/). "First release" is a page that reads the frame and sends none.
