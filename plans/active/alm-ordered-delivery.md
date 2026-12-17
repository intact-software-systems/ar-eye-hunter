# ALM ordered delivery: the conversation knows its gaps, the sender repairs them

Written 2026-12-17 on `main` at `b3d37b0426`. This plan replaces pull requests #1185 (a page ends every gap by
surviving timers) and #1172 (one report per gap). Neither lands; their tests and findings are carried over where this
plan says so. The pull request of each slice is its delivery record. Only the next two slices are concrete. The pull
request that meets section 8 deletes this file; decisions go to `docs/decisions/alm/`.

## 1. The product

Ordered, reliable messages between browsers that can disappear at any moment, where every wait ends and nobody is left
guessing. A receiver cannot tell "lost", "late" and "the sender is gone" apart, so the protocol makes the choice
explicit instead of hiding it.

**Two promises, for every ordered conversation (one sender session, one room, one `orderingKey`):**

1. **Never wrong.** No reordering, no second delivery, and no false report. A message is never both delivered and
   reported skipped.
2. **Never stuck.** Every gap is filled or skipped within a stated time while the page runs, or after it runs again.
   Every skipped message the receiver can know of is reported to the app once, with the true reason.

**What an app sees:** messages in order; `rallar.messages.onOrderingTrackBreak` for each skipped range; and a send
handle that does not say `failed` while the receiver holds the message.

**Not goals:** history for a page that joins later, keeping a message alive after its sender's page has closed, order
across senders, and delivery of messages past their lifetime. Edge-order streams (`docs/rallar-alm-limits.md`) keep
their own rules.

## 2. Ruled by the maintainer

| Date       | Question in short                                                                | Answer                                                                                                                                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-17 | Must others still get a message if the sender's page closes right after sending? | "'only the sender repairs' is my pick. I like this." What the WS server already accepted stays with the server, as today.                                                                                                                           |
| 2026-12-17 | Which traffic must ALM never slow down?                                          | "Live game updates is my pick." Offered as: input and positions first, then new ALM messages, then repairs; within one ordered conversation, repairs first.                                                                                         |
| 2026-12-17 | #1185                                                                            | "1185 choices are not what we need long term. I think we should write up the product and implementation plan we have now worked on in a new PR and start working on that. We can take relevant tests from 1185 and other relevant parts if needed." |
| 2026-12-17 | What to do with resends still arriving at the give-up (asked for #1185)          | "State it as a limit (Recommended)": the wait stays 7 to 10.5 s.                                                                                                                                                                                    |
| 2026-12-16 | Give up also where no repair can be asked                                        | "Give up here too (Recommended)".                                                                                                                                                                                                                   |
| 2026-12-16 | The WS server's wait without a bound                                             | "Design it now, own PR (Recommended)": a design, with no code approved.                                                                                                                                                                             |

Everything else here is a proposal of this plan.

## 3. Why the design changes

- **Progress hung on one stored timer.** In #1185, 45 product faults of three pull requests were sorted: 17 were one
  class, a timer row that should have existed did not, or had died. Each fix closed one way to lose it.
- **The sender ends a message before the receiver stops waiting.** With receipts a sender gives up about 8 s after the
  send (`maxRepairs: 4`, ack timeout 2 s), while a message lives 30 s by default. In the resend runs of 2026-12-17 most
  messages skipped after a long outage could not be resent any more.
- **The sender never says so.** An ended message is "served nothing" (`packages/shared/alm/outbound/README.md`), so the
  page guesses from a timer.
- **A held message looks lost.** A page confirms on delivery only, so one lost message makes the ones behind it read
  `receipt-exhausted`.
- **Repair is the expensive part.** In the same runs, over direct RTC with receipts, repair jobs took 56.6 s of queue
  time against 6.4 s for wire sends, and 3,471 of 5,342 repair evaluations sent nothing, at about nine reads each.
  Heavy loss, elapsed time; CPU, bytes and traffic without loss are not measured.

SCTP, under every WebRTC data channel, solves the same problems with a cumulative report that also lists what arrived
beyond a gap, a sender that keeps data until it is reported, and a sender that says "move past this" when it gives up
(RFC 9260, RFC 3758). ALM needs the same three above the link, because links break, relays sit between, and pages
reload. It differs in two ways: a conversation has many receivers, and it goes on after a loss.

## 4. The mechanisms

|    | Mechanism                                       | Rule                                                                                                                                                                                                                                                |
| -- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1 | **Gaps are part of the conversation's state**   | The arrival that opens a gap stores it in the track's own record, with when it opened and what was asked. One pure function says what is due now: ask, skip, or nothing.                                                                            |
| M2 | **Every wake-up runs M1**                       | An arrival, a finished delivery, the app listening again, a page start and the reminder all ask the same question. The reminder only says when to look; losing it costs time, never the conversation.                                               |
| M3 | **One report**                                  | "Delivered through 4, holding 6 to 9". It is cumulative, signed by the receiver, and replaces the gap NACK, the repair request and the per-message confirmation of ordered messages. "Holding" stops resends; only "delivered" completes a receipt. |
| M4 | **The sender keeps and repairs**                | A message is kept until every current recipient reported it or its lifetime ends. Only the origin repairs. A relay passes reports and resends on, and answers for nobody.                                                                           |
| M5 | **The sender says what it no longer has**       | In answer to a report and with its next message, in a signed field of its own. The prior-sequence fields cannot carry it: they mean "not sent to you", which the app is not told about.                                                             |
| M6 | **The receiver's own limit is the last resort** | It ends a wait only when the sender is silent.                                                                                                                                                                                                      |
| M7 | **Repair is bounded work**                      | One outstanding resend per message and recipient; reads and writes in pages, not per message; a fixed share of sending, below new messages of other conversations, and far below live game updates.                                                 |
| M8 | **Reports are rare**                            | At once for a new gap; otherwise after a short delay or with a message already going out; nothing when nothing changed. A relay sends several members' reports in one frame.                                                                        |

```text
sender                           receiver
  1 2 3 4 5  ------ 3 lost ---->   delivers 1 2, holds 4 5, stores gap {3, opened at t}
             <--- through 2, holding 4-5 ---   at once
  has 3:     ------ 3 ---------->   delivers 3 4 5
  ended 3:   ------ no longer 3 ->  skips 3, tells the app, delivers 4 5
  silent:                           asks again; at its own limit skips 3, tells the app, delivers 4 5
```

**What goes away** when its slice lands, with no migration and no second path kept: the page's `renew-gap` rows as the
owner of a wait, with `heldStart`; the gap NACK and repair request pair; per-message ordered confirmations; the receipt
retry count as a message's end.

**Who owns what.** The rule and its state live in `packages/shared/alm` and know nothing of browsers. A page and the WS
server run the same rule; each supplies its own store, clock and wake-ups.

## 5. Slices

### Slice 1: proof before change (concrete)

1. **The rule test, design-free.** Carry over #1185's random gap test and its held-track steps, and judge only what an
   app and the stored position can show: order, deliveries, reports, time. Nothing in it may name a timer row.
   It must fail on `main`, and the failures must be the known ones (`main` has no end for a gap above a page's start).
2. **The model as a check of the rule.** Carry over the small exhaustive model of M1 and M2, which found four known
   faults of the old design. It stays small and runs in seconds, or stays out of the repository.
3. **A traffic baseline.** On a quiet machine, in real browsers, over `ws`, direct `rtc` and relayed `rtc`: frames and
   bytes per message, main-thread blocking, and the delay of live game updates, each without loss, with light loss, and
   after an outage of 20 messages, at the shipped limit of 2 ordered sends a second. Slices 3 to 5 set their limits
   from it.

Done when the rule test is red on `main` for the listed reasons and the baseline is in the pull request.

### Slice 2: a page's gaps live in the conversation (concrete)

Browser sessions only; nothing is written on the server.

1. Red first: "a session whose reminder is gone ends the gap after the next page start", and the rule test of slice 1.
2. The track record (`ALOrderingTrackSnapshot`) holds its open gaps: range, when opened, what the first copy found
   missing, requests sent. The opening arrival writes them in the commit it already makes.
3. One pure "what is due" function, beside `compute-al-ordering-held-entry.ts`, used by every wake-up in M2.
4. One reminder per conversation, due at its earliest deadline. A refused or failed run spends nothing that can end it.
5. A page start looks at each conversation with open gaps once, and its cost is measured with 256 of them on IndexedDB.
6. The app is told: `onOrderingTrackBreak` with `gave-up`, `held-message-expired` and `held-message-replaced`, carried
   over from #1185 with its tests, in place of the resynchronization callback a page no longer needs.
7. The waits stay 1 s, 3 s and 7 to 10.5 s, as ruled.

Done when the rule test is green over 50 seeds in each mode, every deliberate break of #1185's reviews still fails a
committed test, the WS server's rows and answers are unchanged against `main`, and the full-scope lane passes hosted.

### Later, outcome-shaped

- **Slice 3: one report (M3, M8).** A new control replaces the pair and the ordered confirmations between pages over
  RTC. Frames per message fall against the baseline; a held message is never read as failed.
- **Slice 4: the sender keeps, repairs and says (M4, M5, M6).** A message lives to its lifetime, not to its retry
  count. A member that leaves stops counting. The gap ends as soon as the sender says the message is gone. The audience
  check holds for every resend: today the RTC sender re-sends a message meant for others to a neighbour that asks.
- **Slice 5: repair as bounded work (M7).** Pages of work, one outstanding resend, the order of traffic as ruled. Live
  game updates are no slower during an outage's repair than without it, within the limit set from the baseline.
- **Slice 6: the WS server.** The same rule there. **This writes outside AppInbox** on the approved
  `alm-inbound-admission` store (the ordering row, and the rows of a skip), departing from "AppInbox is mandatory for
  every incoming database mutation"; the AppInbox cost is not measured. No code before the maintainer has approved the
  exact rows and path.

Slices 1 and 2 are built in the pull request that adds this plan. Each later slice has its own.

## 6. Still to be asked, each when its slice needs it

1. Slice 3: how late may a sender learn of a normal delivery (proposal: up to 200 ms)?
2. Slice 4: while the sender answers, may a page wait longer than 10.5 s, up to the message's lifetime? This reopens
   the ruling of 2026-12-17 only for a sender that is known to be alive.
3. Slice 5: the share of sending that repair may use, from the baseline.
4. Slice 6: the server's writes, with rows, path and AppInbox cost; and who is told when the server skips.

## 7. How it is proven

- **Level.** The rule is proven as a pure function, then through the runtime on memory and IndexedDB, then through the
  real RTC chain, then in browsers. A fault is fixed where the lowest of these can show it.
- **Both directions.** Every fix has a test that was red before it, and every important line a deliberate break that a
  committed test catches.
- **Reviews.** Each slice gets one review of the whole picture and one of the code, by separate reviewers; their
  findings are fixed test-first until none are left.
- **Not proof:** a run on a loaded machine, a time limit raised to pass, or a green run whose fault never fired.

## 8. Done

Both promises hold in the rule test and the hosted full-scope lane on every carrier; the limits page has no entry left
that says an ordered conversation can stop untold; the traffic limits of slices 3 to 5 are met and checked; and
`plans/active/alm-v1-production-readiness.md` records the result. Then this file is deleted.

## 9. Risks

- Slice 2 replaces the code where most of the 45 faults were found. The carried tests and breaks are the gate.
- Slice 3 changes the wire. Old and new pages do not mix: the old control is refused, as earlier versions were.
- Keeping messages to their lifetime costs at most 60 a conversation at 2 a second and 30 s, which are stored today; the
  cost is in serving them, so slice 4 does not land without slice 5's single outstanding resend.
- A silent stop in a sleeping page is shown in the model only, not yet in a browser.
