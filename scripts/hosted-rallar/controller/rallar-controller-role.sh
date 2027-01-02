#!/usr/bin/env bash

# Selects and validates the Hetzner controller role (api | control | games) and exports the
# role's service/host/port/store facts. Every role-aware script sources this file and calls
# apply_rallar_controller_role before touching systemd or Postgres. The role also owns the
# role-scoped Caddyfile: each server only reverse-proxies the hosts its role serves.

RALLAR_API_HOST_DEFAULT="api.rallar.intactss.com"
RALLAR_CONTROL_HOST_DEFAULT="control.rallar.intactss.com"
RALLAR_BLACKBOX_HOST_DEFAULT="blackbox.rallar.intactss.com"

RALLAR_API_PORT_DEFAULT="8080"
RALLAR_CONTROL_PORT_DEFAULT="5180"

# The api role runs three api-v1 replicas behind one shared Postgres store. Each replica
# binds a distinct loopback port; Caddy round-robins the public host across the replicas its active
# health check (the unauthenticated, store-free GET /api/config) finds up, and retries a
# request whose dial fails on the next replica, so a replica that is down or in its
# RestartSec loop costs neither HTTP requests nor WS upgrades.
# Multi-instance correctness (cross-instance WS fanout) relies on RALLAR_DB_PUBSUB=postgres; RTC signals between the
# replicas go over the replica links, not through the store.
RALLAR_API_REPLICA_PORTS_DEFAULT=(8080 8081 8082)
# Caddy reaches every Bun server over loopback, so they bind only loopback and nothing reaches them around Caddy.
RALLAR_LOOPBACK_SERVER_HOSTNAME="127.0.0.1"
RALLAR_API_REPLICA_SERVICES_DEFAULT=(rallar-api-v1.service rallar-api-v1-2.service rallar-api-v1-3.service)

# The longest time a fault may hold one api replica down: 18-fault-api-replica.sh stops it, and
# 20-fault-api-replica-in-window.sh refuses a manifest that asks for more before its run is created.
RALLAR_API_REPLICA_FAULT_MAX_HOLD_SECONDS=300

RALLAR_API_STORE_FAILURE_FILE_DEFAULT="/etc/rallar/api-v1.store-failure"

RALLAR_RELIC_HOST_DEFAULT="relic.rallar.intactss.com"
RALLAR_RELIC_PORT_DEFAULT="8090"
RALLAR_RELIC_DATABASE_NAME_DEFAULT="relic_hunter_v1"
RALLAR_RELIC_SERVICE_DEFAULT="rallar-relic-hunter-server-v1.service"
RALLAR_RELIC_ENV_FILE_DEFAULT="/etc/rallar/relic-hunter-server-v1.env"
RALLAR_RELIC_STORE_FAILURE_FILE_DEFAULT="/etc/rallar/relic-hunter-server-v1.store-failure"
RALLAR_RELIC_APP_DIR_DEFAULT="apps/relic-hunter-server-v1"

RALLAR_AR_EYE_HOST_DEFAULT="ar-eye.rallar.intactss.com"
RALLAR_AR_EYE_PORT_DEFAULT="8091"
RALLAR_AR_EYE_DATABASE_NAME_DEFAULT="ar_eye_hunter_v1"
RALLAR_AR_EYE_SERVICE_DEFAULT="rallar-ar-eye-hunter-server-v1.service"
RALLAR_AR_EYE_ENV_FILE_DEFAULT="/etc/rallar/ar-eye-hunter-server-v1.env"
RALLAR_AR_EYE_STORE_FAILURE_FILE_DEFAULT="/etc/rallar/ar-eye-hunter-server-v1.store-failure"
RALLAR_AR_EYE_APP_DIR_DEFAULT="apps/ar-eye-hunter-server-v1"

# Both addresses of each game page (scripts/public-apps/public-root.ts).
RALLAR_GAME_CORS_ORIGINS_DEFAULT="https://areye.rallar.app,https://relic.rallar.app,https://ar-eye-hunter.intact-software-systems.workers.dev,https://relic-hunters-v1.intact-software-systems.workers.dev"

# The api role's replica units, one per line: the units the role installs and every reader of their journals.
rallar_api_replica_services() {
	printf '%s\n' "${RALLAR_API_REPLICA_SERVICES[@]:-${RALLAR_API_REPLICA_SERVICES_DEFAULT[@]}}"
}

apply_rallar_controller_role() {
	local role="${RALLAR_CONTROLLER_ROLE:-api}"

	case "${role}" in
	api)
		RALLAR_ROLE_HAS_POSTGRES=1
		RALLAR_ROLE_WRITES_HEADLESS_WORKER=0
		RALLAR_ROLE_APP_SERVICES=()
		while IFS= read -r api_replica_service; do
			RALLAR_ROLE_APP_SERVICES+=("${api_replica_service}")
		done < <(rallar_api_replica_services)
		RALLAR_ROLE_HOST="${RALLAR_API_HOST:-${RALLAR_API_HOST_DEFAULT}}"
		RALLAR_ROLE_PORT="${RALLAR_API_PORT:-${RALLAR_API_PORT_DEFAULT}}"
		RALLAR_API_REPLICA_PORTS=("${RALLAR_API_REPLICA_PORTS[@]:-${RALLAR_API_REPLICA_PORTS_DEFAULT[@]}}")
		RALLAR_API_REPLICA_PORTS_UPSTREAMS=''
		for port in "${RALLAR_API_REPLICA_PORTS[@]}"; do
			RALLAR_API_REPLICA_PORTS_UPSTREAMS="${RALLAR_API_REPLICA_PORTS_UPSTREAMS:+${RALLAR_API_REPLICA_PORTS_UPSTREAMS} }${RALLAR_LOOPBACK_SERVER_HOSTNAME}:${port}"
		done
		;;
	control)
		RALLAR_ROLE_HAS_POSTGRES=0
		RALLAR_ROLE_WRITES_HEADLESS_WORKER=1
		RALLAR_ROLE_APP_SERVICES=(rallar-black-box-control.service)
		RALLAR_ROLE_HOST="${RALLAR_CONTROL_HOST:-${RALLAR_CONTROL_HOST_DEFAULT}}"
		RALLAR_ROLE_PORT="${RALLAR_CONTROL_PORT:-${RALLAR_CONTROL_PORT_DEFAULT}}"
		;;
	games)
		RALLAR_ROLE_HAS_POSTGRES=1
		RALLAR_ROLE_WRITES_HEADLESS_WORKER=0
		RALLAR_ROLE_APP_SERVICES=(rallar-relic-hunter-server-v1.service rallar-ar-eye-hunter-server-v1.service)
		RALLAR_ROLE_HOST="${RALLAR_RELIC_HOST:-${RALLAR_RELIC_HOST_DEFAULT}}"
		RALLAR_ROLE_PORT="${RALLAR_RELIC_PORT:-${RALLAR_RELIC_PORT_DEFAULT}}"
		;;
	*)
		echo "Invalid RALLAR_CONTROLLER_ROLE: '${role}'. Expected api, control, or games." >&2
		return 1
		;;
	esac

	RALLAR_CONTROLLER_ROLE="${role}"

	RALLAR_RELIC_HOST="${RALLAR_RELIC_HOST:-${RALLAR_RELIC_HOST_DEFAULT}}"
	RALLAR_RELIC_PORT="${RALLAR_RELIC_PORT:-${RALLAR_RELIC_PORT_DEFAULT}}"
	RALLAR_RELIC_DATABASE_ROLE="${RALLAR_RELIC_DATABASE_ROLE:-${RALLAR_RELIC_DATABASE_NAME_DEFAULT}}"
	RALLAR_RELIC_DATABASE_NAME="${RALLAR_RELIC_DATABASE_NAME:-${RALLAR_RELIC_DATABASE_NAME_DEFAULT}}"
	RALLAR_RELIC_SERVICE="${RALLAR_RELIC_SERVICE:-${RALLAR_RELIC_SERVICE_DEFAULT}}"
	RALLAR_RELIC_ENV_FILE="${RALLAR_RELIC_ENV_FILE:-${RALLAR_RELIC_ENV_FILE_DEFAULT}}"
	RALLAR_RELIC_STORE_FAILURE_FILE="${RALLAR_RELIC_STORE_FAILURE_FILE:-${RALLAR_RELIC_STORE_FAILURE_FILE_DEFAULT}}"
	RALLAR_RELIC_APP_DIR="${RALLAR_RELIC_APP_DIR:-${RALLAR_RELIC_APP_DIR_DEFAULT}}"
	RALLAR_RELIC_CORS_ORIGINS="${RALLAR_RELIC_CORS_ORIGINS:-${RALLAR_GAME_CORS_ORIGINS_DEFAULT}}"

	RALLAR_AR_EYE_HOST="${RALLAR_AR_EYE_HOST:-${RALLAR_AR_EYE_HOST_DEFAULT}}"
	RALLAR_AR_EYE_PORT="${RALLAR_AR_EYE_PORT:-${RALLAR_AR_EYE_PORT_DEFAULT}}"
	RALLAR_AR_EYE_DATABASE_ROLE="${RALLAR_AR_EYE_DATABASE_ROLE:-${RALLAR_AR_EYE_DATABASE_NAME_DEFAULT}}"
	RALLAR_AR_EYE_DATABASE_NAME="${RALLAR_AR_EYE_DATABASE_NAME:-${RALLAR_AR_EYE_DATABASE_NAME_DEFAULT}}"
	RALLAR_AR_EYE_SERVICE="${RALLAR_AR_EYE_SERVICE:-${RALLAR_AR_EYE_SERVICE_DEFAULT}}"
	RALLAR_AR_EYE_ENV_FILE="${RALLAR_AR_EYE_ENV_FILE:-${RALLAR_AR_EYE_ENV_FILE_DEFAULT}}"
	RALLAR_AR_EYE_STORE_FAILURE_FILE="${RALLAR_AR_EYE_STORE_FAILURE_FILE:-${RALLAR_AR_EYE_STORE_FAILURE_FILE_DEFAULT}}"
	RALLAR_AR_EYE_APP_DIR="${RALLAR_AR_EYE_APP_DIR:-${RALLAR_AR_EYE_APP_DIR_DEFAULT}}"
	RALLAR_AR_EYE_CORS_ORIGINS="${RALLAR_AR_EYE_CORS_ORIGINS:-${RALLAR_GAME_CORS_ORIGINS_DEFAULT}}"
}

# The store-failure fence for a DB-bearing service; empty for services without a Postgres store.
rallar_role_service_failure_file() {
	local api_replica_service
	while IFS= read -r api_replica_service; do
		if [[ "$1" == "${api_replica_service}" ]]; then
			printf '%s' "${RALLAR_API_STORE_FAILURE_FILE:-${RALLAR_API_STORE_FAILURE_FILE_DEFAULT}}"
			return 0
		fi
	done < <(rallar_api_replica_services)
	case "$1" in
	rallar-relic-hunter-server-v1.service) printf '%s' "${RALLAR_RELIC_STORE_FAILURE_FILE:-${RALLAR_RELIC_STORE_FAILURE_FILE_DEFAULT}}" ;;
	rallar-ar-eye-hunter-server-v1.service) printf '%s' "${RALLAR_AR_EYE_STORE_FAILURE_FILE:-${RALLAR_AR_EYE_STORE_FAILURE_FILE_DEFAULT}}" ;;
	*) return 1 ;;
	esac
}

rallar_controller_role_url_origin() {
	local url="${1:-}"
	local scheme rest host

	if [[ "${url}" != http://* && "${url}" != https://* ]]; then
		return 1
	fi
	scheme="${url%%://*}"
	rest="${url#*://}"
	host="${rest%%/*}"
	[[ -n "${scheme}" && -n "${host}" ]] || return 1
	printf '%s://%s' "${scheme}" "${host}"
}

# Sets RALLAR_BUILD_ID and RALLAR_BUILD_COMMITTED_AT_EPOCH_MS to the build a checkout states: its commit id and
# that commit's committer time in epoch milliseconds. The API replicas, the game servers, the control server and the
# SPA builds carry the same two values; a caller declares both local. Fails when the checkout's commit cannot be read.
read_rallar_checkout_build() {
	local checkout_dir="$1" committed_at_seconds
	RALLAR_BUILD_ID="$(git -C "${checkout_dir}" rev-parse HEAD)" || return 1
	committed_at_seconds="$(git -C "${checkout_dir}" show -s --format=%ct HEAD)" || return 1
	RALLAR_BUILD_COMMITTED_AT_EPOCH_MS=$((committed_at_seconds * 1000))
}

# Writes the units of the role's servers for the build in RALLAR_BUILD_DIR, to RALLAR_SYSTEMD_UNIT_DIR.
# Needs rallar-bun-runtime.sh, rallar-games-prod-profile.sh and rallar-replica-link.sh, which the caller loads.
write_rallar_role_units() {
	case "${RALLAR_CONTROLLER_ROLE}" in
	api)
		write_rallar_api_replica_units
		;;
	control)
		write_rallar_control_server_unit "${RALLAR_BUILD_DIR}" "${RALLAR_ROLLOUT_CONTROL_STATE_DIR:-/var/lib/rallar-black-box-control}"
		;;
	games)
		write_rallar_game_server_unit "${RALLAR_RELIC_SERVICE}" "${RALLAR_RELIC_APP_DIR}" "${RALLAR_RELIC_ENV_FILE}" \
			"${RALLAR_RELIC_STORE_FAILURE_FILE}" "${RALLAR_BUILD_DIR}" "${RALLAR_RELIC_PORT}" || return 1
		write_rallar_game_server_unit "${RALLAR_AR_EYE_SERVICE}" "${RALLAR_AR_EYE_APP_DIR}" "${RALLAR_AR_EYE_ENV_FILE}" \
			"${RALLAR_AR_EYE_STORE_FAILURE_FILE}" "${RALLAR_BUILD_DIR}" "${RALLAR_AR_EYE_PORT}"
		;;
	esac
}

# Lets the named servers of the role start as the build in RALLAR_BUILD_DIR, once their store is migrated: until the
# migration removes it, the store failure file keeps them stopped, also after a kill or a reboot. All units are written
# beside the live ones first and put in place by renames, so a full disk leaves every live unit whole.
install_rallar_role_units() {
	local unit_dir="${RALLAR_SYSTEMD_UNIT_DIR:-/etc/systemd/system}" service failure_file
	local new_unit_dir="${unit_dir}/.rallar-new-units"
	rm -rf -- "${new_unit_dir:?}" || return 1
	mkdir -- "${new_unit_dir}" || return 1
	(RALLAR_SYSTEMD_UNIT_DIR="${new_unit_dir}" && write_rallar_role_units) || return 1
	for service in "$@"; do
		if failure_file="$(rallar_role_service_failure_file "${service}")"; then
			echo "The store of the new build of ${service} is not migrated yet." >"${failure_file}.new" || return 1
			mv -f -- "${failure_file}.new" "${failure_file}" || return 1
		fi
		mv -f -- "${new_unit_dir}/${service}" "${unit_dir}/${service}" || return 1
	done
	rm -rf -- "${new_unit_dir:?}" || return 1
	if [[ "${RALLAR_CONTROLLER_ROLE}" == api ]]; then
		remove_stale_rallar_api_replica_units "${unit_dir}" || return 1
		remove_leftover_rallar_control_server_unit "${unit_dir}" || return 1
	fi
	systemctl daemon-reload
}

# Writes the api role's api-v1 replica systemd units.
# Every replica learns the replica count, so it enforces its share of each per-client limit the env file names.
# Each replica binds its own loopback port (from RALLAR_API_REPLICA_PORTS) and shares the one Postgres
# store in the env file, and each listens for its replica links on a loopback port of its own. Each states
# the build's commit and its commit time as its build on every clock answer. Bun's translated code of the build lies with
# its packages: git ignores it there, a kept build is still whole without it, and it goes when the build's folder goes.
# Needs rallar-replica-link.sh, which the caller loads: a workflow streams this file without the files beside it.
write_rallar_api_replica_units() {
	local api_replica_index=0 api_replica_port RALLAR_BUILD_ID RALLAR_BUILD_COMMITTED_AT_EPOCH_MS
	local unit_dir="${RALLAR_SYSTEMD_UNIT_DIR:-/etc/systemd/system}"
	read_rallar_checkout_build "${RALLAR_BUILD_DIR}" || return 1
	for api_replica_service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
		api_replica_port="${RALLAR_API_REPLICA_PORTS[${api_replica_index}]}"
		cat >"${unit_dir}/${api_replica_service}" <<EOF || return 1
[Unit]
Description=Rallar API-v1 controller replica ${api_replica_port}
After=network-online.target postgresql.service
Wants=network-online.target postgresql.service
ConditionPathExists=!${RALLAR_API_STORE_FAILURE_FILE}

[Service]
Type=simple
User=rallar
Group=rallar
WorkingDirectory=${RALLAR_BUILD_DIR}/apps/api-v1
EnvironmentFile=${RALLAR_API_ENV_FILE:-/etc/rallar/api-v1.env}
EnvironmentFile=-/etc/rallar/api-v1.secrets.env
Environment=RALLAR_HTTP_HOSTNAME=${RALLAR_LOOPBACK_SERVER_HOSTNAME}
Environment=RALLAR_API_REPLICA_COUNT=${#RALLAR_ROLE_APP_SERVICES[@]}
Environment=RALLAR_BUILD_ID=${RALLAR_BUILD_ID}
Environment=RALLAR_BUILD_COMMITTED_AT_EPOCH_MS=${RALLAR_BUILD_COMMITTED_AT_EPOCH_MS}
$(print_rallar_replica_link_environment "${api_replica_port}")
ExecStart=/usr/bin/env PORT=${api_replica_port} /usr/local/bin/bun run src/main.ts
SyslogIdentifier=${api_replica_service%.service}
Restart=always
RestartSec=5
$(print_rallar_bun_service_hardening "${RALLAR_BUILD_DIR}/node_modules/.cache/bun-transpiler")

[Install]
WantedBy=multi-user.target
EOF
		api_replica_index=$((api_replica_index + 1))
	done
}

# Disables, stops and deletes every api-v1 replica unit the current list no longer names. A
# rollback or a shorter list otherwise leaves a Restart=always replica on another build,
# still claiming AppInbox work from the shared store.
remove_stale_rallar_api_replica_units() {
	local unit_dir="$1" unit_path unit_name listed_service is_listed
	for unit_path in "${unit_dir}"/rallar-api-v1*.service; do
		[[ -f "${unit_path}" ]] || continue
		unit_name="${unit_path##*/}"
		is_listed=0
		for listed_service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
			if [[ "${unit_name}" == "${listed_service}" ]]; then
				is_listed=1
			fi
		done
		if [[ "${is_listed}" == "0" ]]; then
			systemctl disable --now "${unit_name}"
			rm -f "${unit_path}"
		fi
	done
}

# Disables, stops and deletes the control server's unit on an API host, which ran that server before the control role had
# a host of its own; its Restart=always otherwise keeps starting a server nobody uses. Only the unit goes: the api role
# still reads /etc/rallar/control-server.env and keeps its deployment-readiness stamp in /var/lib/rallar-black-box-control.
remove_leftover_rallar_control_server_unit() {
	local unit_dir="$1" unit_name="rallar-black-box-control.service"
	[[ -f "${unit_dir}/${unit_name}" ]] || return 0
	systemctl disable --now "${unit_name}"
	rm -f "${unit_dir}/${unit_name}"
}

# The reverse_proxy lines for a server with per-client limits: Caddy alone states the caller's address, from the
# connection. Right while callers connect to Caddy directly, with no other proxy in front.
print_rallar_caller_address_headers() {
	cat <<'EOF'
		header_up X-Real-IP {remote_host}
		header_up -Cf-Connecting-Ip
		header_up -Forwarded
EOF
}

# Writes the role's Caddyfile: each server only serves the hosts its role owns.
# The api host compresses only the answers to the client and group session heartbeats, which it finds by {uri}: the
# request target as Caddy forwards it, with encoded slashes still encoded and the query included. So the expression needs
# its ^ and excludes ?, or a query could make another answer match. An answer to any other request is compressed only
# once it is added here, and one that gives access must not be: its compressed size can reveal the credential (BREACH).
write_rallar_role_caddyfile() {
	local caddyfile caddy_dir tmp_file spa_origin
	caddyfile="${RALLAR_CADDYFILE:-/etc/caddy/Caddyfile}"
	caddy_dir="${caddyfile%/*}"
	if [[ "${caddy_dir}" == "${caddyfile}" ]]; then
		caddy_dir="."
	fi
	spa_origin="$(rallar_controller_role_url_origin "${RALLAR_BLACK_BOX_SPA_URL:-https://${RALLAR_BLACKBOX_HOST_DEFAULT}}" || printf 'https://%s' "${RALLAR_BLACKBOX_HOST_DEFAULT}")"
	tmp_file="$(mktemp)"

	{
		if [[ -n "${RALLAR_ACME_EMAIL:-}" ]]; then
			printf '{\n\temail %s\n}\n\n' "${RALLAR_ACME_EMAIL}"
		fi
		case "${RALLAR_CONTROLLER_ROLE}" in
		api)
			cat <<EOF
${RALLAR_API_HOST:-${RALLAR_API_HOST_DEFAULT}} {
	@heartbeats {
		method POST
		vars_regexp {uri} ^/api/state/apps/[^/?]+/workspaces/[^/?]+/(groups/[^/?]+|clients/[^/?]+/instances/[^/?]+)/sessions/[^/?]+/heartbeat/requests/[^/?]+$
	}
	encode @heartbeats zstd gzip
	reverse_proxy ${RALLAR_API_REPLICA_PORTS_UPSTREAMS} {
		lb_policy round_robin
		lb_try_duration 5s
		health_uri /api/config
		health_interval 1s
$(print_rallar_caller_address_headers)
	}
}

${RALLAR_BLACKBOX_HOST:-${RALLAR_BLACKBOX_HOST_DEFAULT}} {
	root * /var/www/rallar-black-box
	try_files {path} {path}/index.html /index.html
	file_server
}
EOF
			;;
		control)
			cat <<EOF
${RALLAR_CONTROL_HOST:-${RALLAR_CONTROL_HOST_DEFAULT}} {
	reverse_proxy ${RALLAR_LOOPBACK_SERVER_HOSTNAME}:${RALLAR_CONTROL_PORT:-${RALLAR_CONTROL_PORT_DEFAULT}}
	handle_errors {
		header Access-Control-Allow-Origin "${spa_origin}"
		header Access-Control-Allow-Methods "GET,POST,DELETE,OPTIONS"
		header Access-Control-Allow-Headers "Content-Type,Authorization,X-Rallar-Run-Token"
		header Vary "Origin"
		respond "Rallar Black Box control upstream unavailable" 502
	}
}
EOF
			;;
		games)
			cat <<EOF
${RALLAR_RELIC_HOST} {
	reverse_proxy ${RALLAR_LOOPBACK_SERVER_HOSTNAME}:${RALLAR_RELIC_PORT} {
$(print_rallar_caller_address_headers)
	}
}

${RALLAR_AR_EYE_HOST} {
	reverse_proxy ${RALLAR_LOOPBACK_SERVER_HOSTNAME}:${RALLAR_AR_EYE_PORT} {
$(print_rallar_caller_address_headers)
	}
}
EOF
			;;
		esac
	} >"${tmp_file}"

	if ! caddy fmt --overwrite "${tmp_file}"; then
		rm -f "${tmp_file}"
		return 1
	fi
	if ! caddy validate --config "${tmp_file}" --adapter caddyfile; then
		rm -f "${tmp_file}"
		return 1
	fi

	install -d -m 0755 "${caddy_dir}"
	install -m 0644 "${tmp_file}" "${caddyfile}"
	rm -f "${tmp_file}"
}

# Whether a name is an api-v1 replica unit: the first replica, or one numbered after it.
is_rallar_api_replica_unit() {
	[[ "$1" =~ ^rallar-api-v1(-[0-9]+)?\.service$ ]]
}

# Prints the loopback port of one of the api role's replica units: the one at the unit's position, as
# write_rallar_api_replica_units pairs them; nothing when none is configured there. Fails for a unit the role does not list.
print_rallar_api_replica_port() {
	local replica_index
	for replica_index in "${!RALLAR_ROLE_APP_SERVICES[@]}"; do
		if [[ "${RALLAR_ROLE_APP_SERVICES[${replica_index}]}" == "$1" ]]; then
			printf '%s' "${RALLAR_API_REPLICA_PORTS[${replica_index}]:-}"
			return 0
		fi
	done
	return 1
}

# The app directory each of the role's services runs, once each.
rallar_role_app_dirs() {
	local service
	for service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
		case "${service}" in
		rallar-api-v1.service | rallar-api-v1-*.service) echo apps/api-v1 ;;
		rallar-black-box-control.service) echo apps/rallar-black-box-control-server ;;
		"${RALLAR_RELIC_SERVICE}") echo "${RALLAR_RELIC_APP_DIR}" ;;
		"${RALLAR_AR_EYE_SERVICE}") echo "${RALLAR_AR_EYE_APP_DIR}" ;;
		*)
			echo "No app directory is known for ${service}." >&2
			return 1
			;;
		esac
	done | sort -u
}

# Not date +%s%3N: the date of Ubuntu 26.04 prints the milliseconds without their leading zeros. EPOCHREALTIME always
# has six digits after the separator, which is the locale's.
epoch_ms_now() {
	local epoch_us="${EPOCHREALTIME//[!0-9]/}"
	echo "${epoch_us%???}"
}

# Polls a URL until it answers: the given number of tries, one second apart. Arguments after the URL go to curl.
wait_for_url_attempts() {
	local attempts="$1"
	local label="$2"
	local url="$3"
	shift 3
	local delay_seconds=1

	echo "Waiting for ${label}: ${url}"
	for _ in $(seq 1 "${attempts}"); do
		if curl -fsS "$@" "${url}" >/dev/null; then
			echo "  ok"
			return 0
		fi
		sleep "${delay_seconds}"
	done

	echo "Timed out waiting for ${label}." >&2
	return 1
}

# The start and rollout scripts' wait for a service they have just started: 30 s, and 2 s for one try, because a server
# may accept and never answer. In a rollout the players wait with it, so it asks ten times a second. Only the error of
# the last try is printed. Arguments after the URL go to curl.
wait_for_url() {
	local label="$1" url="$2" error=''
	local end_seconds=$((SECONDS + 30))
	shift 2

	echo "Waiting for ${label}: ${url}"
	while ((SECONDS < end_seconds)); do
		if error="$(curl -fsS --max-time 2 "$@" "${url}" 2>&1 >/dev/null)"; then
			echo "  ok"
			return 0
		fi
		sleep 0.1
	done

	echo "${error}" >&2
	echo "Timed out waiting for ${label}." >&2
	return 1
}

run_rallar_controller_role_self_test() {
	case "${RALLAR_CONTROLLER_ROLE_SELF_TEST:-}" in
	resolve)
		apply_rallar_controller_role
		printf 'role=%s\nhasPostgres=%s\nwritesHeadlessWorker=%s\nhost=%s\nport=%s\nservices=%s\n' \
			"${RALLAR_CONTROLLER_ROLE}" "${RALLAR_ROLE_HAS_POSTGRES}" "${RALLAR_ROLE_WRITES_HEADLESS_WORKER}" \
			"${RALLAR_ROLE_HOST}" "${RALLAR_ROLE_PORT}" "$(printf '%s ' "${RALLAR_ROLE_APP_SERVICES[@]}")"
		;;
	*)
		echo "Unknown RALLAR_CONTROLLER_ROLE_SELF_TEST: ${RALLAR_CONTROLLER_ROLE_SELF_TEST:-}" >&2
		return 2
		;;
	esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" && "${RALLAR_CONTROLLER_ROLE_SELF_TEST:-0}" != "0" ]]; then
	set -Eeuo pipefail
	run_rallar_controller_role_self_test
fi
