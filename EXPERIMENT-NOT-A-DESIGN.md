# EXPERIMENT — NOT A DESIGN — NEVER MERGE

**UNSAFE / NOT A DESIGN: unauthenticated, unencrypted, hand-wired links between servers with no ordering, replay or
membership.** This branch stands in for live-delivery slice 3 (direct links between servers). With
`RALLAR_EXPERIMENT_RTC_SIGNAL_LINK_PORTS` set, an API process writes each inline RTC signaling live notice to a
loopback TCP socket to every other API process instead of the pooled `pg_notify`
(`apps/api-v1/src/db/experiment-rtc-signal-link.ts`, wired in `apps/api-v1/src/main.ts`). What that makes unsafe or
untrue:

- **No authentication and no TLS.** Any local process that connects to a link port (HTTP port + 1000) can inject a
  notice the receiver treats as a peer server's; nothing proves who wrote it. Loopback also pays no TLS or network cost,
  so it understates what slice 3 costs between hosts.
- **Delivery is lost on a dropped or reconnecting link.** Bytes a socket had not written are discarded on close; nothing
  replays them. While any peer link is down, signals fall back to `pg_notify`.
- **No ordering across paths.** A signal on the link can overtake an earlier notice on PostgreSQL (room, reply, or a
  signal sent while a link was down), and the reverse.
- **The connection count does not scale.** A fixed peer list from the environment, a full mesh of n·(n−1) sockets, and
  every signal written to every other process (as NOTIFY broadcasts); no discovery, membership or targeting.
- **No backpressure bound.** A slow peer's unwritten buffer grows without limit; a malformed frame throws in the
  receiver's data callback.

The branch exists only to measure what removing the pooled per-signal `pg_notify` from the relay's publication changes
on the 75-agent signaling recipe. It is based on 595cec6b41: the per-signal currentness read is kept. It is not a
proposal, it must never be opened as a pull request for merge, and it must never reach `main`.

Everything else is unchanged: every other notification, every fragmented or inbound-key notice, and every LISTEN still
use PostgreSQL, and the receiver runs the same decode and `onNotice` path for a link frame as for a NOTIFY payload.
The `rtc-signaling-relay` row keeps its fields: `publicationMs` of a `cluster-notice` row now times the socket write,
and that row carries no `queryCount`, `queryPreSendMs` or
`queryResponseMs` (no query runs in its scope) where it carried one query before.
