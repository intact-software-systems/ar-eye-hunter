#!/usr/bin/env bash
set -Eeuo pipefail

# Records what a restore could use at this moment, for an alert to read: status.json in the state directory. It runs each
# minute as postgres. What was copied is read from the storage itself, not from what PostgreSQL believes, because
# PostgreSQL also counts a WAL file that was dropped as archived.

STANZA="${1:?Name the stanza.}"
STATE_DIR="${STATE_DIRECTORY:-/var/lib/rallar-database-backup}"
STATUS_FILE="${STATE_DIR}/status.json"
VERIFICATION_FILE="${STATE_DIR}/verification.json"

# A WAL file is closed after at most a minute and this script marks each minute, so a copy that works is never this old.
WAL_STALLED_SECONDS=300
# A day between two backups, and time to take one.
BACKUP_OVERDUE_SECONDS=$((26 * 3600))

problems=()
now="$(date +%s)"

# The mark keeps WAL files coming while nobody plays, so that no news is never good news. It is no row in any table.
# PostgreSQL closes a WAL file by itself after archive_timeout, except in the first five minutes after its start: its
# checkpointer sleeps for checkpoint_timeout then. So a file that is overdue, with none waiting before it, is closed here.
write_minute_mark() {
	psql --no-psqlrc -Atq -v ON_ERROR_STOP=1 -d postgres >/dev/null <<'EOF_SQL'
SELECT pg_logical_emit_message(false, 'rallar-database-backup', 'minute');
SELECT pg_switch_wal() FROM pg_stat_archiver
WHERE coalesce(last_archived_time, '-infinity') < now() - interval '90 seconds'
  AND NOT EXISTS (SELECT FROM pg_ls_archive_statusdir() WHERE name LIKE '%.ready');
EOF_SQL
}

read_waiting_wal() {
	psql --no-psqlrc -Atq -v ON_ERROR_STOP=1 -d postgres -c "
SELECT json_build_object('bytes', count(*) * pg_size_bytes(current_setting('wal_segment_size')))
FROM pg_ls_archive_statusdir() WHERE name ~ '^[0-9A-F]{24}\.ready$'"
}

read_waiting_wal_limit_bytes() {
	sed -n 's/^archive-push-queue-max=//p' /etc/pgbackrest/pgbackrest.conf
}

# Prints the stanza's part of `pgbackrest info`. Fails when the storage gives no answer that can be read: pgBackRest
# reports that inside its answer, and with a wrong encryption key the answer is not even JSON.
read_repository() {
	pgbackrest info --stanza="${STANZA}" --output=json 2>/dev/null |
		jq -ce '.[0] | select(.status.code < 90 and .name != "[invalid]")' 2>/dev/null
}

# Prints the WAL files of one timeline from one WAL file to another, in order, one per line with the time it was stored.
read_archived_wal() {
	local archive_id="$1" first="$2" last="$3" log folder
	for ((log = 16#${first:8:8}; log <= 16#${last:8:8}; log++)); do
		folder="$(printf '%s%08X' "${last:0:8}" "${log}")"
		pgbackrest repo-ls "archive/${STANZA}/${archive_id}/${folder}" --stanza="${STANZA}" --output=json || return 1
	done | jq -r --arg first "${first}" 'to_entries[] | select(.key | test("^[0-9A-F]{24}-")) |
		(.key[0:24]) as $name | select($name >= $first) | "\($name) \(.value.time)"' | sort
}

to_wal_number() {
	printf '%s' "$((16#${1:8:8} * 256 + 16#${1:16:8}))"
}

to_utc() {
	date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ
}

waiting_wal=null
if write_minute_mark && waiting_wal="$(read_waiting_wal)"; then
	waiting_wal="$(jq -c --argjson limit "$(read_waiting_wal_limit_bytes)" '. + {limitBytes: $limit}' <<<"${waiting_wal}")"
else
	waiting_wal=null
	problems+=(database-unreadable)
fi

newest_backup=null
newest_wal=null
if [[ -r "${STATUS_FILE}" ]]; then
	newest_backup="$(jq -c '.newestBackup' "${STATUS_FILE}")"
	newest_wal="$(jq -c '.newestArchivedWal' "${STATUS_FILE}")"
fi

if repository="$(read_repository)"; then
	newest_backup="$(jq -c '.backup[-1] // null | if . then {label, startedAtWal: .archive.start,
		completedAt: (.timestamp.stop | todate), repositoryBytes: .info.repository.size} else null end' <<<"${repository}")"
	archive_id="$(jq -r '.archive[-1].id // empty' <<<"${repository}")"
	last_wal="$(jq -r '.archive[-1].max // empty' <<<"${repository}")"
	first_wal="$(jq -r '.startedAtWal // empty' <<<"${newest_backup}")"
	# After a restore the WAL goes on in a new timeline, which the backups of before do not start in.
	[[ "${first_wal:0:8}" == "${last_wal:0:8}" ]] || first_wal="${last_wal}"
	if [[ -n "${last_wal}" ]]; then
		if archived="$(read_archived_wal "${archive_id}" "${first_wal}" "${last_wal}")"; then
			read -r last_wal last_wal_time <<<"$(tail -n 1 <<<"${archived}")"
			newest_wal="$(jq -cn --arg name "${last_wal}" --arg at "$(to_utc "${last_wal_time}")" '{name: $name, archivedAt: $at}')"
			expected=$(($(to_wal_number "${last_wal}") - $(to_wal_number "${first_wal}") + 1))
			[[ "$(wc -l <<<"${archived}")" == "${expected}" ]] || problems+=(wal-lost)
		else
			problems+=(storage-unreadable)
		fi
	fi
else
	problems+=(storage-unreadable)
fi

verification=null
[[ ! -r "${VERIFICATION_FILE}" ]] || verification="$(<"${VERIFICATION_FILE}")"

is_older_than() {
	jq -e --argjson now "${now}" --argjson seconds "$2" '$now - (. | fromdate) > $seconds' <<<"$1" >/dev/null
}
if [[ "${newest_backup}" == null ]]; then
	problems+=(no-backup)
elif is_older_than "$(jq '.completedAt' <<<"${newest_backup}")" "${BACKUP_OVERDUE_SECONDS}"; then
	problems+=(backup-overdue)
fi
if [[ "${newest_wal}" == null ]] || is_older_than "$(jq '.archivedAt' <<<"${newest_wal}")" "${WAL_STALLED_SECONDS}"; then
	problems+=(wal-stalled)
fi
[[ "$(jq -r '.result?' <<<"${verification}")" != failed ]] || problems+=(verification-failed)

incomplete="$(mktemp "${STATE_DIR}/status.XXXXXX")"
trap 'rm -f -- "${incomplete}"' EXIT
jq -n --arg checkedAt "$(to_utc "${now}")" --argjson newestBackup "${newest_backup}" --argjson newestArchivedWal "${newest_wal}" \
	--argjson waitingWal "${waiting_wal}" --argjson newestVerification "${verification}" \
	'$ARGS.positional as $problems | {schemaVersion: 1, state: (if $problems == [] then "healthy" else "failing" end), $problems,
		$checkedAt, $newestBackup, $newestArchivedWal, $waitingWal, $newestVerification}' \
	--args -- "${problems[@]}" >"${incomplete}"
chmod 0644 "${incomplete}"
mv -f -- "${incomplete}" "${STATUS_FILE}"
