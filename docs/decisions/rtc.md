# WebRTC decisions

This list is closed. A new decision has a file of its own in `docs/decisions/rtc/`, as [the record's README](README.md#the-rule) says.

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
- Status: In force; amended by [RTC3](#rtc3): an offer the transport rejected is sent again and no longer waits for the establishment timeout. Amended by
  [D1427](alm/d1427.md#d1427): the transport retries no signal any more; a rejection is final when `send` returns.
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
  [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/deb50f9787f3d3f38191806ff78b757ccc77daa5/plans/active/alm-v1-production-readiness.md), the refused local offer note.

### RTC3

- Date: 2026-12-25
- Status: In force; amended by [D1427](alm/d1427.md#d1427): a closed socket keeps one offer in memory and no copies in an outbox. Amended by
  [D1504](alm/d1504.md#d1504): the first copy of an offer goes after 3 s, not 2 s.
- Other entries: amends RTC2 (an offer the transport rejected) and [D1310](alm/d962-onwards.md#d1310) (its limit)
- Decided by the orchestrating session under delegation, and open to being overturned by the maintainer.
- Question: who repairs an offer or an answer that is lost on its way, and how fast? The browser fires
  `onnegotiationneeded` once for an open offer. A lost offer or answer at set-up waited for the 30 s establishment
  timeout. In a later renegotiation nothing repaired it, and the connection could not negotiate again.
- Evidence: two pages in Chromium, from the first offer to an open lane, or to the settled negotiation. Five runs a
  cell; three in the one marked.

  | One signal lost               | Before, in one page | Now, in one page | Before, two API processes          | Now, two API processes |
  | ----------------------------- | ------------------- | ---------------- | ---------------------------------- | ---------------------- |
  | Set-up, the offer             | 30.2 s              | 2.08 to 2.10 s   | 30.1 to 30.4 s; 2 of 5 not in 44 s | 2.05 to 2.19 s         |
  | Set-up, the answer            | 30.1 s              | 2.06 to 2.07 s   | 30.1 to 30.3 s                     | 2.03 to 2.10 s         |
  | Later negotiation, the offer  | never (in 60 s)     | 2.04 to 2.07 s   | never (in 60 s), three runs        | 2.05 to 2.09 s         |
  | Later negotiation, the answer | never (in 60 s)     | 2.03 to 2.06 s   | never (in 60 s)                    | 2.03 to 2.12 s         |

  | Answers refused by force, in one page                      | Without the rule for a refused answer | Now            |
  | ---------------------------------------------------------- | ------------------------------------- | -------------- |
  | Set-up, the polite page refuses four                       | 2.11 to 2.14 s                        | 2.11 to 2.14 s |
  | Set-up, the impolite page refuses one                      | 30.1 s                                | 2.17 to 2.19 s |
  | Later negotiation, the polite page refuses one             | 2.05 to 2.06 s                        | 2.07 to 2.08 s |
  | Later negotiation, the impolite page refuses one           | never (in 60 s)                       | 2.05 to 2.08 s |
  | Later negotiation, both pages change, and each refuses one | never (in 60 s)                       | 4.07 to 4.11 s |

  | Nothing lost, every signal late by | Extra offers and answers for one set-up |
  | ---------------------------------- | --------------------------------------- |
  | 300 ms                             | none                                    |
  | 1 s                                | 1 and 1                                 |
  | 2.5 s                              | 1 and 1                                 |
  | 5 s                                | 2 and 2                                 |

  With delays drawn from 1 to 5 s per signal and signals out of order, 40 of 40 pairs settled where both sides change once,
  at the same moment. Without the change it was 11 of 20. Limits has the figures for many changes.
  One page of a pair reopened, the page that sends the offers. The other page had an offer open on its old connection.
  The reopened page learns the room layout after 1 s and connects after 5 s. "Links again" is counted from the reopening.
  [PR #1370](https://github.com/intact-software-systems/ar-eye-hunter/pull/1370), merged on 2026-12-25, makes the
  reopened page drop the outdated offer itself.

  | Build                              | Links again    |
  | ---------------------------------- | -------------- |
  | Before                             | 13.2 to 31.2 s |
  | This decision, without PR #1370    | 18.2 to 31.2 s |
  | PR #1370 alone                     | 5.2 s          |
  | PR #1370 and copies without a mark | 19.2 to 32.2 s |
  | PR #1370 and this decision         | 5.1 to 5.2 s   |

  The gain in this case needs PR #1370. Without it the first offer, which has no mark, is still taken. The mark alone
  keeps the copies from making a reopening slower: when the page learned the layout and connected after 3 s, it linked
  again after 3.1 to 3.2 s, and after up to 20.3 s with copies that had no mark.
- Options for the first wait, at delays drawn from 1 to 5 s: 1 s repairs in 1.2 s and costs 2.3 extra offers a set-up;
  2 s repairs in 2.1 s and costs 1.6; 3 s repairs in 3.2 s and costs 1.0.
- Decision: 2 s. The connection sends its open offer again, with the same offer id, after 2 s, then after 4, 8, 16 and
  each further 32 s. This is the schedule its ICE restarts have. A wait starts with a send. It ends when the offer is
  answered or rolled back, or the connection is reset, replaced or closed. It has no count limit, because an open offer
  blocks every later negotiation of that connection.
  - A connection that receives a copy of an offer it has answered sends that answer again and changes nothing else. When
    it has since had an offer of its own answered, it sends nothing: the other side is no longer waiting. An offer counts
    as answered once the answer is applied, before it is sent. When only the send failed, the copy is not applied again,
    which would roll back an open offer of the answering side.
  - A page whose browser refused the answer (D1310) takes the copy, on either side of a pair. Only an open offer of its
    own collides with an offer. Before, the impolite page took an offer it had not answered for a collision and ignored
    every copy.
  - A copy says that it is one (`repeated`). The side that sends the offers, the higher session id, drops a copy while it
    has no connection to that page, and makes its own offer when it connects. Without this, a page that was reopened took
    the copy for a first offer. The copy belonged to the other page's old connection, so both pages waited.
  - The establishment timeout and its attempt budget stay as the last resort at set-up. At most three copies (after 2,
    6 and 14 s) come before it.
- Reason: an answer takes one round trip, so nothing extra is sent on a path with a round trip below 2 s, and the repair ends well
  before the 10 s after which a lane that does not open is reported as dead (D1225). Applying a copied offer anew
  makes the answering side roll back an offer of its own that is still open; that was seen in the tests.
- Cost: one copy per open offer and wait. A page has 10 connections at most unless its app raises
  `rtc.maxPeerConnections`, and no app of this repository does. So a page that nobody answers sends 10 copies after 2 s,
  30 up to 14 s, and then 10 every 32 s.
  - The server does not count a signal of up to 6,976 bytes against its sender. An offer for camera and microphone is
    about that large, one with a second video track is 11 to 12 KB. With 10 such offers open for an hour, the server's
    own gate refused nothing.
  - An app that allows more connections meets the limit of 40 counted messages at once. With 40 offers of 9 KB open, 5 of
    12 other messages sent at the same moment were refused without a copy, and 5 of 12 again at each round of copies.
    Below 6,976 bytes, 75 open offers cost nothing. An offer that the server refused is not repeated by the transport;
    the next copy repairs it.
  - Not chosen: to spread the copies of many connections, or to wait longer after the first ones. Both help only from
    about 40 large offers on, four times the connections a page has.
  - While the socket is closed, no copy waits: the page keeps the first of an offer and sends that one when the socket is
    open again ([D1427](alm/d1427.md#d1427)). Before D1427 copies waited in the page's outbox, at most four per offer. With
    10 offers of 9 KB that was 40 messages at once, and 5 of 12 other messages of that moment were refused.
  - Not chosen: to let a newer copy replace the unwritten one in the outbox (`latest-wins`). It works, but it compares the
    page's clock times. After the clock was set back by 10 s the outbox refused the copy, and the loss stayed unrepaired.
- Limits:
  - A page or an API of the version before this decision refuses a copy, so a loss is repaired as before until both are
    new. [Upgrade skew](../rallar-alm-limits.md#upgrade-skew) has the figures.
  - An offer that the room admission refuses is not what this decision repairs; that is PR #1370. That one does not repair
    an answer that the browser refuses.
  - The side that sends the offers has no connection yet, the other page offers first because it sends media, and that
    offer and its candidates are lost: the copies are dropped until the first side connects. When it connected after 5 s,
    the pair linked at 5.1 to 5.2 s, and when it never did, never. Both are as before.
  - Signals carry no order. A copy of an offer that was rolled back can still arrive later and be answered, as the
    first copy could before. The browser can also refuse it with an error in the log.
  - A pair can stay unsettled when signals are late and both pages change several times. In Chromium both pages made
    random changes (a new track or an ICE restart) for 15 s, with nothing lost. These pairs had not settled 70 s after the
    last change, one page in `have-local-offer` and the other `stable`:

    | Every signal late by    | Before   | Now      |
    | ----------------------- | -------- | -------- |
    | 1 to 4 s, in any order  | 8 of 80  | 4 of 160 |
    | 0.2 to 2.5 s, any order | 12 of 40 | 2 of 80  |
    | 1 to 4 s, in order      | 1 of 40  | 2 of 80  |

    40 of the 160 pairs also had PR #1370. The cause is not known, and this decision does not repair it.
  - An answer that the browser rejects when it is applied leaves the offer open. The copies go on, one offer and one
    answer every 32 s, until the browser takes one, or at set-up until the establishment timeout.
  - A connection that Chromium really refuses never gets an identity (D1310). The polite page tries on fresh connections.
    The impolite page has a data channel of its own and keeps its connection, so at set-up the establishment timeout
    stays its repair for such a refusal.
  - Two pages that both offer at set-up, the polite one because it sends camera or microphone, can complete every
    negotiation and still not connect before the establishment timeout: 18 of 20 pairs with this decision and 18 of 20
    without it, nothing lost and nothing refused. The cause:
    Chromium 159 may never start to gather on a connection whose first offer was rolled back within its first
    milliseconds (plain Chromium, 0 of 40 connected; on a fresh connection 40 of 40). This decision does not repair it.
- Code and tests: `packages/shared/webrtc/qrtc-peer-connection.ts`,
  `packages/shared/services/rtc-connection/rtc-peer-admission.ts`;
  `packages/tests/shared/webrtc/rtc-unanswered-offer.test.ts`,
  `packages/tests/shared/webrtc/rtc-refused-answer.test.ts`,
  `packages/tests/shared/webrtc/decode-rtc-signaling-message.test.ts`,
  `packages/tests/shared/webrtc/ws-rtc-signaling-transport.test.ts`
- Database writes outside AppInbox: none.
- Source: [#1382](https://github.com/intact-software-systems/ar-eye-hunter/pull/1382), chosen by the live delivery
  orchestrating session, 2026-12-24.
