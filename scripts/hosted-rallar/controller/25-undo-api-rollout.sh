#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-controller-lock.sh"
source "${SCRIPT_DIR}/rallar-build-folders.sh"
source "${SCRIPT_DIR}/rallar-api-hold.sh"

RALLAR_CHECKOUT_DIR="${RALLAR_CHECKOUT_DIR:-/opt/rallar/ar-eye-hunter}"
CONTROLLER_SOURCE=scripts/hosted-rallar/controller
MIGRATIONS=apps/api-v1/prisma/migrations

usage() {
	cat <<'EOF'
Usage: ./25-undo-api-rollout.sh <undo | 'release the hold'>

undo               Starts the build that completed its rollout before the running one, and holds every other rollout
                   of the API. Once more goes one further back. It needs no network while the server still has that build.
release the hold   Ends the hold and rolls out the newest commit of main.

The workflow "Undo API Update" runs this. docs/server-handbook.md says when to use it.
EOF
}

action="$*"
if [[ "${action}" != undo && "${action}" != 'release the hold' ]]; then
	usage
	exit 2
fi
if [[ "$(id -u)" != 0 ]]; then
	echo "Run this script as root." >&2
	exit 1
fi
if [[ "${RALLAR_CONTROLLER_ROLE:-api}" != api ]]; then
	echo "Only the api server has an undo; this is ${RALLAR_CONTROLLER_ROLE}." >&2
	exit 1
fi
apply_rallar_controller_role

say_on_run_page() {
	echo "RALLAR_RUN_SUMMARY=$1"
}

# With --kept-build 08 starts the build that is still on the server, when it is whole, and builds only without it.
# A commit rolls out with the scripts of that commit, which write the units and settings its build starts with. They
# know the hold, because only a rollout that knows it notes its commit, and main has known it since.
roll_out_commit() {
	local commit="$1"
	shift
	git -C "${RALLAR_CHECKOUT_DIR}" archive "${commit}" "${CONTROLLER_SOURCE}" | tar -x -C "${source_dir}" || return 1
	RALLAR_REPO_REF="${commit}" "${source_dir}/${CONTROLLER_SOURCE}/08-rollout-controller.sh" "$@" || return 1
	echo "RALLAR_API_COMMIT=${commit}"
}

# Whether the SQL on the input only adds tables, plain indexes, or columns of a built-in type that may be empty or have a
# default. Any other statement, also a harmless one, counts as no.
is_rallar_migration_additive() {
	local column='ADD COLUMN (IF NOT EXISTS )?[^ ,]+ [A-Z]+(\([0-9]+\))?( NOT NULL DEFAULT [^ ,]+| DEFAULT [^ ,]+( NOT NULL)?)?' statements
	statements="$(sed 's/--.*//' | tr '[:lower:]\n\t' '[:upper:]  ' | tr ';' '\n' | sed -E 's/ +/ /g; s/^ //; s/ $//; /^$/d')" || return 1
	[[ -n "${statements}" && "${statements}" != *' REFERENCES '* ]] &&
		! grep -qvE "^CREATE (TABLE|INDEX) |^ALTER TABLE [^ ,]+ ${column}(, ${column})*\$" <<<"${statements}"
}

# Sets added_migrations and blocking_migrations to what the running commit has and the earlier one has not, or not as it is.
compare_migrations() {
	local earlier_commit="$1" running_commit="$2" changes status file name
	added_migrations='' blocking_migrations=''
	changes="$(git -C "${RALLAR_CHECKOUT_DIR}" diff --no-renames --name-status "${earlier_commit}" "${running_commit}" -- "${MIGRATIONS}/*/migration.sql")"
	while read -r status file; do
		[[ -n "${status}" && "${status}" != D ]] || continue
		name="\`$(basename "$(dirname "${file}")")\`"
		if [[ "${status}" == A ]] &&
			git -C "${RALLAR_CHECKOUT_DIR}" show "${running_commit}:${file}" | is_rallar_migration_additive; then
			added_migrations+="${added_migrations:+, }${name}"
		else
			blocking_migrations+="${blocking_migrations:+, }${name}"
		fi
	done <<<"${changes}"
}

undo_rollout() {
	local build_dir="$1" running_commit earlier_commit
	running_commit="$(git -C "${build_dir}" rev-parse HEAD)"
	earlier_commit="$(read_rallar_api_rollout_before "${running_commit}")"
	if [[ -z "${earlier_commit}" ]]; then
		say_on_run_page "There is no earlier rollout to go back to. Nothing was changed. The server notes each rollout that completes; the API runs \`${running_commit}\`."
		return 1
	fi
	compare_migrations "${earlier_commit}" "${running_commit}"
	if [[ -n "${blocking_migrations}" ]]; then
		say_on_run_page "The running release changed the database in a way that the build before it may not be able to use: ${blocking_migrations}. Nothing was changed, and no new hold was set. Repair \`main\` and let the repair roll out."
		return 1
	fi

	hold_rallar_api_rollouts "${build_dir}" "${earlier_commit}"
	echo "API rollouts are on hold. Going back from ${running_commit} to ${earlier_commit}."
	if ! roll_out_commit "${earlier_commit}" --kept-build; then
		say_on_run_page "The undo failed on the way from \`${running_commit}\` to \`${earlier_commit}\`. API rollouts stay on hold. \`/api/time\` says what runs. Start \`undo\` again, or \`release the hold\` to go forward."
		return 1
	fi
	say_on_run_page "The API went back from \`${running_commit}\` to \`${earlier_commit}\`. Later merges do not reach it until you start this workflow with \`release the hold\`. The web pages were not changed."
	if [[ -n "${added_migrations}" ]]; then
		say_on_run_page "The database keeps these migrations, which only add something: ${added_migrations}."
	fi
}

release_hold() {
	local build_dir="$1" newest_commit
	if ! is_rallar_api_on_hold "${build_dir}"; then
		say_on_run_page 'There is no hold. Nothing was changed.'
		return 0
	fi
	if ! git -C "${RALLAR_CHECKOUT_DIR}" fetch --prune origin; then
		say_on_run_page 'The newest commit of `main` could not be fetched. Nothing was changed, and the hold stays. Try again later.'
		return 1
	fi
	newest_commit="$(git -C "${RALLAR_CHECKOUT_DIR}" rev-parse --verify 'origin/main^{commit}')"
	release_rallar_api_rollouts "${build_dir}"
	if ! roll_out_commit "${newest_commit}"; then
		say_on_run_page "The hold is released, but the rollout of \`${newest_commit}\`, the newest commit of \`main\`, failed. \`/api/time\` says what runs. Start **Deploy Hetzner Controller** with \`rollout\` to try again."
		return 1
	fi
	say_on_run_page "The hold is released, and the API runs \`${newest_commit}\`, the newest commit of \`main\`. No distributed test ran."
}

rallar_lock_controller
running_build_dir="$(read_rallar_running_build_dir)"
source_dir="$(mktemp -d)"
trap 'rm -rf -- "${source_dir:?}"' EXIT
case "${action}" in
undo) undo_rollout "${running_build_dir}" ;;
'release the hold') release_hold "${running_build_dir}" ;;
esac
