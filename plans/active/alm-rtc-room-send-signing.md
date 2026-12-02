# Sign every ordinary RTC room send (S1, S2)

Queue item 5 of `plans/active/alm-v1-production-readiness.md`. Decision 3, ruled 2026-11-27: every ordinary RTC
room send is signed for 1.0, in a slice of its own, with a phone timing. This file is the design and its desktop
measurement. The questions in section 9 are ruled (section 12). Nothing is built before #992, which changes
`rtc-signed-publication-carrier.ts`, has merged.

Read on `main` at `ba2b97d`, and the plan's newest reading in #993 at `57602f1`. Measured on that commit.

## 1. The defect

Since D758 an RTC frame must carry its origin's publisher proof when its topic is granted, or when it is a room send
that asks a `receiver` or `leader` receipt (`isRtcPublisherProofRequired`,
`packages/shared/multicast/publication/is-rtc-publisher-proof-required.ts`). Every other room send, `ack: none`,
`hop` and `subtree`, is unsigned. Its sender is named only by `id.senderId`, which the frame states and nobody checks
past the first hop: a copy whose channel peer is not its sender is judged only as a relayed copy, so any layout
neighbour may hand on a frame under any member's id (`resolveRtcRoomEdgeDenial`,
`packages/shared/multicast/room-authority/resolve-rtc-room-edge-denial.ts:62`). D759 states three costs:

1. **S1.** A member hands an application content under another session's id.
2. **S2.** A forged copy that takes an ordered send's sequence is admitted first; the origin's own signed copy is then
   dropped `ordering-rejected`, every retry and the WS copy meet the same drop, and the origin reads
   `receipt-exhausted`. A member can fail another member's ordered receipted send.
3. A relay that admitted a forged copy forwards nothing of the origin's under the same id (D759 limit 3).

What is already authenticated, and stays as it is:

- **A room unicast** travels only over its origin's own channel; a receiver refuses one whose `id.senderId` is not
  the channel peer (`read-al-inbound-message-authorization.ts:58`), and relays never forward one
  (`web-rtc-overlay-multicast-manager.ts:598`).
- **Receipts and repair requests** (`al.control.*`) carry their own signed receipt proofs (S8-i, D728).
- **WS**: the authenticated socket names its sender.

## 2. The classification change

One predicate. A frame must carry its origin's proof when its topic is granted, or when it is a room send: a room
multicast, or a broadcast naming its room. The receipt it asks no longer matters.

```ts
export function isRtcPublisherProofRequired(input: IsRtcPublisherProofRequiredInput): boolean {
    return input.topicGranted || isRtcRoomSend(input.message);
}
```

The wire shape does not change: `proof` is already an envelope field and the signing input already covers every
field it needs (`AL_PUBLICATION_PROOF_FIELD_CLASSES`). What changes is which frames carry it.

What a room send is today, from the browser's send paths (`browser-rallar-message-sender.ts:672-748`):

| Send                                                 | Shape on RTC                          | Signed today         | After          |
| ---------------------------------------------------- | ------------------------------------- | -------------------- | -------------- |
| `messages.room<T>()` command or notification         | frozen multicast, `receiver`/`leader` | yes                  | yes            |
| `messages.room<T>()` `live`, lane sends, `ack: none` | frozen multicast                      | no                   | yes            |
| a send asking `hop` or `subtree`                     | frozen multicast                      | no                   | yes            |
| a listed or principal room broadcast                 | frozen at the origin into a multicast | if receipted         | yes            |
| a room broadcast naming only its exclusions          | unfrozen broadcast                    | refused if receipted | section 3 (Q1) |
| a granted publication                                | frozen multicast                      | yes                  | yes            |
| a room unicast                                       | the origin's channel only             | no                   | no, unchanged  |
| a receipt or repair control                          | its own receipt proof                 | yes                  | unchanged      |

Every RTC room send the products make today is of the rows above. The games' frequent traffic, Relic motion at
30 Hz and AR Eye pose at 20 Hz, is raw data-channel JSON on the `realtime` lane, not ALM, and is outside this work
(`apps/relic-hunters-v1/src/game/scene/motionTuning.ts:8`,
`apps/ar-eye-hunter-v1/src/game/arena-runtime/state/use-arena-presence-actions.ts:53`). The ALM sends that become
signed are the director's snapshots (at most 1 a second in AR Eye) and events, Relic's RTC snapshot repair (every
2 s), CRDT live updates, and the lane's `live` and unreceipted cells.

## 3. The one shape that cannot be signed as it is

A room broadcast that names only its exclusions is never frozen: it travels as a broadcast and each hop computes its
own audience. The admission binds a proof to a frozen audience and its `snapshotVersion`
(`compute-rtc-publication-admission.ts:79`), so such a frame can never be admitted signed. Today a receipted one is
refused `unsupported` at its origin (`resolveRtcReceiptedRoomShapeRefusal`), and WS takes it under
`rtc-with-ws-fallback`. Under the new predicate every one of them would be refused, the unreceipted ones too.

Recommended: the origin freezes it, as it already freezes a listed or principal broadcast
(`toRtcOriginFrozenMessage`): the room's authorized sessions at the first plan that has a snapshot, less the
exclusions, carried as a room multicast. RTC then carries every room send as a frozen multicast, and
`resolveRtcReceiptedRoomShapeRefusal` and its callers are deleted. The cost is the freeze's: a session that joins after
the freeze is not reached, as for every other room send since R-S2c, and an audience over 256 is refused
`unsupported`, which WS takes under the fallback. Question 1.

## 4. The origin

Unchanged in its rules, widened in what it applies them to (`RtcSignedPublicationCarrier.signAdmitted`):

- It signs once, at the dispatch that first holds the frozen audience and the room snapshot that names its key. A
  stored send's retries, its repairs and a relay's forward reuse that proof.
- A send held without a room snapshot stays held, as today.
- An origin whose snapshot does not yet name its key, and a page without WebCrypto, are refused `unsupported`:
  `rtc-with-ws-fallback` hands the send to WS, `rtc` alone answers `rejected`. For an `ack: none` send this is new: it
  used to go out unsigned. The window is the time from a session's connect to the snapshot that names its key, one
  presence delta.
- A page without WebCrypto is a page outside a secure context (plain `http` on a LAN address). Such a page already
  needs WS for every receipted room send; after this change it needs WS for every room send, and it can no longer
  receive any RTC room send, since it cannot verify one. A stated limit; the product's deployments are `https`.

## 5. Each receiver, each carrier

The receiver's rules are the ones a signed receipted send meets today (`computeRtcPublicationAdmission`), applied to
every room send. Each hop verifies before it plans, delivers or forwards.

| Copy that arrives over RTC                                   | Today, `ack: none` | After                                                                     |
| ------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------------- |
| signed, verifies under the key the receiver's snapshot names | not signed         | delivered and forwarded as its room plan says                             |
| unsigned (a forger's, or an older build's)                   | delivered          | refused `missing-proof`, `unauthorized`: no delivery, no NACK, no forward |
| signed by another member's key under the origin's id         | delivered          | refused `invalid-signature`, same                                         |
| altered after signing                                        | delivered          | refused `invalid-signature`, same                                         |
| the sender's key not in the receiver's snapshot              | delivered          | `not-yet-in-sync`: one scoped room refresh, then dropped                  |
| the receiver's snapshot older than the frame's freeze        | delivered          | `authority-ahead`, `not-yet-in-sync` (question 2)                         |
| a repeat copy of a verified send (repair, retry)             | dedup              | verdict cache hit, then dedup as today                                    |

**`rtc`.** The table is the whole answer. A refused copy is answered nothing, so an `ack: none` send that a receiver
refuses is lost to it, as a dropped frame is; a receipted send runs out its receipt as today.

**`rtc-with-ws-fallback`.** The receivers do the same; the strategy changes only the origin. A send its RTC leg
refuses before it is sent (no key yet, no WebCrypto, an audience over 256) goes to WS. A receipted send whose RTC
receipt runs out goes to WS as today, and the WS copy is delivered at a receiver that refused the RTC copy, since a
refused copy is planned as a drop and admits no message under its id. Since a forged copy can no longer be admitted first, the WS copy of a receipted send
no longer needs the readmission D757 added for it: question 3.

**`ws`.** Unchanged: the socket names the sender.

## 6. The relay

A relay is a receiver that forwards: it verifies each copy before it forwards it, forwards only a copy that verified,
and keeps the proof on what it forwards. That is D758's rule, now for every room send. S4's declined relay-side
verification (S8ii-R1) is about receipt statements, not data frames, and is unchanged. What signing every send gives the
relay: it can no longer be made to store a forged copy under the origin's id, so D759 limit 3 closes, and a relay's
repair copies of an `ack: none` send (D728 ruling 17) carry the origin's proof as stored.

The cost to a relay is one verify per copy it forwards; its own delivery of that copy reads the same object's verdict
(`RtcPublicationProofVerifier`'s per-object record), so a relay that also delivers pays once.

## 7. The cost, measured on this desktop

Harness: `scripts/rtc-signing-cost/` (section 8). It signs and verifies through the production code,
`signALPublicationProof` and `RtcPublicationProofVerifier`, 1,000 sends a case, each a frozen room multicast with
`ack: none` and an ordering key, timed in sequential batches of 25. Apple M2 Max, 12 cores, under the load of other
sessions (load average 15 to 28 during the runs), on 2026-11-29.

**Bytes.** The proof is 179 bytes a frame in every case, the record's figure: `alg`, a 43-character key id and an
86-character signature. Against the frames measured: 1,058 B (96 B payload, 2 recipients) +17 %; 1,253 B (7
recipients) +14 %; 2,181 B (1 KiB payload) +8 %; 9,349 B (8 KiB payload) +2 %. No other field changes.

**Time, Chromium 158 headless** (mean / p50 / p95 of batch means, µs):

| Case                       | Sign      | Verify, first copy | Repeat copy | First frame from a sender |
| -------------------------- | --------- | ------------------ | ----------- | ------------------------- |
| 96 B payload, 2 recipients | 77/64/140 | 139/128/252        | 16/16/40    | 142/136/184               |
| 96 B, 7 recipients         | 62/60/72  | 128/124/164        | 16/16/20    | 141/136/196               |
| 1 KiB, 7 recipients        | 63/64/72  | 134/132/156        | 17/16/24    | 147/144/224               |
| 8 KiB, 7 recipients        | 86/72/188 | 157/152/216        | 30/28/44    | 188/164/224               |
| 96 B, 31 recipients        | 64/64/72  | 140/136/200        | 20/20/28    | 148/144/164               |

This agrees with D758's desktop figures (63 to 74 µs a sign, 146 to 204 µs a verify). WebKit (Playwright's build,
the engine of Safari) measured 200 to 300 µs for both at p50 under the same load, and Node 26 was noisier still; both
are kept in the pull request's evidence, and neither is the phone figure the ruling asks.

**Per second.** Every ALM RTC handoff of a page passes one limiter, 20 a second (`toRateLimiter`,
`packages/shared/resilience/rate-limiter.ts:110`, wired at `initialise-browser-rtc-runtime.ts:136`), receipts
included. So at most:

- an origin signs 20 sends a second: about 1.3 ms of CPU a second, 0.13 % of one desktop core;
- a receiver in a room of 8 where every other member sends at that cap verifies 140 a second: about 19 ms a second,
  1.9 % of one core; in a room of 32, 620 a second, about 87 ms, 8.7 %;
- the products' real rates are far lower: AR Eye's director snapshot at most 1 a second, Relic's repair every 2 s,
  the lane's workload at 2 a second and its fairness cells at 13.

A send costs one sign and, in a room of N, N − 1 verifies, one at each recipient, relays included; a repeat copy costs
the 16 to 30 µs of the verdict lookup.

**Bundles** (measured on `main`): the browser facade `browser/rallar.ts` is 339.063 KiB of 340, the headless agent
441.641 KiB of 442. The change is a predicate made shorter, an exclusions-only broadcast frozen by the code that
already freezes a listed one, and the deletion of `resolveRtcReceiptedRoomShapeRefusal` and, under question 3, of the
readmission; it adds no module. Expected: no growth, measured by the slice before it is marked ready
(`npm --workspace @ar-eye-hunter/shared-web run check:browser-bundles` and
`packages/tests/rallar-black-box-headless/headless-bundle-boundary.test.ts`). If either grows past its budget, the
budget is raised as the maintainer has allowed before, and the pull request says so.

## 8. The phone timing

I cannot run anything on a phone. The harness builds one self-contained page that runs the same workload in the
browser that opens it:

```bash
node scripts/rtc-signing-cost/measure-rtc-signing-cost.mjs --page rtc-signing-cost.html
```

It needs a secure context for WebCrypto: open it over `https`, not from a LAN `http` address. The pull request links a
private hosted copy of the page. On the phone: open it, keep the screen on, tap Run, wait (a few minutes), tap Copy, and
paste the block into the pull request or the session. Decision 12 named one phone for the first rung; this ruling asks
one phone timing. Which phone is the maintainer's choice; a mid-range Android phone is the harder case, an iPhone the
common one.

The same command without `--page` runs it in Node on this machine.

## 9. Questions

Asked one at a time, recommended option first. Answers are recorded here word for word.

1. **The room broadcast that names only its exclusions** (section 3). Ruled: freeze it at the origin (section 12). Freeze it at the origin like a listed broadcast
   (recommended); or refuse it `unsupported` on RTC, so WS carries it under the fallback and `rtc` alone rejects it;
   or sign it unfrozen, which needs a second admission rule bound to the room roster instead of a frozen audience.
2. **The snapshot a receiver judges by.** Ruled: the key alone for an ordinary send; granted frames keep `authority-ahead` (section 12). Today a signed receipted frame is held `not-yet-in-sync` at a receiver whose
   snapshot is older than the frame's freeze (`authority-ahead`, S3-R4). For a granted frame that ordering matters:
   the receiver must see the grant the origin saw. For an ordinary send it does not: the key the receiver's snapshot
   names is the proof. Recommended: judge an ordinary room send by its sender's key alone, so a receiver whose
   snapshot is behind still delivers it, as it delivers an unsigned one today; keep `authority-ahead` for granted
   frames. The alternative keeps it for every signed frame, so membership churn adds holds and drops of `ack: none`
   sends that are delivered today.
3. **The readmission of an authenticated copy (D757, D758).** Ruled: census, then delete (section 12). It exists so that an origin's signed receipted copy is
   admitted over a forger's unsigned first copy. Once every RTC room copy is signed, an unauthenticated first
   admission of a room send can come only from an RTC inbound composition built without a verifier, which no
   production composition is (D759 limit 7). Recommended: a census in the slice, test first, of every path that still
   reaches it; delete the rule, the `originAuthenticated` mark and their tests if none does, and come back with the
   census if one does. The stored mark is read by the IndexedDB and PostgreSQL owner-row decoders, so deleting it
   changes what the `alm-inbound-admission` store writes on an incoming path; that change is put to the maintainer in
   the AppInbox rule's words, with an AppInbox option, before code.
4. **What the phone timing gates.** Ruled: build now, phone before ready (section 12). Recommended: the build starts once these rulings are made and #992 has merged; the
   phone timing is recorded before the pull request is marked ready, and if a verify at the phone's p95 is over 2 ms,
   the numbers come back to the maintainer before it is.

## 10. What proves it

Test first: each pin below is changed to the new rule and seen red before the code changes.

**Unit and integration** (`packages/tests/shared/multicast/publication/`, `packages/tests/shared/alm/inbound/`):

- `is-rtc-publisher-proof-required.test.ts`: `none`, `hop` and `subtree` room multicasts and broadcasts require a
  proof; a unicast does not; the refusal of an exclusions-only receipted broadcast is gone (Q1).
- `rtc-receipted-room-send-proof.test.ts`: its second describe, "the receipted RTC room sends that carry no publisher
  proof", is rewritten; its guards that `none`, `hop` and `subtree` sends cost no sign and no verify become guards
  that each costs one sign at its origin and one verify a hop.
- The D759 reproductions, restated to the new rule: an unsigned `ack: none` copy under another member's id is refused
  `missing-proof` and never delivered; the S2 reproduction, a forged copy that took an ordered receipted send's
  sequence, is refused, and the origin's copy is delivered in order and reads `acknowledged`; the relay reproduction
  forwards the origin's copy.
- An exclusions-only room broadcast frozen at its origin, signed, delivered to the room less its exclusions (Q1).
- A receiver whose snapshot is behind the frame's freeze delivers an ordinary signed send and holds a granted one (Q2).
- An origin whose snapshot does not yet name its key: `rtc-with-ws-fallback` sends over WS, `rtc` answers `rejected`,
  for an `ack: none` send.
- Q3's census, then the deletions it allows.

**The lane.** The fault that rewrites a signed RTC frame (`rewrite-rtc`, `forgeSender` and strip, today used by the
granted cells) makes the forged frames without any product change. New cells in the `three-agent` family, over
`rtc` and `rtc-with-ws-fallback`:

- `room-rtc-missing-proof`: an `ack: none` room send stripped of its proof is refused `missing-proof` by each page it
  reaches, and delivered nowhere.
- `room-rtc-forged-sender`: an `ack: none` room send rewritten to another member's id under that member's key id is
  refused `invalid-signature` by each page.
- `room-rtc-forged-ordered-sequence` (S2): a member's forged copy under the origin's id and next sequence reaches a
  recipient first; the origin's ordered `receiver` send still ends `acknowledged` and is delivered once, in order.

Each new cell is registered as the lane's checklist says: the catalogs, the five pin tests and the Bun tests. The full
scope over `rtc` on the local memory lane is run with signing on for every family, to show the origin's key is named
in time and every existing cell still passes.

**The carrier matrix.** The rows `frame-without-proof` and `frame-with-forged-sender` state "a granted frame"; they
become "a room frame", with the new cells beside the granted ones as proofs. The row
`room-audience-over-frame-limit` gains the exclusions-only broadcast (Q1). No row is added for the unicast, which is
unchanged.

**Validation.** `npx vitest run packages/tests/shared/alm packages/tests/shared/multicast packages/tests/shared/services`,
the two unit lanes, the bundle checks above, `npm run test:rallar:full-stack:memory:alm` (smoke) and the full scope
over `rtc` on the local memory lane, the API black-box recipes if an inbound store write changes (Q3), and the phone
timing.

## 11. What it meets

Product code:

- `packages/shared/multicast/publication/is-rtc-publisher-proof-required.ts`, `rtc-signed-publication-carrier.ts`,
  `compute-rtc-publication-admission.ts` (Q2), `compute-rtc-granted-publication-refusal.ts` (the origin's shape
  refusal it hosts). #992 changes the second and the last; this work waits for it.
- `packages/shared/multicast/web-rtc-overlay-frozen-audience.ts` (Q1).
- `packages/shared/alm/inbound/admission/is-al-inbound-origin-authenticated-readmission.ts`,
  `al-inbound-message-admission.ts`, `al-inbound-source-validation.ts` and the stores' owner-row codecs, only under
  Q3. #999 changes `alm/outbound` and browser code, not these.

Tests and lane: the files of section 10; `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/` (a new
`room-rtc/` folder beside `granted-rtc/`), `alm-conformance-scenario-definition.ts`, `create-alm-conformance-recipes.ts`,
`carrier-matrix/alm-carrier-matrix.ts`.

Documents: `docs/rallar-api-reference.md`, `packages/shared/alm/inbound/README.md`,
`packages/shared/alm/outbound/README.md`, `playground/alm/alm-complete-product-description.md` (limit 1 of D759),
`playground/alm/alm-publication-qos-addendum.md`, a D-row in `playground/alm/alm-improvement-plan.md`, the backlog line
"Unsigned unreceipted publications" removed from `plans/backlog.md`, and S1 and S2 closed in the 1.0 plan.

Mixed builds, as decision 5 rules the upgrade: an older hop refuses a signed `ack: none` frame `proof-not-required`
and a newer hop refuses an older origin's unsigned one, so a room of mixed tabs loses unreceipted RTC room sends
between them until the older tabs reload. No reader of an older shape is kept.

## 12. Answers

### Q1, 2026-11-29

Question: "S1/S2 signing, question 1 of 4 (draft PR #1005). Once every RTC room send must be signed, a room broadcast
that names only its exclusions can't be: it is never frozen, and a proof binds to a frozen audience. Today only a
receipted one is refused on RTC; under the new rule every one would be. How should RTC carry it?"

- "Freeze it at the origin (Recommended)": "Freeze it as a listed broadcast already is: the room's admitted sessions
  less the exclusions, carried as a signed room multicast. Every RTC room send becomes a frozen multicast and
  `resolveRtcReceiptedRoomShapeRefusal` is deleted. A session that joins after the freeze is not reached, as for every
  room send; an audience over 256 goes to WS under the fallback."
- "Refuse it on RTC": "Refuse every such broadcast `unsupported` at its origin. WS carries it under
  `rtc-with-ws-fallback`; `rtc` alone answers `rejected`. No freezing code changes, but this shape stops using RTC."
- "Sign it unfrozen": "Sign the broadcast as it is, and add a second admission rule that binds the proof to the room
  roster instead of a frozen audience. Each hop keeps computing its own audience. That is new admission code, and a new
  rule to prove."

Answer: "Freeze it at the origin (Recommended)".

### Q2, 2026-11-29

Question: "S1/S2 signing, question 2 of 4 (PR #1005). Today a receiver holds a signed frame `not-yet-in-sync` when its
room snapshot is older than the snapshot the frame was frozen at (`authority-ahead`, S3-R4). For a granted frame that
order matters, because the receiver must see the grant the origin saw. For an ordinary send, the sender's key in the
receiver's snapshot is the whole proof. Which snapshot rule should an ordinary signed room send meet?"

- "Key alone; granted keeps it (Recommended)": "An ordinary room send is judged by its sender's key alone: a receiver
  whose snapshot is behind the freeze still verifies and delivers it, as it delivers an unsigned one today. Granted
  frames keep `authority-ahead`. Receipted ordinary sends also stop being held for a behind snapshot."
- "Keep it for every signed frame": "Every signed frame keeps today's rule. During membership churn, a receiver whose
  snapshot lags holds and then drops `ack: none` sends that it delivers today. One rule for all frames, but new
  losses."
- "Key alone only for unreceipted": "Only `ack: none`, `hop` and `subtree` sends skip `authority-ahead`. Receipted
  sends keep it, so they keep today's behaviour exactly. The rule then splits by receipt mode."

Answer: "Key alone; granted keeps it (Recommended)".

### Q3, 2026-11-29

Question: "S1/S2 signing, question 3 of 4 (PR #1005). The D757/D758 readmission exists so an origin's signed receipted
copy is admitted over a forger's unsigned first copy. Once every RTC room copy is signed, no unsigned first admission of
a room send should remain, except from an inbound composition built without a verifier, which no production composition
is. What should the slice do with the readmission and its stored `originAuthenticated` mark?"

- "Census, then delete (Recommended)": "Test first, census every path that still reaches the readmission. If none does,
  delete the rule, the `originAuthenticated` mark and their tests. If one does, bring the census back. Deleting the mark
  changes what the `alm-inbound-admission` store writes, so that change is asked in the AppInbox rule's words, with an
  AppInbox option, before any code."
- "Keep it as it is": "Leave the readmission and the mark in place as defence in depth. No store write changes, but it
  keeps code that signing every send should make unreachable."
- "Own slice after this": "Ship the signing first and census the readmission in a later slice. This adds a backlog
  line."

Answer: "Census, then delete (Recommended)". The census and the AppInbox question it may lead to are the slice's first
step; no code before that answer.

### Q4, 2026-11-29

Question: "S1/S2 signing, question 4 of 4 (PR #1005). The ruling asks for one phone timing. I can't run a phone; the
harness page (https://claude.ai/artifact/4mmT3tCxxiTsDNHWGnEXwh) runs on yours. Desktop Chromium measures about 65 µs a
sign and 135 µs a verify. What should the phone timing gate?"

- "Build now, phone before ready (Recommended)": "The build starts once #992 has merged. The phone timing is recorded
  before the PR is marked ready. If a verify at the phone's p95 is over 2 ms, the numbers come back to you before
  ready."
- "Phone before any build": "Nothing is built until the phone numbers are in and you have read them."
- "Record only, no bar": "Record the phone numbers in the PR whenever they come in, with no threshold that stops the
  work."

Answer: "Build now, phone before ready (Recommended)".

All four questions are ruled. The build starts when #992 has merged, with Q3's census first.

## 13. Q3's census, 2026-12-02 (wrong: it missed non-room shapes; see Q6 in section 12)

Read on `main` at `7ed657d`. `isALInboundOriginAuthenticatedReadmission` admits a copy as new only when the arriving
copy is origin-authenticated, the stored owner row is not, the copy asks a `receiver` or `leader` receipt, and it is
not a unicast. Every path that writes an owner row that is not authenticated, and what meets it:

- **A browser's RTC inbound** (`web-rtc-rx-streamer-service.ts:159`, the only composition with a
  `verifyPublicationProof`). Today an unsigned `ack: none`, `hop` or `subtree` room copy, or a forger's unsigned copy
  under a receipted send's id, is admitted unauthenticated, and a later WS copy (`trusted-server`) of a receipted send
  readmits. After the change every RTC room copy must verify before it is admitted (`planIncomingPublication`), so no
  room copy is admitted unauthenticated. An RTC room unicast is still admitted unauthenticated, bound to its channel
  peer; the rule excludes a unicast, and only its own origin can send a room copy under its id.
- **The WS server's inbound** (`ws-queue-box-server-service.ts:672`). Its sources are WS clients, which
  `isALInboundOriginAuthenticated` never counts, and it has no verifier, so no arriving copy is authenticated there and
  the readmission never fires. Its stored row never carries the mark: `toALStoredInboundMessageOwnerRow` writes it only
  when true.
- **A browser's WS inbound** (`ws-queue-box-client-service.ts:531`) admits `trusted-server` copies, always
  authenticated.

So after the change no production path reaches the readmission, and Q3's answer applies: the rule, the mark, the
decoder's optional field and their tests are deleted. Since the server's `alm-inbound-admission` store has never written
the mark, its rows do not change, and no write outside AppInbox is added, moved or widened. A browser's IndexedDB rows
written by an older build may carry the mark; once the mark leaves the decoder such a row fails to decode (`decodeALAdmissionRecord` refuses an
unknown field) until the message's retention expires, the mixed-build cost decision 5's upgrade rule names, as D759 limit 4 named the
reverse.

### Q5, 2026-12-02 (found by the build)

Question: "S1/S2 build (PR #1005): ruling Q2 left a gap. Before, a receiver treated any signed frame on a topic it didn't
know as granted as a granted frame, and held it for one refresh when its snapshot was older than the frame. Now every
room send is signed, so a receiver whose snapshot doesn't yet show a topic's grant delivers an honest granted frame on
the key alone, skipping its own subscribe and active-token checks. A dishonest sender could already pass such a receiver
by sending unsigned. Two tests pin the old hold and are red. How should it close?"

- "Signed granted marker (Recommended)": "A granted frame carries one signed field saying it is granted. A receiver
  whose snapshot doesn't grant the topic holds a marked frame for one refresh, then judges it as granted (publish,
  subscribe, token) or drops it. Unmarked frames keep Q2: the key alone. Costs a few bytes on granted frames only, plus
  one new signed field in the envelope."
- "Hold all behind-snapshot frames": "Reverse Q2: any signed room frame whose freeze is newer than the receiver's
  snapshot is held for one refresh, granted or not. No wire change. During joins and leaves, ordinary sends to lagging
  receivers wait a refresh round trip, are dropped if the refresh still lags, and each lagging receiver asks the server
  for a refresh."
- "State it as a limit": "Keep Q2 as built. A receiver that has not yet seen a topic's grant delivers an honest granted
  frame from a member without its own grant checks, until its snapshot catches up. Restate the two tests to that, and
  write the limit on the limits page."

Answer: "Signed granted marker (Recommended)".

### Q6, 2026-12-02 (found by the build: section 13's census was wrong)

The census reasoned only about room copies. The readmission checks the arriving copy's shape, not the first copy's,
and an RTC copy that is not a room send (a `world` or `all` broadcast, or one with no targets) needs no proof and may
name any sender: `read-al-inbound-message-authorization.ts` binds the sender to the channel peer only for a unicast. A
probe on the real RTC receive pipeline: member `b` hands `c` an unsigned non-room copy under `a`'s id, then `a`'s signed
`receiver` multicast arrives; with the readmission `c` admits both, without it the second reads `duplicate` and `c`
delivers only the forgery. So S1 was still open for non-room shapes, and the readmission was still reachable.

Question: "S1/S2 build (PR #1005): Q3's census was wrong. A member can still send an RTC copy under another member's id
in a shape that is not a room send: a `world`/`all` broadcast, or a message with no targets. A receiver admits and
delivers it unauthenticated, so S1 stays open there. It also keeps the readmission reachable: a probe shows that, without
the readmission, the forger's copy replaces the origin's receipted send. No honest origin sends such a copy through
anyone else: the origin refuses `world`/`all` over RTC, and an untargeted send goes only to its named next hop and is
never forwarded. How should it close?"

- "Origin must be channel peer (Recommended)": "An RTC copy that is neither a room send nor a unicast must name its
  channel peer as sender, the rule a unicast already meets (`read-al-inbound-message-authorization.ts`); any other copy
  is refused `unauthorized`. One condition, no signing. Then the census is redone: if nothing reaches the readmission,
  it and the mark are deleted as Q3 ruled."
- "Refuse non-room RTC copies": "A receiver refuses every RTC copy that is neither a room send nor a unicast, whoever
  sends it. This also refuses the untargeted next-hop sends that exist today (RTT traffic, middleware), so those would
  need moving first."
- "Keep the readmission, state it": "Leave non-room RTC copies as they are and keep the readmission and the mark. A
  member can still hand an application a non-room message under another session's id; that goes on the limits page."

Answer: "Origin must be channel peer (Recommended)".
