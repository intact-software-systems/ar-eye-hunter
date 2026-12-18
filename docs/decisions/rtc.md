# WebRTC decisions

| Id            | Decision                                                    | Status   |
| ------------- | ----------------------------------------------------------- | -------- |
| [RTC1](#rtc1) | Renew establishment once when answering a replacement offer | In force |

### RTC1

- Date: 2026-12-17
- Status: In force
- Question: What setup time remains when a reused peer answers a replacement offer?
- Options: Keep the original deadline, restart the watch once, or always replace the native connection.
- Decision: When a current peer creates a local answer to an accepted offer from a higher remote generation, restart its pending establishment watch once for the configured interval. Keep the existing peer and attempt budget. Establishment and removal cancel the watch.
- Reason: A paired lost-answer test reproduced an answer applied after its answering peer had timed out. The new generation identifies a remote restart. Limiting renewal to one prevents repeated offers keeping an unestablished peer alive indefinitely.
- Code and tests: `packages/shared/webrtc/qrtc-peer-connection.ts`, `packages/shared/services/web-rtc-connection-service.ts`, `packages/tests/shared/services/rtc-retry-establishment.test.ts`
- Source: [PR #1184](https://github.com/intact-software-systems/ar-eye-hunter/pull/1184#issuecomment-7823390555)
