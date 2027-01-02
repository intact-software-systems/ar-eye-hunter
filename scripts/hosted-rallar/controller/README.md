# Rallar Hetzner Controller Scripts

These scripts configure the Hetzner controller fleet on Ubuntu 24.04 LTS. The
fleet is split into three single-role servers; each server runs the same script
tree and selects its surface with `RALLAR_CONTROLLER_ROLE` (`api`, `control`, or
`games`, defaulting to `api`).

Run every script as `root`. When a live server is in trouble, start at the
[server handbook](../../../docs/server-handbook.md).

## Server Roles and DNS

| Server                             | Role      | Services                                                       | Postgres              |
| ---------------------------------- | --------- | -------------------------------------------------------------- | --------------------- |
| `rallar-controller-fsn1-01` (fsn1) | `api`     | api-v1 (Bun) + Caddy                                           | local `rallar_api_v1` |
| `rallar-controller-02` (hel1)      | `control` | control-server (Bun) + headless browser workers + Caddy        | none                  |
| `rallar-controller-03` (hel1)      | `games`   | relic-hunter-server-v1 + ar-eye-hunter-server-v1 (Bun) + Caddy | local game stores     |

Intended DNS records (documented here; live DNS is not managed by these
scripts):

| Host                           | Role    | Backend                                                                                                        |
| ------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------- |
| `api.rallar.intactss.com`      | api     | `127.0.0.1:8080`, `:8081`, `:8082` (round robin over the replicas whose `GET /api/config` health check passes) |
| `blackbox.rallar.intactss.com` | api     | static SPA (`/var/www/rallar-black-box`)                                                                       |
| `control.rallar.intactss.com`  | control | `127.0.0.1:5180`                                                                                               |
| `relic.rallar.intactss.com`    | games   | `127.0.0.1:8090`                                                                                               |
| `ar-eye.rallar.intactss.com`   | games   | `127.0.0.1:8091`                                                                                               |

Each role's script set reads `RALLAR_CONTROLLER_ROLE` from the environment.
Every script defaults to `api`, so an unset role on the api server preserves the
pre-split behaviour. Set it explicitly on the other two servers (for example in
the root shell profile or before each invocation):

```sh
export RALLAR_CONTROLLER_ROLE=control   # on rallar-controller-02
export RALLAR_CONTROLLER_ROLE=games     # on rallar-controller-03
```

Role responsibilities:

- **api** — installs Postgres, writes `api-v1.env`, builds and serves the
  black-box SPA (and its `black-box-spa.env` audit), applies Prisma migrations,
  preserves public `RALLAR_BLACK_BOX_*` settings, and writes the
  deployment-readiness stamp. It no longer writes `control-server.env` or the
  control-server unit.
- **control** — writes `control-server.env`, installs the control-server and
  headless-worker units, and serves `control.*`. It runs no Postgres and applies
  no Prisma migrations. The control-server operator token secret must match the
  api server's `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET`; supply it explicitly or
  copy it from the api server.
- **games** — installs Postgres, writes `relic-hunter-server-v1.env` and
  `ar-eye-hunter-server-v1.env`, installs both game-server units, applies
  Prisma migrations per game store, and serves the two game hosts.

## Copy Scripts To The VM

Copy the script tree to each server, then SSH in. Replace the host for the role
you are provisioning:

```sh
for host in api.rallar.intactss.com control.rallar.intactss.com relic.rallar.intactss.com; do
  ssh root@"${host}" 'rm -rf ~/rallar-controller && mkdir -p ~/rallar-controller'
  scp -r scripts/hosted-rallar/controller/. root@"${host}":~/rallar-controller/
done
```

Then on each server:

```sh
ssh root@<host>
cd ~/rallar-controller
chmod +x *.sh
ln -sf ~/rallar-controller/15-logs.sh /usr/local/bin/rallar-logs
export RALLAR_CONTROLLER_ROLE=<api|control|games>
```

## Run Order

Install base runtime dependencies (Node.js, Bun, Caddy, and — only for the
`api` and `games` roles — the Ubuntu `postgresql` server):

```sh
./01-install-runtime.sh
```

To move a server that already runs to another Node.js major, follow
[Changing the Node.js Major](#changing-the-nodejs-major).

Deploy the repo, configure the role's env files, install the role's systemd
units, build the SPA on `api`, and configure the role's Caddy:

```sh
./02-deploy-controller.sh
```

Enable TURN for production WebRTC without putting a secret in Git or shell
history (api role):

```sh
./13-configure-turn.sh
```

The script prompts for the Cloudflare pair (`CLOUDFLARE_TURN_KEY_ID` and a silent
`CLOUDFLARE_TURN_API_TOKEN`) and then for the Metered pair (`METERED_APP_NAME` and
a silent `METERED_API_KEY`). An empty first value skips that provider. It writes
`/etc/rallar/api-v1.secrets.env` as a root-only `0600` file, and restarts every
API replica the role lists (each replica unit already reads that file, and reads
it only at start).
When the file ends up with a Cloudflare pair, the ICE mode is `cloudflare` and a
Metered pair is its reserve; with Metered alone the mode is `metered`.
When the secret file already exists, it replaces only the pairs given and the ICE
mode, and preserves other supported assignments; an unreadable or unsupported file,
or one that would hold half a pair, blocks synchronization without replacing it.
Blank provider values in the file are dropped, because the API refuses them.
New values must use the same simple unquoted assignment format.
To stop using Cloudflare, remove its two GitHub secrets, delete its two lines from
the file, and run the script again with the Metered pair. Without a Metered pair,
delete the `RALLAR_ICE_MODE` line too and run `./06-restart-controller.sh`; the API
then gives out no TURN servers.
The order of switching to Cloudflare, and of going back to an older release, is in
[Switching to Cloudflare TURN](#switching-to-cloudflare-turn).
Every replica unit that `rallar-controller-role.sh` writes names this optional
secret file, so redeploys keep TURN enabled when the file exists.

Run public smoke checks (api checks the API, control checks the control server
and SPA, games checks the two game servers):

```sh
./03-smoke-controller.sh
```

Run a distributed recipe manifest against connected headless browsers and export
artifacts (control role):

```sh
RALLAR_DISTRIBUTED_MANIFEST_PATH=/tmp/manifest.json \
RALLAR_DISTRIBUTED_CONTROL_RUN_ID="${RALLAR_BLACK_BOX_RUN_ID}" \
./14-run-distributed-recipe.sh
```

The manifest supplied to `14-run-distributed-recipe.sh` must already be the
workflow's materialized run manifest. Its distributed/control run identifiers
and top-level group must exactly match the worker environment. The runner
rejects a mismatch before creating a distributed run.

The supported workflow does not reset the database between recipes. Spawned
Hetzner runs with no explicit `room_id` receive a deterministic group unique to
the GitHub workflow run attempt; all worker and executable manifest identities
are rebound to it before upload. An explicit room remains stable, while
external, mixed, and no-spawn runs preserve the checked-in manifest group.
Completed groups are retained for normal server expiry and diagnostics.
Preservation includes the application and workspace. Split topology
prepare/run operations compare the stable source-manifest hash rather than the
run-specific materialized-manifest hash.

Stop the role's services:

```sh
./04-stop-controller.sh
```

Start them again:

```sh
./05-start-controller.sh
```

Restart them:

```sh
./06-restart-controller.sh
```

Hold one API replica down for a fault leg (api role), then start it and wait
for that replica's own `GET /api/config` on its loopback port:

```sh
./18-fault-api-replica.sh --unit rallar-api-v1-2.service --hold-seconds 30 \
  --record /var/lib/rallar-controller/api-replica-fault.json
```

The record is written as root, so name a path in a directory only root can
write, such as `/var/lib/rallar-controller`, the controller lock's directory.

The stop is `systemctl stop`, the unit's graceful shutdown, not a crash. The
hold is 1 to 300 s. `--health-attempts` (1 to 60, default 30) bounds the health
wait: one attempt is a request given up after 2 s, then a 1 s pause, so the
wait is at most 3 s per attempt.

Before any `systemctl` call, and without writing a record, the script exits 2
for a caller that is not root, an invalid argument, an invalid
`RALLAR_CONTROLLER_ROLE`, a unit the role does not list, a role or an
environment that lists anything but API replica units
(`rallar-api-v1.service`, `rallar-api-v1-<n>.service`), a replica with no port,
a missing `systemctl`, `curl`, `jq` or `flock`, a `--record` path that is a
symbolic link or an existing file that is not a regular file (it is left
untouched; the directories above it are not checked), or a record file it
cannot write. These refusals exit 2 with their output closed as well. A record
path that passes is emptied at that point, so a run that is killed leaves an
empty record, not an earlier run's.

It then takes the controller lock that `02-deploy-controller.sh` and
`08-rollout-controller.sh` take, without waiting, and holds it until it exits;
and it asks `systemctl is-active` of every API replica unit. From here every
exit writes the record: `unit`, `port`, `holdSeconds`, `stopMode`
(`"graceful"`), the epoch milliseconds `stopRequestedAtEpochMs`,
`stoppedAtEpochMs`, `startedAtEpochMs` and `healthyAtEpochMs` (`null` for a
step it did not reach), and `outcome`:

| `outcome`     | Exit          | Meaning                                                                                                                             |
| ------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `refused`     | 3             | The controller lock was held, or an API replica unit was not active. Nothing was stopped.                                           |
| `recovered`   | 0             | The replica was stopped, held, started, and answered.                                                                               |
| `unhealthy`   | 1             | The replica was started and did not answer within the health wait.                                                                  |
| `interrupted` | 129, 130, 143 | A `HUP`, `INT` or `TERM` signal ended the run; later ones are ignored while the replicas start.                                     |
| `failed`      | non-zero      | A stop or a start failed, the record could not be written, or another signal that ends the script (`USR1`, `USR2`, `ALRM`) arrived. |

Once the script has asked for the stop, every one of these exits starts every
API replica unit first, with or without its output still open. Before that it
starts nothing. A `KILL` signal, an out-of-memory kill or a host reboot runs
none of this: the record stays empty, and after a kill the replica stays down
until something starts it, for example `05-start-controller.sh`. A killed
script holds neither the controller lock nor its caller's output: the hold's
`sleep`, which outlives it, has no copy of either.

A manifest can ask for this fault inside its run's publishing window:

```json
"metadata": { "apiReplicaFault": { "unit": "rallar-api-v1-2.service", "holdSeconds": 30, "secondsAfterWindowOpens": 60 } }
```

`14-run-distributed-recipe.sh` checks these fields before it creates the run, and refuses a unit the host's role
does not list, a hold outside 1 to 300 s, a wait outside 0 to 3600 s, or a manifest without a subscriber role.
Once the run has started it starts `20-fault-api-replica-in-window.sh` beside it. That script asks the control server
once a second whether every agent of a role named `...-subscriber` has counted a message, waits the stated time, and
becomes `18-fault-api-replica.sh`. The record is `api-replica-fault.json` among the run's artifacts; no file means that
no stop was tried. Before the stop the script touches no unit, and it ends when the run ends, when the script that
started it (`--runner-process-id`) is gone, or when nobody reads its output any more. A fault that is still going on when
the run ends is ended, with every replica started, before the end is written to the log and the artifacts are read, so
also when nobody reads the log any more. A fault that does not complete never changes the run's result.

`21-start-api-replicas.sh` starts every API replica unit, for the case that the fault was killed. The runner workflow
runs it right after the run, also after a failed or cancelled one, for a manifest with a fault. It waits up to 600 s for
the controller lock, because a rollout holds the units down on purpose and a fault may still hold the lock. It fails when
the lock does not become free, and when a replica does not run after its start. It can be run by hand:

```sh
./21-start-api-replicas.sh
```

`14-run-distributed-recipe.sh` runs `19-record-api-host-figures.sh` beside every run. It records the build
each API replica states as the run starts, each replica's resident memory every 5 s, and the row counts of the
tables a run grows, before and after it, in
`api-host-figures.json` among the run's artifacts, and ends with the run. It only reads, and its failure
leaves the run's result alone. The fields are in
[the recipe runbook](../../../docs/rallar-hetzner-distributed-recipes.md#artifacts).

Show the role's service status, the state of the alerts, memory, and recent logs:

```sh
./07-status-controller.sh
```

Set up the alerts of a server once, on each server. It asks for the two addresses, keeps them in
`/etc/rallar/alerts.secrets.env`, and sends a test message. A rollout then keeps the alerts current; a server
without that file stays without alerts, and the status says `not configured`. The
[alerts runbook](../../../docs/hosted-server-alerts-runbook.md) has the accounts to make first, the limits, and
what to do for each message:

```sh
./24-configure-alerts.sh
```

For a read-only hosted preflight, dispatch the existing **Deploy Hetzner
Controller** workflow with `action=inspect` and `ref` set to the reviewed full
40-character commit. This path streams the reviewed effective-env reader, shared public-settings
validator, and `07-status-controller.sh --inspect` over SSH stdin. It prints one JSON object
with only source, migration, timing/topology, reviewed public operator settings,
readiness, service/activity, health, and aggregate store-continuity evidence.
`queueRows` counts `resource_inbox` and `resource_inbox_results` by type, state, month of
creation, year of expiry and whether the expiry has passed. Expiry year 9999 means that a row
has no expiry yet, as an unfinished command; an expired row waits for the next eviction, which
runs every 15 s. It reads each table once, within 20 s. When that fails, `queueRows` says why
under `notRecorded` and the inspect goes on.
`operatorSettingsSha256` fingerprints the complete validated ten-setting value
projection as compact JSON with sorted keys and a trailing newline. Compare this
opaque SHA-256 before and after operations at the same reviewed source, even
when GitHub masks public values in logs. It adds no snapshot or retained state.
The `operatorSettings` object projects ten named public values from the SPA
environment, checks their expected shapes, and compares duplicate API/control
CORS and SPA build values. Public health probes use those configured URLs. It does not copy scripts,
sync secrets, write remote files, or run rollout. A missing required field or
failed read makes the workflow fail. The normal status command above remains
verbose and can include journals, so do not use it for this preflight.

Before a timing diagnostic, compare the deployed migration ledger with the
source migration list in the inspect JSON and review any pending, failed, or
different migration separately. Require both prior timing keys to be present
and exactly `RALLAR_TIMING_LOGS=0` and
`RALLAR_APP_INBOX_PHASE_TIMING=false`. A missing or mixed pair cannot be
restored by the existing boolean writer, so it blocks the diagnostic. Record
all four topology keys as present/value pairs and keep the full inspected
source commit for restoration. Each reported key also names its effective
environment or secret-file source. A secret-file timing/topology override
blocks an explicit diagnostic or topology rollout because the ordinary env
writer cannot change its effective value. Check for other operator activity
immediately before dispatch; inspect is a point-in-time observation, not a lock.

The same workflow defaults to `action=rollout`, `server_timing=false`, and
`apply_topology=false`; ordinary rollouts preserve existing topology values.
For explicit restoration, use the same reviewed full commit with
`apply_topology=true` and supply every `rtc_topology_*` input. An empty input
removes that key; a positive integer sets it. The workflow passes the values
to the existing rollout writer. Set `preserve_public_settings=true` for both
preparation and restoration, with `ref` set to the reviewed full commit. The
deploy workflow omits its public input assignments in this mode. On-controller,
`08-rollout-controller.sh` reads and validates all ten persisted public values,
their Vite mirrors, effective API/control CORS, and SPA-origin membership before
applying defaults or changing checkout, builds, configuration, or services.
Persisted values override conflicting incoming public settings; timing and
topology still use their explicit writers. Missing, malformed, or inconsistent
public state blocks the operation. Keep masked log values masked: preservation
reads the actual values at their existing controller owner without reconstructing
or transmitting them through workflow inputs. Caddy and
Playwright choices are transient execution inputs, not persisted settings;
restoration may leave them false and should verify prior service health/state.
Run `action=inspect` again after the diagnostic and after restoration. Compare
source identity, public-settings fingerprint, migrations, timing/topology, database/role/table OIDs, aggregate
auth/group counts, service state, health, and failure fence before declaring
restoration complete.
Restore even if the diagnostic or artifact acquisition fails.

For an intentional public-setting change with preservation disabled, inspect keys map to workflow inputs as follows:

| `operatorSettings` key             | Rollout input          |
| ---------------------------------- | ---------------------- |
| `RALLAR_BLACK_BOX_SPA_URL`         | `spa_url`              |
| `RALLAR_BLACK_BOX_CONTROL_URL`     | `control_url`          |
| `RALLAR_API_BASE_URL`              | `api_base_url`         |
| `RALLAR_API_CORS_ORIGINS`          | `api_cors_origins`     |
| `RALLAR_BLACK_BOX_ALLOWED_ORIGINS` | `control_cors_origins` |
| `RALLAR_BLACK_BOX_ROOM_ID`         | `room_id`              |
| `RALLAR_BLACK_BOX_AGENT_PREFIX`    | `runner_agent_prefix`  |
| `RALLAR_BLACK_BOX_AGENT_COUNT`     | `runner_agent_count`   |
| `VITE_RALLAR_APPLICATION_ID`       | `application_id`       |
| `VITE_RALLAR_WORKSPACE_ID`         | `workspace_id`         |

Tail app and headless browser logs from anywhere on the VM:

```sh
rallar-logs
rallar-logs -f
rallar-logs --browser -f
rallar-logs --services api,control,caddy --since "30 min ago"
rallar-logs --grep rtc-realtime --follow --pager
```

`rallar-logs` reads systemd journals for the Rallar API, control server,
headless browser worker, and Caddy. Browser logs come from the headless worker;
by default the worker logs browser warnings, errors, and page errors. Set
`RALLAR_BLACK_BOX_BROWSER_LOG_LEVEL=info` or `debug` before starting workers to
capture more console output. Debug mode also logs failed browser requests.

Roll out the latest version from Git using a controlled stop/update/start flow:

```sh
./08-rollout-controller.sh
```

Start headless browser workers on the controller VM:

```sh
RALLAR_BLACK_BOX_AGENT_COUNT=2 \
RALLAR_BLACK_BOX_USERNAME=<user> \
RALLAR_BLACK_BOX_PASSWORD=<password> \
./09-start-headless-workers.sh
```

Stop, restart, or inspect headless browser workers:

```sh
./10-stop-headless-workers.sh
./11-restart-headless-workers.sh
./12-status-headless-workers.sh
```

The stop/start/restart/rollout scripts manage only the services their role
installs:

```text
api     rallar-api-v1.service
        rallar-api-v1-2.service
        rallar-api-v1-3.service
control rallar-black-box-control.service
games   rallar-relic-hunter-server-v1.service
        rallar-ar-eye-hunter-server-v1.service
```

The API replicas, the game servers and the control server bind only `127.0.0.1`
(`RALLAR_HTTP_HOSTNAME`), so nothing reaches them around Caddy. The limits per
client address of the API and the games use the address Caddy sees on the connection: it sets `X-Real-IP`
itself and removes `Cf-Connecting-Ip` and `Forwarded`. This is right
while callers connect to Caddy directly, as they do on the games hosts. If a
proxy is ever put in front of a host, look at these Caddy lines again: Caddy
would then see that proxy's address for every caller.

Each API replica unit also carries `RALLAR_API_REPLICA_COUNT` (the length of the
role's replica list), and every per-client limit the API env file names (login,
registration and WebSocket ticket rate limits, state API, group admission, ICE,
friends, parties, matchmaking and tournament quotas, and the password-derivation
concurrency bound) is a fleet limit: each replica enforces its share, the limit
divided by the replica count, rounded up and never below 1. The fleet limit is
therefore approximate. Round-robin spreads one client's requests evenly only on
average, so a client can be refused somewhat before the fleet limit when its
requests cluster on one replica, and rounding up lets the fleet admit up to one
request fewer than the replica count beyond the limit.

On the api host Caddy compresses (`zstd`, `gzip`) the answers to two requests
and nothing else: the `POST` heartbeat of a client session and the `POST`
heartbeat of a group session (`.../sessions/{sessionId}/heartbeat/requests/{requestId}`).
Any other answer is compressed only once it is added to the matcher in
`write_rallar_role_caddyfile`. An answer that gives access must not be
added, because its compressed size can reveal the credential (BREACH).

Caddy is left running so HTTPS/static SPA stays available. To include Caddy:

```sh
RALLAR_INCLUDE_CADDY=1 ./04-stop-controller.sh
RALLAR_INCLUDE_CADDY=1 ./05-start-controller.sh
RALLAR_INCLUDE_CADDY=1 ./06-restart-controller.sh
RALLAR_INCLUDE_CADDY=1 ./08-rollout-controller.sh
```

The headless worker (`rallar-black-box-headless-worker.service`) is installed by
the control role's deploy but started and stopped only through the dedicated
`09`/`10`/`11`/`12` headless-worker scripts.

Important: these scripts stop or start services on the VM. They do not stop
Hetzner billing. Delete the VM if you want billing to stop.

Also note that the `api` and `games` roles use the `prod` profile on a
PostgreSQL server on the same VM (database `rallar_api_v1` on api; one store
per game server on games). Stopping, restarting, deploying, and rolling out keep
existing data. `02-deploy-controller.sh` provisions a store only when its role's
environment, database role, and database are all absent. Both deploy and rollout
apply Prisma migrations before a DB-bearing service starts. Control-server
snapshots are persisted under `/var/lib/rallar-black-box-control` on the control
server.

The default controller deployment uses local ICE unless TURN is
configured. Do not treat it as the hardened `prod-hardened` profile. For
production, follow the exact selector and platform-secret guardrails in
[`docs/production-env-hardening-checklist.md`](../../../docs/production-env-hardening-checklist.md).

## Database Backups

With `/etc/rallar/database-backup.env` on the server, a deploy and a rollout set up a continuous, encrypted copy of its
PostgreSQL to S3-compatible storage; without that file they copy nothing. `23-restore-database.sh` restores it, also onto
a new server. The [database backup runbook](../../../docs/database-backup-runbook.md) has the setup, the status, the
restore and the files to keep off the server.

## Changing the Node.js Major

`01-install-runtime.sh` installs the Node.js major that the repository's `.nvmrc`
declares. The number is written in the script, because the script is copied to
the server without the rest of the repository; a test fails when the two differ.
Merging a new number changes no server. No workflow runs this script, so a server
keeps its Node.js until an operator runs the script there.

What runs on Node.js: `npm ci` and the Prisma migrations of a deploy or rollout,
the SPA builds and Playwright on `api`, and Playwright and the headless worker on
`control`. The headless worker is the only service. The API, control and game
servers run on Bun.

Before you start, confirm from any machine that NodeSource serves the major. The
first command must list the server's `dpkg --print-architecture`, the second must
print a version of that major (shown for Node.js 26 on `amd64`):

```sh
curl -fsS https://deb.nodesource.com/node_26.x/dists/nodistro/InRelease | grep '^Architectures:'
curl -fsS https://deb.nodesource.com/node_26.x/dists/nodistro/main/binary-amd64/Packages | grep '^Version: 26'
```

Then, on one server at a time, while no recipe, deploy or rollout runs:

1. Copy the scripts of the merged commit to this server only: use the block in
   [Copy Scripts To The VM](#copy-scripts-to-the-vm) with this one host in its
   list. It replaces the folder that a running rollout reads. Then set
   `RALLAR_CONTROLLER_ROLE`.
2. Note `node -v`. On `control`, also note whether
   `systemctl is-active rallar-black-box-headless-worker.service` says `active`,
   then stop the worker with `./10-stop-headless-workers.sh`.
3. Run `./01-install-runtime.sh`. apt upgrades the installed `nodejs` package in
   place. The script also upgrades the Ubuntu packages and Caddy, so Caddy and, on
   `api` and `games`, PostgreSQL can restart, and requests can fail for a moment.
4. The script must end with `Runtime installation complete.` It stops at
   `apt update` when NodeSource does not serve the major, and with
   `Node.js 26.x required` when apt kept another one. In both cases the old Node.js
   is still installed: run the `sed` line and the `apt update` under "To go back".
5. On `control`, start the worker again with `./11-restart-headless-workers.sh` if
   it was active.
6. Run `./03-smoke-controller.sh`. It checks the services and never runs Node.js.
   On `api` and `games` the next rollout is the first to use the new Node.js, so
   start one while you are present. The installed packages need no rebuild before
   that.

The script itself restarts no service for Node.js. A worker that was left running
keeps the old, deleted Node.js binary until it restarts. Where Ubuntu's
`needrestart` is installed, its Ubuntu 24.04 default restarts such a service
during the upgrade, which would interrupt a recipe; step 2 avoids both.

**To go back**, running an older commit's script is not enough: apt keeps the
newer package. Stop the worker as in step 2, then name the older major (here 24):

```sh
sed -i 's/node_[0-9]*\.x/node_24.x/' /etc/apt/sources.list.d/nodesource.list
apt update
apt install --allow-downgrades 'nodejs=24.*'
node -v
```

Start the worker again as in step 5. The next run of the current
`01-install-runtime.sh` upgrades Node.js again. The upgraded Ubuntu packages and
Caddy stay as they are.

## Controlled Rollout

`08-rollout-controller.sh` is intended for routine upgrades after the initial
deploy has already installed system packages, env files, systemd units, Caddy,
and a first build. Start it from GitHub for the games server and the control server: see
[Games Server Rollout](#github-action-games-server-rollout) and
[Control Server Rollout](#github-action-control-server-rollout).

It performs:

```text
1. Verify root, validate persisted public settings when preservation is enabled
   (api role), then check required commands, effective existing-store
   configuration (api/games), and that nobody changed the files of the running
   build.
2. Fetch origin and find the commit of RALLAR_REPO_REF, default main. On api, refuse it while API rollouts are on hold for another
   commit (see [Going back on the API](#going-back-on-the-api)). The commit
   is refused, with everything untouched, unless it carries `package-lock.json`,
   each role app's `src/main.ts` and `src/check-configuration.ts` and no
   `deno.json`, and pins a Bun no newer than the installed one.
   `02-deploy-controller.sh` refuses the same. Then remove the older builds that
   nothing uses, and add a folder for the new one
   (see [The folder of each build](#the-folder-of-each-build)).
3. Run npm ci in that folder.
4. On api: build the rallar-black-box SPA with public `VITE_RALLAR_*` defaults.
5. On api/games: install the Ubuntu `postgresql` server if absent and keep it
   enabled.
6. On api/games: prepare the replica link certificates, new ones when needed.
   Ask the new build whether it accepts the configuration it will start with
   (see below). A refusal ends the rollout here, with the old build running.
   On api, this also prepares the translated code that the servers start from.
   Then put the certificates in place (api/games) or copy the stored runs
   (control; a failed copy ends the rollout here too).
7. Do what the old build need not stop for. On api: copy the static SPA files to
   `/var/www/rallar-black-box.new`, and ask whether a migration of the new build waits. On api/games: apply the database backup settings, unless they restart
   PostgreSQL. A failure ends the rollout here, with the old build running.
8. Stop the role's services. On api/games: apply the backup settings that restart PostgreSQL.
9. Put the systemd units that name the new folder in place, with the store failure
   file of each server on api/games, so that nothing starts as the new build before
   its store is migrated. On games, each game's unit follows right before that
   game's migration. On api/games: install the environment file that was checked in
   step 6 with the units that read it. It has the browser origins of this rollout and,
   on api, the timing settings. On control: refresh control-server browser origin policy.
10. On api/games: retain the validated databases, credentials, and operator
    allowlist, and run `bunx prisma migrate deploy` in the new build's `apps/api-v1`
    as the `rallar` user (api) or per game store (games). It removes the store
    failure file when it succeeds. On api this step does not run when step 7 said that none
    waits; the file then goes at once.
11. Start the role's services together. While they start: on api, put the copied SPA files in
    place at `/var/www/rallar-black-box` and write `/etc/rallar/black-box-spa.env` as a
    non-secret audit file; refresh the role's Caddy reverse-proxy config. On api, reload Caddy
    when every server answers; on control and games reload it at once. A rollout that also
    stopped Caddy (`RALLAR_INCLUDE_CADDY=1`) starts it at once, and on api reloads it when every
    server answers. The script waits up to 30 s for each server, and 2 s for one try. Then run
    the role's other local/public health checks. On api, note the commit as completed.
12. Refresh the role's alerts when they are configured. A failure is a warning and does not end the rollout.
13. Print the role's service status and recent logs.
```

On api the players are away from step 8 until Caddy has reloaded in step 11. That was 2 to 4 s on a test machine when no
migration waited. Caddy reloads there only when every server answers: a Caddy that reloads asks each server at once
whether it is up, and then only every `health_interval`, so an earlier reload would leave the players out for one more interval.
A player who returned through the first server before the slowest one answers is cut once more by the reload.
In step 7 `prisma migrate status` of the new build says whether a migration waits. When the store does not answer, or a
migration did not finish, step 10 runs with the servers stopped.

The script refuses to replace a build whose files were changed on the VM. If the download, dependency install, cache warmup, SPA build,
configuration check, or a part of step 7 fails, the services remain running on the previous process. If failure happens after
the services are stopped, the script attempts to start them again, except a server whose store
failure file is there. The script writes `/etc/rallar/<server>.store-failure` right before that server's
unit changes, and the migration removes it when it has succeeded, or the script does when none was needed. The script reports it as an `::error::`
(`07-status-controller.sh` shows the API's), and the server stays stopped until a rollout
succeeds. Each unit carries `ConditionPathExists=!` with that file, so systemd skips
starting the server at boot or by hand while it exists, also after a rollout that was killed. When the first
game's migration fails, the second game goes on as the old build.

On the api role, `02-deploy-controller.sh` and `08-rollout-controller.sh` write one
unit per replica the role lists, and disable, stop and delete every
`rallar-api-v1*.service` the list no longer names, so a shorter replica list
leaves no stray replica claiming AppInbox work from the shared store. They remove
`rallar-black-box-control.service` from an API host in the same way: the control
server has a host of its own. `/etc/rallar/control-server.env` and
`/var/lib/rallar-black-box-control` stay, because the api role still reads them.
On a host that has the control server's unit and no API unit, `02-deploy-controller.sh`
refuses the role api, which is the default, before it changes anything.

#### The folder of each build

`/opt/rallar/ar-eye-hunter` is the host's git clone. A rollout only fetches into it.
Every build runs from a git worktree of that clone in a folder of its own:

```text
/opt/rallar/releases/<commit>-<six characters>
```

The systemd units name the folder, and nothing else records which build runs:

```sh
grep -H '^WorkingDirectory=' /etc/systemd/system/rallar-*.service
```

- A rollout always makes a new folder, also for a commit that ran before. Until it
  stops the servers it changes neither the units nor the running build's folder, so
  a server that crashes, or a host that reboots, starts the old build again. This
  holds during `npm ci`, and after a rollout that failed or was killed there.
- After the stop, the units name the new folder. They are written beside the live ones
  first and put in place by renames, so a full disk leaves every live unit whole.
  Until its store is migrated, a server with a new unit stays stopped, also after a
  kill or a reboot.
- The headless workers run from the same folder as the servers.
- The next rollout removes older folders before it makes its own. It keeps a folder
  that a file below `/etc/systemd/system` names or that a process runs in, removes
  only what git knows as a worktree of the clone, and removes nothing when it cannot
  read the units, or when a process that lives does not show the folder it works in:
  then the log says `Process <id> does not show the folder it works in`, and each
  rollout adds about 1 GB until that process is gone. It first lets git repair its worktrees, so it also ends a removal
  that was killed. A folder it cannot remove costs a warning, not the rollout. To
  remove one by hand, run `git -C /opt/rallar/ar-eye-hunter worktree repair` and then
  `git -C /opt/rallar/ar-eye-hunter worktree remove --force --force` with the folder,
  never `rm`. Put nothing of your own at the path of a build: the repair takes it for
  that build, and it goes. `02-deploy-controller.sh` removes older folders in the same way.
- A build takes about 1 GB. The host keeps the running and the previous one, on `api` also the one that an undo
  returned to or would return to (at most three in all), and one more while the headless workers' unit names an older one.
- To go back on `api`: [Undo API Update](#going-back-on-the-api). Elsewhere, roll out the older commit, but none behind 59d6e29a14
  ([why](../../../docs/rallar-alm-upgrade-rule.md#the-rule), rule 1): an older page or
  server drops the messages that current ones send it. A commit from before the build folders uses
  its own scripts, which install in `/opt/rallar/ar-eye-hunter` and run from there.
  The next rollout of a newer commit starts from that state by itself.

A rollout that is killed keeps the controller lock until the command it was running
has ended. A rollout started in that time says `Controller mutation already in progress.`
On api and games, one that is killed after the stop can leave `api-v1.env.new`,
`relic-hunter-server-v1.env.new` or `ar-eye-hunter-server-v1.env.new` in `/etc/rallar`, with
the same secrets and the same mode 0600 as the live file; the next rollout replaces it.

#### The configuration check

`rallar-configuration-check.sh` runs `src/check-configuration.ts` of the new
build once per unit, through `systemd-run` with that unit's own properties: the
same user, sandbox and environment files. The build reads its configuration as it
does at a start and reads its link certificate, and opens no database and no port.
The units, the link certificates and, on api and games, the environment files are
prepared in a temporary folder for it, so a refusal changes neither these live files nor a
service:

```text
API-v1 configuration validation failed:
- invariant:replicaLink.certificateAuthorityPath (RALLAR_REPLICA_LINK_CA_PATH) [incomplete-replica-link] ...
::error::rallar-api-v1.service: the new build refuses its configuration (see the lines above).
```

The servers keep running, and a crash or a reboot starts the old build again.

- The repair is a merged fix. The next push to `main` tries the API again, and the
  games retry with the next deployment, so the same refusal comes back until the
  fix is merged.
- To go back further, see
  [A release made it worse](../../../docs/server-handbook.md#a-release-made-it-worse).

The check reads the unit that the scripts write. Drop-in files of a unit
(`/etc/systemd/system/<unit>.d/*.conf`) are not checked: a setting that one of them
changes shows only at the start.

A build without `src/check-configuration.ts` is refused in step 2, before
anything changes. The workflows copy the scripts of the commit they roll out, so
going back to a build from before the check works: its own scripts do not ask. By
hand, copy that commit's scripts to the server first. `02-deploy-controller.sh`
makes the same check on api and games before it stops a service or writes a unit, but writes the live
environment files and certificates first.

#### The translated code of the API servers

Bun translates each TypeScript and JavaScript file when a process loads it. The configuration check loads every module of the
API server, so on api its translations are kept, and the three servers start from them ([D1524](../../../docs/decisions/alm/d1524.md)).

- **Place.** `node_modules/.cache/bun-transpiler` in the build's folder, about 12 MB. They go when the folder goes, and a kept build has its own for an undo.
- **Who writes it.** Only the check: its transient unit has that folder in `ReadWritePaths`. The servers' units name it in
  `BUN_RUNTIME_TRANSPILER_CACHE_PATH` and cannot write it. `06-restart-controller.sh`
  runs the same check, so it fills the folder again when something is missing.
- **When a file is missing, damaged or of another Bun.** Bun translates that source again. The start is slower and the code is the same.
  Bun does not check one part, the table of lines: when only that is damaged, the line numbers in an error can be wrong until the folder is deleted.
- **When it cannot be written.** The rollout goes on. The log says `::warning::The translated code of the new build could not be kept`.
  Otherwise it says from how many files the servers will start.
- To remove it by hand, delete the folder. The servers start without it.

The game servers and the control server translate at every start (`BUN_RUNTIME_TRANSPILER_CACHE_PATH=0`).

#### Replica link certificates

The API and game servers get the six `RALLAR_REPLICA_LINK_*` settings in their
units, and their certificates from `rallar-replica-link.sh`. There is nothing to do
by hand.

| Path                                | Owner and mode                 | Holds                                     |
| ----------------------------------- | ------------------------------ | ----------------------------------------- |
| `/etc/rallar/replica-link-ca/`      | `root:root` `0700`, key `0600` | This host's private authority, 10 years   |
| `/etc/rallar-replica-link/`         | `root:rallar` `0750`           | What the servers read                     |
| `/etc/rallar-replica-link/link.key` | `root:rallar` `0640`           | The key of the host's certificate         |
| `/etc/rallar-replica-link/link.crt` | `root:root` `0644`             | The certificate, for `127.0.0.1`, 2 years |
| `/etc/rallar-replica-link/ca.crt`   | `root:root` `0644`             | The authority's certificate               |

Each certificate starts a day before it is made. A server refuses one that has not
started by its own clock, and a clock can be set back a little just after the
certificate was made.

A server listens for links on `127.0.0.1` at its HTTP port plus 100. A game server
has no peer, so it listens and holds no link.

A rollout keeps the files when the certificate has a year or more left, and issues a
new one otherwise; it prints which, and the end dates. `07-status-controller.sh`
prints `WARNING` when fewer than 180 days are left. A server does not start with an
expired certificate, so run a rollout then. A certificate is good for at least one
year after the last rollout, not two, and nobody sees the warning unless someone runs
that script: on a host without rollouts, run it now and then.

Did the links come up? The rollout does not check this: it ends green with links down, and
`07-status-controller.sh` does not show it. Each API replica logs `status` `up` once per
other replica; with three replicas look for six such lines, two from each:

```sh
journalctl -u 'rallar-api-v1*' --since '-10 min' --no-pager | grep '"api-v1.replica-link"'
```

Or ask each replica on the host itself, `http://127.0.0.1:8080`, `:8081` and `:8082`, with an
administrator's access token and client id:

```sh
curl -s -H "authorization: Bearer ${TOKEN}" -H "x-client-id: ${CLIENT_ID}" \
	http://127.0.0.1:8080/api/admin/operations/realtime
```

Good is `replicaLinks.links` with two entries, both `up`. The public address reaches any one
of the three. A replica that stays stopped is listed as down for up to two minutes.

A build with [#1460](https://github.com/intact-software-systems/ar-eye-hunter/pull/1460) and one
before it make no link with each other. Never run both: roll back with the workflow, which
stops all and starts all, and revert on `main`, as the next push rolls forward again.

`rallar-replica-link.sh` issues for `127.0.0.1` only. For servers on separate hosts there is no
script yet.

To replace the authority, for example when its key may have been read, remove the
folder `/etc/rallar/replica-link-ca` and run a rollout. All servers of the host
restart in it, so none is left with the old one. If the new build is refused, the
servers keep the old files and the next rollout makes the authority again.

Rollback past the API replica split: a ref older than the replica split knows
only `rallar-api-v1.service`, so its rollout neither stops nor removes the other
replicas, and they keep running (`Restart=always`) on the build they had. Before
rolling back to such a ref, stop and remove them by hand:

```sh
systemctl disable --now rallar-api-v1-2.service rallar-api-v1-3.service
rm -f /etc/systemd/system/rallar-api-v1-2.service /etc/systemd/system/rallar-api-v1-3.service
systemctl daemon-reload
```

The local retention proof uses an owned, disposable PostgreSQL container and
checks auth, group, and unrelated rows plus database and role identity after two
migration operations:

```sh
bash packages/tests/hetzner/api-prod-profile-postgres.sh
```

It requires Docker and a free loopback port 5432. The test removes only its own
container and temporary files.

The lifecycle check runs the deploy and rollout scripts inside disposable,
network-isolated containers with recorded service, database, and health command
ports. It covers stopped-service ordering, absent-unit provisioning, failed
stops, migration failure, configuration rejection, nondefault public-setting
preservation despite conflicting inputs, invalid-state rejection, and return to ordinary explicit mode:

```sh
npx vitest run packages/tests/hetzner/api-prod-profile-script.test.ts -t 'lifecycle scenario'
```

It requires Docker and the packages of `npm ci`. Run `docker pull postgres:16` first; otherwise the first scenario
downloads the image within its own time limit.

Preserve the existing public settings during a local controlled rollout:

```sh
RALLAR_PRESERVE_PUBLIC_SETTINGS=1 RALLAR_REPO_REF=<reviewed-full-commit> ./08-rollout-controller.sh
```

This opt-in defaults off. The preservation preflight emits errors containing key
names only; it does not log the preserved projection.

Override the branch/ref:

```sh
RALLAR_REPO_REF=my-branch ./08-rollout-controller.sh
```

Override the API CORS origins written during rollout:

```sh
RALLAR_API_CORS_ORIGINS=https://app.example.test,https://admin.example.test ./08-rollout-controller.sh
```

The rollout also keeps the public `RALLAR_BLACK_BOX_SPA_URL` origin allowed in
both API-v1 CORS and `rallar-black-box-control-server` browser-origin policy.
If you provide custom `RALLAR_API_CORS_ORIGINS`, the SPA origin is appended so
headless browser login, API calls, and control-server orchestration still work.

As role `games`, every rollout sets `CORS_ORIGINS` of both game servers back to the defaults, so an
origin added by hand on the server, or given to `02-deploy-controller.sh`, is lost. Override them for
one rollout, each with its whole list:

```sh
RALLAR_RELIC_CORS_ORIGINS=https://relic.example.test \
RALLAR_AR_EYE_CORS_ORIGINS=https://ar-eye.example.test ./08-rollout-controller.sh
```

Override the control-server browser origins written during rollout:

```sh
RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://blackbox.example.test ./08-rollout-controller.sh
```

The SPA origin is appended here too. After restart, rollout checks the public
control health endpoint with the SPA `Origin` header. A browser console CORS
error against `https://control.../distributed-runs/...` can still be a hidden
upstream failure: if Caddy returns `502 Bad Gateway` without reaching the
control server, Chrome reports the missing CORS header. Deploys and rollouts
install a Caddy error handler that adds the SPA CORS header to control upstream
failures so the browser can show the real 502, and rollout fails if public
control health is not reachable with the expected CORS header.

Run public smoke checks:

```sh
./03-smoke-controller.sh
```

If credentials are provided, the smoke script also verifies login, CORS headers,
WS ticket creation, and the public `wss://.../api/ws/{sessionId}` upgrade:

```sh
RALLAR_SMOKE_USERNAME=<name> RALLAR_SMOKE_PASSWORD=<password> ./03-smoke-controller.sh
```

Use an account made on this server; [the hosted accounts page](../../../docs/hosted-accounts.md) says how to make one.

Override the paths of the clone and of the builds:

```sh
RALLAR_CHECKOUT_DIR=/opt/rallar/ar-eye-hunter RALLAR_BUILDS_DIR=/opt/rallar/releases ./08-rollout-controller.sh
```

Install Playwright Chromium/dependencies during rollout if needed:

```sh
RALLAR_INSTALL_PLAYWRIGHT=1 ./08-rollout-controller.sh
```

Playwright installs are lock-aware. The shared installer checks required Linux
packages without refreshing apt when they are already present. A missing
package is installed through an Ubuntu-only apt profile, so NodeSource and
Caddy cannot break browser preparation. Browser binaries are installed into a
versioned candidate under `/var/lib/rallar-playwright/versions`, launched once
as `rallar`, and only then switched through
`/var/lib/rallar-playwright/active`. A failed dependency, download, or launch
leaves the active browser unchanged. Stale `__dirlock` files are removed only
after `RALLAR_PLAYWRIGHT_LOCK_STALE_SECONDS` seconds (`600` by default). For a
distributed-recipe repair without app redeploy, dispatch with
`rollout_before_run=false` and `install_playwright=true`.

The deployed SPA receives its default API/control/room values at build time.
`02-deploy-controller.sh` and `08-rollout-controller.sh` derive these public
values and inject the matching Vite variables:

```text
RALLAR_API_BASE_URL=https://api.rallar.intactss.com
RALLAR_BLACK_BOX_CONTROL_URL=wss://control.rallar.intactss.com/control
RALLAR_BLACK_BOX_ROOM_ID=hetzner-headless-room
RALLAR_BLACK_BOX_AGENT_PREFIX=controller
RALLAR_BLACK_BOX_AGENT_COUNT=1

VITE_RALLAR_PROVIDER=browser-rallar
VITE_RALLAR_API_BASE_URL=$RALLAR_API_BASE_URL
VITE_RALLAR_CONTROL_URL=$RALLAR_BLACK_BOX_CONTROL_URL
VITE_RALLAR_ROOM_ID=$RALLAR_BLACK_BOX_ROOM_ID
VITE_RALLAR_RUNNER_AGENT_PREFIX=$RALLAR_BLACK_BOX_AGENT_PREFIX
VITE_RALLAR_RUNNER_AGENT_COUNT=$RALLAR_BLACK_BOX_AGENT_COUNT
```

The audit file `/etc/rallar/black-box-spa.env` records the public values used
for the last SPA build. Changing these values requires another deploy or
rollout because Vite embeds them into the static bundle.

Keep `/etc/rallar/black-box-spa.env` non-secret. The black-box SPA exposes only
`VITE_*` values to the browser bundle; server-only `RALLAR_*` secrets belong in
systemd env files or root-only secret files, not in SPA build inputs.

## Headless Browser Workers

`09-start-headless-workers.sh` creates or updates:

```text
/etc/rallar/headless-worker.env
/etc/systemd/system/rallar-black-box-headless-worker.service
```

The service runs:

```sh
npm --workspace rallar-black-box run worker:headless
```

It starts one Node/Playwright worker process. That worker opens
`RALLAR_BLACK_BOX_AGENT_COUNT` Chromium contexts and keeps them connected until
the service is stopped.

Default public endpoints:

```text
RALLAR_BLACK_BOX_SPA_URL=https://blackbox.rallar.intactss.com
RALLAR_BLACK_BOX_CONTROL_URL=wss://control.rallar.intactss.com/control
RALLAR_API_BASE_URL=https://api.rallar.intactss.com
RALLAR_BLACK_BOX_ROOM_ID=hetzner-headless-room
RALLAR_BLACK_BOX_AGENT_PREFIX=controller
RALLAR_BLACK_BOX_AGENT_COUNT=1
```

These values in `/etc/rallar/headless-worker.env` control the actual headless
worker service. The SPA build uses the same prefix/count only as initial UI
defaults for the Recipes “Connect Agents” controls.

Start two browser agents:

```sh
RALLAR_BLACK_BOX_RUN_ID=manual-$(date -u +%Y%m%dT%H%M%SZ) \
RALLAR_BLACK_BOX_ROOM_ID=manual-room \
RALLAR_BLACK_BOX_AGENT_PREFIX=controller \
RALLAR_BLACK_BOX_AGENT_COUNT=2 \
RALLAR_BLACK_BOX_USERNAME=<user> \
RALLAR_BLACK_BOX_PASSWORD=<password> \
RALLAR_INSTALL_PLAYWRIGHT=1 \
./09-start-headless-workers.sh
```

### External GitHub Agent Pools

When browser workers are started outside the VM, the operator can wait for
those control agents without touching the Hetzner systemd worker service:

```sh
RALLAR_BLACK_BOX_CONTROL_URL=wss://control.rallar.intactss.com/control \
RALLAR_BLACK_BOX_RUN_ID=gh-123 \
RALLAR_BLACK_BOX_AGENT_PREFIX=controller \
RALLAR_BLACK_BOX_AGENT_COUNT=50 \
RALLAR_BLACK_BOX_AGENT_START_INDEX=1 \
RALLAR_HEADLESS_READY_TIMEOUT_SECONDS=240 \
./16-wait-for-control-agents.sh
```

Headless browser login uses the same visible Rallar Kit login flow as a human
browser. The worker opens the public SPA with `provider=browser-rallar`,
`rallarUsername`, `rallarPassword`, `apiBaseUrl`, `applicationId`,
`workspaceId`, `roomId`, `runId`, and `agentId` in the bootstrap query string.
The SPA pre-fills the login form from those values, the worker clicks `Sign in`,
and only after a real browser auth session exists does the SPA connect to the
control WebSocket as a remote agent. The page must be built with the API, control
and report addresses it is given. If login or CORS fails, the agent never
appears as connected and the start script times out while printing recent
service logs.

Use `RALLAR_BLACK_BOX_REGISTER=1`, or the GitHub Actions
`register_before_login` input, when disposable test users may not yet exist.
With
it enabled, the worker env file gives each agent its own user named after its
agent id and its room (`<prefix>-NN-<digest>`, the digest being the first twelve
hex digits of the SHA-256 of `RALLAR_BLACK_BOX_ROOM_ID`) with the shared
`RALLAR_BLACK_BOX_PASSWORD`, and `RALLAR_BLACK_BOX_USERNAME` stays an
operator-only credential. Agents started in the same room sign in as the same
users again; agents started in another room sign in as other users, which stay
in the API's store afterwards. The API accepts usernames of at most 64
characters, so the prefix can be at most 48. Leave it
disabled for pre-provisioned or persistent auth users; every agent then signs in
with `RALLAR_BLACK_BOX_USERNAME` or its `RALLAR_BLACK_BOX_AGENT_<N>_USERNAME`.
When registration reports that the user already exists, the black-box auth flow
falls back to a normal login with the same credentials.

The GitHub Free workflow registers its agents' users itself: each agent shard
registers its own `<prefix>-NN-<digest>` users through the public register
endpoint before its worker starts (an existing user is accepted), and its
workers then run without `RALLAR_BLACK_BOX_REGISTER`, so a recipe's sign-in logs
in only and pays one password derivation per agent instead of two. It names them
by the same rule, from its `room_id` input. That input defaults to the fixed
`hetzner-headless-room`, so a run gets users no earlier run used only when it is
dispatched with a `room_id` of its own.

The `scripts/hosted-rallar/dispatch-distributed-recipe.sh` helper defaults
`register_before_login=true` for Hetzner runs so first-run agent identities are
created. Existing users are accepted and remain across rollouts. Pass
`--register-before-login false` when using pre-provisioned users.

The GitHub Actions headless browser workflow resolves credentials for
`action=start` in this order:

```text
1. Workflow inputs rallar_black_box_username/rallar_black_box_password
2. Production secrets RALLAR_BLACK_BOX_USERNAME/RALLAR_BLACK_BOX_PASSWORD
3. Early failure before SSH, rollout, or service restarts
```

Prefer production secrets for long-lived credentials. The workflow inputs are
useful for temporary runs, but GitHub workflow inputs are not repository
secrets.

The control server asks every agent for a run token. The script issues one for
each agent of the worker, with `RALLAR_BLACK_BOX_CONTROL_READ_TOKEN` or, when
that is not set, the admin token in `/etc/rallar/control-server.env`. See
[Access to the Control Server](#access-to-the-control-server).

Run tokens last a day, or as long as the distributed run they were issued for. An
agent that is connected stays connected after that, but cannot join again: a worker
that has to start later stops after five starts within an hour, as after any other
failure. `11-restart-headless-workers.sh`
issues new run tokens.

The worker process reads its run with an admin or operator token of its own:

```sh
RALLAR_BLACK_BOX_CONTROL_READ_TOKEN=<admin-or-operator-token>
```

Useful options:

```text
RALLAR_INSTALL_PLAYWRIGHT=1
  Install Chromium Linux dependencies as root and the Chromium browser cache as
  the rallar user before starting.

RALLAR_WAIT_FOR_HEADLESS_WORKERS=0
  Start the service without waiting for control-server registration.

RALLAR_HEADLESS_READY_TIMEOUT_SECONDS=120
  Increase the registration wait timeout.

RALLAR_WRITE_HEADLESS_ENV=0
  Reuse the existing /etc/rallar/headless-worker.env instead of rewriting it.
```

## TURN / STUN Readiness

The controller writes `RALLAR_ICE_MODE=local` beside the `prod` profile, so
API-v1 intentionally returns `iceServers: []` from `/api/webrtc/ice` until
TURN is configured; the secret file is loaded after
`/etc/rallar/api-v1.env` and switches the mode to `cloudflare` or `metered`. The Rallar black-box Recipes UI shows
this as a warning because local/LAN testing can still work, but cross-region
WebRTC may fail without TURN.

For production cross-region RTC tests, configure TURN:

```sh
./13-configure-turn.sh
./06-restart-controller.sh
```

In GitHub Actions, set the optional secret pair of one provider or of both
(`CLOUDFLARE_TURN_KEY_ID` with `CLOUDFLARE_TURN_API_TOKEN`, `METERED_APP_NAME` with
`METERED_API_KEY`); the deploy workflow syncs them before rollout. Leaving all
unset keeps any existing VM secret file in place.

### Switching to Cloudflare TURN

An API release from before the ICE mode `cloudflare` refuses that mode and does not
start. So the order matters:

1. Roll out a release that knows the mode, and check that `/api/time` shows its commit.
2. Add both Cloudflare GitHub secrets.
3. Run `Deploy Hetzner Controller` again with `action` = `rollout` and that commit, or a
   later one. Best is to wait for a later one: **Undo API Update** goes back to the build
   before the running one, and that build must know the mode too.
   Only this workflow copies the secrets to the VM. The automatic rollout after a push
   to `main` does not; it keeps the secret file as it is.

Before you go back to a release that does not know the mode, take the Cloudflare
values away first:

1. Remove both Cloudflare GitHub secrets. Otherwise `Deploy Hetzner Controller` writes
   them again.
2. On the VM, while the newer scripts are still there, delete both Cloudflare lines from
   `/etc/rallar/api-v1.secrets.env` and run `./13-configure-turn.sh` with the Metered
   pair. Without a Metered pair, delete the `RALLAR_ICE_MODE` line too.
3. Roll out the older commit, or start **Undo API Update**.

The TURN script that `Deploy Hetzner Controller` runs comes from the workflow's own
commit, so an older `ref` needs no script of its own.

## Controller Configuration Profile

The controller scripts own one hosted deployment shape:

```text
RALLAR_API_CONFIGURATION_PROFILE=prod
RALLAR_ICE_MODE=local
```

The `prod` profile owns PostgreSQL, PostgreSQL pub/sub, and disabled schema
bootstrap. `02-deploy-controller.sh` writes
that selector plus only controller-specific URLs, CORS, workload limits,
topology experiment overrides, and API secrets. `DATABASE_URL` is generated once
on the VM as a plain loopback URL
(`postgres://rallar:<generated>@127.0.0.1:5432/rallar_api_v1`, no `schema`
parameter) for initial provisioning and kept across deploys and rollouts; the
scripts never print it. An existing configuration with a missing or malformed
effective URL or missing auth/operator secret fails before replacement. The
API secret file has systemd precedence over the ordinary environment file.
`08-rollout-controller.sh` validates the effective configuration before updating
the selected ref, then removes entries outside that subset after the update.
Both keep `/etc/rallar/api-v1.env` root-owned and mode `0600`.
There is no environment-name selector or repeated database/auth baseline.

The `prod` profile requires a non-empty operator-token allowlist without
bundled demo identities. The scripts take `RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS`
from the deploy or rollout environment, else keep the VM's value, else generate
`hosted-operator-<random>`. To use the Recipes tab's brokered operator token,
set your own operator client id once and register that user once.

Under `prod` no bundled demo login works, and a new account needs an invitation code. How to set and replace the
code and name the administrator is in [Accounts on the hosted servers](../../../docs/hosted-accounts.md).

Do not convert this hosted controller into the hardened public API-v1 or
Relic deployment by accumulating overrides. Those targets use the platform
settings in the
[Production Environment Hardening Checklist](../../../docs/production-env-hardening-checklist.md).
Never put `DATABASE_URL`, `CLOUDFLARE_TURN_API_TOKEN`, `METERED_API_KEY`, `RALLAR_BLACK_BOX_ADMIN_TOKEN`, or
operator-token secrets into the SPA audit file or any `VITE_*` input.

Stop browsers:

```sh
./10-stop-headless-workers.sh
```

Restart using the existing env file:

```sh
./11-restart-headless-workers.sh
```

Inspect status, memory, connected agents, and recent logs:

```sh
./12-status-headless-workers.sh
```

Suppress recent logs:

```sh
RALLAR_HEADLESS_LOG_LINES=0 ./12-status-headless-workers.sh
```

The headless browser service is separate from the controller API/control
services. Stopping `rallar-black-box-headless-worker.service` closes browser
contexts but does not stop API-v1, the control server, or Caddy.

### Find nearby on Rallar Table

The GitHub repository variable `TABLE_NEARBY` decides whether `/etc/rallar/api-v1.env` has `RALLAR_NEARBY_JSON`. Make it a
variable of the repository, not of the environment `production`, because the page's build reads it too.

| How the API is rolled out                                                                                     | What happens to `RALLAR_NEARBY_JSON`                                         |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| From GitHub, and the variable is `true`                                                                       | It is written for the scope `rallar-table` / `default`. Its secret is kept   |
| From GitHub, and the variable is missing or anything else                                                     | It is removed                                                                |
| By hand on the server, with `08-rollout-controller.sh`, `25-undo-api-rollout.sh` or `02-deploy-controller.sh` | It stays as it is, on or off                                                 |
| From GitHub or by hand, to a commit from before this setting                                                  | That commit's script removes it. The next rollout from GitHub brings it back |

From GitHub means each workflow that rolls the API out: **Deploy Hetzner Controller**, the distributed test runs with the
automatic update, **Manage Hetzner Headless Browsers** and **Undo API Update**. They all bring the variable, so none of them
switches the setting by accident. By hand, put `TABLE_NEARBY=true` or `TABLE_NEARBY=false` before `08-rollout-controller.sh` or
`25-undo-api-rollout.sh` to change it.

The first rollout with `true` makes the secret on the server with `openssl rand`, and later ones keep it, because another one
would hide the tables that are listed at that moment. After an off it is made anew. It is in no log and on no command line. The
policy is `trusted-proxy` with the loopback address, from which Caddy reaches the replicas. Caddy states the caller's address in
`X-Forwarded-For` from the connection alone and drops what the caller sent there; `hosted-api-caller-address.test.ts` holds the
real Caddy to that. A rollout from GitHub stops, before any service does, when `/etc/rallar/api-v1.secrets.env` also has
`RALLAR_NEARBY_JSON`: that file would override it.

## GitHub Action: Controller Deploy

The workflow `.github/workflows/deploy-hetzner-controller.yml` exposes a manual
`workflow_dispatch` action named `Deploy Hetzner Controller`.

Use it from GitHub:

```text
Actions
Deploy Hetzner Controller
Run workflow
```

The deploy action runs `08-rollout-controller.sh` on the VM. It installs
the commit in a new folder, builds the static `rallar-black-box` SPA, publishes it under
Caddy, restarts the API, and writes `/etc/rallar/black-box-spa.env` with
the public values baked into the bundle.

The rollout goes on when the run is cancelled or loses its connection. The
services' own log lines are not in the public run; read them, redacted, with
`action=logs`. The full output of the last rollout is on the VM in
`~/rallar-controller-rollout.log`.

Required GitHub secrets:

```text
HETZNER_HOST
HETZNER_USER
HETZNER_SSH_PRIVATE_KEY
HETZNER_KNOWN_HOSTS
```

Optional TURN GitHub secrets, each provider as a pair:

```text
CLOUDFLARE_TURN_KEY_ID
CLOUDFLARE_TURN_API_TOKEN
METERED_APP_NAME
METERED_API_KEY
```

Workflow inputs:

```text
action
  Inspect without changing the VM, or roll out. Default: rollout.

ref
  Git ref to roll out. Default: main. `inspect` needs the reviewed full commit
  and refuses a branch name, so the default does not work for it.

preserve_public_settings
  Read validated persisted public settings on-controller and omit public inputs.
  Requires a reviewed full commit. Default: false.

server_timing
  Enable API and AppInbox timing during rollout. Default: false.

apply_topology
  Apply all four topology input values during rollout. Default: false.

rtc_topology_degree_limit, rtc_topology_tree_min_size,
rtc_topology_mesh_min_size, rtc_topology_mesh_param_k
  Positive integers to set, or empty to remove, when apply_topology is true.
  Ignored by an ordinary rollout. Default: empty.

include_caddy
  Also stop/start Caddy during rollout. Default: false.

install_playwright
  Install/update Chromium and Linux dependencies during rollout. Default: false.

spa_url
  Public black-box SPA URL recorded in the SPA audit file.
  Default: https://blackbox.rallar.intactss.com

control_url
  Public black-box control WebSocket URL baked into the SPA Recipes UI.
  Default: wss://control.rallar.intactss.com/control

api_base_url
  Public API-v1 base URL baked into the SPA.
  Default: https://api.rallar.intactss.com

api_cors_origins
  Optional API-v1 CORS origins. The SPA origin is appended automatically.
  Default: empty.

control_cors_origins
  Optional control-server browser origins. The SPA origin is appended
  automatically.
  Default: empty.

room_id
  Default Rallar room/group id shown in Global Context and Recipes.
  Default: hetzner-headless-room

runner_agent_prefix
  Default prefix for the Recipes “Open agent tabs” UI.
  Default: controller

runner_agent_count
  Default number of browser agent tabs suggested by the Recipes UI.
  Default: 1

application_id
  Default Rallar application id baked into the SPA.
  Default: rallar-server

workspace_id
  Default Rallar workspace id baked into the SPA.
  Default: default
```

With preservation disabled, the deploy action forwards public inputs as:

```text
RALLAR_BLACK_BOX_SPA_URL
RALLAR_BLACK_BOX_CONTROL_URL
RALLAR_API_BASE_URL
RALLAR_API_CORS_ORIGINS
RALLAR_BLACK_BOX_ALLOWED_ORIGINS
RALLAR_BLACK_BOX_ROOM_ID
RALLAR_BLACK_BOX_AGENT_PREFIX
RALLAR_BLACK_BOX_AGENT_COUNT
RALLAR_BLACK_BOX_APPLICATION_ID
RALLAR_BLACK_BOX_WORKSPACE_ID
```

`08-rollout-controller.sh` then maps them to the Vite build-time variables
used by the SPA:

```text
VITE_RALLAR_PROVIDER=browser-rallar
VITE_RALLAR_API_BASE_URL=$RALLAR_API_BASE_URL
VITE_RALLAR_CONTROL_URL=$RALLAR_BLACK_BOX_CONTROL_URL
VITE_RALLAR_ROOM_ID=$RALLAR_BLACK_BOX_ROOM_ID
VITE_RALLAR_RUNNER_AGENT_PREFIX=$RALLAR_BLACK_BOX_AGENT_PREFIX
VITE_RALLAR_RUNNER_AGENT_COUNT=$RALLAR_BLACK_BOX_AGENT_COUNT
VITE_RALLAR_APPLICATION_ID=$RALLAR_BLACK_BOX_APPLICATION_ID
VITE_RALLAR_WORKSPACE_ID=$RALLAR_BLACK_BOX_WORKSPACE_ID
```

Example production deploy values:

```text
ref: main
spa_url: https://blackbox.rallar.intactss.com
control_url: wss://control.rallar.intactss.com/control
api_base_url: https://api.rallar.intactss.com
room_id: hetzner-headless-room
runner_agent_prefix: controller
runner_agent_count: 1
application_id: rallar-server
workspace_id: default
```

After the action succeeds, open:

```text
https://blackbox.rallar.intactss.com/?workspace=black-box-runner
```

The Recipes tab should default to the configured API/control/room values. To
audit what was built, SSH to the VM and inspect:

```sh
cat /etc/rallar/black-box-spa.env
```

When both TURN secrets of a provider are set, the workflow syncs them into
`/etc/rallar/api-v1.secrets.env` on the VM before rollout. When all are absent,
the workflow leaves the VM untouched and keeps reusing the existing secret file
if one is already present. If only one secret of a pair is set, the workflow fails
before rollout so it does not overwrite a working TURN setup with partial
credentials.

If the Recipes tab warns that no TURN/STUN servers were returned, set a
provider's pair as GitHub secrets and rerun `Deploy
Hetzner Controller`. The workflow syncs TURN before rollout; API-v1 will
restart as part of the rollout and `/api/webrtc/ice` should then return
non-empty ICE servers. For Cloudflare, first read
[Switching to Cloudflare TURN](#switching-to-cloudflare-turn).

The deploy action only configures the SPA defaults. It does not start or resize
headless browsers. Use the `Manage Hetzner Headless Browsers` action below for
the actual worker service.

## GitHub Action: Games Server Rollout

The workflow `.github/workflows/deploy-hetzner-games.yml` updates the games
server (role `games`, both game servers together). **Deploy Web + API** calls it
right after the pages are live; see "The automatic update" below. Start it by hand
to go back, or when the automatic update is off or failed.

```text
Actions
Deploy Hetzner Games
Run workflow
commit: the full 40-character commit, which must be on main
```

To copy that commit, open the repository's **Code** page, click the number of
commits above the file list, and click the copy button beside the commit. Use
the one whose page just went live, normally the newest that **Deploy Web + API**
has deployed.

It does the following, and stops at the first step that fails:

```text
1. Refuse anything but a full commit on main.
2. Write into the run's summary which commit each game server states, before
   anything changes.
3. Copy that commit's controller scripts to the server.
4. Run 08-rollout-controller.sh, then 03-smoke-controller.sh, as role games.
5. Read /api/time on both game hosts, and fail unless `build.id` is the commit.
```

Both game servers stop near the end of the rollout, for 10 and 12 seconds in the
first two on the real server. Rooms and matches are stored, so in local runs a
Relic match went on after its players reconnected, but the round's clock keeps
running meanwhile. Rollouts of the games server wait for each other, not for
those of the API.

The rollout goes on when the run is cancelled or loses its connection. If
`/api/time` still shows the old commit, wait some minutes and start the workflow
again. While the earlier rollout still runs, the new one is refused and changes
nothing on the server.

Logs of this public repository's workflow runs are public. The game servers' own
log lines, which the rollout prints last, are therefore left out; the full
output of the last rollout is on the server in `~/rallar-controller-rollout.log`.

**To go back**, run the workflow with the commit on the summary's "Running on"
lines before the run. If they name none, use the "after this run" commit of the
last green run. Take none behind 59d6e29a14
([why](../../../docs/rallar-alm-upgrade-rule.md#the-rule), rule 1). Database
migrations are not undone, and going back does not repair a failed one: that
game stays stopped until someone fixes it on the server. A commit from before the servers
stated their build answers `not stated`, so a run to such a commit ends red in
step 5 even when the rollout itself succeeded.

A commit that needs a newer Bun than the server has is refused with nothing
changed; run that commit's `01-install-runtime.sh` on the server first.

### The automatic update

The `games-server` job of **Deploy Web + API** updates the games server to the
commit whose pages it has just put live (D1319). It does nothing when:

- a page deployment failed, also when it is another game's page and the Relic page
  is live. Run the failed jobs again, or fix it with a new merge.
- no code the game servers run changed since the commit they state in
  `/api/time`. `GAMES_SERVER_PATHS` in the workflow lists that code.
- a game server states a newer commit. The update never takes it back. When neither
  server answers, it cannot tell and rolls its own commit out.
- it is switched off.

The summary of the run says which commit the servers ran and what was decided. A
failed update makes the run red. Run its failed jobs again; the next deployment
only tries again when a server does not answer or states an older build.

Each update sets `CORS_ORIGINS` of both game servers back to the defaults, so an origin added by
hand on the server, or given to `02-deploy-controller.sh`, is lost. An origin that must stay
belongs in the defaults in `rallar-controller-role.sh`.

**After going back by hand**, the next deployment updates the servers forward
again. To stay on the older commit, switch the automatic update off first: in
GitHub, open **Settings**, **Secrets and variables**, **Actions**, **Variables**,
click **New repository variable**, and give the name
`GAMES_SERVER_AUTOMATIC_UPDATE` and the value `off`. Delete the variable to switch
it on again.

### Setting the games key up once

The workflow needs two secrets. The key is one made for this workflow, not the
API server's: it opens the games server only, and can be withdrawn alone.

1. Open the terminal and sign in to the games server as usual:

   ```sh
   ssh root@relic.rallar.intactss.com
   ```

2. Make the key and allow it on this server:

   ```sh
   ssh-keygen -t ed25519 -N '' -C github-games-rollout -f ~/github-games-rollout
   ```

   ```sh
   { echo; printf 'restrict '; cat ~/github-games-rollout.pub; } >> ~/.ssh/authorized_keys
   ```

   `restrict` gives the key no terminal and no tunnels through the server. It
   can still run commands as root, which a rollout needs, so treat it as a root
   key.

3. In GitHub, open the repository, then **Settings**, **Environments**,
   **production**, and under **Environment secrets** click
   **Add environment secret**. Add these two. For each, run the command on the
   server and paste all it prints:

   `HETZNER_GAMES_SSH_PRIVATE_KEY`, including the BEGIN and END lines:

   ```sh
   cat ~/github-games-rollout
   ```

   `HETZNER_GAMES_KNOWN_HOSTS`, one line. It is how GitHub recognizes the
   server. Reading it on the server itself is what makes it trustworthy;
   `ssh-keyscan` would accept whichever machine answers.

   ```sh
   printf 'relic.rallar.intactss.com %s\n' "$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
   ```

4. Delete the key files from the server; GitHub now holds the only copy:

   ```sh
   rm ~/github-games-rollout ~/github-games-rollout.pub
   ```

To withdraw the key, delete the line that ends in `github-games-rollout` from
`~/.ssh/authorized_keys` on the server.

## GitHub Action: Control Server Rollout

The workflow `.github/workflows/deploy-hetzner-control.yml` updates the black-box
control server (role `control`, `control.rallar.intactss.com`). It is started by
hand and takes the same steps as the games server's, through the action they
share, `.github/actions/roll-out-hetzner-server` (D1371):

```text
Actions
Deploy Hetzner Control Server
Run workflow
commit: the full 40-character commit, which must be on main
```

Before a rollout, `action=check-access` of `Manage Hetzner Headless Browsers` says
whether the control server accepts the operator's key.

A rollout uses the unit of the commit it rolls out. Go back to an older commit only while
no run is active.

What differs from the games server:

- The running commit is read from `build.id` in
  `https://control.rallar.intactss.com/health`.
- It waits for a distributed run that is going on, and distributed runs wait for
  it, because a rollout ends every connection to this server. `Manage Hetzner
  Headless Browsers` is not in that queue: do not start a rollout while its
  workers are in use.
- The server is away for some seconds; the stop alone takes at most 70. Its runs are written to
  disk when it stops and read back when it starts. When it cannot read them, it
  does not start; its README says how to recover.
- Before the stop, the stored runs (`control-snapshot.json`) are copied beside
  themselves as `control-snapshot.json.before-<UTC time>-<short new commit>`. A notice on the
  run's page names the copy; the last five are kept.
- The result files in `/tmp/rallar-distributed-runs` on the server are deleted.
- [The configuration check](#the-configuration-check) runs before the stop, with the
  environment file as it is on the server. After a refusal nothing is tried again by
  itself: correct `/etc/rallar/control-server.env` or merge a fix, then start the
  workflow again. The check does not read the stored runs: a build that cannot read
  them ends the run red, with the server down.
- `RALLAR_BLACK_BOX_ALLOWED_ORIGINS` is set back to the black-box page alone, so an
  origin added by hand on the server is lost.
- A headless worker on this server is not stopped. It goes on as the older build, whose
  [folder](#the-folder-of-each-build) stays; restart it to run the new one.

**To go back**, run it with the commit on the summary's "Running on" line. A commit
from before D1371 does not state its build: a run to such a commit ends red in the
last step although the rollout succeeded. Where the summary shows `not stated`, take
the commit on its "Installed" line: that is the build the server's unit names. Where
it shows `no answer`, take the commit from the summary of an earlier run. The rollout
uses the scripts of the commit it rolls out, so a run to such a commit neither checks
the configuration nor copies the stored runs.

An older build does not start on runs that only a newer one can read. The run then ends
with `Timed out waiting for control health.`, and the server's own log says
`Could not restore control snapshot`:

```sh
journalctl -u rallar-black-box-control.service -n 80 --no-pager
```

Then put the copy back on the server, and run the workflow with the older commit once
more. Take the copy named by the first run that came **after** the older build. Later
runs, also the one that went back, copied a file the older build may not be able to
read. Runs stored since the copy are lost from the server's list; the moved-away file
still holds them.

```sh
cd /var/lib/rallar-black-box-control
copy=<the path in the notice>
systemctl stop rallar-black-box-control.service
test -f "$copy" && mv control-snapshot.json control-snapshot.json.newer && cp -p "$copy" control-snapshot.json
```

### Setting the control key up once

Follow "Setting the games key up once" above, with these differences:

- sign in with `ssh root@control.rallar.intactss.com`
- write `github-control-rollout` wherever it says `github-games-rollout`
- name the secrets `HETZNER_CONTROL_SSH_PRIVATE_KEY` and
  `HETZNER_CONTROL_KNOWN_HOSTS`
- begin the known-hosts line with `control.rallar.intactss.com`

## GitHub Action: Headless Browsers

The workflow `.github/workflows/hetzner-headless-browsers.yml` exposes a manual
`workflow_dispatch` action named `Manage Hetzner Headless Browsers`.

Supported actions:

```text
start
stop
restart
status
```

For `start`, configure:

```text
ref
rollout_before_start
include_caddy
agent_count
run_id
room_id
agent_prefix
spa_url
control_url
api_base_url
api_cors_origins
control_cors_origins
application_id
workspace_id
rallar_black_box_username
rallar_black_box_password
register_before_login
install_playwright
wait_for_agents
ready_timeout_seconds
```

Required GitHub secrets for remote access:

```text
HETZNER_HOST
HETZNER_USER
HETZNER_SSH_PRIVATE_KEY
HETZNER_KNOWN_HOSTS
```

Fallback GitHub secrets for `action=start` credentials:

```text
RALLAR_BLACK_BOX_USERNAME
RALLAR_BLACK_BOX_PASSWORD
```

`RALLAR_BLACK_BOX_USERNAME` and `RALLAR_BLACK_BOX_PASSWORD` are optional when
the dispatch inputs `rallar_black_box_username` and `rallar_black_box_password`
are provided for the run. For `action=start`, the workflow fails before opening
SSH if neither inputs nor production secrets provide both values.

With registration on, the secret `RALLAR_BLACK_BOX_INVITATION_CODE` must hold the server's
[invitation code](../../../docs/hosted-accounts.md).

GitHub secrets for the control server:

```text
RALLAR_BLACK_BOX_CONTROL_READ_TOKEN
RALLAR_BLACK_BOX_CONTROL_TOKEN
```

`RALLAR_BLACK_BOX_CONTROL_READ_TOKEN` holds the control server's admin token. The
GitHub agents' run tokens are issued with it, and workers read their run with it.
`RALLAR_BLACK_BOX_CONTROL_TOKEN` is used only when the first is not set. To check
the secret, start this workflow with `action=check-access`: it says whether the
control server accepts the key and until when, prints no key and changes nothing.

For normal browser operation, do not paste the permanent
`RALLAR_BLACK_BOX_ADMIN_TOKEN` into public Black Box URLs. The page
requests a short-lived operator token from API-v1 when the operator is logged
in, the manual Control Token field is empty, and the control server asks for a
token. The brokered token is kept in browser memory only and defaults to 24
hours.

Use `action=start` with the desired `agent_count` to launch browsers. Use
`action=stop` to stop them. Use `action=status` to inspect the current service
and connected agents.

By default `action=start` and `action=restart` first stop the existing headless
worker service, run `08-rollout-controller.sh` for the selected `ref`, refresh
API/control CORS policy from the public SPA URL, and then start the headless
worker service. The scripts then come from `ref` too, except those that
start the workers, which come from the workflow's own commit. Set `rollout_before_start=false` when you only want to reuse the
already-deployed build and restart browsers from the existing VM files. The
rollout's last part, the services' state with their own log lines, is not in the
public log; the full output is on the VM in `~/rallar-controller-rollout.log`.

Use the optional `control_cors_origins` input only when you need additional
browser origins for the control server. The workflow always appends `spa_url`
automatically so `https://blackbox.rallar.intactss.com` can call the control
HTTP API after frequent headless browser rollouts.

### The automatic update of the API

A push to `main` that selects no manifest still brings the API to its commit when
the code the API servers run changed (D1441). The job **Select distributed
validation** asks `/api/time` which commit runs and compares it with its own. Then
the preparation job runs, without a manifest after it. `API_SERVER_PATHS` in the workflow
lists the code; a test holds it against the files the API loads. The result job
fails unless the API then states the commit.

- It compares with the running build, not with the push before. So the next push that
  gets a run makes up for a rollout that never ran or left the old build running,
  whatever it changes. A
  push of `performance-observations/**` alone, or one whose message tells GitHub to
  skip its workflows, gets no run.
- It leaves a rollout to the run of a newer commit on `main`. Several merges that wait
  together give one rollout, and none of these rollouts takes the API back.
- When the API gives no answer, or states a commit that is not on `main`, the newest
  commit on `main` is rolled out. That is safe because nothing on `main` is newer. It
  happens again at every push until the API answers GitHub.
- It does not wait for the Release Gate of `main`, as a push that selects the manifests
  does not.
- Each rollout stops all API servers. In nine rollouts of 28 December 2026 the first
  server answered again 9 to 11 seconds after the stop, and all three after 11 to 13. Those are the servers' times:
  the players were away longer, because Caddy asks every 5 s and a page waits for its next try. Since
  [D1517](../../../docs/decisions/alm/d1517.md) less work lies between stop and start. The first rollout with it is measured
  by reading the public `/api/time` all the time, and by the servers' own times in the log.
- Each rollout also stops the headless workers, and sets the addresses, origins, room
  and timing that **Deploy Hetzner Controller** was given by hand back to their defaults.
- The black-box pages are built by the same rollout, but a change of the pages alone
  asks for none. They follow with the next rollout.

**When a run is red**, look at `/api/time` first:

- It states another commit, or nothing: run all jobs of the newest run on `main`
  again. "Re-run failed jobs" does not roll out without a manifest, because the API can
  run a newer commit since the first attempt.
- It states the commit of the red run: the rollout reached the API and a later step
  failed. When only the question to the control server failed (stage
  `manifest-acceptance`), the API is well. Otherwise one of its servers can be down, and
  no push repairs that, because each finds the commit running. Repair the cause, then
  roll out again with **Deploy Hetzner Controller**, or start this workflow by hand.

Do not run an older run that selected the manifests again: it takes the API back to its
commit. Start the workflow by hand instead; it tests the newest commit.

A rollout goes on when its run is cancelled or loses its connection. Read
`~/rallar-controller-rollout.log` on the VM, or `/api/time`, for how it ended.

A rollout by **Deploy Hetzner Controller** waits in another queue. When it meets an
automatic one, the server refuses it with `Controller mutation already in
progress.` Start that one again. The automatic one waits up to 30 minutes for the other.

#### Going back on the API

The workflow **Undo API Update** (`.github/workflows/undo-api-update.yml`) does it (D1516); when to use it is in
[A release made it worse](../../../docs/server-handbook.md#a-release-made-it-worse). It copies the controller scripts of its own commit
to a new folder on the VM, waits there up to 30 minutes for the controller lock, and runs `25-undo-api-rollout.sh`. By hand, as root:

```sh
./25-undo-api-rollout.sh undo
./25-undo-api-rollout.sh release the hold
```

- **Notes.** `08-rollout-controller.sh` adds the build folder of each API rollout that passed its health checks to
  `/var/lib/rallar-controller/completed-api-rollouts`, the running one last, at most 20. A commit that is not on `main`, or from before the undo existed, is left out. One that completes
  again ends the list at its old place, so a second undo goes further back.
- **Undo** takes the commit before the running one in that list, sets the hold, and runs the rollout script of that same commit, from the git clone on the
  VM, with `--kept-build`. That starts the folder in which the commit ran before, without a download or a build, and needs no network.
- **Kept build.** A rollout of the API leaves the build before the running one in place, so up to three builds of about 1 GB each lie in
  `/opt/rallar/releases`. After an undo the build further back stays too, when it is still there. An undo starts a kept build only when the list names its folder,
  git finds the commit's files unchanged, and the names, modes and sizes of all files of the packages and pages are as they were when the rollout completed.
  Otherwise it says so, and installs and builds again. The translated code does not count: an undo from a build without it only starts slower. The pages keep the settings they were built with.
- **Hold.** It is the file `API-ROLLOUTS-ARE-ON-HOLD` in the folder of the running build, and names the one commit that may still roll out. Until an
  undo completes, a second line names the commit it leaves, and `undo` once more completes that same one. `02-deploy-controller.sh` does not read the hold. The rollout
  script reads it under the controller lock before it changes anything, and carries it into the folder of the build that it lets through. A rollout
  script from before the hold existed refuses it too: git shows the file as a local change of the running build.
- **A held run** rolls nothing out and runs no test. Its page says so. A run of a push is green, because nothing is broken; a run that somebody started is red,
  because it did not do what was asked.
- **Migrations** are never taken back. Undo refuses, before the hold, when the build it returns to may not work with one that it does not know, and when
  nobody can tell. `migration-judge/` holds the rule, which also decides in the Governance Gate what may come to `main` (`npm run check:migrations`,
  [the rule](../../../docs/rallar-alm-upgrade-rule.md#a-migration-keeps-the-build-before-it-working)). A migration with the line `-- Works with every build since #1234: <why>` counts
  only for a build whose line of `main` has the merge of that pull request, so a second undo can refuse where the first one went through.
- **Release** removes the hold and rolls out the newest commit of `main`. It runs no distributed test; start **Run Hetzner Supported Distributed Manifests**
  by hand for that.

The repository variable `API_SERVER_AUTOMATIC_UPDATE` with the value `off` stops only
the rollouts without a manifest. It is made as [the games' switch](#the-automatic-update)
is. A push that selects the manifests, and a run started by hand, still roll the API out.
While it is there, each run of the workflow warns that the update is off. Delete it to
switch the update on again.

## GitHub Action: Distributed Recipe

The workflow `.github/workflows/hetzner-distributed-recipe.yml` exposes a
manual action named `Run Hetzner Distributed Recipe`. It delegates the actual
Hetzner work to the reusable
`.github/workflows/hetzner-distributed-recipe-runner.yml` workflow. When that rolls
the API out, the services' state with their own log lines, which the rollout prints
last, is not in the public log. The full output of the last rollout is on the VM in
`~/rallar-controller-rollout.log`.

The workflow `.github/workflows/hetzner-supported-distributed-manifests.yml`
runs on every push to `main` and can also be triggered manually. It queues every
commit and decides two things about it:

1. Does it need the supported manifests? They run when a changed path carries
   [distributed risk](../distributed-validation-risk/README.md), and always when the
   workflow is started by hand. Then the workflow prepares and verifies the exact
   commit once, and runs the manifest matrix serially without repeating rollout, npm
   installation, or Playwright installation.
2. If not, does the API need the commit? See
   [The automatic update of the API](#the-automatic-update-of-the-api).

The notice **What this run did** on the page of a green run says which of the three
it was: manifests, a rollout alone, or nothing. The preparation job writes
`/var/lib/rallar-black-box-control/deployment-readiness.json`; every run-only
Hetzner phase rejects a stale commit, lockfile, Playwright version, browser,
operating system, or service-health value. The supported green set is:

- `01-health-2-agent.json`
- `02-composite-evidence-2-agent.json`
- `03-rtc-smoke-2-agent.json`
- `04-provider-parity-2-agent.json`
- `05a-rtc-realtime-stability-2-agent-5s.json`

The `05-rtc-realtime-2-agent-5s.json` and
`06-rtc-realtime-3-agent-15s.json` manifests remain generated and valid, but
they are extended/manual RTC follow-up runs rather than the main-branch green
gate.

It copies a checked-in distributed manifest to the VM, optionally runs
`08-rollout-controller.sh`, starts headless browsers with
`09-start-headless-workers.sh`, runs `14-run-distributed-recipe.sh`, copies
artifacts back to GitHub, runs
`apps/rallar-black-box/scripts/write-distributed-run-artifact-analysis.ts`, and
uploads both raw artifacts and analysis. For a manifest of the publication workload
family it also runs
`apps/rallar-black-box/scripts/publication-workload-verdict/write-publication-workload-verdict.ts` on those
artifacts, uploads the verdict with the analysis, and fails the job unless every
admitted frame reached every subscriber exactly once or is proven overtaken.

Use `manifest_path` for the repo-relative distributed manifest file. Leave
`run_id` blank to derive a unique control run id from the GitHub run. The
workflow sets the distributed `controlRunId` to the same value so target
resolution uses the newly connected headless agents.

Use `control_url` and `control_http_url` to point the workflow at a staging
control server or another public Hetzner control plane. The reusable runner
forwards them to the remote `RALLAR_BLACK_BOX_CONTROL_URL` and
`RALLAR_CONTROL_HTTP_URL` values used by the headless workers and
distributed-run admin calls. The page of the workers must be built with that
control server: it uses only its own addresses from a link.

The reusable recipe runner also accepts `preserve_public_settings`, default
`false`. GitHub Free uses its existing `rollout_control_plane` choice to stay
within the platform's 25 dispatch-input limit: `true` (default) rolls out with
ordinary inputs, `false` reuses the control plane, and
`preserve-public-settings` rolls out while preserving validated public settings.
For the preserving GitHub Free path, dispatch with:

```text
rollout_control_plane=preserve-public-settings
```

GitHub Free derives explicit rollout/preservation booleans and forwards
preservation through both prepare and run calls; the run phase still skips
rollout. Existing `true` and `false` invocation values remain supported.
Preservation requires a reviewed full source commit;
the runner validates the same persisted projection before its existing worker
stop. Only the `08` child assigns the preserved public values. Per-run worker
room, prefix, count, application, and workspace remain those selected for the
recipe. Other callers retain their existing defaults.

Every remote operation writes a **Hetzner operation diagnostics** table to the
GitHub job summary and uploads
`hetzner-operation-<distributed-run-id>`. Start there; it contains
`operation-report.json`, `summary.md`, and a bounded sanitized `evidence.log`.
The report states whether the recipe started, the failing stage and component,
the exit code, artifact availability, and the next human action. It is always
created, including preparation, SSH, browser, or service failures that happen
before distributed artifacts exist. No AI analysis is required to distinguish
those failures.

For the `run` and `full` phases the same artifact also carries `api-journal.log`
and `control-journal.log`: this run's lines of the redacted raw journals of every API replica unit
the api role installs (`rallar-api-v1.service`, `rallar-api-v1-2.service`,
`rallar-api-v1-3.service`, interleaved in one file, each line naming its replica
in its syslog identifier) and of `rallar-black-box-control.service` since the
run phase began on the controller, each file capped at its last 50 000 lines. The remote run phase records
its start and exports both through `22-export-own-run-journals.sh` when it exits,
whatever the recipe's outcome. That script keeps the lines that name the run or a
user registered for its own room. Of a line that names only the room, or shares a
request or trace with a kept one, of a sample of the process and of a service's own failure, it keeps
what names nobody. It takes only a run id and a room that the workflow made: a run
in a room given by hand, or of the manifest, has only the lines that name the
distributed run. The servers serve other people too, so everything else stays on the
host: root reads the full journals in `/var/lib/rallar-run-journals/<distributed-run-id>`
until the first export a week later, or older lines with
`rallar-logs --raw --services api --since <time>`. The three artifacts of a run are
kept for 7 days. The server's part of `rtc-signaling.json` is therefore incomplete. The agents disconnect after the recipe reports
its terminal state, so the export re-reads the API journal every 5 s until every
WS connect it logged since the run start has its end, a disconnect or the abandon
of a connect whose outcome the API never saw, for at most 120 s,
and reports the balance it exported with. Connects and ends count by
distinct request id, since a retried or rejected item logs once per attempt. An acceptance run leaves the API
uninstrumented: the rollout writes `RALLAR_TIMING_LOGS=0` and `RALLAR_APP_INBOX_PHASE_TIMING=false`, since the
timing lines default on in the API. Such a journal has no handler lines, so the export reports "API
uninstrumented; teardown balance unavailable" and does not wait. A diagnostic run selects the `server_timing`
workflow input, which rolls the API out with both on, so a hosted failure can be attributed on the server side.
A prepare phase that skips the rollout still rolls out when the API env's timing differs from `server_timing`,
and the prepare marker records the selection, which the run phase must repeat. With both on, a 50-agent run
writes on the order of 10 000 API journal lines: one per HTTP request including each CORS preflight, the
AppInbox phase lines, and one `runtime`/`event-loop-lag` line per second, whose `durationMs` is the window
length and whose `details` carry `sampleCount`, `maxLagMs` and `p50LagMs`.

If `recipeStarted` is `true`, continue with `analysis/fix-proposal.md` for a
failed recipe or `analysis/performance.md` for a passed run. If it is `false`,
the missing distributed artifact is expected; use the operation report rather
than requesting an analyzer rerun. When the control server rejected the create
request, `analysis/summary.md` and `analysis/fix-proposal.md` still describe
that failed request (method, path, HTTP and curl status, and the error body)
from `control-post-error-metadata.json`.

Already-running global-fleet agents use a separate no-spawn flow. Do not use
the Hetzner lifecycle workflow when the browsers are already running around the
world. Use manifests under `apps/rallar-black-box/manifests/world-fleet` and
run:

```bash
npx tsx apps/rallar-black-box/scripts/run-world-fleet-distributed-recipe.ts \
  --control http://127.0.0.1:5180 \
  --manifest apps/rallar-black-box/manifests/world-fleet/01-rtc-messages-principal-50-agent-30s-20hz-tree.json \
  --control-run-id live-world-fleet-control-run \
  --token "$RALLAR_CONTROL_ADMIN_TOKEN"
```

That script only preflights, creates, stages, starts, polls, and exports
artifacts against an existing control server. Use `--control-run-id` or
`RALLAR_CONTROL_RUN_ID` when the connected agents are registered under a live
control run ID rather than the template ID in the checked-in manifest.

## Defaults

The deploy script defaults to:

```text
RALLAR_CONTROLLER_ROLE=api
RALLAR_REPO_URL=https://github.com/intact-software-systems/ar-eye-hunter.git
RALLAR_REPO_REF=main
RALLAR_CHECKOUT_DIR=/opt/rallar/ar-eye-hunter
RALLAR_BUILDS_DIR=/opt/rallar/releases
RALLAR_API_HOST=api.rallar.intactss.com
RALLAR_CONTROL_HOST=control.rallar.intactss.com
RALLAR_BLACKBOX_HOST=blackbox.rallar.intactss.com
RALLAR_RELIC_HOST=relic.rallar.intactss.com
RALLAR_AR_EYE_HOST=ar-eye.rallar.intactss.com
RALLAR_RELIC_PORT=8090
RALLAR_AR_EYE_PORT=8091
RALLAR_RELIC_DATABASE_NAME=relic_hunter_v1
RALLAR_AR_EYE_DATABASE_NAME=ar_eye_hunter_v1
RALLAR_API_CORS_ORIGINS=https://blackbox.rallar.intactss.com,<both addresses of each web app that calls the API>
RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://blackbox.rallar.intactss.com
RALLAR_CONTROL_HTTP_URL=https://control.rallar.intactss.com
RALLAR_RETENTION_MAX_RUNS=5
```

`RALLAR_RETENTION_MAX_RUNS` is how many control runs the control server keeps in
its heap and in every snapshot write; older completed runs, their distributed runs,
fleet reports and artifact JSONL files leave the controller at the next write. Five
keeps the control service's memory near one large run: a 50-agent run's evidence
is tens of megabytes, and every retained run is serialized again on each
snapshot write. The distributed-recipe workflow exports each run's artifacts
when the run ends, so the controller is not the archive; raise the value only
when you need an older run's controller-side files. Only completed runs leave for
that number. A run that never ended goes 7 days after its last sign of life, once no
agent is connected (D1444). A removed run cannot be brought back. The copy of the
stored runs that each rollout of the control server makes still holds it, without its
artifact files and only until the fifth later rollout. It is a file to read: a server
started on it removes the run again.

Once a distributed run with group assertions settles (terminal, with its rollup
evaluated), the control server also compacts its start results in memory:
child payloads are omitted, as for any ordinary result. This applies to the
scale manifests `19/20/21-alm-conformance-*.json` too, because their family is
`alm-scale`; only family `alm-conformance` keeps its start results whole. After
settlement `control-run.json`, the observation drill-downs and the fleet report
see compacted start results, and the whole rows remain only in the run's
`results.jsonl`.

Override any default by prefixing the deploy command:

```sh
RALLAR_REPO_REF=my-branch ./02-deploy-controller.sh
```

If `RALLAR_CONTROL_ADMIN_TOKEN` is not set, the deploy script generates one and
stores it in `/etc/rallar/control-server.env`.

`14-run-distributed-recipe.sh` uses `RALLAR_CONTROL_HTTP_URL` for
distributed-run admin calls. Keep this on the public HTTPS control origin in
Hetzner runs; the control server rejects plain HTTP distributed-run mutations.

### Access to the Control Server

The control server for test runs asks for an access key: an admin or operator
token to read runs and to change them, and a run token to join a run as an agent.
`GET /health` and the API description need none. The systemd unit says so, so every
deploy and rollout applies it, and it lets the server listen on `127.0.0.1` only.

- A run token is for one agent of one run. It lasts as long as the run may take (a
  day at most, and a day for a worker that no run ends), also over a restart of the
  server. Deleting the run ends it. Resetting the run does not, because
  the run and its connected agents stay.
- A single run token cannot be withdrawn. Changing
  `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET` ends all run and operator tokens at once:
  running agents cannot join again, and a signed-in operator's page asks API-v1 for
  a new token, which works once both servers have the new secret.
- `11-restart-headless-workers.sh` issues new run tokens. A worker that systemd
  starts again keeps the ones it has.

To check the admin token on a controller host, without printing it:

```sh
source ./rallar-control-server.sh && check_rallar_operator_token
```

The deploy and rollout scripts also generate or preserve
`RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET` and write the same value to
`/etc/rallar/api-v1.env` and `/etc/rallar/control-server.env`. API-v1 uses it
for `POST /api/black-box/control-token`; the control server uses it to accept
the signed operator token and to sign the agents' run tokens. Override
`RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS` to change the default 24 hour TTL; later
rollouts preserve the effective persisted TTL when the override is omitted. Set
`RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS` to the authenticated client IDs that
may request operator tokens (see Controller Configuration Profile).

The same scripts independently generate or preserve
`RALLAR_AUTH_CREDENTIAL_SECRET` in `/etc/rallar/api-v1.env`. Keep it stable
across rollouts: API-v1 uses it to reconstruct credentials after durable
AppInbox replay without storing plaintext credentials.

To lower the memory each WebSocket connection takes, add
`RALLAR_WS_COMPRESSION=shared` (or `off`) to that server's environment file and
restart its service, which disconnects its clients once. The files are
`/etc/rallar/api-v1.env` for every API-v1 replica,
`/etc/rallar/relic-hunter-server-v1.env` and
`/etc/rallar/ar-eye-hunter-server-v1.env`. Deploys and rollouts keep the line;
remove it and restart to return to the default `dedicated`. The figures are in
[`docs/environment-variables.md`](../../../docs/environment-variables.md).

## Installed Paths

With the default deploy settings, the Hetzner VM has the git clone and one folder per
build at:

```text
/opt/rallar/ar-eye-hunter
/opt/rallar/releases/<commit>-<six characters>
```

Main app paths, below the folder of the running build:

```text
API-v1 server (api):
  apps/api-v1

Black-box control server (control):
  apps/rallar-black-box-control-server

Relic Hunter server (games):
  apps/relic-hunter-server-v1

AR Eye Hunter server (games):
  apps/ar-eye-hunter-server-v1

SPA source (api):
  apps/rallar-black-box

Built/static SPA served by Caddy (api):
  /var/www/rallar-black-box
```

Runtime config:

```text
API env (api):
  /etc/rallar/api-v1.env

Control server env (control):
  /etc/rallar/control-server.env

SPA public audit (api):
  /etc/rallar/black-box-spa.env

Relic Hunter env (games):
  /etc/rallar/relic-hunter-server-v1.env

AR Eye Hunter env (games):
  /etc/rallar/ar-eye-hunter-server-v1.env

Replica link authority and certificate (api, games):
  /etc/rallar/replica-link-ca/
  /etc/rallar-replica-link/

Database backup settings, and what is written from them (api, games):
  /etc/rallar/database-backup.env
  /etc/pgbackrest/pgbackrest.conf
  /etc/postgresql/16/main/conf.d/rallar-database-backup.conf

Caddy config (per role):
  /etc/caddy/Caddyfile

Alerts (every role, once configured):
  /etc/rallar/alerts.secrets.env
  /usr/local/lib/rallar-alerts/
```

Systemd services (per role):

```text
api     /etc/systemd/system/rallar-api-v1.service
        /etc/systemd/system/rallar-api-v1-2.service
        /etc/systemd/system/rallar-api-v1-3.service
control /etc/systemd/system/rallar-black-box-control.service
        /etc/systemd/system/rallar-black-box-headless-worker.service
games   /etc/systemd/system/rallar-relic-hunter-server-v1.service
        /etc/systemd/system/rallar-ar-eye-hunter-server-v1.service
backups /etc/systemd/system/rallar-database-backup.{service,timer}
        /etc/systemd/system/rallar-database-backup-status.{service,timer}
all     /etc/systemd/system/rallar-alerts.service, once configured
```

Data and cache:

```text
Control server persisted runs (control):
  /var/lib/rallar-black-box-control

State of the database backups (api, games):
  /var/lib/rallar-database-backup/status.json

Open faults and undelivered messages of the alerts:
  /var/lib/rallar-alerts
```

Useful inspection commands on the VM:

```sh
systemctl cat 'rallar-api-v1*'                    # api, every replica
systemctl cat rallar-black-box-control            # control
systemctl cat rallar-relic-hunter-server-v1       # games
systemctl cat rallar-ar-eye-hunter-server-v1      # games
git -C /opt/rallar/ar-eye-hunter worktree list     # every build on the host
ls -la /var/www/rallar-black-box                  # api
```

## Useful Status Commands

`./07-status-controller.sh` shows the state and the recent logs of this server's role. When something is wrong, start
at the [server handbook](../../../docs/server-handbook.md).

## Control Server Memory

The control server keeps its retained runs in the heap and writes them all to
`/var/lib/rallar-black-box-control/control-snapshot.json` at most once every ten
seconds on the hosted controller (`RALLAR_BLACK_BOX_SNAPSHOT_FLUSH_INTERVAL_MS=10000`
in the deploy env; two seconds by default elsewhere), and at once when a
distributed run changes state or the service stops. A crash therefore loses at
most ten seconds of restorable state, which a test harness can afford; each
write serializes tens of megabytes on the VM's slow CPU, so fewer writes leave
more of the event loop to the agents. The write is streamed in one-megabyte
slices, and agent frames, barrier resolutions among them, are handled between
slices. The journal shows each write and each barrier resolution as a
`rallar.timing` line (`operation` `snapshot.flush` with `bytes`, `serializeMs`
and `writeMs`; `barrier.resolution` with the milliseconds from the last arrival
to the resolution):

```sh
journalctl -u rallar-black-box-control --no-pager | grep '"rallar.timing"' | tail -40
```

The unit runs without
`--v8-flags` or a systemd `MemoryMax`, so V8 sizes its heap from the VM's RAM.
When the control service stops answering (502 to the operator and to the agents'
control sockets), confirm whether it ran out of memory before changing code:

```sh
journalctl -u rallar-black-box-control --no-pager | grep -iE 'heap limit|out of memory'
dmesg -T | grep -i 'killed process'
systemctl show -p NRestarts rallar-black-box-control
free -m
nproc
ls -l /var/lib/rallar-black-box-control/control-snapshot.json
```

- `Reached heap limit` or `JavaScript heap out of memory` in the journal: V8's
  own limit stopped the process.
- `Killed process <pid> (bun)` in `dmesg`: the kernel OOM killer chose it; API-v1
  and Caddy share the VM, so check which process it killed.
- A rising `NRestarts`: systemd restarted the service (`Restart=always`,
  `RestartSec=5`); each restart restores the snapshot and forgets open barriers.
- A snapshot file of tens of megabytes: many retained runs or large start
  results; see `RALLAR_RETENTION_MAX_RUNS` above.

Record the VM here when it is provisioned or resized, so a memory finding can be
read against it:

```text
Server type:  <fill in, for example the Hetzner type>
vCPU:         <fill in from nproc>
RAM (MiB):    <fill in from free -m, total>
Recorded on:  <date>
```
