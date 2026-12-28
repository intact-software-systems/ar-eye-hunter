#!/usr/bin/env bash
set -Eeuo pipefail

# Exports the journals of one distributed run for its published artifact: the lines of that run only, since the servers
# also serve people who have nothing to do with it. The full journals stay on this host, for root, and are removed by the
# first export a week later.
#
# A line that names the run or a user registered for its own room is kept. Of a line that names only the room, or shares
# a request or a trace with a kept one, of a sample of the process and of a service's own failure, only what names nobody
# is.

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RALLAR_RUN_JOURNAL_DIR="${RALLAR_RUN_JOURNAL_DIR:-/var/lib/rallar-run-journals}"

if [[ "$#" -ne 4 || "$1" != --since || "$3" != --output-dir ]]; then
	echo "Usage: 22-export-own-run-journals.sh --since <journalctl since> --output-dir <dir>" >&2
	exit 2
fi
for required in RALLAR_DISTRIBUTED_RUN_ID RALLAR_BLACK_BOX_RUN_ID RALLAR_BLACK_BOX_ROOM_ID; do
	if [[ -z "${!required:-}" ]]; then
		echo "Missing required value: ${required}" >&2
		exit 2
	fi
done
since="$2"
output_dir="$4"
full_dir="${RALLAR_RUN_JOURNAL_DIR}/${RALLAR_DISTRIBUTED_RUN_ID//[^A-Za-z0-9_.-]/-}"
own_ids=("${RALLAR_DISTRIBUTED_RUN_ID}")
own_room=""
# Only ids that the workflow made: a room given by hand has other people in it, and a run id given by hand can be a word.
if [[ "${RALLAR_BLACK_BOX_RUN_ID}" =~ ^gh-[0-9]+-[0-9]+$ ]]; then
	own_ids+=("${RALLAR_BLACK_BOX_RUN_ID}")
fi
if [[ "${RALLAR_BLACK_BOX_ROOM_ID}" =~ ^hetzner-run-[0-9a-f]{64}$ ]]; then
	# 09-start-headless-workers.sh ends the name of every user it registers for a room with this digest of the room.
	own_room="${RALLAR_BLACK_BOX_ROOM_ID}"
	own_ids+=("-$(printf '%s' "${RALLAR_BLACK_BOX_ROOM_ID}" | sha256sum | cut -c1-12)")
fi

read -r -d '' FILTER <<'EOF_JQ' || true
def escaped: gsub("(?<c>[^A-Za-z0-9_-])"; "\\\(.c)");
def own_pattern: split("\n") |
	map((if startswith("-") then "" else "(?<![A-Za-z0-9_.-])" end) + escaped) |
	"(" + join("|") + ")(?![A-Za-z0-9_.-])";
def correlation: if type == "object" then .requestId, .traceId | strings | select(. != "") else empty end;
def is_plain: type == "number" or type == "boolean";
def is_uuid: type == "string" and test("^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"; "i");
def is_word: type == "string" and test("^[A-Za-z0-9_.-]{1,80}$");
def names_nobody:
	if .key == "requestId" or .key == "traceId" then .value | is_uuid
	elif .key == "status" then .value | IN("ok", "error")
	elif .key == "path" then .value | type == "string" and
		test("^/api/auth/login/requests/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"; "i")
	elif .key | IN("type", "component", "operation", "serviceId", "method") then .value | is_word
	else .value | is_plain end;
def without_names: with_entries(
	if .key == "details" then .value |= (if type == "object" then map_values(select(is_plain)) else {} end)
	else select(names_nobody) end
);
def is_sample: type == "object" and
	([.component, .operation] | IN(["runtime", "event-loop-lag"], ["api-process", "heap-sample"]));
def known_failure: capture("^(?<text>" + ([
	"RTC topology delivery health failed", "RTC topology delivery compaction failed", "Session route handover failed",
	"Presence expiry reconciliation failed", "Lost WebSocket connection holder reconciliation failed",
	"Group retention reconciliation failed", "Resource inbox expiry eviction failed", "PostgreSQL notification handler failed",
	"API mutation failed unexpectedly", "QueueBox pub/sub bridge listener failed", "Live WS notice receive failed"
] | join("|")) + ")\\b").text;

($own_ids | own_pattern) as $own |
[split("\n")[] | select(. != "") | capture("^(?<head>\\S+ \\S+ [^:]+: )(?<text>.*)$") |
	.record = (.text | fromjson? // null) | .own = (.text | test($own)) |
	.in_room = ($own_room != "" and (.text | test($own_room | own_pattern)))] as $lines |
(reduce ($lines[] | select(.own or .in_room) | .record | correlation) as $id ({}; .[$id] = true)) as $correlated |
$lines[] |
if .own then .head + .text
elif (.in_room and (.record | type) == "object") or any(.record | correlation; $correlated[.] // false) or
	(.record | is_sample) then
	.head + (.record | without_names | tojson)
elif .record == null then
	"\(.head)\(.text | known_failure) [the rest is on the host]"
else empty
end
EOF_JQ

mkdir -p "${output_dir}"
rm -f -- "${output_dir}/api-journal.log" "${output_dir}/control-journal.log"
install -d -m 0700 "${RALLAR_RUN_JOURNAL_DIR}"
find "${RALLAR_RUN_JOURNAL_DIR}" -mindepth 1 -maxdepth 1 -mmin +10080 -exec rm -rf -- {} +
install -d -m 0700 "${full_dir}"
"${SCRIPT_DIR}/17-export-run-journals.sh" --since "${since}" --output-dir "${full_dir}"

for journal in api-journal.log control-journal.log; do
	# Moved into place at the end, so a filter that fails publishes nothing.
	jq -rRs --arg own_room "${own_room}" --arg own_ids "$(printf '%s\n' "${own_ids[@]}")" "${FILTER}" <"${full_dir}/${journal}" >"${full_dir}/${journal}.own"
	mv "${full_dir}/${journal}.own" "${output_dir}/${journal}"
	echo "${journal}: $(wc -l <"${output_dir}/${journal}" | tr -d ' ') of $(wc -l <"${full_dir}/${journal}" | tr -d ' ') lines are the run's; all are in ${full_dir} on this host."
done
