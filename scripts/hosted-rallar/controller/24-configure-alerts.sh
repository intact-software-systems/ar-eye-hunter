#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-alerts.sh"
source "${SCRIPT_DIR}/rallar-apt-sources.sh"

usage() {
	cat <<EOF
Usage: sudo RALLAR_CONTROLLER_ROLE=<api|control|games> ./24-configure-alerts.sh

Sets up the alerts of this host: writes ${RALLAR_ALERTS_SECRET_FILE}, installs Monit and Apprise,
starts ${RALLAR_ALERTS_UNIT} and sends one test message. Run it again to change an address.

It asks for what the environment does not already have:
  RALLAR_ALERTS_URL            where messages go, as an Apprise address (https://appriseit.com/services/)
  RALLAR_ALERTS_HEARTBEAT_URL  the ping address of this host's outside check; may be empty

docs/hosted-server-alerts-runbook.md says how to get both.
EOF
}

if (($# > 0)); then
	usage
	[[ "$1" == --help || "$1" == -h ]] || exit 2
	exit 0
fi

if [[ "$(id -u)" != 0 ]]; then
	echo "Run this script as root." >&2
	exit 1
fi

apply_rallar_controller_role

# The value is hidden while it is typed: whoever has it can send messages to the maintainer.
read_address() {
	local name="$1" pattern="$2" value
	if [[ -n "${!name+x}" ]]; then
		value="${!name}"
	else
		read -r -s -p "${name}: " value
		printf '\n' >&2
	fi
	if [[ ! "${value}" =~ ${pattern} || "${value}" =~ [[:space:]\'\"\\\$\`] ]]; then
		echo "${name} is not an address this script can use." >&2
		return 1
	fi
	printf '%s' "${value}"
}

alerts_url="$(read_address RALLAR_ALERTS_URL '^[a-z]+://.+')"
heartbeat_url="$(read_address RALLAR_ALERTS_HEARTBEAT_URL '^(https?://.+)?$')"
# The install scripts of the packages do not get them.
export -n RALLAR_ALERTS_URL RALLAR_ALERTS_HEARTBEAT_URL

echo "==> Installing Monit and Apprise"
# needrestart would otherwise restart servers whose libraries this upgrades.
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
work_dir="$(mktemp -d)"
trap 'rm -rf -- "${work_dir}"' EXIT
write_rallar_apt_profile ubuntu "${work_dir}/ubuntu.conf"
export APT_CONFIG="${work_dir}/ubuntu.conf"
apt-get update
apt-get install -y monit apprise curl openssl
# The package starts a Monit of its own, which has nothing to do here.
systemctl disable --now monit.service

echo "==> Writing ${RALLAR_ALERTS_SECRET_FILE}"
install -d -m 0700 "$(dirname -- "${RALLAR_ALERTS_SECRET_FILE}")"
printf "RALLAR_ALERTS_URL='%s'\nRALLAR_ALERTS_HEARTBEAT_URL='%s'\n" "${alerts_url}" "${heartbeat_url}" >"${work_dir}/secrets"
install -m 0600 -- "${work_dir}/secrets" "${RALLAR_ALERTS_SECRET_FILE}"

echo "==> Starting the alerts of the role ${RALLAR_CONTROLLER_ROLE}"
start_rallar_alerts "${SCRIPT_DIR}"

echo "==> Sending a test message"
if ! "${RALLAR_ALERTS_PROGRAM_DIR}/rallar-alert-message.sh" test; then
	echo "The test message could not be delivered. The alerts run, but tell nobody: check RALLAR_ALERTS_URL and run this script again." >&2
	exit 1
fi
print_rallar_alerts_status
