#!/usr/bin/env bash

# The alerts of a host: Monit runs the checks of the host's role and rallar-alert-message.sh tells the maintainer.
# Without the secret file nothing is installed or started. Needs rallar-controller-role.sh, applied by the caller.
# What each alert means and why the limits are what they are: docs/hosted-server-alerts-runbook.md.

RALLAR_ALERTS_SECRET_FILE="${RALLAR_ALERTS_SECRET_FILE:-/etc/rallar/alerts.secrets.env}"
RALLAR_ALERTS_PROGRAM_DIR="${RALLAR_ALERTS_PROGRAM_DIR:-/usr/local/lib/rallar-alerts}"
RALLAR_ALERTS_STATE_DIR="${RALLAR_ALERTS_STATE_DIR:-/var/lib/rallar-alerts}"
# systemd removes it at each stop, and a reboot does. Monit ends any process whose number is in a pid file left behind.
RALLAR_ALERTS_RUNTIME_DIR="${RALLAR_ALERTS_RUNTIME_DIR:-/run/rallar-alerts}"
RALLAR_ALERTS_DISK_PATH="${RALLAR_ALERTS_DISK_PATH:-/}"
RALLAR_ALERTS_HTTPS_PORT="${RALLAR_ALERTS_HTTPS_PORT:-443}"
RALLAR_ALERTS_POSTGRES_SOCKET_DIR="${RALLAR_ALERTS_POSTGRES_SOCKET_DIR:-/var/run/postgresql}"
RALLAR_ALERTS_POSTGRES_PORT="${RALLAR_ALERTS_POSTGRES_PORT:-5432}"
RALLAR_ALERTS_RUNBOOK_URL="https://github.com/intact-software-systems/ar-eye-hunter/blob/main/docs/hosted-server-alerts-runbook.md"
RALLAR_ALERTS_UNIT=rallar-alerts.service

RALLAR_ALERTS_ROUND_SECONDS=15
# A fault is told after 4 rounds, 60 s. A rollout stops the servers for 9 to 13 s.
RALLAR_ALERTS_ROUNDS=4
# It is over after 5 good minutes: a server that fails again and again before that is one fault, not many.
RALLAR_ALERTS_GOOD_ROUNDS="${RALLAR_ALERTS_GOOD_ROUNDS:-20}"
# Memory rises for a moment during a build of a rollout: 3 minutes.
RALLAR_ALERTS_MEMORY_ROUNDS=12

print_rallar_alert_actions() {
	local name="$1" rounds="$2" message="${RALLAR_ALERTS_PROGRAM_DIR}/rallar-alert-message.sh"
	printf ' for %s cycles then exec "%s fault %s %s"\n' "${rounds}" "${message}" "${name}" "$((rounds * RALLAR_ALERTS_ROUND_SECONDS))"
	printf '\t\telse if succeeded for %s cycles then exec "%s recovered %s %s"\n' "${RALLAR_ALERTS_GOOD_ROUNDS}" "${message}" "${name}" \
		"$((RALLAR_ALERTS_GOOD_ROUNDS * RALLAR_ALERTS_ROUND_SECONDS))"
}

# A check by rallar-alert-check.sh: its name, then its kind and arguments.
print_rallar_program_check() {
	local name="$1"
	shift
	printf 'check program %s with path "%s/rallar-alert-check.sh %s" with timeout 14 seconds\n\tif status != 0' \
		"${name}" "${RALLAR_ALERTS_PROGRAM_DIR}" "${name} $*"
	print_rallar_alert_actions "${name}" "${RALLAR_ALERTS_ROUNDS}"
}

# The checks of the host's role. A further check is one more line here, a text in rallar-alert-message.sh and a section
# in the runbook.
print_rallar_role_checks() {
	local port
	case "${RALLAR_CONTROLLER_ROLE}" in
	api)
		for port in "${RALLAR_API_REPLICA_PORTS[@]}"; do
			print_rallar_program_check "api-server-${port}" server "${port}" /api/config
		done
		print_rallar_program_check caddy caddy "${RALLAR_ROLE_HOST}"
		print_rallar_program_check certificate certificate 10 "${RALLAR_ROLE_HOST}" "${RALLAR_BLACKBOX_HOST:-${RALLAR_BLACKBOX_HOST_DEFAULT}}"
		print_rallar_program_check queue queue 60
		;;
	control)
		print_rallar_program_check control-server server "${RALLAR_ROLE_PORT}" /health
		print_rallar_program_check caddy caddy "${RALLAR_ROLE_HOST}"
		print_rallar_program_check certificate certificate 10 "${RALLAR_ROLE_HOST}"
		;;
	games)
		print_rallar_program_check game-server-relic server "${RALLAR_RELIC_PORT}" /api/config
		print_rallar_program_check game-server-ar-eye server "${RALLAR_AR_EYE_PORT}" /api/config
		print_rallar_program_check caddy caddy "${RALLAR_RELIC_HOST}"
		print_rallar_program_check certificate certificate 10 "${RALLAR_RELIC_HOST}" "${RALLAR_AR_EYE_HOST}"
		;;
	esac
	if [[ "${RALLAR_ROLE_HAS_POSTGRES}" == 1 ]]; then
		print_rallar_program_check postgres postgres
		print_rallar_program_check connections connections 60
	fi
}

print_rallar_alerts_monit_configuration() {
	local message="${RALLAR_ALERTS_PROGRAM_DIR}/rallar-alert-message.sh"
	cat <<EOF
# Written by rallar-alerts.sh. A rollout writes it again.
set daemon ${RALLAR_ALERTS_ROUND_SECONDS}
set pidfile ${RALLAR_ALERTS_RUNTIME_DIR}/monit.pid
set idfile ${RALLAR_ALERTS_STATE_DIR}/monit.id
set statefile ${RALLAR_ALERTS_STATE_DIR}/monit.state

$(print_rallar_role_checks)
check system memory
	if memory usage > 90%$(print_rallar_alert_actions memory "${RALLAR_ALERTS_MEMORY_ROUNDS}")
check filesystem disk with path ${RALLAR_ALERTS_DISK_PATH}
	if space usage > 85%$(print_rallar_alert_actions disk "${RALLAR_ALERTS_ROUNDS}")
check filesystem inodes with path ${RALLAR_ALERTS_DISK_PATH}
	if inode usage > 85%$(print_rallar_alert_actions inodes "${RALLAR_ALERTS_ROUNDS}")

check program deliver with path "${message} deliver" with timeout 60 seconds
	if status != 0 for 4 cycles then alert
check program heartbeat with path "${message} heartbeat" with timeout 45 seconds
	every 4 cycles
	if status != 0 then alert
EOF
}

print_rallar_alerts_settings() {
	local name
	for name in RALLAR_CONTROLLER_ROLE RALLAR_ALERTS_SECRET_FILE RALLAR_ALERTS_STATE_DIR RALLAR_ALERTS_HTTPS_PORT \
		RALLAR_ALERTS_POSTGRES_SOCKET_DIR RALLAR_ALERTS_POSTGRES_PORT RALLAR_ALERTS_RUNBOOK_URL; do
		printf '%s=%q\n' "${name}" "${!name}"
	done
	printf 'RALLAR_ALERTS_HAS_POSTGRES=%q\n' "${RALLAR_ROLE_HAS_POSTGRES}"
	printf 'RALLAR_ALERTS_API_DATABASE=%q\n' "${RALLAR_API_DATABASE_NAME:-rallar_api_v1}"
}

write_rallar_alerts_files() {
	local source_dir="$1"
	install -d -m 0755 "${RALLAR_ALERTS_PROGRAM_DIR}" || return 1
	install -d -m 0700 "${RALLAR_ALERTS_STATE_DIR}" "${RALLAR_ALERTS_STATE_DIR}"/{open,recheck,outbox} || return 1
	# New files, because a check of the old ones may be running.
	cp --remove-destination -- "${source_dir}"/rallar-alert-{check,message}.sh "${RALLAR_ALERTS_PROGRAM_DIR}/" || return 1
	chmod 0755 "${RALLAR_ALERTS_PROGRAM_DIR}"/rallar-alert-{check,message}.sh || return 1
	print_rallar_alerts_settings >"${RALLAR_ALERTS_PROGRAM_DIR}/settings.sh" || return 1
	# Monit refuses a configuration that others can read.
	(umask 077 && print_rallar_alerts_monit_configuration >"${RALLAR_ALERTS_PROGRAM_DIR}/monitrc") || return 1
	chmod 0600 "${RALLAR_ALERTS_PROGRAM_DIR}/monitrc" || return 1
	monit -t -c "${RALLAR_ALERTS_PROGRAM_DIR}/monitrc" >/dev/null
}

write_rallar_alerts_unit() {
	cat >"${RALLAR_SYSTEMD_UNIT_DIR:-/etc/systemd/system}/${RALLAR_ALERTS_UNIT}" <<EOF
[Unit]
Description=Rallar alerts
After=network-online.target
Wants=network-online.target

[Service]
RuntimeDirectory=${RALLAR_ALERTS_RUNTIME_DIR#/run/}
ExecStartPre=${RALLAR_ALERTS_PROGRAM_DIR}/rallar-alert-message.sh recheck
ExecStart=/usr/bin/monit -I -c ${RALLAR_ALERTS_PROGRAM_DIR}/monitrc
SyslogIdentifier=rallar-alerts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
}

has_rallar_alerts_configuration() {
	[[ -r "${RALLAR_ALERTS_SECRET_FILE}" ]] && grep -Eq "^RALLAR_ALERTS_URL='?[^']" "${RALLAR_ALERTS_SECRET_FILE}"
}

# Installs the alerts of this commit and starts them.
start_rallar_alerts() {
	local source_dir="$1"
	write_rallar_alerts_files "${source_dir}" || return 1
	write_rallar_alerts_unit || return 1
	systemctl daemon-reload || return 1
	systemctl enable "${RALLAR_ALERTS_UNIT}" || return 1
	systemctl restart "${RALLAR_ALERTS_UNIT}"
}

# For a rollout: a host without the configuration stays as it is, and alerts that fail never fail the rollout.
refresh_rallar_alerts() {
	has_rallar_alerts_configuration || return 0
	echo "==> Refreshing the alerts"
	start_rallar_alerts "$1" || echo "::warning::The alerts could not be refreshed. Run 23-configure-alerts.sh on the server." >&2
}

print_rallar_alerts_status() {
	local state_file
	if ! has_rallar_alerts_configuration; then
		echo "Alerts: not configured. Run 23-configure-alerts.sh to set them up."
		return 0
	fi
	echo "Alerts: configured, service $(systemctl is-active "${RALLAR_ALERTS_UNIT}" || true)"
	if grep -Eq "^RALLAR_ALERTS_HEARTBEAT_URL='?[^']" "${RALLAR_ALERTS_SECRET_FILE}"; then
		echo "Outside check: configured"
	else
		echo "Outside check: not configured. Nobody is told when this whole machine is gone."
	fi
	for state_file in "${RALLAR_ALERTS_STATE_DIR}"/{open,recheck}/*; do
		[[ ! -e "${state_file}" ]] || echo "Open fault: ${state_file##*/}, since about $(date -u -d "@$(cat "${state_file}")" '+%Y-%m-%d %H:%M:%S UTC')"
	done
}
