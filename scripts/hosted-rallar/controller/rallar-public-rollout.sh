#!/usr/bin/env bash

# Runs 08-rollout-controller.sh, or the command after the first argument, for a workflow run of this public repository, whose log everybody can read. The rollout
# ends by printing the state of the services with their own log lines; that part stays in the file on the host. tee keeps
# reading when the connection is lost or the run is cancelled; without that, the rollout would die at its next line of
# output and could leave the services stopped. The controller lock comes first, because another rollout still writes the
# file while it holds the lock. The first argument is the number of seconds to wait for it. The line after it ends a run that was
# cancelled while it waited: nobody reads what it says.
run_rallar_public_rollout() (
	local wait_seconds="${1:-0}"
	shift || true
	source ./rallar-controller-lock.sh
	rallar_lock_controller "${wait_seconds}"
	echo 'The controller lock is taken.'
	rollout_log="${HOME}/rallar-controller-rollout.log"
	install -m 0600 /dev/null "${rollout_log}"
	"${@:-./08-rollout-controller.sh}" 2>&1 |
		tee --output-error=warn-nopipe "${rollout_log}" |
		sed -u '/^==> Service status$/,/^Rollout complete: /{/^Rollout complete: /!d}' || {
			status=$?
			grep -q '^RALLAR_API_ROLLOUTS_HELD=' "${rollout_log}" ||
				echo "The rollout failed. Its full output is on the server in ~/rallar-controller-rollout.log." >&2
			exit "${status}"
		}
)
