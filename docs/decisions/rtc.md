# WebRTC decisions

| Id            | Decision                                                                                | Status   |
| ------------- | --------------------------------------------------------------------------------------- | -------- |
| [RTC1](#rtc1) | Renew establishment once when answering a replacement offer                             | In force |
| [RTC2](#rtc2) | Release a setup whose offer never reached admission, back off, and wake at cooldown end | In force |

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
- Status: In force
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
