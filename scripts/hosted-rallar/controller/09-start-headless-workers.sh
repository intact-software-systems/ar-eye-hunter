#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$(id -u)" != "0" ]]; then
	echo "Run this script as root." >&2
	exit 1
fi

SERVICE_NAME="rallar-black-box-headless-worker.service"
ENV_FILE="${RALLAR_HEADLESS_ENV_FILE:-/etc/rallar/headless-worker.env}"
RALLAR_WRITE_HEADLESS_ENV="${RALLAR_WRITE_HEADLESS_ENV:-1}"
RALLAR_INSTALL_PLAYWRIGHT="${RALLAR_INSTALL_PLAYWRIGHT:-0}"
RALLAR_WAIT_FOR_HEADLESS_WORKERS="${RALLAR_WAIT_FOR_HEADLESS_WORKERS:-1}"
RALLAR_HEADLESS_READY_TIMEOUT_SECONDS="${RALLAR_HEADLESS_READY_TIMEOUT_SECONDS:-75}"
RALLAR_BLACK_BOX_READY_TIMEOUT_MS="${RALLAR_BLACK_BOX_READY_TIMEOUT_MS:-$((RALLAR_HEADLESS_READY_TIMEOUT_SECONDS * 1000))}"
RALLAR_BLACK_BOX_BROWSER_ENGINE="${RALLAR_BLACK_BOX_BROWSER_ENGINE:-chromium}"
RALLAR_PLAYWRIGHT_ROOT="${RALLAR_PLAYWRIGHT_ROOT:-/var/lib/rallar-playwright}"
PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-${RALLAR_PLAYWRIGHT_ROOT}/active}"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-playwright-install.sh"
source "${SCRIPT_DIR}/rallar-headless-worker-env.sh"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-build-folders.sh"
source "${SCRIPT_DIR}/rallar-control-server.sh"

bool_enabled() {
	local value="${1:-0}"
	[[ "${value}" == "1" || "${value}" == "true" || "${value}" == "yes" || "${value}" == "on" ]]
}

require_command() {
	if ! command -v "$1" >/dev/null 2>&1; then
		echo "Missing required command: $1. Run 01-install-runtime.sh first." >&2
		exit 1
	fi
}

load_env_file() {
	if [[ ! -r "${ENV_FILE}" ]]; then
		echo "Headless worker env file not found: ${ENV_FILE}" >&2
		echo "Run this script once with RALLAR_WRITE_HEADLESS_ENV=1 and the required worker env values." >&2
		exit 1
	fi

	set -a
	# shellcheck disable=SC1090
	source "${ENV_FILE}"
	set +a
	read_rallar_control_token
}

validate_positive_integer() {
	local key="$1"
	local value="$2"
	if ! [[ "${value}" =~ ^[1-9][0-9]*$ ]]; then
		echo "${key} must be a positive integer. Received: ${value}" >&2
		exit 1
	fi
}

validate_required_value() {
	local key="$1"
	local value="${!key-}"
	if [[ -z "${value}" ]]; then
		echo "Missing required value: ${key}" >&2
		exit 1
	fi
}

validate_credentials() {
	if [[ -n "${RALLAR_BLACK_BOX_USERNAME:-}" && -n "${RALLAR_BLACK_BOX_PASSWORD:-}" ]]; then
		return 0
	fi

	local ordinal username_var password_var
	for ordinal in $(seq 1 "${RALLAR_BLACK_BOX_AGENT_COUNT}"); do
		username_var="RALLAR_BLACK_BOX_AGENT_${ordinal}_USERNAME"
		password_var="RALLAR_BLACK_BOX_AGENT_${ordinal}_PASSWORD"
		if [[ -z "${!username_var:-}" || -z "${!password_var:-}" ]]; then
			echo "Missing credentials for headless worker agent ${ordinal}." >&2
			echo "Set RALLAR_BLACK_BOX_USERNAME/PASSWORD or ${username_var}/${password_var}." >&2
			exit 1
		fi
	done
}

validate_browser_engine() {
	local key="$1"
	local value="${!key-}"
	case "${value}" in
	chromium | firefox | webkit) ;;
	*)
		echo "${key} must be chromium, firefox, or webkit. Received: ${value}" >&2
		exit 1
		;;
	esac
}

apply_default_worker_env() {
	RALLAR_API_HOST="${RALLAR_API_HOST:-api.rallar.intactss.com}"
	RALLAR_CONTROL_HOST="${RALLAR_CONTROL_HOST:-control.rallar.intactss.com}"
	RALLAR_BLACKBOX_HOST="${RALLAR_BLACKBOX_HOST:-blackbox.rallar.intactss.com}"

	RALLAR_BLACK_BOX_SPA_URL="${RALLAR_BLACK_BOX_SPA_URL:-https://${RALLAR_BLACKBOX_HOST}}"
	RALLAR_BLACK_BOX_CONTROL_URL="${RALLAR_BLACK_BOX_CONTROL_URL:-wss://${RALLAR_CONTROL_HOST}/control}"
	RALLAR_API_BASE_URL="${RALLAR_API_BASE_URL:-https://${RALLAR_API_HOST}}"
	RALLAR_BLACK_BOX_RUN_ID="${RALLAR_BLACK_BOX_RUN_ID:-hetzner-headless-$(date -u +%Y%m%dT%H%M%SZ)}"
	RALLAR_BLACK_BOX_ROOM_ID="${RALLAR_BLACK_BOX_ROOM_ID:-hetzner-headless-room}"
	RALLAR_BLACK_BOX_AGENT_PREFIX="${RALLAR_BLACK_BOX_AGENT_PREFIX:-controller}"
	RALLAR_BLACK_BOX_AGENT_COUNT="${RALLAR_BLACK_BOX_AGENT_COUNT:-1}"
	RALLAR_BLACK_BOX_AGENT_START_INDEX="${RALLAR_BLACK_BOX_AGENT_START_INDEX:-1}"
	RALLAR_BLACK_BOX_APPLICATION_ID="${RALLAR_BLACK_BOX_APPLICATION_ID:-${RALLAR_APPLICATION_ID:-rallar-server}}"
	RALLAR_BLACK_BOX_WORKSPACE_ID="${RALLAR_BLACK_BOX_WORKSPACE_ID:-${RALLAR_WORKSPACE_ID:-default}}"
	RALLAR_BLACK_BOX_BROWSER_LOG_LEVEL="${RALLAR_BLACK_BOX_BROWSER_LOG_LEVEL:-warning}"
	RALLAR_BLACK_BOX_HEADLESS="${RALLAR_BLACK_BOX_HEADLESS:-1}"
	PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-${RALLAR_PLAYWRIGHT_ROOT}/active}"
}

validate_worker_env() {
	validate_required_value RALLAR_BLACK_BOX_SPA_URL
	validate_required_value RALLAR_BLACK_BOX_CONTROL_URL
	validate_required_value RALLAR_API_BASE_URL
	validate_required_value RALLAR_BLACK_BOX_RUN_ID
	validate_required_value RALLAR_BLACK_BOX_ROOM_ID
	validate_required_value RALLAR_BLACK_BOX_AGENT_PREFIX
	validate_required_value RALLAR_BLACK_BOX_AGENT_COUNT
	validate_required_value RALLAR_BLACK_BOX_AGENT_START_INDEX
	validate_required_value PLAYWRIGHT_BROWSERS_PATH
	validate_positive_integer RALLAR_BLACK_BOX_AGENT_COUNT "${RALLAR_BLACK_BOX_AGENT_COUNT}"
	validate_positive_integer RALLAR_BLACK_BOX_AGENT_START_INDEX "${RALLAR_BLACK_BOX_AGENT_START_INDEX}"
	validate_browser_engine RALLAR_BLACK_BOX_BROWSER_ENGINE
	validate_credentials
}

write_systemd_service() {
	write_rallar_headless_worker_unit "${SERVICE_NAME}" "${ENV_FILE}" "${running_build_dir}"
}

install_playwright_if_requested() {
	if bool_enabled "${RALLAR_INSTALL_PLAYWRIGHT}"; then
		install_rallar_playwright_browser "${running_build_dir}" "${RALLAR_BLACK_BOX_BROWSER_ENGINE}"
	fi
}

wait_for_workers() {
	if ! bool_enabled "${RALLAR_WAIT_FOR_HEADLESS_WORKERS}"; then
		return 0
	fi

	validate_positive_integer RALLAR_HEADLESS_READY_TIMEOUT_SECONDS "${RALLAR_HEADLESS_READY_TIMEOUT_SECONDS}"

	local expected prefix agent_start agent_end connected total snapshot read_failed last_state deadline
	expected="${RALLAR_BLACK_BOX_AGENT_COUNT}"
	prefix="${RALLAR_BLACK_BOX_AGENT_PREFIX}-"
	agent_start="${RALLAR_BLACK_BOX_AGENT_START_INDEX}"
	agent_end="$((agent_start + expected - 1))"
	last_state="no snapshot yet"
	deadline="$((SECONDS + RALLAR_HEADLESS_READY_TIMEOUT_SECONDS))"

	echo "==> Waiting for ${expected} connected headless agent(s) ${prefix}${agent_start}..${prefix}${agent_end} in run ${RALLAR_BLACK_BOX_RUN_ID} at ${RALLAR_CONTROL_HTTP_URL}"
	while ((SECONDS < deadline)); do
		if ! systemctl is-active --quiet "${SERVICE_NAME}"; then
			echo "${SERVICE_NAME} is not active." >&2
			journalctl -u "${SERVICE_NAME}" -n 80 --no-pager || true
			return 1
		fi

		read_failed=0
		snapshot="$(read_control_run "${RALLAR_BLACK_BOX_RUN_ID}" 2>&1)" || read_failed=1
		if [[ "${read_failed}" == 1 ]]; then
			last_state="${snapshot}"
		elif [[ -n "${snapshot}" ]]; then
			connected="$(jq --arg prefix "${prefix}" --argjson start "${agent_start}" --argjson end "${agent_end}" '[.agents[]? | select(.connected == true and (.agentId | startswith($prefix)) and ((.agentId[$prefix | length:] | tonumber?) as $ordinal | ($ordinal >= $start and $ordinal <= $end)))] | length' <<<"${snapshot}" 2>/dev/null || echo 0)"
			total="$(jq '[.agents[]?] | length' <<<"${snapshot}" 2>/dev/null || echo 0)"
			last_state="connected=${connected}/${expected}, totalAgents=${total}"
			if [[ "${connected}" -ge "${expected}" ]]; then
				echo "  ok (${last_state})"
				return 0
			fi
		fi
		sleep 1
	done

	echo "Timed out waiting for headless workers. Last state: ${last_state}" >&2
	journalctl -u "${SERVICE_NAME}" -n 80 --no-pager || true
	return 1
}

require_command npm
require_command systemctl
require_command curl
require_command jq

# The workers run from the same build as the servers of this host.
apply_rallar_controller_role
running_build_dir="$(read_rallar_running_build_dir)"
if [[ ! -d "${running_build_dir}/apps/rallar-black-box" ]]; then
	echo "Build not found or missing rallar-black-box app: ${running_build_dir}" >&2
	exit 1
fi

# The worker keeps the environment it has until the new one holds a run token for every agent.
new_env_file="${ENV_FILE}.new"
trap 'rm -f -- "${new_env_file}"' EXIT
if bool_enabled "${RALLAR_WRITE_HEADLESS_ENV}"; then
	apply_default_worker_env
	validate_worker_env
	install -d -m 0700 -o root -g root "$(dirname "${ENV_FILE}")"
	write_rallar_headless_worker_env_file "${new_env_file}"
	if rallar_headless_worker_registers_agents; then
		echo "==> Registering the agents' users"
		register_rallar_headless_worker_agents "${new_env_file}"
	fi
else
	load_env_file
	validate_required_value RALLAR_BLACK_BOX_CONTROL_URL
	validate_required_value RALLAR_BLACK_BOX_RUN_ID
	validate_required_value RALLAR_BLACK_BOX_AGENT_PREFIX
	validate_required_value RALLAR_BLACK_BOX_AGENT_COUNT
	RALLAR_BLACK_BOX_AGENT_START_INDEX="${RALLAR_BLACK_BOX_AGENT_START_INDEX:-1}"
	validate_required_value RALLAR_BLACK_BOX_AGENT_START_INDEX
	validate_positive_integer RALLAR_BLACK_BOX_AGENT_COUNT "${RALLAR_BLACK_BOX_AGENT_COUNT}"
	validate_positive_integer RALLAR_BLACK_BOX_AGENT_START_INDEX "${RALLAR_BLACK_BOX_AGENT_START_INDEX}"
	validate_browser_engine RALLAR_BLACK_BOX_BROWSER_ENGINE
	cp -p -- "${ENV_FILE}" "${new_env_file}"
fi

echo "==> Issuing the agents' run tokens"
RALLAR_CONTROL_HTTP_URL="$(to_rallar_control_http_url "${RALLAR_BLACK_BOX_CONTROL_URL}")"
replace_rallar_headless_worker_run_tokens "${new_env_file}"
mv -f -- "${new_env_file}" "${ENV_FILE}"

install_playwright_if_requested
write_systemd_service

echo "==> Starting ${SERVICE_NAME}"
echo "Run id      : ${RALLAR_BLACK_BOX_RUN_ID}"
echo "Agent prefix: ${RALLAR_BLACK_BOX_AGENT_PREFIX}"
echo "Agent count : ${RALLAR_BLACK_BOX_AGENT_COUNT}"
echo "Agent start : ${RALLAR_BLACK_BOX_AGENT_START_INDEX}"
echo "Entry      : ${RALLAR_BLACK_BOX_HEADLESS_ENTRY:-headless}"
echo "Browser eng.: ${RALLAR_BLACK_BOX_BROWSER_ENGINE}"
echo "SPA URL     : ${RALLAR_BLACK_BOX_SPA_URL:-from ${ENV_FILE}}"
echo "Control URL : ${RALLAR_BLACK_BOX_CONTROL_URL}"

# Starts by hand count towards the unit's start limit.
systemctl reset-failed "${SERVICE_NAME}" 2>/dev/null || true
systemctl restart "${SERVICE_NAME}"
wait_for_workers

systemctl --no-pager --full status "${SERVICE_NAME}" || true
