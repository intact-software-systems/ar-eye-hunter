# The parked control's two gaps, and why control replays lose their version fence (R1b)

Queue item 18 of `plans/active/alm-v1-production-readiness.md`. This is a design only. Nothing in it
is built until the maintainer rules on the questions in section 6, and until the pull requests that
change these files have merged (section 5).

The rulings this design follows, word for word:

- On 2026-11-28, for the parked incoming control (the `admit-control` row, inbound and outbound):
  "No exception; log both gaps (Recommended)".
- On 2026-11-29, after the second-path rulings: "Fix both in their own slice (Recommended)". A
  differing control is refused with a NACK instead of dropped, and permission is checked again on
  each replay. The design comes first. Any write outside AppInbox is asked separately, with an
  AppInbox option.
- On the evening of 2026-11-29: "Fold into the R1b slice (Recommended)". This slice also designs
  why control replays lose their version fence and queue behind claims. That is the leading
  candidate, not established, for `rtc/three-agent/relayed-unreceipted-gap-renewal` failing on a
  slow store (G2). No change is made to that cell's budgets.

"R1b" is the label of the exception-candidate review of 2026-11-28, not an R-item of the 1.0 plan.
Each finding is marked `[run]` when a test or probe was run, or `[read]` when it comes from reading
code. The pins are `it.fails` tests that assert the fixed behaviour beside an `it` that asserts
today's. The fix turns each `it.fails` into `it`.

## 1. The two gaps

### Gap 1: a differing control for the same slot is dropped, not refused

A control whose conditional commit loses is parked as `admit-control` work. This happens in
`retainPendingControl`, in
`packages/shared/alm/outbound/control/al-outbound-control-admission.ts#ALOutboundControlAdmission`
and in `packages/shared/alm/inbound/control/al-inbound-control-admission.ts#ALInboundControlAdmission`.
Both write the row through `ALWorkQueuePort.retainIfAbsent`. When the key is taken, that call
returns the row already there. Both callers ignore the returned row and answer `pending-control`.
A second control with the same identity but different content is therefore told it is parked.
Nothing of it is kept, and the replay later admits the first control. `[read]`

The slot keys differ. Outbound uses the sender, the message id and the type id
(`toALOutboundPendingControlId`). Inbound uses the sender and the message id only
(`toALInboundPendingControlId`). `[read]`

The store is not at fault. On memory, IndexedDB and PostgreSQL alike, `enqueueIfAbsent` writes
nothing for a taken key and returns the existing row. That is its contract, and the path's
requirement 5 asks for it. The defect is the caller ignoring the row it returns. The fix belongs in
the one store implementation the three backends share (requirement 8). `[read]`

Pins `[run]`:

| Pin                                                                                         | What it shows                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/tests/shared/alm/outbound/al-outbound-parked-control-gaps.test.ts`                | Outbound, memory. The second ACK is answered `pending-control`, and the parked row still holds the first.                                                                                                                                                                  |
| `packages/tests/shared/alm/inbound/al-inbound-parked-control-gaps.test.ts`                  | Inbound, memory. The same.                                                                                                                                                                                                                                                 |
| `packages/tests/shared-server/integration/postgres/al-outbound-parked-control-slot.test.ts` | Outbound over `PSqlAdmissionWorkBackend`: the same. At queue level, `PSqlQueueBox.enqueueIfAbsent` returns the first row and leaves it unchanged (a plain `it`, since this is the queue's correct contract). Run on local PostgreSQL with `RALLAR_POSTGRES_INTEGRATION=1`. |

### Gap 2: a replay trusts its first admission's permissions

The outbound row keeps its source, "so its replay trusts exactly what its first admission trusted".
The inbound row keeps only the control and its carrier. What a replay checks again, and what it
skips `[read]`:

- **Outbound.** `ALOutboundRepairAdmission.acceptControlMessage` checks `readRepairAuthority`
  before admitting: the sender's own hop, or the room's repair planner for a room send.
  `replayControlAdmission` calls `controlAdmission.replay` directly, so the replay never asks
  again. The replay does re-read the owner, the version fence and the recipient proof
  (`readALOutboundRecipientProof`), because `replay` calls `admit`. The repair send that follows is
  planned again against current authority (`al-outbound-repair-retransmission.ts`). What the stale
  trust commits is the NACK's history row and its repair-hint row.
- **Inbound.** The runtime's admit path calls `readALInboundMessageAuthorization` with the
  receiver's `readRelayedAckRejection` and `readRelayedRepairRequestRejection`. These read the
  current admitted audience. The lane's `replayControl` runs only the store admission.
  Parked data messages are authorized again on replay (`al-inbound-message-admission.ts`, the
  pending-admission authority and `readALInboundMessageAuthorization`); parked controls are not.
  On the WS server, a replayed ACK still reaches `ALReceiptRecord.count`, which validates against
  the current record. The inbound store's ACK history and its pending row are committed regardless.
- **The socket's own checks.** These are the live connection and the expiry of the scope proof, in
  `ws-queue-box-server-inbound-authority.ts` (`readScopedSocketOrigin`). They run once, before the
  runtime. No replay repeats them, and a replay may run on another instance.

A parked control is replayed until its row expires: `durableEffectTtlMs`, 30 minutes by default
(`DEFAULT_AL_EPHEMERAL_TTL_MS`). A revoked requester's control can therefore commit up to 30
minutes after the revocation. `[read]`

Pins `[run]`, in the same two memory files:

- Outbound. A room send's gap NACK passes the repair planner and loses its commit. The authority is
  revoked at that moment, and the runtime's batch replays it. Its `control-admission` outcomes read
  `pending-control`, then `committed`. The planner was asked once.
- Inbound, runtime level. A session's ACK for another origin passes `readRelayedAckRejection`. Its
  commit answers `conflict`, the check then refuses, and the work runs. The relay row's ACK history
  reads `['receiver']`, and the check was called once.

The socket checks are not pinned. A pin would need the WS server, and the fix leaves them as they
are (section 3.2).

## 2. The version-fence question

The probe is `packages/tests/shared/alm/outbound/al-outbound-control-fence-contention.test.ts`. It
runs a real outbound lane over `InMemoryAdmissionBackend`, slowed so that each read, list and write
costs N ms. One held, receipted message receives:

- gap NACKs from two requesters, numbered 1 to 4, on the renewal schedule halved;
- one ACK;
- the lane's own ack-timeouts, repair hints and repair sends.

It asserts counts, not wall-clock times. `[run]`

| ms/op | Direct admissions that lost | Lost to                                   | Replays / lost again | Lane claim time (control replays) | Worst arrival to commit | Worst park to first replay |
| ----: | --------------------------- | ----------------------------------------- | -------------------- | --------------------------------- | ----------------------: | -------------------------: |
|     0 | 0 of 9                      | none                                      | 0                    | 0.25 s                            |                   91 ms |                       none |
|     5 | 1 of 9                      | a direct NACK                             | 1 / 0                | 0.7 s                             |                  135 ms |                      39 ms |
|    20 | 3 to 7 of 9                 | repair hint, ack-timeout, replays, direct | 3 to 7 / 0           | 3.0 s (1.2 s)                     |                  0.57 s |                     0.19 s |
|    50 | 6 to 8 of 9                 | replayed NACKs, direct ACK, ack-timeout   | 7 to 8 / 0 to 1      | 4.7 s (3.3 s)                     |                   1.6 s |                     0.62 s |
|   100 | 6 of 9                      | direct NACK, direct ACK, replays          | 8 / 2                | 7.9 s (6.5 s)                     |                   7.7 s |                      2.6 s |
|   200 | 7 of 9                      | direct NACKs, direct ACKs, replays        | 7 / 0                | 15.4 s (11.3 s)                   |                  13.9 s |                      9.9 s |

At 100 ms one NACK went: direct, parked; expedited run 1, parked; run 2, committed. A CI run of the
cell (46283238791) shows the same pattern.

Why controls lose the fence:

1. **The fence is per message.** `writeMessageVersion` writes the message's `msg-version` row
   (`al-outbound-admission-mutations.ts`). Every control admission writes it, and so does every
   `commitBundles` about the message: dispatches and repair sends, ack-timeout windows, receipt
   ends, receipt admission, the first-hop wait and the message end. Any two commits about one
   message therefore conflict, whatever rows they touch. The probe found no lost fence without a
   version move behind it. `[read]`, `[run]`
2. **A replay does not keep a stale fence.** `replay` calls `admit`, which reads the owner and the
   version afresh. It loses because nothing orders it against the direct admissions arriving
   meanwhile. The direct path's `runStoreOperation` only registers the operation for shutdown, and
   the backend's write lock is the only ordering. The replay's window is its whole read phase,
   about eight store round trips one after another. At 50 and 100 ms, every replay that lost again
   lost to a direct gap NACK that committed inside that window. `[read]`, `[run]`
3. **A peer control makes one commit attempt per run.** A receipt makes up to three
   (`AL_OUTBOUND_COMMIT_ATTEMPTS`). Every lost direct attempt therefore becomes a parked row and a
   full replay in the lane. `[read]`

Why the replays queue:

4. **Expedited replays run newest first.** `ALWorkHandler.shiftClaim` puts each newly expedited row
   ahead of everything (`queued.unshift`), and so does `rerunsExpedited` for a rerun. A control
   parked later therefore runs ahead of one parked earlier, and ahead of that one's own rerun. At
   200 ms the replays ran newest first. At 100 ms, a NACK's second run waited from 1.66 s to 7.35 s
   behind six controls parked after it. A parked control waits behind the claim in flight and behind
   every control parked after it. It does not wait behind the rest of the batch's selection.
   `[read]`, `[run]`
5. **The sender's renewals.** A renewal is a `renew-gap` timer claim in the requester's own inbound
   lane. The NACK it writes is a `send-control` row that a later claim sends. Renewals therefore
   queue behind that lane's own deliveries, admissions and control sends. This is unmeasured.
   `[read]`

What this explains:

- On a slow store, the owner's lane spends 73 to 83 per cent of its claim time replaying controls
  that lost the per-message fence. The ledger's "busy 27.6 and 29.6 s of 30 s, mostly replaying"
  says the same. With nine controls, a parked NACK waits up to about 10 s. `[run]`
- The probe's worst wait for a request numbered 2 or more was 9.8 s. It did not reproduce a missed
  30 s wait. It does not model:
  - the requester's inbound lane;
  - the relay;
  - the unreceipted audience path;
  - the cell's second origin;
  - a slow queue (only the admission backend is slowed).
- The requesters' 2 to 7 s renewal queue is not measured.
- The candidate is supported, but not established as the cause of the cell's failure.

## 3. Design

### 3.1 Refuse a differing control with a NACK

In both `retainPendingControl`s, read the row that `retainIfAbsent` returns. The control is parked
only when the returned row's `admit-control` payload carries the same control (`jsonEquals` on the
message). Otherwise the admission answers `rejected` with the reason "another control holds this
control's identity", writes nothing more, and NACKs the control's sender. This mirrors
`retainALOutboundPendingAdmission`, which already refuses a differing captured admission. A repeat
with the same content stays `pending-control` and writes nothing.

- **The NACK.** It is about the control's own message id, addressed to the control's sender, and not
  retryable: no copy of that identity can ever be admitted. Which reason it carries is question 1.
- **What the sender reads.** A sender hands its controls to the carrier (`handoffControlMessages`
  in `ws-queue-box-client-service.ts` and `web-rtc-rx-streamer-service.ts`) and does not admit them
  into its outbound store. It therefore keeps no owner row for the NACK's message id, so on both
  carriers the NACK settles nothing at the sender: its control admission finds no owner and answers
  `not-handled`. That is a diagnostic, not a state change. `[read]`, not pinned; the build pins it. The
  refusal that matters is at the receiver: the second control is not answered `pending-control`, and
  the receiver's own `control-admission` diagnostic reads `rejected` with the reason. A well-behaved
  sender never reuses a control id (`newControlId`), so the refusal names a misbehaving or corrupted
  sender.
- **Where it is sent.** In a browser (RTC, or a WS client's own store) it goes back over the carrier
  the control came on, and no server database is involved. On the WS server the refusal is always
  inline, in the arrival's own call: a replay finds its own row and is never refused this way. The
  control's socket is therefore usually on this instance, and `WsQueueBoxServerControlDelivery`
  sends live, with no row written. Only when that socket is gone does the same call write a cluster
  `WS_OUTBOX` row through the outbound admission store's `enqueueIfAbsent`. That would be a new
  caller of a store's write. Question 2 ruled it out: the NACK is sent live only, and with no socket here it
  is dropped and counted in memory.

### 3.2 Check permission again on each replay

- **Outbound.** `ALOutboundRepairAdmission.replayControlAdmission` runs the same `readRepairAuthority`
  that `acceptControlMessage` runs, before `controlAdmission.replay`. A replay it refuses completes
  its row as `not-handled`, stated in the `control-admission` diagnostic with `admission:
  'expedited'` or `'replay'`, as a first admission's refusal is. The recipient proof is read again
  already. `ALOutboundPendingControl.source` keeps its meaning: who spoke, not what they may do.
- **Inbound.** The lane's `replayControl` runs the receiver's checks that read changing state before
  the store admission. These are `readRelayedAckRejection` for a session's ACK relayed for another
  origin, and `readRelayedRepairRequestRejection` for its NACK or repair. Both are already wired into
  the runtime that owns the lane (`toALInboundReceiver`). Their source is rebuilt from what the row
  holds. On the `ws` carrier the source is `ws-client` with the control's `senderId`; the socket
  path refused any other at first admission. The checks that read only the control (receipt only
  from the server, own word, addressed to this receiver) cannot change between attempts and are not
  repeated. A refused replay completes its row with the rejection in the inbound diagnostics. The
  hand-over to `onControlMessage` does not run.
- **The socket's checks** (a live connection, the scope proof's expiry) are not repeated. The parked
  row holds no proof. A replay may run on an instance that has never seen the socket. Question 3
  asks whether to bound this further.
- **Cost.**
  - Outbound: one `readRepairMessage` and, for a room send, one `planRepairMessage` per replay. These
    are reads before the transaction (requirement 2), as on first admission.
  - Inbound: one receiver read per replay of a relayed ACK or repair request. On the WS server this
    is the stored message's admitted audience, or the receipt record's relayed-ACK check.
  - Neither is measured. The build adds both to the probe of section 2 and records the per-replay
    cost at 0, 20 and 100 ms per operation.
- **The doctrine.** The path's ruled difference "One authorization per arrival … ends if a retry can
  outlive the call" (question 7) does not cover a parked control: its replay outlives the call. This
  design puts that end trigger into effect for the parked control alone. In-call attempts keep one
  authorization.

### 3.3 The fence: what the evidence supports

- **F1, oldest first.** `ALWorkHandler` keeps the expedited rows in the order they were parked. A
  rerun goes back to its own place, ahead of rows parked after it. This changes no row and widens no
  write. It removes the 5 to 10 s starvation of older parked controls in section 2. It does not
  reduce the conflicts.
- **F2, three in-call attempts for a peer control.** A peer control makes up to three attempts in
  one call, each with a fresh read, as a receipt does (`AL_OUTBOUND_COMMIT_ATTEMPTS`), and parks
  only after the third. It changes no rows. On the evidence it would keep most direct losses out of
  the lane (6 or 7 of 9 parked at 100 and 200 ms). The ruling on question 4 allows at most three
  tries in one call, but the path also says "A store keeps each of these only where it exists today
  and adds none", and F2 adds in-call retries where none exist today. Question 4 asks it.
- **Not recommended.**
  - F3, one commit per message for its parked controls: one read, one commit, one version move.
    It writes the same rows, but it is a new shape of commit through the store's `write`, and the
    lane's claim model changes with it.
  - F4, a per-control fence over per-requester history and repair-attempt rows. That is a new row
    family, a new write under "Writes outside AppInbox". Most losses in the probe were NACK against
    NACK or the ACK, which share one history row, so a per-kind fence alone helps little.

Whether F1 and F2 bring the cell inside its 30 s is not shown. The probe never missed it, and the
requesters' renewal queue is unmeasured. The acceptance is the lane rerun in section 5. If the cell
still fails there, its cause is still open, and the flake ledger says so.

## 4. The transport admission path

All three fixes stay on the path. Each meets its requirements as follows:

- **Requirement 1, read, compute, validate, write.** The slot comparison is a pure `validate` over
  the returned row and the candidate. The permission checks are reads before `compute`.
- **Requirement 2.** Every new read (the returned row, the repair authority, the receiver checks)
  runs outside the write transaction. F2's attempts each read again before their own transaction.
- **Requirements 3 and 4.** No new row is written through `write`. A lost attempt still rolls back
  as `ALAdmissionBackendConflictError`, and reaches the boundary as the typed `conflict` or
  `pending-control`.
- **Requirement 5.** The parked row stays one insert-if-absent. The fix reads what that insert
  returns and adds no write.
- **Requirement 6.** A returned row that does not decode fails closed with
  `ALAdmissionCorruptionError`, as every work decode does.
- **Requirement 7.** No lock is added. F1 changes the order of in-memory claims only.
- **Requirement 8.** Each fix sits in the one store implementation that serves memory, IndexedDB
  and PostgreSQL.

The ruled differences:

- **Question 8, insert-if-absent.** The parked control is excluded today because a key can carry
  different content. Once 3.1 refuses differing content, that key cannot, and the exclusion is
  lifted. The `admit-control` text in `docs/app-inbox-direct-write-registry.md` and the doctrine
  sentence in `convergent-service-writing.md` change in the same pull request.
- **Question 7.** As stated in 3.2.
- **Question 4.** F2, if ruled.

No new write, row family, caller or incoming path is proposed. The cluster `WS_OUTBOX` row was asked
in the rule's words with an AppInbox option (question 2), and the answer writes no row.

## 5. Files and validation

**Files the build changes:**

- Outbound:
  - `packages/shared/alm/outbound/control/al-outbound-control-admission.ts` (3.1, F2)
  - `packages/shared/alm/outbound/al-outbound-repair-admission.ts` (3.2)
  - `packages/shared/alm/outbound/README.md`
- Inbound:
  - `packages/shared/alm/inbound/control/al-inbound-control-admission.ts` (3.1, 3.2)
  - `packages/shared/alm/inbound/lane/al-inbound-store-lane.ts` and
    `packages/shared/alm/inbound/al-inbound-message-runtime.ts` (3.2, the receiver handed to the
    lane)
  - `packages/shared/alm/inbound/README.md`
- `packages/shared/alm/work/al-work-handler.ts` (F1).
- The NACK reason, if question 1 adds one: `packages/shared/al-contracts/al-control.ts` and its
  codec and validation.
- On the WS server: a live-only send of the NACK, with an in-memory count of the NACKs dropped for
  want of a socket, in `packages/shared/services/ws-queue-box-server/` (3.1, question 2).
- `docs/app-inbox-direct-write-registry.md` and
  `.agents/skills/rallar-code-writing/references/convergent-service-writing.md` (question 8's
  exclusion).
- The pins in section 1 turn from `it.fails` to `it`. The probe gains the per-replay cost and
  asserts F1's order.

**In flight on these files:**

- `packages/shared/alm/outbound/`: pull requests 997, 999 and 992.
- `alm/inbound/`: 994 and 997.
- The registry: 993, 990 and 997.

The build starts after they merge, or is rebased onto them.

**Validation:**

- The pins and the probe.
- The outbound and inbound control-admission suites.
- `packages/tests/shared/alm/transport-admission-path/`, the path's contract on memory and on
  PostgreSQL.
- `npm run check:direct-writes`.
- The PostgreSQL integration suite.
- `test:api-v1:black-box:postgres:medium-scale`, since this is a mutation path.

**The lane cell to rerun:**

- `rtc/three-agent/relayed-unreceipted-gap-renewal`, and `relayed-gap-renewal` with it, in the
  full-scope ALM observation (`alm-conformance-observation.yml`), dispatched on the branch.
- Read the job conclusions, not the run's.
- Do it at least three times, plus the re-plan exposure job `alm-replan-exposure`.
- Compare against the baseline of 14 `main` runs: `admit-control` p50 and p90, claims run twice,
  and the longest durable batch.
- The cell's budgets are not changed.

## 6. Questions for the maintainer

Asked one at a time, recommended option first, on 2026-11-29. Each answer is recorded here word for word.
All four are ruled; the build waits for the pull requests named in section 5.

1. **The differing control's NACK reason.**
   - (Recommended) A new reason, `identity-conflict`, not retryable. `duplicate` would tell the
     sender its content was taken, which is false.
   - `duplicate`.
   - `held-by-other`.

   Answer, 2026-11-29: "identity-conflict (Recommended)".
2. **The NACK when the sender's socket is not on this instance.**
   - (Recommended) Live delivery only. With no socket here the NACK is dropped and counted, and no
     row is written.
   - The cluster outbox, as the advisory NACK does. This writes outside AppInbox: a `WS_OUTBOX` row
     through the outbound admission store, a new caller. What AppInbox would cost instead: not
     measured.
   - Through AppInbox.

   Asked on 2026-11-29 in the rule's words, as below.

   The question: "R1b, question 2 of 4. On the WS server the identity-conflict NACK is sent in the
   arrival's own call. When the control's socket is on this instance it is a live send, with no row
   written. When that socket is gone, the existing control delivery would write a cluster WS_OUTBOX
   row through the outbound admission store's enqueueIfAbsent. That row is a new caller of the
   store's write. This writes outside AppInbox: it departs from 'AppInbox is mandatory for every
   incoming database mutation'. Rows written: one WS_OUTBOX row for the NACK, on the
   identity-conflict refusal path of the inbound and outbound control admission, only on a cluster
   and only when the sender's socket is not here. What AppInbox would cost instead: not measured.
   What should the NACK do when the sender's socket is not on this instance?"

   The options, word for word:

   - "Live only, no row (Recommended)": "Send the NACK live when the socket is here. Otherwise drop
     it and count it in memory. No row is written, and nothing new leaves AppInbox. The sender
     cannot act on the NACK anyway, since it keeps no row for its control."
   - "Cluster outbox (writes outside AppInbox)": "Send it as the advisory NACK does: when the socket
     is not here, write a WS_OUTBOX row through the outbound admission store. This is a new direct
     write on the transport admission path, recorded in the registry."
   - "Through AppInbox": "When the socket is not here, hand the NACK to AppInbox as a command whose
     transaction writes the WS_OUTBOX row. This adds an AppInbox command for this NACK; its cost is
     not measured."

   Answer, 2026-11-29: "Live only, no row (Recommended)". The fix writes no row for this NACK, and
   no write outside AppInbox is added.
3. **The socket's checks on replay.**
   - (Recommended) Leave them to the first admission. The receiver's audience checks run on each
     replay, so a requester who leaves the room or loses the grant is refused. A session that only
     logged out keeps its parked controls for up to the row's 30 minutes.
   - Keep the scope proof's expiry in the parked row and refuse a replay after it. This widens the
     inbound store's direct write by one field.
   - Also refuse a replay whose sender has no live connection on any instance.

   Answer, 2026-11-29: "Audience checks only (Recommended)". The socket's checks stay with the first
   admission; each replay runs the repair authority (outbound) and the receiver's audience checks
   (inbound). No row changes.
4. **The fence.**
   - (Recommended) F1 and F2.
   - F1 only.
   - F1, F2 and F3.

   Answer, 2026-11-29: "F1 and F2 (Recommended)". The lane cell is rerun after the build, as in section 5.

## 7. Built

The rulings above are unchanged. Each fix, with its commit on this branch:

- **3.1, the differing control (007f16d8f).** Both `retainPendingControl`s read the row `retainIfAbsent` returns. A
  repeat stays `pending-control` and writes nothing; other content is `rejected` with `senderNack:
  'identity-conflict'`, and a row that does not decode fails closed. `ALNackReason` gains `identity-conflict`. The
  inbound runtime sends the NACK for its own refusal and for the outbound owner's, which now comes back through
  `onControlMessage`. On the WS server the NACK goes live only; without a socket it is dropped and counted as
  `almInbound.losses.droppedIdentityConflictNacks`, on the same in-memory counter as `lostParks`. Read differently
  from section 3.1: the sender's outbound owner answers the NACK `rejected` ("no retained outbound message
  obligation"), not `not-handled`. It still settles and writes nothing.
- **3.2, permission on each replay (eb8c049ad).** Outbound: one `admitControl` runs `readRepairAuthority` for an
  arrival and for each replay; `ALOutboundControlAdmission.replay` is gone. Inbound: the lane's `replayControl`
  runs `readALInboundControlReplayRejection` first, with the receiver the runtime builds once and hands each lane.
  The parked row holds no scope, so a relayed ACK is judged in the scope its acknowledged message was admitted in,
  read from that message's provenance row: one more read per replay of a relayed ACK.
- **F1, oldest first (42f8a401d).** The batch keeps its expedited claims in the order they were named, ahead of
  its selection; a rerun keeps its own place. The probe asserts the order.
- **F2, three in-call attempts (3f10f67cf).** `admit` makes up to `AL_OUTBOUND_COMMIT_ATTEMPTS` attempts. The
  recipient proof is read once per call, and the repair authority once per call by its caller. The
  `control-admission` diagnostic keeps its `admission` and `run`. It gains no attempt count, because its type lives
  in `al-outbound-message-runtime.ts`, which another pull request owns.
- **Docs.** The registry's `admit-control` text, the doctrine's insert-if-absent and one-authorization differences,
  both ALM READMEs, the WS server README and the operations runbook, in the commit that adds this section.
- **Review fixes.**
  - A repeat is compared without its per-copy transport fields (`toALMessageWithoutTransport`: forwarding,
    constraints, diagnostics), so a relayed or outboxed copy of the parked control waits instead of being refused
    (2842dae2e).
  - The NACK is best-effort: a hand-off its carrier refuses is logged and counted in `droppedIdentityConflictNacks`,
    and the admission keeps its decided result (9db85a986).
  - The NACK is also sent when the outbound owner refuses a lane replay (53b9aeba5) or the WS server's headless ACK
    (41327c66e) as an identity conflict.
  - An outside-audience NACK the WS server's owner refuses counts nothing in the receipt record, which removes a write
    (e92cdb927).
  - Style (ecb359f6c).

The probe of section 2 after F1 and F2, one run each, on a machine whose load average stood between 17 and 50
`[run]`. "Lost attempts" counts lost fence checks, now up to three per arrival; "parked" counts arrivals whose every
attempt lost. The replay cost includes the replay's repair-authority read.

| ms/op | Lost attempts | Parked | Replays / lost again | Lane claim time (control replays) | Mean replay claim | Worst arrival to commit | Worst park to first replay |
| ----: | ------------- | -----: | -------------------- | --------------------------------- | ----------------: | ----------------------: | -------------------------: |
|     0 | 0 of 9        | 0 of 9 | 0                    | 0.15 s                            |                 - |                   17 ms |                       none |
|    20 | 10 of 17      | 2 of 9 | 2 / 0                | 2.6 s (0.4 s)                     |            0.20 s |                  0.84 s |                     0.10 s |
|   100 | 15 of 20      | 4 of 9 | 6 / 2                | 9.8 s (6.4 s)                     |             1.6 s |                   7.1 s |                      2.9 s |
|   200 | 17 of 22      | 4 of 9 | 6 / 2                | 19.6 s (12.9 s)                   |             3.2 s |                  15.1 s |                      7.2 s |

F2 cut the parked controls at 100 and 200 ms (6 and 7 of 9 before), and F1 puts the replays in park order. The
worst waits did not fall: a replay can now make three attempts, and at 100 ms a replay's claim cost 1.6 s, about 16
store operations. Whether this brings the lane cell inside its 30 s is still the lane rerun of section 5.
