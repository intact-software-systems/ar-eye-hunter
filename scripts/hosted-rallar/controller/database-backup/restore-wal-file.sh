#!/usr/bin/env bash
set -Eeuo pipefail

# PostgreSQL's restore_command while a database is restored: fetches one WAL file from the storage.
# PostgreSQL takes a failed command for the end of the WAL and opens the database there, except after a status above
# 125. pgBackRest answers 1 for a WAL file that is not in the storage; anything else is no end but a failure.

STANZA="$1" wal_file="$2" target="$3" checksums_file="$4"

status=0
pgbackrest --stanza="${STANZA}" archive-get "${wal_file}" "${target}" || status=$?
case "${status}" in
0) ;;
1) exit 1 ;;
*) exit 126 ;;
esac

# pgBackRest 2.60.2 does not compare the content with the checksum in the stored name, and PostgreSQL takes a damaged
# record for the end of the WAL as well. A file that was stored after the list was made is not in it.
checksum="$(sed -n "s/^${wal_file} //p" "${checksums_file}")"
if [[ -n "${checksum}" && "$(sha1sum <"${target}")" != "${checksum}"* ]]; then
	echo "The stored WAL file ${wal_file} is damaged." >&2
	exit 126
fi
