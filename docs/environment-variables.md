# Environment Variables

This document inventories environment variables used by the apps in this
repository, plus the repository-level test and infrastructure variables that
drive those apps.

Last reviewed: 2026-08-28.

## Conventions

- Bun server apps read environment variables at runtime through `process.env`.
  Bun itself is the only env-file loader; no server imports `dotenv`. See
  [Bun server env files](#bun-server-env-files).
- Vite browser apps read variables through `import.meta.env`. Those values are
  embedded into the browser bundle and are public. Do not put production secrets
  in `VITE_*`, `API_*`, or any prefix exposed by a Vite app.
- API-v1 operational booleans accept only `1`, `true`, `0`, or `false`. Other
  processes own their own exact decoders.
- Comma-separated variables are trimmed. API-v1 rejects empty and duplicate
  entries at startup (a trailing comma fails); the black-box control server and
  headless worker ignore empty entries.
- Values from local `.env` files are intentionally not recorded here. Only
  variable names and behavior are documented.
- API-v1 and Relic select production behavior with
  `RALLAR_API_CONFIGURATION_PROFILE=prod`; use `prod-hardened` for Metered ICE, a required
  administrator and exact HTTPS origins as well. The black-box control process uses
  its separate explicit `RALLAR_PRODUCTION_HARDENING=1` switch. See
  [Production Env Hardening Checklist](./production-env-hardening-checklist.md).

## Bun server env files

Every Bun server (API-v1, the AR Eye and Relic game servers, and the black-box
control server) and every script that starts one follows one rule:

1. The process environment always wins. A value injected by systemd
   (`EnvironmentFile=`), CI, Playwright, or the shell is never replaced by a
   file.
2. Bun reads the files before any code runs. With no `--env-file` flag it reads
   the working directory's `.env`, then `.env.<NODE_ENV>`, then `.env.local`
   (skipped when `NODE_ENV=test`); a later file wins.
3. A script that needs files outside its working directory passes them as
   `--env-file` flags, lowest precedence first. That list replaces the automatic
   set, and a missing file is skipped. `--no-env-file` reads none.

The scripts that pass a list are root `dev:rallar:api` and `start:rallar:api`
(`.env`, `apps/api-v1/.env`, `apps/api-v1/.env.local`) and the Relic
`start`/`dev` scripts (`../api-v1/.env`, `../api-v1/.env.local`, `.env`,
`.env.local`). The full-stack Playwright API passes `--no-env-file`. Every other
server start, including the systemd units, reads its own working directory.
`packages/tests/repo/bun-server-environment-files.test.ts` pins the rule.

## Environment Files Found

None of these files is tracked; all are ignored by `.gitignore` (`**.env**`) and exist only as optional local
files. The variable lists below describe the expected contents, not a committed template. API-v1 profiles with
local ICE (`dev`, `prod-in-memory`) reject `METERED_APP_NAME` and `METERED_API_KEY`, so keep those out of env
files that local runs load, or set `RALLAR_ICE_MODE=metered` for that run.

| File                                     | Variables present                                                                                                                         | Notes                                                                                                                                                                                                                               |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env`                                   | `VITE_RALLAR_PROVIDER`, `VITE_RALLAR_API_BASE_URL`, `VITE_RALLAR_ROOM_ID`, `VITE_RALLAR_USERNAME`, `VITE_RALLAR_PASSWORD`, `CORS_ORIGINS` | Read from repo root by some Vite and root scripts. `apps/rallar-black-box` now exposes only `VITE_*` values to the browser bundle. API-v1 may receive this file through root npm scripts.                                           |
| `apps/api-v1/.env`                       | `METERED_APP_NAME`, `METERED_API_KEY`, `DATABASE_URL`, `CORS_ORIGINS`                                                                     | Read by Bun when API-v1 runs from `apps/api-v1`; also listed by `dev:rallar:api`, `start:rallar:api` and the Relic scripts.                                                                                                         |
| `apps/api-v1/.env.local`                 | `METERED_APP_NAME`, `METERED_API_KEY`, `DATABASE_URL`, `CORS_ORIGINS`                                                                     | Local override, read after `apps/api-v1/.env` by the same starts.                                                                                                                                                                   |
| `apps/rallar-black-box/.env.local`       | `VITE_RALLAR_PROVIDER`, `VITE_RALLAR_API_BASE_URL`, `VITE_RALLAR_ROOM_ID`, `VITE_RALLAR_USERNAME`, `VITE_RALLAR_PASSWORD`, `CORS_ORIGINS` | Present, but current `apps/rallar-black-box/vite.config.ts` uses repo-root `envDir`, so this file is not loaded by Vite unless the config changes or variables are exported by the shell. Only `VITE_*` values are browser-exposed. |
| `apps/relic-hunter-server-v1/.env.local` | `METERED_APP_NAME`, `METERED_API_KEY`, `DATABASE_URL`                                                                                     | Read last, and so winning among files, by the Relic `start` and `dev` scripts.                                                                                                                                                      |
| `apps/relic-hunters-v1/.env`             | `API_BASE_URL`                                                                                                                            | Loaded by Vite for the Relic Hunters browser app.                                                                                                                                                                                   |
| `apps/relic-hunters-v1/.env.local`       | `API_BASE_URL`                                                                                                                            | Local Vite override for the Relic Hunters browser app.                                                                                                                                                                              |

## apps/api-v1

API-v1 is a Bun/Hono server. Its env files follow
[Bun server env files](#bun-server-env-files).
The full-stack Playwright Postgres API loads no env files (`--no-env-file`): it requires `DATABASE_URL` in the launching
environment and takes `RALLAR_ICE_MODE` (and, for `metered`, the `METERED_*` variables) only from
there; unset means the profile's local ICE.

API-v1 reads its environment once at startup, applies it to one committed
profile, validates the complete result, and passes a deeply frozen snapshot to
the runtime. Configuration is restart-only. The precedence is:

```text
defaults-config.json
  -> selected profile JSON
  -> explicit environment overrides
  -> environment-only secrets
  -> exact decoding and invariant validation
  -> immutable runtime snapshot
```

`RALLAR_API_CONFIGURATION_PROFILE` accepts only the case-sensitive values
`dev`, `prod`, `prod-hardened`, and `prod-in-memory`. Absence selects `dev`;
`prod` uses production infrastructure without open registration or the bundled demo logins, while
`prod-hardened` always enables hardening. API-v1 hardening is owned only by the selected profile.

The [API-v1 environment reader](../apps/api-v1/src/configuration/read-api-v1-configuration-environment.ts)
defines the complete allowlist. Look up a profile override in `ENVIRONMENT_SETTINGS` and a
server secret in `SECRET_SETTING_KEYS`. The sections below explain how to configure them.

Keep `DATABASE_URL`, `RALLAR_AUTH_CREDENTIAL_SECRET`, `METERED_API_KEY` and
`RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET` in the process secret store. The optional
`RALLAR_WEB_PUSH_VAPID_JSON` belongs there too. It enables Web Push for court alerts and
must contain exactly `subject`, `publicKey` and `privateKey`. Use a `mailto:` or HTTPS subject
and a matching VAPID key pair. Omit this secret to leave push disabled. Keep all secrets
out of committed profiles and browser builds.

`ENVIRONMENT`, the unprefixed server `API_BASE_URL`, formation damping
variables, dissemination mode variables, and old web-config resources are not
read; API-v1 ignores them silently. There are no aliases or transitional
readers.

### Server

Set `RALLAR_SERVER_CLOCK_PEER_ID` when a browser should verify that HTTP and WebSocket
clock samples come from a specific API node. See
[public WebSocket authority](../apps/api-v1/src/configuration/README.md#public-websocket-authority).

| Variable                             | Required          | Default          | Usage                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------ | ----------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALLAR_API_CONFIGURATION_PROFILE`   | No                | `dev`            | Selects one exact committed profile.                                                                                                                                                                                                                                                                                                                                                                                             |
| `RALLAR_API_REPLICA_COUNT`           | No                | `1`              | API processes serving one fleet behind one balancer. Each enforces its share of every per-client limit (rate limits, group admission and other quotas, the password-derivation bound): the configured limit divided by this count, rounded up, never below 1. The Hetzner replica units set it from the replica list.                                                                                                            |
| `RALLAR_HTTP_HOSTNAME`               | No                | `0.0.0.0`        | HTTP bind address. Every interface by default, as local dev, CI and containers need; the Hetzner API replica and game server units set `127.0.0.1` because Caddy fronts them.                                                                                                                                                                                                                                                    |
| `PORT`                               | No                | Profile/defaults | HTTP listen port from `1` through `65535`.                                                                                                                                                                                                                                                                                                                                                                                       |
| `RALLAR_SHUTDOWN_DEADLINE_MS`        | No                | `60000`          | Bound on the whole stop after SIGTERM/SIGINT, or after any RTC topology health failure; past it the process exits 1. A server that stops because its database cannot be reached waits 5 s at most. On a signal the HTTP drain is force-closed 15 s before it, and that drain must outlast the HTTP idle bound or startup is rejected. The hosted units set it with `TimeoutStopSec` 10 s later. The control server reads it too. |
| `CORS_ORIGINS`                       | No                | Profile/defaults | Exact comma-separated browser origins. Hardened production requires exact HTTPS origins.                                                                                                                                                                                                                                                                                                                                         |
| `RALLAR_API_BASE_URL`                | No                | Profile/defaults | Canonical public HTTP API URL.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `RALLAR_WS_BASE_URL`                 | No                | Profile/defaults | Canonical public WebSocket URL.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `RALLAR_WS_COMPRESSION`              | No                | `dedicated`      | `permessage-deflate` on every WebSocket. `dedicated` keeps one compression context per connection in both directions (fewest bytes, about 0.35 MiB per connection); `shared` compresses each message on its own (little memory, more bytes); `off` negotiates none. Other values reject startup.                                                                                                                                 |
| `RALLAR_BUILD_ID`                    | With the next     | None             | The full commit id the process was started from (`git rev-parse HEAD`), stated as `build.id` on every clock answer: `GET /api/time` and the socket clock reply. Both or neither; without them it states `build: null`. The Hetzner API and game server units set both; see [Page build](#page-build).                                                                                                                            |
| `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS` | With the previous | None             | That commit's committer time in epoch milliseconds (`git show -s --format=%ct HEAD` times 1000), stated as `build.committedAtEpochMs`; it orders two builds whose ids differ.                                                                                                                                                                                                                                                    |
| `RALLAR_STATE_STRICT_READ_AUTH`      | No                | Profile/defaults | Applies full-state read authorization to client/group list, snapshot, and event reads. SPA statistics retain independent route-local authentication and group-policy checks.                                                                                                                                                                                                                                                     |

The two public URL settings must have the same normalized host, including non-default ports.
`prod-hardened` rejects a mismatch at startup; other profiles log a warning. The browser also
checks the resolved WebSocket destination against the API request host before acquiring a ticket.
For reverse proxies, advertise the public proxy authority rather than an internal listen address.
The SPA may use a separate origin when its API base URL points directly to the public API.

### Page build

Each browser app's Vite build (`ar-eye-hunter-v1`, `relic-hunters-v1`, `rallar-black-box`,
`rallar-black-box-headless`, `dropworks`, `grumpy-town`) reads the same two build variables and
bakes them into its pages (`getPageBuild` in
[`page-build.ts`](../packages/shared-web/browser/page-reload/page-build.ts)), spelled
as the API reads them. `deploy.yml` and the Hetzner SPA build pass both from the checkout; a build
without them bakes in none, and a build with one alone or an invalid one fails.

### Database

| Variable                    | Required                                                                                                           | Default                                                                                | Usage                                                                                                                                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALLAR_SQL_BACKEND`        | No                                                                                                                 | Profile-owned                                                                          | Selects SQL backend. Supported values: `postgres`, `pglite-memory`, `pglite-file`.                                                                                                                                                                                           |
| `DATABASE_URL`              | Required when the resolved database mode is `postgres` (`prod`, `prod-hardened`, or `RALLAR_SQL_BACKEND=postgres`) | None                                                                                   | Absolute `postgres:` or `postgresql:` URL used by runtime repositories and Prisma. Ignored by PGlite modes. If the URL contains `schema=...`, API-v1 converts it to `search_path=...` for `postgres.js`.                                                                     |
| `RALLAR_PGLITE_DATA_DIR`    | Required for `RALLAR_SQL_BACKEND=pglite-file`                                                                      | Profile-owned: `memory://`                                                             | PGlite storage location. `pglite-file` requires a filesystem path and rejects `memory://`; `pglite-memory` accepts only `memory://`; `postgres` rejects any explicit value.                                                                                                  |
| `RALLAR_PGLITE_SCHEMA_INIT` | Must be `disabled` with `postgres`                                                                                 | Profile-owned: `auto` (`dev`, `prod-in-memory`); `disabled` (`prod`, `prod-hardened`)  | PGlite schema bootstrap mode. Supported values: `auto`, `disabled`. It does not follow `RALLAR_SQL_BACKEND`: switching a PGlite profile to `postgres` also needs `RALLAR_PGLITE_SCHEMA_INIT=disabled`.                                                                       |
| `RALLAR_DB_PUBSUB`          | Must match the backend                                                                                             | Profile-owned: `local` (`dev`, `prod-in-memory`); `postgres` (`prod`, `prod-hardened`) | Queue pub/sub mode. Supported values: `postgres`, `local`, `disabled`. `postgres` permits only `postgres`/`disabled`; PGlite permits only `local`/`disabled`. It does not follow `RALLAR_SQL_BACKEND`. `postgres` requires the six [replica link](#replica-links) variables. |

### Auth And Rate Limits

`RALLAR_AUTH_MAX_CONCURRENT_PASSWORD_DERIVATIONS` sets a positive fleet limit on concurrent
password derivations. Each API replica enforces its share.

| Variable                                          | Required                     | Default                                                                                             | Usage                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_REGISTRATION_MODE`                          | No                           | Profile-owned: `invitation` (`prod`); `admin` (`prod-hardened`); `public` (`dev`, `prod-in-memory`) | Exact values are `public`, `invitation` or `admin`. `invitation` takes a new account that brings the invitation code, or an authenticated admin client. `admin` requires an authenticated admin client for `/api/auth/register`; any other value rejects startup.                                                                                                                                                                                                       |
| `AUTH_REGISTRATION_INVITATION_CODE`               | No                           | None                                                                                                | Secret. The code a new account needs under `invitation`: 12 to 128 letters, digits, dots, dashes or underscores. Without it such a server is closed to new accounts. See [hosted accounts](./hosted-accounts.md).                                                                                                                                                                                                                                                       |
| `AUTH_ADMIN_CLIENT_IDS`                           | Required for `prod-hardened` | Profile-owned: `admin` (`dev`, `prod-hardened`); empty (`prod`); `admin,bob` (`prod-in-memory`)     | Comma-separated platform-admin allow-list for admin-only registration, topology management, CRDT admin routes, admin operations, and admin support explain routes. `prod-hardened` rejects an empty list and any `admin` entry (case-insensitive), so it cannot start on the inherited default. `prod` rejects bundled demo client IDs. On the hosted servers a line in the API's environment file survives deploys and rollouts. Entries must be non-empty and unique. |
| `AUTH_STATIC_CLIENTS_MODE`                        | No                           | Profile-owned: `demo`; `disabled` in `prod` and `prod-hardened`                                     | `demo` enables the bundled local clients from `resources/authorised-clients.json` (`admin`, `user`, `guest`, `test`, `test2`, `alice`, `bob`, `charlie`). `disabled` removes static clients from login and registration conflict checks, refuses every session of a bundled client id, and is required by `prod-hardened`.                                                                                                                                              |
| `RALLAR_AUTH_CREDENTIAL_SECRET`                   | Yes                          | None                                                                                                | Stable server-only HMAC secret for deterministically reconstructing AppInbox-issued access tokens and one-time tickets without persisting their plaintext. Must contain at least 32 characters and remain unchanged for the lifetime of outstanding sessions, tickets, and durable results.                                                                                                                                                                             |
| `RALLAR_LOGIN_IP_RATE_LIMIT`                      | No                           | `30`                                                                                                | Login attempts per client IP per 60 seconds. Must be a positive integer.                                                                                                                                                                                                                                                                                                                                                                                                |
| `RALLAR_LOGIN_USER_RATE_LIMIT`                    | No                           | `5`                                                                                                 | Login attempts per client IP plus username per 60 seconds. Must be a positive integer. The full-stack Playwright API server, the Postgres live-RTC and exhaustive scripts, and the Hetzner controller raise this to `100`.                                                                                                                                                                                                                                              |
| `RALLAR_REGISTRATION_IP_RATE_LIMIT`               | No                           | `20`                                                                                                | Registration attempts per client IP per 60 seconds. Must be a positive integer.                                                                                                                                                                                                                                                                                                                                                                                         |
| `RALLAR_REGISTRATION_USER_RATE_LIMIT`             | No                           | `5`                                                                                                 | Registration attempts per client IP plus username per 60 seconds. Must be a positive integer.                                                                                                                                                                                                                                                                                                                                                                           |
| `RALLAR_CLIENT_SESSION_DISCONNECTED_RETENTION_MS` | No                           | `604800000` (7 days)                                                                                | How long a disconnected client session row stays before the runtime-state expiry sweep removes it, so presence and audience reads scan only recent sessions. A reconnect within it still needs a newer generation. Positive integer no greater than the auth session TTL; other values reject startup.                                                                                                                                                                  |
| `RALLAR_STATE_EVENT_HISTORY_RETENTION_MS`         | No                           | `7776000000` (90 days)                                                                              | How long the history of rooms and players is kept (D1472). One AppInbox command a minute for each event table removes at most 1,000 older events. At least a day longer than `RALLAR_APP_INBOX_FINISHED_RETENTION_MS`; other values reject startup.                                                                                                                                                                                                                     |
| `RALLAR_STATE_EVENT_HEARTBEAT_RETENTION_MS`       | No                           | `172800000` (2 days)                                                                                | The same for `session-heartbeat` events, which only renew a presence. The same lower bound holds.                                                                                                                                                                                                                                                                                                                                                                       |

### Event Invitations And Nearby Discovery

Both features default to disabled. Configure each independently and restart all participating replicas.

- `RALLAR_EVENT_INVITATION_SCOPES_JSON` is an operational override. Supply the application and
  workspace pairs allowed to exchange [event invitations](../apps/api-v1/src/configuration/README.md#event-invitations-and-nearby-discovery).
- `RALLAR_NEARBY_JSON` is a server secret. Keep it in the process secret store and use the same
  value across replicas. Check the [nearby discovery policy](../apps/api-v1/src/configuration/README.md#event-invitations-and-nearby-discovery)
  for direct connections and trusted proxies before enabling discovery.

### Realtime Topology And Group Formation

`RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON` supplies the complete array of room-owned data
bindings. Each store must have a unique owner. `RALLAR_TOURNAMENT_PROFILES_JSON` supplies
the array of scoped [tournament game profiles](../packages/shared-server/rallar-system/tournaments/tournament-game-profile.ts).

| Variable                                               | Required | Default         | Usage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------ | -------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON`      | No       | Profile setting | Complete guest event policy table by application ID. Include each enabled application. For example, `{"rallar-table":{"workspaceId":"default","maximumCourts":2,"defaultCapacity":6,"maximumCapacity":6}}`. Set `workspaceId` to one valid route ID to restrict creation to that workspace. Omit it to allow all workspaces of the application. Set `{}` to disable guest hosting.                                                                                                                          |
| `RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON`   | No       | Profile setting | Complete temporary-room policy table keyed by application ID. Include every application that should offer temporary rooms on this deployment. For example, `{"sketchbook":{"defaultCapacity":3},"grumpy-town":{}}`.                                                                                                                                                                                                                                                                                         |
| `RALLAR_EVENT_HANDOVER_WINDOW_MS`                      | No       | `600000`        | Positive event organizer handover offer lifetime in milliseconds. Each offer also expires when its event closes.                                                                                                                                                                                                                                                                                                                                                                                            |
| `RALLAR_GROUP_DEFAULT_MAX_MEMBERS`                     | No       | `256`           | Default group member cap applied when a group stores `maxMembers: null`. Positive integer; `0` disables the default so null-cap groups stay uncapped. A stored `maxMembers` always wins over the default. Over-cap admission answers the existing `group-full` 403.                                                                                                                                                                                                                                         |
| `RALLAR_GROUP_CURRENT_SNAPSHOT_CACHE_MAX_ENTRIES`      | No       | `512`           | Groups whose current snapshot each API process keeps between unchanged revisions, so an unchanged group's read is one revision probe. Positive integer. Past it the process drops the oldest kept group, whose next read is a full read. A kept snapshot measured about 160 KB in the medium-scale churn, so 512 is about 80 MB per process. The growth proof sets 32.                                                                                                                                      |
| `RALLAR_GROUP_JOIN_ADMISSION_PRINCIPAL_RATE_LIMIT`     | No       | `60`            | Join-admission requests (join, invite-accept, upsert-self member) per principal per group per 60 seconds. Positive integer. Over-limit answers `429` with the wait until the next join would pass in `Retry-After`.                                                                                                                                                                                                                                                                                         |
| `RALLAR_GROUP_JOIN_ADMISSION_GROUP_RATE_LIMIT`         | No       | `600`           | Join-admission requests (join, invite-accept, upsert-self member) per group per 60 seconds across all principals. Positive integer. Over-limit answers `429` with the wait until the next join would pass in `Retry-After`.                                                                                                                                                                                                                                                                                 |
| `RALLAR_GROUP_PRESENCE_CONNECT_PRINCIPAL_RATE_LIMIT`   | No       | `120`           | Group presence connect requests per principal per group per 60 seconds. Positive integer. Over-limit answers `429` with the wait until the next connect would pass in `Retry-After`.                                                                                                                                                                                                                                                                                                                        |
| `RALLAR_GROUP_PRESENCE_CONNECT_GROUP_RATE_LIMIT`       | No       | `1200`          | Group presence connect requests per group per 60 seconds across all principals. Positive integer. Over-limit answers `429` with the wait until the next connect would pass in `Retry-After`.                                                                                                                                                                                                                                                                                                                |
| `RALLAR_RTC_TOPOLOGY_RECOMPUTE_DEBOUNCE_MS`            | No       | `500`           | Debounce for coalesced group-revision topology recomputes. Non-negative integer; `0` makes coalesced work due immediately.                                                                                                                                                                                                                                                                                                                                                                                  |
| `RALLAR_RTC_TOPOLOGY_RECOMPUTE_MAX_WAIT_MS`            | No       | `4500`          | Bound on that debounce for the server window (`auto` replanning, a stage outside the policy, an unreadable policy), measured from the first pending change; a stream of changes cannot defer a recompute past it. Must be at least the debounce. Non-negative integer.                                                                                                                                                                                                                                      |
| `RALLAR_RTC_TOPOLOGY_RTT_REFINEMENT_MIN_INTERVAL_MS`   | No       | `30000`         | Per-group interval floor between RTT-driven placement refinements: an accepted RTT report only enqueues a refinement replan when this interval has elapsed since the group's last one. Non-negative integer; `0` removes the floor.                                                                                                                                                                                                                                                                         |
| `RALLAR_RTC_TOPOLOGY_RTT_VIVALDI_DELTA_MS`             | No       | `5`             | Vivaldi-delta threshold for RTT-driven refinement: predicted-RTT movement accumulates per group and a refinement replan is enqueued only once the accumulated movement reaches this many milliseconds. Non-negative integer; `0` refines per accepted report.                                                                                                                                                                                                                                               |
| `RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS` | No       | `15000`         | How long a planned layout stands before a replan caused only by RTT measurements may replace it; the default is the browser overlay transition grace. A membership, leader, configuration or presence change replans at once. A held replan promotes at the next RTT refinement, which the refinement gate allows no sooner than `RALLAR_RTC_TOPOLOGY_RTT_REFINEMENT_MIN_INTERVAL_MS` after the held one. Integer from `0` to `120000`; `0` replans on every RTT refinement. Invalid values reject startup. |
| `RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT`                     | No       | `5`             | Maximum per-session degree used by topology planning. A star is planned only up to this limit plus one sessions. Integer, at least 2.                                                                                                                                                                                                                                                                                                                                                                       |
| `RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT`                | No       | `5`             | Maximum peers per session for RTT reporting admission. Positive integer. The server uses the larger of this value and the group's topology `degreeLimit`, so it never rejects evidence for a planned edge.                                                                                                                                                                                                                                                                                                  |
| `RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE`                    | No       | `5`             | Smallest active-session count planned as a tree instead of a star. A smaller room is a tree too when a star would exceed the degree limit. Positive integer.                                                                                                                                                                                                                                                                                                                                                |
| `RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE`                    | No       | `16`            | Smallest active-session count planned as a mesh instead of a tree. Positive integer.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `RALLAR_RTC_TOPOLOGY_MESH_PARAM_K`                     | No       | `2`             | Mesh construction K parameter. Positive integer below `RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT`.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `RALLAR_RTC_TOPOLOGY_MESH_EXIT_WIDTH`                  | No       | `4`             | Kind-hysteresis band width below the effective `meshMinSize`: a mesh group only downgrades to tree once its active size falls below `max(treeMinSize, meshMinSize − width)` (default 16 − 4 = 12). Non-negative integer; `0` disables the band.                                                                                                                                                                                                                                                             |
| `RALLAR_RTC_TOPOLOGY_TREE_EXIT_WIDTH`                  | No       | `0`             | Kind-hysteresis band width below the effective `treeMinSize`: a tree group only downgrades to star once its active size falls below `max(2, treeMinSize − width)`. Non-negative integer; `0` (the default) keeps the pre-hysteresis boundary.                                                                                                                                                                                                                                                               |
| `RALLAR_RTC_TOPOLOGY_REPLAY`                           | No       | `enabled`       | Durable topology replay lane. Supported values: `enabled`, `disabled`.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `RALLAR_API_QUEUE_WORKERS`                             | No       | `enabled`       | Queue workers on this process. `disabled` requires `RALLAR_SQL_BACKEND=postgres`.                                                                                                                                                                                                                                                                                                                                                                                                                           |

Startup also rejects:

- `RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT` below 2;
- `RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE` below the tree minimum;
- `RALLAR_RTC_TOPOLOGY_MESH_PARAM_K` at or above the degree limit;
- `RALLAR_APP_INBOX_WAIT_RETRY_INTERVAL_MS` above the maximum retry interval;
- `RALLAR_CLIENT_SESSION_DISCONNECTED_RETENTION_MS` above the auth session TTL;
- `RALLAR_STATE_EVENT_HISTORY_RETENTION_MS` or `RALLAR_STATE_EVENT_HEARTBEAT_RETENTION_MS` less than a day longer than
  `RALLAR_APP_INBOX_FINISHED_RETENTION_MS`. Raise all three together.

`RALLAR_APP_INBOX_WAIT_JITTER_RATIO` must be a number from `0` through `1`.

### Replica Links

One WebSocket over mutual TLS between each pair of API processes (live delivery, slice 3). The links carry the RTC
signals (offers, answers and ICE candidates) for a recipient connected to another process, and the notices that a session has
moved to another process (D1420), and the messages applications send as fast (D1426). Other application messages do not use them. `GET /api/admin/operations/realtime` shows the links under `replicaLinks`, the signals under `rtcSignals` and the fast messages under `fastMessages`.

With `RALLAR_DB_PUBSUB=postgres`, the default of the `prod` and `prod-hardened` profiles, all six variables are
required: without its links a process would drop every signal for a recipient on another process. A missing one stops
the start and is named. This holds for every server that runs the API on those profiles, the game servers that embed
it among them, and for a deployment of one process, which may set `RALLAR_DB_PUBSUB=disabled` instead, except on
`prod-hardened`, which refuses to start without PostgreSQL pub/sub. With `local` or
`disabled` pub/sub give all six or none; with none the process starts no links and logs one line saying so.
There is no setting for a link without TLS.

With all six it checks what it can check alone, before it writes its lease row, and refuses to start with a
message that names what is wrong:

- a file that cannot be read, or that holds no usable certificate or key;
- a key that is not the certificate's, or that cannot sign;
- a certificate that no configured authority issued, that is outside its dates, or that is too large;
- a certificate that does not name the host of this process's advertised address;
- a certificate whose extended key usage is given and lacks `serverAuth` or `clientAuth`;
- a listener that cannot listen.

It cannot check what only another host shows: whether the advertised address reaches this listener, whether the
other hosts trust the same authority, and whether the clocks agree. Such a link stays down, with its reason in
the admin read. Nothing watches the listener after the start either: a listener that stopped while the process
lives would show only as links that do not come up again.

| Variable                                 | Required                                        | Default | Usage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------- | ----------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALLAR_REPLICA_LINK_LISTEN_HOSTNAME`    | With `postgres` pub/sub, or with the other five | None    | The interface the process listens on for links from other API processes. Use a private interface; the port must not be reachable from the internet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `RALLAR_REPLICA_LINK_LISTEN_PORT`        | With `postgres` pub/sub, or with the other five | None    | The TCP port of that listener, `1` to `65535`. A second listening port per API process, apart from `PORT`. Each process on one host needs its own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS` | With `postgres` pub/sub, or with the other five | None    | The `wss://host:port` address the other processes dial. The process writes it into its row of `rtc_topology_delivery_stream` (`link_address`) when it starts; the others read it there. Its host must be a name or IP address in this process's certificate, or the process does not start. Letter case and the spelling of an IPv6 address (`[::1]`) do not matter.                                                                                                                                                                                                                                                                        |
| `RALLAR_REPLICA_LINK_CERTIFICATE_PATH`   | With `postgres` pub/sub, or with the other five | None    | PEM certificate of this host, issued by the links' private authority, valid for both server and client use, naming the advertised host itself as a subject alternative name (a wildcard name such as `*.internal` and the common name do not count), and not able to issue (`CA:FALSE`). At most 738 bytes of DER, because a peer receives it in one 1,024-byte frame: an EC certificate (P-256 about 420 bytes, P-384 about 450) fits, and so does an RSA certificate of 2,048 bits that an EC authority signed (about 620); an RSA certificate that an RSA authority signed (about 810) and one of 3,072 bits do not. Read once at start. |
| `RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH`   | With `postgres` pub/sub, or with the other five | None    | PEM private key of that certificate: EC (P-256 and P-384 are tested) or RSA. An Ed25519 key cannot sign the link's proof and is refused at start. Read once at start. Keep it readable by the API user only.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `RALLAR_REPLICA_LINK_CA_PATH`            | With `postgres` pub/sub, or with the other five | None    | PEM certificate of the private authority. A peer whose certificate it did not issue is refused. The file may hold several certificates, one after another; a certificate of any of them is accepted, so the old and the new authority can both be trusted while the hosts' certificates are replaced. Read once at start.                                                                                                                                                                                                                                                                                                                   |

The files are read once: a renewed certificate takes effect at the next restart of the process. The process
compares the dates of a dialing peer's certificate with its own clock, so the hosts' clocks must agree. The
certificates of `rallar-replica-link.sh` start a day before they are made, so a clock that is behind takes a new one
too. A peer whose proof is refused is counted under `replicaLinks.proofRefusals` on the process that refused it, by
cause (`expired` among them).

The round trip between two hosts must be clearly under 200 ms. A connection has 1,000 ms to connect and
finish its handshake, which takes about five round trips: in a local simulation links came up at 160 ms
(after up to 943 ms) and never at 200 ms or more. Such a link stays down with the reason `connect-failed` or
`handshake-timeout`. The bound is not configurable.

On the hosted controllers the deploy scripts make the authority, the certificate and these settings, see
[Replica link certificates](../scripts/hosted-rallar/controller/README.md#replica-link-certificates). For an
installation without them, `rallar-replica-link.sh` there has the `openssl` commands; it issues for `127.0.0.1` only.
For servers on separate hosts there is no script yet.

To run a local API process on PostgreSQL pub/sub, let
`packages/shared-test/black-box-runner/managed-api/print-managed-replica-link-environment.mts` make the certificates and
print the six settings: `eval "$(bun run <that file> <directory> <api port>)"`.

`bun run src/check-configuration.ts` in the folder of a server (`apps/api-v1`, `apps/relic-hunter-server-v1`,
`apps/ar-eye-hunter-server-v1`, `apps/rallar-black-box-control-server`) answers whether that build would accept the environment it is run with, these
files included. It exits 1 with the reason when not, and opens no database and no port.

An example for the process on host `api-1.internal`, whose peers dial it by that name:

```sh
RALLAR_REPLICA_LINK_LISTEN_HOSTNAME=10.0.0.1
RALLAR_REPLICA_LINK_LISTEN_PORT=9443
RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS=wss://api-1.internal:9443
RALLAR_REPLICA_LINK_CERTIFICATE_PATH=/etc/rallar/link.crt
RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH=/etc/rallar/link.key
RALLAR_REPLICA_LINK_CA_PATH=/etc/rallar/link-ca.crt
```

An authority and that host's certificate (about 456 bytes of DER) with OpenSSL 3.0. The authority's key, `link-ca.key`,
stays off the API hosts when there is more than one:

```sh
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 365 \
  -subj '/CN=replica link authority' -keyout link-ca.key -out link-ca.crt

openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -subj '/CN=api-1' -keyout link.key -out link.csr
printf '%s\n' 'subjectAltName=DNS:api-1.internal,IP:10.0.0.1' \
  'extendedKeyUsage=serverAuth,clientAuth' 'basicConstraints=critical,CA:FALSE' > link.ext
openssl x509 -req -in link.csr -CA link-ca.crt -CAkey link-ca.key -CAcreateserial \
  -days 90 -extfile link.ext -out link.crt
```

These two are valid from the second they are made, and a process whose clock is behind that refuses them until its
clock is there. From OpenSSL 3.4 on, `-not_before <YYYYMMDDHHMMSSZ>` on both signing commands starts them earlier.

The process logs these events as JSON lines:

| `event`                             | When                                                                                                                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api-v1.replica-links`              | Once at start: `mode` is `disabled`, or `mutual-tls` once the listener listens.                                                                                             |
| `api-v1.replica-link`               | A link's `status` changed, or the `reason` it is down.                                                                                                                      |
| `api-v1.replica-link-proof-refused` | This process refused a dialing peer's proof: the stream id claimed and the `cause`, nothing of the certificate.                                                             |
| `api-v1.replica-link-peer-read`     | The read of the other processes' lease rows failed (`status` is `failed`, once per outage) or works again (`recovered`). While it fails the process keeps the links it has. |

### Black Box Operator Tokens

| Variable                                 | Required                                                              | Default                                                 | Usage                                                                                                                                                                                                                                                            |
| ---------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET` | Required at startup for `prod`, `prod-hardened`, and `prod-in-memory` | None                                                    | HMAC secret used by API-v1 to issue short-lived control-server operator tokens. The same value must be configured on the black-box control server. The `dev` profile disables the broker (`/api/black-box/control-token` answers `503`) and ignores this secret. |
| `RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS` | No                                                                    | `86400000`                                              | TTL for logged-in operator tokens. Positive integer. Prefer short TTLs and bearer headers.                                                                                                                                                                       |
| `RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS`   | Required for `prod` and `prod-hardened`                               | Profile-owned: empty; `prod-in-memory` uses `admin,bob` | Comma-separated allow-list of authenticated client IDs that may request `/api/black-box/control-token`. `prod` and `prod-hardened` reject an empty list, and `prod` also rejects bundled demo client IDs.                                                        |
| `RALLAR_BLACK_BOX_PGLITE_SNAPSHOT_DIR`   | No                                                                    | Disabled                                                | Enables PGlite evidence publication into this directory for black-box state-write evidence. Requires a PGlite database mode; rejected with `postgres`. Set by the api-v1 black-box runner.                                                                       |

### ICE / WebRTC

`RALLAR_ICE_RATE_LIMIT_REQUESTS` sets a positive request allowance for each ICE rate-limit
window. Each API replica enforces its share.

| Variable                                  | Required                                                                          | Default                                       | Usage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALLAR_ICE_MODE`                         | No                                                                                | Profile-owned                                 | ICE provider. Supported values: `metered`, `local`. `local` returns an empty ICE server list and avoids Metered API calls.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `METERED_APP_NAME`                        | Required at startup when ICE mode resolves to `metered` (`prod`, `prod-hardened`) | None                                          | Metered TURN app name. Used in `https://<app>.metered.live/...`. Rejected at startup when ICE mode is `local` (`dev`, `prod-in-memory`).                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `METERED_API_KEY`                         | Required at startup when ICE mode resolves to `metered` (`prod`, `prod-hardened`) | None                                          | Metered TURN API key. Server-only secret. Rejected at startup when ICE mode is `local` (`dev`, `prod-in-memory`), so do not leave it in env files loaded by local profiles.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `METERED_REGION`                          | No                                                                                | `eu`                                          | Optional override for the mandatory Metered TURN region. Ignored when ICE mode is `local`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON` | No                                                                                | `[{"documentType":"*","rollout":"disabled"}]` | JSON array (non-empty) of CRDT document-type policies with `documentType`, `rollout` (`disabled`, `experimental-local`, `experimental-live`, `durable-beta`, `production`), and optional `applicationId`, `workspaceId`, `scope` (`room`, `principal`, `app`, `custom`, `any`). Duplicate scopes or invalid JSON reject startup.                                                                                                                                                                                                                                                          |
| `RALLAR_GRANTED_WS_TOPICS_JSON`           | No                                                                                | `[]`                                          | JSON array of room topics api-v1 installs with `participation: 'granted'`, each exactly `{ "topicId", "typeId"?, "fanout", "serverProducerIds" }`: an `app.` or `room.` topic id, `fanout` one of `live-only`, `outbox`, `none`, and the server producer ids that may publish on it. Only `publish` grantees publish on it; only subscribed `subscribe` grantees get it. An unknown key, a reserved or prefix-less topic id, an unknown fanout or a duplicate topic rejects startup.                                                                                                      |
| `RALLAR_ROOM_SCOPED_WS_TOPICS_JSON`       | No                                                                                | `[]`                                          | JSON array of topics api-v1 installs with `scope: 'room'` and `participation: 'members'`, each exactly `{ "topicId", "typeId"?, "fanout", "allowsFast"? }`, decoded as a `RALLAR_GRANTED_WS_TOPICS_JSON` entry is. Every room member publishes on it; a send whose targets name no room `GroupRef` is refused `unauthorized`. `"allowsFast": true` lets a page send with `reliability: 'fast'` on it, only with `fanout` `live-only`. An unknown key, a reserved or prefix-less topic id, an unknown fanout, a duplicate topic or a topic id the granted list also names rejects startup. |
| `RALLAR_WS_CAPACITY_LIMITS_JSON`          | No                                                                                | `{}`                                          | JSON object of WS server capacity figures, sparse over `{ "connection"?: {...}, "sender"?: {...} }` with exact keys and each rate whole as `{ "perSecond", "burst" }`. It replaces the whole `wsCapacityLimits` value, which is then merged over the ruled defaults. Per server, not divided among replicas. An unknown key, a non-number, a half-given rate or a figure the limits refuse rejects startup.                                                                                                                                                                               |

### Timing And App Inbox Tuning

`RALLAR_APP_INBOX_MAX_ATTEMPTS` includes the first delivery.
`RALLAR_APP_INBOX_MAX_RETRY_DELAY_MS` sets the ordinary retry delay cap before jitter.
`RALLAR_APP_INBOX_CONFLICT_MAX_RETRY_DELAY_MS` caps the final delay for optimistic conflicts.
See [AppInbox retry settings](../apps/api-v1/src/configuration/README.md#environment-allowlist)
for defaults and bounds.

| Variable                                      | Required | Default    | Usage                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | -------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALLAR_TIMING_LOGS`                          | No       | Enabled    | Enables the console timing sink. Exact values `0` and `false` disable it; `1` and `true` enable it. Other values reject startup.                                                                                                                                                                                                                                                                                                                      |
| `RALLAR_APP_INBOX_PHASE_TIMING`               | No       | `false`    | Enables phase timing in app inbox processing.                                                                                                                                                                                                                                                                                                                                                                                                         |
| `RALLAR_APP_INBOX_NEW_LANE_CONCURRENCY`       | No       | `4`        | Distinct-context AppInbox heads one NEW round claims in one statement and runs together, 1–8. Invalid values reject startup.                                                                                                                                                                                                                                                                                                                          |
| `RALLAR_APP_INBOX_NEW_LANE_HELD_ROWS`         | No       | `16`       | Claimed AppInbox rows the standing flight holds across passes, NEW lane concurrency to 64. Invalid values reject startup.                                                                                                                                                                                                                                                                                                                             |
| `RALLAR_APP_INBOX_WAIT_MAX_ELAPSED_MS`        | No       | `30000`    | Max app inbox wait time. It also sets the Bun HTTP idle timeout (this wait in whole seconds plus 10 s), so a waiting request keeps its connection; a value above 245000 or an invalid value rejects startup.                                                                                                                                                                                                                                          |
| `RALLAR_APP_INBOX_WAIT_RETRY_INTERVAL_MS`     | No       | `250`      | Initial app inbox retry interval. Invalid values reject startup.                                                                                                                                                                                                                                                                                                                                                                                      |
| `RALLAR_APP_INBOX_WAIT_MAX_RETRY_INTERVAL_MS` | No       | `1000`     | Max app inbox retry interval. Invalid values reject startup.                                                                                                                                                                                                                                                                                                                                                                                          |
| `RALLAR_APP_INBOX_WAIT_JITTER_RATIO`          | No       | `0.1`      | App inbox retry jitter ratio. Invalid values reject startup.                                                                                                                                                                                                                                                                                                                                                                                          |
| `RALLAR_APP_INBOX_FINISHED_RETENTION_MS`      | No       | `86400000` | The finished-retention window R, 3600000–2592000000 (at least an hour, so a formation timer is due before it expires): a command's idempotency record and derived rows expire at its ingress plus R (those of a room-retention command at its attempt plus R), its AppInbox fact and result at its completion plus R. A replay before the fact expires returns the stored result; after it the command executes again. Invalid values reject startup. |

While timing logs are on, the API also writes one `api-process` `heap-sample` timing line every
`observability.heapSampleIntervalMs` (30000 in every committed profile, 1000 to 3600000), whose `details` carry `rss`,
`heapUsed`, `heapTotal`, `external`, `forcedGc` and `uptimeMs`. Each sample follows a full collection when
`--v8-flags=--expose-gc` exposes `gc`; without it the sample reads the heap as it stands and says `forcedGc: false`.

### Scripts

| Script                                                  | Variables set by script                                                                                                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run start:rallar:api:memory`                       | `RALLAR_API_CONFIGURATION_PROFILE=prod-in-memory`.                                                                                                                                                            |
| `npm run dev:rallar:api` and `npm run start:rallar:api` | Local CORS origins plus app and root env files; selector absence chooses `dev`.                                                                                                                               |
| `npm run start:rallar:api:memory`                       | `prod-in-memory` plus the Rallar Black Box local CORS origins. Loads no env files, so `RALLAR_AUTH_CREDENTIAL_SECRET` (≥32 characters) and `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET` must come from the shell. |

## apps/ar-eye-hunter-v1

This is a Vite browser app. `vite.config.ts` exposes `VITE_*` and `API_*`
variables to the client bundle.

Its Vite build also reads `RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`; see
[Page build](#page-build).

| Variable                         | Required | Default                             | Usage                                                                                                                                                                                                                                                                                  |
| -------------------------------- | -------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_BASE_URL`                   | Yes      | None                                | Read from `import.meta.env` at startup. Configures the shared browser Rallar API client. The app throws `Missing API_BASE_URL` if it is absent.                                                                                                                                        |
| `VITE_RALLAR_AUTH_STORAGE`       | No       | `session`                           | Browser auth-session storage: `session` or `local`. Other values leave the shared library default (`local`).                                                                                                                                                                           |
| `VITE_RALLAR_BROWSER_AI`         | No       | `mock`                              | Browser RallarAI mode for app-local chaos director and avatar cosmetics. `webllm` attempts real in-browser WebLLM (unavailable without WebGPU), `mock` uses the deterministic browser provider, and `off`, `disabled`, `0`, `false`, or `no` disable it. Unknown values select `mock`. |
| `VITE_RALLAR_BROWSER_AI_ENABLED` | No       | Enabled                             | Optional boolean override. `false`, `0`, `no`, or `off` disables browser RallarAI even if `VITE_RALLAR_BROWSER_AI=webllm`.                                                                                                                                                             |
| `VITE_RALLAR_WEBLLM_MODEL`       | No       | `Llama-3.2-1B-Instruct-q4f16_1-MLC` | WebLLM model ID used when `VITE_RALLAR_BROWSER_AI=webllm`. Choose a small prebuilt WebLLM model for iPad/phone safety.                                                                                                                                                                 |

| Variable                  | Required | Default  | Usage                                                                                                                                                                                                          |
| ------------------------- | -------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALLAR_ARENA_FULL_STACK` | No       | Disabled | `1` enables `director-capability-delivery.spec.ts`, `director-shot-delivery.spec.ts` and `pickup-claim.spec.ts` in `tests/playwright/ar-eye-hunter/`, which need the local API-v1 memory fixture on port 8080. |

The app defaults browser RallarAI to enabled with the deterministic in-browser
provider. The production build (the `cloudflare-web` job in
`.github/workflows/deploy.yml`) sets only `API_BASE_URL`, so production uses that
deterministic provider. To use real browser WebLLM, build with
`VITE_RALLAR_BROWSER_AI=webllm`, `VITE_RALLAR_BROWSER_AI_ENABLED=true`, and
`VITE_RALLAR_WEBLLM_MODEL=Llama-3.2-1B-Instruct-q4f16_1-MLC`. There is no
automatic fallback: without WebGPU the AI director reports `unavailable` and
avatar cosmetics keep the deterministic
profile. These are public Vite values; do not put provider secrets in `VITE_*`
variables.

## apps/relic-hunters-v1

This is a Vite browser app. `vite.config.ts` exposes `VITE_*` and `API_*`
variables to the client bundle.

Its Vite build also reads `RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`; see
[Page build](#page-build).

### Runtime

| Variable       | Required | Default      | Usage                                                                                                                                                                                                                                                                                              |
| -------------- | -------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_BASE_URL` | No       | Empty string | Configures the shared browser Rallar API client. Empty string means same-origin API calls, which works with the Vite dev `/api` proxy. In dev, a localhost URL pointing at a different port is normalized to empty string so the proxy is used. In production, a non-empty value is used directly. |

### Playwright / Test Controls

| Variable                     | Required | Default  | Usage                                                                                                                                                  |
| ---------------------------- | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RELIC_HUNTERS_FULL_STACK`   | No       | Disabled | `1` or `true` enables paired Relic server startup in `apps/relic-hunters-v1/playwright.full-stack.config.ts` and enables full-stack propagation tests. |
| `RELIC_SCENE_BASELINE_WRITE` | No       | Disabled | `1` or `true` makes `tests/playwright/relic-hunters/web.spec.ts` write scene baseline screenshots and metrics.                                         |

When `RELIC_HUNTERS_FULL_STACK` is enabled, the Playwright config starts:

- `apps/relic-hunter-server-v1` with `CORS_ORIGINS=http://localhost:5175,http://127.0.0.1:5175` and `PORT=8090`.
- `apps/relic-hunters-v1` with an empty `API_BASE_URL` to use its same-origin `/api` proxy.

The server advertises `RALLAR_API_BASE_URL=http://127.0.0.1:5175` and
`RALLAR_WS_BASE_URL=ws://127.0.0.1:5175`: both public transports pass through Vite to
the internal server on port 8090.

## apps/relic-hunter-server-v1

This is a Bun/Hono server for the Relic Hunters game. Its `start` and `dev`
scripts list, lowest precedence first, `apps/api-v1/.env`,
`apps/api-v1/.env.local`, `apps/relic-hunter-server-v1/.env` and
`apps/relic-hunter-server-v1/.env.local`; the process environment beats them all
(see [Bun server env files](#bun-server-env-files)).

The server imports API-v1 Rallar server wiring, so API-v1 database, auth, ICE,
and timing variables also apply to this app when those shared routes and
repositories are used.

### Relic Server Variables

| Variable                              | Required | Default                                                                  | Usage                                                                                                                                                                          |
| ------------------------------------- | -------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                                | No       | API-v1 profile/defaults (`8080`)                                         | HTTP listen port, decoded by the embedded API-v1 configuration (`1` through `65535`). The Relic Vite dev proxy targets `8090`, so set `PORT=8090` for local Relic development. |
| `CORS_ORIGINS`                        | No       | API-v1 profile/defaults (`dev`: `http://localhost:5173` through `:5176`) | Exact comma-separated browser origins for `/api/*`, decoded by the embedded API-v1 configuration. `*` reflects any request origin.                                             |
| `RALLAR_API_CONFIGURATION_PROFILE`    | No       | `dev`                                                                    | Selects the same immutable API-v1 profile used by the embedded server. Production uses `prod` by default or `prod-hardened` for forced hardening.                              |
| `RELIC_REST_AUTH_MODE`                | No       | Profile-owned                                                            | Local profiles default to `authenticated` and may override the mode. Production profiles own `group-policy` and reject this variable.                                          |
| `RELIC_AI_EXPEDITION_MODE`            | No       | `off`                                                                    | Optional server-side expedition setup generation. Supported values: `off`, `mock`, and `ollama`.                                                                               |
| `RELIC_AI_EXPEDITION_TIMEOUT_MS`      | No       | `15000`                                                                  | Timeout for server-side expedition blueprint generation before procedural fallback. Must be a positive integer.                                                                |
| `RELIC_AI_EXPEDITION_OLLAMA_BASE_URL` | No       | `http://127.0.0.1:11434`                                                 | Private Ollama sidecar base URL used only when `RELIC_AI_EXPEDITION_MODE=ollama`.                                                                                              |
| `RELIC_AI_EXPEDITION_OLLAMA_MODEL`    | No       | `llama-test`                                                             | Ollama model ID used only when `RELIC_AI_EXPEDITION_MODE=ollama`.                                                                                                              |

### Inherited API-v1 Variables

Because the Relic server calls `createDefaultRallarServer()` from API-v1, these API-v1
variables are relevant too:

- Database and pub/sub: `RALLAR_SQL_BACKEND`, `DATABASE_URL`,
  `RALLAR_PGLITE_DATA_DIR`, `RALLAR_PGLITE_SCHEMA_INIT`, `RALLAR_DB_PUBSUB`.
- Auth and rate limits: `AUTH_REGISTRATION_MODE`, `AUTH_ADMIN_CLIENT_IDS`,
  `AUTH_STATIC_CLIENTS_MODE`, `RALLAR_STATE_STRICT_READ_AUTH`,
  `RALLAR_LOGIN_IP_RATE_LIMIT`, `RALLAR_LOGIN_USER_RATE_LIMIT`.
- ICE: `RALLAR_ICE_MODE`, `METERED_APP_NAME`, `METERED_API_KEY`,
  `METERED_REGION`.
- Timing and app inbox: `RALLAR_TIMING_LOGS`,
  `RALLAR_APP_INBOX_PHASE_TIMING`,
  `RALLAR_APP_INBOX_NEW_LANE_CONCURRENCY`,
  `RALLAR_APP_INBOX_NEW_LANE_HELD_ROWS`,
  `RALLAR_APP_INBOX_WAIT_MAX_ELAPSED_MS`,
  `RALLAR_APP_INBOX_WAIT_RETRY_INTERVAL_MS`,
  `RALLAR_APP_INBOX_WAIT_MAX_RETRY_INTERVAL_MS`,
  `RALLAR_APP_INBOX_WAIT_JITTER_RATIO`,
  `RALLAR_APP_INBOX_FINISHED_RETENTION_MS`.
- API config overrides: `RALLAR_API_BASE_URL`, `RALLAR_WS_BASE_URL`.
- Build: `RALLAR_BUILD_ID`, `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`; the Hetzner game server units set
  both from their checkout, as the API replica units do.
- Black-box operator brokerage when used: `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET`,
  `RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS`,
  `RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS`.

## apps/rallar-black-box

This is a Vite browser app and workbench. `vite.config.ts` sets
`envDir` to the repository root and exposes only `VITE_*` variables to the
client bundle. Treat `VITE_*` values as public and keep server-only
`RALLAR_*`, operator, admin, and run-token secrets outside browser builds.

Its Vite build also reads `RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`; see
[Page build](#page-build).

### Browser Runtime Bootstrap

Every runtime bootstrap value can also be supplied as a URL query parameter.
Query parameters take precedence over environment variables. The three addresses `controlUrl`,
`apiBaseUrl` and `reportUploadUrl` do so only when the page was built with their origin, or when the
page and the address are both loopback; otherwise the page keeps its own and says so (D1398).

| Variable                                                                                      | Required                                                         | Default                                                              | Usage                                                                                                                                              |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_RALLAR_BOOTSTRAP_MODE`                                                                  | No                                                               | `local-workbench`                                                    | `control` selects control-agent mode; any other value keeps the local workbench.                                                                   |
| `VITE_RALLAR_CONTROL_URL`                                                                     | No                                                               | `ws://localhost:5180/control`                                        | WebSocket URL for the control server.                                                                                                              |
| `VITE_RALLAR_AUTO_CONNECT`                                                                    | No                                                               | Enabled when mode is control-agent, otherwise disabled               | Boolean. Forces the app into control-agent mode and connects to the control server automatically.                                                  |
| `VITE_RALLAR_PROVIDER`                                                                        | No                                                               | `simulated`                                                          | Provider mode: `simulated`, or `browser-rallar` for the real Rallar API; any other value is a bootstrap issue.                                     |
| `VITE_RALLAR_RUN_ID`                                                                          | No                                                               | `control-run-local` in control mode; `local-workbench-run` otherwise | Control run identifier.                                                                                                                            |
| `VITE_RALLAR_AGENT_ID`                                                                        | No                                                               | `visible-agent-local`                                                | Control agent identifier.                                                                                                                          |
| `VITE_RALLAR_CONTROL_TOKEN`                                                                   | No                                                               | None                                                                 | Optional run token sent to the control server. Public in the browser bundle if set through Vite.                                                   |
| `VITE_RALLAR_HEARTBEAT_INTERVAL_MS`                                                           | No                                                               | `10000`                                                              | Control-agent heartbeat interval in milliseconds; a non-negative integer.                                                                          |
| `VITE_RALLAR_STATS_INTERVAL_MS`                                                               | No                                                               | `5000`                                                               | Control-agent stats interval in milliseconds; a non-negative integer, `0` turns stats off.                                                         |
| `VITE_RALLAR_BROWSER_CENSUS_INTERVAL_MS`                                                      | No                                                               | `0`                                                                  | Browser census interval in milliseconds: `0` turns it off, otherwise 5000 to 600000. Each reading is a control stats event with a `browser` block. |
| `VITE_RALLAR_REPORT_UPLOAD_URL`                                                               | No                                                               | None                                                                 | Optional final-report upload endpoint.                                                                                                             |
| `VITE_RALLAR_ENVIRONMENT`                                                                     | No                                                               | `local`                                                              | Label included in the black-box run config.                                                                                                        |
| `VITE_RALLAR_API_BASE_URL`                                                                    | Required for `browser-rallar` provider                           | `https://api.example.invalid`                                        | Rallar API base URL. The simulated provider can use the default.                                                                                   |
| `VITE_RALLAR_APPLICATION_ID`                                                                  | No                                                               | `rallar-black-box`                                                   | Rallar application scope.                                                                                                                          |
| `VITE_RALLAR_WORKSPACE_ID`                                                                    | No                                                               | `default`                                                            | Rallar workspace scope.                                                                                                                            |
| `VITE_RALLAR_ACTOR`                                                                           | No                                                               | `alice`                                                              | Actor/client label used in default runtime config.                                                                                                 |
| `VITE_RALLAR_SESSION_ID`                                                                      | No                                                               | `visible-session-alice`                                              | Session ID used in default runtime config and restore flows.                                                                                       |
| `VITE_RALLAR_ROOM_ID`                                                                         | No                                                               | `rallar-black-box-room`                                              | Room/group ID used by browser-rallar flows.                                                                                                        |
| `VITE_RALLAR_TRANSPORT`                                                                       | No                                                               | `realtime`                                                           | Bootstrap transport: `realtime` or `messages.rtc`.                                                                                                 |
| `VITE_RALLAR_USERNAME`                                                                        | Required for browser-rallar login unless restore-session is used | None                                                                 | Rallar login username. Public if bundled.                                                                                                          |
| `VITE_RALLAR_PASSWORD`                                                                        | Required for browser-rallar login unless restore-session is used | None                                                                 | Rallar login password. Public if bundled. Prefer local/test use only.                                                                              |
| `VITE_RALLAR_REGISTER`                                                                        | No                                                               | Disabled                                                             | Boolean. Register before login when supported.                                                                                                     |
| `VITE_RALLAR_RESTORE_SESSION`                                                                 | No                                                               | Disabled unless a browser auth session already exists                | Boolean. Restore the browser auth session already stored for this page.                                                                            |
| `VITE_RALLAR_LOGOUT_ON_CLOSE`                                                                 | No                                                               | Disabled                                                             | Boolean. Log out on real-provider cleanup.                                                                                                         |
| `VITE_RALLAR_LEAVE_ROOM_ON_CLOSE`                                                             | No                                                               | Enabled                                                              | Boolean. Leave room on real-provider cleanup.                                                                                                      |
| `VITE_RALLAR_AGENT_REGION`                                                                    | No                                                               | None                                                                 | Fleet label used by control-agent identity, fleet reports, and Fleet World Map fallback lookup.                                                    |
| `VITE_RALLAR_AGENT_PROVIDER`                                                                  | No                                                               | None                                                                 | Fleet provider label used with region/datacenter summaries.                                                                                        |
| `VITE_RALLAR_AGENT_DATACENTER`                                                                | No                                                               | None                                                                 | Fleet datacenter label. Known provider/datacenter pairs can resolve approximate map coordinates.                                                   |
| `VITE_RALLAR_AGENT_LATITUDE`                                                                  | No                                                               | None                                                                 | Explicit fleet map latitude. Used only with a valid longitude; must be from `-90` to `90`.                                                         |
| `VITE_RALLAR_AGENT_LONGITUDE`                                                                 | No                                                               | None                                                                 | Explicit fleet map longitude. Used only with a valid latitude; must be from `-180` to `180`.                                                       |
| `VITE_RALLAR_AGENT_LOCATION_LABEL`                                                            | No                                                               | None                                                                 | Human label for explicit fleet map coordinates.                                                                                                    |
| `VITE_RALLAR_AGENT_TAGS`                                                                      | No                                                               | None                                                                 | Comma-separated fleet tags included in control-agent identity and reports.                                                                         |
| `VITE_RALLAR_AUTH_STORAGE`                                                                    | No                                                               | `local`                                                              | Browser auth-session storage: `local` or `session`; any other value is a bootstrap issue.                                                          |
| `VITE_RALLAR_RUNNER_AGENT_PREFIX`                                                             | No                                                               | None                                                                 | Agent ID prefix for runner-launched agents.                                                                                                        |
| `VITE_RALLAR_RUNNER_AGENT_COUNT`                                                              | No                                                               | `1`                                                                  | Number of runner-launched agents; a positive integer.                                                                                              |
| `VITE_RALLAR_AGENT_HOST_ID`, `VITE_RALLAR_AGENT_POOL_ID`, `VITE_RALLAR_AGENT_DEPLOYMENT_ID`   | No                                                               | None                                                                 | Fleet host, pool, and deployment labels in control-agent identity and reports.                                                                     |
| `VITE_RALLAR_AGENT_BROWSER_NAME`, `VITE_RALLAR_AGENT_BROWSER_VERSION`, `VITE_RALLAR_AGENT_OS` | No                                                               | None                                                                 | Fleet browser and OS labels in control-agent identity and reports.                                                                                 |

The same fleet metadata can be supplied as URL query parameters in browser
bootstrap flows: `fleetRegion`, `fleetProvider`, `fleetDatacenter`,
`fleetHostId`, `fleetAgentPoolId`, `fleetDeploymentId`, `fleetBrowserName`,
`fleetBrowserVersion`, `fleetOs`, `fleetLatitude`, `fleetLongitude`,
`fleetLocationLabel`, and `fleetTags`.

Booleans read `1`, `true`, `yes`, `on`, `0`, `false`, `no` or `off`; `VITE_RALLAR_REGISTER` also reads
`if-needed`. A launch value a setting cannot read, such as an unknown provider, an interval or runner agent
count that is not an integer, or a coordinate that is not a number in range, is recorded as a bootstrap
issue. A control agent refuses to start while any issue is present and reports every issue in its start
failure; it never runs with a default in place of the value it was given. The fleet location is optional: a
location label, or one coordinate without the other, places no map location and is not an issue.

### Rallar Black Box Headless Worker

`apps/rallar-black-box/src/headless-worker/headless-worker-config.ts` reads server-side
environment variables used by the headless browser worker script, then forwards
safe values to browser agents as URL parameters.

| Variable                                                                                                                                                                                               | Required                                                                                                | Default                                                                                           | Usage                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RALLAR_AGENT_REGION` / `RALLAR_BLACK_BOX_AGENT_REGION`                                                                                                                                                | No                                                                                                      | None                                                                                              | Fleet region label forwarded as `fleetRegion`.                                                                                                                                                                                                                                       |
| `RALLAR_AGENT_PROVIDER` / `RALLAR_BLACK_BOX_AGENT_PROVIDER`                                                                                                                                            | No                                                                                                      | None                                                                                              | Fleet provider label forwarded as `fleetProvider`.                                                                                                                                                                                                                                   |
| `RALLAR_AGENT_DATACENTER` / `RALLAR_BLACK_BOX_AGENT_DATACENTER`                                                                                                                                        | No                                                                                                      | None                                                                                              | Fleet datacenter label forwarded as `fleetDatacenter`.                                                                                                                                                                                                                               |
| `RALLAR_AGENT_LATITUDE` / `RALLAR_BLACK_BOX_AGENT_LATITUDE`                                                                                                                                            | No                                                                                                      | None                                                                                              | Explicit fleet latitude forwarded as `fleetLatitude`; invalid values fail startup.                                                                                                                                                                                                   |
| `RALLAR_AGENT_LONGITUDE` / `RALLAR_BLACK_BOX_AGENT_LONGITUDE`                                                                                                                                          | No                                                                                                      | None                                                                                              | Explicit fleet longitude forwarded as `fleetLongitude`; invalid values fail startup.                                                                                                                                                                                                 |
| `RALLAR_AGENT_LOCATION_LABEL` / `RALLAR_BLACK_BOX_AGENT_LOCATION_LABEL`                                                                                                                                | No                                                                                                      | None                                                                                              | Human label forwarded as `fleetLocationLabel`.                                                                                                                                                                                                                                       |
| `RALLAR_AGENT_TAGS` / `RALLAR_BLACK_BOX_AGENT_TAGS`                                                                                                                                                    | No                                                                                                      | None                                                                                              | Comma-separated fleet tags forwarded as `fleetTags`.                                                                                                                                                                                                                                 |
| `RALLAR_BLACK_BOX_EXIT_MODE`                                                                                                                                                                           | No                                                                                                      | `signal`                                                                                          | Worker shutdown policy. Use `after-target-distributed-run-terminal` in GitHub Actions so a headless shard exits when the target distributed run reaches `passed`, `failed`, `cancelled`, or `timed-out`; use `after-idle-ms` for a fixed lease.                                      |
| `RALLAR_BLACK_BOX_TARGET_DISTRIBUTED_RUN_ID`                                                                                                                                                           | Required when `RALLAR_BLACK_BOX_EXIT_MODE=after-target-distributed-run-terminal`                        | None                                                                                              | Distributed run id polled by GitHub-hosted headless workers before exiting.                                                                                                                                                                                                          |
| `RALLAR_CONTROL_HTTP_URL`                                                                                                                                                                              | No                                                                                                      | Derived from `RALLAR_BLACK_BOX_CONTROL_URL` by converting `ws:` to `http:` and `wss:` to `https:` | Control-server HTTP base URL used for distributed-run polling. In GitHub Actions this should point at the public Hetzner control URL, for example `https://control.rallar.intactss.com`.                                                                                             |
| `RALLAR_BLACK_BOX_CONTROL_READ_TOKEN`                                                                                                                                                                  | No                                                                                                      | None                                                                                              | Admin or operator token with which the Node-side headless worker reads its run. The controller scripts also issue run tokens with it, before the admin token of the host they run on.                                                                                                |
| `RALLAR_BLACK_BOX_AGENT_<N>_CONTROL_TOKEN`                                                                                                                                                             | No                                                                                                      | None                                                                                              | The run token the local agent N joins its run with. `09-start-headless-workers.sh` and the GitHub agents' workflow issue them before the worker starts.                                                                                                                              |
| `RALLAR_BLACK_BOX_IDLE_EXIT_MS`                                                                                                                                                                        | Required when `RALLAR_BLACK_BOX_EXIT_MODE=after-idle-ms`; optional fallback for distributed-run polling | None                                                                                              | Positive millisecond timeout for fixed-lease workers. When supplied with distributed-run polling, it bounds how long a GitHub shard can wait for the operator-created run to become terminal.                                                                                        |
| `RALLAR_BLACK_BOX_DISTRIBUTED_POLL_INTERVAL_MS`                                                                                                                                                        | No                                                                                                      | `5000`                                                                                            | Positive millisecond interval between distributed-run status polls. GitHub Actions may lower this for faster shard shutdown after a short smoke run.                                                                                                                                 |
| `RALLAR_BLACK_BOX_SPA_URL`                                                                                                                                                                             | Yes                                                                                                     | None                                                                                              | Black-box SPA base URL the agents open (`/headless/` is appended for the headless entry).                                                                                                                                                                                            |
| `RALLAR_BLACK_BOX_CONTROL_URL`                                                                                                                                                                         | Yes                                                                                                     | None                                                                                              | Control-server WebSocket (or HTTP) URL forwarded as `controlUrl`.                                                                                                                                                                                                                    |
| `RALLAR_API_BASE_URL`                                                                                                                                                                                  | Yes                                                                                                     | None                                                                                              | Rallar API base URL forwarded as `apiBaseUrl`.                                                                                                                                                                                                                                       |
| `RALLAR_BLACK_BOX_RUN_ID`                                                                                                                                                                              | Yes                                                                                                     | None                                                                                              | Control run ID forwarded as `runId`.                                                                                                                                                                                                                                                 |
| `RALLAR_BLACK_BOX_ROOM_ID`                                                                                                                                                                             | Yes                                                                                                     | None                                                                                              | Room ID forwarded as `roomId`.                                                                                                                                                                                                                                                       |
| `RALLAR_BLACK_BOX_USERNAME` / `RALLAR_BLACK_BOX_PASSWORD`                                                                                                                                              | Yes unless every agent has its own pair                                                                 | None                                                                                              | Shared agent login credentials.                                                                                                                                                                                                                                                      |
| `RALLAR_BLACK_BOX_INVITATION_CODE`                                                                                                                                                                     | When the agents' users are registered on a server that needs a code                                     | None                                                                                              | The server's current invitation code; the script that registers the users reads it, no page gets it. A rollout from GitHub writes it to the API as `AUTH_REGISTRATION_INVITATION_CODE`.                                                                                              |
| `RALLAR_BLACK_BOX_AGENT_<N>_USERNAME` / `RALLAR_BLACK_BOX_AGENT_<N>_PASSWORD`                                                                                                                          | No                                                                                                      | Falls back to the shared pair                                                                     | Per-local-agent credentials.                                                                                                                                                                                                                                                         |
| `RALLAR_BLACK_BOX_AGENT_COUNT`                                                                                                                                                                         | No                                                                                                      | `1`                                                                                               | Positive number of browser agents in this worker.                                                                                                                                                                                                                                    |
| `RALLAR_BLACK_BOX_AGENT_START_INDEX`                                                                                                                                                                   | No                                                                                                      | `1`                                                                                               | First agent ordinal; agent IDs are `<prefix>-NN`.                                                                                                                                                                                                                                    |
| `RALLAR_BLACK_BOX_AGENT_PREFIX`                                                                                                                                                                        | No                                                                                                      | `hetzner-agent`                                                                                   | Agent ID prefix.                                                                                                                                                                                                                                                                     |
| `RALLAR_APPLICATION_ID` / `RALLAR_BLACK_BOX_APPLICATION_ID`                                                                                                                                            | No                                                                                                      | None                                                                                              | Application scope forwarded as `applicationId`.                                                                                                                                                                                                                                      |
| `RALLAR_WORKSPACE_ID` / `RALLAR_BLACK_BOX_WORKSPACE_ID`                                                                                                                                                | No                                                                                                      | None                                                                                              | Workspace scope forwarded as `workspaceId`.                                                                                                                                                                                                                                          |
| `RALLAR_BLACK_BOX_TRANSPORT`                                                                                                                                                                           | No                                                                                                      | `realtime`                                                                                        | `realtime` or `messages.rtc`.                                                                                                                                                                                                                                                        |
| `RALLAR_BLACK_BOX_STATS_INTERVAL_MS` / `RALLAR_BLACK_BOX_HEARTBEAT_INTERVAL_MS`                                                                                                                        | No                                                                                                      | Browser defaults                                                                                  | Positive intervals forwarded to agents.                                                                                                                                                                                                                                              |
| `RALLAR_BLACK_BOX_BROWSER_CENSUS_INTERVAL_MS`                                                                                                                                                          | No                                                                                                      | `0` (off)                                                                                         | Interval of every agent page's browser census, `0` or 5000 to 600000, forwarded as `browserCensusIntervalMs`. Each census opens and counts every IndexedDB database of the page and reads `performance.memory`, so it stays off except for growth runs. Other values reject startup. |
| `RALLAR_BLACK_BOX_REPORT_UPLOAD_URL`                                                                                                                                                                   | No                                                                                                      | None                                                                                              | Forwarded as `reportUploadUrl`; it must be on the control or API origin the page was built with.                                                                                                                                                                                     |
| `RALLAR_BLACK_BOX_ENVIRONMENT`                                                                                                                                                                         | No                                                                                                      | None                                                                                              | Forwarded as `environment`.                                                                                                                                                                                                                                                          |
| `RALLAR_AGENT_HOST_ID`, `RALLAR_AGENT_POOL_ID`, `RALLAR_AGENT_DEPLOYMENT_ID`, `RALLAR_AGENT_BROWSER_NAME`, `RALLAR_AGENT_BROWSER_VERSION`, `RALLAR_AGENT_OS` (each also as `RALLAR_BLACK_BOX_AGENT_*`) | No                                                                                                      | Browser name defaults to the engine                                                               | Fleet facts forwarded as `fleetHostId`, `fleetAgentPoolId`, `fleetDeploymentId`, `fleetBrowserName`, `fleetBrowserVersion`, `fleetOs`.                                                                                                                                               |
| `RALLAR_BLACK_BOX_REGISTER`, `RALLAR_BLACK_BOX_RESTORE_SESSION`, `RALLAR_BLACK_BOX_LOGOUT_ON_CLOSE`, `RALLAR_BLACK_BOX_LEAVE_ROOM_ON_CLOSE`                                                            | No                                                                                                      | `false`                                                                                           | Agent auth lifecycle booleans.                                                                                                                                                                                                                                                       |
| `RALLAR_BLACK_BOX_HEADLESS_ENTRY`                                                                                                                                                                      | No                                                                                                      | `headless`                                                                                        | `headless` or `operator-spa`.                                                                                                                                                                                                                                                        |
| `RALLAR_BLACK_BOX_BROWSER_ENGINE`                                                                                                                                                                      | No                                                                                                      | `chromium`                                                                                        | `chromium`, `firefox`, or `webkit`.                                                                                                                                                                                                                                                  |
| `RALLAR_BLACK_BOX_BROWSER_LOG_LEVEL`                                                                                                                                                                   | No                                                                                                      | `warning`                                                                                         | `warning`, `info`, or `debug`.                                                                                                                                                                                                                                                       |
| `RALLAR_BLACK_BOX_HEADLESS`                                                                                                                                                                            | No                                                                                                      | `true`                                                                                            | Set false to show browser windows.                                                                                                                                                                                                                                                   |
| `RALLAR_BLACK_BOX_LAUNCH_TIMEOUT_MS` / `RALLAR_BLACK_BOX_READY_TIMEOUT_MS`                                                                                                                             | No                                                                                                      | `30000` / `45000`                                                                                 | Positive browser launch and agent readiness timeouts.                                                                                                                                                                                                                                |
| `RALLAR_BLACK_BOX_PAGE_DISCONNECT_TIMEOUT_MS`                                                                                                                                                          | No                                                                                                      | `10000`                                                                                           | Positive bound on each agent page's orderly disconnect at shutdown before its browser context closes.                                                                                                                                                                                |

### GitHub Free Distributed Recipe Workflow

`.github/workflows/github-free-distributed-recipe.yml` runs GitHub-hosted
headless browser shards against the existing public Hetzner control plane. The
default 50-agent smoke sizing is:

```text
target_agent_count=50
agents_per_job=3
max_parallel_jobs=39
agent_prefix=controller
```

The operator runbook is
[`docs/github-actions-black-box-headless-runbook.md`](./github-actions-black-box-headless-runbook.md).

Keep `max_parallel_jobs` at or below `39` for this GitHub Pro workflow because
the concurrent Hetzner operator job reserves the 40th standard hosted-job slot.
The default `agent_prefix=controller` matches the existing 50-agent role-map
manifests, which target `controller-01` through `controller-50`. Changing the
prefix requires a matching manifest or a manifest rewrite before dispatch.

Recommended GitHub Pro rollout progression:

1. 2-agent health.
2. 10-agent 30-second tree.
3. 20-agent 30-second tree.
4. 50-agent 30-second tree using `target_agent_count=50`, `agents_per_job=3`,
   and `max_parallel_jobs=39`.
5. 50-agent 60-minute tree only after the 30-second run is stable.

The default GitHub Pro smoke candidate is
`apps/rallar-black-box/manifests/hetzner/07-rtc-messages-principal-50-agent-30s-20hz-tree.json`.
It preserves the existing role map for `controller-01` through
`controller-50` and currently uses `barrier.timeoutMs=15000`. If any 10+ agent
run reaches the staged command but misses the barrier, create a
GitHub-specific manifest copy that preserves the same command payloads,
topology metadata, role map, and expected participant count, but changes only
`distributedRunId`, display/catalog labels, and `barrier.timeoutMs` to
`60000`.

Each GitHub agent shard issues a run token for each of its agents before it
launches the headless worker, and passes them as
`RALLAR_BLACK_BOX_AGENT_<N>_CONTROL_TOKEN`. The GitHub secret
`RALLAR_BLACK_BOX_CONTROL_READ_TOKEN` holds the admin token it does so with;
`RALLAR_BLACK_BOX_CONTROL_TOKEN` is used only when that one is not set.

The regular `.github/workflows/hetzner-headless-browsers.yml` workflow starts its
workers with `09-start-headless-workers.sh`, which issues the run tokens and names
the run when the dispatch leaves `run_id` blank.

### Full-Stack Playwright Startup

| Variable                                                   | Required              | Default                 | Usage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------- | --------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RALLAR_BLACK_BOX_FULL_STACK`                              | No                    | Disabled                | `1` or `true` enables API-v1 startup in `apps/rallar-black-box/playwright.full-stack.config.ts`.                                                                                                                                                                                                                                                                                                                                                                                     |
| `RALLAR_BLACK_BOX_API_MODE`                                | No                    | `postgres`              | Full-stack API server mode. Supported values: `postgres`, `memory`. Memory mode starts API-v1 without env files or `DATABASE_URL`.                                                                                                                                                                                                                                                                                                                                                   |
| `RALLAR_BLACK_BOX_PAGE_BUILD`                              | No                    | `development`           | The build of the black-box page a full-stack run opens: `development` (Vite dev server) or `production` (built, then previewed). The two `test:rallar:full-stack:*:alm` scripts set `production`, because React's development build slows a page down as its event history grows. `production` builds into `tmp/full-stack-page/<port>` and stops when another server holds the port. The signaling schedule and admitted RTC attempts always run a production page and ignore this. |
| `VITE_RALLAR_API_BASE_URL`                                 | No                    | `http://localhost:8080` | Full-stack API base URL. The Playwright config derives API-v1 `PORT`, `RALLAR_API_BASE_URL`, and `RALLAR_WS_BASE_URL` from this value.                                                                                                                                                                                                                                                                                                                                               |
| `VITE_RALLAR_SPA_BASE_URL`                                 | No                    | `http://localhost:5176` | Full-stack SPA base URL. The Playwright config derives the Vite port and API CORS origins from this value.                                                                                                                                                                                                                                                                                                                                                                           |
| `RALLAR_BLACK_BOX_REQUIRE_FRESH_POSTGRES_API`              | No                    | Disabled                | `1` or `true` refuses to reuse an existing API server; valid only with `postgres` mode.                                                                                                                                                                                                                                                                                                                                                                                              |
| `RALLAR_BLACK_BOX_LIVE_RTC_CLUSTER`                        | No                    | Disabled                | `1` starts two additional PostgreSQL API-v1 processes for the live RTC matrix and the ALM conformance lane; other full-stack runs remain single-process.                                                                                                                                                                                                                                                                                                                             |
| `VITE_RALLAR_API_BASE_URL_B`, `VITE_RALLAR_API_BASE_URL_C` | With RTC cluster mode | None                    | Distinct API origins for browser agents B and C; agent A uses `VITE_RALLAR_API_BASE_URL`. In the ALM lane the sender is on A, the receiver on B and `recipient-b` on C.                                                                                                                                                                                                                                                                                                              |
| `RALLAR_BLACK_BOX_CONTROL_BASE_URL`                        | No                    | `http://127.0.0.1:5180` | Control-server base URL; the Playwright config derives the control port from it.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `RALLAR_BLACK_BOX_EXHAUSTIVE_WORKERS`                      | No                    | `4`                     | Worker count for `playwright.exhaustive.config.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Both modes select `RALLAR_API_CONFIGURATION_PROFILE=prod-in-memory` and use
bounded full-stack fixture credentials. Memory mode takes its database and ICE
behavior directly from that profile. PostgreSQL mode applies only the
run-specific `postgres`, disabled schema bootstrap, and PostgreSQL pub/sub
overrides.

### Rallar Black Box Playwright Test Inputs

These are read by tests under `tests/playwright/rallar-black-box`.

| Variable                                    | Required | Default                          | Usage                                                                                                                                                                         |
| ------------------------------------------- | -------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALLAR_BLACK_BOX_DISTRIBUTED_RECIPES`      | No       | Disabled                         | Boolean gate for live distributed recipe tests.                                                                                                                               |
| `RALLAR_BLACK_BOX_LIVE_DISTRIBUTED_RECIPES` | No       | Disabled                         | Alternate boolean gate for live distributed recipe tests.                                                                                                                     |
| `RALLAR_BLACK_BOX_LIVE_RTC_MATRIX`          | No       | Disabled                         | Boolean gate for the live three-browser RTC matrix.                                                                                                                           |
| `RALLAR_BLACK_BOX_LIVE_ALL_SCENARIOS`       | No       | Disabled                         | Boolean gate for exhaustive live RTC scenarios.                                                                                                                               |
| `RALLAR_BLACK_BOX_ALM_SCOPE`                | No       | `smoke`                          | Scenario coverage for the ALM conformance lane: `smoke` or `full`; any other value is refused.                                                                                |
| `RALLAR_BLACK_BOX_ALM_SKIP`                 | No       | Empty                            | Comma-separated ALM scenario IDs (not keys) withheld from the lane; an unknown ID is refused.                                                                                 |
| `RALLAR_BLACK_BOX_ALM_CARRIERS`             | No       | All carriers                     | Comma-separated ALM conformance carriers (`ws`, `rtc`, `rtc-with-ws-fallback`); others are refused.                                                                           |
| `RALLAR_BLACK_BOX_ALM_ORDER`                | No       | `declared`                       | ALM lane cell order. Supported values: `declared`, `shuffled`.                                                                                                                |
| `RALLAR_BLACK_BOX_ALM_SEED`                 | No       | Minted per family                | Seed of a shuffled ALM lane order, an integer from 0 to 4294967295; only with `shuffled`.                                                                                     |
| `RALLAR_BLACK_BOX_ALM_ROOMS`                | No       | `family`                         | ALM lane room per `family` or per `cell`; a declared own-room cell `cell`, same-context `family`.                                                                             |
| `RALLAR_BLACK_BOX_ALM_ONLY`                 | No       | Every cell                       | Comma-separated ALM scenario keys; `_SKIP` wins; each must run in a selected scope, carrier, family.                                                                          |
| `RALLAR_BLACK_BOX_ALM_FAMILIES`             | No       | All families                     | Comma-separated ALM lane families whose tests run; the plan file names every family; others refused.                                                                          |
| `RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT`     | No       | Unset: no relays                 | Port the lane's API listens on; setting it puts the lane's two network relays below its pages.                                                                                |
| `RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT`   | No       | Unimpaired relays                | JSON `{"stream":…,"datagram":…}`: one impairment per relay for the whole run; only with the port.                                                                             |
| `VITE_RALLAR_GROUP_ID`                      | No       | None                             | Alias for `VITE_RALLAR_ROOM_ID` in the live RTC matrix.                                                                                                                       |
| `VITE_RALLAR_CLIENT_ID`                     | No       | Derived from username or default | Client ID for generic agent A full-stack helpers and restore-session smoke.                                                                                                   |
| `VITE_RALLAR_EXPIRES_AT_EPOCH_MS`           | No       | Future test fallback             | Expiry timestamp for generic restored-session smoke.                                                                                                                          |
| `VITE_RALLAR_REAL_PEER_IDS`                 | No       | Empty                            | Comma-separated peer IDs for live real-provider direct or multicast sends.                                                                                                    |
| `VITE_RALLAR_MESSAGES_RTC_TYPE_ID`          | No       | Test default                     | Type ID for `messages.rtc` tests.                                                                                                                                             |
| `VITE_RALLAR_TYPE_ID`                       | No       | Test default                     | Fallback type ID for `messages.rtc` tests.                                                                                                                                    |
| `VITE_RALLAR_MESSAGES_RTC_TOPIC_ID`         | No       | Test default                     | Topic ID for `messages.rtc` tests.                                                                                                                                            |
| `VITE_RALLAR_TOPIC_ID`                      | No       | Test default                     | Fallback topic ID for `messages.rtc` tests.                                                                                                                                   |
| `RALLAR_BLACK_BOX_DIRECTOR`                 | No       | Disabled                         | Boolean gate for the full-stack director orchestration spec.                                                                                                                  |
| `RALLAR_BLACK_BOX_LOCAL_CONTROL_SMOKE`      | No       | Disabled                         | `1` runs the local control-foundation smoke against `http://localhost:5180`.                                                                                                  |
| `RALLAR_BLACK_BOX_LIVE_RETENTION_SOAK`      | No       | Disabled                         | Boolean gate for the live RTC retention soak; pair with `RALLAR_BLACK_BOX_LIVE_RETENTION_CYCLES=100`.                                                                         |
| `RALLAR_BLACK_BOX_LIVE_RETENTION_CYCLES`    | No       | None                             | Retention soak cycle count recorded in evidence; the evidence check expects `100`.                                                                                            |
| `RALLAR_BLACK_BOX_RTC_DIAGNOSTICS_OUT_DIR`  | No       | None                             | Directory for live RTC matrix diagnostics output.                                                                                                                             |
| `VITE_RALLAR_TOKEN`                         | No       | None                             | Access token for the generic restored-session real-provider smoke.                                                                                                            |
| `RALLAR_BLACK_BOX_SIGNALING_SCHEDULE`       | No       | Disabled                         | Opts in to the RTC signaling measurement on three API processes and a disposable PostgreSQL 16 or 17: `concurrent`, `synchronized`, `waves`, `aged-waves` or `shifted-waves`. |
| `RALLAR_BLACK_BOX_SIGNALING_AGENTS`         | No       | `75`                             | Its agents: 9, 12, 15, 30, 45, 60 or 75, three to a browser.                                                                                                                  |

The signaling measurement accepts PostgreSQL 16 and 17 and in its present form has run on 16. A heartbeat delay takes 75 agents only. It writes to
`RALLAR_BLACK_BOX_STORAGE_DIR`: each API process has a folder there with its timings and, in `replica-links.jsonl`, when a
link to another process went up or down and why.

The ALM conformance lane reads its parameters once, when the spec loads, and only while
`RALLAR_BLACK_BOX_FULL_STACK` is set (`decodeAlmLaneParameters`); it reads the API backend
(`RALLAR_BLACK_BOX_API_MODE`) the same way, so a skipped lane decodes nothing. An empty or blank
value takes the default: `test:rallar:full-stack:memory:alm` sets no scope and runs the `smoke`
scope over every carrier, and `test:rallar:full-stack:postgres:alm` sets `full`. Both scripts start
the lane's API with `RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS` at `120000`, the most the
server accepts, unless the caller sets it: far longer than any hold the lane's cells were measured
to make, so an RTT re-plan is not expected to replace a cell's layout while it holds a send; a
presence change still re-plans at once. The memory API has no live publication, so a `full` cell
that expects the WS server's live resend (`missing-recipient-retry` over `ws`) runs only with
`test:rallar:full-stack:postgres:alm`. `test:rallar:full-stack:postgres:alm:cluster` is that script with
`RALLAR_BLACK_BOX_LIVE_RTC_CLUSTER=1`: the pages of the sender, the receiver and `recipient-b` each use
an API process of their own. Unless the caller names others, it runs the cell `fast-delivery` over `ws`. In CI the
`.github/actions/alm-conformance-lane` action sets the scope and one carrier per runner, and in the
`full` scope, where every carrier is split by family, `RALLAR_BLACK_BOX_ALM_FAMILIES` with the job's
family list. A value outside the accepted set, `RALLAR_BLACK_BOX_ALM_SCOPE` and
`RALLAR_BLACK_BOX_ALM_CARRIERS` included, a `RALLAR_BLACK_BOX_ALM_SEED` without
`RALLAR_BLACK_BOX_ALM_ORDER=shuffled`, a `RALLAR_BLACK_BOX_ALM_SKIP` entry that is not a scenario
ID, or a `RALLAR_BLACK_BOX_ALM_ONLY` key that no cell of the selected scope, carriers and families
runs throws a `RangeError` that names the value and what is accepted, before any browser starts.
`RALLAR_BLACK_BOX_ALM_FAMILIES` selects which family tests run; a key `RALLAR_BLACK_BOX_ALM_ONLY`
names must run in at least one selected family, or the run is refused. A `shuffled` family shuffles
its cells with the seed; a family that names none mints one in `0` to `2147483647`. The same seed
gives the same order of the same cells on every machine. Under `RALLAR_BLACK_BOX_ALM_ROOMS=family` a
cell whose definition declares a room of its own runs in one, and the family's later cells run in a
fresh shared room, so no page rejoins a room it left. The lane prints
`ALM lane plan <carrier>-<scope> family=<family>: order=… seed=… rooms=… cells=…` before the
family's first cell, the observation artifact records the same plan as `cellOrder`, and the
`alm-lane-result/` files record each planned scenario's outcome
(`packages/shared-test/rallar-bb-test/docs/alm-observation-artifact.md`). To rerun a red, set the
same `RALLAR_BLACK_BOX_ALM_ORDER=shuffled` and `RALLAR_BLACK_BOX_ALM_SEED=<seed>` with the same
scope, carriers and rooms, and rerun it first with the same seed;
`RALLAR_BLACK_BOX_ALM_ONLY=<scenarioKey>` then narrows the rerun to one cell.

`RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT` runs the lane behind the two relays of
`packages/shared-test/network-impairment` (D1322). Unset, the lane starts no relay and writes no
relay file. Set to a port, the full-stack configuration starts the lane's API on that port while the
API still advertises `VITE_RALLAR_API_BASE_URL`, and reads the API's readiness there; each family
test then opens a TCP relay on the advertised port, which passes every connection on to the API, and
a UDP relay that stands in for the ports of the pages' peer connections; both close when the test
is over. The pages are given the advertised address as before, so their HTTP and their product
WebSocket go through the TCP relay; the lane's own read of `/api/config` goes straight to the API's
port, and the control server on its own port is not relayed. Set it for the ALM conformance spec
only: under any other full-stack spec nothing listens on the advertised port. The port must be free,
must differ from the advertised one, and the advertised host must be `localhost` or `127.0.0.1`.
`RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT` is a JSON object with two members, `stream` for the TCP
relay and `datagram` for the UDP relay, each a complete impairment (`latencyMs`, `jitterMs`,
`lossRatio`, `bytesPerSecond` or `"uncapped"`, `queueLimitMs` or `"unbounded"`, `seed`), applied to
each direction of every connection or port pair from the first page to the last. TCP delivers or
closes, so a `stream` member with a `lossRatio` above `0` or a `queueLimitMs` is refused; a `seed`
is an integer from `0` to `4294967295`. A value of the port variable that is no port is refused
first and alone, in a `RangeError` of the full-stack configuration, which reads it to start the API
before any spec loads. Every other refused value of either variable, and an impairment without the
port, is named in the same `RangeError` as the other lane parameters. The stream relay carries the
pages' HTTP with their WebSocket and the datagram relay a peer connection's ICE and DTLS handshake
with its data, so an impairment applies to those too. With the relays on, each family also writes
`alm-observation/<cell>-network-relays.json` and fails when that file does not show its carrier's
traffic going through them
(`packages/shared-test/rallar-bb-test/docs/alm-observation-artifact.md`, "The relay traffic file").

Agent-specific test variables are accepted in both long and short forms in
some tests:

| Pattern                                                                                                                         | Usage                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `VITE_RALLAR_AGENT_A_USERNAME`, `VITE_RALLAR_AGENT_B_USERNAME`, `VITE_RALLAR_AGENT_C_USERNAME`                                  | Per-agent login usernames. Agent A can fall back to `VITE_RALLAR_USERNAME`.                                        |
| `VITE_RALLAR_AGENT_A_PASSWORD`, `VITE_RALLAR_AGENT_B_PASSWORD`, `VITE_RALLAR_AGENT_C_PASSWORD`                                  | Per-agent login passwords. Agent A can fall back to `VITE_RALLAR_PASSWORD`.                                        |
| `VITE_RALLAR_AGENT_A_TOKEN`, `VITE_RALLAR_AGENT_B_TOKEN`, `VITE_RALLAR_AGENT_C_TOKEN`                                           | Per-agent restored-session access tokens.                                                                          |
| `VITE_RALLAR_AGENT_A_CLIENT_ID`, `VITE_RALLAR_AGENT_B_CLIENT_ID`, `VITE_RALLAR_AGENT_C_CLIENT_ID`                               | Per-agent restored-session client IDs.                                                                             |
| `VITE_RALLAR_AGENT_A_SESSION_ID`, `VITE_RALLAR_AGENT_B_SESSION_ID`, `VITE_RALLAR_AGENT_C_SESSION_ID`                            | Per-agent restored-session IDs.                                                                                    |
| `VITE_RALLAR_AGENT_A_EXPIRES_AT_EPOCH_MS`, `VITE_RALLAR_AGENT_B_EXPIRES_AT_EPOCH_MS`, `VITE_RALLAR_AGENT_C_EXPIRES_AT_EPOCH_MS` | Per-agent restored-session expiry timestamps.                                                                      |
| `VITE_RALLAR_AGENT_A_ACTOR`, `VITE_RALLAR_AGENT_B_ACTOR`, `VITE_RALLAR_AGENT_C_ACTOR`                                           | Per-agent actor labels.                                                                                            |
| `VITE_RALLAR_A_*`, `VITE_RALLAR_B_*`, `VITE_RALLAR_C_*`                                                                         | Short aliases accepted by some live tests for username, password, token, client ID, session ID, expiry, and actor. |

## apps/rallar-black-box-headless

This is the Vite headless agent page served under `/headless/` (dev port `5179`). Like
`apps/rallar-black-box`, `vite.config.ts` sets `envDir` to the repository root and exposes only `VITE_*`
variables. It reads the same browser runtime bootstrap keys listed under
[Browser Runtime Bootstrap](#browser-runtime-bootstrap). `apps/rallar-black-box-headless/scripts/rendered-smoke.ts` reads
`RALLAR_BLACK_BOX_HEADLESS_PREVIEW_URL` for the rendered smoke target.

## apps/rallar-black-box-control-server

This is a Bun control server. It does not load an env file by itself; set
variables in the shell or through the parent script/process.

| Variable                                        | Required | Default               | Usage                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------- | -------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                          | No       | `5180`                | HTTP and WebSocket listen port. Parsed with `Number(...)`.                                                                                                                                                                                                                                |
| `RALLAR_HTTP_HOSTNAME`                          | No       | `0.0.0.0`             | Bind address. Every interface by default, as local dev, CI and containers need; the Hetzner control unit sets `127.0.0.1` because Caddy fronts it.                                                                                                                                        |
| `RALLAR_BUILD_ID`                               | No       | None                  | The full commit id the process was started from, stated as `build.id` on `GET /health`. Both or neither; without them it states `build: null`, and the server refuses one alone or an invalid one at startup. The Hetzner control unit sets both.                                         |
| `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`            | No       | None                  | That commit's committer time in epoch milliseconds, stated as `build.committedAtEpochMs`.                                                                                                                                                                                                 |
| `RALLAR_PRODUCTION_HARDENING`                   | No       | Disabled              | `1`, `true`, `yes`, or `on` enables production startup validation for black-box control.                                                                                                                                                                                                  |
| `RALLAR_BLACK_BOX_ALLOWED_COMMANDS`             | No       | All command kinds     | Comma-separated allow-list of command kinds accepted by the control service.                                                                                                                                                                                                              |
| `RALLAR_BLACK_BOX_ALLOWED_ORIGINS`              | No       | No origin restriction | Comma-separated request origins accepted by the general request policy.                                                                                                                                                                                                                   |
| `RALLAR_BLACK_BOX_REQUIRE_TLS`                  | No       | Disabled              | Boolean. Rejects non-HTTPS requests unless `x-forwarded-proto` is `https`.                                                                                                                                                                                                                |
| `RALLAR_BLACK_BOX_REQUIRE_RUN_TOKEN`            | No       | Disabled              | Boolean. Requires a valid run token for run/agent operations, and `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET` to sign them. The Hetzner control unit enables it.                                                                                                                             |
| `RALLAR_BLACK_BOX_REQUIRE_READ_TOKEN`           | No       | Disabled              | Boolean. Run, fleet, distributed-run, and artifact GET routes require the same admin/operator authorization as mutations. `/health` and docs remain public. The Hetzner control unit enables it.                                                                                          |
| `RALLAR_BLACK_BOX_ADMIN_TOKEN`                  | No       | None                  | Admin token for creating distributed runs and other admin operations. Admin authorization is open only when both this and `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET` are unset (local use). Prefer operator tokens plus optional break-glass admin token in production.                     |
| `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET`        | No       | None                  | HMAC secret for accepting logged-in operator tokens issued by API-v1, and for signing run tokens. Keep this equal to API-v1 `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET`. Without it run tokens last until the process ends; changing it ends all of them.                                    |
| `RALLAR_BLACK_BOX_RUN_TOKEN_TTL_MS`             | No       | `900000`              | Default issued run-token TTL in milliseconds. Non-negative integer. A request can name another, a day at most.                                                                                                                                                                            |
| `RALLAR_BLACK_BOX_MAX_REQUEST_BYTES`            | No       | `2000000`             | Max JSON request body size. Integer of at least `2000000`, the frame limit the control client applies; the server refuses a lower value at startup.                                                                                                                                       |
| `RALLAR_BLACK_BOX_COMMAND_RATE_LIMIT_MAX`       | No       | `120`                 | Max accepted commands per rate-limit window. Non-negative integer.                                                                                                                                                                                                                        |
| `RALLAR_BLACK_BOX_COMMAND_RATE_LIMIT_WINDOW_MS` | No       | `60000`               | Command rate-limit window in milliseconds. Non-negative integer.                                                                                                                                                                                                                          |
| `RALLAR_BLACK_BOX_STORAGE_DIR`                  | No       | None                  | Directory for persisted `control-snapshot.json` and per-run artifact JSONL under `runs/`. Each run's directory name is the run ID with characters outside `[a-z0-9-]` escaped as `_` plus four lowercase hex digits. If unset, control runs and artifact evidence are in-memory only.     |
| `RALLAR_BLACK_BOX_RETENTION_MAX_RUNS`           | No       | `5`                   | Max retained runs for persistence/cleanup. The automatic sweep keeps the most recently updated ones, as many as a hosted controller deploys with, and removes only completed runs past them. One that never ended goes 7 days after its last sign of life (D1444). `0` keeps all.         |
| `RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS`   | No       | `2000`                | Least milliseconds between two writes of `control-snapshot.json`; a change trails into the next write, and a distributed-run state change or a service stop writes at once. Integer of at least `1`; the server refuses a lower value at startup.                                         |
| `RALLAR_BLACK_BOX_DEADLINE_SWEEP_INTERVAL_MS`   | No       | `1000`                | Milliseconds between deadline sweeps, which judge reload readiness deadlines, cleanup refusals, barrier timeouts and distributed rollups for every run with a connected agent. Heartbeats do not trigger this work. Integer of at least `1`; the server refuses a lower value at startup. |
| `RALLAR_BLACK_BOX_SNAPSHOT_PERSIST_COMMANDS`    | No       | `500`                 | Max recent command snapshots persisted per run. Use `all`, `unbounded`, or `none` for no cap.                                                                                                                                                                                             |
| `RALLAR_BLACK_BOX_SNAPSHOT_PERSIST_RESULTS`     | No       | `500`                 | Max recent result snapshots persisted per run. Use `all`, `unbounded`, or `none` for no cap.                                                                                                                                                                                              |
| `RALLAR_BLACK_BOX_SNAPSHOT_PERSIST_EVENTS`      | No       | `1000`                | Max recent event snapshots persisted per run. Keeps high-volume RTC runs from forcing huge snapshot writes. Use `all`, `unbounded`, or `none` for no cap.                                                                                                                                 |
| `RALLAR_BLACK_BOX_SNAPSHOT_PERSIST_STATS`       | No       | `200`                 | Max recent stats snapshots persisted per run. Use `all`, `unbounded`, or `none` for no cap.                                                                                                                                                                                               |
| `RALLAR_BLACK_BOX_SNAPSHOT_PERSIST_REPORTS`     | No       | `100`                 | Max recent report snapshots persisted per run. Use `all`, `unbounded`, or `none` for no cap.                                                                                                                                                                                              |
| `RALLAR_BLACK_BOX_SNAPSHOT_PERSIST_HEARTBEATS`  | No       | `100`                 | Max recent heartbeat snapshots persisted per run. Use `all`, `unbounded`, or `none` for no cap.                                                                                                                                                                                           |
| `RALLAR_BLACK_BOX_RUNTIME_RETAIN_COMMANDS`      | No       | `1000`                | Max recent command envelopes retained in heap per run. Active distributed command links and pending commands are preserved. Use `all`, `unbounded`, or `none` for no cap.                                                                                                                 |
| `RALLAR_BLACK_BOX_RUNTIME_RETAIN_RESULTS`       | No       | `1000`                | Max recent compact result envelopes retained in heap per run. Full result artifact rows are written to storage when `RALLAR_BLACK_BOX_STORAGE_DIR` is set.                                                                                                                                |
| `RALLAR_BLACK_BOX_RUNTIME_RETAIN_EVENTS`        | No       | `2000`                | Max recent event envelopes retained in heap per run. Full event artifact rows are written to storage when `RALLAR_BLACK_BOX_STORAGE_DIR` is set.                                                                                                                                          |
| `RALLAR_BLACK_BOX_RUNTIME_RETAIN_STATS`         | No       | `500`                 | Max recent stats envelopes retained in heap per run. Use `all`, `unbounded`, or `none` for no cap.                                                                                                                                                                                        |
| `RALLAR_BLACK_BOX_RUNTIME_RETAIN_REPORTS`       | No       | `20`                  | Max recent compact report envelopes retained in heap per run. Report `results` and `events` payloads are omitted server-side.                                                                                                                                                             |
| `RALLAR_BLACK_BOX_RUNTIME_RETAIN_HEARTBEATS`    | No       | `500`                 | Max recent heartbeat envelopes retained in heap per run. Use `all`, `unbounded`, or `none` for no cap.                                                                                                                                                                                    |

Boolean variables accept `1`, `true`, `yes`, or `on` (case-insensitive); anything else is false. Numeric
variables that are negative or not integers silently fall back to their defaults. Every `*_RETAIN_*` and
`*_PERSIST_*` bound accepts `all`, `unbounded`, or `none` for no cap.

`RALLAR_BLACK_BOX_RETENTION_MAX_RUNS` bounds the runs the control server holds with or without a storage
directory; with one it also deletes the swept runs' artifact directories. A run that never ended is removed by its age
instead: 7 days after its last sign of life, once no agent is connected.

Wildcard CORS, unset admin/operator auth, optional run tokens, optional read
tokens, in-memory storage, and unbounded retention are local-only defaults.
Enable `RALLAR_PRODUCTION_HARDENING=1` for production so these settings fail
closed at startup.

## Repository-Level Test And Infrastructure Variables

These are not owned by a single app, but they affect app test runs or local
infrastructure.

### RallarAI Live Evaluation

Normal CI uses deterministic mock providers. These variables opt into live
provider checks for local or scheduled runs.

| Variable                    | Required | Default                  | Usage                                                                                                                          |
| --------------------------- | -------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `RALLAR_AI_LIVE_OLLAMA`     | No       | Disabled                 | `1`, `true`, `yes`, or `on` enables the live Ollama evaluation harness.                                                        |
| `RALLAR_AI_OLLAMA_BASE_URL` | No       | `http://127.0.0.1:11434` | Ollama sidecar base URL for live evaluation. Keep private to the server/test network.                                          |
| `RALLAR_AI_OLLAMA_MODEL`    | No       | `llama-test` in the test | Ollama model ID used by the live evaluation harness.                                                                           |
| `RALLAR_AI_LIVE_WEBLLM`     | No       | Disabled                 | `1` enables browser-run WebLLM live evaluation, read by AR Eye Hunter's `runArenaWebLlmLiveEvaluationIfEnabled`; needs WebGPU. |

### Playwright

| Variable | Required | Default | Usage                                                                                                                                                                                                                                                         |
| -------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CI`     | No       | Unset   | When truthy, `apps/relic-hunters-v1/playwright.config.ts` forbids `.only`, enables 2 retries, switches the reporter to HTML plus list, and disables `reuseExistingServer`; the `apps/rallar-black-box` Playwright configs only disable `reuseExistingServer`. |

### Postgres Infrastructure

| Variable                      | Required                                      | Default                                                         | Usage                                                                                                                                                  |
| ----------------------------- | --------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POSTGRES_USER`               | Container config                              | `app` in `docker-compose.yml`                                   | Postgres container user.                                                                                                                               |
| `POSTGRES_PASSWORD`           | Container config                              | `app` in `docker-compose.yml`                                   | Postgres container password.                                                                                                                           |
| `POSTGRES_DB`                 | Container config                              | `appdb` in `docker-compose.yml`                                 | Postgres container database.                                                                                                                           |
| `RALLAR_POSTGRES_INTEGRATION` | No                                            | Disabled                                                        | `1` enables the dedicated real-PostgreSQL shared-server integration suites. These suites are excluded from the default unit-test discovery.            |
| `DATABASE_URL`                | Required when `RALLAR_POSTGRES_INTEGRATION=1` | Root script fallback: `postgres://app:app@localhost:5432/appdb` | Used by Postgres integration tests and worker fixtures. Also used by API-v1 as described above.                                                        |
| `RALLAR_EXPIRY_WORKER_INPUT`  | Worker-internal                               | None                                                            | JSON payload passed from the Postgres concurrency tests to `packages/tests/shared-server/integration/postgres/test-support/postgres-expiry-worker.ts`. |

Start and migrate the local test database, then run the reusable repository and
concurrency suite followed by the isolated presence-expiry suite:

```bash
npm run db:test:up
npm run test:postgres:integration
npm run test:postgres:presence-expiry
```

Presence-expiry runs last because it deliberately retains fixed-ID outbox
evidence that can interfere with later global outbox workers.

### Shared Black-Box Runner

The shared black-box runner can resolve variables from arbitrary recipe
descriptors using `env` or `fromEnv`. The fixed variables below are used by
bundled live recipes, preflight checks, and remote-browser providers.

| Variable                             | Required                                                  | Default                                                                                                     | Usage                                                                                             |
| ------------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `RALLAR_API_BASE_URL`                | Required for live shared-runner Rallar API recipes        | `https://api.example.com` in dry validation helpers; some preflight docs default to `http://localhost:8080` | Base URL for a live Rallar API service.                                                           |
| `RALLAR_ROOM_ID`                     | Required by live browser validation helper                | `room-1` in dry validation helper                                                                           | Room/group ID used by live browser validation.                                                    |
| `RALLAR_ALICE_USERNAME`              | Required by live browser validation and many live recipes | `alice` in dry validation helper                                                                            | Alice test user.                                                                                  |
| `RALLAR_ALICE_PASSWORD`              | Required by live browser validation and many live recipes | `secret` in dry validation helper                                                                           | Alice test password. Treated as secret in redaction.                                              |
| `RALLAR_BOB_USERNAME`                | Required by live browser validation and many live recipes | `bob` in dry validation helper                                                                              | Bob test user.                                                                                    |
| `RALLAR_BOB_PASSWORD`                | Required by live browser validation and many live recipes | `secret` in dry validation helper                                                                           | Bob test password. Treated as secret in redaction.                                                |
| `RALLAR_MESSAGE_TYPE_ID`             | No                                                        | `black-box.chat.message`                                                                                    | Message type ID for shared live browser validation.                                               |
| `RALLAR_TOPIC_ID`                    | No                                                        | `black-box.chat`                                                                                            | Topic ID for shared live browser validation.                                                      |
| `RALLAR_BLACK_BOX_CONTROL_BASE_URL`  | No                                                        | `http://localhost:5180` (remote-browser provider); `http://127.0.0.1:5180` (full-stack Playwright)          | Base URL for the black-box control server. A recipe `control` block or runner option outranks it. |
| `RALLAR_BLACK_BOX_RUN_ID`            | No                                                        | `remote-browser-run`                                                                                        | Run ID for the remote browser provider.                                                           |
| `RALLAR_BLACK_BOX_AGENT_ID`          | Required by some remote-browser-control live recipes      | `visible-agent-local`                                                                                       | Agent ID for the remote browser provider.                                                         |
| `RALLAR_BLACK_BOX_CONTROL_TOKEN`     | No                                                        | None                                                                                                        | Control token used by the remote browser provider.                                                |
| `RALLAR_BB_REPLICA_LINK_MODE`        | No                                                        | `disabled`                                                                                                  | Link mode a recipe expects of its server; the runner sets it for the servers it starts.           |
| `RALLAR_BB_REPLICA_LINK_PORT_OFFSET` | No                                                        | `100`                                                                                                       | How far above its API port a managed process listens for replica links.                           |
| `RALLAR_BB_USERNAME`                 | No                                                        | None                                                                                                        | Generic fallback username for live preflight credential checks.                                   |
| `RALLAR_BB_PASSWORD`                 | No                                                        | None                                                                                                        | Generic fallback password for live preflight credential checks.                                   |
| `RALLAR_BB_PREFLIGHT_GROUP_ID`       | No                                                        | `bb-live-preflight`                                                                                         | Group ID used by live preflight.                                                                  |
| `RALLAR_BB_GROUP_ID`                 | No                                                        | `bb-live-preflight` fallback                                                                                | Recipe/preflight group ID variable.                                                               |
| `RALLAR_BB_SOAK_GROUP_ID`            | No                                                        | `bb-live-preflight` fallback                                                                                | Soak recipe/preflight group ID variable.                                                          |
| `RALLAR_BB_APPLICATION_ID`           | No                                                        | `black-box-app`                                                                                             | Application ID used by live preflight group setup.                                                |
| `RALLAR_BB_WORKSPACE_ID`             | No                                                        | `default`                                                                                                   | Workspace ID used by live preflight group setup.                                                  |
| `RALLAR_BB_GROUP_NAME`               | No                                                        | Group ID                                                                                                    | Group display name used by live preflight group setup.                                            |
| `RALLAR_PREFLIGHT_CORS_ORIGIN`       | No                                                        | None                                                                                                        | CORS origin used by shared-runner live preflight checks when configured.                          |

The api-v1 black-box runner (`npm run test:api-v1:black-box:*`) sets these for recipes; do not set them by
hand: `RALLAR_BB_RUN_ID` (also part of the default preflight group ID
`bb-live-preflight-<entryId>-<runId>`), `RALLAR_BB_EXECUTION_TOKEN`, `RALLAR_STATE_WRITE_EVIDENCE_OUTPUT`,
`RALLAR_API_BASE_URL_SECONDARY`, `RALLAR_WS_BASE_URL_SECONDARY`, `RALLAR_API_BASE_URL_TERTIARY`,
`RALLAR_WS_BASE_URL_TERTIARY`, and `RALLAR_BLACK_BOX_PGLITE_SNAPSHOT_DIR`.
