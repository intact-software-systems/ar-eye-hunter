#!/usr/bin/env bash

# Reads what the backup storage holds, for the status job, the backup job and the restore. They set STANZA and run
# pgbackrest as postgres.
#
# PostgreSQL numbers the histories a database can have: each restore begins a new timeline. A WAL file's name begins
# with the number of its timeline, in eight hexadecimal digits.

# After a server is lost or restored, the last WAL file of its old timeline may arrive this long after the new timeline
# began. A later one means that another server goes on copying.
OTHER_SERVER_GRACE_SECONDS=120
# A server that copies stores a WAL file each minute, so one that wrote nothing for this long is off or cannot copy.
OTHER_SERVER_RECENT_SECONDS=300

# Prints the stanza's part of `pgbackrest info`. Fails when the storage gives no answer that can be read: pgBackRest
# reports that inside its answer, and with a wrong encryption key the answer is not even JSON.
read_repository() {
	pgbackrest info --stanza="${STANZA}" --output=json 2>/dev/null |
		jq -ce '.[0] | select(.status.code < 90 and .name != "[invalid]")' 2>/dev/null
}

# Prints a line for each timeline in the storage, the oldest first: its number as in a file name, when it began, when
# its newest WAL file was stored, and that file's name. The first two times are Unix times; 0 stands for unknown.
read_stored_timelines() {
	local archive_id="$1" listing timeline began folder newest
	[[ -n "${archive_id}" ]] || return 0
	listing="$(pgbackrest repo-ls "archive/${STANZA}/${archive_id}" --stanza="${STANZA}" --output=json)" || return 1
	while read -r timeline began folder; do
		newest=''
		if [[ -n "${folder}" ]]; then
			newest="$(pgbackrest repo-ls "archive/${STANZA}/${archive_id}/${folder}" --stanza="${STANZA}" --output=json)" || return 1
			newest="$(jq -r '[to_entries[] | select(.key | test("^[0-9A-F]{24}-"))] | max_by(.key) // empty | "\(.value.time) \(.key[0:24])"' <<<"${newest}")"
		fi
		printf '%s %s %s\n' "${timeline}" "${began}" "${newest:-0}"
	done < <(jq -r '. as $files | [keys[] | select(test("^[0-9A-F]{8}(\\.history$|[0-9A-F]{8}$)")) | .[0:8]] | unique[] | . as $timeline |
		"\(.) \($files[. + ".history"].time // 0) \([$files | keys[] | select(test("^" + $timeline + "[0-9A-F]{8}$"))] | max // "")"' <<<"${listing}")
}

# Prints when another server than the one that writes the given timeline last wrote to the storage, or nothing. Takes the
# lines of read_stored_timelines. Without a timeline of its own, every writer is another server.
# A newer timeline counts for as long as it is there, because every restore follows the newest one. An older timeline
# ended when this one began, so it counts while a server goes on writing it.
compute_other_server_wrote_at() {
	local own_timeline="$1" own_began timeline began stored now other=0
	own_began="$(awk -v own="${own_timeline}" '$1 == own { print $2 }' <<<"$2")"
	now="$(date +%s)"
	while read -r timeline began stored _; do
		[[ -n "${timeline}" && "${timeline}" != "${own_timeline}" ]] || continue
		((stored > began)) || stored="${began}"
		if [[ "${timeline}" < "${own_timeline}" ]] && ((${own_began:-0} == 0 ||
			stored <= own_began + OTHER_SERVER_GRACE_SECONDS || stored < now - OTHER_SERVER_RECENT_SECONDS)); then
			continue
		fi
		((stored <= other)) || other="${stored}"
	done <<<"$2"
	((other == 0)) || printf '%s' "${other}"
}

# Prints the WAL files of one timeline from one WAL file to another, in order, one per line with the time it was stored
# and the SHA-1 checksum of its content.
read_archived_wal() {
	local archive_id="$1" first="$2" last="$3" log folder
	for ((log = 16#${first:8:8}; log <= 16#${last:8:8}; log++)); do
		folder="$(printf '%s%08X' "${last:0:8}" "${log}")"
		pgbackrest repo-ls "archive/${STANZA}/${archive_id}/${folder}" --stanza="${STANZA}" --output=json || return 1
	done | jq -r --arg first "${first}" --arg last "${last}" 'to_entries[] | select(.key | test("^[0-9A-F]{24}-")) |
		(.key[0:24]) as $name | select($name >= $first and $name <= $last) | "\($name) \(.value.time) \(.key[25:65])"' | sort
}

# Prints the name and the SHA-1 checksum of every stored WAL file, one per line.
read_stored_wal_checksums() {
	pgbackrest repo-ls --recurse "archive/${STANZA}/$1" --stanza="${STANZA}" --output=json |
		jq -r 'keys[] | split("/")[-1] | select(test("^[0-9A-F]{24}-")) | "\(.[0:24]) \(.[25:65])"'
}

# Fetches one WAL file and compares it with the SHA-1 checksum in its stored name, unless that is empty: pgBackRest 2.60.2
# does not. Prints what is wrong with it. Status 1: it is not in the storage. 2: it is damaged. 3: there was no answer.
fetch_wal_file() {
	local wal_file="$1" target="$2" checksum="$3" answer status=0
	answer="$(pgbackrest --stanza="${STANZA}" "${@:4}" archive-get "${wal_file}" "${target}" 2>&1)" || status=$?
	[[ -z "${answer}" ]] || printf '%s\n' "${answer}"
	((status != 1)) || return 1
	if ((status != 0)); then
		grep -qE '\[(Checksum|Crypto|Format)Error\]' <<<"${answer}" || return 3
	elif [[ -z "${checksum}" || "$(sha1sum <"${target}")" == "${checksum}"* ]]; then
		return 0
	fi
	echo "The stored WAL file ${wal_file} is damaged."
	return 2
}
