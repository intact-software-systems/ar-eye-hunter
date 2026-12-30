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
	local first last checked_up_to='' damaged='[]' archive_id files name checksum status copy="${STATE_DIR}/wal-check.copy"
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
		status=0
		fetch_wal_file "${name}" "${copy}" "${checksum}" --no-archive-async || status=$?
		case "${status}" in
		0) ;;
		2) damaged="$(jq -c --arg name "${name}" '. + [$name] | unique' <<<"${damaged}")" ;;
		*)
			echo "Could not read the WAL file ${name} back."
			break
			;;
		esac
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
# storage an error for a WAL file alone as well, also for an old one that no restore to the newest state needs. Only the
# backups it still knows count: storage that keeps versions can go on listing the folder of an expired one.
verify_backups() {
	local answer known backups damaged is_complete=1 result=failed
	answer="$(pgbackrest --stanza="${STANZA}" --output=text --verbose --log-level-console=info verify)" || is_complete=0
	printf '%s\n' "${answer}"
	known="$(read_repository | jq -r '.backup[].label')" || is_complete=0
	backups="$(sed -n 's/^  backup: \([^,]*\), status: \([^,]*\).*/\1 \2/p' <<<"${answer}" | awk -v known="${known}" '
		BEGIN { split(known, labels); for (i in labels) is_known[labels[i]] = 1 }
		$1 in is_known')"
	damaged="$(awk '$2 != "valid" { print $1 }' <<<"${backups}" | jq -cnR '[inputs]')"
	if [[ "${is_complete}" == 1 && -n "${backups}" && "${damaged}" == '[]' ]]; then
		result=passed
	fi
	jq -n --arg completedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg result "${result}" --argjson damagedBackups "${damaged}" \
		'{$completedAt, $result, $damagedBackups}' >"${STATE_DIR}/verification.json.new"
	mv -f -- "${STATE_DIR}/verification.json.new" "${STATE_DIR}/verification.json"
}

read_pgbackrest_setting() {
	sed -n "s/^$1=//p" /etc/pgbackrest/pgbackrest.conf
}

# Asks for the bucket's lifecycle rules, or sets them. The keys go in a file, because any user can read arguments.
request_bucket_rules() {
	curl --silent --show-error --max-time 30 --aws-sigv4 "aws:amz:$(read_pgbackrest_setting repo1-s3-region):s3" \
		--config <(printf 'user = "%s:%s"\n' "$(read_pgbackrest_setting repo1-s3-key)" "$(read_pgbackrest_setting repo1-s3-key-secret)") \
		--output /dev/null --write-out '%{http_code}' "$@" \
		"https://$(read_pgbackrest_setting repo1-s3-endpoint)/$(read_pgbackrest_setting repo1-s3-bucket)?lifecycle="
}

# A bucket that keeps versions also keeps every backup pgBackRest deletes, for ever. This rule removes them after as many
# days as a backup is kept. A bucket has one set of rules, so rules that are there already stay, and both servers write
# the same one. No backup depends on it, so a storage that refuses only gets a line in the log and is asked again after the next backup.
write_bucket_rules_when_missing() {
	local days rules answer
	days="$(read_pgbackrest_setting repo1-retention-full)"
	answer="$(request_bucket_rules)" || true
	[[ "${answer}" != 200 ]] || return 0
	if [[ "${answer}" == 404 ]]; then
		rules="<LifecycleConfiguration xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><Rule><ID>rallar-deleted-backups</ID><Filter><Prefix></Prefix></Filter><Status>Enabled</Status><Expiration><ExpiredObjectDeleteMarker>true</ExpiredObjectDeleteMarker></Expiration><NoncurrentVersionExpiration><NoncurrentDays>${days}</NoncurrentDays></NoncurrentVersionExpiration></Rule></LifecycleConfiguration>"
		answer="$(request_bucket_rules --request PUT --header 'Content-Type: application/xml' \
			--header "Content-MD5: $(printf '%s' "${rules}" | openssl md5 -binary | base64)" --data-binary "${rules}")" || true
	fi
	if [[ "${answer}" == 20? ]]; then
		echo "The storage now removes deleted backups after ${days} days."
	else
		echo "The storage did not take the rule that removes deleted backups after ${days} days (answer ${answer:-none})."
	fi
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
	write_bucket_rules_when_missing
fi
if is_verification_due; then
	verify_backups
	record_status
fi
