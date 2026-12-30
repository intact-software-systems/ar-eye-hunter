#!/usr/bin/env bash
set -Eeuo pipefail

# PostgreSQL's restore_command while a database is restored: fetches one WAL file from the storage.
# PostgreSQL takes a failed command for the end of the WAL and opens the database there, except after a status above
# 125. Only a WAL file that is not in the storage is such an end; anything else is a failure. PostgreSQL also takes a
# damaged record for the end of the WAL.

STANZA="$1" wal_file="$2" target="$3" state_dir="$4"
source "$(dirname -- "${BASH_SOURCE[0]}")/read-backup-storage.sh"

# A file that was stored after the list was made is not in it.
checksum="$(sed -n "s/^${wal_file} //p" "${state_dir}/wal-checksums")"
status=0
fetch_wal_file "${wal_file}" "${target}" "${checksum}" >&2 || status=$?
((status != 0)) || exit 0
((status == 1)) || exit 126

# A lost file in the middle looks like the end to PostgreSQL, so the restore has to say what was left unread.
later="$(awk -v lost="${wal_file}" 'length(lost) == 24 && substr($1, 1, 8) == substr(lost, 1, 8) && $1 "" > lost "" { print $1; exit }' "${state_dir}/wal-checksums")"
if [[ -n "${later}" ]]; then
	echo "The WAL file ${wal_file} is not in the storage, but later ones are. The restore ended before it: what was saved after that is missing." |
		tee "${state_dir}/missing-wal" >&2
fi
exit 1
