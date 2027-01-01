#!/usr/bin/env bash

# The folder of each build. RALLAR_CHECKOUT_DIR is the host's one git clone; every rollout adds a worktree of it in a
# new folder below RALLAR_BUILDS_DIR and installs there, so the build that runs keeps its files and packages until
# the new one starts. The role's units name the folder they run from, and nothing else records it.
# A workflow streams this file without the files beside it.

RALLAR_BUILDS_DIR="${RALLAR_BUILDS_DIR:-/opt/rallar/releases}"

# The file in the folder of the running API build that holds later rollouts (rallar-api-hold.sh).
RALLAR_API_HOLD_FILE=API-ROLLOUTS-ARE-ON-HOLD

# Root runs git here on folders that belong to the rallar user, and each build has another path.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0='*'

# Prints the folder of the build the role's first unit starts, with its drop-in files: a build's own folder, or the
# clone on a host that was last rolled out by a commit from before each build had one.
read_rallar_running_build_dir() {
	local unit_path="${RALLAR_SYSTEMD_UNIT_DIR:-/etc/systemd/system}/${RALLAR_ROLE_APP_SERVICES[0]}" app_dir
	local drop_ins=("${unit_path}.d"/*.conf)
	[[ -e "${drop_ins[0]}" ]] || drop_ins=()
	# The last one counts. A leading "-" lets systemd start without the folder.
	app_dir="$(sed -n 's/^WorkingDirectory=-\{0,1\}//p' "${unit_path}" "${drop_ins[@]}" | tail -n 1)" || app_dir=''
	if [[ "${app_dir}" != /*/apps/* ]]; then
		echo "${unit_path} names no build of the role ${RALLAR_CONTROLLER_ROLE}. Set RALLAR_CONTROLLER_ROLE to this host's role: api, control or games. Only a host without any build needs 02-deploy-controller.sh first, with that role." >&2
		return 1
	fi
	printf '%s\n' "${app_dir%/apps/*}"
}

# What somebody changed in a build's own files. The hold is not such a change.
read_rallar_build_changes() {
	git --no-optional-locks -C "$1" status --porcelain -- . ":(exclude)${RALLAR_API_HOLD_FILE}"
}

# Adds a folder for a commit and sets RALLAR_BUILD_DIR to it. The folder is always new, also for a commit that has one,
# because its packages may be the ones a server runs from.
create_rallar_build_dir() {
	local clone_dir="$1" commit="$2"
	install -d -m 0755 "${RALLAR_BUILDS_DIR}" || return 1
	RALLAR_BUILD_DIR="$(mktemp -d "${RALLAR_BUILDS_DIR}/${commit}-XXXXXX")" || return 1
	chmod 0755 "${RALLAR_BUILD_DIR}" || return 1
	git -C "${clone_dir}" worktree add --quiet --detach "${RALLAR_BUILD_DIR}" "${commit}" || return 1
	chown -R rallar:rallar "${RALLAR_BUILD_DIR}"
}

# Whether a unit file names the text in any line, or a process works in a folder whose path has it. Units that cannot
# be read count as in use, and so does a process that lives and does not show its folder: root normally sees each.
is_rallar_folder_in_use() {
	local folder_text="$1" unit_dir="${RALLAR_SYSTEMD_UNIT_DIR:-/etc/systemd/system}" grep_status=0 process_dir work_dir is_any_shown=0
	grep -rqF -- "${folder_text}" "${unit_dir}" || grep_status=$?
	[[ "${grep_status}" == 1 ]] || return 0
	# One process at a time: the readlink of Ubuntu 26.04 stops at the first of several paths it cannot read.
	for process_dir in "${RALLAR_PROCESS_DIR:-/proc}"/[0-9]*; do
		if work_dir="$(readlink -- "${process_dir}/cwd")"; then
			is_any_shown=1
			[[ "${work_dir}" != *"${folder_text}"* ]] || return 0
		elif ! has_rallar_process_ended "${process_dir}"; then
			echo "::warning::Process ${process_dir##*/} does not show the folder it works in." >&2
			return 0
		fi
	done
	[[ "${is_any_shown}" == 0 ]] || return 1
	echo '::warning::No process shows the folder it works in.' >&2
	return 0
}

# A process that ended has no entry any more, or is a zombie (Z) or dead (X) until its parent asks for its result.
has_rallar_process_ended() {
	grep -qs '^State:[[:space:]]*[ZX]' "$1/status" || [[ ! -e "$1" ]]
}

# Removes the build folders no unit and no process uses, but for those named after the clone, and the clone's own packages
# once nothing runs from the clone. It only takes folders named like a build, and git removes nothing but a worktree of this clone; rmdir takes
# the empty folder of a rollout that was killed before git knew it. A folder that stays costs disk space, so it does
# not end the rollout.
remove_unused_rallar_builds() {
	local clone_dir="$1" build_dir build_name
	local kept_build_dirs=" ${*:2} "
	# A removal that was killed can leave a worktree without its .git file, which git removes only after a repair.
	git -C "${clone_dir}" worktree repair || echo "::warning::Could not repair the worktrees of ${clone_dir}." >&2
	for build_dir in "${RALLAR_BUILDS_DIR}"/*; do
		build_name="${build_dir##*/}"
		[[ "${build_name}" =~ ^[0-9a-f]{40}-[A-Za-z0-9]{6}$ && -d "${build_dir}" && ! -L "${build_dir}" ]] || continue
		if is_rallar_folder_in_use "${build_name}"; then
			echo "Kept ${build_dir}: in use."
		elif [[ "${kept_build_dirs}" == *" ${build_dir} "* ]]; then
			echo "Kept ${build_dir}: an undo returns to it."
		elif rmdir -- "${build_dir}" 2>/dev/null || git -C "${clone_dir}" worktree remove --force --force "${build_dir}"; then
			echo "Removed ${build_dir}."
		else
			echo "::warning::Could not remove the unused build folder ${build_dir}." >&2
		fi
	done
	if ! is_rallar_folder_in_use "${clone_dir}"; then
		rm -rf -- "${clone_dir:?}/node_modules"
	fi
}
