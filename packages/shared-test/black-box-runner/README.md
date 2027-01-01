# Black-Box Runner Navigation Map

Provider-neutral JSON recipe runner for api-v1: HTTP, WS, RTC, ASSERT, SET,
PARALLEL and SERVER steps against managed or external servers. Recipes and their
matrix registration live beside the runner; formation-burst tiers and the
convergence gates are recipes in `tests/api-v1/`, registered in
`recipe-matrix.json`.

## Read First

1. [toApiV1BlackBoxEnvironment](./api-v1-black-box-run.mts#toApiV1BlackBoxEnvironment)
   builds the managed-server environment;
   [createApiV1BlackBoxExecutionToken](./api-v1-black-box-run.mts#createApiV1BlackBoxExecutionToken)
   scopes one invocation. The run entry manages memory or Postgres cluster
   topologies (primary 18080, secondary 18081, tertiary 18082) and writes
   per-server logs.
2. [parseApiV1BlackBoxArgs](./parse-api-v1-black-box-options.mts#parseApiV1BlackBoxArgs)
   resolves backend, profiles, and cluster-only selection; the managed
   cluster profile allow-list lives beside it.
3. [writeArtifacts](./scenario-black-box.ts#writeArtifacts) writes
   `report.json`, `events.jsonl`, `failures.json`, and `metadata.json` into
   the artifact directory after recipe execution; step `outputs` land in the
   report's `outputs` map (the formation tiers capture
   `GET /api/admin/operations/realtime` metrics there at T0/T1/T2).
4. Recipe registration is data: `recipe-matrix.json` binds each recipe to
   profiles, tiers, and required services; the formation-burst tiers are
   `api-v1-group-formation-burst-{small,medium,large}` and the convergence
   gate is `api-v1-state-medium-scale-churn` (constants pinned by
   `packages/tests/shared-test/api-v1-medium-scale-recipe.test.ts` — never
   weakened).
5. `tests/api-v1/api-v1-idempotency-contract.json` is the focused Tier 2
   three-node contract for strict path identity, equal replay, changed-intent
   conflict, caller/scope/document isolation, single-use races, and exact
   AppInbox/receipt/outbox completion.

## Boundaries

The runner owns recipe execution and artifacts; the black-box control
protocol and distributed-run contracts live in `../rallar-bb-test/`. Recipes
assert liveness and contracts. Storm quantities are captured in the run
artifacts and are not judged by the runner.

## Managed cluster proofs

The direct executables in [cluster-proofs](./cluster-proofs/) each create an
isolated PostgreSQL run database, migrate it, start three managed API processes,
assert delivery across processes, write a JSON proof, then stop the managed
processes and release the run database.

- `npm --workspace @ar-eye-hunter/shared-test run bb:api-v1:postgres:group-delta`
  runs [group delta delivery](./cluster-proofs/api-v1-group-delta-cluster-proof.mts#runGroupDeltaClusterProof).
  It writes `group-delta-cluster-proof.json` beneath the command's artifact
  directory and records the committed message and admitted audience.
- `npm --workspace @ar-eye-hunter/shared-test run bb:api-v1:postgres:auth-logout`
  runs [auth logout delivery](./cluster-proofs/api-v1-auth-logout-cluster-proof.mts#runLogoutClusterProof).
  A logs the session out, and the proof requires that the session's socket on B
  receives the committed notice and is then closed by the server with `1000` and
  `auth-logout`, while the unrelated C socket stays open. The proof closes no
  socket before that. It prints the two delays from the logout's `200`, to the
  notice and to the close on B, and writes them with the committed notice and
  the close into `auth-logout-cluster-proof.json` beneath its artifact
  directory; it bounds neither delay below its 10 s socket timeout.

- `npm run test:api-v1:black-box:postgres:view-push` runs
  [private view push and recovery](./cluster-proofs/api-v1-view-push-cluster-proof.mts).
  A is the only queue worker; B and C receive private account updates while a live
  same-room outsider receives room controls but no private view hint. C restarts
  with the same auth session and reads the committed change. B is suspended while
  its exact database LISTEN backend is terminated and a mutation completes on A;
  B then resumes and receives resync on its original WebSocket. The proof records
  the old/new backend IDs and zero socket closes in `view-push-cluster-proof.json`.
  Failures record the phase and socket diagnostics alongside managed process logs.
  The PostgreSQL Release Gate runs this proof and uploads its artifacts. Use
  `-- --artifact-dir=/absolute/path --run-id=label` for an explicit artifact location.

- `npm run test:api-v1:black-box:postgres:replica-link` runs
  [replica links](./cluster-proofs/replica-link/replica-link-cluster-scenario.mts): the three processes hold links
  over mutual TLS, with certificates the proof issues itself. Each process lists the other two up within 2 s of the
  newest one's registration, on the first start, on ten restarts of C and on a start after a kill; a killed C is
  listed down at once and leaves the lists when its lease expires, so one run takes about three minutes. It writes
  its measured times to `replica-link-cluster-result.json`. It runs in no lane.

- `npm run test:api-v1:black-box:postgres:rtc-signals` runs
  [RTC signals and fast messages](./cluster-proofs/rtc-signals/rtc-signal-cluster-scenario.mts) (D1425) from senders on A
  to recipients on A, B and C, all live in one room, which each message names (D1256). A fast message goes to one member
  or to the whole room. Each arrives once and in order: in a burst, while a recipient moves to another process and once it
  did, and while B is frozen, killed, or C is stopped in order. What is lost is counted for each link, no other recipient
  waits, and nothing sent while a process is frozen arrives when it runs again (D1488). A member that is removed gets and sends
  nothing more a second after the answer. For signals alone it also shows 60,000 characters, a flooded connection, a
  recipient that reads nothing, and 200 a second, where the database's own statistics show no more transactions and rows
  written than the same time without signals. One run takes about 90 s and writes `rtc-signal-cluster-result.json`. The PostgreSQL Release Gate runs it and
  uploads its artifacts.

Every managed API process with `RALLAR_DB_PUBSUB=postgres` gets the replica link settings it needs, with a private
authority and one certificate in the temporary directory, never in the artifacts; they are removed when the run's
process exits by itself; a run stopped by a signal leaves them. The script of the hosted servers
makes them, `scripts/hosted-rallar/controller/rallar-replica-link.sh`. A link listens
`RALLAR_BB_REPLICA_LINK_PORT_OFFSET` ports above its process (100 unless set). The recipe `api-v1-admin-operations`
expects the link mode of `RALLAR_BB_REPLICA_LINK_MODE`, which the runner sets for the servers it starts; for a server
of your own with links, set it to `mutual-tls`.

- `npm run test:api-v1:black-box:postgres:state-event-retention` runs
  [the removal of old room and player events](./cluster-proofs/state-event-retention/api-v1-state-event-retention-proof.mts). Three
  processes with every worker on start with the shortest allowed kept time, 25 hours, and 1,500 expired rows are
  written straight into each event table. The proof requires that 1,000 go with one minute's command and 500 with the
  next, one stored result for each table and minute, that the room's own events stay, that a repeated create gets its
  first answer, and that each process answers a cursor in the removed part with `410`. One run takes about two
  and a half minutes. No CI lane runs it.

- [The retirement of a temporary room](./cluster-proofs/room-retirement/api-v1-room-retirement-proof.mts) has no script of
  its own; the plan `plans/active/stored-data-cleanup.md` has its command. Guests play in one
  room and signed-in players draw in the shared document of another, on three processes with every worker on. The proof
  moves the moment of each archive back by seven days, then requires that only the marker of each room is left and that
  a late edit is refused and stores nothing. One run takes about three minutes. No CI lane runs it.

- `npm run test:api-v1:black-box:postgres:session-ownership` runs
  [single session ownership](./cluster-proofs/session-ownership/session-ownership-cluster-scenario.mts), which states what the
  session route must provide when a session connects again on another process (D1122, D1254), while a sender relays
  batches of RTC signals and fast messages, the latter to the session and to its whole room, to a session; both are live
  in one room, which each message names (D1256). Below, a message is any of the three. Its
  `lost-notices` scenario also states that a session's older socket, open on a process nobody told, takes no
  client-state frame once the session has its newer connection (D1154): none of the session's own renames, and no
  co-member view of a rename a member of its room makes. It also states that what a sender connected to that process
  sends until the close arrives at most once, on the old socket (D1254), and that what it sends while its links are down
  is counted and reaches no socket, also not when they are up again (D1259). One run takes about nine minutes: the three
  process faults (`pause-past-expiry`, `restart`, `partition`) each wait out the 126 s after which a process's lease
  is provably lost. The PostgreSQL Release Gate runs the twelve others and uploads their artifacts, about four
  minutes:

  ```sh
  npm run test:api-v1:black-box:postgres:session-ownership:short
  ```

  The three long ones run in no lane. Run them by hand before merging a change to the handover, the lease or the
  fence:

  ```sh
  SESSION_OWNERSHIP_SCENARIOS=pause-past-expiry,restart,partition npm run test:api-v1:black-box:postgres:session-ownership
  ```

  `SESSION_OWNERSHIP_SCENARIOS` carries out only the scenarios it names, or with the one word `short` those that wait
  out no lease; such a run prints `FILTERED RUN` and marks its evidence `filtered`. Unlike the other cluster proofs it
  runs the queue workers on every process (`queueWorkers: 'every-process'`), so a faulted process holds the work a
  production process holds. The scenarios, in five families:

  - handover (`session-handover-scenarios.mts`): the session reconnects on another process while its earlier socket
    is open, on two processes at once, and with a late disconnect of the earlier socket. Within a bound the server closes
    each socket the session left, no message arrives twice, and a batch sent after the handover arrives whole, once
    each, on the one remaining socket within a bounded number of attempts; a message sent during the handover may be
    dropped. Before the session route handover, the server closed no socket the session left, and stale-socket and
    simultaneous-reconnect failed. Delayed-close pauses A while the session connects on B and the proof closes the
    socket on A, so A enqueues that socket's disconnect only after B owns the session; the holder record of A's
    generation, read from the run's database, proves that the disconnect was withheld and that it then ran.
  - revocation (`session-revocation-scenarios.mts`): the session is logged out on A holding one socket there, or a
    stale socket on A and a current one on B, and the proof closes none of them, as a client that does not
    cooperate would not. It states the logout ruling D1141, each part a named violation: the server closes each
    socket (1000, `auth-logout`) within the bound, on A after the logout's 200 and without waiting for a logout frame, on B
    after the socket's `auth.session.logout` frame (`close`); A delivers no message after the 200
    (`serving-process receipt`); B delivers none after the socket's logout frame, by the order of the socket's
    frames (`peer receipt`); no message is relayed that A's socket sends after the 200 or B's after its
    logout frame (`relay after logout`). What B's socket takes or sends between the 200 and its logout frame is the
    ruling's stated limit; what it takes is recorded as a reading. A stale socket the server closed at the handover
    is recorded and the remaining sockets are judged. With every logged-out socket closed, none is open to send
    from, and `relay after logout` is recorded as not exercised.
  - process faults (`session-process-fault-scenarios.mts`): process B, holding the session's socket, is paused past
    its lease and resumed, crashed and restarted, or partitioned from the database, and the session moves to C.
    Messages arrive at most once, a batch sent once the loss bound has passed arrives whole on the new socket, and
    the faulted process sends nothing more to the socket it held and closes it. Until the loss bound has passed,
    in all three, the session's connect on C may be refused or held (it is made again until then) and a batch is
    held only to at-most-once: a restart of B proves nothing about the lease of the process that was killed.
    Pause-past-expiry guards the fenced resume: the socket paused B held must be open at the resume, durable
    client-state frames of the new generation must have been committed during the pause, and the socket then
    takes no frame. It was red before 6979daa (#1225), when resumed B wrote 7 frames to it (5 signals, the new
    generation's snapshot and event) up to 65 ms after the resume and closed it after 101 to 116 ms; it is green
    since, with no frame and a close within 25 ms. Partition guards at-most-once on a process that lost the
    database: a signal from a sender on the cut-off process reaches the socket there once. It was red before
    470e525 (#1236, D1142), when that socket took 34 to 45 frames for 5 signals; it was green after that, with 5 frames
    for 5. Since a message needs a read of its room (D1256), the cut-off process passes none on, and the socket takes 0. The
    partition is a TCP relay of the proof's own between B and PostgreSQL
    (`relays/proof-database-relay.mts`) that refuses B, so B's reads throw; `silent-database` below has a
    database whose reads hang. The managed `cut-database-sessions` fault ends the sessions once and does not stop the pool
    reconnecting, so it sustains no partition.
  - recovery without a notice (`session-recovery-scenarios.mts`): B, behind the same relay, holds the session's socket
    and the session moves to C. The relay knows the connection B listens on by its `LISTEN` and refuses it, or holds
    it back, while B's queries and lease renewals go on. The notices go over the replica links too (D1420), so a second
    relay (`relays/proof-link-relay.mts`) breaks the links of B for as long. Lost-notices: B hears nothing, closes the socket within 20 s
    all the same, and C stops awaiting B within 10 s of that close. Meanwhile a co-member renames its principal once
    and the session its own three times, all through B, and the socket B holds must take no client-state frame
    (D1154). B hears no notice, so only the
    rows B takes from the queue itself could reach that socket. Any of the three processes takes a row, and with all
    running B took between none and all of them, so A and C are paused (SIGSTOP) for the renames, about a second,
    and B takes all 13 rows. A pause that caught A or C inside a database transaction is made again, at most 20 times:
    its row locks would hold B up. The scenario reads the count from B's log (`outbox-direct-send` lines B published
    itself) and is a setup failure when it is zero, or when a rename did not reach C's socket before B closed the
    other. A rename B does not answer within 5 s is a setup failure too, and the cluster is given back with A and C
    running again. How long B took to send the rows, and whether the 6 s it has ran out, are readings. It was red
    with the refusal switched off: the socket took 12 frames of the 12 rows B sent.
    Unclaimed-stale-socket: C is killed before B hears of it. Planned-restart: B answers nothing and is stopped with
    SIGTERM; the session is served on C at once. B stores the disconnect of its socket to run 20 s later, so C stops
    awaiting B within 30 s of the close, long before B's lease lapses. Late-notices: the session returns to B before
    the claim of C reaches it, which must then close nothing. How long C awaits B is read from its claims on the
    notice channel, which it repeats while it does: a live unicast is written to C meanwhile too. Lost-notices and
    unclaimed-stale-socket were red before the claimant read holder records and each process compared its sockets
    with the database: the socket was still open after 20 s, and claims went on.
  - a notice that only the links bring (`session-linked-notice-scenarios.mts`): B, behind the relays, holds the sockets of
    two sessions, a sender on A sends each a signal and a fast message every 100 ms, and one session moves to C. B loses every NOTIFY
    (lost-notify), or its database answers nothing any more (silent-database); its links stay up. B closes the socket of
    the session that moved within 5 s, no message reaches both of its sockets, and none is lost, also not for the session
    that stays. Both were red while the notices went by NOTIFY alone: all of about 100 signals were on both sockets.
    Refused-notify: C, behind the relays, takes over a session from A, which was killed, and one from B. Its first claims
    are lost over the links, and its database refuses every NOTIFY of a claim (the relay spoils the text of that one
    statement). C repeats both claims, B closes the older socket within 5 s once the links are up, and C logs the outage
    once at its start and once at its end, with the number of notices it cost. It proves the repeats over the links:
    without them it fails, as B does not close the older socket in time. That a refused NOTIFY does not end the round of
    the repeats by NOTIFY is stated by a unit test (`session-route-linked-notices.test.ts`), as the links repeat apart
    from it.

  Every scenario is carried out, a setup failure is recorded apart from a property violation, and
  `session-ownership-cluster-proof.json` records the scenarios expected and, per scenario, its wall time, each
  socket's closes and frames by topic, each batch's deliveries and refusals, the scenario's own readings
  (generations, fault instants, frames after a resume, frames and closes around a logout frame) and any part of the property that
  was not exercised, which is named and fails nothing. A scenario missing from the results fails the run. A
  duplicated claim or release notice is not stated here; `packages/tests/shared-server/rallar-system/websocket/session-route/`
  states it.

All commands require an available PostgreSQL server. They use the runner's
local default connection unless `DATABASE_URL` selects another server.
The package `check:ts` command type checks these executable entries without
starting services.

The PostgreSQL Release Gate (`postgres-integration`) runs the group-delta and auth-logout proofs too, through
`npm run test:api-v1:black-box:postgres:group-delta` and `npm run test:api-v1:black-box:postgres:auth-logout`, and
uploads their artifacts.

## Server faults

A recipe names a fault against an API server its run manages with a `server` step:

| Step type                         | `request`                                | What happens                                                                                                                      |
| --------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `server.stop`                     | `target`, `mode` (`crash` or `graceful`) | The process ends.                                                                                                                 |
| `server.restart`                  | `target`                                 | A stopped server starts again under a log of its own (`<log>.restart-<n>`); the step ends when it is ready.                       |
| `server.suspend`, `server.resume` | `target`                                 | The process is paused, then continued.                                                                                            |
| `server.cut-database-sessions`    | `target`                                 | Every PostgreSQL session of the process ends, its notification listener among them; `actual.terminatedSessions` reports how many. |
| `server.restore`                  | none                                     | Every suspended server resumes and every stopped one restarts.                                                                    |

`target` is `primary`, `secondary` or `tertiary`, the order of the `RALLAR_API_BASE_URL` suffixes.

- [ManagedApiServerFaults](./server-faults/managed-api-server-faults.mts#ManagedApiServerFaults) applies a
  fault over the run's [lifecycle controls](./managed-api/with-managed-api-server-plans.mts). A fault the
  target's state cannot take is refused as a value (`not-running`, `already-running`, `already-suspended`,
  `not-suspended`, `unmanaged-target`, `no-database-sessions`) and fails the step.
- A recipe runs two processes below the lifecycle owner, so
  [withManagedApiServerFaultEndpoint](./server-faults/with-managed-api-server-fault-endpoint.mts#withManagedApiServerFaultEndpoint)
  serves the faults on a loopback port the system picks and the run hands its URL to recipes in
  `RALLAR_BB_SERVER_FAULTS_URL`. A recipes-only run manages no servers and sets no URL: its `server` steps fail
  without a request.
- [ServerFaultSteps](./server-faults/server-fault-steps.ts#ServerFaultSteps) runs the steps. A recipe that
  faulted a server and did not restore it has every server restored when it ends, passed or failed, so the next
  recipe of the matrix starts on a whole cluster.
- Each managed process names its database sessions `rallar-bb-api-<port>`
  ([toManagedApiDatabaseUrl](./managed-api/managed-api-database-sessions.mts#toManagedApiDatabaseUrl)); the
  session cut finds them by that name. PGlite backends hold no such sessions and refuse the cut.

A hosted run has no `server` step: the faults reach managed local processes only.

## Recipe execution and observations

- [scenario-black-box.ts](./scenario-black-box.ts) owns CLI execution and
  iteration. [readScenarioRecipeIncludes](./recipes/read-scenario-recipe-includes.ts#readScenarioRecipeIncludes)
  reads and expands includes before the recipe's variables and defaults are
  applied. [readScenarioWorkload](./recipes/scenario-workload.ts#readScenarioWorkload)
  owns bounded loop, soak, and seeded traffic expansion.
- [toExecutableInteractions](./recipes/to-executable-interactions.ts#toExecutableInteractions)
  translates recipes. [toRecipeStepAction](./recipes/to-recipe-step-action.ts#toRecipeStepAction)
  defines action precedence for both translation and strict preflight.
- [runBlackBox](./run-black-box.ts#runBlackBox) owns serial and
  bounded parallel execution, result collection, and final cleanup. Each step
  resolves fresh request values; correlation injection preserves the recipe.
  [runAssertInteraction](./execution/run-assert-interaction.ts#runAssertInteraction)
  computes comparison evidence before reporting validation failures.
  [computeParallelAggregateFailure](./expectations/parallel-aggregate-expectation.ts#computeParallelAggregateFailure)
  checks parallel aggregate expectations after child results have succeeded.
- [Scenario value decoding](./scenario-value-decoding.ts) narrows numeric,
  text and comparison configuration before assertion or report decisions.
  [Post-run assertions](./reports/scenario-post-run-assertions.ts) produce the
  final threshold outcomes. [Artifact selection](./artifacts/scenario-run-artifacts.ts)
  owns bounded event selection and typed index counters; the CLI supplies its
  captured artifact timestamp.
- [openWs](./execution/local-websocket-session.ts#openWs)
  owns bounded wire observations and scoped snapshot assembly. WS recipes
  inspect `completedSnapshot` after complete assembly; `observedSnapshotPage`
  permits detecting a leaked page even when its snapshot never completes.
  [WS count waits](./ws/wait-for-ws-message-count.ts) require an uninterrupted observation
  window for absence and count evidence. WS and RTC count waits use the same
  [count bounds](./expectations/wait-count-bound.ts#toWaitCountBound).
- [RtcClientProvider](./rtc-provider.ts#RtcClientProvider) owns transport calls
  and result reporting. [RallarBrowserSession](./browser/rallar-browser-session.ts#RallarBrowserSession)
  owns Playwright setup, browser events, runtime calls, and resource cleanup;
  [browser request translation](./browser/browser-rtc-requests.ts) computes
  send values from explicit payload, scope, and observed target sessions.
- [createRallarRemoteBrowserRtcProvider](./rallar-remote-browser-provider.ts#createRallarRemoteBrowserRtcProvider)
  runs RTC steps through the
  [control client](./remote-browser/rallar-remote-browser-control-client.ts#runRallarRemoteBrowserCommand),
  which returns HTTP, decode and timeout failures as values. Results must match run,
  agent, and command identity. A polling failure fails the active wait, and wait
  cleanup settles outstanding reads. The command and observation translations
  live under [remote-browser](./remote-browser/).

Transport/provider acceptance is test-runner evidence. It does not establish
complete ALM audience acknowledgement or application completion.
