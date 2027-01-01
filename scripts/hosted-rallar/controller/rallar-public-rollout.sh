#!/usr/bin/env bash

# Runs 08-rollout-controller.sh for a workflow run of this public repository, whose log everybody can read. The rollout
# ends by printing the state of the services with their own log lines; that part stays in the file on the host. tee keeps
# reading when the connection is lost or the run is cancelled; without that, the rollout would die at its next line of
# output and could leave the services stopped. The controller lock comes first, because another rollout still writes the
# file while it holds the lock. The settings of the GitHub secrets are removed here, because the requested commit can have
# a rollout that does not know them.
run_rallar_public_rollout() (
	source ./rallar-controller-lock.sh
	rallar_lock_controller
	trap 'rm -f -- ./server-settings.env' EXIT
	rollout_log="${HOME}/rallar-controller-rollout.log"
	install -m 0600 /dev/null "${rollout_log}"
	./08-rollout-controller.sh 2>&1 |
		tee --output-error=warn-nopipe "${rollout_log}" |
		sed -u '/^==> Service status$/,/^Rollout complete: /{/^Rollout complete: /!d}' || {
			status=$?
			echo "The rollout failed. Its full output is on the server in ~/rallar-controller-rollout.log." >&2
			exit "${status}"
		}
)
