#!/usr/bin/env bash

# What an undo of the API needs to know from the rollouts: which of them completed, and whether later ones are on hold.
# 08-rollout-controller.sh reads and writes both under the controller lock; 25-undo-api-rollout.sh sets and ends the hold.
# A caller loads rallar-build-folders.sh first, which names the file of the hold.

# The settings that a build's pages were built with, beside its packages.
RALLAR_API_PAGE_SETTINGS_FILE=node_modules/.rallar-black-box-spa.env

# One line for each completed rollout, the running one last: the name of the build's folder, which begins with the
# commit, and the fingerprint of what the rollout installed and built in it.
rallar_completed_api_rollouts_file() {
	printf '%s/completed-api-rollouts' "${RALLAR_CONTROLLER_LOCK_ROOT:-/var/lib/rallar-controller}"
}

# One sum over the name, mode and size of each file of the packages and the pages, which git does not know. Caches that
# a tool writes later do not count.
compute_rallar_api_build_fingerprint() (
	set -o pipefail
	cd -- "$1" && find . \( -path '*/node_modules/*' -o -path './apps/*/dist/*' \) ! -type d \
		! -path '*/node_modules/.cache/*' ! -path '*/node_modules/.vite*' -printf '%m %s %p %l\n' | LC_ALL=C sort | sha256sum | cut -d ' ' -f 1
)

# A commit that completes again ends the list at its old place, so the next undo goes further back instead of to the
# build it just left. A build that is not on main is a trial and no place to go back to, and the rollout script of a commit
# from before this file cannot carry out an undo.
note_completed_rallar_api_rollout() {
	local clone_dir="$1" build_dir="$2" commit fingerprint file
	commit="$(git -C "${build_dir}" rev-parse HEAD)" || return 1
	git -C "${clone_dir}" merge-base --is-ancestor "${commit}" origin/main || return 0
	git -C "${clone_dir}" cat-file -e "${commit}:scripts/hosted-rallar/controller/rallar-api-hold.sh" || return 0
	cp -- "${RALLAR_BLACK_BOX_SPA_ENV_FILE}" "${build_dir}/${RALLAR_API_PAGE_SETTINGS_FILE}" || return 1
	fingerprint="$(compute_rallar_api_build_fingerprint "${build_dir}")" || return 1
	file="$(rallar_completed_api_rollouts_file)"
	touch "${file}"
	{
		sed "/^${commit}-/,\$d" "${file}"
		printf '%s %s\n' "${build_dir##*/}" "${fingerprint}"
	} | tail -n 20 >"${file}.new" || return 1
	mv -f -- "${file}.new" "${file}"
}

# Prints the commit that completed before the given one, or nothing. A commit without a note never completed, or is not
# on main: then the last one that did is the one before.
read_rallar_api_rollout_before() {
	local commit="$1" file
	file="$(rallar_completed_api_rollouts_file)"
	[[ -e "${file}" ]] || return 0
	sed "/^${commit}-/,\$d" "${file}" | tail -n 1 | cut -c 1-40
}

# Prints the folder in which the commit completed its rollout, when everything in it is still as it was then. Otherwise it
# fails, and the commit must be built again.
read_kept_rallar_api_build_dir() {
	local commit="$1" file folder_name fingerprint build_dir
	file="$(rallar_completed_api_rollouts_file)"
	[[ -n "${commit}" && -e "${file}" ]] || return 1
	read -r folder_name fingerprint < <(grep "^${commit}-" "${file}") || return 1
	build_dir="${RALLAR_BUILDS_DIR}/${folder_name}"
	# Without its .git file git would look at the folders above.
	[[ -f "${build_dir}/.git" && "$(git -C "${build_dir}" rev-parse HEAD)" == "${commit}" ]] || return 1
	[[ "$(read_rallar_build_changes "${build_dir}" || echo unreadable)" == '' ]] || return 1
	[[ "$(compute_rallar_api_build_fingerprint "${build_dir}")" == "${fingerprint}" ]] || return 1
	printf '%s\n' "${build_dir}"
}

# Prints the folders that a rollout must leave for an undo: the build before the running one. When the rollout starts a
# build that is kept already, or has lost the one before, there is room for the build further back too.
read_rallar_api_builds_to_keep() {
	local running_commit="$1" new_commit="$2" starts_kept_build="$3" build_dir
	if build_dir="$(read_kept_rallar_api_build_dir "$(read_rallar_api_rollout_before "${running_commit}")")"; then
		printf '%s\n' "${build_dir}"
		[[ "${starts_kept_build}" == 1 ]] || return 0
	fi
	read_kept_rallar_api_build_dir "$(read_rallar_api_rollout_before "${new_commit}")" || true
}

# The hold is a file in the folder of the running build that names the one commit that may still roll out. A rollout
# script from before the hold existed refuses it too, as a change that somebody made to the running build.
# Its second line names the commit that an undo leaves, until that undo has completed. The file comes in place whole.
hold_rallar_api_rollouts() {
	local build_dir="$1" commit="$2" left_commit="${3:-}"
	local incomplete="${build_dir%/*}/.${RALLAR_API_HOLD_FILE}.new"
	printf '%s\n' "${commit}" ${left_commit:+"${left_commit}"} >"${incomplete}" &&
		mv -f -- "${incomplete}" "${build_dir}/${RALLAR_API_HOLD_FILE}"
}

# Prints the commit that an undo leaves which ended after the servers' units changed, so its target runs, or should.
read_rallar_api_undo_to_complete() {
	local build_dir="$1" running_commit="$2" held_commit='' left_commit=''
	is_rallar_api_on_hold "${build_dir}" || return 0
	{ read -r held_commit && read -r left_commit; } <"${build_dir}/${RALLAR_API_HOLD_FILE}" || return 0
	[[ "${held_commit}" != "${running_commit}" ]] || printf '%s\n' "${left_commit}"
}

complete_rallar_api_undo() {
	local build_dir="$1" commit="$2"
	! is_rallar_api_on_hold "${build_dir}" || hold_rallar_api_rollouts "${build_dir}" "${commit}"
}

# An undo that did not complete leaves the note of the commit it was leaving. That note goes before the hold does, so that
# no later undo returns to it, whether or not the rollout that follows completes.
release_rallar_api_rollouts() {
	local build_dir="$1" left_commit file
	left_commit="$(sed -n 2p "${build_dir}/${RALLAR_API_HOLD_FILE}")" || return 1
	file="$(rallar_completed_api_rollouts_file)"
	if [[ -n "${left_commit}" && -e "${file}" ]]; then
		sed "/^${left_commit}-/d" "${file}" >"${file}.new" && mv -f -- "${file}.new" "${file}" || return 1
	fi
	rm -- "${build_dir:?}/${RALLAR_API_HOLD_FILE:?}"
}

is_rallar_api_on_hold() {
	[[ -e "$1/${RALLAR_API_HOLD_FILE}" ]]
}

# The hold goes along with a rollout that it lets through.
carry_rallar_api_hold() {
	local running_build_dir="$1" new_build_dir="$2"
	[[ "${running_build_dir}" == "${new_build_dir}" ]] || ! is_rallar_api_on_hold "${running_build_dir}" ||
		cp -- "${running_build_dir}/${RALLAR_API_HOLD_FILE}" "${new_build_dir}/"
}

# The workflows put the text of each RALLAR_RUN_SUMMARY line on the page of their run.
require_rallar_api_rollout_allowed() {
	local build_dir="$1" commit="$2" held_commit text
	is_rallar_api_on_hold "${build_dir}" || return 0
	read -r held_commit <"${build_dir}/${RALLAR_API_HOLD_FILE}"
	[[ "${commit}" != "${held_commit}" ]] || return 0
	text="API rollouts are on hold, so nothing was rolled out. Commit \`${commit}\` did not reach the API. To bring the newest commit of \`main\` to it: Actions, **Undo API Update**, \`release the hold\`."
	echo "RALLAR_API_ROLLOUTS_HELD=${held_commit}"
	echo "RALLAR_RUN_SUMMARY=${text}"
	echo "::warning title=API rollouts are on hold::${text}"
	return 1
}
