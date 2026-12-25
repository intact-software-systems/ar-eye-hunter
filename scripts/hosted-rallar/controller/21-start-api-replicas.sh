#!/usr/bin/env bash
set -Eeuo pipefail

# 18-fault-api-replica.sh holds the controller lock for its hold (at most 300 s), its health wait (at most 90 s as
# 20-fault-api-replica-in-window.sh starts it) and the time a unit takes to stop; it may still run after a dropped SSH session.
DEFAULT_LOCK_WAIT_SECONDS=600

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-controller-lock.sh"

usage() {
	cat <<EOF_USAGE
Usage: 21-start-api-replicas.sh [--lock-wait-seconds <1 to 3600>]

Starts every api-v1 replica unit, for a fault whose own restore did not run because it was killed.
A deploy or a rollout holds the units down on purpose under the controller lock, and a fault may still
hold it, so this waits for the lock first (default ${DEFAULT_LOCK_WAIT_SECONDS} s). Exit 1: the lock did not become free, and
nothing was started; or a replica does not run after its start, and the others were started.
EOF_USAGE
}

refuse_arguments() {
	echo "$1" >&2
	usage >&2
	exit 2
}

lock_wait_seconds="${DEFAULT_LOCK_WAIT_SECONDS}"
while [[ $# -gt 0 ]]; do
	case "$1" in
	--lock-wait-seconds)
		lock_wait_seconds="${2:-}"
		shift 2 || refuse_arguments "--lock-wait-seconds requires a value."
		;;
	-h | --help)
		usage
		exit 0
		;;
	*) refuse_arguments "Unknown option: $1" ;;
	esac
done
if ! [[ "${lock_wait_seconds}" =~ ^[1-9][0-9]{0,3}$ ]] || ((lock_wait_seconds > 3600)); then
	refuse_arguments "--lock-wait-seconds must be an integer from 1 to 3600. Received: ${lock_wait_seconds}"
fi

if [[ "$(id -u)" != "0" ]]; then
	echo "Run this script as root." >&2
	exit 1
fi

rallar_lock_controller "${lock_wait_seconds}" || {
	echo "The controller lock was not free within ${lock_wait_seconds} s; no api replica was started." >&2
	exit 1
}

exit_code=0
while IFS= read -r api_replica_service; do
	# A unit whose start condition is not met ends its start without an error, so its state is asked for as well.
	if systemctl start -- "${api_replica_service}" && systemctl is-active --quiet -- "${api_replica_service}"; then
		echo "${api_replica_service} is running."
	else
		echo "${api_replica_service} is not running after its start." >&2
		exit_code=1
	fi
done < <(rallar_api_replica_services)
exit "${exit_code}"
