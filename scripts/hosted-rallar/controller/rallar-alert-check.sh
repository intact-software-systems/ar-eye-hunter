#!/usr/bin/env bash
set -uo pipefail

# One check of this host, for Monit: exit 0 is good, exit 1 is a fault and the last line says what was seen.
# Usage: rallar-alert-check.sh <check name> <kind> [arguments]
# Installed by rallar-alerts.sh beside the settings it reads. It only reads: every query is a plain select.

source "$(dirname -- "${BASH_SOURCE[0]}")/settings.sh"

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

# Prints only the answer; an error or a warning of PostgreSQL goes to the error output, which Monit reads too.
# With setpriv and not runuser, which writes two lines to the system log for every call.
read_postgres() {
	local database="$1" query="$2"
	PGCONNECT_TIMEOUT=4 PGOPTIONS='-c statement_timeout=4s -c default_transaction_read_only=on' timeout 6 \
		setpriv --reuid postgres --regid postgres --init-groups psql --no-psqlrc --quiet -At -v ON_ERROR_STOP=1 \
		-h "${RALLAR_ALERTS_POSTGRES_SOCKET_DIR}" -p "${RALLAR_ALERTS_POSTGRES_PORT}" -d "${database}" -c "${query}"
}

# PostgreSQL has its own alert, so what fails only because it does not answer sends no second message.
fail_unless_postgres_is_away() {
	if [[ "${RALLAR_ALERTS_HAS_POSTGRES}" == 1 ]] && ! read_postgres postgres 'select 1' &>/dev/null; then
		keep_check_state 'PostgreSQL does not answer'
	fi
	fail_check "$1"
}

check_server() {
	local port="$1" path="$2" answer
	answer="$(curl --silent --show-error --fail --max-time 5 --output /dev/null \
		--header 'x-forwarded-proto: https' "http://127.0.0.1:${port}${path}" 2>&1)" ||
		fail_unless_postgres_is_away "Port ${port}: ${answer}"
}

check_postgres() {
	read_postgres postgres 'select 1' >/dev/null || fail_check 'No answer to "select 1" within 6 s'
}

# The certificate of a host name from a finished TLS handshake. Caddy answers that itself, so it says nothing about the
# servers behind it: a request would wait for them.
read_certificate() {
	timeout 5 openssl s_client -connect "127.0.0.1:${RALLAR_ALERTS_HTTPS_PORT}" -servername "$1" </dev/null 2>/dev/null
}

check_caddy() {
	local host missing=''
	for host in "$@"; do
		read_certificate "${host}" >/dev/null || missing+=" ${host}"
	done
	[[ -z "${missing}" ]] || fail_check "No TLS answer for${missing}"
}

# A host name without a certificate is a fault of the check above.
check_certificate() {
	local days="$1" host certificate missing=''
	shift
	for host in "$@"; do
		certificate="$(read_certificate "${host}")" || {
			missing+=" ${host}"
			continue
		}
		openssl x509 -noout -checkend "$((days * 86400))" <<<"${certificate}" >/dev/null ||
			fail_check "The certificate of ${host} ends on $(openssl x509 -noout -enddate <<<"${certificate}" | cut -d= -f2)"
	done
	[[ -z "${missing}" ]] || keep_check_state "no certificate for${missing}"
}

check_connections() {
	local percent="$1" answer
	answer="$(read_postgres postgres "select count(*) || ' ' || current_setting('max_connections') from pg_stat_activity where backend_type = 'client backend'")" ||
		fail_unless_postgres_is_away 'The database connections could not be counted'
	((${answer% *} * 100 < ${answer#* } * percent)) || fail_check "${answer% *} of ${answer#* } database connections are in use"
}

# The newest entry that waits longer than a server may take, by the rule of p-sql-resource-inbox-reservation-repository.ts.
# Not the oldest: one entry that no server can take would then hide that all later ones wait too. Once the newest waits
# longer than the second limit, the queue moves again only when a server took a later entry of that kind.
check_queue() {
	local seconds="$1" recent_seconds="$2" servers="$3" servers_away answer age type is_moving
	answer="$(read_postgres "${RALLAR_ALERTS_API_DATABASE}" "
		select floor(extract(epoch from (now() at time zone 'UTC') - due))::bigint || ' ' || ri_type_id || ' ' ||
		  exists (select from resource_inbox taken where taken.ri_type_id = waiting.ri_type_id
		    and taken.ri_status in ('RESERVED', 'COMPLETED', 'FAILED', 'NON_RETRYABLE') and taken.start_ts > waiting.due)
		from (
		  select ri_type_id, coalesce(next_ts, created_ts) as due from resource_inbox
		  where ri_type_id in ('APP_INBOX', 'APP_OUTBOX', 'WS_OUTBOX')
		    and (ri_status = 'RETRY' or (ri_status = 'NEW' and start_ts is null))
		    and expire_ts > (now() at time zone 'UTC')
		    and coalesce(next_ts, created_ts) <= (now() at time zone 'UTC') - interval '${seconds} s'
		  order by due desc limit 1) waiting")" || fail_unless_postgres_is_away 'The queue could not be read'
	[[ -n "${answer}" ]] || return 0
	servers_away="$(find "${RALLAR_ALERTS_STATE_DIR}/open" -name 'api-server-*' | wc -l)"
	((servers_away < servers)) || keep_check_state 'no API server is left, which has its own alerts'
	read -r age type is_moving <<<"${answer}"
	((age >= recent_seconds)) || fail_check "An entry of ${type} waits ${age} s for a server to take it"
	[[ "${is_moving}" == true ]] || keep_check_state "the newest waiting ${type} entry is ${age} s old, and no later one was taken"
}

# The backups judge themselves. Only a minute job that stopped cannot say so; it may run for 5 minutes. A server without
# backups writes its state once in a rollout, so its age says nothing.
check_database_backup() {
	local file="${RALLAR_ALERTS_BACKUP_STATUS_FILE}" answer state is_recent checked_at seen
	[[ -e "${file}" ]] || fail_check 'Database backups are not configured'
	answer="$(jq -r '[.state, (now - (.checkedAt | fromdate) < 600), .checkedAt,
		"\(.problems | join(", ")). Newest copied change: \(.newestArchivedWal.archivedAt // "none")"] | join("\t")' "${file}" 2>/dev/null)" ||
		fail_check 'The state of the backups cannot be read'
	IFS=$'\t' read -r state is_recent checked_at seen <<<"${answer}"
	[[ "${state}" != not-configured ]] || fail_check 'Database backups are not configured'
	[[ "${is_recent}" == true ]] || fail_check "The state of the backups was last recorded at ${checked_at}"
	[[ "${state}" == healthy ]] || fail_unless_postgres_is_away "${seen}"
}

case "${CHECK_KIND}" in
server) check_server "$@" ;;
postgres) check_postgres ;;
caddy) check_caddy "$@" ;;
certificate) check_certificate "$@" ;;
connections) check_connections "$@" ;;
queue) check_queue "$@" ;;
database-backup) check_database_backup ;;
*) fail_check "Unknown kind of check: ${CHECK_KIND}" ;;
esac
