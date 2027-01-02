#!/usr/bin/env bash
set -Eeuo pipefail

ETC_DIR="${RALLAR_ETC_DIR:-/etc/rallar}"
SECRET_FILE="${RALLAR_METERED_SECRET_FILE:-${ETC_DIR}/api-v1.secrets.env}"
SYSTEMCTL_BIN="${RALLAR_SYSTEMCTL_BIN:-systemctl}"
REQUIRE_ROOT="${RALLAR_REQUIRE_ROOT:-1}"
RESTART_SERVICE="${RALLAR_RESTART_SERVICE:-1}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-api-effective-env.sh"
source "${SCRIPT_DIR}/rallar-controller-role.sh"

# Every api replica reads the secret file at start, so a rotation restarts all of them.
declare -a api_replica_services=()
while IFS= read -r api_replica_service; do
	api_replica_services+=("${api_replica_service}")
done < <(rallar_api_replica_services)

usage() {
	cat <<EOF
Usage: sudo ./13-configure-turn.sh [--no-restart]

Creates or updates the root-only TURN assignments in the secret env file that
every API replica unit reads, then restarts ${api_replica_services[*]}.

There are two providers, each with a pair of values:
  Cloudflare  CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN
  Metered     METERED_APP_NAME and METERED_API_KEY

Give one pair or both. A pair that is not given keeps the values the file has.
With a Cloudflare pair in the file the API uses Cloudflare and keeps Metered as
its reserve; without one it uses Metered.

With none of these values in the process environment the script prompts for both
pairs, and an empty first value skips that provider. Prefer the prompts for
manual use so the secrets do not land in shell history.

Environment overrides for tests/automation:
  CLOUDFLARE_TURN_KEY_ID
  CLOUDFLARE_TURN_API_TOKEN
  METERED_APP_NAME
  METERED_API_KEY
  RALLAR_ETC_DIR
  RALLAR_METERED_SECRET_FILE
  RALLAR_SYSTEMCTL_BIN
  RALLAR_RESTART_SERVICE=0
EOF
}

while [[ $# -gt 0 ]]; do
	case "$1" in
	--help | -h)
		usage
		exit 0
		;;
	--no-restart)
		RESTART_SERVICE=0
		shift
		;;
	*)
		echo "Unknown argument: $1" >&2
		usage >&2
		exit 2
		;;
	esac
done

if [[ "${REQUIRE_ROOT}" != "0" && "$(id -u)" != "0" ]]; then
	echo "Run this script as root so /etc/rallar remains root-only." >&2
	exit 1
fi

CLOUDFLARE_TURN_KEY_ID="${CLOUDFLARE_TURN_KEY_ID:-}"
CLOUDFLARE_TURN_API_TOKEN="${CLOUDFLARE_TURN_API_TOKEN:-}"
METERED_APP_NAME="${METERED_APP_NAME:-}"
METERED_API_KEY="${METERED_API_KEY:-}"

prompt_provider_pair() {
	local name="$1"
	local secret_name="$2"
	read -r -p "${name} (empty to skip): " "${name?}"
	[[ -n "${!name}" ]] || return 0
	read -r -s -p "${secret_name}: " "${secret_name?}"
	printf '\n' >&2
}

validate_provider_pair() {
	local name
	if [[ (-z "${!1}" && -n "${!2}") || (-n "${!1}" && -z "${!2}") ]]; then
		echo "Give both ${1} and ${2}, or neither." >&2
		return 1
	fi
	for name in "$@"; do
		if [[ "${!name}" == *[\'\"\\]* || "${!name}" =~ [[:space:]] ]]; then
			echo "${name} must be a simple unquoted environment value." >&2
			return 1
		fi
	done
}

write_preserved_secret_assignments() {
	local line key value
	[[ -e "${SECRET_FILE}" || -L "${SECRET_FILE}" ]] || return 0
	[[ -f "${SECRET_FILE}" && -r "${SECRET_FILE}" && ! -L "${SECRET_FILE}" ]] || {
		echo "Cannot read the existing API secret file for TURN synchronization." >&2
		return 1
	}
	while IFS= read -r line || [[ -n "${line}" ]]; do
		if [[ -z "${line}" || "${line}" =~ ^[[:space:]]*# ]]; then
			printf '%s\n' "${line}"
			continue
		fi
		[[ "${line}" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]] || {
			echo "Unsupported existing API secret assignment for TURN synchronization." >&2
			return 1
		}
		key="${line%%=*}"
		value="$(read_rallar_api_file_value "${SECRET_FILE}" "${key}")" || return 1
		case "${key}" in
		RALLAR_ICE_MODE) ;;
		CLOUDFLARE_TURN_KEY_ID | CLOUDFLARE_TURN_API_TOKEN | METERED_APP_NAME | METERED_API_KEY)
			# A pair that was given replaces the file's pair; one that was not is carried over, unless
			# it is blank, which the API refuses.
			[[ -n "${!key}" || -z "${value}" ]] || printf '%s\n' "${line}"
			;;
		*) printf '%s\n' "${line}" ;;
		esac
	done <"${SECRET_FILE}"
}

# Prints 1 when the file holds the whole pair and 0 when it holds neither value.
read_provider_pair_presence() {
	local env_file="$1"
	local name value status present=0
	for name in "$2" "$3"; do
		if value="$(read_rallar_api_file_value "${env_file}" "${name}")"; then
			[[ -z "${value}" ]] || present=$((present + 1))
		else
			status=$?
			[[ "${status}" == "3" ]] || return "${status}"
		fi
	done
	if [[ "${present}" == "1" ]]; then
		echo "The API secret file would hold only one of ${2} and ${3}." >&2
		return 1
	fi
	printf '%s' "$((present / 2))"
}

if [[ -z "${CLOUDFLARE_TURN_KEY_ID}${CLOUDFLARE_TURN_API_TOKEN}${METERED_APP_NAME}${METERED_API_KEY}" ]]; then
	prompt_provider_pair CLOUDFLARE_TURN_KEY_ID CLOUDFLARE_TURN_API_TOKEN
	prompt_provider_pair METERED_APP_NAME METERED_API_KEY
fi
validate_provider_pair CLOUDFLARE_TURN_KEY_ID CLOUDFLARE_TURN_API_TOKEN
validate_provider_pair METERED_APP_NAME METERED_API_KEY
if [[ -z "${CLOUDFLARE_TURN_KEY_ID}${METERED_APP_NAME}" ]]; then
	echo "No TURN provider values were given." >&2
	exit 1
fi

echo "==> Writing TURN secret env file"
mkdir -p "${ETC_DIR}"
chmod 0700 "${ETC_DIR}"

tmp_file="$(mktemp "${SECRET_FILE}.tmp.XXXXXX")"
chmod 0600 "${tmp_file}"
trap 'rm -f -- "${tmp_file}"' EXIT
if ! write_preserved_secret_assignments >"${tmp_file}"; then
	exit 1
fi
for name in CLOUDFLARE_TURN_KEY_ID CLOUDFLARE_TURN_API_TOKEN METERED_APP_NAME METERED_API_KEY; do
	[[ -z "${!name}" ]] || printf '%s=%s\n' "${name}" "${!name}" >>"${tmp_file}"
done
has_cloudflare="$(read_provider_pair_presence "${tmp_file}" CLOUDFLARE_TURN_KEY_ID CLOUDFLARE_TURN_API_TOKEN)"
read_provider_pair_presence "${tmp_file}" METERED_APP_NAME METERED_API_KEY >/dev/null
ice_mode=metered
[[ "${has_cloudflare}" == "0" ]] || ice_mode=cloudflare
printf 'RALLAR_ICE_MODE=%s\n' "${ice_mode}" >>"${tmp_file}"
mv "${tmp_file}" "${SECRET_FILE}"
chmod 0600 "${SECRET_FILE}"

if [[ "$(id -u)" == "0" ]]; then
	chown root:root "${SECRET_FILE}"
fi

if [[ "${RESTART_SERVICE}" == "0" ]]; then
	echo "TURN secrets installed for ICE mode ${ice_mode}. Restart skipped; run '${SYSTEMCTL_BIN} restart ${api_replica_services[*]}' when ready."
	exit 0
fi

echo "==> Restarting ${api_replica_services[*]}"
"${SYSTEMCTL_BIN}" restart "${api_replica_services[@]}"

echo "TURN secrets installed for ICE mode ${ice_mode}. No secret was printed."
