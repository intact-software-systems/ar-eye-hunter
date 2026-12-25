#!/usr/bin/env bash

# Asks the checkout's own build whether it accepts the configuration its units would start it with, while the old
# processes still run. systemd runs the check with the unit's own properties, so the environment, the user and the
# file permissions are the ones the server gets.

# Checks every unit of the api or games role in a directory. Fails when one build refuses its configuration.
check_rallar_role_configuration() {
	local unit_dir="$1" service refused=0
	for service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
		check_rallar_unit_configuration "${unit_dir}/${service}" || refused=1
	done
	return "${refused}"
}

check_rallar_unit_configuration() {
	local unit_path="$1" line section="" working_dir="" service="${1##*/}"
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
			[[ "${line}" != WorkingDirectory=* ]] || working_dir="${line#WorkingDirectory=}"
			;;
		esac
	done <"${unit_path}"

	if [[ ! -f "${working_dir}/src/check-configuration.ts" ]]; then
		echo "::warning::${service}: this build has no configuration check; a setting it refuses shows only when it starts." >&2
		return 0
	fi
	echo "Checking the configuration of ${service}"
	if ! systemd-run --quiet --pipe --wait --collect --property=RuntimeMaxSec=60 "${properties[@]}" \
		"${command[@]/%src\/main.ts/src/check-configuration.ts}"; then
		echo "::error::${service}: the new build refuses its configuration (see the lines above)." >&2
		return 1
	fi
}
