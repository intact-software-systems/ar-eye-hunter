#!/usr/bin/env bash
set -Eeuo pipefail

# Takes a full backup when one is due, then reads every stored backup back. It runs each quarter of an hour as postgres
# and usually has nothing to do, so a failed attempt is made again soon.

STANZA="${1:?Name the stanza.}"
STATE_DIR="${STATE_DIRECTORY:-/var/lib/rallar-database-backup}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# The first run at or after this time of day takes the day's backup.
DAILY_BACKUP_UTC=03:00

record_status() {
	"${SCRIPT_DIR}/record-database-backup-status.sh" "${STANZA}"
}

# Due: no backup yet, none since the last time of day, a lost WAL file since the newest one, a restore since it, or
# damage in it.
is_backup_due() {
	local slot
	slot="$(date -u -d "today ${DAILY_BACKUP_UTC}" +%s)"
	(($(date +%s) >= slot)) || slot=$((slot - 86400))
	jq -e --argjson slot "${slot}" '.newestBackup as $newest | $newest == null
		or ($newest.completedAt | fromdate) < $slot
		or (.problems | index("wal-lost") != null)
		or $newest.startedAtWal[0:8] != .newestArchivedWal.name[0:8]
		or (.newestVerification.damagedBackups // [] | index($newest.label) != null)' "${STATE_DIR}/status.json" >/dev/null
}

# Each new backup, and again until nothing is damaged any more.
is_verification_due() {
	jq -e '.newestBackup != null and (.newestVerification == null or .newestVerification.result == "failed"
		or .newestBackup.completedAt > .newestVerification.completedAt)' "${STATE_DIR}/status.json" >/dev/null
}

# pgBackRest 2.60.2 ends with status 0 also when a stored backup is damaged, so its words decide.
verify_backups() {
	local answer result=failed
	answer="$(pgbackrest --stanza="${STANZA}" --output=text --verbose verify)"
	printf '%s\n' "${answer}"
	if grep -q '^status: ok$' <<<"${answer}"; then
		result=passed
	fi
	sed -n 's/^  backup: \([^,]*\), status: .*/\1 &/p' <<<"${answer}" | { grep -v 'status: valid,' || true; } | cut -d ' ' -f 1 |
		jq -nR --arg completedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg result "${result}" \
			'{$completedAt, $result, damagedBackups: [inputs]}' >"${STATE_DIR}/verification.json.new"
	mv -f -- "${STATE_DIR}/verification.json.new" "${STATE_DIR}/verification.json"
}

# It leaves an existing stanza alone, and refuses one that belongs to another database.
pgbackrest --stanza="${STANZA}" stanza-create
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
