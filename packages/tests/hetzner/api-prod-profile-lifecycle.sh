#!/usr/bin/env bash
set -Eeuo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)"

if [[ "${1:-}" == --inspect-query ]]; then
	shift
	[[ "${1:-}" == -u && "${2:-}" == postgres && "${3:-}" == -- && "${4:-}" == psql ]]
	shift 4
	initdb -D /tmp/inspect-pg -A trust >/dev/null
	pg_ctl -D /tmp/inspect-pg -o '-c listen_addresses=' -w start >/dev/null
	createdb rallar_api_v1
	psql -d postgres -qc 'CREATE ROLE rallar'
	psql -d rallar_api_v1 -qc 'CREATE TABLE runtime_state_store (store_namespace text NOT NULL)'
	psql -d rallar_api_v1 -qc "INSERT INTO runtime_state_store VALUES ('auth-users:by-username'), ('auth-users:by-username'), ('group-state:groups'), ('other'), ('other')"
	psql -d rallar_api_v1 -qc 'CREATE TABLE _prisma_migrations (migration_name text NOT NULL, checksum text NOT NULL, finished_at timestamptz, rolled_back_at timestamptz)'
	psql -d rallar_api_v1 -qc "INSERT INTO _prisma_migrations VALUES ('20261018000000_fixture', repeat('0', 64), now(), NULL)"
	psql -d rallar_api_v1 -qc 'CREATE TABLE resource_inbox (ri_type_id text, ri_topic_id text, ri_status text, created_ts timestamp, expire_ts timestamp)'
	psql -d rallar_api_v1 -qc "INSERT INTO resource_inbox SELECT type, 'private-topic', 'COMPLETED', '2026-10-20', '9999-12-31' FROM unnest(ARRAY['APP_INBOX', 'APP_INBOX', 'AL_OUTBOUND:32lar29n00kd5', 'another type']) AS type"
	psql -d rallar_api_v1 -qc 'CREATE TABLE resource_inbox_results (ris_type_id text, ris_status text, created_ts timestamp, expire_ts timestamp)'
	psql -d rallar_api_v1 -qc "INSERT INTO resource_inbox_results VALUES ('APP_INBOX', 'COMPLETED', '2026-10-20', '2026-10-21'), ('APP_INBOX', 'COMPLETED', '2026-10-20', '9998-10-21')"
	psql "$@"
	pg_ctl -D /tmp/inspect-pg -m immediate -w stop >/dev/null
	exit 0
fi

if [[ "${1:-}" != --inside ]]; then
	scenario="${1:?Name the scenario to run.}"
	docker run --rm --network none --user root \
		--mount "type=bind,src=${repo_root},dst=/repo,readonly" \
		-e "TEST_SCENARIO=${scenario}" postgres:16 \
		bash /repo/packages/tests/hetzner/api-prod-profile-lifecycle.sh --inside || {
			echo "The scenario ${scenario} failed." >&2
			exit 1
		}
	exit 0
fi

used_build_process=''
end_scenario() {
	local status="$1" log
	[[ -z "${used_build_process}" ]] || kill "${used_build_process}"
	[[ "${status}" != 0 ]] || return 0
	for log in /fixture/commands.log /fixture/output.log; do
		echo "The last lines of ${log}:" >&2
		tail -n 25 "${log}" >&2 || true
	done
}
trap 'end_scenario "$?"' EXIT
trap 'echo "${TEST_SCENARIO}, line ${LINENO}: ${BASH_COMMAND}" >&2' ERR

mkdir -p /fixture/bin /fixture/checkout/.git /fixture/checkout/apps/api-v1 /fixture/playwright/active /etc/rallar /etc/systemd/system /var/www/rallar-black-box
useradd -M rallar
useradd -M caddy
printf '{"packages":{"node_modules/playwright":{"version":"1.0.0"}}}\n' >/fixture/checkout/package-lock.json
database_url="postgres://rallar:$(printf 'a%.0s' {1..64})@127.0.0.1:5432/rallar_api_v1"
cat >/etc/rallar/api-v1.env <<EOF
RALLAR_API_CONFIGURATION_PROFILE=prod
DATABASE_URL=${database_url}
RALLAR_AUTH_CREDENTIAL_SECRET=$(printf 'x%.0s' {1..32})
RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET=stable-operator-token
RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS=operations-admin
EOF
if [[ "${TEST_SCENARIO}" == rollout-success ]]; then
	printf 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS=3600000\n' >>/etc/rallar/api-v1.env
fi
if [[ "${TEST_SCENARIO}" == deploy-success || "${TEST_SCENARIO}" == rollout-success ]]; then
	printf 'RALLAR_WS_COMPRESSION=shared\nAUTH_ADMIN_CLIENT_IDS=client-7\nAUTH_REGISTRATION_INVITATION_CODE=summer-party-2027\n' >>/etc/rallar/api-v1.env
	printf '%s\n' 'RALLAR_NEARBY_JSON={"scopes":[]}' >>/etc/rallar/api-v1.env
fi
if [[ "${TEST_SCENARIO}" == rollout-metered-preserve ]]; then
	printf 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS=86400000\n' >>/etc/rallar/api-v1.env
	cat >/etc/rallar/api-v1.secrets.env <<EOF
DATABASE_URL=postgres://rallar:$(printf 'b%.0s' {1..64})@127.0.0.1:5432/rallar_api_v1
RALLAR_AUTH_CREDENTIAL_SECRET=$(printf 'y%.0s' {1..32})
RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS=3600000
RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=4
RALLAR_ICE_MODE=local
METERED_APP_NAME=prior-app
METERED_API_KEY=prior-key
EOF
fi
printf 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET=stable-operator-token\nRALLAR_BLACK_BOX_ADMIN_TOKEN=stable-admin-token\n' >/etc/rallar/control-server.env
original_api_environment="$(cat /etc/rallar/api-v1.env)"
original_control_environment="$(cat /etc/rallar/control-server.env)"

cat >/fixture/bin/record-command <<'EOF'
#!/usr/bin/env bash
set -Eeuo pipefail
name="$(basename "$0")"
printf '%s %s\n' "${name}" "$*" >>/fixture/commands.log
if [[ -n "${RALLAR_BLACK_BOX_INVITATION_CODE:-}${RALLAR_API_ADMIN_CLIENT_IDS:-}" ]]; then
	echo "The rollout gave ${name} the invitation code or the administrators." >&2
	exit 1
fi
case "${name}" in
	systemctl)
		if [[ "$1" == show ]]; then
			if [[ "$*" == *LoadState* && "${TEST_SCENARIO}" == deploy-initial ]]; then printf 'not-found\n';
			elif [[ "$*" == *LoadState* ]]; then printf 'loaded\n';
			elif [[ "${TEST_SCENARIO}" == deploy-still-active ]]; then printf 'active\n';
			else printf 'inactive\n'; fi
		elif [[ "$1" == stop && "${TEST_SCENARIO}" == deploy-stop-api-fail && "$2" == rallar-api-v1.service ]]; then
			exit 1
		elif [[ "$1" == stop && -e "/etc/systemd/system/$2" ]]; then
			sed -n "s/^WorkingDirectory=/$2 stopped in /p" "/etc/systemd/system/$2" >>/fixture/commands.log
		fi
		;;
	systemd-run)
		if [[ "${TEST_SCENARIO}" == *-configuration-refused ]]; then exit 1; fi
		;;
	runuser)
		if [[ "$*" == *'SHOW archive_mode' ]]; then
			if grep -qF 'restart postgresql@' /fixture/commands.log; then printf 'on\n'; else printf 'off\n'; fi
		elif [[ "$2" == postgres ]]; then
			sql="$(cat)"
			if [[ "${sql}" == *'CREATE ROLE'* ]]; then
				printf 'postgres-sql create-role\n' >>/fixture/commands.log
			else
				printf 'postgres-sql absent-check\n' >>/fixture/commands.log
			fi
			printf '0|0\n'
		elif [[ "$*" == *'prisma migrate deploy'* ]]; then
			printf 'migrated in %s\n' "${PWD}" >>/fixture/commands.log
			if [[ "${TEST_SCENARIO}" == *migration-fail ]]; then exit 37; fi
		elif [[ "$*" == *'prisma migrate status' ]]; then
			exit 1
		elif [[ "$*" == *' ci' && "${TEST_SCENARIO}" == rollout-install-fail ]]; then
			exit 38
		fi
		;;
	git)
		if [[ "$*" == *'worktree add '* ]]; then cp -a "$2/." "${@: -2:1}/" && mkdir -p "${@: -2:1}/node_modules";
		elif [[ "$*" == *'worktree remove '* ]]; then rm -r -- "${@: -1:1}";
		elif [[ "$*" == *'show '*':package-lock.json' ]]; then cat "$2/package-lock.json";
		elif [[ "$*" == *'rev-parse --short '* ]]; then printf 'abcdef0\n';
		elif [[ "$*" == *'rev-parse HEAD'* || "$*" == *'rev-parse --verify'* ]]; then printf 'abcdef0123456789abcdef0123456789abcdef01\n';
		elif [[ "$*" == *'show -s --format=%ct HEAD'* ]]; then printf '1799999000\n';
		elif [[ "$*" == *'cat-file -e '*'/deno.json' ]]; then exit 1;
		elif [[ "$*" == *'show '*':scripts/hosted-rallar/controller/rallar-bun-runtime.sh' ]]; then
			grep -m 1 '^RALLAR_MIN_BUN_VERSION=' /repo/scripts/hosted-rallar/controller/rallar-bun-runtime.sh
		fi
		;;
	dpkg-query) printf 'installed' ;;
	pgbackrest) printf 'pgBackRest 2.60.2\n' ;;
	pg_lsclusters)
		[[ "${TEST_SCENARIO}" != rollout-database-backup-two-clusters ]] || printf '17 main 5433 down postgres /var/lib/postgresql/17/main /var/log/postgresql/postgresql-17-main.log\n'
		printf '16 main 5432 online postgres /var/lib/postgresql/16/main /var/log/postgresql/postgresql-16-main.log\n'
		;;
	curl)
		while (($#)); do
			case "$1" in
			-D) printf 'HTTP/1.1 200 OK\nAccess-Control-Allow-Origin: %s\n' "${FIXTURE_CORS_ORIGIN:-https://blackbox.rallar.intactss.com}" >"$2"; shift 2 ;;
			-o) : >"$2"; shift 2 ;;
			-w) printf '200'; shift 2 ;;
			*) shift ;;
			esac
		done
		;;
	jq)
		if [[ "$1" == -n ]]; then printf '{}\n'; else printf '1.0.0\n'; fi
		;;
esac
EOF
chmod 0755 /fixture/bin/record-command
for command in systemctl systemd-run runuser git dpkg-query curl jq npm bun rsync caddy chown free journalctl pgbackrest pg_lsclusters; do
	ln -s record-command "/fixture/bin/${command}"
done

export PATH="/fixture/bin:${PATH}"
export RALLAR_BUN_SELF_TEST_VERSION=1.4.4
export RALLAR_CHECKOUT_DIR=/fixture/checkout
export RALLAR_BUILDS_DIR=/fixture/releases
export RALLAR_API_ENV_FILE=/etc/rallar/api-v1.env
export RALLAR_API_SECRET_FILE=/etc/rallar/api-v1.secrets.env
export RALLAR_API_STORE_FAILURE_FILE=/etc/rallar/api-v1.store-failure
export RALLAR_CONTROL_ENV_FILE=/etc/rallar/control-server.env
export RALLAR_BLACK_BOX_SPA_ENV_FILE=/fixture/black-box-spa.env
export RALLAR_CADDYFILE=/fixture/Caddyfile
export RALLAR_DEPLOYMENT_READINESS_PATH=/fixture/readiness.json
export RALLAR_PLAYWRIGHT_ROOT=/fixture/playwright
export RALLAR_INSTALL_PLAYWRIGHT=0
export RALLAR_DISTRIBUTED_ARTIFACT_DIR=/fixture/artifacts
export RALLAR_ROLLOUT_CONTROL_STATE_DIR=/fixture/control
export RALLAR_ROLLOUT_TMP_DIR=/fixture/tmp
export RALLAR_ROLLOUT_NPM_CACHE_DIR=/fixture/npm-cache
export RALLAR_ROLLOUT_NPM_LOG_DIR=/fixture/npm-logs
export RALLAR_ROLLOUT_PLAYWRIGHT_CACHE_DIR=/fixture/playwright-cache

if [[ "${TEST_SCENARIO}" == rollout-public-* ]]; then
	export RALLAR_PRESERVE_PUBLIC_SETTINGS=1
	cat >"${RALLAR_BLACK_BOX_SPA_ENV_FILE}" <<'EOF'
RALLAR_BLACK_BOX_SPA_URL=https://public.example.test/
RALLAR_BLACK_BOX_CONTROL_URL=wss://control.example.test/live
RALLAR_API_BASE_URL=https://api.example.test
RALLAR_API_CORS_ORIGINS=https://other.example.test,https://public.example.test
RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://public.example.test,https://other.example.test
RALLAR_BLACK_BOX_ROOM_ID=public-room
RALLAR_BLACK_BOX_AGENT_PREFIX=public-agent
RALLAR_BLACK_BOX_AGENT_COUNT=7
VITE_RALLAR_API_BASE_URL=https://api.example.test
VITE_RALLAR_CONTROL_URL=wss://control.example.test/live
VITE_RALLAR_ROOM_ID=public-room
VITE_RALLAR_APPLICATION_ID=public-app
VITE_RALLAR_WORKSPACE_ID=public-workspace
VITE_RALLAR_RUNNER_AGENT_PREFIX=public-agent
VITE_RALLAR_RUNNER_AGENT_COUNT=7
EOF
	printf 'CORS_ORIGINS=https://other.example.test,https://public.example.test\n' >>"${RALLAR_API_ENV_FILE}"
	printf 'RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://public.example.test,https://other.example.test\n' >>"${RALLAR_CONTROL_ENV_FILE}"
	export RALLAR_BLACK_BOX_SPA_URL=https://conflict.example.test RALLAR_API_BASE_URL=https://conflict.example.test
	export RALLAR_BLACK_BOX_CONTROL_URL=wss://conflict.example.test/control
	export RALLAR_API_CORS_ORIGINS=https://conflict.example.test RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://conflict.example.test
	export RALLAR_BLACK_BOX_ROOM_ID=worker-room RALLAR_BLACK_BOX_AGENT_PREFIX=worker-agent RALLAR_BLACK_BOX_AGENT_COUNT=50
	export RALLAR_BLACK_BOX_APPLICATION_ID=worker-app RALLAR_BLACK_BOX_WORKSPACE_ID=worker-workspace
	case "${TEST_SCENARIO}" in
	rollout-public-missing) sed -i '/^RALLAR_BLACK_BOX_AGENT_COUNT=/d' "${RALLAR_BLACK_BOX_SPA_ENV_FILE}" ;;
	rollout-public-malformed) sed -i 's|https://api.example.test|https://api.example.test?secret=never-print|' "${RALLAR_BLACK_BOX_SPA_ENV_FILE}" ;;
	rollout-public-mirror) sed -i 's/^VITE_RALLAR_ROOM_ID=.*/VITE_RALLAR_ROOM_ID=wrong/' "${RALLAR_BLACK_BOX_SPA_ENV_FILE}" ;;
	rollout-public-api-cors) printf 'CORS_ORIGINS=https://wrong.example.test\n' >/etc/rallar/api-v1.secrets.env ;;
	rollout-public-control-cors) printf 'RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://wrong.example.test\n' >>"${RALLAR_CONTROL_ENV_FILE}" ;;
	rollout-public-spa-origin)
		sed -i 's|https://public.example.test|https://wrong.example.test|g' "${RALLAR_API_ENV_FILE}" "${RALLAR_CONTROL_ENV_FILE}"
		sed -i '/ORIGINS=/s|https://public.example.test|https://wrong.example.test|g' "${RALLAR_BLACK_BOX_SPA_ENV_FILE}"
		;;
	rollout-public-syntax) printf 'export RALLAR_BLACK_BOX_AGENT_COUNT=7\n' >>"${RALLAR_BLACK_BOX_SPA_ENV_FILE}" ;;
	esac
	original_api_environment="$(cat "${RALLAR_API_ENV_FILE}")"
	original_control_environment="$(cat "${RALLAR_CONTROL_ENV_FILE}")"
	original_spa_environment="$(cat "${RALLAR_BLACK_BOX_SPA_ENV_FILE}")"
fi

# The units of a build from before each build had a folder: they name the clone.
if [[ "${TEST_SCENARIO}" == rollout-* || "${TEST_SCENARIO}" == deploy-success || "${TEST_SCENARIO}" == deploy-configuration-refused ]]; then
	for service in rallar-api-v1.service rallar-api-v1-2.service rallar-api-v1-3.service; do
		printf '[Service]\nWorkingDirectory=/fixture/checkout/apps/api-v1\n' >"/etc/systemd/system/${service}"
	done
fi
# An API host from before the control server had a host of its own has both units.
if [[ "${TEST_SCENARIO}" == deploy-success ]]; then
	printf '[Service]\nWorkingDirectory=/fixture/checkout/apps/rallar-black-box-control-server\n' >/etc/systemd/system/rallar-black-box-control.service
fi

if [[ "${TEST_SCENARIO}" == *-database-backup* ]]; then
	mkdir -p /etc/postgresql/16/main/conf.d /var/lib/postgresql/16/main
	printf 'RALLAR_BACKUP_%s\n' S3_ENDPOINT=s3.example.test S3_REGION=test S3_BUCKET=backups S3_ACCESS_KEY=access \
		S3_SECRET_KEY=never-print ENCRYPTION_KEY=never-print-this-synthetic-encryption-key >/etc/rallar/database-backup.env
fi
if [[ "${TEST_SCENARIO}" == rollout-database-backup-refused ]]; then
	sed -i '/ENCRYPTION_KEY/d' /etc/rallar/database-backup.env
fi

# A build that nothing uses any more.
unused_build="/fixture/releases/$(printf 'b%.0s' {1..40})-unused"
mkdir -p "${unused_build}/apps"
# A build that only a process still uses: no unit names it.
used_build="/fixture/releases/$(printf 'c%.0s' {1..40})-in4use"
mkdir -p "${used_build}/apps"
(cd "${used_build}/apps" && exec sleep 600) >/dev/null 2>&1 &
used_build_process=$!

case "${TEST_SCENARIO}" in
deploy-initial) rm /etc/rallar/api-v1.env ;;
deploy-api-on-control-host)
	rm /etc/rallar/api-v1.env
	printf '[Service]\nWorkingDirectory=/fixture/checkout/apps/rallar-black-box-control-server\n' >/etc/systemd/system/rallar-black-box-control.service
	;;
deploy-secret-directory | rollout-secret-directory) mkdir /etc/rallar/api-v1.secrets.env ;;
rollout-secret-syntax) printf 'export DATABASE_URL=unsupported\n' >/etc/rallar/api-v1.secrets.env ;;
esac

# The image brings units of its own.
units_before="$(ls /etc/systemd/system)"

case "${TEST_SCENARIO}" in
rollout-invitation-code-refused) export RALLAR_BLACK_BOX_INVITATION_CODE=$'winter-party-2028\nPORT=1' ;;
deploy-control-success) export RALLAR_CONTROLLER_ROLE=control ;;
deploy-games-success) export RALLAR_CONTROLLER_ROLE=games ;;
esac

case "${TEST_SCENARIO}" in
deploy-*) script=/repo/scripts/hosted-rallar/controller/02-deploy-controller.sh ;;
rollout-*) script=/repo/scripts/hosted-rallar/controller/08-rollout-controller.sh ;;
esac

case "${TEST_SCENARIO}" in
rollout-public-preserve)
	FIXTURE_CORS_ORIGIN=https://public.example.test RALLAR_API_SERVER_TIMING=1 RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE=51 bash "${script}" >/fixture/output.log 2>&1
	[[ "$(cat "${RALLAR_BLACK_BOX_SPA_ENV_FILE}" | sed '/^#/d; /^VITE_RALLAR_PROVIDER=/d')" == "${original_spa_environment}" ]]
	grep -Fqx 'CORS_ORIGINS=https://other.example.test,https://public.example.test' "${RALLAR_API_ENV_FILE}"
	grep -Fqx 'RALLAR_BLACK_BOX_ALLOWED_ORIGINS=https://public.example.test,https://other.example.test' "${RALLAR_CONTROL_ENV_FILE}"
	grep -Fqx 'RALLAR_TIMING_LOGS=1' "${RALLAR_API_ENV_FILE}"
	grep -Fqx 'RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE=51' "${RALLAR_API_ENV_FILE}"
	if grep -Eq 'public\.example\.test|api\.example\.test|control\.example\.test' /fixture/output.log; then
		echo 'Preserved public values reached the rollout output.' >&2
		exit 1
	fi
	for workspace in rallar-black-box rallar-black-box-headless; do
		[[ "$(grep -F "VITE_RALLAR_API_BASE_URL=https://api.example.test VITE_RALLAR_CONTROL_URL=wss://control.example.test/live VITE_RALLAR_ROOM_ID=public-room VITE_RALLAR_APPLICATION_ID=public-app VITE_RALLAR_WORKSPACE_ID=public-workspace VITE_RALLAR_RUNNER_AGENT_PREFIX=public-agent VITE_RALLAR_RUNNER_AGENT_COUNT=7 RALLAR_BUILD_ID=abcdef0123456789abcdef0123456789abcdef01 RALLAR_BUILD_COMMITTED_AT_EPOCH_MS=1799999000000 npm --prefix /fixture/releases/abcdef0123456789abcdef0123456789abcdef01-" /fixture/commands.log)" == *" --workspace ${workspace} run build"* ]]
	done
	[[ "${RALLAR_BLACK_BOX_ROOM_ID}" == worker-room && "${RALLAR_BLACK_BOX_AGENT_PREFIX}" == worker-agent && "${RALLAR_BLACK_BOX_AGENT_COUNT}" == 50 ]]
	[[ "${RALLAR_BLACK_BOX_APPLICATION_ID}" == worker-app && "${RALLAR_BLACK_BOX_WORKSPACE_ID}" == worker-workspace ]]
	RALLAR_PRESERVE_PUBLIC_SETTINGS=0 FIXTURE_CORS_ORIGIN=https://conflict.example.test bash "${script}" >>/fixture/output.log 2>&1
	grep -Fqx 'RALLAR_BLACK_BOX_SPA_URL=https://conflict.example.test' "${RALLAR_BLACK_BOX_SPA_ENV_FILE}"
	grep -Fqx 'VITE_RALLAR_APPLICATION_ID=worker-app' "${RALLAR_BLACK_BOX_SPA_ENV_FILE}"
	;;
rollout-metered-preserve)
	RALLAR_API_PROD_PROFILE_SELF_TEST=validate-existing bash /repo/scripts/hosted-rallar/controller/rallar-api-prod-profile.sh >/fixture/preflight-before.log 2>&1
	METERED_APP_NAME=replacement-app METERED_API_KEY=replacement-key bash /repo/scripts/hosted-rallar/controller/13-configure-turn.sh --no-restart >/fixture/metered-output.log 2>&1
	RALLAR_API_PROD_PROFILE_SELF_TEST=validate-existing bash /repo/scripts/hosted-rallar/controller/rallar-api-prod-profile.sh >/fixture/preflight-after.log 2>&1
	if RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=3 RALLAR_ROLLOUT_SCRIPT_SELF_TEST=preflight-api-overrides bash "${script}" >/fixture/topology-preflight.log 2>&1; then
		echo 'Expected preserved secret topology to reject an ineffective rollout override.' >&2
		exit 1
	fi
	bash "${script}" >/fixture/output.log 2>&1
	grep -Fqx "RALLAR_AUTH_CREDENTIAL_SECRET=$(printf 'y%.0s' {1..32})" /etc/rallar/api-v1.env
	grep -Fqx 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS=3600000' /etc/rallar/api-v1.env
	grep -Fqx "DATABASE_URL=postgres://rallar:$(printf 'b%.0s' {1..64})@127.0.0.1:5432/rallar_api_v1" /etc/rallar/api-v1.secrets.env
	grep -Fqx "RALLAR_AUTH_CREDENTIAL_SECRET=$(printf 'y%.0s' {1..32})" /etc/rallar/api-v1.secrets.env
	grep -Fqx 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS=3600000' /etc/rallar/api-v1.secrets.env
	grep -Fqx 'RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT=4' /etc/rallar/api-v1.secrets.env
	grep -Fqx 'METERED_APP_NAME=replacement-app' /etc/rallar/api-v1.secrets.env
	grep -Fqx 'METERED_API_KEY=replacement-key' /etc/rallar/api-v1.secrets.env
	[[ "$(grep -c '^METERED_APP_NAME=' /etc/rallar/api-v1.secrets.env)" == 1 ]]
	[[ "$(grep -c '^METERED_API_KEY=' /etc/rallar/api-v1.secrets.env)" == 1 ]]
	;;
rollout-success)
	RALLAR_API_SERVER_TIMING=1 bash "${script}" >/fixture/output.log 2>&1
	grep -Fqx 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS=3600000' /etc/rallar/api-v1.env
	grep -Fqx 'RALLAR_TIMING_LOGS=1' /etc/rallar/api-v1.env
	RALLAR_API_SERVER_TIMING=0 bash "${script}" >>/fixture/output.log 2>&1
	grep -Fqx 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS=3600000' /etc/rallar/api-v1.env
	grep -Fqx 'RALLAR_TIMING_LOGS=0' /etc/rallar/api-v1.env
	[[ "$(grep -c '^RALLAR_WS_COMPRESSION=shared$' /etc/rallar/api-v1.env)" == 1 ]]
	[[ "$(grep -c '^AUTH_ADMIN_CLIENT_IDS=client-7$' /etc/rallar/api-v1.env)" == 1 ]]
	[[ "$(grep -c '^AUTH_REGISTRATION_INVITATION_CODE=summer-party-2027$' /etc/rallar/api-v1.env)" == 1 ]]
	[[ "$(grep '^RALLAR_NEARBY_JSON=' /etc/rallar/api-v1.env)" == 'RALLAR_NEARBY_JSON={"scopes":[]}' ]]
	RALLAR_BLACK_BOX_INVITATION_CODE=winter-party-2028 RALLAR_API_ADMIN_CLIENT_IDS=user-8,user-9 bash "${script}" >>/fixture/output.log 2>&1
	[[ "$(grep '^AUTH_REGISTRATION_INVITATION_CODE=' /etc/rallar/api-v1.env)" == AUTH_REGISTRATION_INVITATION_CODE=winter-party-2028 ]]
	[[ "$(grep '^AUTH_ADMIN_CLIENT_IDS=' /etc/rallar/api-v1.env)" == AUTH_ADMIN_CLIENT_IDS=user-8,user-9 ]]
	if grep -Fq -e winter-party-2028 -e user-8 /fixture/output.log /fixture/commands.log; then
		echo 'The rollout printed the invitation code or an administrator.' >&2
		exit 1
	fi
	;;
deploy-success)
	bash "${script}" >/fixture/output.log 2>&1
	[[ "$(grep -c '^RALLAR_WS_COMPRESSION=shared$' /etc/rallar/api-v1.env)" == 1 ]]
	[[ "$(grep -c '^AUTH_ADMIN_CLIENT_IDS=client-7$' /etc/rallar/api-v1.env)" == 1 ]]
	[[ "$(grep -c '^AUTH_REGISTRATION_INVITATION_CODE=summer-party-2027$' /etc/rallar/api-v1.env)" == 1 ]]
	[[ "$(grep '^RALLAR_NEARBY_JSON=' /etc/rallar/api-v1.env)" == 'RALLAR_NEARBY_JSON={"scopes":[]}' ]]
	;;
deploy-initial | deploy-control-success | deploy-database-backup | rollout-database-backup)
	bash "${script}" >/fixture/output.log 2>&1
	;;
deploy-games-success)
	bash "${script}" >/fixture/output.log 2>&1
	cp /fixture/commands.log /fixture/first-deploy-commands.log
	printf 'RALLAR_WS_COMPRESSION=shared\nAUTH_ADMIN_CLIENT_IDS=client-7\nAUTH_REGISTRATION_INVITATION_CODE=summer-party-2027\n' >>/etc/rallar/relic-hunter-server-v1.env
	bash "${script}" >>/fixture/output.log 2>&1
	[[ "$(grep -c '^RALLAR_WS_COMPRESSION=shared$' /etc/rallar/relic-hunter-server-v1.env)" == 1 ]]
	[[ "$(grep -c '^AUTH_ADMIN_CLIENT_IDS=client-7$' /etc/rallar/relic-hunter-server-v1.env)" == 1 ]]
	[[ "$(grep -c '^AUTH_REGISTRATION_INVITATION_CODE=summer-party-2027$' /etc/rallar/relic-hunter-server-v1.env)" == 1 ]]
	if grep -Eq '^(RALLAR_WS_COMPRESSION|AUTH_ADMIN_CLIENT_IDS|AUTH_REGISTRATION_INVITATION_CODE)=' /etc/rallar/ar-eye-hunter-server-v1.env; then
		echo 'One game server took what was set by hand on the other.' >&2
		exit 1
	fi
	mv /fixture/first-deploy-commands.log /fixture/commands.log
	;;
*)
	if bash "${script}" >/fixture/output.log 2>&1; then
		echo "Expected ${TEST_SCENARIO} to fail." >&2
		exit 1
	fi
	;;
esac

commands="$(cat /fixture/commands.log 2>/dev/null || true)"
line_of() {
	grep -n -F -m 1 -- "$1" <<<"${commands}" | cut -d: -f1
}
assert_before() {
	local first second
	first="$(line_of "$1")"
	second="$(line_of "$2")"
	[[ -n "${first}" && -n "${second}" && "${first}" -lt "${second}" ]]
}
build_folder='/fixture/releases/[0-9a-f]{40}-[A-Za-z0-9]{6}'
# Every line with the text has the form, and there is at least one.
assert_every() {
	local lines
	lines="$(grep -F -- "$1" <<<"${commands}")"
	if grep -Evq -- "$2" <<<"${lines}"; then
		echo "Not as $2:" >&2
		echo "${lines}" >&2
		return 1
	fi
}

case "${TEST_SCENARIO}" in
deploy-success | deploy-initial | rollout-success | rollout-metered-preserve | rollout-public-preserve)
	if [[ "${TEST_SCENARIO}" == deploy-initial ]]; then
		[[ "${commands}" != *'systemctl stop rallar-api-v1.service'* ]]
		assert_before 'systemctl show -p ActiveState --value rallar-api-v1.service' 'postgres-sql create-role'
	else
		assert_before 'systemctl stop rallar-api-v1.service' 'runuser -u rallar -- bunx prisma migrate deploy'
	fi
	assert_before 'systemd-run ' 'runuser -u rallar -- bunx prisma migrate deploy'
	[[ ! -e "${unused_build}" && -e "${used_build}" ]]
	assert_every ' ci' "^(runuser -u rallar -- )?npm --prefix ${build_folder} ci$"
	assert_every 'migrated in' "^migrated in ${build_folder}/apps/api-v1$"
	for service in rallar-api-v1 rallar-api-v1-2 rallar-api-v1-3; do
		grep -Eq "^WorkingDirectory=${build_folder}/apps/api-v1$" "/etc/systemd/system/${service}.service"
	done
	if [[ "${TEST_SCENARIO}" == deploy-success ]]; then
		[[ "$(grep -c 'stopped in' <<<"${commands}")" == 3 ]]
		assert_every 'stopped in' 'stopped in /fixture/checkout/apps/api-v1$'
		[[ ! -e /etc/systemd/system/rallar-black-box-control.service ]]
	fi
	if [[ "${TEST_SCENARIO}" != deploy-initial ]]; then
		assert_before 'systemd-run ' 'systemctl stop rallar-api-v1.service'
	fi
	[[ "$(stat -c '%a %U %G' /etc/rallar/replica-link-ca/ca.key)" == '600 root root' ]]
	[[ "$(stat -c '%a %U %G' /etc/rallar-replica-link/link.key)" == '640 root rallar' ]]
	if grep -q 'PRIVATE KEY' /fixture/output.log; then
		echo 'A private key reached the output.' >&2
		exit 1
	fi
	if [[ "${TEST_SCENARIO}" == deploy-success || "${TEST_SCENARIO}" == deploy-initial ]]; then
		grep -Fq 'ConditionPathExists=!/etc/rallar/api-v1.store-failure' /etc/systemd/system/rallar-api-v1.service
		assert_before 'runuser -u rallar -- bunx prisma migrate deploy' 'systemctl enable --now rallar-api-v1.service'
		assert_before 'systemctl enable --now rallar-api-v1.service' 'curl -fsS http://127.0.0.1:8080/api/config'
	else
		assert_before 'runuser -u rallar -- bunx prisma migrate deploy' 'systemctl enable --now rallar-api-v1.service'
		assert_before 'systemctl enable --now rallar-api-v1.service' 'curl -fsS --max-time 2 http://127.0.0.1:8080/api/config'
		assert_before 'curl -fsS --max-time 2 http://127.0.0.1:8080/api/config' 'jq -n'
		[[ -s /fixture/readiness.json ]]
	fi
	[[ ! -e /etc/rallar/api-v1.store-failure ]]
	grep -Fq '"state":"not-configured"' /var/lib/rallar-database-backup/status.json
	[[ "${commands}" != *'postgresql@16-main.service'* && ! -e /etc/systemd/system/rallar-database-backup.service ]]
	;;
deploy-database-backup | rollout-database-backup)
	assert_before 'systemctl stop rallar-api-v1.service' 'systemctl restart postgresql@16-main.service'
	assert_before 'systemctl restart postgresql@16-main.service' 'runuser -u rallar -- bunx prisma migrate deploy'
	assert_before 'runuser -u rallar -- bunx prisma migrate deploy' 'systemctl enable --now rallar-api-v1.service'
	grep -Fqx 'archive_mode = on' /etc/postgresql/16/main/conf.d/rallar-database-backup.conf
	[[ "$(stat -c '%a %U %G' /etc/pgbackrest/pgbackrest.conf)" == '640 root postgres' ]]
	if grep -q never-print /fixture/output.log; then
		echo 'A backup secret reached the output.' >&2
		exit 1
	fi
	;;
rollout-database-backup-two-clusters)
	grep -Fq 'Expected exactly one PostgreSQL cluster on this server.' /fixture/output.log
	[[ "${commands}" != *'systemctl stop rallar-api-v1.service'* && "${commands}" != *'prisma migrate deploy'* ]]
	;;
rollout-database-backup-refused)
	grep -Fq 'The database backup settings need RALLAR_BACKUP_ENCRYPTION_KEY.' /fixture/output.log
	[[ "${commands}" != *'systemctl stop rallar-api-v1.service'* && "${commands}" != *'prisma migrate deploy'* ]]
	;;
deploy-stop-api-fail | deploy-still-active)
	[[ "${commands}" != *'prisma migrate deploy'* && "${commands}" != *'systemctl enable --now rallar-api-v1.service'* ]]
	[[ "${commands}" != *'curl -fsS http://127.0.0.1:8080/api/config'* ]]
	;;
deploy-configuration-refused)
	[[ "${commands}" != *'systemctl stop'* && "${commands}" != *'systemctl daemon-reload'* && "${commands}" != *'prisma migrate deploy'* ]]
	grep -Fqx 'WorkingDirectory=/fixture/checkout/apps/api-v1' /etc/systemd/system/rallar-api-v1.service
	;;
deploy-control-success)
	[[ "${commands}" != *'runuser -u postgres'* && "${commands}" != *'prisma migrate deploy'* ]]
	[[ "${commands}" != *'apt install -y postgresql'* ]]
	[[ "${commands}" != *'systemctl enable --now postgresql.service'* ]]
	grep -Eq '^ExecStart=.*/usr/local/bin/bun run src/main\.ts$' /etc/systemd/system/rallar-black-box-control.service
	grep -Fq 'worker:headless' /etc/systemd/system/rallar-black-box-headless-worker.service
	grep -Eq "^WorkingDirectory=${build_folder}$" /etc/systemd/system/rallar-black-box-headless-worker.service
	assert_every ' ci' "^(runuser -u rallar -- )?npm --prefix ${build_folder} ci$"
	[[ ! -e /etc/systemd/system/rallar-api-v1.service ]]
	assert_before 'systemctl enable --now rallar-black-box-control.service' 'curl -fsS -H x-forwarded-proto: https http://127.0.0.1:5180/health'
	;;
deploy-games-success)
	[[ "$(grep -c 'postgres-sql create-role' /fixture/commands.log || true)" == 2 ]]
	assert_before 'systemd-run ' 'postgres-sql create-role'
	assert_every 'migrated in' "^migrated in ${build_folder}/apps/api-v1$"
	grep -Fq 'Environment=RALLAR_REPLICA_LINK_LISTEN_PORT=8191' /etc/systemd/system/rallar-ar-eye-hunter-server-v1.service
	[[ "$(grep -c 'runuser -u rallar -- bunx prisma migrate deploy' /fixture/commands.log || true)" == 2 ]]
	grep -Fq 'ExecStart=/usr/local/bin/bun run src/main.ts' /etc/systemd/system/rallar-relic-hunter-server-v1.service
	grep -Fq 'ExecStart=/usr/local/bin/bun run src/main.ts' /etc/systemd/system/rallar-ar-eye-hunter-server-v1.service
	grep -Fq 'ConditionPathExists=!/etc/rallar/relic-hunter-server-v1.store-failure' /etc/systemd/system/rallar-relic-hunter-server-v1.service
	grep -Fq 'ConditionPathExists=!/etc/rallar/ar-eye-hunter-server-v1.store-failure' /etc/systemd/system/rallar-ar-eye-hunter-server-v1.service
	grep -Fq 'DATABASE_URL=postgres://relic_hunter_v1:' /etc/rallar/relic-hunter-server-v1.env
	grep -Fq 'DATABASE_URL=postgres://ar_eye_hunter_v1:' /etc/rallar/ar-eye-hunter-server-v1.env
	[[ ! -e /etc/systemd/system/rallar-api-v1.service ]]
	[[ ! -e /etc/systemd/system/rallar-black-box-control.service ]]
	assert_before 'systemctl enable --now rallar-relic-hunter-server-v1.service' 'curl -fsS http://127.0.0.1:8090/api/config'
	[[ ! -e /etc/rallar/relic-hunter-server-v1.store-failure ]]
	[[ ! -e /etc/rallar/ar-eye-hunter-server-v1.store-failure ]]
	;;
deploy-api-on-control-host)
	[[ "$(ls /etc/systemd/system)" == "${units_before}" ]]
	[[ -z "${commands}" && -e "${unused_build}" ]]
	grep -Fq 'Set RALLAR_CONTROLLER_ROLE=control' /fixture/output.log
	;;
deploy-migration-fail | rollout-migration-fail)
	[[ -e /etc/rallar/api-v1.store-failure ]]
	[[ "${commands}" != *'systemctl start rallar-api-v1.service'* && "${commands}" != *'systemctl enable --now rallar-api-v1.service'* ]]
	[[ ! -e /fixture/readiness.json ]]
	;;
rollout-public-*)
	[[ "$(cat "${RALLAR_API_ENV_FILE}")" == "${original_api_environment}" ]]
	[[ "$(cat "${RALLAR_CONTROL_ENV_FILE}")" == "${original_control_environment}" ]]
	[[ "$(cat "${RALLAR_BLACK_BOX_SPA_ENV_FILE}")" == "${original_spa_environment}" ]]
	[[ -z "${commands}" ]]
	grep -Fq 'public settings' /fixture/output.log
	[[ ! -e /fixture/readiness.json ]]
	;;
deploy-secret-directory | rollout-secret-directory | rollout-secret-syntax | rollout-configuration-refused | rollout-invitation-code-refused | rollout-install-fail)
	if [[ "${TEST_SCENARIO}" == rollout-* ]]; then
		grep -Fqx 'WorkingDirectory=/fixture/checkout/apps/api-v1' /etc/systemd/system/rallar-api-v1.service
	fi
	[[ "$(cat /etc/rallar/api-v1.env)" == "${original_api_environment}" ]]
	[[ "$(cat /etc/rallar/control-server.env)" == "${original_control_environment}" ]]
	[[ "${commands}" != *'systemctl stop rallar-api-v1.service'* && "${commands}" != *'prisma migrate deploy'* ]]
	[[ ! -e /fixture/readiness.json ]]
	;;
esac
echo "${TEST_SCENARIO}=passed"
