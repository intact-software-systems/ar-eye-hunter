# EXPERIMENT — NOT A DESIGN — NEVER MERGE

**UNSAFE WITHOUT FENCING.** This branch removes the per-signal currentness read from the RTC signal relay
(`relayRtcSignalingMessage` in
`packages/shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts`). A relay that reaches a
socket on this process now returns at once; it no longer awaits
`readConnectionCurrentness` → `readAuthorisedWsConnectionCurrentness` → the uncached
`CachedClientStateService.readCurrentSnapshot`.

Without that read there is no fencing: a signal can go to a stale socket — the old connection of a browser that has
already reconnected to another process — and no cluster notice is then published for the live socket.

The branch exists only to measure what the read costs on the 75-agent signaling recipe. It is not a proposal, it must
never be opened as a pull request for merge, and it must never reach `main`.

Everything else is unchanged, including the remote `publishRtcSignalingNotice` for a signal no socket here took.
The `rtc-signaling-relay` timing row keeps its operations; `currentnessMs` is now absent from `local-send` rows.
