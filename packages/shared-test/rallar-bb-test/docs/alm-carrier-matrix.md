# ALM Carrier Matrix

Some ALM capabilities come to a different end on each carrier on purpose: the same send can be
delivered over one carrier, refused over another, and handed to WS under the fallback strategy. The
carrier matrix is the one place that says, for each such capability and each carrier, what a send
comes to and what proves it. It lives in
[`conformance/alm/carrier-matrix/alm-carrier-matrix.ts`](../conformance/alm/carrier-matrix/alm-carrier-matrix.ts)
as `ALM_CARRIER_MATRIX`. Read the cells there: this page explains how to read and change them, and
does not repeat them.

A capability is one row: a `statement` and one cell for each of `ws`, `rtc` and
`rtc-with-ws-fallback`. A cell is `stated`, with one outcome and at least one proof, or
`not-applicable`, with the reason the capability means nothing on that carrier.

## Outcomes

| Outcome        | What happened to the send                                                                     |
| -------------- | --------------------------------------------------------------------------------------------- |
| `delivered`    | It reached its audience.                                                                      |
| `refused`      | Someone said no. `by` names who, below.                                                       |
| `handed-to-ws` | The fallback strategy left RTC and sent it over WS. `at` names where, below.                  |
| `undelivered`  | It reached no recipient, and its handle ended on the `failure` the cell names, not a refusal. |

Who refuses (`by`):

- `call`: the send call throws a validation issue, at `path` with `code`. No handle exists. A reply
  wait's refusal is its call's resolved value instead: the request has a handle, whose `awaitReply`
  never throws and resolves `unanswerable` with that issue.
- `origin`: the sender's page ends the handle `rejected` before any carrier attempt.
- `trusted-server`: the WS server refuses the send at its own admission and answers the sender with a
  NACK.
- `peer`: an RTC peer refuses the send at its own admission and answers the hop that sent it with a
  NACK.
- `receiver`: the page a frame or a receipt reaches refuses its proof (`of` names which, `code`
  why). It delivers nothing and answers nothing. A frame the page's room admission refuses keeps the
  room's refusal instead.

`refused` by the `trusted-server` or a `peer` says who refused and why. What the sender's page then
states is decided by two conditions:

- **Is the NACK from a peer the send owes?** The origin admits a peer's NACK only from a unicast's
  addressee, a peer its receipt expects, a session a server admitted the send to, or a hop its
  carrier sends every frame through. A NACK from any other peer is refused and the origin states
  nothing: a room send that asked no receipt owes no peer an answer. The trusted server's rejection
  needs no such check.
- **Does the send hold a receipt row?** The origin states an admitted NACK as a rejection by that
  relay. But a `membership-fenced` NACK, and the trusted server's `unauthorized` or `no-leader`, is a
  rejection only while the send has no receipt row. With one, an admitted `membership-fenced` or
  `unauthorized` NACK ends its sender's part of the send's receipt instead. The receipt ends
  `receipt-exhausted`, cause `hop-refused`, at the commit that leaves it owing nobody but peers that
  refused, and names every refusal.

Where a send is handed to WS (`at`):

- `routing`: the browser sends over WS at once. One WS attempt, and no hand-over evidence.
- `admission`: RTC refuses the send or finds no route for it, and WS follows. The RTC leg's verdict
  is the evidence.
- `after-admission`: RTC had admitted the message, and the hand-over moved it to WS for `reason`.

## Proofs

- `lane-cell`: a scenario of the conformance catalogue, by its `scenarioKey`. It runs over that
  carrier in the lane's `full` scope and asserts the outcome there. When the scenario shows only a
  part of the outcome, its `because` names that part and what the run leaves open, and another proof
  of the cell covers the rest.
- `unit-test`: a test file, a part of one test's title, and a sentence on what that test pins. Use it
  for an outcome the lane cannot stage or witness, or beside a lane cell for what only a unit test
  reads, such as both carriers' admission ports. A call the product refuses with a validation issue
  can be witnessed in the lane by a send that observes `call-refused`, when a recipe can state the
  send: `server-peer-unicast` is witnessed so, and `all-broadcast` is not, because no recipe names
  scope `all`. A reply wait's refusal is its call's resolved value, which no send observes.
- `documented-limit`: a document and the phrase in it that states the limit. Use it for a property
  no test can show, such as what a relay is able to read.
- `unproven`: nothing proves this part of the outcome yet. `closedBy` names what will.

A cell may list several proofs. An `unproven` proof beside others says which part is still open.
Since #1173 no cell holds one, and the test's `UNPROVEN_CELLS` is empty.

Over `rtc-with-ws-fallback`, the lane cells `ordering-gap-repair` and `fenced-catch-up` prove order
across either path, not which carrier delivered (T1 slice 5). In
`ordering-gap-repair` the track stays on RTC only while the release comes before the held frame's
third `not-ready` attempt, about 100 ms after the send (D56); a forced hand-over's WS copy states
the origin's record, so the server delivers it at once and the receiver releases seq 3 behind it
all the same. The cell asserts the receiver's order and its release on either path, and not which
carrier delivered seq 2, which no lane hold can pin; one probe run observed the RTC path but failed
at its own probe assertion, so that path is observed, not proven by a green run. In
`fenced-catch-up` the receiver refuses the floored copy `not-yet-in-sync` and the send is
delivered once after the move, on whichever carrier; the sender asserts no handle state over the
strategy, as over `rtc`, since a receipt whose frozen recipient left would run out and hand over as
`receipt-exhausted`, an end no cell observes.

Over `ws`, `ordering-gap-repair` and `server-ordered-gap-repair` prove the two directions of
`ordered-gap-repair`: in the first the server asks the page that sent, in the second a page asks the
server for an event the server sent.

## How the catalogue reads the matrix

- **Carriers.** A scenario that a cell names as a lane proof states no carriers of its own. Its
  definition writes `carriers: resolveAlmCarrierMatrixCellCarriers('<scenarioKey>')`, which returns
  each carrier whose cell names it. A scenario that needs a world broadcast to leave the sender's
  page takes `resolveAlmWorldSendCarriers()`. The hosted manifests are built from the same catalogue,
  and their withheld list reads `<definition>.carriers`, so they follow the matrix too.
- **Verdict facts.** `toAlmCarrierOutcomeFacts(outcome)` turns an outcome into the facts the
  sender's handle must hold. It takes the three outcomes whose evidence is on that handle: refused by
  the `origin`, and handed to WS at `routing` or `after-admission`. For any other outcome the scenario
  asserts its own evidence, and reads its cell where the carriers differ, as `ordering-resync` reads
  who refuses its gapped send. `toAlmCallRefusalFacts(refusal)` turns a refusal by the `call` into
  the facts the refusal a witnessed send returns must hold: one issue, at the cell's path, with its
  code.

## What keeps the matrix honest

The second check runs in the lane. The others, and the tests of the second's validator, run in
`packages/tests/shared-test/alm-carrier-matrix.test.ts`.

1. **Agreement with the catalogue.** `validateAlmCarrierMatrix` reports a lane cell the catalogue
   does not run over the carrier that names it, a lane cell outside the `full` scope, and a named
   scenario the catalogue runs over a carrier where no capability names it.
2. **The lane's own plan.** The lane's `lane plan over <carrier>` test asserts
   `validateAlmCarrierMatrixPlan`: a `full` run must plan every lane cell the matrix names over its
   carrier. A `smoke` run, and a run narrowed by `RALLAR_BLACK_BOX_ALM_ONLY` or
   `RALLAR_BLACK_BOX_ALM_SKIP`, is not judged.
3. **Outcomes written twice.** The test holds a second table of every outcome, written by hand from
   the product code. A cell that changes in one place only fails.
4. **Test names.** Every `unit-test` proof's `testName` must appear in its `testFile`.
5. **Document phrases.** Every `documented-limit` proof's `limit` must appear in its `document`.
6. **The unproven list.** The test pins every `unproven` proof by capability, carrier and `closedBy`.
   Nobody adds or removes one without changing that list.
7. **The partial lane cells.** The test pins every `lane-cell` proof that carries a `because`, by
   capability, carrier, scenario and sentence. Nobody narrows what a lane cell is said to show
   without changing that list.

## The publication addendum's requirements

Section 8 of `playground/alm/alm-publication-qos-addendum.md` lists 16 requirements, each with the
evidence it needs. The maintainer ruled on 2026-12-09 that each is marked once, here ("Mark the 17
rows once (Recommended)"; the question counted 17, and the section holds 16): **met**, with the test or lane cell that proves it; **preview**, with its
entry under the limits page's [Preview capabilities](../../../../docs/rallar-alm-limits.md#preview-capabilities);
or **not offered in 1.0**, with the reason. A row marked preview may already have evidence; it is
promoted with its capability, not here.

| Requirement                                                         | Mark               | Evidence, limits entry or reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cadence and drain are independent of host publication rate and N    | met                | Cells `paced-latest`, `paced-newest-n` and `paced-fairness`; [`al-outbound-publication-stage.test.ts`](../../../tests/shared/alm/outbound/publication/al-outbound-publication-stage.test.ts), "keeps two lanes with different cadences on independent opportunities" and "counts the boundaries a lane missed when its opportunity runs late, and sends one window".                                                                                                                                                                                                                                                                            |
| N=1 conflates; N>1 retains exactly the recent bound                 | met                | Cells `paced-latest` (one value kept per stream) and `paced-newest-n` (three kept, the oldest displaced without an attempt); the stage test "admits only the newest of the values staged within one cadence and supersedes the rest".                                                                                                                                                                                                                                                                                                                                                                                                           |
| Byte overflow, aggregate exhaustion, and hot-key load stay bounded  | met                | Cells `paced-capacity` (limit `staged-values`) and `paced-fairness`; the stage tests "refuses a value heavier than the drain budget without settling or staging it", "refuses a value past the staged-values limit across its lanes, settling and staging nothing for it" and "serves the streams of a lane in turn when its drain takes one value per opportunity".                                                                                                                                                                                                                                                                            |
| Receive-policy mismatch and slow consumers do not alter other feeds | not offered in 1.0 | No receive policy exists: a receiver cannot state or negotiate the QoS it accepts, so there is nothing to mismatch or refuse. 1.0 offers no slow-consumer contract, and nothing measures how one feed's slow consumer affects another.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Scope, resource, audience, and sender isolate stream keys           | met                | [`to-al-publication-stream-key.test.ts`](../../../tests/shared/al-contracts/publication/to-al-publication-stream-key.test.ts); cells `paced-isolation-resources` and `paced-isolation-lists`.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Expiry, cancellation, and reconfiguration cannot revive values      | met                | Cells `paced-expiry` and `paced-cancel`; the stage tests "settles a value whose deadline passed before its opportunity expired and never submits it", "settles every staged value skipped on dispose and leaves the engine" and "supersedes the oldest values of each stream by its newest when a send shrinks the lane's retention".                                                                                                                                                                                                                                                                                                           |
| Commands and durability guarantees survive pacing introduction      | met                | [`browser-typed-message-channels.test.ts`](../../../tests/shared-web/messages/browser-typed-message-channels.test.ts), "refuses a live send that asks for reliability, a receipt, ordering, a claim or storage, or names no resource"; [`resolve-al-channel-send-defaults.test.ts`](../../../tests/shared/al-contracts/resolve-al-channel-send-defaults.test.ts); matrix row and cell `live-publication-on-outbox-topic`.                                                                                                                                                                                                                       |
| Permission mutation is atomic and convergent                        | preview            | "Granted topics and subscriptions have no consumer in a game and no hosted evidence." Evidence so far: [`group-publication-grant-convergence.test.ts`](../../../tests/shared-server/rallar-system/group-state/inbox/group-publication-grant-convergence.test.ts).                                                                                                                                                                                                                                                                                                                                                                               |
| Only eligible subscribed sessions receive a publication             | preview            | "Granted topics and subscriptions have no consumer in a game and no hosted evidence." Evidence so far: cells `subscription-delivery`, `granted-rtc-delivered` and `granted-rtc-not-subscribed`.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Cleanup and reconnect do not cancel or revive another subscription  | preview            | "Under a granted topic, an unsubscribe followed by a subscribe on the same connection [...] counts as one subscription." Evidence so far: cells `subscription-token-count` and `subscription-successor`.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Revocation and receipts preserve truthful outcomes                  | preview            | "A page reads that its topic grant was revoked only at its next subscription renewal, up to 20 s later [...]." Evidence so far: cells `granted-rtc-revoked-publisher` and `subscription-revoke-disconnected`.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| No alternative publication path bypasses grants                     | preview            | "Granted topics and subscriptions have no consumer in a game and no hosted evidence." Evidence so far: matrix rows `revoked-publish-known-to-sender`, `revoked-publish-unknown-to-sender` (over `rtc-with-ws-fallback`, the browser test in [`browser-granted-channel.test.ts`](../../../tests/shared-web/messages/browser-granted-channel.test.ts) that hands the send to WS, where the server's `no-publish-grant` ends it) and `granted-topic-send-without-grant-row`.                                                                                                                                                                       |
| RTC distinguishes origin, recipient, and relay                      | met                | Matrix rows `frame-with-forged-sender` and `frame-without-proof`, with cells `room-rtc-forged-sender` and `room-rtc-missing-proof` on an ordinary room send; [`rtc-relay-publication-proof.test.ts`](../../../tests/shared/multicast/rtc-relay-publication-proof.test.ts), "delivers and forwards a members-topic frame its origin signed, reading no grant and no token of the relay"; the confidentiality mode is matrix row `relay-payload-confidentiality`: relays read the payload. A relay that holds no `subscribe` forwarding a frame it may not deliver, and signed receipts through relays, belong to granted topics and are preview. |
| Ordered entry and exclusions do not leak or invent history          | preview            | "Ordered subscription entry: no consumer and no hosted evidence." Evidence so far: cells `subscription-ordered-entry`, `subscription-ordered-omission`, `subscription-ordered-reconnect` and `server-ordered-entry`.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Browser controls expose the actual chosen role and QoS              | not offered in 1.0 | Rallar ships no subscribe, role-management or publication controls; no app calls `rooms.grantTopic` or `rooms.revokeTopic`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Native attachment preserves protocol and has a measured envelope    | not offered in 1.0 | No native attachment (the addendum's RallarActor sidecar) is built: 1.0 runs ALM in a browser page and on a Rallar server only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## Add a capability

1. Read the product code and decide what the send comes to on each carrier. Do not copy a plan or a
   document: where they disagree with the code, the matrix follows the code.
2. Add the row to `ALM_CARRIER_MATRIX`: its `statement` and its three cells. If an outcome needs a
   word the vocabulary lacks, add it to `AlmCarrierOutcome`, and only then.
3. Give each stated cell its proofs. Name what exists today, and add an `unproven` proof for each
   part nothing shows yet.
4. Write the same outcomes, by hand, into the test's `EXPECTED_OUTCOMES`, each `unproven` proof
   into `UNPROVEN_CELLS`, and each lane cell that carries a `because` into `PARTIAL_LANE_CELLS`.
5. For each scenario a cell newly names, make its definition take
   `resolveAlmCarrierMatrixCellCarriers('<scenarioKey>')`, delete the carriers it stated, and add it
   to the test's `EXPECTED_CELL_CARRIERS`. The scenario must carry the `full` tag.
6. Run `npx vitest run packages/tests/shared-test/alm-carrier-matrix.test.ts` and
   `npx tsx apps/rallar-black-box/scripts/write-hetzner-distributed-manifests.ts --check`. A scenario
   that now runs over another carrier can change a hosted manifest unless
   `HETZNER_WITHHELD_ALM_SCENARIOS` withholds it.

## Close an unproven cell

1. Build what `closedBy` names, test first: an assertion in a lane scenario, a scenario over one more
   carrier, or a unit test.
2. In the cell, replace the `unproven` proof with the proof that now holds. If a proof the cell
   already lists now covers that part, as when its lane scenario gains the assertion, just remove the
   `unproven` proof. Reread the row's `statement` and each `because`, and correct any that is no
   longer exact.
3. Remove the entry from `UNPROVEN_CELLS`. The list shrinks by exactly the proofs you closed.
4. If a scenario now runs over one more carrier, update `EXPECTED_CELL_CARRIERS` and run the manifest
   check of step 6 above.
5. Run the cell in the lane, over the carrier you closed. For `ordering-resync` over `ws`:

   ```sh
   RALLAR_BLACK_BOX_ALM_SCOPE=full RALLAR_BLACK_BOX_ALM_CARRIERS=ws \
     RALLAR_BLACK_BOX_ALM_FAMILIES=two-agent RALLAR_BLACK_BOX_ALM_ONLY=ordering-resync \
     npm run test:rallar:full-stack:memory:alm
   ```

   [`docs/environment-variables.md`](../../../../docs/environment-variables.md) describes these
   variables. The lane's two scripts start the API with an RTT re-plan age of 120 s
   (`RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS=120000`) unless the caller sets it, and open the
   page's production build (`RALLAR_BLACK_BOX_PAGE_BUILD=production`, D1196). The
   memory API has no live publication, so a `full` cell that expects the WS server's live resend
   (`missing-recipient-retry` over `ws`) fails there; run it with
   `test:rallar:full-stack:postgres:alm`.
