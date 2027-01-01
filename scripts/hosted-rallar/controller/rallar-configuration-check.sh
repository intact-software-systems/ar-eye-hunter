#!/usr/bin/env bash

# Asks the new build whether it accepts the configuration its units would start it with, while the old
# processes still run. systemd runs the check with the unit's own properties, so the environment, the user and the
# file permissions are the ones the server gets.
# The check loads every module of the server, so Bun translates all of them. A unit that names a folder for the
# translated code gets it from here: only the check can write that folder, and the server starts from it. Bun
# translates again what is missing there or does not fit, so without it a start is only slower.

# Asks the build in RALLAR_BUILD_DIR about the units it will get, written to a folder of their own, so a refusal leaves
# the live units as they are.
check_rallar_new_build() (
	RALLAR_SYSTEMD_UNIT_DIR="$(mktemp -d)" || exit 1
	trap 'rm -rf -- "${RALLAR_SYSTEMD_UNIT_DIR:?}"' EXIT
	write_rallar_role_units || exit 1
	check_rallar_role_configuration "${RALLAR_SYSTEMD_UNIT_DIR}"
)

# Checks every unit of the role in a directory. Fails when one build refuses its configuration.
check_rallar_role_configuration() {
	local unit_dir="$1" service refused=0 translated_code_dir
	translated_code_dir="$(sed -n 's|^Environment=BUN_RUNTIME_TRANSPILER_CACHE_PATH=/|/|p' "${unit_dir}/${RALLAR_ROLE_APP_SERVICES[0]}")"
	# The folder belongs to the user who owns the build, for that user alone to write.
	if [[ -n "${translated_code_dir}" ]] && ! (umask 022 && runuser -u rallar -- mkdir -p -- "${translated_code_dir}"); then
		warn_rallar_translated_code_not_kept "${translated_code_dir}"
		translated_code_dir=''
	fi
	for service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
		check_rallar_unit_configuration "${unit_dir}/${service}" "${translated_code_dir}" || refused=1
	done
	[[ -z "${translated_code_dir}" || "${refused}" == 1 ]] || report_rallar_translated_code "${translated_code_dir}"
	return "${refused}"
}

# Bun says nothing when it cannot write its translated code.
report_rallar_translated_code() {
	local file_count=0
	[[ ! -d "$1" ]] || file_count="$(find "$1" -type f | wc -l)"
	if [[ "${file_count}" == 0 ]]; then
		warn_rallar_translated_code_not_kept "$1"
	else
		echo "The servers will start from ${file_count} translated files in $1."
	fi
}

warn_rallar_translated_code_not_kept() {
	echo "::warning::The translated code of the new build could not be kept in $1, so its servers start slower. Nothing else differs." >&2
}

# Without a folder for the translated code the check runs with Bun's cache off.
check_rallar_unit_configuration() {
	local unit_path="$1" translated_code_dir="$2" line section="" service="${1##*/}"
	local properties=() command=()
	# Only a folder that is there: systemd starts nothing when it cannot open a path that the unit may write.
	[[ -z "${translated_code_dir}" ]] || properties+=("--property=ReadWritePaths=${translated_code_dir}")
	while IFS= read -r line; do
		case "${line}" in
		'['*) section="${line}" ;;
		# A transient unit runs once; these say how a server is kept, not what it is given.
		'' | Type=* | Restart=* | RestartSec=* | TimeoutStopSec=* | SyslogIdentifier=*) ;;
		ExecStart=*) [[ "${section}" == '[Service]' ]] && read -r -a command <<<"${line#ExecStart=}" ;;
		Environment=BUN_RUNTIME_TRANSPILER_CACHE_PATH=*)
			properties+=("--property=Environment=BUN_RUNTIME_TRANSPILER_CACHE_PATH=${translated_code_dir:-0}")
			;;
		*)
			[[ "${section}" == '[Service]' ]] || continue
			properties+=("--property=${line}")
			;;
		esac
	done <"${unit_path}"

	echo "Checking the configuration of ${service}"
	if ! systemd-run --quiet --pipe --wait --collect --property=RuntimeMaxSec=60 "${properties[@]}" \
		"${command[@]/%src\/main.ts/src/check-configuration.ts}"; then
		echo "::error::${service}: the new build refuses its configuration (see the lines above)." >&2
		return 1
	fi
}
