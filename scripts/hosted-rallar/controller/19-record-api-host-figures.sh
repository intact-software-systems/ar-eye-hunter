#!/usr/bin/env bash
set -Eeuo pipefail

# The run's script asks for the end with TERM. The trap comes first: a run can end before this script has begun.
ended_by=""
pause_pid=""
trap 'ended_by="run-ended"; [[ -z "${pause_pid}" ]] || kill "${pause_pid}" 2>/dev/null || true' TERM
# A dropped SSH session closes the output, so a write to it must fail and not end the script.
trap '' PIPE

DEFAULT_INTERVAL_SECONDS=5
# Two hours at the default interval: the record stays bounded even under a run that never ends.
MAX_SAMPLES=1440
SAMPLES_PER_PROGRESS_LINE=12
# The run waits for this script at its end, so no command it runs may hang: at worst for one memory sample and one count,
# each with a second more when its command ignores TERM.
UNIT_READ_TIMEOUT_SECONDS=2
# The replicas are asked for their builds together, so this is the whole delay of the first row count and memory sample.
BUILD_READ_TIMEOUT_SECONDS=2
# A database server goes on with a query whose client is gone, so it gets limits of its own, a second below the client's.
# The hosted store of 1.7 million rows took 1 to 3 s from memory, and once more than 4 s just after a rollout. The first
# count runs beside the run and may take long; the run waits for the last one.
STORE_LOCK_TIMEOUT_SECONDS=2
STORE_FIRST_COUNT_TIMEOUT_SECONDS=15
STORE_LAST_COUNT_TIMEOUT_SECONDS=8

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-api-prod-profile.sh"

usage() {
	cat <<EOF_USAGE
Usage: 19-record-api-host-figures.sh --record <file> [--interval-seconds <1 to 60>]

Records the build each api replica runs at its start, the resident memory of each every ${DEFAULT_INTERVAL_SECONDS} s, and the
store's row counts at its start and its end, in one JSON file that is whole after every sample. 14-run-distributed-recipe.sh starts it
beside the run and ends it with TERM. It also ends by itself when the script that started it is gone,
when nobody reads its output any more, and after ${MAX_SAMPLES} samples. It reads only: it changes no unit
and no row. A figure it cannot read is recorded as {"notRecorded": "<reason>"} and exits 0; exit 1
means the record could not be written, and an earlier whole one stays.
EOF_USAGE
}

refuse_arguments() {
	echo "$1" >&2
	usage >&2
	exit 2
}

record_file=""
interval_seconds="${DEFAULT_INTERVAL_SECONDS}"
while [[ $# -gt 0 ]]; do
	case "$1" in
	--record)
		record_file="${2:-}"
		shift 2 || refuse_arguments "--record requires a value."
		;;
	--interval-seconds)
		interval_seconds="${2:-}"
		shift 2 || refuse_arguments "--interval-seconds requires a value."
		;;
	-h | --help)
		usage
		exit 0
		;;
	*) refuse_arguments "Unknown option: $1" ;;
	esac
done
[[ -n "${record_file}" ]] || refuse_arguments "Missing required option: --record"
[[ "${interval_seconds}" =~ ^([1-9]|[1-5][0-9]|60)$ ]] ||
	refuse_arguments "--interval-seconds must be an integer from 1 to 60. Received: ${interval_seconds}"
apply_rallar_controller_role || exit 2

to_not_recorded() {
	jq -cn --arg reason "$1" '{notRecorded: $reason}'
}

# The commit one replica states as its build, or null when it states none.
read_replica_build() {
	local port answer exit_code=0 build=""
	port="$(print_rallar_api_replica_port "$1")" || true
	if [[ -z "${port}" ]]; then
		to_not_recorded "no loopback port is configured for the unit"
		return
	fi
	answer="$(timeout --kill-after=1 "${BUILD_READ_TIMEOUT_SECONDS}" curl -fsS "http://${RALLAR_LOOPBACK_SERVER_HOSTNAME}:${port}/api/time" 2>/dev/null)" || exit_code=$?
	case "${exit_code}" in
	0)
		build="$(jq -c 'objects | select(has("build")) | .build | if . == null then . else (.id | strings) end' <<<"${answer}" 2>/dev/null)" || true
		printf '%s' "${build:-$(to_not_recorded "GET /api/time answered without a build")}"
		;;
	124 | 137) to_not_recorded "GET /api/time gave no answer within ${BUILD_READ_TIMEOUT_SECONDS} s" ;;
	*) to_not_recorded "GET /api/time failed with curl exit code ${exit_code}" ;;
	esac
}

# Every process substitution starts its own read at once, and the answers are then collected in the units' order.
read_replica_builds() {
	local index answer_fd build builds=""
	local -a answer_fds=()
	for index in "${!RALLAR_ROLE_APP_SERVICES[@]}"; do
		exec {answer_fd}< <(read_replica_build "${RALLAR_ROLE_APP_SERVICES[index]}")
		answer_fds+=("${answer_fd}")
	done
	for index in "${!RALLAR_ROLE_APP_SERVICES[@]}"; do
		build="$(cat <&"${answer_fds[index]}")"
		builds+="${builds:+,}\"${RALLAR_ROLE_APP_SERVICES[index]}\":${build:-$(to_not_recorded "the read of GET /api/time was cut off")}"
	done
	printf '{%s}' "${builds}"
}

# One replica's resident memory now. Both figures are null for a unit with no process; memory alone is null when the
# process ended between the two reads.
read_replica_memory() {
	local process_id="$1" process_status resident_kib=null
	[[ "${process_id}" != 0 ]] || process_id=null
	process_status="$(cat "/proc/${process_id}/status" 2>/dev/null)" || true
	if [[ "${process_status}" =~ VmRSS:[[:space:]]+([0-9]+)\ kB ]]; then
		resident_kib="${BASH_REMATCH[1]}"
	fi
	printf '{"processId":%s,"residentKiB":%s}' "${process_id}" "${resident_kib}"
}

# One systemctl call for all units: it answers their process ids in the order asked, so the wait for it is one wait.
read_memory_sample() {
	local index answer exit_code=0 not_recorded="" replicas=""
	local -a process_ids=()
	printf '{"atEpochMs":%s,"replicas":{' "$(epoch_ms_now)"
	answer="$(timeout --kill-after=1 "${UNIT_READ_TIMEOUT_SECONDS}" systemctl show --property MainPID --value "${RALLAR_ROLE_APP_SERVICES[@]}" 2>/dev/null)" || exit_code=$?
	read -r -d '' -a process_ids <<<"${answer}" || true
	if [[ "${exit_code}" != 0 ]]; then
		not_recorded="$(to_not_recorded "systemctl show failed with exit code ${exit_code}")"
	elif [[ "${#process_ids[@]}" != "${#RALLAR_ROLE_APP_SERVICES[@]}" || "${process_ids[*]}" == *[!0-9\ ]* ]]; then
		not_recorded="$(to_not_recorded "systemctl show gave no process id for each unit")"
	fi
	for index in "${!RALLAR_ROLE_APP_SERVICES[@]}"; do
		replicas+="${replicas:+,}\"${RALLAR_ROLE_APP_SERVICES[index]}\":${not_recorded:-$(read_replica_memory "${process_ids[index]}")}"
	done
	printf '%s}}' "${replicas}"
}

# The tables a run adds rows to and leaves them in, all in one statement and so of one moment. The queue table holds the
# inbox and every outbox. authUserRows and groupRows count what the operator inspect counts under the same names.
# The caller exports the run's password and tokens, so the database user's process starts from an empty environment.
query_store_rows() {
	local statement_timeout_seconds="$1"
	env -i PATH="${PATH}" \
		PGOPTIONS="-c statement_timeout=${statement_timeout_seconds}s -c lock_timeout=${STORE_LOCK_TIMEOUT_SECONDS}s" \
		timeout --kill-after=1 "$((statement_timeout_seconds + 1))" \
		runuser -u postgres -- psql --no-psqlrc --quiet -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -d "${RALLAR_API_DATABASE_NAME}" -c "
BEGIN TRANSACTION READ ONLY;
SELECT json_build_object(
  'tableRows', json_build_object(
    'runtime_state_store', (SELECT count(*) FROM runtime_state_store),
    'resource_inbox', (SELECT count(*) FROM resource_inbox),
    'resource_inbox_results', (SELECT count(*) FROM resource_inbox_results),
    'client_state_events', (SELECT count(*) FROM client_state_events),
    'group_state_events', (SELECT count(*) FROM group_state_events),
    'rtc_topology_delivery_log', (SELECT count(*) FROM rtc_topology_delivery_log)),
  'authUserRows', (SELECT count(*) FROM runtime_state_store WHERE store_namespace = 'auth-users:by-username'),
  'groupRows', (SELECT count(*) FROM runtime_state_store WHERE store_namespace = 'group-state:groups')
);
COMMIT;" 2>&1
}

read_store_rows() {
	local statement_timeout_seconds="$1" at_epoch_ms answer exit_code=0 rows
	at_epoch_ms="$(epoch_ms_now)"
	answer="$(query_store_rows "${statement_timeout_seconds}")" || exit_code=$?
	case "${exit_code}:${answer}" in
	0:*)
		# A notice of psql, as about a directory it cannot read, can stand beside the counts.
		rows="$(jq -cR --argjson atEpochMs "${at_epoch_ms}" \
			'fromjson? | objects | {atEpochMs: $atEpochMs, tableRows, authUserRows, groupRows} | select(all(.tableRows[]?, .authUserRows, .groupRows; type == "number"))' \
			<<<"${answer}")" || true
		printf '%s' "${rows:-$(to_not_recorded "the store answered without the row counts")}"
		;;
	*"  55P03"*) to_not_recorded "the row count was cut off: it waited more than ${STORE_LOCK_TIMEOUT_SECONDS} s for a lock on a table" ;;
	*"  57014"*) to_not_recorded "the row count was cut off: the database server had not finished it after ${statement_timeout_seconds} s" ;;
	124:* | 137:*) to_not_recorded "the row count was cut off: the store gave no answer within $((statement_timeout_seconds + 1)) s" ;;
	*) to_not_recorded "the store's row counts could not be read (exit code ${exit_code})" ;;
	esac
}

# The parent as it is now: it changes when the script that started this one is gone.
read_parent_process_id() {
	local status
	status="$(<"/proc/$$/status")"
	[[ "${status}" =~ PPid:[[:space:]]+([0-9]+) ]] && printf '%s' "${BASH_REMATCH[1]}"
}

started_at="$(epoch_ms_now)"
ended_at=null
replica_memory_not_recorded=null
memory_samples=""

# Replaces the record as a whole, so a copy taken at any moment, or after a kill, is valid JSON.
write_record() {
	printf '[%s]' "${memory_samples}" | jq -c \
		--argjson startedAtEpochMs "${started_at}" \
		--argjson endedAtEpochMs "${ended_at}" \
		--arg endedBy "${ended_by}" \
		--argjson sampleIntervalSeconds "${interval_seconds}" \
		--argjson replicaBuilds "${replica_builds}" \
		--argjson memoryNotRecorded "${replica_memory_not_recorded}" \
		--argjson before "${rows_before}" \
		--argjson after "${rows_after}" \
		'{
      schemaVersion: 1,
      startedAtEpochMs: $startedAtEpochMs,
      endedAtEpochMs: $endedAtEpochMs,
      endedBy: (if $endedAtEpochMs == null then null else $endedBy end),
      sampleIntervalSeconds: $sampleIntervalSeconds,
      replicaBuilds: $replicaBuilds,
      replicaMemory: ($memoryNotRecorded // {samples: .}),
      storeRows: {before: $before, after: $after}
    }' 2>/dev/null >"${record_file}.partial" &&
		mv -fT -- "${record_file}.partial" "${record_file}" 2>/dev/null || {
			rm -f -- "${record_file}.partial" 2>/dev/null || true
			echo "Could not write ${record_file}." >&2 || true
			exit 1
		}
}

if [[ "${RALLAR_CONTROLLER_ROLE}" != "api" ]]; then
	replica_memory_not_recorded="$(to_not_recorded "this host has the ${RALLAR_CONTROLLER_ROLE} role; the api replicas and their store are on the api host")"
	replica_builds="${replica_memory_not_recorded}"
	rows_before="${replica_memory_not_recorded}"
	rows_after="${replica_memory_not_recorded}"
	ended_by="not-an-api-host"
	ended_at="$(epoch_ms_now)"
	write_record
	exit 0
fi

parent_process_id="$(read_parent_process_id)"
replica_builds="$(read_replica_builds)"
rows_after="$(to_not_recorded "the recorder had not ended when this was written")"
rows_before="$(read_store_rows "${STORE_FIRST_COUNT_TIMEOUT_SECONDS}")"

sample_count=0
while [[ -z "${ended_by}" ]]; do
	memory_samples+="${memory_samples:+,}$(read_memory_sample)"
	sample_count=$((sample_count + 1))
	write_record
	if [[ "$(read_parent_process_id)" != "${parent_process_id}" ]]; then
		ended_by="runner-gone"
	elif ((sample_count % SAMPLES_PER_PROGRESS_LINE == 1)) &&
		! echo "Api host figures: ${sample_count} memory samples in ${record_file}" 2>/dev/null; then
		ended_by="output-gone"
	elif ((sample_count >= MAX_SAMPLES)); then
		ended_by="sample-limit"
	fi
	if [[ -z "${ended_by}" ]]; then
		# A signal is acted on only between commands, so the pause waits on a background sleep. The sleep can outlive this
		# script, so it holds no copy of the caller's output.
		sleep "${interval_seconds}" >/dev/null 2>&1 &
		pause_pid=$!
		# The run can have ended while the sleep was being started, before the trap knew what to end.
		[[ -n "${ended_by}" ]] || wait "${pause_pid}" || true
		pause_pid=""
	fi
done

# A run that ends during the first count waits for that count alone.
if ((sample_count == 0)); then
	rows_after="$(to_not_recorded "the run ended during the count before it")"
else
	rows_after="$(read_store_rows "${STORE_LAST_COUNT_TIMEOUT_SECONDS}")"
fi
ended_at="$(epoch_ms_now)"
write_record
