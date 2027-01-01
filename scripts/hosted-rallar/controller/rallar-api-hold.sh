#!/usr/bin/env bash

# What an undo of the API needs to know from the rollouts: which of them completed, and whether later ones are on hold.
# 08-rollout-controller.sh reads and writes both under the controller lock; 25-undo-api-rollout.sh sets and ends the hold.
# A caller loads rallar-build-folders.sh first, which names the file of the hold.

# One commit for each completed rollout, the running one last.
rallar_completed_api_rollouts_file() {
	printf '%s/completed-api-rollouts' "${RALLAR_CONTROLLER_LOCK_ROOT:-/var/lib/rallar-controller}"
}

# A commit that completes again ends the list at its old place, so the next undo goes further back instead of to the
# build it just left. A build that is not on main is a trial and no place to go back to.
note_completed_rallar_api_rollout() {
	local clone_dir="$1" commit="$2" file
	git -C "${clone_dir}" merge-base --is-ancestor "${commit}" origin/main || return 0
	file="$(rallar_completed_api_rollouts_file)"
	touch "${file}"
	{
		sed "/^${commit}\$/,\$d" "${file}"
		printf '%s\n' "${commit}"
	} | tail -n 20 >"${file}.new" || return 1
	mv -f -- "${file}.new" "${file}"
}

# Prints the commit that completed before the running one, or nothing. A running commit without a note never completed,
# or is not on main: then the last one that did is the one before.
read_rallar_api_rollout_before() {
	local running_commit="$1" file
	file="$(rallar_completed_api_rollouts_file)"
	[[ -e "${file}" ]] || return 0
	sed "/^${running_commit}\$/,\$d" "${file}" | tail -n 1
}

# The hold is a file in the folder of the running build that names the one commit that may still roll out. A rollout
# script from before the hold existed refuses it too, as a change that somebody made to the running build.
hold_rallar_api_rollouts() {
	local build_dir="$1" commit="$2"
	printf '%s\n' "${commit}" >"${build_dir}/${RALLAR_API_HOLD_FILE}"
}

release_rallar_api_rollouts() {
	rm -- "${1:?}/${RALLAR_API_HOLD_FILE:?}"
}

is_rallar_api_on_hold() {
	[[ -e "$1/${RALLAR_API_HOLD_FILE}" ]]
}

# The hold goes along with a rollout that it lets through.
carry_rallar_api_hold() {
	local running_build_dir="$1" new_build_dir="$2"
	! is_rallar_api_on_hold "${running_build_dir}" ||
		cp -- "${running_build_dir}/${RALLAR_API_HOLD_FILE}" "${new_build_dir}/"
}

# The workflows put the text of each RALLAR_RUN_SUMMARY line on the page of their run.
require_rallar_api_rollout_allowed() {
	local build_dir="$1" commit="$2" held_commit text
	is_rallar_api_on_hold "${build_dir}" || return 0
	held_commit="$(<"${build_dir}/${RALLAR_API_HOLD_FILE}")"
	[[ "${commit}" != "${held_commit}" ]] || return 0
	text="API rollouts are on hold, so nothing was rolled out. Commit \`${commit}\` did not reach the API. To bring the newest commit of \`main\` to it: Actions, **Undo API Update**, \`release the hold\`."
	echo "RALLAR_API_ROLLOUTS_HELD=${held_commit}"
	echo "RALLAR_RUN_SUMMARY=${text}"
	echo "::warning title=API rollouts are on hold::${text}"
	return 1
}
