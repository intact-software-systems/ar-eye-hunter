#!/usr/bin/env bash
set -Eeuo pipefail

# Reads the new WAL files back, takes a full backup when one is due, then reads every stored backup back. It runs each
# quarter of an hour as postgres, so a failed attempt is made again soon.

STANZA="${1:?Name the stanza.}"
STATE_DIR="${STATE_DIRECTORY:-/var/lib/rallar-database-backup}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# The first run at or after this time of day takes the day's backup.
DAILY_BACKUP_UTC=03:00
source "${SCRIPT_DIR}/read-backup-storage.sh"

record_status() {
	"${SCRIPT_DIR}/record-database-backup-status.sh" "${STANZA}"
}

# A damaged WAL file ends every restore at its moment, so each file is read back once, soon after it was stored. Only an
# answer about the content counts as damage; any other failure is tried again at the next run.
check_new_wal() {
	local first last checked_up_to='' damaged='[]' archive_id files name checksum answer copy="${STATE_DIR}/wal-check.copy"
	first="$(jq -r '.newestBackup.startedAtWal // empty' "${STATE_DIR}/status.json")"
	last="$(jq -r '.newestArchivedWal.name // empty' "${STATE_DIR}/status.json")"
	[[ -n "${first}" && "${first:0:8}" == "${last:0:8}" ]] || return 0
	if [[ -r "${STATE_DIR}/wal-check.json" ]]; then
		checked_up_to="$(jq -r '.checkedUpTo' "${STATE_DIR}/wal-check.json")"
		damaged="$(jq -c --arg first "${first}" '[.damagedWal[] | select(. >= $first)]' "${STATE_DIR}/wal-check.json")"
		[[ "${checked_up_to}" < "${first}" || "${checked_up_to}" > "${last}" ]] || first="${checked_up_to}"
	fi
	archive_id="$(read_repository | jq -r '.archive[-1].id // empty')" || return 0
	files="$(read_archived_wal "${archive_id}" "${first}" "${last}")" || return 0
	while read -r name _ checksum; do
		[[ "${name}" != "${checked_up_to}" ]] || continue
		if answer="$(pgbackrest --stanza="${STANZA}" --no-archive-async archive-get "${name}" "${copy}" 2>&1)"; then
			[[ "$(sha1sum <"${copy}")" != "${checksum}"* ]] || checksum=''
		elif ! grep -qE '\[(Checksum|Crypto|Format)Error\]' <<<"${answer}"; then
			printf 'Could not read the WAL file %s back:\n%s\n' "${name}" "${answer}"
			break
		fi
		if [[ -n "${checksum}" ]]; then
			echo "The stored WAL file ${name} is damaged."
			damaged="$(jq -c --arg name "${name}" '. + [$name] | unique' <<<"${damaged}")"
		fi
		checked_up_to="${name}"
	done <<<"${files}"
	rm -f -- "${copy}"
	jq -n --arg checkedUpTo "${checked_up_to}" --argjson damagedWal "${damaged}" '{$checkedUpTo, $damagedWal}' >"${STATE_DIR}/wal-check.json.new"
	mv -f -- "${STATE_DIR}/wal-check.json.new" "${STATE_DIR}/wal-check.json"
}

# Due: no backup yet, none since the last time of day, a lost or damaged WAL file since the newest one, a restore since
# it, or damage in it.
is_backup_due() {
	local slot
	slot="$(date -u -d "today ${DAILY_BACKUP_UTC}" +%s)"
	(($(date +%s) >= slot)) || slot=$((slot - 86400))
	jq -e --argjson slot "${slot}" '.newestBackup as $newest | $newest == null
		or ($newest.completedAt | fromdate) < $slot
		or (.problems | index("wal-lost") != null)
		or .damagedWal != []
		or $newest.startedAtWal[0:8] != .newestArchivedWal.name[0:8]
		or (.newestVerification.damagedBackups // [] | index($newest.label) != null)' "${STATE_DIR}/status.json" >/dev/null
}

# Each new backup, and again when a damaged one was removed or an attempt gave no answer.
is_verification_due() {
	local stored
	stored="$(read_repository | jq -c '[.backup[].label]')" || return 1
	jq -e --argjson stored "${stored}" '.newestBackup != null and (.newestVerification == null
		or .newestBackup.completedAt > .newestVerification.completedAt
		or (.newestVerification | .result == "failed" and (.damagedBackups == [] or .damagedBackups - $stored != [])))' \
		"${STATE_DIR}/status.json" >/dev/null
}

# pgBackRest 2.60.2 ends with status 0 also when a stored backup is damaged, so its words decide. It calls the whole
# storage an error for a WAL file alone as well, also for an old one that no restore to the newest state needs.
verify_backups() {
	local answer backups damaged result=failed
	answer="$(pgbackrest --stanza="${STANZA}" --output=text --verbose --log-level-console=info verify)"
	printf '%s\n' "${answer}"
	backups="$(sed -n 's/^  backup: \([^,]*\), status: \([^,]*\).*/\1 \2/p' <<<"${answer}")"
	damaged="$(awk '$2 != "valid" { print $1 }' <<<"${backups}" | jq -cnR '[inputs]')"
	if [[ -n "${backups}" && "${damaged}" == '[]' ]]; then
		result=passed
	fi
	jq -n --arg completedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg result "${result}" --argjson damagedBackups "${damaged}" \
		'{$completedAt, $result, $damagedBackups}' >"${STATE_DIR}/verification.json.new"
	mv -f -- "${STATE_DIR}/verification.json.new" "${STATE_DIR}/verification.json"
}

# It leaves an existing stanza alone, and refuses one that belongs to another database.
pgbackrest --stanza="${STANZA}" stanza-create
record_status
check_new_wal
record_status
if is_backup_due; then
	echo "Taking a full backup."
	pgbackrest --stanza="${STANZA}" --type=full backup
	record_status
fi
if is_verification_due; then
	verify_backups
	record_status
fi
