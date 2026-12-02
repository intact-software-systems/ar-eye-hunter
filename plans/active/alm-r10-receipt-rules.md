# ALM R10: the two receipt rules of decision 10

Queue item 11 of `plans/active/alm-v1-production-readiness.md`. Decision 10, ruled by the maintainer
on 2026-11-27: "change both receipt rules, an attempt identity keyed by the receiver alone and a
terminal NACK that ends only its sender's part of a receipt. Design first." This file is that
design. The pull request that completes it deletes it.

The maintainer was away while it was written. Every choice below marked **overnight** was taken
under the instruction of 2026-12-02 ("When there are questions, choose the recommended approach for
me and continue. When there are approvals of design, accept them for me and continue"), and is to be
confirmed. Section 6 lists them with every option and the cost if wrong. Section 5 holds what was
not decided: two stored-row changes, each put in the AppInbox rule's words.

## 1. What each rule replaces

### 1.1 The repair attempt

A receiver that misses an ordered sequence sends a gap NACK. It numbers its requests: 1 for a report
an arrival causes, one more at each renewal (about 1 s, 3 s and 7 s). The sender repairs under a
budget per receiver, `maxRepairs`, 4 by default.

Today the sender names one attempt `('repair-gap', hop, track, sequence[, recipient][, number])`
(`toALOutboundRepairGapAttemptIdentity`). The budget is already keyed by the receiver alone
(`toALOutboundRepairRequesterKey`). The charge is made once per attempt identity: a second execution
finds the attempt's send rows and charges nothing (`readRepairAttemptCommitted`).

What goes wrong. Over RTC a receiver can be linked to the sender directly and through a relay. Its
own NACK names the hop `member`; the copy the relay forwards names the hop `relay` and the recipient
`member`. Those are two attempt identities for one request, so the receiver's one budget is charged
twice. At the default budget the first report costs 2 of 4, and the receiver's second renewal on two
routes, or its third on one, finds the budget spent. `repair-exhausted` then ends the message for
every receiver (D685). The same double charge is what D692 left open as "whether a relay may spend
it": a relay that only forwards the receiver's signed request spends an attempt of its own.

Keying the identity by the receiver does not remove the double charge by itself. The charge is found
by looking for the attempt's send rows, and a send row is named by its prepared copy. The RTC repair
planner addresses the copy to the hop that asked (`planTargetedRepairDispatch`), so the two routes
prepare two copies and the second route finds no row.

Carriers. `ws`: a session's gap NACK is its own word on one route, so nothing differs. `rtc` and the
RTC leg of `rtc-with-ws-fallback`: the double charge above.

### 1.2 The terminal NACK

A terminal NACK is one with reason `expired`, `unauthorized`, `stale`, `membership-fenced`,
`held-by-other`, `unsupported` or `no-publish-grant` (`isTerminalNack`; `resync-required` is a relay
rejection, section 2.2). Today one such NACK from one expected peer removes the whole receipt row,
ends the message, removes the repair-attempt row and completes the receipt's timer. The owner states
`acknowledgement`, then `receipt-exhausted` with `cause: 'hop-refused'`. The other recipients lose
the receipt's remaining retries, and their later ACKs are refused: they confirm no peer of a receipt
that is gone (D590).

Where a terminal NACK reaches a receipt's owner:

- `rtc`: from a direct child of the origin, its own word. In practice the reason is
  `membership-fenced`: a receiver whose roster has removed the sender. A receiver drops an expired
  copy without a NACK. A relay forwards no terminal NACK, so one from a recipient behind a relay
  stops at the relay.
- `ws`, at the server: from a session of the admitted audience, for a message the server relayed
  through its outbox. The server's own receipt row is ended whole, so no session is retransmitted
  to. The receipt record is not touched: it goes on counting the other sessions' ACKs, which never
  reach that row, and the origin reads `timed-out` at the deadline with them confirmed.
- `ws`, at a client: only from the trusted server, which speaks for every copy of the send.

## 2. The rules as designed

### 2.1 Rule 1: an attempt is the receiver's request

- The attempt identity is `('repair-gap', receiver, track, sequence[, number])`, where the receiver
  is the recipient a relay asks for, else the peer that asks: the same peer the budget counts for.
  The hop leaves the identity.
- The charge is made once per request, whichever hop reported it. For a numbered request the
  receiver's count is the highest request number charged. A request whose number the count already
  covers is the same attempt and charges nothing. A higher number charges, and the count becomes
  that number. A request above a spent budget answers `repair-exhausted` as today. A hint without a
  number (the repair of the message itself) is charged as today, once per identity.
- The second route's report still draws its frame, uncharged, on its own route. Frames per request
  are as today; a retransmit lost on one route still arrives on the other.
- The hint's id keeps the hop and the recipient. Each route's hint carries its route in its payload,
  and one id with two payloads is refused as conflicting content.

What follows. A receiver reported on two routes spends one attempt per request, so the default
budget covers its first report and three renewals on any number of routes. A relay that forwards a
receiver's request spends nothing of its own. A relayed gap NACK is the receiver's signed word, and
`gapRequestNumber` is inside the signature, so a relay cannot name a number the receiver did not.
One requester's `repair-exhausted` still ends the message for every receiver (D685); that is the
maintainer's ruling of 2026-11-19 and is not changed here.

Every place that reads the old identity: `toALOutboundRepairGapAttemptIdentity` itself;
`ALOutboundRepairRetransmission.retransmitFromRepairHint`, which names each paged sequence's attempt;
the perf stand-in `compute-room-send-repair-reoffers.ts`, which calls the same function and needs no
change; and the tests of `al-outbound-repair-hint.test.ts` and `outbound-dispatch-values.test.ts`.
The charge reads `ALOutboundRepairBudget`, which gains the request's number.

### 2.2 Rule 2: a refusal ends its sender's part

The peer a terminal NACK speaks for is its `logicalRecipientPeerId` under `receiver` and `leader`,
and its `fromPeerId` under `hop` and `subtree`: the peer the receipt counts.

- A terminal NACK ends that peer's part. The peer is refused: the receipt retries it no more.
- The receipt goes on for every other peer it owes. Their retries and their confirmations are as if
  the NACK had not come. The message is not ended, its repair counts stay, its timer runs on.
- The receipt ends when it owes nobody but peers that refused. It ends `receipt-exhausted` with
  `cause: 'hop-refused'`, naming the last refusal's peer and reason, and the handle reads `failed`.
  A recipient that refused did not take the message, so the receipt never reads `acknowledged`.
- A confirmation outranks a refusal, as it outranks an outside-audience answer.
- A NACK from a peer the receipt does not count has no part to end.
- The trusted server's terminal NACK ends the whole send, as today: every copy goes through it.
- A relay rejection is as today: a peer's `resync-required`, and `membership-fenced` before any
  receipt row, settle the publication `relay-rejected` and end it (D640).
- A terminal NACK for a send with no receipt row is as today.

When one recipient refuses and the others confirm:

| Carrier                                | Ends as                                                                                                                                  |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `rtc`, and the RTC leg of the fallback | `failed`, `receipt-exhausted`, `hop-refused` naming the refuser; confirmed lists the others                                              |
| `ws`, the origin's handle              | as today: `timed-out` at the message deadline, the refuser unconfirmed; then `expired`                                                   |
| `ws`, the server's own receipt row     | the other sessions keep the server's retries; the row ends with the record's terminal receipt, or as on `rtc` when every session refused |

## 3. What is built here, and what waits

The full rule 2 needs the refusal kept in the receipt row: a refused class beside confirmed,
unconfirmed and outside. That widens a stored row of the WS server's outbound store, so it is not
decided here (section 5.1). What is built needs no stored change.

Built here: the refusal is read from the message's NACK history, a row the store already writes at
every admitted NACK.

- At the refusal's own commit the history is in hand. If the receipt owes nobody else, it ends
  there, as today. If it owes others, the NACK is stored and ends nothing.
- At the receipt's timeout the history is read with the receipt. Refused peers are left out of the
  retry. A receipt that owes only refused peers ends there with `hop-refused`.

What that costs against the full rule, each stated as a limit until section 5.1 is ruled:

- A receipt whose last answer is a confirmation after a refusal ends at its next ACK timeout, not at
  the confirmation's commit: an ACK's admission does not read
  the NACK history.
- The history holds the last 256 NACKs of a message for the control-history retention. A refusal
  that has left it is owed again: the peer is retried, answers again, and is refused again.
- `hop-refused` names one peer. Nothing public lists every refused recipient, and nothing is stated
  when a refusal ends only its sender's part; the control admission diagnostic records it.
- On `ws` the origin learns of a session's refusal only as `timed-out` at the deadline (section 5.2).

## 4. Contract pins, documents and proofs

Pins that change:

- Shared outbound: "ends a receipt a hop refused for good" keeps its one-recipient case; the new
  cases are a refusal among several recipients, the end at the last refusal, the end at the timeout
  after the others confirmed, and the retry that leaves a refused peer out.
- Shared outbound: the gap attempt identity names the receiver, the track, the sequence and the
  number; "gives a receiver one count whether its gap is reported directly or through a relay"
  becomes one charge per request.
- `rtc`: a receiver reported on two routes is charged once per request and its fourth request is
  served; one of several direct recipients refuses and the others' confirmations are counted.
- `ws` server: one session's terminal NACK leaves the other sessions' retries.
- Browser: no public type changes. `ALDeliveryReceiptExhaustion` keeps its two causes.
- The carrier matrix gains a row for each rule, proven by those tests per carrier.

Documents: the API reference's repair paragraph ("spends two attempts of its one budget per
request") and its `hop-refused` passage; the limits page's two R10 entries; the outbound README's
repair budget and terminal settlement sections; the WS server README where it names a session's
refusal.

## 5. Not decided: stored rows

Neither is built. Each is for the maintainer.

### 5.1 A refused class in the outbound receipt row

This writes outside AppInbox. It departs from the rule "AppInbox is mandatory for every incoming
database mutation". Rows: the `pending-ack` row of the outbound admission store
(`alm-outbound-admission`, approved), widened by one field that lists the refused peers with their
reasons. Path: an incoming NACK control addressed to the WS server, `acceptServerControl` ->
`outboundRuntime.acceptControlMessage(message, 'peer')` -> `ALOutboundControlAdmission.admit`, in
the store's own transaction. What AppInbox would cost instead: not measured.

Question, word for word: "Rule 2 of decision 10 is built from the stored NACK history, with four
stated limits. Keeping the refusal in the receipt row removes three of them: the receipt ends at the
last confirmation's commit, a refusal cannot fall out of a bounded history, and the public receipt
can list every refused recipient. It widens the `pending-ack` row of the WS server's outbound store
by one field, written on an incoming NACK outside AppInbox. Which do you choose?"

1. "Widen the row (Recommended)": the field, the public refused lists on the acknowledgement fact
   and the receipt evidence, and `hop-refused` naming every refusal; the registry entry's row list
   is restated.
2. "Keep the history reading": nothing stored changes; the four limits stand for 1.0.
3. "Move the receipt row's writes behind AppInbox": a redesign of the server's control path; cost
   not measured.

Answer: not asked yet.

### 5.2 A refusal counted in the receipt record

This writes outside AppInbox. It departs from the rule "AppInbox is mandatory for every incoming
database mutation". Rows: the confirmation row of the receipt record (`alm-receipt-record`,
under review; its one exception `alm-receipt-record/confirmation-row` covers a session's ACK, an
outside-audience NACK of a server publication and the server's `not-sent`), with a third kind
`refused`, and the ended head with a refused list. Path: a session's terminal NACK ->
`onControlMessage` -> `receipts.acceptControlMessage` -> `ALReceiptRecord.count`, a new incoming
path and a new caller, which the exception's end triggers name as a widening. The receipt control
`ALReceiptPayload` would carry the refused list on the wire. What AppInbox would cost instead: not
measured.

Question, word for word: "On `ws` an origin learns that a session refused its receipted send only
as `timed-out` at the message deadline. Counting the refusal in the receipt record would end the
origin's receipt when its last session answers and name the refuser. It adds a third kind of
confirmation row and a new incoming path into the receipt record, which is under review, and a
field on the receipt control. Which do you choose?"

1. "Leave it a stated limit for 1.0 (Recommended)": the origin reads `timed-out` at the deadline.
2. "Count the refusal in the record": the row kind, the path, the wire field and the registry
   exception's scope, each restated.
3. "Decide it with the receipt record's review": question 2 of
   `plans/active/app-inbox-direct-writes-review.md`.

Answer: not asked yet.

### 5.3 What the built part changes in stored rows

Nothing is added, moved or widened. Rule 1 writes the repair-attempt row and the repair's send rows
by the same paths, with the same keys' builders and the same fields. Two values differ: the attempt
part of a relayed repair's send id names the receiver where it named the hop and the receiver, and
a receiver's count is the highest request number charged, which is the count of today whenever
numbers arrive in order. Rule 2 as built writes less: a terminal NACK that ends only its sender's
part writes its history entry and nothing else. `docs/app-inbox-direct-write-registry.md` is not
changed. The reading that a changed id value under an unchanged key builder is no new key is the
author's, for the maintainer to confirm; the identity change is a commit of its own so that it can
be taken out alone.

## 6. Decisions taken overnight, to be confirmed

Each: decided under the maintainer's overnight instruction of 2026-12-02, to be confirmed.

1. **How one charge per request is found across routes.** Options: (a) from the receiver's count
   and the request's number, no stored change; (b) the charged request numbers recorded in the
   repair-attempt row, exact, a reshaped stored row and so a maintainer question; (c) the identity
   change alone, which leaves the double charge. Taken: (a). Cost if wrong: a request lost on the
   way counts as spent; a receiver whose copy changes between reports (a re-plan, or a reload that
   restarts its numbering) can draw frames the budget does not count, at most `maxRepairs` per
   distinct copy.
2. **Whether the second route's report draws a frame.** Options: (a) yes, uncharged; (b) no, only
   the first route is served. Taken: (a). Cost if wrong: one more frame per request for a receiver
   on two routes, as today.
3. **Whether the hint's id drops the hop too.** Options: (a) no; (b) yes, with the route moved out
   of the hint's payload. Taken: (a). Cost if wrong: two hint rows per request on two routes, as
   today.
4. **What a receipt ends as when one recipient refuses and the others confirm.** Options: (a)
   `receipt-exhausted`, `hop-refused`, the handle `failed`; (b) `acknowledged`, the refuser set
   aside as an outside-audience recipient is. Taken: (a). Cost if wrong: a sender that wanted "all
   who could take it took it" reads `failed` and must read the confirmed list.
5. **What is built before section 5.1 is ruled.** Options: (a) the rule from the stored NACK
   history; (b) nothing of rule 2; (c) the NACK ends nothing and its sender is retried to the
   budget's end. Taken: (a). Cost if wrong: the code of (a) is replaced when the row is ruled.
6. **When a receipt that owes only refused peers ends.** Options: (a) at the refusal's commit when
   it is the last answer, else at the next timeout; (b) the NACK history read at every ACK's
   admission, one more row read per ACK on every carrier. Taken: (a). Cost if wrong: up to one ACK
   timeout between the last confirmation and `failed`.
7. **Whether a peer's `resync-required` is narrowed too.** Options: (a) no, the relay rejection
   stays whole; (b) yes. Taken: (a). Cost if wrong: one receiver past its repair window still ends
   everyone's receipt, as `relay-rejected`.
8. **A terminal NACK from a peer the receipt does not count.** Options: (a) it ends nothing while
   the receipt owes anyone; (b) it ends the whole receipt, as today. Taken: (a). Cost if wrong: a
   next hop that is no recipient refuses for good and the recipients behind it are retried to the
   budget's end.
9. **The public contract.** Options: (a) no public type changes now; (b) refused lists now, read
   from the history. Taken: (a). Cost if wrong: an application cannot list refused recipients
   until section 5.1 is ruled.
10. **The proofs per carrier.** Options: (a) unit and carrier-level tests cited by new carrier
    matrix rows; (b) new browser lane scenarios. Taken: (a). Cost if wrong: no browser-level cell
    shows a refusal among several recipients or a two-route receiver's budget.

## 7. Slices

1. Rule 1: the identity, then the charge by request number, test first; the `rtc` two-route proof.
2. Rule 2 from the NACK history: the refusal's commit, the timeout's retry and end, test first;
   the `rtc` and WS server proofs.

Then the documents, the matrix rows, the 1.0 plan's R10 entries, and this file's deletion.
