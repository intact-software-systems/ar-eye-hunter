# Tournament attempt revocation

### TN1

- Date: 2026-12-13
- Status: In force
- Question: How can an organizer revoke a playing attempt while players keep sending controls?
- Options: Retry on every checkpoint revision or compare the exact lifecycle value and expiry under the bracket guard.
- Decision: Keep the exact bracket revision guard. Only a transition from playing to cancelled can use
  the guarded batch effect `update-current-value`. It compares the complete stored attempt, including
  its immutable binding, start time and playing status, and requires the same expiry. It compares and
  swaps the revision visible in the write statement, which must be at least the revision read by the
  service. A change during that statement still conflicts. This requires a unique attempt identity
  and a lifecycle that cannot return to playing after termination. A replacement uses a new attempt.
- Reason, as demonstrated by the reproduction: Each checkpoint increments the revision that orders
  browser frames while preserving the attempt value. A checkpoint between every read and write
  repeatedly prevented cancellation. A final result changes the attempt value and must still roll
  back the entire stale cancellation. AppInbox remains the transaction and retry owner.
- Code and tests: `packages/shared-server/rallar-system/tournaments/tournament-repository.ts`,
  `packages/shared-server/runtime-state/postgres/write-runtime-state-guarded-batch.ts`,
  `packages/tests/shared-server/rallar-system/tournaments/tournament-repository.test.ts`,
  `packages/tests/shared-server/runtime-state/runtime-state-exact-predecessor.test.ts`
- Source: [PR #1183](https://github.com/intact-software-systems/ar-eye-hunter/pull/1183)
