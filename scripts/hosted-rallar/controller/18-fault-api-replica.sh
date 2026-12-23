#!/usr/bin/env bash
set -Eeuo pipefail

# Output goes to a caller that may have gone away (a dropped SSH session closes both pipes), so a line that cannot
# be written never ends the script: the PIPE signal is ignored and say discards the write error.
trap '' PIPE
say() {
	echo "$1" 2>/dev/null || true
}

# A refusal this script decides before it takes the lock: nothing was touched and no record is written.
refuse_preflight() {
	say "$1" >&2
	exit 2
}

[[ "$(id -u)" == "0" ]] || refuse_preflight "Run this script as root."

# The controller lock is held for the whole hold, so no deploy or rollout starts during it.
MAX_HOLD_SECONDS=300
# One health attempt is a request curl gives up on after HEALTH_REQUEST_MAX_SECONDS, then wait_for_url_attempts' 1 s pause.
DEFAULT_HEALTH_ATTEMPTS=30
MAX_HEALTH_ATTEMPTS=60
HEALTH_REQUEST_MAX_SECONDS=2

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-controller-lock.sh"

unit=""
hold_seconds=""
health_attempts="${DEFAULT_HEALTH_ATTEMPTS}"
record_file=""

usage() {
	cat <<EOF_USAGE
Usage: 18-fault-api-replica.sh --unit <api replica unit> --hold-seconds <n> --record <file>
         [--health-attempts <n>]

Stops one api-v1 replica unit of the api role with systemctl stop (the unit's graceful shutdown),
keeps it down for the hold (1 to ${MAX_HOLD_SECONDS} s), starts it, and asks that replica's own loopback port for
GET /api/config up to --health-attempts times (1 to ${MAX_HEALTH_ATTEMPTS}, default ${DEFAULT_HEALTH_ATTEMPTS}). One attempt is a request given
up after ${HEALTH_REQUEST_MAX_SECONDS} s, then a 1 s pause, so the health wait is at most $((HEALTH_REQUEST_MAX_SECONDS + 1)) s per attempt.

Exit 2, before any systemctl call and with no record: a caller that is not root, an invalid
argument, an invalid RALLAR_CONTROLLER_ROLE, a unit the role does not list, a role or environment
that lists anything but api replica units, a replica with no port, a missing systemctl, curl, jq
or flock, a record path that is a symbolic link or an existing file that is not a regular file, or
a record file that cannot be written.

Every later exit writes <file>: unit, port, holdSeconds, stopMode ("graceful"), the epoch
milliseconds stopRequestedAtEpochMs, stoppedAtEpochMs, startedAtEpochMs and healthyAtEpochMs
(null for a step not reached), and outcome:
  refused      exit 3; the controller lock was held or an api replica was not active; nothing stopped
  recovered    exit 0; the replica answered after its start
  unhealthy    exit 1; the replica was started and did not answer within the health wait
  interrupted  exit 129, 130 or 143; a HUP, INT or TERM signal ended the run
  failed       non-zero; a stop or start failed, the record could not be written, or another
               signal that ends the script (USR1, USR2, ALRM) arrived
Once the stop has been asked for, each of these starts every api replica unit before it exits.
A KILL signal, an out-of-memory kill or a reboot runs none of this.
EOF_USAGE
}

refuse_arguments() {
	usage >&2 || true
	refuse_preflight "$1"
}

require_option_value() {
	if [[ "$#" -lt 2 || -z "${2:-}" ]]; then
		refuse_arguments "$1 requires a value."
	fi
}

require_integer_between() {
	local option="$1" value="$2" minimum="$3" maximum="$4"
	if ! [[ "${value}" =~ ^[0-9]{1,4}$ ]] || ((10#${value} < minimum || 10#${value} > maximum)); then
		refuse_arguments "${option} must be an integer from ${minimum} to ${maximum}. Received: ${value}"
	fi
}

while [[ $# -gt 0 ]]; do
	case "$1" in
	--unit)
		require_option_value "$@"
		unit="$2"
		shift 2
		;;
	--hold-seconds)
		require_option_value "$@"
		hold_seconds="$2"
		shift 2
		;;
	--health-attempts)
		require_option_value "$@"
		health_attempts="$2"
		shift 2
		;;
	--record)
		require_option_value "$@"
		record_file="$2"
		shift 2
		;;
	-h | --help)
		usage
		exit 0
		;;
	*)
		refuse_arguments "Unknown option: $1"
		;;
	esac
done

[[ -n "${unit}" ]] || refuse_arguments "Missing required option: --unit"
[[ -n "${hold_seconds}" ]] || refuse_arguments "Missing required option: --hold-seconds"
[[ -n "${record_file}" ]] || refuse_arguments "Missing required option: --record"
require_integer_between --hold-seconds "${hold_seconds}" 1 "${MAX_HOLD_SECONDS}"
require_integer_between --health-attempts "${health_attempts}" 1 "${MAX_HEALTH_ATTEMPTS}"
hold_seconds=$((10#${hold_seconds}))
health_attempts=$((10#${health_attempts}))

apply_rallar_controller_role || exit 2
# Every unit this script may stop or start is checked here: a role or an environment that lists any other unit is refused.
for api_replica_service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
	if ! is_rallar_api_replica_unit "${api_replica_service}"; then
		refuse_arguments "The ${RALLAR_CONTROLLER_ROLE} role lists a unit that is not an api replica unit: ${api_replica_service}"
	fi
done

# The replica's port is the one at its unit's position, as write_rallar_api_replica_units pairs them.
unit_is_listed=0
unit_port=""
for replica_index in "${!RALLAR_ROLE_APP_SERVICES[@]}"; do
	if [[ "${RALLAR_ROLE_APP_SERVICES[${replica_index}]}" == "${unit}" ]]; then
		unit_is_listed=1
		unit_port="${RALLAR_API_REPLICA_PORTS[${replica_index}]:-}"
	fi
done
if [[ "${unit_is_listed}" == "0" ]]; then
	refuse_arguments "Not an api replica unit of this role: ${unit}. Expected one of: ${RALLAR_ROLE_APP_SERVICES[*]}"
fi
if ! [[ "${unit_port}" =~ ^[0-9]{1,5}$ ]]; then
	refuse_arguments "No loopback port is configured for ${unit}. RALLAR_API_REPLICA_PORTS is: ${RALLAR_API_REPLICA_PORTS[*]}"
fi

for command_name in systemctl curl jq flock; do
	if ! command -v "${command_name}" >/dev/null 2>&1; then
		refuse_preflight "Missing required command: ${command_name}"
	fi
done
# The record is written as root, so only a regular file at the path itself, or nothing, is written through.
if [[ -L "${record_file}" || (-e "${record_file}" && ! -f "${record_file}") ]]; then
	refuse_arguments "--record must name a regular file or a path that does not exist yet: ${record_file}"
fi
# Emptying the record now proves it can be written before anything is stopped, and leaves no earlier run's record
# to be read as this one's.
if ! { mkdir -p "$(dirname -- "${record_file}")" && : >"${record_file}"; } 2>/dev/null; then
	refuse_arguments "Cannot write the record: ${record_file}"
fi

# Not date +%s%3N: the date of Ubuntu 26.04 prints the milliseconds without their leading zeros. EPOCHREALTIME always
# has six digits after the separator, which is the locale's.
epoch_ms_now() {
	local epoch_us="${EPOCHREALTIME//[!0-9]/}"
	echo "${epoch_us%???}"
}

stop_requested_at=""
stopped_at=""
started_at=""
healthy_at=""
outcome="failed"
pause_pid=""

# systemctl stop is the unit's own graceful shutdown, so the record says so: this fault is not a crash.
write_fault_record() {
	jq -n \
		--arg unit "${unit}" \
		--argjson port "${unit_port}" \
		--argjson holdSeconds "${hold_seconds}" \
		--argjson stopRequestedAtEpochMs "${stop_requested_at:-null}" \
		--argjson stoppedAtEpochMs "${stopped_at:-null}" \
		--argjson startedAtEpochMs "${started_at:-null}" \
		--argjson healthyAtEpochMs "${healthy_at:-null}" \
		--arg outcome "${outcome}" \
		'{
      unit: $unit,
      port: $port,
      holdSeconds: $holdSeconds,
      stopMode: "graceful",
      stopRequestedAtEpochMs: $stopRequestedAtEpochMs,
      stoppedAtEpochMs: $stoppedAtEpochMs,
      startedAtEpochMs: $startedAtEpochMs,
      healthyAtEpochMs: $healthyAtEpochMs,
      outcome: $outcome
    }' >"${record_file}"
}

# Ends the script with the given status: on every exit and on a HUP, INT or TERM signal; a KILL signal or a reboot
# runs nothing. Its first act is to ignore those signals, so one that follows cannot end the starts. It starts the
# replicas only after this script asked for a stop: before that it stopped nothing, and a rollout may hold them down.
restore_every_api_replica() {
	trap '' TERM INT HUP
	trap - EXIT
	set +e
	local status="$1" api_replica_service
	if [[ -n "${pause_pid}" ]]; then
		kill "${pause_pid}" 2>/dev/null
	fi
	if [[ -n "${stop_requested_at}" ]]; then
		say "Starting every api replica unit."
		for api_replica_service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
			if ! systemctl start -- "${api_replica_service}"; then
				say "Could not start ${api_replica_service}." >&2
				outcome="failed"
			elif [[ "${api_replica_service}" == "${unit}" && -z "${started_at}" ]]; then
				started_at="$(epoch_ms_now)"
			fi
		done
	fi
	if ! write_fault_record; then
		say "Could not write the fault record: ${record_file}" >&2
		outcome="failed"
	fi
	if [[ "${outcome}" == "failed" && "${status}" == "0" ]]; then
		status=1
	fi
	say "Fault outcome: ${outcome}. Record: ${record_file}"
	exit "${status}"
}

# A signal reaches the script only between commands, so the hold waits on a background sleep. The sleep outlives
# a killed script, so it gets no copy of the controller lock (descriptor 9) or of the output: it would keep the
# lock held, and a caller that reads the output to its end waiting.
pause_for() {
	sleep "$1" 9>&- >/dev/null 2>&1 &
	pause_pid=$!
	wait "${pause_pid}"
	pause_pid=""
}

# A refusal for the lock or the fleet's state: nothing was stopped, and the record says so.
refuse_fault() {
	outcome="refused"
	say "$1" >&2
	exit 3
}

# Restores directly, not through the exit trap: a signal can arrive when that trap has already begun, where an
# exit would end the script without the restore.
interrupt_fault() {
	outcome="interrupted"
	restore_every_api_replica "$1"
}

trap 'restore_every_api_replica "$?"' EXIT
trap 'interrupt_fault 143' TERM
trap 'interrupt_fault 130' INT
trap 'interrupt_fault 129' HUP

# A deploy or a rollout stops and starts these units under this lock, and so does another run of this script.
rallar_lock_controller || refuse_fault "The controller lock is held by a deploy, a rollout or another fault; nothing was stopped."
# One replica down is all the fleet is asked to tolerate, and a target that is already down measures nothing.
for api_replica_service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
	if ! systemctl is-active --quiet -- "${api_replica_service}"; then
		refuse_fault "${api_replica_service} is not active; every api replica must be active before one is stopped."
	fi
done

say "Stopping ${unit} for ${hold_seconds} s."
stop_requested_at="$(epoch_ms_now)"
# One command, so a signal that arrives during the stop is acted on only after a stop that returned is recorded.
stopped_at="$(systemctl stop -- "${unit}" >/dev/null && epoch_ms_now)"
pause_for "${hold_seconds}"

say "Starting ${unit}."
started_at="$(systemctl start -- "${unit}" >/dev/null && epoch_ms_now)"

if wait_for_url_attempts "${health_attempts}" "API-v1 config ${unit_port}" "http://${RALLAR_API_REPLICA_HOSTNAME}:${unit_port}/api/config" \
	--max-time "${HEALTH_REQUEST_MAX_SECONDS}"; then
	healthy_at="$(epoch_ms_now)"
	outcome="recovered"
else
	outcome="unhealthy"
	exit 1
fi
