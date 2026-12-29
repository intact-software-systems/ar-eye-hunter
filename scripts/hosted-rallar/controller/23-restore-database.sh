#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-controller-lock.sh"
source "${SCRIPT_DIR}/rallar-api-prod-profile.sh"
source "${SCRIPT_DIR}/database-backup/configure-database-backup.sh"

usage() {
	cat <<EOF_USAGE
Usage: 23-restore-database.sh [--to-time <UTC time>] [--backup <label>] [--replace-existing-database] [--drill]

Restores this role's PostgreSQL server from its backups, with the settings in ${RALLAR_DATABASE_BACKUP_ENV_FILE}.
Without options it restores the newest state onto a server without a database.

  --to-time '2026-12-29 14:05:00'  Stop at this UTC time instead, to undo a mistake made after it.
  --backup 20261229-030001F        Start from this backup, when the newest one is damaged.
  --replace-existing-database      This server has a database. It is kept beside the restored one.
  --drill                          Practise on another machine: nothing is copied from it to the backups.

The API or game servers stay stopped. docs/database-backup-runbook.md says what comes next.
EOF_USAGE
}

refuse_arguments() {
	echo "$1" >&2
	usage >&2
	exit 2
}

to_time='' backup='' is_replacing=0 is_drill=0
while [[ $# -gt 0 ]]; do
	case "$1" in
	--to-time)
		to_time="$(date -u -d "${2:?--to-time requires a UTC time} UTC" '+%Y-%m-%d %H:%M:%S+00' 2>/dev/null)" ||
			refuse_arguments "--to-time must be a UTC time such as '2026-12-29 14:05:00'."
		shift 2
		;;
	--backup)
		backup="${2:-}"
		[[ "${backup}" =~ ^[0-9]{8}-[0-9]{6}F$ ]] || refuse_arguments "--backup must be a label such as 20261229-030001F."
		shift 2
		;;
	--replace-existing-database)
		is_replacing=1
		shift
		;;
	--drill)
		is_drill=1
		shift
		;;
	-h | --help)
		usage
		exit 0
		;;
	*) refuse_arguments "Unknown option: $1" ;;
	esac
done

if [[ "$(id -u)" != "0" ]]; then
	echo "Run this script as root." >&2
	exit 1
fi

run_as_postgres() {
	(cd / && runuser -u postgres -- "$@")
}

query_postgres() {
	run_as_postgres psql --no-psqlrc -Atq -v ON_ERROR_STOP=1 -d postgres -c "$1"
}

# A server that does not answer may hold a database as well.
has_existing_database() {
	local count
	count="$(query_postgres "SELECT count(*) FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres'")" || return 0
	[[ "${count}" != 0 ]]
}

# PostgreSQL answers before it has read all WAL files; the restore is done when it leaves recovery. Sets last_change.
start_and_wait_for_end_of_recovery() {
	local answer
	last_change='the backup itself'
	systemctl start "${postgres_service}" || true
	while systemctl is-active --quiet "${postgres_service}"; do
		if answer="$(query_postgres "SELECT pg_is_in_recovery(), to_char(pg_last_xact_replay_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')" 2>/dev/null)"; then
			[[ -z "${answer#*|}" ]] || last_change="${answer#*|}"
			[[ "${answer%%|*}" == t ]] || return 0
		fi
		sleep 1
	done
	echo "PostgreSQL stopped while it read the WAL files. It had read the changes up to (UTC): ${last_change}" >&2
	tail -n 15 "/var/log/postgresql/postgresql-${postgres_cluster/\//-}.log" >&2
	return 1
}

# A failed command in a subshell runs the trap there and again out here, so only the script itself puts anything back.
put_previous_database_back() {
	[[ "${BASH_SUBSHELL}" == 0 && -d "${previous_dir}" ]] || return 0
	trap - ERR
	echo "The restore failed. Putting back what was here before; the servers stay stopped." >&2
	systemctl stop "${postgres_service}" || true
	rm -rf -- "${data_dir:?}"
	mv -- "${previous_dir}" "${data_dir}"
	systemctl start "${postgres_service}" || true
	local timer
	for timer in "${RALLAR_DATABASE_BACKUP_TIMERS[@]}"; do
		! systemctl is-enabled --quiet "${timer}" 2>/dev/null || systemctl start "${timer}" || true
	done
}

apply_rallar_controller_role
[[ "${RALLAR_ROLE_HAS_POSTGRES}" == 1 ]] || {
	echo "The role ${RALLAR_CONTROLLER_ROLE} has no database." >&2
	exit 1
}
is_rallar_database_backup_configured || {
	echo "Missing ${RALLAR_DATABASE_BACKUP_ENV_FILE}. Put the kept copy of the database backup settings there first." >&2
	exit 1
}
rallar_lock_controller
started_at="$(date +%s)"

install_rallar_api_postgres_server
prepare_rallar_database_backup
postgres_cluster="$(read_rallar_postgres_cluster)"
postgres_service="$(read_rallar_postgres_service)"
data_dir="$(read_rallar_postgres_data_dir)"
stanza="$(rallar_database_backup_stanza)"

if [[ "${is_replacing}" == 0 ]] && has_existing_database; then
	echo "This server has a database, or its PostgreSQL does not answer. Add --replace-existing-database to restore over it." >&2
	exit 1
fi
write_rallar_pgbackrest_configuration

echo "==> Stopping the servers and the backups"
for service in "${RALLAR_ROLE_APP_SERVICES[@]}" "${RALLAR_DATABASE_BACKUP_TIMERS[@]}"; do
	[[ "$(systemctl show -p LoadState --value "${service}")" == not-found ]] || systemctl stop "${service}"
done
systemctl stop "${postgres_service}"

previous_dir="${data_dir}.before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
mv -- "${data_dir}" "${previous_dir}"
trap put_previous_database_back ERR
install -d -m 0700 -o postgres -g postgres "${data_dir}"

echo "==> Restoring ${stanza}${to_time:+ to ${to_time}}"
# PostgreSQL takes a failed restore command for the end of the WAL and opens the database there, except after a status
# above 125. pgBackRest answers 1 for a WAL file that is not in the storage; anything else is no end but a failure.
restore_command="pgbackrest --stanza=${stanza} archive-get %f \"%p\" || { [ \$? = 1 ] && exit 1; exit 126; }"
restore_options=(--stanza="${stanza}" --process-max="$(nproc)" --log-level-console=info
	--recovery-option=restore_command="${restore_command}")
if [[ -n "${to_time}" ]]; then
	restore_options+=(--type=time --target="${to_time}" --target-action=promote)
fi
# The setting is restored into the database's own configuration, where no later rollout undoes it by accident.
if [[ "${is_drill}" == 1 ]]; then
	restore_options+=(--archive-mode=off)
fi
if [[ -n "${backup}" ]]; then
	restore_options+=(--set="${backup}")
fi
run_as_postgres pgbackrest "${restore_options[@]}" restore

# The restored database begins a new timeline, and its history file is copied only when archiving is on by then. Without
# that file a second restore would follow the old timeline.
[[ "${is_drill}" == 1 ]] || write_rallar_postgres_archiving_settings
echo "==> Reading the WAL files"
start_and_wait_for_end_of_recovery
trap - ERR

if [[ "${is_drill}" == 1 ]]; then
	echo "Drill: this server does not copy its database."
else
	apply_rallar_database_backup
fi

echo
echo "Restored in $(($(date +%s) - started_at)) s. The last change in the database is of (UTC): ${last_change}"
echo "What this server had before is in ${previous_dir}; remove it when the restored database is right."
echo "The servers are stopped. Next: 02-deploy-controller.sh on a new machine, 08-rollout-controller.sh on one that had them."
