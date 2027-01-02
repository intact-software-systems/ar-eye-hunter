# Shared-server persistence and replay

This document describes current durable shapes and owners. The current schema
bootstrap creates today’s database shape; runtime code does not translate older shapes.
Current readers decode the shape written by current writers and fail at a named
corruption boundary when that shape is invalid.

## Store map

| Store                          | Current owner                                            | Purpose and authority                                                                                               |
| ------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `runtime_state_store`          | `runtime-state/postgres/` plus feature codecs            | Revision-fenced runtime state for auth, client/group state, presence, topology, RTC-RTT, and AL runtime namespaces. |
| `resource_inbox`               | `queuebox/postgres/`                                     | QueueBox entry identity, status, reservation attempt, retry scheduling, expiry, and serialized current resource.    |
| `resource_inbox_results`       | `queuebox/postgres/resource-inbox-results-repository.ts` | Durable AppInbox success or typed failure result. This is the completion source of truth.                           |
| `client_state_events`          | `rallar-system/state-events/postgres/`                   | Ordered client state events for snapshot/event reads.                                                               |
| `group_state_events`           | `rallar-system/state-events/postgres/`                   | Ordered scoped group state events for snapshot/event reads.                                                         |
| `app_data_store`               | `app-data/postgres/`                                     | Application-owned schema-versioned `JsonWireValue` data.                                                            |
| `crdt_documents`               | `rallar-system/crdt/persistence/`                        | Current CRDT document metadata and revision authority.                                                              |
| `crdt_updates`                 | `rallar-system/crdt/persistence/`                        | Durable document update log.                                                                                        |
| `crdt_snapshots`               | `rallar-system/crdt/persistence/`                        | Durable compacted document snapshots.                                                                               |
| `rtc_topology_delivery_stream` | `rallar-system/topology/replay/postgres/`                | Per-process publisher/consumer stream HEAD, retained floor, and the process's liveness lease.                       |
| `rtc_topology_delivery_log`    | `rallar-system/topology/replay/postgres/`                | Immutable per-publisher topology delivery sequence.                                                                 |
| `rtc_topology_replay_cursor`   | `rallar-system/topology/replay/postgres/`                | Last processed sequence for one consumer/publisher pair.                                                            |

Feature-owned runtime-state codecs define the namespace, key family, exact
value, and expiry behavior. Do not use `runtime_state_store` as an untyped
application-data table. Application data enters through
`RallarServerAppData.open(...)` and `app_data_store`.

### Dead-link reports

`rtc-topology:dead-link-reports` records which player a page reported as unreachable. Its owner is
`rallar-system/topology/dead-link-report/`.

- **Key:** the room, then `principal=<user>:place=<n>`, with `n` from 1 to 3. The row is the place: a user has three
  in a room, over all sessions.
- **Value:** reporter session, reported session, the report's id, when the report was accepted and ends, the stay of
  both sessions, and the reported session and end of the ended report that had this place before (`replaced`).
- **Write:** one conditional write, only in the AppInbox transaction of the `RTC_DEAD_LINK_REPORT` command: an insert
  into a place without a row, or an update of an ended report's row at the revision that was read. Two reports that
  both read a place as free write the same key, so one of them is a conflict and is tried again with a fresh read. A row is never updated while its report
  counts. The same transaction inserts two `APP_OUTBOX` rows of topology work, kind `dead-link-report`: one for the report's start, due at once, and one for its end, due 150
  seconds later. A crash after the commit loses neither.
- **Both ends of a link:** both reports are accepted and stored. Plans follow one of them: the one about the player that
  more users report, or the first if the numbers are equal. The second one is stored as accepted later and ends with the first.
- **Limit:** a player about whom plans follow the reports of two users is not reported by anyone else while they count.
- **Read:** every plan of a room reads its reports beside the room's authority, with one indexed prefix scan, and
  leaves out a report whose reporter or reported session is gone or that is over. A mesh follows one for 30 seconds
  after its end as well, as the next one about the same link arrives about 15 seconds after it.
- **Lifetime:** the report counts for 150 seconds, and then the next one can take its place: first one about the same link,
  else one goes to a place without a row, else to the report that ended first. The row stays for ten
  minutes more, so that the plan for the end can still name it as the cause, and then the runtime-state expiry worker
  deletes it.
- **After its end:** a report that ended later than the stored layout was made may have shaped that layout. When the
  next plan gives such a player other links, its record names the end of the report as a cause. The end itself changes
  no plan's rules but a mesh's, 30 seconds later.
- **Copies:** they carry the same id, which the page drew at random, and the AppInbox result of the command answers them. It is kept
  for the finished retention, at least one hour and 24 hours by default, so a copy cannot start the time again.

### Input fingerprint of a layout

`rtc-topology:input-fingerprints` holds, per room, the digest of what the current layout was planned from. The dead-link
reports that counted, not those that had ended, are part of the digest, not of the row, so a process from before reports can read every row. Its
owner is `rallar-system/topology/replay/work/rtc-topology-input-fingerprint.ts`. The topology work handler reads it
before the room's authority and writes it in the plan's transaction, conditionally on the revision it read. A plan made
from an older read therefore cannot put an older statement in its place. A plan that would write what is there writes
nothing.

### WebSocket connection holders

`client-state:ws-connection-holders` records which API process holds each
authorised socket generation. Its owner is
`rallar-system/client-state/connection-holder/`.

- **Key:** `holder=<holderId>:session=<sessionId>:generation=<generationId>`,
  each part escaped as the other client-state keys are. One holder's records
  are one key range, paged with `readHolderPage`; one generation's record is
  found by its key's suffix with `readGenerationRecord`. `readNextHolderId`
  walks the holders that have records, one one-row read per holder, by reading
  after the end of the previous holder's range.
- **Value:** `{ version: 1, holderId, connection, expireAtEpochMs }`, where
  `connection` is the authorised connect payload the holding process keeps in
  memory. A row whose key, value and expiry do not name one record is
  client-state corruption.
- **Writers:** only AppInbox. `CLIENT_AUTHORISED_WS_CONNECT` inserts the record
  as one effect of the guarded batch its completed connect already writes,
  including a no-op connect. `CLIENT_AUTHORISED_WS_DISCONNECT` deletes it at the
  revision it read, in its own transaction, whether or not the session row or
  its login is still there. An `inactive` or `ticket-rejected` connect writes
  none.
- **Holder id and lease:** the holder id is the process's topology delivery
  stream id, so the stream's lease above is also the holder's liveness lease.
  The connect names the process that enqueued it, whichever server's worker runs
  it, and reads that stream's lease in its read phase on the database clock: a
  holder whose lease is not live answers the connect `inactive`. The upgrade
  route builds no connect before its process's runtime is ready. One statement
  reads any number of holders' leases on one database instant and answers each
  `live` (the renewal's own predicate), `lapsing` (expired less than the 1 s
  lapse margin ago or still awaiting lock confirmation), `lapsed` with the
  instant it expired, or `absent` (no stream row, as after its retirement).
- **Lifetime:** a record expires at the expiry its own connect computes, the
  connect's lease or the AppInbox retry horizon past the generation's start,
  whichever is later. An expired record reads as absent and
  the runtime-state expiry worker removes it.
- **Clean close:** a socket that closes while its process serves: the player
  left, logged out, closed the page, lost the connection or was replaced. The
  holding process's WebSocket lifecycle reads its own lease
  before each close attempt. While it is live, it stores
  `GROUP_PRESENCE_SESSION_CLEANUP` and only then enqueues
  `CLIENT_AUTHORISED_WS_DISCONNECT`, so a failed cleanup leaves the record for a
  survivor. Once it is not live, the process enqueues neither and leaves the
  record to a survivor.
- **Ordered stop:** from `stopAcceptingConnections` on, the lifecycle enqueues
  the same two commands for each socket that closes, but due only
  `DEFAULT_STOPPED_SOCKET_CLOSE_DELAY_MS` (20 s) later, in the queue row's
  `next_ts` (D1225). A stop alone so changes no room list and no topology layout. A page
  reconnects through another process and declares its presence on its new socket.
  The commands name the old generation, so they end nothing of it. A room read between that declaration and the
  room's queued summary lists the page as the summary does, with its old
  generation and the lease of its new one (D1337). Only a first presence can still
  be missing until the summary. A
  player who does not come back is removed by them when they are due, as
  `socket-closed` dated at the stop, by whichever process is alive then; so is one
  who logs out or closes the page between the stop and the reconnect. When no
  process is, the next one runs them as it starts. They release the record, so no
  survivor finds the socket lost. Where they are not stored, because the process
  was killed meanwhile, had lost its lease or a store failed, the record stays and
  the socket ends as under "Lost holder". One presence they leave alone: one that
  its page renewed over HTTP after the stop without a new socket, which ends by its
  own lease. Measured on pages that were closed at the stop: 3 of the 4 whose room
  heartbeat began after the stop stayed listed, none of the 84 others. A close that came before the stop is due at once.
- **Lost holder:** every API process polls each 5 s
  (`startLostWsConnectionHolderReconciliation`): it walks the holders that have
  records, reads their leases and its own in one statement, and, while its own
  is live, enqueues for each record of a `lapsed` holder the two commands a
  clean close would have, `GROUP_PRESENCE_SESSION_CLEANUP` stored before
  `CLIENT_AUTHORISED_WS_DISCONNECT`, as `server-lost` at the lapse (or the
  generation's start, if later). It reads and enqueues and writes no row; the
  disconnect releases the record. It skips `live` and `lapsing` holders,
  reports an `absent` holder with records once (they wait for their expiry),
  and remembers in memory the closes it stored so an unchanged record is not
  enqueued again. A holder id that no stream can have reads `absent` without
  being read, so one malformed record does not fail every pass.
- **Close reason:** each row a close ends records the close's reason: the
  client session's `disconnectReason`, and each room presence row's
  `disconnectReason` and its room's `session-disconnected` event, read
  `server-lost` for a survivor's close and `socket-closed` for a clean one.
- **Loss detection:** the API reports `holderLossDetectionMs` at startup. The
  configured window is the holder lease plus one lapse margin and one poll
  interval (120 + 1 + 5 = 126 s by default). A renewal checks expiry after
  locking its stream. A survivor confirms the unchanged expiry under a shared
  lock and defers busy rows until a later pass. Lock contention, database
  outages and scheduling delays can therefore extend observed detection.
  AppInbox then
  runs the closes at room-cleanup throughput, and room cleanups in one scope run
  one after another. A close reads the sessions of everybody who shares a room
  with its player, so the time grows with the size of the rooms: 1,000 sessions
  in the same two rooms took about 60 s on one 4-core machine, and about 30 s in
  rooms of 100 or 20. A room holds 256 by default. No time is promised;
  `lost-ws-connection-holder-closes.test.ts` bounds the statements, rows and
  stored values each close reads (D1341). Stream retirement must still wait
  longer than a connection reservation.
- **A connect accepted but never upgraded:** a connect the lost server accepted
  but never upgraded ends after detection plus the time to run one close. Its
  command, enqueued before the loss, runs on any server's worker; while the
  lost server's lease still reads `live` it completes and writes its record
  under the lost holder, and a survivor's pass after the lapse closes it as any
  other; once the lease no longer reads `live` it answers `inactive` and writes
  none.
- **A timed-out heartbeat keeps its previous deadline.** When PostgreSQL
  confirms it cancelled the renewal statement on timeout, the process warns
  and waits for the next scheduled heartbeat. Only a successful renewal
  grants more time. Repeated timeouts never postpone fencing.
- **A short outage of the database stops no server.** A renewal that fails
  because the database cannot be reached leaves the confirmed lease and its
  deadline as they are. At every heartbeat the process also asks the database a
  small query, each time on a new connection. Without a connection within 4 s
  and an answer within 5 s the database counts as unreachable; any answer, a
  refusal included, counts as reachable, so a slow or locked database never
  stops a server this way. A process whose database is still unreachable 40 to
  55 s after it last answered, a confirmed renewal or the small query, stops,
  and its players move to a server that reaches it. It asks once more before it
  stops, which in a silent outage adds up to 5 s, so the stop can come 60 s
  after the last answer. The limit is one heartbeat plus 30 s, so an outage of
  up to 30 s stops none; its random part keeps the servers from stopping at one
  moment (D1404).
- **A database that answers with a full disk, no memory or an I/O error**
  (SQLSTATE classes 53 and 58) also leaves the confirmed lease and its
  deadline as they are, and the warning names the error's code. Such a
  database answers the small query, so only the lease deadline stops the
  server.
- **A server that misses its lease is fenced as a whole.** A process stops when
  renewal is refused, an error other than these occurs, its database stays
  unreachable past that limit, or its monotonic clock reaches the send time of
  the last confirmed registration or renewal plus the lease, even with a renewal
  in flight. A fenced server stops its queue workers, closes every socket with
  `1012` `rtc-topology-delivery-lease-lost`, stops its background tasks and its
  HTTP server, closes the requests still open, and exits: 0, or 1 when a step
  failed or its deadline passed: 5 s when the database cannot be reached, else
  `RALLAR_SHUTDOWN_DEADLINE_MS`. While the process's monotonic clock keeps pace
  with the database's, as it does through a suspension of the process, the local
  deadline is never later than the database's expiry, so a process fences itself
  before a survivor closes its sockets; a renewal slower than the lease fences a
  live process.
- **A false positive:** a server that was slow and not dead, suspended past its
  lease, is treated as lost: a survivor closes its sockets' presence as
  `server-lost`, dated at the lapse, and the server fences itself when it runs
  again, before or as it reaches the database. Its clients reconnect through
  another server, as after any close they did not ask for, and are present
  again under their session ids on their new sockets; a send admitted in
  between does not expect them. The fenced process's own close of each socket
  is dropped by its lease check, and a second close of a generation already
  closed would end nothing. `api-v1-cluster-suspended-server-fenced` reads it
  end to end.
- **The lone restart:** with one replica, or a rollout that stops every process
  before it starts new ones, there is no survivor while the server is down,
  after a kill. Its replacement, a new process with a
  new holder id, closes the old process's sockets at its first pass once its own lease is live and the old
  lease has lapsed: within the configured detection window or one poll interval after the
  replacement's lease is live, whichever is later, each dated at the old
  lease's lapse. A client that reconnected to the replacement before that pass
  keeps its presence on its new socket; one that comes later was gone from its
  rooms from the pass until then and is present again once its page declares it.
  After an ordered stop the same holds for the delayed closes, 20 s after the stop
  or at the replacement's start, whichever is later.
- **Stated limits:** room presence declared without a socket ends by the lease its
  client named, 24 h when it named none and never later than that; a pushed change whose queued work the
  lost server had claimed can lag by the outbox lease, five minutes; once a
  socket's close is recorded, a delayed presence naming its generation that the
  generation policy admits is refused whatever its stamp (D793), and a replay of
  an already-recorded command or a no-op of that generation completes `inactive`
  (the same `200` and snapshot; the stored result and the metric differ), as the
  time rule already does at or before the close; three cases stay open, each
  ended by presence expiry: a presence naming the generation, stamped after the
  close's instant, that commits before the close is recorded, since the close's
  cleanup ends only presence connected and last heartbeated at or before that
  instant and a survivor enqueues, after confirming expiry, a close dated at the lapse,
  recorded when it runs; a presence the generation policy admits, stamped after
  the recorded close, naming a generation older than the one the session's close
  row records, as when two sockets of one session close newer first, as after a
  later socket of the session has closed too; and a presence naming a generation
  whose close row has been removed; when the whole host sleeps or its virtual
  machine is paused, the process's monotonic clock can stop with it, and the
  process then fences at its first refused renewal after it runs again, not at
  its local deadline; the client-state row's 30-day lease stays as a backstop.
- **Second close:** two survivors' closes of one record share their keys and
  are one entry each; a clean close and a survivor's close of one generation
  are two. Whichever runs first ends the rows and closes the presence guard. A
  close of a generation already closed completes as a no-op: it ends no row and
  leaves the first close's instant, reason and expiry.

#### Handover between API processes

When a session connects while another API process still holds an older socket of
it, the new process asks that process to close the socket and learns when it has
(`rallar-system/websocket/session-route/`, D1149). It writes no row. The
question, a claim, goes over the replica links and as a NOTIFY, and either is
enough. The answer, a release, goes back the way its claim came. A lost one of
either kind is made good by repeating the claim (D1420).

- **Who is asked:** after the connect's AppInbox commit and before the upgrade,
  one read (`readRtcTopologyStreamHoldingRows`) answers every live record of the
  session, with the other process that holds it, where that process has a stream
  row. It looks up
  one short key range per stream row, so its cost follows the number of
  processes, not of records. The direct predecessor alone would not be enough:
  its socket can close while an older one is open elsewhere. A record outlives
  its generation being superseded; only its own disconnect, a survivor's close
  or its expiry ends it. The read misses no older connection of the same scope:
  an older connect that commits later is answered `inactive` and writes no
  record. A session id used under two scopes has a session row in each, so there
  an older connect can still commit after the read. It finds the newer one's
  record and asks its process, which answers no older claim from before its own
  read on: the older route stays uncertain while the newer connection is open,
  and for the retention below after it closed.
- **Claim and release:** the claim names the new generation's number and the
  processes asked, and says whether its own socket is open as it is published.
  Every process that hears it closes its open socket of the session when that
  socket's number is lower. A
  process named in it answers with a release, in the same turn and only once
  that close was accepted: a release says that no older socket of the session is
  open there and none will open. A close that fails is reported, and the claim
  stays unanswered and is repeated. The closed socket's disconnect goes through
  AppInbox as after any close. A session that no other process holds sends
  nothing.
- **Which close:** `1000` `connection-replaced` where the newer connection is open;
  a browser stays away after it until its application connects again. Where the
  newer one is not open, because its upgrade failed or its socket closed again,
  the older socket gets `1012` `replacement-not-open`, after which a browser
  reconnects as after any close it did not ask for: the page would otherwise be
  left with no live connection anywhere. Two pages of one session then end with
  one open: each failed upgrade costs the other page at most one reconnect, at the
  pace of the failing page's own backoff, and the first one that opens ends it.
- **A successor that goes away:** a committed connect has replaced the older
  connections in the database, whatever becomes of its own socket. Its claim
  therefore outlives the socket, or an upgrade that failed, until no process is
  awaited any more or a newer connection is found (below). An older socket on the
  same process closes as the route refuses the connect its socket. A connect
  refused because this process knows of a newer one closes nothing. Where the
  newer one is elsewhere, its claim or the comparison with the database has
  already closed the older socket here;
  where it is a connect of this process, that connect closes the older socket
  by whether its own socket opens. Never claimed:
  a connect that never registered, because its predecessors could not be read or
  its process was stopping, lost its lease or took longer than the retention; one
  that commits after the route lost its outcome, for which the route only enqueues
  the abandon; and one whose process ends before its claim is heard. The
  comparison with the database closes the older socket then, on the same process
  too.
- **Comparison with the database:** each process, every 15 s, asks for each session
  it holds a socket or an unanswered claim of whether the session's row names a
  newer WebSocket connection (`createPSqlNewerWsConnectionReader`), and closes the
  older socket as a claim does. It reads 500 sessions a statement, one short range
  of the reversed-key index each, and the newest row counts where two scopes use
  the session id. No row, an ended connection of the same number, and a row an HTTP
  connect wrote are no newer socket and close nothing; so where an HTTP connect
  replaced the row of a newer WebSocket whose claim was lost, the older socket
  stays open. The row tells the two connects apart only by what the caller of the
  HTTP connect says of its connection: `transport` `ws` with a `connectionId` of its
  own, as the repository's recipes send it, is no socket, but `ws` with a
  `connectionId` equal to its `generationId` is what a WebSocket connect stores. It
  is taken for a newer open socket, and the older one closes with
  `connection-replaced` although no socket took its place.
  A statement that fails closes nothing and is made again 15 s later.
  The row says whether the newer connection still counts as open, which decides
  the close. It counts a connection as open from its commit, and one of a dead
  process until that process's lease lapses, so in those two windows the older
  page can be told `connection-replaced` for a socket that is not there. A newer
  page that was reconnecting tries again and brings the session back. One that was
  making its first connect does not: that connect fails and nothing retries it, so
  no page of the session is connected until its application connects again. Always
  sending `1012` instead is no way out: run without notices, two live tabs then took
  the connection from each other, 34 connects in 240 s.
- **Retention:** each process remembers the newest number it knows of a session
  for 120 s after it last claimed for it or heard its claim, and refuses a
  connect that began longer ago. It answers no claim below that number.
- **Lost notices:** an unanswered claim is repeated after 1, 2, 4 and 8 s and
  then each 16 s, one notice at a time. When a process dies, each session that
  left it for another therefore sends at most 11 notices until the lease lapses:
  825 for 75 sessions, where one a second would send about 9,000. A living
  process that never answers is sent one each 16 s until its record is gone.
- **No answer:** at most 5 s apart, the claimant reads what became of the
  connections it still awaits. It awaits the records it read at its connect, so a
  process that holds a newer connection of the session by now is not awaited for
  that one. A record that is gone ends the wait for its connection: a connect
  writes it once, and a disconnect deletes it only after its socket closed or was
  never opened, or as a survivor's close after the lease lapsed. A record that is
  expired but stored ends nothing. One that expired and was swept does, and its
  socket can still be open; but it expires no earlier than the login that every
  connection of the session id shares, the awaiting one too, and nothing is
  admitted after that.
  A lease that reads `lapsed` ends the wait for all of a process's connections, and
  so does `absent`: a connect commits
  only while its holder's stream row exists and is live, a process registers
  that row once and stops itself when a renewal does not find it, and retirement
  deletes it only long after its lapse.
- **The process's own lease:** a lapse ends the wait only because the process it
  names serves nothing from then on. A process resumed from a pause can go on
  with other work before it finds itself fenced, so each decision reads its
  lease deadline (`hasValidLease`). Past it, a connect that committed before the
  pause gets no socket and its disconnect is enqueued; a claim still closes an older
  socket but is not answered; and the view answers `lease-lapsed` for a connection held
  here, which no unicast is written to (below). That deadline
  counts from the send of the last confirmed renewal and the database's expiry
  from its execution, so it passes first, and another process waits 1 s more.
- **Who writes a live unicast** (D1254): the four places that write a live
  unicast to a session's socket ask the handover
  (`SessionRouteHandover.decideDelivery`, `session-route-delivery.ts`), which
  reads the view and nothing else: the RTC signal delivery, for a signal of its own client and one a replica link brought, a process's own unicast
  (`publishUnicastLiveWsNotice`), the local copy of a client's unicast, which
  asks again once its notice is published, and the subscriber that receives a
  published unicast (`filterEligibleLiveWsSessionIds`). Four other writers of a
  frame for one session do not ask it: a stored unicast sent from the outbox
  (`queue-box-pub-sub-bridge.ts`), the router's NACK to a sender
  (`rallar-server-ws-router.ts`), a view resync and topology replay. The process
  that holds the session's newest
  connection writes it there, also while it still awaits another holder
  (`awaiting-holders`): a frozen or dead predecessor does not hold a session's
  unicasts back. A process whose connection of the session is not the newest it
  knows of, or that has no open socket of it, writes nothing; the sender's process
  publishes the unicast, and a process that receives a publication only writes.
  A process whose own lease is not valid writes nothing to a connection it holds,
  publishes nothing for that session where it was the one to publish, and counts
  the refusal (`wsUnicastRefusedLeaseLapsedCount`); for a session whose socket it
  does not hold, it still publishes like any other process: it has nothing there
  to refuse. Its fence closes its sockets
  before it reads a frame, so no cluster run reaches the refusal, and unit tests
  hold it at the view and at each of the four places. Room, principal and broad
  audiences do not ask the route. The cost: a process that has not heard of a
  reconnect still holds the newest connection it knows of, so a sender connected
  to it reaches the old socket alone until that process hears the claim or its
  comparison with the database finds the newer connection, 15 s at most between
  two comparisons, and a sender on a third process reaches both sockets for that
  time (`docs/rallar-alm-limits.md`, Carriers).
- **Stopping:** a process whose delivery health failed, or that is stopping,
  answers no claim from then on, as it drops the other cluster notices. A stop in
  order closes its sockets and lets their disconnects run 20 s later, so a session
  whose claim it no longer answered waits for that and at most 5 s more, not for
  the lease.
- **Rolling deployment, and the two cases no time bounds:** a process of a version
  without this handover has no code that hears a claim or compares its sockets with
  the database. A session that left it for another process keeps its old socket for
  as long as that process runs and the client leaves it open. In a rolling
  deployment that is from the reconnect until the old process is stopped, which
  closes its sockets; the new connection's route is uncertain until that socket's
  disconnect has committed, 20 s after the stop, and at most 5 s more, or until the
  lease lapses. A session
  that moves the other way, to the older version, is not claimed: the process it left
  finds the newer connection by its comparison, within 15 s and one read.
  The other case needs three things: the newer WebSocket's claim is never heard,
  because its process ended first or the older socket's process hears no notice; an
  HTTP connect of the session is stored over that WebSocket's row; and the older
  socket is still open. The comparison then finds a row that names no socket and
  closes nothing. In a rolling deployment it can come up as the claiming process
  ends, and it ends when the older socket's own process is replaced. The client's own
  close ends either case earlier, and a newer WebSocket connect the second one.
- **How long two sockets of one session can stay open**, and what ends it:

  | Cause                                                                                | At most                                       | Ended by                                 |
  | ------------------------------------------------------------------------------------ | --------------------------------------------- | ---------------------------------------- |
  | None: the claim is heard                                                             | milliseconds                                  | the claim                                |
  | A claim is lost                                                                      | 1 s, 3 s or 7 s as one, two or three are lost | its repeat                               |
  | The older socket's process hears no notice, or the newer connection is never claimed | 15 s and one read; 15 s more per failed read  | the comparison with the database         |
  | The older socket's process cannot reach the database                                 | the lease, 2 min                              | its own fence                            |
  | That process is frozen                                                               | until it resumes or is killed                 | its own fence, which comes first         |
  | That process is of a version without the handover                                    | no bound                                      | its stop, or the client                  |
  | A newer WebSocket's row was replaced by an HTTP connect and its claim is never heard | no bound                                      | its stop, the client, or a newer connect |

- **How long the new connection's route stays uncertain**, and what ends it. A
  live unicast is written to the new connection meanwhile too, so messages reach it from
  its opening on in every case below. The uncertainty tells only for how long a claim is
  repeated.

  | Cause                                               | At most                                                                             | Ended by           |
  | --------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------ |
  | None: the claim is answered                         | milliseconds                                                                        | the release        |
  | A claim or a release is lost                        | 1 s, 3 s or 7 s as one, two or three are lost                                       | the repeated claim |
  | The old process closed the socket and cannot answer | the old connection's disconnect, then 5 s                                           | its record is gone |
  | The old process stopped in order                    | 20 s, the old connection's disconnect, then 5 s                                     | its record is gone |
  | The old process hears no notice                     | 15 s for its comparison, the disconnect, then 5 s                                   | its record is gone |
  | The old process was killed or is frozen             | the lease, about 2 min ([D1132](../../../docs/decisions/alm/d962-onwards.md#d1132)) | the lapse          |

- **One process:** without PostgreSQL pub/sub there is no other process, no
  notice and no lease to judge by.

### WebSocket connects, their tickets and their closes

One ticket opens at most one connection. Two rows decide a connect, and the
generation id decides what a close ends:

- **The ticket row** decides whether a connect can still open. The connect's own
  transaction deletes the row at the revision it read, so a connect delivered
  again, or run after its ticket was spent, completes `ticket-rejected`.
- **The client session row** decides which connection is newer. It holds the
  `generationVersion` of the ticket that opened it, the inbox row number of the
  ticket's issue request. A connect with no greater number than another stored
  generation completes `inactive`, also when that generation is disconnected.
  No process's clock and no generation id takes part.
- **The generation id** decides what a close ends. A close ends only the
  generation it names, so it never needs an order against another one.

There is no client close guard. A registered socket's close always follows its
own committed connect. The one close that may not is the upgrade route's, when
it never saw the connect's outcome. That close is
`CLIENT_AUTHORISED_WS_CONNECT_ABANDON`, which names the ticket too. It reads the
stored ticket row first, expired or not:

- the row is still the presented ticket: the connect has not committed. The
  abandon deletes the row as a connect does, and exactly one of the two commits;
- the row is gone, or holds the ticket issued again: the connect has committed or
  never can. The abandon is then the ordinary disconnect of its generation.

A ticket is derived from its request id and session, so repeating the request
after its finished inbox row expired stores the same digest again. The connect
and the abandon therefore carry the `ticketIssuedAtEpochMs` the route read, and
`isPresentedWsTicket` compares it for both.

Group presence keeps its own close guard, `ws-session-close-high-water`, and its
own order.

A process keeps no order between closes: its WebSocket lifecycle writes each
generation's close once, whichever others wait.

## Current-value boundaries

Unknown input is allowed only at a named decoder, validator, type guard, or
caught-error boundary. Persistence owners decode rows immediately before domain
decisions.

- `runtime-state/postgres/runtime-state-row-codec.ts` decodes revision, value,
  and expiry.
- State-event PostgreSQL owners use separate client and group row codecs.
- QueueBox uses `resource-inbox-row-codec.ts`; AppInbox separately validates the
  canonical logical command identity and decodes its `JsonWireValue` payload.
- App data requires an `AppDataValueCodec<V>` with exactly one current
  `schemaVersion`, `encode`, and `decode` implementation. A version mismatch or
  malformed value throws `AppDataCorruptionError`.
- CRDT, topology, RTC-RTT, auth, client, and group readers use their owning
  feature codec or validation module.

There is no runtime translation callback, predecessor key scan, dual read,
fallback decoder, or write-back conversion. Development and test databases are
recreated from the current schema bootstrap.

## Conditional state writes

`RuntimeStateRepositoryLike` exposes current reads, batched reads, ordinary
writes, and conditional revision guards. Authoritative state mutations use:

- conditional insert for creation;
- expected-revision upsert for update;
- expected-revision delete for removal or expiry;
- guarded batches when multiple runtime-state rows share one atomic authority
  decision.

The PostgreSQL adapter owns execution and row decoding under
`runtime-state/postgres/`. Batch reads are part of the required repository
contract; there is no capability probe or unsupported-repository fallback.
Concurrency-driven rereads remain because they are part of current correctness.

## AppInbox transaction boundary

The application entry, queue reservation, domain decision, and durable result
have separate owners:

- `AppInboxReservationClient` materializes commands that require a durable
  reservation before their current authority can be computed;
- `AppInboxQueueEntryWriter` writes current commands and wakes the owning queue;
- `AppInboxCommandClient` coordinates ordinary enqueue-and-wait calls, and
  reserve-and-wait calls whose volatile facts the winning reservation stores:
  authenticated group commands capture their ingress facts at enqueue,
  including the enqueue-instant timestamp, and every attempt reuses them.
  That timestamp only stamps: events, audit, outbox creation times and the
  skew checks on request timestamps. Each attempt samples its own lane
  instant (`attemptAtEpochMs`) for every time-based decision it makes
  (group expiry, session liveness, invite and join-code expiry, director
  eligibility, the snapshot its result reports) and for every TTL default
  or window it opens;
- `AppInboxResultWaiter` polls completion state and decodes the typed durable
  result;
- `AppInboxHandlerRegistry` registers exact command decoders and handlers;
- `AppInboxHandlerRunner` invokes registered handlers and classifies
  retryable versus terminal failures;
- the domain handler owns its read, compute, validate, and transaction-bound
  write;
- `AppInboxTransactionWriter` owns the SQL transaction, durable result, and
  reservation-fenced finalization.

Repository reads load the decision surface outside the write transaction. Only
`compute` and `validate` are pure. At write time, service write receives the
transaction and performs the first conditional authority guard before dependent
effects. The same transaction contains the current state/event/receipt,
`ResourceInboxRepository` outbox entry, typed result, and reservation
finalization.

Joins are the one command that shares a transaction (D1528). Players who join
one room together are let in up to 16 at a time:

- `GroupJoinCompanions` reads the joins that wait in the server's NEW-lane flight
  behind the running one, each for its own caller with its own session check. They
  end at the first waiting command of the room that is no join.
- `computeGroupJoinCompanions` admits them in order, each after the one before it,
  on the running join's reading of the room. It takes only joins that let their
  caller in. The others, and every join of a room with a schedule, run alone.
- The running join's transaction applies every mutation at successive group
  revisions, then finishes every row with its own result. `AppInboxTransactionWriter`
  keeps the finished rows, so their own turn in the flight runs no handler.
- A lost compare-and-set rolls all of them back. The running join spends one
  attempt, and the next one reads the others again, which spent none.
- After any other failure the others each run alone. So does a join past its tenth
  attempt. A failure that no attempt would retry is then a retry of the running
  join, so it is never given another caller's failure.
- A claim of a lapsed lease by another server fails the whole transaction on that
  row's attempt guard, as it does for one command.

- The writes of one transaction start in order without waiting for each other, so they
  share round trips. The transaction ends once all of them have settled.

The NEW and RETRY claims apply `GROUP_JOIN_PRECEDENCE` while they choose rows:

- A presence connect stays queued while an unfinished join of its room exists. One
  enqueued 15 seconds ago or earlier is claimed whatever still waits.
- While one server holds joins of a room, no other server claims more of that room's
  joins, so the joins do not compete for the room's row. A hold counts for 10 seconds
  after its claim: a server that stopped keeps nobody waiting longer, and the joins it
  held are claimed again once their lease ran out, as any row is.

The rules read the room from the part of the
context id before `:caller=`, so a context id long enough to be stored as its bounded hash has
no room to compare and the rules leave it alone.

The current AppInbox policy permits 20 total processing attempts. A conflict or
retryable failure releases the reservation to QueueBox; the next attempt starts
from a fresh read. A terminal failure writes the sole current `AppInboxFailure`
shape to `resource_inbox_results`.

An AppInbox claim holds a 60 s reservation lease
(`APP_INBOX_RESERVATION_LEASE_MS`); both outboxes keep the five-minute default.
A claim that outlives its lease is reclaimed by the TIMEOUT lane for a new
attempt. A row whose release failed, as when the database goes out of reach
while it runs, is released again once the database answers (D1431).
There is no heartbeat and no lease renewal. The abandoned attempt's
late finish fails its attempt guard and rolls back, so a transactional handler
never commits twice, but a handler that writes its result outside its own
transaction may run again and replace that result. The work of one delivery must
therefore stay below the lease: long maintenance such as admin prune, CRDT
compaction and expired-session sweeps must run in bounded pages, one page per
delivery. `AppInboxHandlerRunner` gives each attempt a deadline the
configured margin below what remains of its claim's lease, counted from the
claim's selection on the dequeue clock (`attemptDeadlineMarginMs`, default
`DEFAULT_APP_INBOX_ATTEMPT_DEADLINE_MARGIN_MS`), so an entry that waited behind
others in its batch gets only the lease that is left. The API runtime refuses to
start when the margin does not lie strictly inside the AppInbox lease. An attempt
that has not claimed its deadline by committing when it falls due is abandoned as
a retryable `app-inbox-attempt-deadline-exceeded` failure with a
`handler-deadline-expired` timing event, so the serial lane serves its next entry
and the entry follows the retry path. The abandoned handler's own commit then
loses the claim and rolls back, and it records no late queue-retry line. A handler
that claimed its deadline and still ran past what remained of its lease, such as a
slow commit, is reported as a `handler-outran-lease` timing event.

The AppInbox deadline cannot interrupt an open transaction. On PGlite every
query shares one connection, so a transaction that never settles blocks the
lane's own release and every later query. API-v1 configures PostgreSQL's
`statement_timeout` at application connection startup (20 s by default).
PostgreSQL can cancel an individual statement, including a lock wait, and
the transaction wrapper rolls back on rejection. Pool acquisition
and time between statements do not count against this limit. Time between
statements has its own: `idle_in_transaction_session_timeout` (10 s by
default) ends the connection of a handler idle inside a transaction, a
suspended server's included, so its locks do not outlast it. That attempt
fails with SQLSTATE `25P03`, a retryable failure, and nothing it wrote remains.

**Limit: a command does not outlive a long partial fault.** While a queue can claim rows but its commands fail, for
example because a table they need is missing, each command uses its 20 attempts in about five and a half minutes and
ends `FAILED`. None of its writes remain. Its caller reads 503 with the code `app-inbox-retry-exhausted`, and so does
every repetition of the same request id for the finished retention (24 hours by default), also after the repair. A new
request id runs the command again. An operator can read the row through the admin routes but has no action that runs it
again. A database that cannot be reached at all costs a waiting row no attempts, since no row can be claimed; a row
claimed before has used that one. Only such a failure of the server pauses a queue; a missing table does not (D1454).
`APP_OUTBOX` rows have the same 20 attempts and no caller.

## Outbox and publication boundary

`APP_OUTBOX` and `WS_OUTBOX` are semantic intents written with authoritative
state. Logical WebSocket audience resolution happens only after commit.
QueueBox worker wake-ups may reduce latency, but durable rows remain authority.

Client, group, topology-config, CRDT, and admin writers place their dependent
outbox work in the same transaction as their first guard and durable result.
The worker later resolves current recipients or executes the named downstream
capability.

The RTC topology work handler has a separate ResourceInbox/QueueBox attempt
boundary. It repeats its full topology read/compute/validate/write flow; neither
service owns the transaction or retry boundary. Publication-bearing work guards the
snapshot and inserts its immutable publication and durable delivery entry
atomically. Publication-null work may update guarded current state without
creating external fanout. A publication also carries its plan's record (`plan`,
null for a removal), which no browser receives. The store has one shape: a
store not wiped at deploy refuses the previous build's publication rows until
they expire and the runtime-state expiry worker evicts them, up to 24 hours.

Queue locks are coordination only. `FOR UPDATE SKIP LOCKED` is confined to
bounded ResourceInbox reservation, overdue retry, and timed-out reservation
recovery. Domain authority uses conditional row guards rather than queue locks.

### Row locks

One plain row lock is approved outside those three: the ALM dequeue commit's
hold on each claimed `resource_inbox` row it does not rewrite
(`lockObservedResourceInboxEntries` in
`queuebox/postgres/replace-observed-resource-inbox-entry.ts`, called from
`writePSqlAdmissionCommit` in `al-runtime/postgres/p-sql-admission-work-backend.ts`).
The maintainer approved it on 2026-11-29 (question 5 of
`plans/active/app-inbox-direct-writes-review.md`), and a review of it on the
same day recommended keeping it.

- **Invariant.** A dequeue commit writes its effects only if every claimed row
  it relies on but does not rewrite still holds exactly this attempt's claim
  when it commits: the same status, attempts, start time and content, and still
  live. The compare in the statement's predicate fails a commit whose claim
  moved; the lock keeps the row from moving between that compare and COMMIT.
  Timed-out reservation recovery skips locked rows, so it cannot reclaim the row
  in that window. Without the lock it could, and two attempts of one message,
  whose effect ids differ by attempt, would both commit.
- **Bounded hold.** The lock is taken after the commit's state statements and is
  followed only by SQL: one insert statement, one replace per rewritten row, and
  COMMIT. It holds the claimed rows of one sender's group commit, so it lasts
  about two round trips plus one per rewritten row.
- **Evidence.** The room-send cell (`apps/api-v1/scripts/perf/alm-room-send/`),
  five ordered publishers at 2 sends a second for 20 s, two runs at +0 ms and two
  at +5 ms on local PostgreSQL 16: 789 commits held a claimed row and none failed
  on the hold; no deadlock and no lock wait over 20 ms; the lock statement's
  server time at most 3.4 ms; rows held per commit 1.03 on average and 2 at most;
  the lock held until commit at most 17.4 ms at +0 ms and 36.9 ms at +5 ms. The
  cell never lets a lease lapse, so these runs measure the lock's cost, not how
  often the race it closes occurs. A guarded no-op update of the claimed row
  would lock the row the same way and also write a row version; `SKIP LOCKED` on
  the hold would only add conflicts with lockers that do not move the row; a
  compare on the rewritten rows alone misses the reclaim.
- **Review condition.** Revisit the lock when any of these happens: a measured
  run shows hold conflicts above 1% of held commits, or any deadlock or lock wait
  on `resource_inbox`; any claimer of reserved rows stops using `SKIP LOCKED`, or
  a new writer of claimed rows appears that waits on locks; anything other than
  SQL statements is placed between the lock and COMMIT; the dequeue re-reads its
  claimed entry instead of handing the claim to the commit; the ALM transport
  stores move under AppInbox.
- **Pinning test.**
  `packages/tests/shared-server/integration/postgres/al-admission-claimed-row-hold.test.ts`
  holds a dequeue commit open after its hold on real PostgreSQL, runs timed-out
  recovery with no lease left, and expects it to reclaim nothing until the
  commit ends and the row afterwards. It fails when the lock clause is removed.

## Durable topology replay

Every API process owns an ephemeral topology delivery stream. Sequence numbers
are monotonic only within one publisher stream. Every consumer owns one cursor
per publisher; cross-stream sequence comparison has no authority meaning.

### Append

`rtc-topology-delivery-stream-service.ts` acquires and maintains the publisher
lease. A publication append advances the publisher HEAD and inserts the exact
next delivery-log row. A lost publisher lease is a health failure rather than a
silent alternate path.

### Drain

`RtcTopologyReplayService` is single-flight. Startup, one-second anti-entropy
polls, database notifications, and local commits only request work; they do not
process entries inline. Each turn uses bounded pages through
`RtcTopologyReplayDrain` and `RtcTopologyReplayPageStep`.

For each publisher, replay reads from the consumer cursor toward current HEAD,
validates contiguous sequence and exact payload shape, invokes the entry
step, and advances the cursor transactionally. An entry step validates
the immutable publication but reloads current topology before delivery, so an
old publication never becomes current authority.

A capture answers `released` when, since the consumer's discovery, stream
maintenance on any server released its cursor on a lapsed publisher that
retains nothing, or retired that publisher. The turn skips the publisher, and
the next discovery gives a kept stream its cursor again. An absent cursor on any
other publisher is corruption. A cursor insert, at start or in discovery, reads
the publisher streams before its statement-end foreign-key check, so a
retirement that commits in between refuses it with a violation of
`rtc_topology_replay_cursor_publisher_fk`. On that violation alone the
repository reruns at once, up to three attempts: at start the insert statement,
in discovery its whole transaction (lease check, insert and cursor read). A
violation that outlasts them refuses with the database's own error.

A failure in the first turn rejects the service's start. A later turn that fails
logs a warning with the error and the publisher stream it was reading, or says
it failed before reading one, and writes nothing; the next wake or poll runs the
next turn. An entry step that throws, and so stalls its publisher, logs the
same kind of line naming that publisher. Turns run on the one-second poll and on
every notification and local-commit wake, so a stream stuck on one entry fails
many times a minute: each publisher stream, and discovery on its own, logs its
first failure at once and then at most one line a minute while it keeps failing.
That note is in memory only and bounded; a turn in which the publisher succeeds
clears it, so the next failure logs at once. A turn cut short by shutdown logs
nothing. A lost lease stops the service instead, through the health failure.

### Gaps and reconnects

`retained_from_sequence` is the first retained physical sequence. If a cursor
falls below that floor, replay performs current-state gap hydration before
advancing. Reconnect hydration batches briefly, reads current durable group
membership, presence, expiry, and topology, then fences the final send to the
same socket generation. Cached presence alone never authorizes hydration.

### Retention and retirement

Current replay policy is:

- 1 second anti-entropy polling;
- 100 entries per page;
- at most 10 pages and 1,000 entries per turn;
- 10 second stream heartbeats with a 120 second lease;
- 60 second compaction scheduling;
- 1,000-row compaction pages;
- 24 hour delivery-log retention.

Compaction verifies physical contiguity under the stream guard, removes only
expired prefix rows, and atomically advances the retained floor. Retention is
not cursor-pinned; gap hydration is the correctness boundary for a lagging
consumer. Maintenance retires expired consumer cursors. In the run that first
releases the caught-up cursors on it, it deletes a lapsed stream with no log
rows and no cursor only when both hold:

- its lease lapsed at least 120 s ago (`retireAfterLapseMs`), longer than the
  60 s AppInbox reservation lease, so a connect the lost process accepted
  before its loss has committed its holder record first;
- no live WebSocket connection holder record names the stream as its holder,
  since that record's sessions still wait for a survivor's close, unless the
  lease lapsed more than 24 h ago (`holderRetentionCapMs`), after which a stuck
  record no longer holds it.

The API runtime refuses to start when the retirement floor does not exceed the
AppInbox reservation lease, as it does when the loss bound above is exceeded.

## Expiry and maintenance

- `RuntimeStateExpiryWorker` deletes expired runtime-state rows every 60
  seconds, retries failed runs after 10–20 seconds, and excludes RTC-RTT
  namespaces whose receipt-family cleanup has its own invariant-aware owner.
- Runtime-state reads also treat expired rows as absent, so periodic eviction
  is storage maintenance rather than liveness authority.
- ResourceInbox maintenance deletes expired entries every 15 seconds. Active
  reservation and retry queries also exclude expired rows.
- ResourceInbox reads drop expired rows on the instance's clock, but the
  maintenance sweep deletes on the database's
  (`expire_ts <= now() at time zone 'UTC'`), so with that clock ahead a read can
  find gone a row its own clock still reads as live. A reader that must tell such
  a row from a lost one asks `readExpiryReached`, the sweep's predicate on one
  instant in one autocommit statement, and only on that path; the ALM outbound
  canonical reads do (`packages/shared/alm/outbound/README.md`, "Canonical
  message storage").
- App-data stores may derive `expireAt` from a fixed TTL or current typed value;
  optimistic revision guards protect refreshes from stale expiry writes.
- Room and player events are removed under `rallar-system/state-events/retention/` (D1472). Once a minute
  each API process names one `STATE_EVENT_RETENTION` command for each event table, and the inbox keeps one. It
  removes at most 1,000 events past their kept time in its AppInbox transaction. A receipt names its event, so
  the kept time is at least a day longer than the finished AppInbox retention.
- The shared documents of a temporary room go with it: `GROUP_RETENTION_RECONCILE` deletes them whole, five with
  each command, before or with the room's retirement seven days after it was archived or its owner deleted it. The first
  write of each page compares and sets the room's row. The room's layout rows go in the same transaction as the room,
  and so do the player, devices and friends profile of each guest who can play in that room only.
- Erasing a document (`destroy-document`) deletes its updates and snapshots in the transaction that marks it `destroyed`. The row
  keeps its append position, and its counts are zero.
- CRDT retention and quota policy are owned under `rallar-system/crdt/`, not by
  generic queue or runtime-state maintenance.
- Topology delivery compaction and stream/cursor retirement use the replay
  policies above.

## Validation

Run affected unit suites before integration and black-box gates:

```bash
npx vitest run packages/tests/shared-server/runtime-state
npx vitest run packages/tests/shared-server/rallar-system/app-inbox
npx vitest run packages/tests/shared-server/rallar-system/state-events
npx vitest run packages/tests/shared-server/rallar-system/topology/replay
npx vitest run packages/tests/shared-server/integration/postgres
npx tsc -p packages/shared-server/tsconfig.json --noEmit
```

Full mutation and replay acceptance uses:

```bash
npm run test:integration:postgres
npm run test:api-v1:black-box:memory
npm run test:api-v1:black-box:postgres:medium-scale
npm run test:api-v1:black-box:postgres:topology-replay
npm run perf:api-v1:state-write
node apps/api-v1/scripts/perf/compare-api-v1-state-write-results.mjs <baseline> <candidate>
```

The medium-scale gate retains 100 independently authenticated clients, five
groups, three PostgreSQL-backed API processes, and 10 client lanes plus 5
control lanes. Performance comparisons require environment-matched artifacts;
historical numbers are not a current baseline.
