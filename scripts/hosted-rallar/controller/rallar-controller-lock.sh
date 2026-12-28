#!/usr/bin/env bash

# The flock serializes controller mutations (deploy, rollout and an api replica fault). Without an argument a held lock is
# refused at once; an argument is the number of seconds to wait for it.
rallar_lock_controller() {
	local wait_seconds="${1:-0}"
	local root="${RALLAR_CONTROLLER_LOCK_ROOT:-/var/lib/rallar-controller}"
	mkdir -p "${root}"
	if [[ "${RALLAR_CONTROLLER_LOCK_HELD:-}" == 1 ]]; then
		[[ "$(readlink /proc/self/fd/9)" == "${root}/controller.lock" ]] || return 1
		flock -n 9 || return 1
	else
		exec 9>"${root}/controller.lock"
		flock -w "${wait_seconds}" 9 || {
			echo 'Controller mutation already in progress.' >&2
			return 1
		}
		export RALLAR_CONTROLLER_LOCK_HELD=1
	fi
}
