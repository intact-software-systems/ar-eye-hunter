# WebRTC decisions

| Id            | Decision                                                                                | Status                    |
| ------------- | --------------------------------------------------------------------------------------- | ------------------------- |
| [RTC1](#rtc1) | Renew establishment once when answering a replacement offer                             | In force                  |
| [RTC2](#rtc2) | Release a setup whose offer never reached admission, back off, and wake at cooldown end | In force; amended by RTC3 |
| [RTC3](#rtc3) | Send an unanswered offer again after 2 s, then at doubling waits up to 32 s             | In force                  |

### RTC1

- Date: 2026-12-17
- Status: In force, amended by [D1317](alm/d962-onwards.md#d1317): the peer stays, but its native connection is replaced when the offer is of a newer remote connection. Amended by [D1321](alm/d962-onwards.md#d1321): every new remote connection's offer renews the watch, bounded by the attempt budget.
- Question: What setup time remains when a reused peer answers a replacement offer?
- Options: Keep the original deadline, restart the watch once, or always replace the native connection.
- Decision: When a current peer creates a local answer to an accepted offer from a higher remote generation, restart its pending establishment watch once for the configured interval. Keep the existing peer and attempt budget. Establishment and removal cancel the watch.
- Reason: A paired lost-answer test reproduced an answer applied after its answering peer had timed out. The new generation identifies a remote restart. Limiting renewal to one prevents repeated offers keeping an unestablished peer alive indefinitely.
- Code and tests: `packages/shared/webrtc/qrtc-peer-connection.ts`, `packages/shared/services/web-rtc-connection-service.ts`, `packages/tests/shared/services/rtc-retry-establishment.test.ts`
- Source: [PR #1184](https://github.com/intact-software-systems/ar-eye-hunter/pull/1184#issuecomment-7823390555)

### RTC2

- Date: 2026-12-19
- Status: In force; amended by [RTC3](#rtc3): an offer the transport rejected is sent again and no longer waits for the establishment timeout.
- Question: Who restarts a setup whose own offer failed, and how bounded? Chromium refused the offering page's
  `setLocalDescription` ("Fingerprint provided but no identity available"), or the transport never took the offer or
  refused to admit it; the peer then has no offer outstanding and `onnegotiationneeded` does not fire again, so it
  waited for the 30 s establishment timeout, after the 30 s room readiness wait. A follow-up asked whether the
  re-dial should back off, since a refusal that never stops spent all six attempts in the same millisecond, and
  nothing dialled the peer again when the 30 s cooldown ended unless the room changed.
- Options: first, "Release the peer at once, under the existing attempt budget (Recommended)"; "Release the peer
  after one short backoff (e.g. 1 s)"; "Retry setLocalDescription on the same connection (bounded, e.g. 2 tries)";
  "Keep the 30 s timeout as the only recovery, or shorten it". Then "Back off, and wake at cooldown end
  (Recommended)"; "Wake at cooldown end only"; "Short backoff only"; "Keep as built".
- Decision: "I lean towards Option A, but ensure to build evidence for that case.", then "Back off, and wake at
  cooldown end (Recommended)". A setup still in flight whose offer never reached admission (admission outcome
  `never-admitted`: the browser refused its `setLocalDescription`, or the signal send failed before the transport
  gave a verdict) is removed without refunding its attempt, so the dialer starts the peer on a fresh native
  connection under the same attempt budget. The first such release of a peer is immediate; each later one waits
  until 1, 2, then 4 s after the previous release. Establishment, or a removal that resets the attempt budget,
  starts the backoff over, and any other removal of the setup drops a release still waiting. An established peer
  whose later offer fails keeps its connection. When a desired peer's attempt budget is cooling down, the group
  manager reconciles once at the cooldown's end, on the timer it already keeps for retained-peer expiry; the timer
  is recomputed after every pass and stops with the reconcile wakes.
- Reason, as the question or the chosen option gives it: a one-off refusal like the hosted failure recovers at
  once; "Why Chromium refuses is unknown, so a refusal that lasts a little while cannot be ruled out"; the cooldown
  wake "also closes the existing no-retry gap for every exhausted peer".
- Scope: the ruled case is the browser's refusal. An offer whose admission the transport rejected (outcome
  `rejected`, a `QRtcSignalingAdmissionError`; for example `deferred` not-yet-in-sync or `unroutable`, which the
  transport retries once before it fails,
  `packages/shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts:120-131`) is not released: its setup keeps
  the establishment timeout as before. Widening the release to transport rejections was never ruled and is not
  done; if a rejected offer is ever shown, by run evidence, to strand a peer worse than that timeout, it goes to the
  maintainer as its own question.
- Code and tests: `packages/shared/services/web-rtc-connection-service.ts`,
  `packages/shared/services/rtc-connection/rtc-failed-offer-release.ts`,
  `packages/shared/services/web-rtc-group-manager.ts`,
  `packages/tests/shared/services/web-rtc-connection-service-failed-offer-release.test.ts`,
  `tests/playwright/rallar-black-box/full-stack-rtc-refused-local-offer.spec.ts`
- Source: [PR #1204](https://github.com/intact-software-systems/ar-eye-hunter/pull/1204);
  `plans/active/alm-v1-production-readiness.md`, the refused local offer note.

### RTC3

- Date: 2026-12-25
- Status: In force; decided by the orchestrating session under the maintainer's delegation
- Other entries: amends RTC2 (an offer the transport rejected) and [D1310](alm/d962-onwards.md#d1310) (its limit)
- Question: who repairs an offer or an answer that is lost on its way, and how fast? The browser fires
  `onnegotiationneeded` once for an open offer. A lost offer or answer at set-up waited for the 30 s establishment
  timeout. In a later renegotiation nothing repaired it, and the connection could not negotiate again.
- Evidence: two pages in Chromium, from the first offer to an open lane, or to the settled negotiation.

  | One signal lost, five runs or more | Before, in one page | Now, in one page | Before, two API processes          | Now, two API processes |
  | ---------------------------------- | ------------------- | ---------------- | ---------------------------------- | ---------------------- |
  | Set-up, the offer                  | 30.2 s              | 2.10 to 2.12 s   | 30.1 to 30.4 s; 2 of 5 not in 44 s | 2.16 to 2.26 s         |
  | Set-up, the answer                 | 30.1 s              | 2.07 to 2.09 s   | 30.1 to 30.3 s                     | 2.05 to 2.17 s         |
  | Later negotiation, the offer       | never (in 60 s)     | 2.09 to 2.11 s   | never (in 60 s)                    | 2.10 to 2.40 s         |
  | Later negotiation, the answer      | never (in 60 s)     | 2.04 to 2.07 s   | never (in 60 s)                    | 2.06 to 2.23 s         |

  | Nothing lost, every signal late by | Extra offers and answers for one set-up |
  | ---------------------------------- | --------------------------------------- |
  | 300 ms                             | none                                    |
  | 1 s                                | 1 and 1                                 |
  | 2.5 s                              | 1 and 1                                 |
  | 5 s                                | 2 and 2                                 |

  With delays drawn from 1 to 5 s per signal and signals out of order, 40 of 40 pairs settled where both sides change at
  once. Without the change it was 11 of 20.
- Options for the first wait, at delays drawn from 1 to 5 s: 1 s repairs in 1.2 s and costs 2.3 extra offers a set-up;
  2 s repairs in 2.1 s and costs 1.6; 3 s repairs in 3.2 s and costs 1.0.
- Decision: 2 s. The connection sends its open offer again, with the same offer id, after 2 s, then after 4, 8, 16 and
  each further 32 s. This is the schedule its ICE restarts have. A wait starts when the send before it has settled. It
  ends when the offer is answered or rolled back, or the connection is reset, replaced or closed. It has no count limit,
  because an open offer blocks every later negotiation of that connection.
  - A connection that receives a copy of an offer it has answered sends that answer again and changes nothing else. When
    it has since had an offer of its own answered, it sends nothing: the other side is no longer waiting.
  - A page whose browser refused every answer (D1310) gets the offer again too: with four refusals forced, the pages were
    ready after 2.1 s in 5 of 5 runs.
  - The establishment timeout and its attempt budget stay as the last resort at set-up. At most three copies (after 2,
    6 and 14 s) come before it.
- Reason: an answer takes one round trip, so nothing extra is sent on a path with a round trip below 2 s, and the repair ends well
  before the 10 s after which a lane that does not open is reported as dead (D1225). Applying a copied offer anew
  makes the answering side roll back an offer of its own that is still open; that was seen in the tests.
- Cost: a page whose signals reach nobody sends one copy per open offer and wait. With 75 open offers that is 75 copies
  after 2 s, 225 after 14 s, and then at most 75 every 32 s.
- Limit: signals carry no order. A copy of an offer that was rolled back can still arrive later and be answered, as the
  first copy could before.
- Code and tests: `packages/shared/webrtc/qrtc-peer-connection.ts`;
  `packages/tests/shared/webrtc/rtc-unanswered-offer.test.ts`,
  `packages/tests/shared/webrtc/rtc-refused-answer.test.ts`,
  `packages/tests/shared/webrtc/ws-rtc-signaling-transport.test.ts`
- Database writes outside AppInbox: none.
- Source: the orchestrating session's task of 2026-12-24.
