#!/usr/bin/env bash

# Asks the new build whether it accepts the configuration its units would start it with, while the old
# processes still run. systemd runs the check with the unit's own properties, so the environment, the user and the
# file permissions are the ones the server gets.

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
	local unit_dir="$1" service refused=0
	for service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
		check_rallar_unit_configuration "${unit_dir}/${service}" || refused=1
	done
	return "${refused}"
}

check_rallar_unit_configuration() {
	local unit_path="$1" line section="" service="${1##*/}"
	local properties=() command=()
	while IFS= read -r line; do
		case "${line}" in
		'['*) section="${line}" ;;
		# A transient unit runs once; these say how a server is kept, not what it is given.
		'' | Type=* | Restart=* | RestartSec=* | TimeoutStopSec=* | SyslogIdentifier=*) ;;
		ExecStart=*) [[ "${section}" == '[Service]' ]] && read -r -a command <<<"${line#ExecStart=}" ;;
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
