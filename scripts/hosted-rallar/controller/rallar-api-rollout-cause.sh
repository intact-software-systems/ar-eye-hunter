#!/usr/bin/env bash

# Whether a distributed run rolls the API out, which stops and starts every replica. The runner workflow decides by
# this on the host, with the copy of its own commit, since the revision it runs can be older than this file;
# dispatch-distributed-recipe.sh states the same decision before the dispatch.

RALLAR_API_ENV_FILE="${RALLAR_API_ENV_FILE:-/etc/rallar/api-v1.env}"

# Every answer read_rallar_api_server_timing can give.
RALLAR_API_SERVER_TIMINGS=(false true unknown)

# The API's timing lines default on, so an env file without the key runs instrumented.
read_rallar_api_server_timing() {
	local value
	if [[ ! -r "${RALLAR_API_ENV_FILE}" ]]; then
		echo unknown
		return 0
	fi
	value="$(grep -E '^RALLAR_TIMING_LOGS=' "${RALLAR_API_ENV_FILE}" | tail -n 1 | cut -d= -f2- || true)"
	case "${value}" in
	0 | false) echo false ;;
	*) echo true ;;
	esac
}

# Prints why the run rolls the API out, or nothing when it does not.
resolve_rallar_api_rollout_cause() {
	local operator_phase="$1"
	local rollout_before_run="$2"
	local requested_server_timing="$3"
	local api_server_timing="$4"

	if [[ "${operator_phase}" == "run" ]]; then
		return 0
	fi
	case "${rollout_before_run}" in
	1 | true | yes | on)
		echo "rollout_before_run is true"
		return 0
		;;
	esac
	if [[ "${api_server_timing}" != "${requested_server_timing}" ]]; then
		echo "the API runs with server timing ${api_server_timing}, but server_timing is ${requested_server_timing}"
	fi
}
