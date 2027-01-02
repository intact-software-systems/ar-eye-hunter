# Production Environment Hardening Checklist

API-v1 and Relic hardening belong to the immutable API-v1 configuration
snapshot. Select it with the exact value
`RALLAR_API_CONFIGURATION_PROFILE=prod-hardened`; there is no environment-name alias.
The Relic server adds one check on top of the API-v1 invariants: hardening
requires `group-policy` REST authorization. The black-box control server is a separate process
and owns its explicit `RALLAR_PRODUCTION_HARDENING=1` check.

Configuration is restart-only. A changed profile, override, or secret affects a
process only after restart or redeployment. Startup errors identify variable
names and configuration paths without reporting secret values.

## API-v1 Production

- Set `RALLAR_API_CONFIGURATION_PROFILE=prod-hardened`.
  The `prod` profile turns open registration and the bundled demo clients off
  but enforces none of the hardening invariants, so this step is a manual
  responsibility, not a deploy gate.
- Keep the profile-owned PostgreSQL, PostgreSQL pub/sub, strict read auth,
  admin-only registration, disabled static clients, a TURN provider, HTTPS/WSS
  public URLs, and exact HTTPS CORS settings unless the deployment has a real
  target-specific override.
- Set visible deployment values for `AUTH_ADMIN_CLIENT_IDS`,
  `RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS`, and `METERED_APP_NAME`, or
  `RALLAR_ICE_MODE=cloudflare` with `CLOUDFLARE_TURN_KEY_ID`; all three are
  startup requirements under `prod-hardened` (the inherited admin default
  `admin` is rejected). Administrator identities must be non-demo identities:
  `prod-hardened` rejects only `admin`, while `prod` rejects every
  bundled client ID in `apps/api-v1/resources/authorised-clients.json`.
- Set the six `RALLAR_REPLICA_LINK_*` variables, also for one process: both
  profiles use PostgreSQL pub/sub, and the server does not start without them
  ([Replica Links](./environment-variables.md#replica-links)). The hosted deploy
  scripts set them.
- Keep the `DATABASE_URL` supplied by the host's local PostgreSQL database
  available at runtime. Store
  `RALLAR_AUTH_CREDENTIAL_SECRET`, the TURN secret (`CLOUDFLARE_TURN_API_TOKEN`,
  `METERED_API_KEY`, or both with a reserve), and
  `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET` as platform secrets. The auth secret
  must contain at least 32 characters and remain stable while sessions,
  tickets, or durable AppInbox results can be replayed.
- Configure optional non-secret overrides only from the allowlist in
  [Environment Variables](./environment-variables.md). Do not set
  `ENVIRONMENT`, unprefixed server `API_BASE_URL`, or removed formation and
  dissemination settings.
- Keep IPv6 disabled on the hosts: limits per address count the whole address, so IPv6 needs counting by its first
  64 bits first.
- Terminate client traffic behind a trusted reverse proxy that sets the client address header (`Cf-Connecting-Ip`,
  `X-Real-IP`, `X-Forwarded-For`, or `Forwarded`) from the connection and strips whatever the caller sent: the
  per-address limits, temporary-room creation among them, count by the address the proxy states.

## Relic Server Production

- Apply the complete API-v1 production checklist to the embedded server.
- Keep the `prod-hardened` profile-owned `group-policy` setting and omit
  `RELIC_REST_AUTH_MODE`.
- Keep `RELIC_AI_EXPEDITION_OLLAMA_BASE_URL` private when
  `RELIC_AI_EXPEDITION_MODE=ollama`.
- Snapshot reads require full group read permission, commands require room send
  permission, and reset requires active owner/admin permission.

## Hetzner Disposable Controller

The controller VM is intentionally ephemeral and selects
`RALLAR_API_CONFIGURATION_PROFILE=prod-in-memory`. Its deployment and rollout
scripts write only the controller-owned override subset, preserve stable auth
and operator secrets, remove unrecognized or obsolete entries, and install
`/etc/rallar/api-v1.env` as root-owned mode `0600`. Restarting API-v1 loses
in-memory sessions and runtime state.

## Black-Box Control Production

- Set `RALLAR_PRODUCTION_HARDENING=1`.
- Set exact HTTPS `RALLAR_BLACK_BOX_ALLOWED_ORIGINS` and
  `RALLAR_BLACK_BOX_REQUIRE_TLS=1`.
- Set `RALLAR_BLACK_BOX_REQUIRE_RUN_TOKEN=1` and
  `RALLAR_BLACK_BOX_REQUIRE_READ_TOKEN=1`.
- Store `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET` as a platform secret equal to
  the API-v1 issuer secret. An optional admin token is break-glass only.
- Build the page with the API and the control server its commands may use
  (`VITE_RALLAR_API_BASE_URL`, `VITE_RALLAR_CONTROL_URL`); it uses no others.
- Set `RALLAR_BLACK_BOX_STORAGE_DIR` and a positive
  `RALLAR_BLACK_BOX_RETENTION_MAX_RUNS`.

## Hosted Servers

- Set up the [database backups](./database-backup-runbook.md) and practise one restore. The status output of each server
  with a database says `healthy`.
- Set up the [alerts](./hosted-server-alerts-runbook.md) on each server and prove one message on a phone.

## Secret Hygiene

- Keep deployment secret files root-owned and mode `0600`.
- Keep local `.env` files ignored and outside static browser builds.
- Prefer bearer headers over query tokens.
- Treat `VITE_*`, `API_*`, browser URLs, local storage, and SPA audit files as
  public.
- Do not print, upload, or place secret-store exports in workflow artifacts.
