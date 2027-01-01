#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-controller-lock.sh"
source "${SCRIPT_DIR}/rallar-api-prod-profile.sh"
source "${SCRIPT_DIR}/database-backup/configure-database-backup.sh"
source "${SCRIPT_DIR}/database-backup/read-backup-storage.sh"

usage() {
	cat <<EOF_USAGE
Usage: 23-restore-database.sh [--to-time <UTC time>] [--backup <label>] [--timeline <number>]
                              [--replace-existing-database] [--old-server-is-off] [--drill]

Restores the PostgreSQL server of RALLAR_CONTROLLER_ROLE from its backups, with the settings in
${RALLAR_DATABASE_BACKUP_ENV_FILE}. Without options it restores the newest state onto a server without a database.

  --to-time '2026-12-29 14:05:00'  Stop at this UTC time instead, to undo a mistake made after it.
  --backup 20261229-030001F        Start from this backup, when the newest one is damaged.
  --timeline 1                     Follow this history of the database instead of the one in use at that time.
  --replace-existing-database      This server has a database. It is kept beside the restored one.
  --old-server-is-off              You have checked that no other server copies into these backups any more.
  --drill                          Practise on another machine: nothing is copied from it to the backups.

The API or game servers stay stopped. docs/database-backup-runbook.md says what comes next.
EOF_USAGE
}

refuse_arguments() {
	echo "$1" >&2
	usage >&2
	exit 2
}

to_time='' backup='' timeline='' is_replacing=0 is_old_server_off=0 is_drill=0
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
	--timeline)
		timeline="${2:-}"
		[[ "${timeline}" =~ ^[1-9][0-9]*$ ]] || refuse_arguments "--timeline must be a number such as 1."
		shift 2
		;;
	--old-server-is-off)
		is_old_server_off=1
		shift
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

# systemd refuses a sixth start within ten seconds, and a damaged database has often just been started in vain. The options
# go to systemctl start.
start_postgres() {
	systemctl reset-failed "${postgres_service}" 2>/dev/null || true
	systemctl start "$@" "${postgres_service}"
}

# While PostgreSQL is still starting, systemd ends every process of it by itself. PostgreSQL then waits for its clients, may
# start its background writer again, and never tells that one to end, so systemctl stop would wait for an hour. A fast stop
# through PostgreSQL ends them in order. It fails when PostgreSQL does not run.
stop_postgres() {
	pg_ctlcluster --skip-systemctl-redirect -m fast "${postgres_cluster%/*}" "${postgres_cluster#*/}" stop >/dev/null 2>&1 || true
	systemctl stop "${postgres_service}"
}

# systemctl start would wait without end when PostgreSQL stops before systemd has read its process id. The service is then
# activating without a process that starts it.
is_postgres_starting_or_running() {
	local state
	state="$(systemctl show -p ActiveState,ControlPID,Job "${postgres_service}")"
	case "${state}" in
	# Ctrl-C reaches systemctl as well, and then there is no answer.
	'' | *ActiveState=active*) ;;
	*ActiveState=activating*) [[ "${state}" != *ControlPID=0* ]] ;;
	*) [[ "${state}" == *Job=[1-9]* ]] ;;
	esac
}

# PostgreSQL reads many WAL files between two answers, so after a failure only the files say what was read last.
read_last_change_of_wal_files() {
	local file change
	while read -r file; do
		change="$(TZ=UTC "/usr/lib/postgresql/${postgres_cluster%/*}/bin/pg_waldump" --rmgr=Transaction "${file}" 2>/dev/null |
			sed -nE 's/.* (COMMIT|ABORT) ([0-9-]+ [0-9:]+)\..*/\2/p' | tail -n 1)" || true
		[[ -z "${change}" ]] || break
	done < <(find "${data_dir}/pg_wal" -maxdepth 1 -regextype egrep -regex '.*/[0-9A-F]{24}' | sort -r)
	printf '%s' "${change:-${last_change}}"
}

# PostgreSQL ends its recovery in steps: it removes recovery.signal, writes the history file of a new timeline, and is in
# that timeline once it has stored a checkpoint there. Stopped before that, it goes on in the old timeline at its next
# start, although the storage may hold later changes of that one. The new timeline is one that the storage did not have.
has_begun_new_timeline() {
	local timeline
	timeline="$("/usr/lib/postgresql/${postgres_cluster%/*}/bin/pg_controldata" "${data_dir}" |
		sed -n "s/^Latest checkpoint's TimeLineID: *//p")"
	# Without an answer nothing is put back.
	[[ -n "${timeline}" ]] || return 0
	! grep -q "^$(printf '%08X' "${timeline}") " <<<"${timelines}"$'\n'"${own_timeline} "
}

# PostgreSQL answers before it has read all WAL files; the restore is done when it leaves recovery. Sets last_change.
# In its new timeline it copies its first files to the storage. What was here before must not come back after that: the
# storage would hold a newer timeline that nobody writes, and the next restore would follow it. So a signal is only noted
# here, and counts when PostgreSQL has stopped before it was in the new timeline.
start_and_wait_for_end_of_recovery() {
	local answer is_interrupted=0
	last_change='the backup itself'
	trap 'is_interrupted=1' HUP INT TERM PIPE
	start_postgres --no-block
	while is_postgres_starting_or_running; do
		if answer="$(query_postgres "SELECT pg_is_in_recovery(), to_char(pg_last_xact_replay_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')" 2>/dev/null)"; then
			[[ -z "${answer#*|}" ]] || last_change="${answer#*|}"
			[[ "${answer%%|*}" == t ]] || return 0
		fi
		if [[ "${is_interrupted}" == 1 ]]; then
			trap '' HUP INT TERM PIPE
			is_interrupted=0
			stop_postgres
			has_begun_new_timeline || return 1
			start_postgres --no-block
		fi
		sleep 1 || true
	done
	tail -n 15 "/var/log/postgresql/postgresql-${postgres_cluster/\//-}.log" >&2
	if has_begun_new_timeline; then
		echo "PostgreSQL stopped after it had begun a new timeline, so what was here before stays in ${previous_dir}. Run the restore again with --replace-existing-database." >&2
		trap - ERR
		exit 1
	fi
	echo "PostgreSQL stopped while it read the WAL files. It had read the changes up to (UTC): $(read_last_change_of_wal_files)" >&2
	return 1
}

# The restore reads the storage with the same functions as the status job.
pgbackrest() {
	run_as_postgres pgbackrest "$@"
}

# Without a role every script takes api, and on the games server that would put the API's database in place of the games'.
refuse_other_role() {
	local mark marks=(/etc/rallar/api-v1.env /etc/systemd/system/rallar-api-v1.service)
	if [[ -z "${RALLAR_CONTROLLER_ROLE:-}" ]]; then
		echo "Say which server this is: export RALLAR_CONTROLLER_ROLE=api, or games." >&2
		return 1
	fi
	apply_rallar_controller_role
	if [[ "${RALLAR_ROLE_HAS_POSTGRES}" != 1 ]]; then
		echo "The role ${RALLAR_CONTROLLER_ROLE} has no database." >&2
		return 1
	fi
	if [[ "${RALLAR_CONTROLLER_ROLE}" == api ]]; then
		marks=("${RALLAR_RELIC_ENV_FILE}" "${RALLAR_AR_EYE_ENV_FILE}"
			"/etc/systemd/system/${RALLAR_RELIC_SERVICE}" "/etc/systemd/system/${RALLAR_AR_EYE_SERVICE}")
	fi
	for mark in "${marks[@]}"; do
		if [[ -e "${mark}" ]]; then
			echo "RALLAR_CONTROLLER_ROLE is ${RALLAR_CONTROLLER_ROLE}, but ${mark} belongs to the other role. Nothing was changed." >&2
			return 1
		fi
	done
}

# Prints the timeline this server copies to the storage, or nothing when the storage gets nothing from it.
read_own_copied_timeline() {
	local system_id="$1"
	query_postgres "SELECT substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8) FROM pg_control_system()
		WHERE system_identifier = ${system_id} AND current_setting('archive_mode') = 'on'" 2>/dev/null || true
}

# Two servers that copy into the same backups spoil them: a restore follows the newest timeline, and that is the one
# this restore begins.
refuse_while_another_server_copies() {
	local wrote_at age own_copies=''
	wrote_at="$(compute_other_server_wrote_at "$1" "${timelines}")"
	[[ -n "${wrote_at}" ]] || return 0
	age=$(($(date +%s) - wrote_at))
	((age < OTHER_SERVER_RECENT_SECONDS)) || return 0
	query_postgres 'SELECT 1' >/dev/null 2>&1 ||
		own_copies=$'\n\nPostgreSQL here does not answer, so they may be the copies of this server itself. When you are sure that no other server\nhas this role, add --old-server-is-off.'
	cat >&2 <<EOF_REFUSAL
Another server copied into these backups ${age} s ago. If it still runs, a restore here would spoil its backups. Nothing was changed.

  To practise:                add --drill.
  To replace a lost server:   look at the old server in the Hetzner console. Its power must be off, or the server deleted.
                              Then add --old-server-is-off.${own_copies}
EOF_REFUSAL
	return 1
}

# A restore to a moment leaves what came after that moment only in the timeline of before. So the one to follow is the
# one that was in use at the wanted time.
compute_timeline_in_use_at() {
	local wanted="$1" number began in_use=''
	while read -r number began _; do
		[[ -n "${in_use}" ]] && ((began == 0 || began > wanted)) || in_use="${number}"
	done <<<"${timelines}"
	printf '%s' "$((16#${in_use}))"
}

# A copied database is whole in the storage, because PostgreSQL hands over its last WAL file while it stops.
print_way_back() {
	[[ -z "${own_timeline}" ]] ||
		echo "To go back to it: ./23-restore-database.sh --replace-existing-database --timeline $((16#${own_timeline})) --backup $(jq -r '.backup[-1].label' <<<"${repository}")"
}

# Moves a whole folder or nothing: a lost connection must not end the move half way where it has to copy.
move_folder() {
	(trap '' HUP INT TERM PIPE && exec mv -- "$1" "$2")
}

restore_files_of_before() {
	local file
	for file in "${configuration_files[@]}"; do
		if [[ -e "${before_dir}/${file##*/}" ]]; then
			cp -p -- "${before_dir}/${file##*/}" "${file}"
		else
			rm -f -- "${file}"
		fi
	done
}

# Runs for a failed command, and for a lost connection, Ctrl-C or a stop, which bash handles after the command that runs.
# A failed command in a subshell runs the trap there and again out here, so only the script itself puts anything back.
put_previous_database_back() {
	[[ "${BASH_SUBSHELL}" == 0 ]] || return 0
	trap - ERR
	# The terminal may be gone, and nothing may stop this half way.
	trap '' HUP INT TERM PIPE
	set +e
	echo "The restore failed or was interrupted. Putting back what was here before." >&2
	stop_postgres
	if [[ -d "${previous_dir}" ]]; then
		rm -rf -- "${data_dir:?}"
		move_folder "${previous_dir}" "${data_dir}"
	fi
	restore_files_of_before
	start_postgres
	systemctl is-active --quiet "${postgres_service}" || echo "PostgreSQL does not start: systemctl status ${postgres_service}" >&2
	local timer
	for timer in "${RALLAR_DATABASE_BACKUP_TIMERS[@]}"; do
		! systemctl is-enabled --quiet "${timer}" 2>/dev/null || systemctl start "${timer}"
	done
	echo "The database is as it was. The servers are stopped: 05-start-controller.sh starts them, when there were any." >&2
	exit 1
}

# Neither a signal nor a lost terminal may leave the restored database without its copying.
finish_restore() {
	trap - ERR
	trap '' HUP INT TERM PIPE
	set +e
	if [[ "${is_drill}" == 1 ]]; then
		echo "Drill: this server never copies its database. To practise the deploy as well, remove ${RALLAR_DATABASE_BACKUP_ENV_FILE} from it first."
	elif ! apply_rallar_database_backup; then
		echo "The database is restored, but it is not copied yet. Repair what the lines above say, then deploy or roll out." >&2
		exit 1
	fi
	echo
	echo "Restored in $(($(date +%s) - started_at)) s. The last change in the database is of (UTC): ${last_change}"
	[[ ! -e "${missing_wal_file}" ]] || cat "${missing_wal_file}"
	echo "What this server had before is in ${previous_dir}; remove it when the restored database is right."
	print_way_back
	echo "The servers are stopped. Next: 02-deploy-controller.sh on a new machine, 08-rollout-controller.sh on one that had them."
	exit 0
}

refuse_other_role
is_rallar_database_backup_configured || {
	echo "Missing ${RALLAR_DATABASE_BACKUP_ENV_FILE}. Put the kept copy of the database backup settings there first." >&2
	exit 1
}
rallar_lock_controller
started_at="$(date +%s)"

install_rallar_api_postgres_server
read_rallar_database_backup_settings
install_rallar_pgbackrest
postgres_cluster="$(read_rallar_postgres_cluster)"
postgres_service="$(read_rallar_postgres_service)"
data_dir="$(read_rallar_postgres_data_dir)"
STANZA="$(rallar_database_backup_stanza)"

if [[ "${is_replacing}" == 0 ]] && has_existing_database; then
	echo "This server has a database, or its PostgreSQL does not answer. Add --replace-existing-database to restore over it." >&2
	exit 1
fi

# What can be refused is refused before anything changes, so the settings are tried from a file of their own.
before_dir="$(mktemp -d)"
trap 'rm -rf -- "${before_dir:?}"' EXIT
chmod 0755 "${before_dir}"
export PGBACKREST_CONFIG="${before_dir}/pgbackrest-of-the-restore.conf"
write_rallar_pgbackrest_configuration "${PGBACKREST_CONFIG}"
if ! repository="$(read_repository)" || ! timelines="$(read_stored_timelines "$(jq -r '.archive[-1].id // empty' <<<"${repository}")")"; then
	echo "The backups of ${STANZA} cannot be read with ${RALLAR_DATABASE_BACKUP_ENV_FILE}. Nothing was changed. pgBackRest says:" >&2
	pgbackrest info --stanza="${STANZA}" >&2 || true
	exit 1
fi
if [[ "$(jq '.backup | length' <<<"${repository}")" == 0 ]]; then
	echo "The storage has no backup of ${STANZA}. Nothing was changed." >&2
	exit 1
fi
own_timeline="$(read_own_copied_timeline "$(jq -r '.db[-1]["system-id"]' <<<"${repository}")")"
if [[ "${is_drill}" == 1 && -n "${own_timeline}" ]]; then
	echo "This server copies its own database, so it is no machine to practise on. Nothing was changed." >&2
	exit 1
fi
if [[ "${is_drill}" == 0 && "${is_old_server_off}" == 0 ]]; then
	refuse_while_another_server_copies "${own_timeline}"
fi
if [[ -n "${to_time}" && -z "${timeline}" ]]; then
	timeline="$(compute_timeline_in_use_at "$(date -d "${to_time}" +%s)")"
fi

install_rallar_database_backup_scripts
install -d -m 0755 -o postgres -g postgres "${RALLAR_DATABASE_BACKUP_STATE_DIR}"
read_stored_wal_checksums "$(jq -r '.archive[-1].id' <<<"${repository}")" |
	install -m 0644 /dev/stdin "${RALLAR_DATABASE_BACKUP_STATE_DIR}/wal-checksums"
missing_wal_file="${RALLAR_DATABASE_BACKUP_STATE_DIR}/missing-wal"
rm -f -- "${missing_wal_file}"

previous_dir="${data_dir}.before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
configuration_files=(/etc/pgbackrest/pgbackrest.conf "${RALLAR_DATABASE_BACKUP_POSTGRES_DIR}/${postgres_cluster}/conf.d/rallar-database-backup.conf")
for file in "${configuration_files[@]}"; do
	[[ ! -e "${file}" ]] || cp -p -- "${file}" "${before_dir}/"
done
trap put_previous_database_back ERR HUP INT TERM PIPE

echo "==> Stopping the servers and the backups"
for service in "${RALLAR_ROLE_APP_SERVICES[@]}" "${RALLAR_DATABASE_BACKUP_TIMERS[@]}"; do
	[[ "$(systemctl show -p LoadState --value "${service}")" == not-found ]] || systemctl stop "${service}"
done
stop_postgres
unset PGBACKREST_CONFIG
write_rallar_pgbackrest_configuration
echo "The database of now goes to ${previous_dir}"
print_way_back
move_folder "${data_dir}" "${previous_dir}"

echo "==> Restoring ${STANZA}${to_time:+ to ${to_time}}${timeline:+ in timeline ${timeline}}"
install -d -m 0700 -o postgres -g postgres "${data_dir}"
restore_command="${RALLAR_DATABASE_BACKUP_INSTALL_DIR}/restore-wal-file.sh ${STANZA} %f \"%p\" ${RALLAR_DATABASE_BACKUP_STATE_DIR}"
restore_options=(--stanza="${STANZA}" --process-max="$(nproc)" --log-level-console=info
	--recovery-option=restore_command="${restore_command}")
# PostgreSQL would read ahead of the changes it makes, and fail on a damaged WAL file that begins after the wanted time.
[[ -z "${to_time}" ]] || restore_options+=(--type=time --target="${to_time}" --target-action=promote --recovery-option=recovery_prefetch=off)
[[ -z "${timeline}" ]] || restore_options+=(--target-timeline="${timeline}")
[[ -z "${backup}" ]] || restore_options+=(--set="${backup}")
# The setting is restored into the database's own configuration, where no later rollout undoes it by accident.
[[ "${is_drill}" == 0 ]] || restore_options+=(--archive-mode=off)
pgbackrest "${restore_options[@]}" restore

# The restored database begins a new timeline, and its history file is copied only when archiving is on by then. Without
# that file a second restore would follow the old timeline.
[[ "${is_drill}" == 1 ]] || write_rallar_postgres_archiving_settings
echo "==> Reading the WAL files"
start_and_wait_for_end_of_recovery
finish_restore
