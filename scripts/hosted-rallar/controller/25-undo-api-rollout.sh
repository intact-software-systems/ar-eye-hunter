#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-controller-lock.sh"
source "${SCRIPT_DIR}/rallar-build-folders.sh"
source "${SCRIPT_DIR}/rallar-api-hold.sh"

RALLAR_CHECKOUT_DIR="${RALLAR_CHECKOUT_DIR:-/opt/rallar/ar-eye-hunter}"
CONTROLLER_SOURCE=scripts/hosted-rallar/controller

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

# Sets kept_migrations and blocking_migrations: what the database has and the earlier commit has not. The same judge lets a
# migration into main (npm run check:migrations).
judge_migrations() {
	local judgement
	judgement="$(node "${SCRIPT_DIR}/migration-judge/judge-undo.ts" "${RALLAR_CHECKOUT_DIR}" "$1" "$2")" || return 1
	[[ "${judgement}" == kept=*$'\n'blocking=* ]] || return 1
	kept_migrations="$(sed -n 's/^kept=//p' <<<"${judgement}")"
	blocking_migrations="$(sed -n 's/^blocking=//p' <<<"${judgement}")"
}

undo_rollout() {
	local build_dir="$1" running_commit earlier_commit left_commit refusal
	running_commit="$(git -C "${build_dir}" rev-parse HEAD)"
	left_commit="$(read_rallar_api_undo_to_complete "${build_dir}" "${running_commit}")"
	if [[ -n "${left_commit}" ]]; then
		earlier_commit="${running_commit}"
		running_commit="${left_commit}"
	else
		earlier_commit="$(read_rallar_api_rollout_before "${running_commit}")"
	fi
	refusal='Nothing was changed, and nothing is on hold. Repair `main` and merge that: it rolls out by itself.'
	if is_rallar_api_on_hold "${build_dir}"; then
		refusal='Nothing was changed, and the earlier hold stays. Repair `main`, then start this workflow with `release the hold`.'
	fi
	if [[ -z "${earlier_commit}" ]]; then
		say_on_run_page "There is no earlier rollout to go back to. ${refusal} The server notes each rollout that completes; the API runs \`${running_commit}\`."
		return 1
	fi
	if ! judge_migrations "${earlier_commit}" "${running_commit}"; then
		say_on_run_page "The server could not tell whether the build before works with the database as it is now. ${refusal}"
		return 1
	fi
	if [[ -n "${blocking_migrations}" ]]; then
		say_on_run_page "A later release changed the database in a way that the build before may not be able to use: ${blocking_migrations}. ${refusal}"
		return 1
	fi

	if ! hold_rallar_api_rollouts "${build_dir}" "${earlier_commit}" "${running_commit}"; then
		say_on_run_page 'The hold could not be written, so nothing was changed. Look whether the disk of the server is full.'
		return 1
	fi
	echo "API rollouts are on hold. Going back from ${running_commit} to ${earlier_commit}."
	if ! roll_out_commit "${earlier_commit}" --kept-build; then
		say_on_run_page "The undo failed on the way from \`${running_commit}\` to \`${earlier_commit}\`. API rollouts stay on hold. \`/api/time\` says what runs. Start \`undo\` again, which completes the same undo."
		return 1
	fi
	say_on_run_page "The API went back from \`${running_commit}\` to \`${earlier_commit}\`. Later merges do not reach it. First repair \`main\`, then start this workflow with \`release the hold\`: released before that, the bad release comes back. Each more \`undo\` goes one more release back. The web pages were not changed."
	if [[ -n "${kept_migrations}" ]]; then
		say_on_run_page "The database keeps these migrations, which that build works with: ${kept_migrations}."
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
	if ! release_rallar_api_rollouts "${build_dir}"; then
		say_on_run_page 'The hold could not be released, so nothing was rolled out. Look whether the disk of the server is full.'
		return 1
	fi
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
