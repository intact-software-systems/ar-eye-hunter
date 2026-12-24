#!/usr/bin/env bash
set -Eeuo pipefail

# No trap for TERM: until the stop nothing has been touched, so TERM may end this script at once. The stop belongs to
# 18-fault-api-replica.sh, which replaces this process, so a later TERM reaches that script's own traps.
# A dropped SSH session closes the output; a write to it must then fail and not end the script unnoticed.
trap '' PIPE

POLL_PAUSE_SECONDS=1
POLL_MAX_SECONDS=5
MAX_SECONDS_AFTER_WINDOW_OPENS=3600
# The newest statistics alone. A page sends its own every 5 s, so 200 of them hold every page of a 15-page run many times.
RUN_READ_LIMITS="limitStats=200&limitCommands=0&limitResults=0&limitEvents=0&limitReports=0&limitHeartbeats=0"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"

usage() {
	cat <<EOF_USAGE
Usage: 20-fault-api-replica-in-window.sh --manifest <file> --record <file> --runner-process-id <id>
       20-fault-api-replica-in-window.sh --manifest <file> --check

Runs 18-fault-api-replica.sh inside a run's publishing window, as the manifest's
metadata.apiReplicaFault states: {"unit", "holdSeconds" (1 to ${RALLAR_API_REPLICA_FAULT_MAX_HOLD_SECONDS}), "secondsAfterWindowOpens" (0 to ${MAX_SECONDS_AFTER_WINDOW_OPENS})}.
The window is open when every agent of a role named "...-subscriber" has counted a message, read
once a second from the control server at RALLAR_CONTROL_HTTP_URL with RALLAR_BLACK_BOX_ADMIN_TOKEN.
A read that fails is tried again. --check reads the manifest and ends.

14-run-distributed-recipe.sh starts it beside such a run. Until the stop it touches no unit, and it
ends when TERM asks for it, when the process --runner-process-id names is not its parent (that script
is gone), or when nobody reads its output any more. From the stop on it is 18-fault-api-replica.sh, with that script's record and exit codes.
Exit 2: an invalid argument or an invalid fault in the manifest. No <file> means no stop was tried.
EOF_USAGE
}

refuse_arguments() {
	echo "$1" >&2
	exit 2
}

manifest_file=""
record_file=""
runner_process_id=""
check_only=0
while [[ $# -gt 0 ]]; do
	case "$1" in
	--manifest)
		manifest_file="${2:-}"
		shift 2 || refuse_arguments "--manifest requires a value."
		;;
	--record)
		record_file="${2:-}"
		shift 2 || refuse_arguments "--record requires a value."
		;;
	--runner-process-id)
		runner_process_id="${2:-}"
		shift 2 || refuse_arguments "--runner-process-id requires a value."
		;;
	--check)
		check_only=1
		shift
		;;
	-h | --help)
		usage
		exit 0
		;;
	*) refuse_arguments "Unknown option: $1" ;;
	esac
done
[[ -n "${manifest_file}" ]] || refuse_arguments "Missing required option: --manifest"
[[ "${check_only}" == 1 || -n "${record_file}" ]] || refuse_arguments "Missing required option: --record"
[[ "${check_only}" == 1 || "${runner_process_id}" =~ ^[1-9][0-9]*$ ]] ||
	refuse_arguments "--runner-process-id must be a process id. Received: ${runner_process_id}"
apply_rallar_controller_role || exit 2

read_manifest() {
	jq -r --argjson units "$(jq -cn '$ARGS.positional' --args "${RALLAR_ROLE_APP_SERVICES[@]}")" \
		--argjson maxHold "${RALLAR_API_REPLICA_FAULT_MAX_HOLD_SECONDS}" \
		--argjson maxWait "${MAX_SECONDS_AFTER_WINDOW_OPENS}" \
		"def subscribers: [.targetPolicy.roles // {} | to_entries[] | select(.key | endswith(\"-subscriber\")) | .value[]] | unique;
$1" "${manifest_file}"
}

issues="$(read_manifest '
def is_integer($min; $max): type == "number" and . == floor and . >= $min and . <= $max;
(.metadata.apiReplicaFault
  | if type != "object" then "metadata.apiReplicaFault must be an object." else
      (select(.unit | IN($units[]) | not) | "metadata.apiReplicaFault.unit must be one of: \($units | join(", "))."),
      (select(.holdSeconds | is_integer(1; $maxHold) | not) | "metadata.apiReplicaFault.holdSeconds must be an integer from 1 to \($maxHold)."),
      (select(.secondsAfterWindowOpens | is_integer(0; $maxWait) | not) | "metadata.apiReplicaFault.secondsAfterWindowOpens must be an integer from 0 to \($maxWait).")
    end),
(select(subscribers == []) | "targetPolicy.roles names no subscriber, so nothing shows when the publishing window opens.")')" ||
	refuse_arguments "Could not read the manifest: ${manifest_file}"
[[ -z "${issues}" ]] || refuse_arguments "Invalid api replica fault:"$'\n'"${issues}"
[[ "${check_only}" == 0 ]] || exit 0

unit="$(read_manifest '.metadata.apiReplicaFault.unit')"
hold_seconds="$(read_manifest '.metadata.apiReplicaFault.holdSeconds | floor')"
seconds_after_window_opens="$(read_manifest '.metadata.apiReplicaFault.secondsAfterWindowOpens | floor')"
subscriber_agent_ids="$(read_manifest 'subscribers | tojson')"
run_path_id="$(read_manifest '.controlRunId // .distributedRunId | @uri')"
run_url="${RALLAR_CONTROL_HTTP_URL%/}/runs/${run_path_id}?${RUN_READ_LIMITS}"
curl_args=()
if [[ -n "${RALLAR_BLACK_BOX_ADMIN_TOKEN:-}" ]]; then
	curl_args=(-H "Authorization: Bearer ${RALLAR_BLACK_BOX_ADMIN_TOKEN}")
fi

# The parent changes when the script that started this one is gone. That can be before this one begins, so the runner
# states its own process id: PPID would then name the new parent.
end_without_runner() {
	if [[ "$(<"/proc/$$/status")" != *$'\nPPid:\t'"${runner_process_id}"$'\n'* ]]; then
		echo "The script that started the api replica fault is gone; nothing was stopped." >&2 || true
		exit 1
	fi
}

# Prints true or false. The statistics of a page are its envelope's payload, or inside an envelope of the page's own.
read_window_is_open() {
	local run
	run="$(curl -fsS --max-time "${POLL_MAX_SECONDS}" "${curl_args[@]}" "${run_url}" 2>/dev/null)" || return 1
	jq --argjson subscribers "${subscriber_agent_ids}" '
    [.stats[] | select(((.payload.payload // .payload).counters.messages // 0) > 0) | .agentId] as $counting
    | $subscribers - $counting == []' <<<"${run}" 2>/dev/null
}

window_is_open=false
last_poll_failed=0
until [[ "${window_is_open}" == true ]]; do
	end_without_runner
	if window_is_open="$(read_window_is_open)"; then
		last_poll_failed=0
	elif [[ "${last_poll_failed}" == 0 ]]; then
		last_poll_failed=1
		echo "Could not read the run's statistics for the api replica fault; trying again every second." >&2 || true
	fi
	[[ "${window_is_open}" == true ]] || sleep "${POLL_PAUSE_SECONDS}"
done

stop_at_epoch_ms=$(($(epoch_ms_now) + seconds_after_window_opens * 1000))
echo "The publishing window is open; stopping ${unit} in ${seconds_after_window_opens} s." || true
while (($(epoch_ms_now) < stop_at_epoch_ms)); do
	end_without_runner
	sleep "${POLL_PAUSE_SECONDS}"
done

end_without_runner
# The last write before the stop is the test of whether anyone still follows the run.
echo "Starting the api replica fault: ${unit} for ${hold_seconds} s." 2>/dev/null || exit 1
exec "${SCRIPT_DIR}/18-fault-api-replica.sh" --unit "${unit}" --hold-seconds "${hold_seconds}" --record "${record_file}"
