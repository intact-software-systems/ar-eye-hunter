#!/usr/bin/env bash
set -uo pipefail

# One check of this host, for Monit: exit 0 is good, exit 1 is a fault and the last line says what was seen.
# Usage: rallar-alert-check.sh <check name> <kind> [arguments]
# Installed by rallar-alerts.sh beside the settings it reads. It only reads: every query is a plain select.

source "$(dirname -- "${BASH_SOURCE[0]}")/settings.sh"

# psql warns on its output when the postgres user cannot enter the folder it was started in.
cd /

CHECK_NAME="$1"
CHECK_KIND="$2"
shift 2

fail_check() {
	echo "$1"
	exit 1
}

# What cannot be measured now stays as it was: still a fault when it was one, and never a new one.
keep_check_state() {
	[[ ! -e "${RALLAR_ALERTS_STATE_DIR}/open/${CHECK_NAME}" ]] || fail_check "Not measured: $1"
	echo "Not measured: $1"
	exit 0
}

read_postgres() {
	local database="$1" query="$2"
	PGCONNECT_TIMEOUT=4 PGOPTIONS='-c statement_timeout=4s -c default_transaction_read_only=on' timeout 8 \
		runuser -u postgres -- psql --no-psqlrc --quiet -At -v ON_ERROR_STOP=1 \
		-h "${RALLAR_ALERTS_POSTGRES_SOCKET_DIR}" -p "${RALLAR_ALERTS_POSTGRES_PORT}" -d "${database}" -c "${query}" 2>&1
}

# PostgreSQL has its own alert, so what fails only because of it sends no second message.
keep_state_without_postgres() {
	[[ "${RALLAR_ALERTS_HAS_POSTGRES}" == 0 ]] || read_postgres postgres 'select 1' >/dev/null || keep_check_state 'PostgreSQL does not answer'
}

check_server() {
	local port="$1" path="$2" answer
	answer="$(curl --silent --show-error --fail --max-time 5 --output /dev/null \
		--header 'x-forwarded-proto: https' "http://127.0.0.1:${port}${path}" 2>&1)" && return 0
	keep_state_without_postgres
	fail_check "Port ${port}: ${answer}"
}

check_postgres() {
	local answer
	answer="$(read_postgres postgres 'select 1')" || fail_check "${answer:-No answer within 8 s}"
}

# Any HTTP answer will do: the servers behind Caddy have their own checks.
check_caddy() {
	local host="$1" answer
	answer="$(curl --silent --show-error --insecure --noproxy "${host}" --max-time 5 --output /dev/null \
		--resolve "${host}:${RALLAR_ALERTS_HTTPS_PORT}:127.0.0.1" "https://${host}:${RALLAR_ALERTS_HTTPS_PORT}/" 2>&1)" || fail_check "${answer}"
}

check_certificate() {
	local days="$1" host certificate expiry
	shift
	for host in "$@"; do
		certificate="$(timeout 5 openssl s_client -connect "127.0.0.1:${RALLAR_ALERTS_HTTPS_PORT}" -servername "${host}" </dev/null 2>/dev/null)"
		expiry="$(openssl x509 -noout -enddate <<<"${certificate}" 2>/dev/null)" || keep_check_state "Caddy shows no certificate for ${host}"
		openssl x509 -noout -checkend "$((days * 86400))" <<<"${certificate}" >/dev/null ||
			fail_check "The certificate of ${host} ends on ${expiry#notAfter=}"
	done
}

check_connections() {
	local percent="$1" answer
	answer="$(read_postgres postgres "select count(*) || ' ' || current_setting('max_connections') from pg_stat_activity where backend_type = 'client backend'")" ||
		keep_check_state "${answer}"
	((${answer% *} * 100 < ${answer#* } * percent)) || fail_check "${answer% *} of ${answer#* } database connections are in use"
}

# The oldest row a queue worker may take now, by the rule of p-sql-resource-inbox-reservation-repository.ts.
check_queue() {
	local seconds="$1" answer age type
	answer="$(read_postgres "${RALLAR_ALERTS_API_DATABASE}" "
		select floor(extract(epoch from (now() at time zone 'UTC') - coalesce(next_ts, created_ts)))::bigint || ' ' || ri_type_id
		from resource_inbox
		where ri_type_id in ('APP_INBOX', 'APP_OUTBOX', 'WS_OUTBOX')
		  and (ri_status = 'RETRY' or (ri_status = 'NEW' and start_ts is null))
		  and expire_ts > (now() at time zone 'UTC')
		order by coalesce(next_ts, created_ts) limit 1")" || keep_check_state "${answer}"
	[[ -n "${answer}" ]] || return 0
	read -r age type <<<"${answer}"
	((age < seconds)) || fail_check "A ${type} entry waits ${age} s for a server to take it"
}

case "${CHECK_KIND}" in
server) check_server "$@" ;;
postgres) check_postgres ;;
caddy) check_caddy "$@" ;;
certificate) check_certificate "$@" ;;
connections) check_connections "$@" ;;
queue) check_queue "$@" ;;
*) fail_check "Unknown kind of check: ${CHECK_KIND}" ;;
esac
