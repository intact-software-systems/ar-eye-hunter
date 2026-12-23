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
# The run waits for this script at its end, so no command it runs may hang.
UNIT_READ_TIMEOUT_SECONDS=5
STORE_READ_TIMEOUT_SECONDS=20

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"

usage() {
	cat <<EOF_USAGE
Usage: 19-record-api-host-figures.sh --record <file> [--interval-seconds <1 to 60>]

Records the resident memory of each api replica every ${DEFAULT_INTERVAL_SECONDS} s, and the store's row counts at its start and
its end, in one JSON file that is whole after every sample. 14-run-distributed-recipe.sh starts it
beside the run and ends it with TERM. It also ends by itself when the script that started it is gone,
when nobody reads its output any more, and after ${MAX_SAMPLES} samples. It reads only: it changes no unit
and no row. A figure it cannot read is recorded as {"notRecorded": "<reason>"} and exits 0; exit 1
means the record itself could not be written.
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

# One replica's process id and resident memory now, both null for a unit with no process. Memory alone is null when the
# process ended between the two reads.
read_replica_memory() {
	local unit="$1" process_id process_status resident_kib=null
	process_id="$(timeout --kill-after=1 "${UNIT_READ_TIMEOUT_SECONDS}" systemctl show --property MainPID --value "${unit}" 2>/dev/null)" || {
		to_not_recorded "systemctl show failed with exit code $?"
		return
	}
	[[ "${process_id}" =~ ^[0-9]+$ ]] || {
		to_not_recorded "systemctl show gave no process id"
		return
	}
	[[ "${process_id}" != 0 ]] || process_id=null
	process_status="$(cat "/proc/${process_id}/status" 2>/dev/null)" || true
	if [[ "${process_status}" =~ VmRSS:[[:space:]]+([0-9]+)\ kB ]]; then
		resident_kib="${BASH_REMATCH[1]}"
	fi
	printf '{"processId":%s,"residentKiB":%s}' "${process_id}" "${resident_kib}"
}

read_memory_sample() {
	local unit replicas=""
	printf '{"atEpochMs":%s,"replicas":{' "$(epoch_ms_now)"
	for unit in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
		replicas+="${replicas:+,}\"${unit}\":$(read_replica_memory "${unit}")"
	done
	printf '%s}}' "${replicas}"
}

# The operator inspect's own query, in its read-only transaction.
read_store_rows() {
	local at_epoch_ms database
	at_epoch_ms="$(epoch_ms_now)"
	database="$(timeout --kill-after=1 "${STORE_READ_TIMEOUT_SECONDS}" "${SCRIPT_DIR}/07-status-controller.sh" --inspect-database 2>/dev/null)" || {
		to_not_recorded "the store's row counts could not be read (exit code $?)"
		return
	}
	jq -c --argjson atEpochMs "${at_epoch_ms}" '{atEpochMs: $atEpochMs, totalRows, authUserRows, groupRows}' <<<"${database}"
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
		--argjson memoryNotRecorded "${replica_memory_not_recorded}" \
		--argjson before "${rows_before}" \
		--argjson after "${rows_after}" \
		'{
      schemaVersion: 1,
      startedAtEpochMs: $startedAtEpochMs,
      endedAtEpochMs: $endedAtEpochMs,
      endedBy: (if $endedAtEpochMs == null then null else $endedBy end),
      sampleIntervalSeconds: $sampleIntervalSeconds,
      replicaMemory: ($memoryNotRecorded // {samples: .}),
      storeRows: {before: $before, after: $after}
    }' 2>/dev/null >"${record_file}.partial" &&
		mv -fT -- "${record_file}.partial" "${record_file}" 2>/dev/null || {
		echo "Could not write ${record_file}." >&2 || true
		exit 1
	}
}

if [[ "${RALLAR_CONTROLLER_ROLE}" != "api" ]]; then
	replica_memory_not_recorded="$(to_not_recorded "this host has the ${RALLAR_CONTROLLER_ROLE} role; the api replicas and their store are on the api host")"
	rows_before="${replica_memory_not_recorded}"
	rows_after="${replica_memory_not_recorded}"
	ended_by="not-an-api-host"
	ended_at="$(epoch_ms_now)"
	write_record
	exit 0
fi

parent_process_id="$(read_parent_process_id)"
rows_after="$(to_not_recorded "the recorder had not ended when this was written")"
rows_before="$(read_store_rows)"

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
		wait "${pause_pid}" || true
		pause_pid=""
	fi
done

rows_after="$(read_store_rows)"
ended_at="$(epoch_ms_now)"
write_record
