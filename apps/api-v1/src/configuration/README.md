# API-v1 operational configuration

This directory is the only owner of API-v1 operational configuration. The process boundary reads
the committed defaults and one exact profile, translates the documented environment allowlist,
loads environment-only secrets, decodes the effective object, and returns one deeply frozen
snapshot. Every runtime consumer receives its required section directly. Consumers do not read the
process environment or add operational defaults.

Configuration is restart-only. Changing a resource or environment variable does not mutate a
running process. The precedence is:

```text
defaults-config.json
  -> selected profile JSON
  -> explicit environment overrides
  -> environment-only secrets
  -> exact decoding and cross-field validation
  -> immutable snapshot
```

The selector is `RALLAR_API_CONFIGURATION_PROFILE`. Absence selects `dev`; the only accepted values
are the exact, case-sensitive strings `dev`, `prod`, `prod-hardened`, and `prod-in-memory`. `prod`
uses production infrastructure; a new account needs the invitation code or an administrator, and the bundled demo logins are off (D1469).
`prod-hardened` always enables production hardening, admin-only registration, and disabled static
clients. Hardening is owned only by the selected profile.

## PostgreSQL application statements

`database.applicationPool.statementTimeoutMs` defaults to 20,000 milliseconds.
It accepts whole milliseconds from 0 (disabled) through 2,147,483,647.
The API and game servers pass it as PostgreSQL's `statement_timeout` when each
application connection opens. It takes precedence over the same URL parameter
on this pool. The listener retains its original connection settings. This
setting has no effect on PGlite or separately run migrations.

The limit applies to each read or write, including time spent waiting on
database locks. It excludes waiting for a pool connection. Each statement in
a transaction has its own limit. PostgreSQL enforces it, so a silent server
does not. The client also ends the room reads that RTC signals wait for at this
limit, or after 20 seconds when it is disabled; a server that does not answer
the cancel ends them 5 seconds later. Time spent waiting for a pool connection
counts for these reads. A cancelled statement raises SQLSTATE `57014`. Roll
back a failed transaction before reusing its connection.

`database.applicationPool.idleInTransactionTimeoutMs` defaults to 10,000
milliseconds, with the same range and the same scope: each application
connection of the API and the game servers opens with it as PostgreSQL's
`idle_in_transaction_session_timeout`. It ends a connection whose open
transaction has sent no statement for that long, as when the process is
suspended or its virtual machine is paused, and so frees the rows the
transaction locked. Keep it below `statementTimeoutMs`, so that another
server's statement waiting for such a row gets it before its own limit. The
suspended process, once it runs again, sees SQLSTATE `25P03`, its transaction
is rolled back, and the pool opens a new connection.

## Process liveness

The default `topology.delivery.leaseDurationMs` is 120,000 ms. The heartbeat runs
every 10,000 ms by default. Only a successful renewal extends the lease.
Which failed renewals keep the confirmed lease, and when a process with a slow
or unreachable database stops, is described from "A timed-out heartbeat keeps
its previous deadline" on in
[`persistence-and-replay.md`](../../../../packages/shared-server/docs/persistence-and-replay.md).
SQLSTATE `57014` also covers manual cancellation, so the service takes it for a
statement timeout only with severity `ERROR` and the message
`canceling statement due to statement timeout`; with any other message, a
localized one included, it stops the process.
Startup reports `holderLossDetectionMs` as lease + lapse margin + poll interval.
The default is 126,000 ms. Database stalls can delay the first successful poll.

## Public WebSocket authority

`RALLAR_API_BASE_URL` and `RALLAR_WS_BASE_URL` name the same public host, including any
non-default port. URL parsing normalizes hostname case and default ports; paths may differ.
The `prod-hardened` profile rejects a mismatch during configuration decoding. Other profiles
emit an `api-v1.configuration-warning` naming both hosts before runtime startup. Both the API-v1
and Relic server entrypoints use the same reporter. The comparison does not resolve aliases or
rewrite either address.

A separate SPA origin is expected and remains governed by CORS. Do not substitute the browser's
`Origin` header or an untrusted proxy header for the configured API authority. A reverse proxy's
public addresses belong in the two configuration settings, independently of the internal listen port.

An independently addressed API node can set `RALLAR_SERVER_CLOCK_PEER_ID` to a unique public
identifier. The browser reads `clockPeerId` from `/api/config` and verifies it on both HTTP and
authenticated WebSocket clock samples. If the setting is absent, clock samples use the existing WS
peer ID. Route both transports to the named node when using this setting.

## Replaced-layout overlap

`publicApi.rtcReplacedLayoutOverlapMs` (default 15 000, range 0 to 15 000) is how long an RTC browser
at least keeps admitting copies over the layout a promotion replaced. It forwards over that layout for the
first half of the bound, rounded down to a whole millisecond (so `1` forwards never), and two browsers
that applied the promotion up to that half apart refuse no copy of each other's. Both last longer while a
page of the room says that no newer layout works there yet (D1439). It is one value per
server, not per group, and it has no environment override: set it in a profile source. The ceiling is
the browser's 15 s connection grace, because the overlap ends when the old connection closes; a page that needs the old layout prolongs both. `0` keeps
routing on the accepted layout alone.

## Environment allowlist

[The environment reader](./read-api-v1-configuration-environment.ts) defines the complete allowlist.
`readProfileName` selects the profile, `ENVIRONMENT_SETTINGS` applies overrides, and `SECRET_SETTING_KEYS`
maps server secrets. The notes below explain selected settings. See the
[deployment guide](../../../../docs/environment-variables.md#appsapi-v1) for examples and requirements.

- Profile: `RALLAR_API_CONFIGURATION_PROFILE`.
- HTTP and public URLs: `RALLAR_HTTP_HOSTNAME`, `RALLAR_API_REPLICA_COUNT`, `PORT`, `CORS_ORIGINS`, `RALLAR_API_BASE_URL`,
  `RALLAR_WS_BASE_URL`, `RALLAR_WS_COMPRESSION`, `RALLAR_SERVER_CLOCK_PEER_ID`, `RALLAR_SHUTDOWN_DEADLINE_MS`. `RALLAR_HTTP_HOSTNAME`
  (`http.hostname`) is the bind address. No committed profile names it: the
  decoder binds every interface (`0.0.0.0`), as local dev, CI and containers
  need, and the Hetzner API replica and game server units set `127.0.0.1` because
  Caddy fronts them.
  `RALLAR_API_REPLICA_COUNT` (`http.replicaCount`, default 1) is the number of
  replicas behind one balancer: every per-client limit a source names is the
  fleet's, and the decoder gives each replica its share
  (`computeApiReplicaLimitShare`, rounded up, never below 1). No committed profile
  names the shutdown deadline (`http.shutdownDeadlineMs`): the decoder applies
  the shared Bun server default from `packages/shared-server/process`, and the
  hosted units set the variable with their `TimeoutStopSec`. Its drain (the
  deadline less 15 s) must outlast the HTTP idle bound.
  `RALLAR_WS_COMPRESSION` (`http.webSocketCompression`) is `dedicated` by default: Bun keeps one compression
  context per connection for what the server sends and one for what the client sends. `shared` keeps none between
  messages, for a host short of memory, and `off` negotiates no compression. A frame under 256 characters is sent as
  it is in every mode (`src/runtime/to-compressing-server-socket.ts`).
- Build: `RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`
  (`publicApi.build`), both or neither. Every clock answer states them as
  `build`, or `build: null` without them; the Hetzner API replica units set both
  from the checkout each rollout starts.
- Database: `RALLAR_SQL_BACKEND`, `RALLAR_PGLITE_DATA_DIR`,
  `RALLAR_PGLITE_SCHEMA_INIT`, `RALLAR_DB_PUBSUB`,
  `RALLAR_BLACK_BOX_PGLITE_SNAPSHOT_DIR`. `RALLAR_DB_PUBSUB=postgres`, which `prod` and `prod-hardened` set,
  requires the replica links below.
- Replica links: `RALLAR_REPLICA_LINK_LISTEN_HOSTNAME`, `RALLAR_REPLICA_LINK_LISTEN_PORT`,
  `RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS`, `RALLAR_REPLICA_LINK_CERTIFICATE_PATH`,
  `RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH`, `RALLAR_REPLICA_LINK_CA_PATH`. All six, or with `local` or `disabled`
  pub/sub none (`decodeReplicaLink`); a missing one is the issue `incomplete-replica-link` and stops the start.
- Authentication: `AUTH_REGISTRATION_MODE`, `AUTH_ADMIN_CLIENT_IDS`,
  `AUTH_STATIC_CLIENTS_MODE`, `RALLAR_LOGIN_IP_RATE_LIMIT`,
  `RALLAR_LOGIN_USER_RATE_LIMIT`, `RALLAR_REGISTRATION_IP_RATE_LIMIT`,
  `RALLAR_REGISTRATION_USER_RATE_LIMIT`,
  `RALLAR_AUTH_MAX_CONCURRENT_PASSWORD_DERIVATIONS`. The derivation bound
  (`authentication.maxConcurrentPasswordDerivations`) caps how many PBKDF2
  derivations (registration, login, a login's verifier upgrade, replay
  verification) run at once; it must
  be a positive integer. No committed profile names it: the decoder computes
  the host's logical cores minus one (at least one) from the core count every
  configuration reader supplies, and a profile or the environment variable
  overrides that.
- The [production controller](../../../../docs/production-deployment.md#game-workers)
  serves all private games on the `prod` profile. Explicit room, event and binding
  tables replace their defaults. Configuration checks and startup reject tables
  missing a required game binding or policy, and CORS lists missing a game origin.
- State API: `RALLAR_STATE_STRICT_READ_AUTH`.
- Only the dev profile with strict state reads supports party offers. Parties stay
  private until their leader publishes. The first 24 published candidates are checked against current blocks.
  A roster or leadership change withdraws the offer and clears its aliases.
- Matchmaking uses `RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON` for complete application overrides.
- Client sessions: `RALLAR_CLIENT_SESSION_DISCONNECTED_RETENTION_MS`.
- Room and player events: `RALLAR_STATE_EVENT_HISTORY_RETENTION_MS`, `RALLAR_STATE_EVENT_HEARTBEAT_RETENTION_MS`.
- `RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON` replaces the guest event policy table.
  Ordinary temporary rooms use `RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON` independently.
  Both policy tables support an optional `workspaceId` per application. When set,
  the API accepts creation requests only in that workspace. Event matching
  requires a workspace allowed by both policies.
  Each entry of `courtDestinations` states in `result` where the court's result comes from:
  `{"from":"room-save","authority":"...","namespace":"...","storeName":"..."}` when the game's server judges the
  match and saves it, or `{"from":"player-agreement"}` when every player of the match reports the same result to
  the room's move list. An event never shows the second kind as confirmed by the server.
  Its optional `minimumPlayers` is the fewest players a match may have. Without it the court needs every seat. Change it
  while no evening runs: a court launched before the change cannot be entered again.
  See [group settings](../../../../docs/environment-variables.md#realtime-topology-and-group-formation)
  for room limits, data bindings and tournament profiles.
- [Replica links](../../../../docs/environment-variables.md#replica-links) require all six settings together.
- Topology: `RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT`,
  `RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT`, `RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE`,
  `RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE`, `RALLAR_RTC_TOPOLOGY_MESH_PARAM_K`,
  `RALLAR_RTC_TOPOLOGY_MESH_EXIT_WIDTH`, `RALLAR_RTC_TOPOLOGY_TREE_EXIT_WIDTH`,
  `RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS`,
  `RALLAR_RTC_TOPOLOGY_RECOMPUTE_DEBOUNCE_MS`, `RALLAR_RTC_TOPOLOGY_RECOMPUTE_MAX_WAIT_MS`,
  `RALLAR_RTC_TOPOLOGY_RTT_REFINEMENT_MIN_INTERVAL_MS`,
  `RALLAR_RTC_TOPOLOGY_RTT_VIVALDI_DELTA_MS`, `RALLAR_RTC_TOPOLOGY_REPLAY`,
  `RALLAR_API_QUEUE_WORKERS`.
- AppInbox and observability: `RALLAR_APP_INBOX_MAX_ATTEMPTS`, `RALLAR_APP_INBOX_MAX_RETRY_DELAY_MS`,
  `RALLAR_APP_INBOX_CONFLICT_MAX_RETRY_DELAY_MS`, `RALLAR_APP_INBOX_PHASE_TIMING`, `RALLAR_APP_INBOX_NEW_LANE_CONCURRENCY`,
  `RALLAR_APP_INBOX_NEW_LANE_HELD_ROWS`, `RALLAR_APP_INBOX_WAIT_MAX_ELAPSED_MS`,
  `RALLAR_APP_INBOX_WAIT_RETRY_INTERVAL_MS`, `RALLAR_APP_INBOX_WAIT_MAX_RETRY_INTERVAL_MS`,
  `RALLAR_APP_INBOX_WAIT_JITTER_RATIO`, `RALLAR_APP_INBOX_FINISHED_RETENTION_MS`, `RALLAR_TIMING_LOGS`.
  No committed resource names the completion wait (`appInbox.completionWait.maxElapsedMs`): the
  decoder applies `API_MUTATION_COMPLETION_WAIT_MAX_ELAPSED_MS` from
  `packages/shared/api/mutation/api-mutation-completion-wait-max-elapsed-ms.ts`, the ceiling black-box recipes
  derive their mutation budgets from, and a profile or the environment variable overrides it.
- ICE: `RALLAR_ICE_MODE`, `RALLAR_ICE_RATE_LIMIT_REQUESTS`, `CLOUDFLARE_TURN_KEY_ID`, `METERED_APP_NAME`,
  `METERED_REGION`.
  The request allowance must be a positive integer and overrides `ice.rateLimit.requests`.
  All committed profiles retain 20 requests per 60000ms; cache lifetime remains 300000ms.
- CRDT: `RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON`.
- Granted WS topics: `RALLAR_GRANTED_WS_TOPICS_JSON`, overriding the top-level `grantedWsTopics` (empty by default).
  Each entry is exactly `{ topicId, typeId?, fanout, serverProducerIds }`: an `app.` or `room.` topic id, a fanout of
  `live-only`, `outbox` or `none`, and the server producers that may publish on it. api-v1 installs each as a
  room-scoped `participation: 'granted'` topic (D499): only principals holding a publication grant publish, only the
  live sessions of principals granted `subscribe` that subscribed to the topic receive, and an invalid entry rejects
  startup. A topic whose id starts with `room.granted.` is granted without an entry (D1515); an entry gives it its own
  fanout and server producers.
- Room-scoped WS topics: `RALLAR_ROOM_SCOPED_WS_TOPICS_JSON`, overriding the top-level `roomScopedWsTopics` (empty by
  default). Each entry is exactly `{ topicId, typeId?, fanout, allowsFast? }`, the first three decoded as a granted
  entry's are. api-v1 installs each with `scope: 'room'` and `participation: 'members'`: every member of the room
  publishes, and a send whose targets name no room `GroupRef` is refused `unauthorized`. `allowsFast: true` lets a page
  send with `reliability: 'fast'` on the topic, straight to the recipients and stored nowhere (D1425), and is taken only
  beside `fanout: 'live-only'`. A topic whose id starts with `room.fast.` or `app.fast.` allows that without an entry
  (D1522); with one, the entry decides. A topic id the granted list also names or that starts with `room.granted.`, or
  an invalid entry, rejects startup.
- WS capacity figures: `RALLAR_WS_CAPACITY_LIMITS_JSON`, overriding the top-level `wsCapacityLimits` (`{}` by
  default). The override replaces the whole `wsCapacityLimits` value of the configuration source, and that value is
  then merged over the defaults: a figure the source named and the override leaves out goes back to its default. The value is sparse over the WS server's limits contract: `{ connection?: {...}, sender?: {...} }`, exact
  keys at both levels, a rate always whole as `{ perSecond, burst }`. `decodeApiV1WsCapacityLimits` merges the figures
  it names over `WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS`, the one home of the ruled figures, and judges the result
  with `validateWsQueueBoxServerCapacityLimits`; an unknown key, a non-number, a half-given rate or a figure the limits
  refuse rejects startup. The figures are not divided by `http.replicaCount`: the gates' state is in memory on the
  server holding the socket, and a socket is on one server. Like every key here, a change needs a restart.
- Black-box token issue: `RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS`,
  `RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS`.

`appInbox.retry` owns three restart-only positive integer limits: `maxAttempts` (20 by default,
including the first delivery), `maxDelayMs` (30000 ms, the ordinary backoff base before ±20% jitter),
and `conflictMaxDelayMs` (1200 ms, a final delay ceiling only for classified optimistic conflicts).
The default conflict ceiling preserves the first 1000 ms backoff step including its positive jitter,
then bounds later conflict delays. Operators can tune either delay limit for their workload.
Both delay settings are bounded by the maximum supported durable window, 2592000000 ms (30 days),
so jitter and timestamp addition stay within their supported numeric range.
The corresponding environment overrides are listed above. Early backoff steps remain in force;
ordinary failures use the configured base cap, and conflicts additionally cap the resulting delay.
The attempt limit also governs work advertisement, claims and exhaustion recovery through the
same QueueBox policy. Command expiry can stop work before the attempt limit. Outbox policies are
independent and unchanged. Processes consuming the same AppInbox should use the same retry policy.

These secrets are read separately and never belong in committed JSON:

- `DATABASE_URL`
- `RALLAR_AUTH_CREDENTIAL_SECRET`
- `CLOUDFLARE_TURN_API_TOKEN`
- `METERED_API_KEY`
- [Nearby discovery secret](#event-invitations-and-nearby-discovery) (optional)
- `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET`
- `RALLAR_WEB_PUSH_VAPID_JSON`

Errors and startup summaries report only safe source names, paths, modes, URLs, origins, and applied
override names. They never contain secret values, credential-bearing database URLs, secret lengths,
or derived fingerprints.

## Event invitations and nearby discovery

The operational override `RALLAR_EVENT_INVITATION_SCOPES_JSON` enables guest pairing and
friend delivery independently of nearby discovery. The default list is empty. Set the same
array of distinct scope pairs on every replica, for example
`[{"applicationId":"rallar-table","workspaceId":"default"}]`.

Removing a scope disables new invitations, decisions and claims. It leaves existing event visits
under ordinary room moderation. Temporary room creation and event hosting retain their own policies.

To match two guest gatherings, set the same per-application matchmaking policy on every replica.
For example, the following value enables an activity with six lobby places and two two-seat courts.

```json
{
  "rallar-table": {
    "players": 2,
    "searchTimeoutMs": 120000,
    "confirmationTimeoutMs": 60000,
    "maxSearching": 256,
    "eventFormats": [{ "activity": "rotation", "capacity": 6, "courtCapacities": [2, 2] }]
  }
}
```

The application must also enable temporary rooms in `RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON`
and allow the event capacity and court count in `RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON`.
Only invitation scopes where the application can host guest events can use this search.
Keep strict state reads enabled for the lifetime of matched rooms. Omit `eventFormats` to disable
new guest searches independently of ordinary player matching and direct invitations.

Nearby discovery defaults to disabled. Set the same `RALLAR_NEARBY_JSON` deployment secret
on every participating replica so they agree on network matches. Its JSON object has two fields.

- `scopes` is a nonempty array of distinct `applicationId` and `workspaceId` pairs.
- `policy` requires a dedicated, randomly generated `secret` of at least 32 characters
  without leading or trailing whitespace and a `mode` matching the deployment.

Use `direct` only when the API accepts connections directly from visitors. Forwarding headers
disable matching for that request. Behind a proxy, use `trusted-proxy` and include
`trustedProxyAddresses` in `policy`, a nonempty list of distinct IP addresses of immediate
peers. Verify that each proxy overwrites `X-Forwarded-For` with a single observed client IP.
Other peers and forwarded chains cannot participate. Leave discovery off if the source of that
address is uncertain.

The network lookup rotates on the UTC hour. For one lease lifetime after that, searches and join requests
also match the previous hour's key, so a host stays visible until its next renewal.
A shared network address only helps find a gathering. Joining still requires admission.

## Configuration ownership

Import the specific owner directly. There is deliberately no configuration barrel, fallback
reader, compatibility alias, or legacy profile selector.

The owned memory RTC fixture sets a finite per-principal allowance: standalone governed
retention uses 101 (initial connect plus 100 reconnects), while governed default/all-scenarios
use 20. The supported combined three-case diagnostic uses 106 for Charlie (2 default,
3 all-scenarios, 101 retention); default plus retention uses 103. The fixture rejects
inherited operational overrides without a governed case locator, mismatched budgets and
contradictory case selectors before launching, and requires its own fresh API process.
These fixture values are fingerprinted in B06's existing configuration/source observation.
They do not change the product defaults or make earlier failed artifacts accepted evidence.
