#!/usr/bin/env bash
set -Eeuo pipefail

# 25-undo-api-rollout.sh asks with --kept-build for the folder in which this commit ran before, when it is still whole.
wants_kept_build=0
[[ "${1:-}" != --kept-build ]] || wants_kept_build=1

RALLAR_REPO_REF="${RALLAR_REPO_REF:-main}"
RALLAR_CHECKOUT_DIR="${RALLAR_CHECKOUT_DIR:-/opt/rallar/ar-eye-hunter}"
RALLAR_API_HOST="${RALLAR_API_HOST:-api.rallar.intactss.com}"
RALLAR_CONTROL_HOST="${RALLAR_CONTROL_HOST:-control.rallar.intactss.com}"
RALLAR_BLACKBOX_HOST="${RALLAR_BLACKBOX_HOST:-blackbox.rallar.intactss.com}"
RALLAR_INCLUDE_CADDY="${RALLAR_INCLUDE_CADDY:-0}"
RALLAR_INSTALL_PLAYWRIGHT="${RALLAR_INSTALL_PLAYWRIGHT:-0}"
RALLAR_BLACK_BOX_BROWSER_ENGINE="${RALLAR_BLACK_BOX_BROWSER_ENGINE:-chromium}"
RALLAR_ACME_EMAIL="${RALLAR_ACME_EMAIL:-}"
RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS="${RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS:-}"
RALLAR_DISTRIBUTED_ARTIFACT_DIR="${RALLAR_DISTRIBUTED_ARTIFACT_DIR:-/tmp/rallar-distributed-runs}"
RALLAR_ROLLOUT_CONTROL_STATE_DIR="${RALLAR_ROLLOUT_CONTROL_STATE_DIR:-/var/lib/rallar-black-box-control}"
RALLAR_ROLLOUT_TMP_DIR="${RALLAR_ROLLOUT_TMP_DIR:-/tmp}"
RALLAR_API_ENV_FILE="${RALLAR_API_ENV_FILE:-/etc/rallar/api-v1.env}"
RALLAR_API_SERVER_TIMING="${RALLAR_API_SERVER_TIMING:-0}"
# Only this script writes these; npm's install scripts and the page builds do not get them.
RALLAR_BLACK_BOX_INVITATION_CODE="${RALLAR_BLACK_BOX_INVITATION_CODE:-}"
RALLAR_API_ADMIN_CLIENT_IDS="${RALLAR_API_ADMIN_CLIENT_IDS:-}"
export -n RALLAR_BLACK_BOX_INVITATION_CODE RALLAR_API_ADMIN_CLIENT_IDS

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/rallar-api-prod-profile.sh"
source "${SCRIPT_DIR}/rallar-controller-role.sh"
source "${SCRIPT_DIR}/rallar-games-prod-profile.sh"
source "${SCRIPT_DIR}/rallar-bun-runtime.sh"
source "${SCRIPT_DIR}/rallar-build-folders.sh"
source "${SCRIPT_DIR}/rallar-api-hold.sh"
source "${SCRIPT_DIR}/rallar-configuration-check.sh"
source "${SCRIPT_DIR}/database-backup/configure-database-backup.sh"
source "${SCRIPT_DIR}/rallar-alerts.sh"
apply_rallar_controller_role

rallar_user_home() {
	local user="${1:-rallar}"
	local home_dir=""

	if command -v getent >/dev/null 2>&1; then
		home_dir="$(getent passwd "${user}" | cut -d: -f6 || true)"
	fi
	if [[ -z "${home_dir}" ]]; then
		home_dir="$(eval "printf '%s' ~${user}" 2>/dev/null || true)"
	fi
	if [[ -z "${home_dir}" || "${home_dir}" == "~${user}" ]]; then
		return 1
	fi

	printf '%s' "${home_dir}"
}

rollout_npm_cache_dir() {
	if [[ -n "${RALLAR_ROLLOUT_NPM_CACHE_DIR:-}" ]]; then
		printf '%s' "${RALLAR_ROLLOUT_NPM_CACHE_DIR}"
		return 0
	fi

	local home_dir
	home_dir="$(rallar_user_home rallar)" || return 1
	printf '%s/.npm/_cacache' "${home_dir}"
}

rollout_npm_log_dir() {
	if [[ -n "${RALLAR_ROLLOUT_NPM_LOG_DIR:-}" ]]; then
		printf '%s' "${RALLAR_ROLLOUT_NPM_LOG_DIR}"
		return 0
	fi

	local home_dir
	home_dir="$(rallar_user_home rallar)" || return 1
	printf '%s/.npm/_logs' "${home_dir}"
}

rollout_playwright_cache_dir() {
	if [[ -n "${RALLAR_ROLLOUT_PLAYWRIGHT_CACHE_DIR:-}" ]]; then
		printf '%s' "${RALLAR_ROLLOUT_PLAYWRIGHT_CACHE_DIR}"
		return 0
	fi

	local home_dir
	home_dir="$(rallar_user_home rallar)" || return 1
	printf '%s/.cache/ms-playwright' "${home_dir}"
}

print_rollout_disk_summary() {
	local label="$1"
	echo "==> Disk usage ${label}"
	df -h "${RALLAR_CHECKOUT_DIR}" /tmp 2>/dev/null || true
}

remove_directory_contents() {
	local dir="$1"
	if [[ -z "${dir}" || "${dir}" == "/" ]]; then
		echo "Refusing unsafe rollout cleanup directory: ${dir:-<empty>}" >&2
		return 1
	fi
	[[ -d "${dir}" ]] || return 0
	find "${dir}" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
}

remove_rollout_path() {
	local path="$1"
	if [[ -z "${path}" || "${path}" == "/" ]]; then
		echo "Refusing unsafe rollout cleanup path: ${path:-<empty>}" >&2
		return 1
	fi
	rm -rf -- "${path}"
}

remove_matching_rollout_paths() {
	local dir="$1"
	local pattern="$2"
	if [[ -z "${dir}" || "${dir}" == "/" ]]; then
		echo "Refusing unsafe rollout cleanup match directory: ${dir:-<empty>}" >&2
		return 1
	fi
	[[ -d "${dir}" ]] || return 0
	find "${dir}" -mindepth 1 -maxdepth 1 -name "${pattern}" -exec rm -rf -- {} +
}

cleanup_rollout_npm_transients() {
	local npm_cache_dir npm_log_dir
	npm_cache_dir="$(rollout_npm_cache_dir || true)"
	npm_log_dir="$(rollout_npm_log_dir || true)"

	if [[ -n "${npm_cache_dir}" ]]; then
		remove_rollout_path "${npm_cache_dir}"
	fi
	if [[ -n "${npm_log_dir}" ]]; then
		remove_rollout_path "${npm_log_dir}"
	fi
}

cleanup_rollout_disk_pressure() {
	print_rollout_disk_summary "before rollout cleanup"
	echo "==> Cleaning rollout transient disk pressure"
	remove_unused_rallar_builds "${RALLAR_CHECKOUT_DIR}" "$@"
	remove_directory_contents "${RALLAR_DISTRIBUTED_ARTIFACT_DIR}"
	cleanup_rollout_npm_transients
	remove_matching_rollout_paths "${RALLAR_ROLLOUT_CONTROL_STATE_DIR}" "control-snapshot.json.tmp-*"
	remove_matching_rollout_paths "${RALLAR_ROLLOUT_TMP_DIR}" "playwright_*"
	print_rollout_disk_summary "after rollout cleanup"
}

sanitize_api_environment_file() {
	local env_file="$1"
	local tmp_file key line
	local allowed_names="|CORS_ORIGINS|RALLAR_API_BASE_URL|RALLAR_WS_BASE_URL|DATABASE_URL|"
	allowed_names+="RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON|"
	allowed_names+="RALLAR_LOGIN_USER_RATE_LIMIT|RALLAR_TIMING_LOGS|RALLAR_APP_INBOX_PHASE_TIMING|"
	allowed_names+="RALLAR_REGISTRATION_IP_RATE_LIMIT|RALLAR_LOGIN_IP_RATE_LIMIT|RALLAR_GRANTED_WS_TOPICS_JSON|"
	allowed_names+="RALLAR_AUTH_CREDENTIAL_SECRET|RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET|"
	allowed_names+="RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS|RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS|"
	allowed_names+="RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT|RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE|"
	allowed_names+="RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE|RALLAR_RTC_TOPOLOGY_MESH_PARAM_K|RALLAR_WS_COMPRESSION|"
	allowed_names+="AUTH_ADMIN_CLIENT_IDS|AUTH_REGISTRATION_INVITATION_CODE|RALLAR_NEARBY_JSON|"

	if [[ ! -f "${env_file}" ]]; then
		echo "Missing ${env_file}. Run 02-deploy-controller.sh first." >&2
		return 1
	fi

	tmp_file="$(mktemp)"
	while IFS= read -r line; do
		key="${line%%=*}"
		if [[ -n "${key}" && "${allowed_names}" == *"|${key}|"* ]]; then
			printf '%s\n' "${line}" >>"${tmp_file}"
		fi
	done <"${env_file}"
	printf 'RALLAR_API_CONFIGURATION_PROFILE=prod\nRALLAR_ICE_MODE=local\n' >>"${tmp_file}"
	install -m 0600 "${tmp_file}" "${env_file}"
	rm -f "${tmp_file}"
}

# The value can be a secret, so awk gets it in its environment: every user of the server can read a command line.
update_env_value() {
	local env_file="$1"
	local key="$2"
	local value="$3"
	local tmp_file

	if [[ ! -f "${env_file}" ]]; then
		echo "Missing ${env_file}. Run 02-deploy-controller.sh first." >&2
		exit 1
	fi

	tmp_file="$(mktemp)"
	VALUE="${value}" awk -v key="${key}" '
    BEGIN { value = ENVIRON["VALUE"]; replaced = 0 }
    $0 ~ "^" key "=" {
      if (!replaced && value != "") {
        print key "=" value
        replaced = 1
      }
      next
    }
    { print }
    END {
      if (!replaced && value != "") {
        print key "=" value
      }
    }
  ' "${env_file}" >"${tmp_file}"
	if [[ "$(id -u)" == "0" ]]; then
		install -m 0600 -o root -g root "${tmp_file}" "${env_file}"
	else
		install -m 0600 "${tmp_file}" "${env_file}"
	fi
	rm -f "${tmp_file}"
}

# Acceptance runs are uninstrumented and diagnostic runs opt in; the API's timing lines default on, so off is explicit.
write_api_timing_environment() {
	local server_timing
	server_timing="$(printf '%s' "${RALLAR_API_SERVER_TIMING}" | tr '[:upper:]' '[:lower:]')"
	if [[ "${server_timing}" == 1 || "${server_timing}" == true || "${server_timing}" == yes || "${server_timing}" == on ]]; then
		update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_TIMING_LOGS" "1"
		update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_APP_INBOX_PHASE_TIMING" "true"
	else
		update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_TIMING_LOGS" "0"
		update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_APP_INBOX_PHASE_TIMING" "false"
	fi
}

write_api_prod_profile_environment() {
	local database_url operator_client_ids
	database_url="$(read_rallar_api_database_url "${RALLAR_API_ENV_FILE}")" || return 1
	operator_client_ids="$(resolve_rallar_api_operator_client_ids "${RALLAR_API_ENV_FILE}" "${RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS}")" || return 1
	update_env_value "${RALLAR_API_ENV_FILE}" "DATABASE_URL" "${database_url}"
	update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS" "${operator_client_ids}"
	update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_GRANTED_WS_TOPICS_JSON" "${RALLAR_API_GRANTED_WS_TOPICS_JSON}"
	# Only initialize an absent setting. An operator may have disabled or restricted a document type.
	if ! grep -q '^RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON=' "${RALLAR_API_ENV_FILE}"; then
		update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON" "${RALLAR_API_CRDT_DEFAULTS}"
	fi
}

# An older build refuses to start on runs that only a newer one can read, so the way back needs the file from before.
# The server replaces that file by a rename, so a copy of the live one is whole. A failed copy ends the rollout with the server still running.
copy_control_snapshot() {
	local snapshot="${RALLAR_ROLLOUT_CONTROL_STATE_DIR}/control-snapshot.json" incomplete copy
	[[ -e "${snapshot}" ]] || return 0
	copy="${snapshot}.before-$(date -u +%Y%m%dT%H%M%SZ)-${current_revision}"
	incomplete="$(mktemp "${snapshot}.tmp-XXXXXX")" || return 1
	if ! cp -p -- "${snapshot}" "${incomplete}" || ! mv -- "${incomplete}" "${copy}"; then
		rm -f -- "${incomplete}"
		return 1
	fi
	find "${RALLAR_ROLLOUT_CONTROL_STATE_DIR}" -maxdepth 1 -name 'control-snapshot.json.before-*' | sort | head -n -5 | xargs -r -d '\n' rm -f --
	echo "::notice::The stored runs from before this rollout are in ${copy} on the server."
}

stopped_services=0

restart_stopped_services_on_error() {
	local exit_code="$?"
	if [[ "${stopped_services}" == "1" ]]; then
		echo
		echo "Rollout failed after services were stopped. Attempting to start controller services again." >&2
		local service failure_file
		for service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
			failure_file="$(rallar_role_service_failure_file "${service}" || true)"
			if [[ -n "${failure_file}" && -e "${failure_file}" ]]; then
				echo "::error::${service} stays stopped: $(cat "${failure_file}")" >&2
				continue
			fi
			systemctl start "${service}" || true
		done
		if [[ "${RALLAR_INCLUDE_CADDY}" == "1" || "${RALLAR_INCLUDE_CADDY}" == "true" ]]; then
			systemctl start caddy.service || true
		else
			systemctl reload caddy.service || systemctl restart caddy.service || true
		fi
	fi
	exit "${exit_code}"
}

update_api_rtc_topology_env() {
	local key
	local keys=(
		RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT
		RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE
		RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE
		RALLAR_RTC_TOPOLOGY_MESH_PARAM_K
	)

	for key in "${keys[@]}"; do
		if [[ "${!key+x}" == "x" ]]; then
			update_env_value "${RALLAR_API_ENV_FILE}" "${key}" "${!key}"
		fi
	done
}

# Hosted test runs register their users with the code in the GitHub secret, so a rollout from GitHub gives the server the
# same one.
write_api_invitation_code() {
	write_api_github_secret RALLAR_BLACK_BOX_INVITATION_CODE AUTH_REGISTRATION_INVITATION_CODE
}

# The secret is the whole list, so an administrator that it no longer names is one no more.
write_api_admin_client_ids() {
	write_api_github_secret RALLAR_API_ADMIN_CLIENT_IDS AUTH_ADMIN_CLIENT_IDS
}

# Without the secret the server keeps what it has. The new build checks what the value says before anything stops.
write_api_github_secret() {
	local secret_name="$1" key="$2"
	local value="${!secret_name}" effective_value
	[[ -n "${value}" ]] || return 0
	if [[ "${value}" == *[\'\"\\]* || "${value}" =~ [[:space:]] ]]; then
		echo "The GitHub secret ${secret_name} must be one line without spaces, quotes or backslashes. Save it again." >&2
		return 1
	fi
	update_env_value "${RALLAR_API_ENV_FILE}" "${key}" "${value}"
	effective_value="$(read_rallar_api_effective_env_value "${RALLAR_API_ENV_FILE}" "${key}")" || return $?
	if [[ "${effective_value}" != "${value}" ]]; then
		echo "Remove ${key} from ${RALLAR_API_SECRET_FILE}: it overrides the GitHub secret ${secret_name}." >&2
		return 1
	fi
}

# The switch for Find nearby on Rallar Table. Every API rollout from GitHub brings the repository variable TABLE_NEARBY, empty
# when there is none: `true` is on, and anything else is off. A rollout by hand brings none, so the server keeps what it has.
write_api_nearby_setting() {
	local key=RALLAR_NEARBY_JSON status secret value=''
	[[ "${TABLE_NEARBY+x}" == x ]] || return 0
	if [[ -e "${RALLAR_API_SECRET_FILE}" || -L "${RALLAR_API_SECRET_FILE}" ]]; then
		status=0
		read_rallar_api_file_value "${RALLAR_API_SECRET_FILE}" "${key}" >/dev/null 2>&1 || status=$?
		if [[ "${status}" != 3 ]]; then
			echo "Remove ${key} from ${RALLAR_API_SECRET_FILE}: it overrides the GitHub variable TABLE_NEARBY." >&2
			return 1
		fi
	fi
	if [[ "${TABLE_NEARBY}" == true ]]; then
		# Another secret would hide the tables that are listed at that moment.
		secret="$(sed -nE "s/^${key}=.*\"secret\":\"([0-9a-f]{64})\".*/\\1/p" "${RALLAR_API_ENV_FILE}")" || return 1
		[[ -n "${secret}" ]] || secret="$(openssl rand -hex 32)" || return 1
		# Caddy on this server reaches the replicas at the loopback address they bind, and so from that address.
		value='{"scopes":[{"applicationId":"rallar-table","workspaceId":"default"}],"policy":{"mode":"trusted-proxy",'
		value+="\"secret\":\"${secret}\",\"trustedProxyAddresses\":[\"${RALLAR_LOOPBACK_SERVER_HOSTNAME}\"]}}"
	fi
	update_env_value "${RALLAR_API_ENV_FILE}" "${key}" "${value}"
}

require_writable_api_diagnostic_configuration() {
	local key status server_timing requested=0
	server_timing="$(printf '%s' "${RALLAR_API_SERVER_TIMING}" | tr '[:upper:]' '[:lower:]')"
	case "${server_timing}" in 1 | true | yes | on) requested=1 ;; esac
	for key in RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE \
		RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE RALLAR_RTC_TOPOLOGY_MESH_PARAM_K; do
		if [[ "${!key+x}" == x ]]; then requested=1; fi
	done
	[[ "${requested}" == 1 ]] || return 0
	[[ -e "${RALLAR_API_SECRET_FILE}" || -L "${RALLAR_API_SECRET_FILE}" ]] || return 0
	for key in RALLAR_TIMING_LOGS RALLAR_APP_INBOX_PHASE_TIMING \
		RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE \
		RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE RALLAR_RTC_TOPOLOGY_MESH_PARAM_K; do
		if read_rallar_api_file_value "${RALLAR_API_SECRET_FILE}" "${key}" >/dev/null; then
			echo "Secret-file override for ${key} cannot be changed by rollout." >&2
			return 1
		else
			status=$?
			[[ "${status}" == 3 ]] || return "${status}"
		fi
	done
}

resolve_operator_token_ttl_ms() {
	local ttl status
	if [[ "${RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS+x}" == x ]]; then
		ttl="${RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS}"
	elif ttl="$(read_rallar_api_effective_env_value "${RALLAR_API_ENV_FILE}" RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS)"; then
		:
	else
		status=$?
		[[ "${status}" == 3 ]] || return "${status}"
		ttl=86400000
	fi
	[[ "${ttl}" =~ ^[1-9][0-9]*$ ]] || {
		echo "RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS must be a positive integer." >&2
		return 1
	}
	printf '%s' "${ttl}"
}

run_rollout_self_test() {
	case "${RALLAR_ROLLOUT_SCRIPT_SELF_TEST:-}" in
	resolve-ref)
		resolve_rallar_bun_runnable_commit "${RALLAR_CHECKOUT_DIR}" "${RALLAR_REPO_REF}"
		;;
	cleanup-disk-pressure)
		cleanup_rollout_disk_pressure
		echo "cleanedRolloutDiskPressure=true"
		;;
	normalize-api-environment)
		sanitize_api_environment_file "${RALLAR_API_ENV_FILE}"
		echo "normalizedApiEnvironment=true"
		;;
	write-api-timing-environment)
		write_api_timing_environment
		echo "wroteApiTimingEnvironment=true"
		;;
	restart-after-failure)
		stopped_services=1
		restart_stopped_services_on_error
		;;
	write-api-prod-environment)
		write_api_prod_profile_environment
		echo "wroteApiProdEnvironment=true"
		;;
	write-api-optional-environment)
		update_api_rtc_topology_env
		echo "wroteApiOptionalEnvironment=true"
		;;
	write-api-invitation-code)
		write_api_invitation_code
		echo "wroteApiInvitationCode=true"
		;;
	write-api-admin-client-ids)
		write_api_admin_client_ids
		echo "wroteApiAdminClientIds=true"
		;;
	write-role-units)
		write_rallar_role_units
		echo "wroteRoleUnits=true"
		;;
	preflight-api-overrides)
		require_writable_api_diagnostic_configuration
		echo "writableApiDiagnosticConfiguration=true"
		;;
	*)
		echo "Unknown RALLAR_ROLLOUT_SCRIPT_SELF_TEST: ${RALLAR_ROLLOUT_SCRIPT_SELF_TEST}" >&2
		return 2
		;;
	esac
}

if [[ "${RALLAR_ROLLOUT_SCRIPT_SELF_TEST:-0}" != "0" ]]; then
	run_rollout_self_test
	exit 0
fi

if [[ "$(id -u)" != "0" ]]; then
	echo "Run this script as root." >&2
	exit 1
fi

source "${SCRIPT_DIR}/rallar-controller-lock.sh"
rallar_lock_controller
source "${SCRIPT_DIR}/rallar-public-spa-env.sh"
source "${SCRIPT_DIR}/rallar-playwright-install.sh"
source "${SCRIPT_DIR}/rallar-headless-worker-env.sh"
source "${SCRIPT_DIR}/rallar-deployment-readiness.sh"
if [[ "${RALLAR_PRESERVE_PUBLIC_SETTINGS:-0}" == 1 ]]; then
	public_settings="$(read_rallar_public_spa_settings)"
	while IFS='=' read -r key value; do
		case "${key}" in
		VITE_RALLAR_APPLICATION_ID) key=RALLAR_BLACK_BOX_APPLICATION_ID ;;
		VITE_RALLAR_WORKSPACE_ID) key=RALLAR_BLACK_BOX_WORKSPACE_ID ;;
		esac
		printf -v "${key}" '%s' "${value}"
	done <<<"${public_settings}"
	unset public_settings key value
fi
kept_build_dir=''
if [[ "${wants_kept_build}" == 1 ]]; then
	if kept_build_dir="$(read_kept_rallar_api_build_dir "${RALLAR_REPO_REF}")"; then
		use_rallar_black_box_page_settings "${kept_build_dir}/${RALLAR_API_PAGE_SETTINGS_FILE}"
		echo 'RALLAR_RUN_SUMMARY=The server still had that build, so nothing was downloaded or built.'
	else
		echo 'RALLAR_RUN_SUMMARY=The server did not have that build any more, or not whole, so it was downloaded and built again.'
	fi
fi
apply_rallar_public_spa_defaults
apply_rallar_public_cors_defaults

services=("${RALLAR_ROLE_APP_SERVICES[@]}")

if [[ "${RALLAR_INCLUDE_CADDY}" == "1" || "${RALLAR_INCLUDE_CADDY}" == "true" ]]; then
	services+=(caddy.service)
fi

require_command() {
	if ! command -v "$1" >/dev/null 2>&1; then
		echo "Missing required command: $1. Run 01-install-runtime.sh first." >&2
		exit 1
	fi
}

run_with_heartbeat() {
	local label="$1"
	shift

	local interval="${RALLAR_LONG_COMMAND_HEARTBEAT_SECONDS:-30}"
	if ! [[ "${interval}" =~ ^[1-9][0-9]*$ ]]; then
		interval="30"
	fi

	"$@" &
	local pid=$!

	while kill -0 "${pid}" 2>/dev/null; do
		local elapsed=0
		while [[ "${elapsed}" -lt "${interval}" ]]; do
			sleep 1
			if ! kill -0 "${pid}" 2>/dev/null; then
				break 2
			fi
			elapsed=$((elapsed + 1))
		done
		echo "  ${label} still running at $(date -u +%Y-%m-%dT%H:%M:%SZ)"
	done

	local status
	set +e
	wait "${pid}"
	status=$?
	set -e
	return "${status}"
}

normalize_api_environment_allowlist() {
	sanitize_api_environment_file "${RALLAR_API_ENV_FILE}"
	chown root:root "${RALLAR_API_ENV_FILE}"
}

ensure_operator_token_secret() {
	local ttl="$1" secret
	secret="$(read_rallar_api_effective_env_value "${RALLAR_API_ENV_FILE}" RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET)"

	update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET" "${secret}"
	update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS" "${ttl}"
}

ensure_api_auth_credential_secret() {
	local secret
	secret="$(read_rallar_api_effective_env_value "${RALLAR_API_ENV_FILE}" RALLAR_AUTH_CREDENTIAL_SECRET)"
	if ((${#secret} < 32)); then
		echo "RALLAR_AUTH_CREDENTIAL_SECRET must contain at least 32 characters." >&2
		exit 1
	fi

	update_env_value "${RALLAR_API_ENV_FILE}" "RALLAR_AUTH_CREDENTIAL_SECRET" "${secret}"
}

update_api_cors_origins() {
	apply_rallar_public_cors_defaults
	update_env_value "${RALLAR_API_ENV_FILE}" "CORS_ORIGINS" "${RALLAR_API_CORS_ORIGINS}"
}

update_game_cors_origins() {
	echo "==> Updating the CORS origins of the game servers"
	update_env_value "${RALLAR_RELIC_ENV_FILE}" "CORS_ORIGINS" "${RALLAR_RELIC_CORS_ORIGINS}"
	update_env_value "${RALLAR_AR_EYE_ENV_FILE}" "CORS_ORIGINS" "${RALLAR_AR_EYE_CORS_ORIGINS}"
}

update_control_allowed_origins() {
	apply_rallar_public_cors_defaults
	update_env_value "${RALLAR_CONTROL_ENV_FILE}" "RALLAR_BLACK_BOX_ALLOWED_ORIGINS" "${RALLAR_BLACK_BOX_ALLOWED_ORIGINS}"
}

# Brings the API environment file that RALLAR_API_ENV_FILE names to this rollout's settings.
update_api_environment() {
	echo "==> Normalizing API environment allowlist"
	normalize_api_environment_allowlist

	echo "==> Updating API CORS origins"
	update_api_cors_origins

	echo "==> Updating API RTC topology env"
	update_api_rtc_topology_env

	echo "==> Writing the invitation code of the GitHub secret, when there is one"
	write_api_invitation_code

	echo "==> Writing the administrators of the GitHub secret, when there is one"
	write_api_admin_client_ids

	echo "==> Writing the nearby setting of the GitHub variable, when a workflow brings it"
	write_api_nearby_setting

	echo "==> Writing API timing env"
	write_api_timing_environment

	echo "==> Ensuring black-box operator token broker secret"
	ensure_operator_token_secret "${operator_token_ttl_ms}"

	echo "==> Ensuring stable API auth credential secret"
	ensure_api_auth_credential_secret

	echo "==> Writing API prod profile env"
	write_api_prod_profile_environment
}

# Asks the new build about the complete configuration it will start with, prepared in the staging directory, so a
# refusal leaves the live files and the running services as they are.
check_new_build_configuration() {
	case "${RALLAR_CONTROLLER_ROLE}" in
	api)
		install -m 0600 "${RALLAR_API_ENV_FILE}" "${staging_dir}/"
		local RALLAR_API_ENV_FILE="${staging_dir}/${RALLAR_API_ENV_FILE##*/}"
		update_api_environment
		;;
	games)
		install -m 0600 "${RALLAR_RELIC_ENV_FILE}" "${RALLAR_AR_EYE_ENV_FILE}" "${staging_dir}/"
		local RALLAR_RELIC_ENV_FILE="${staging_dir}/${RALLAR_RELIC_ENV_FILE##*/}"
		local RALLAR_AR_EYE_ENV_FILE="${staging_dir}/${RALLAR_AR_EYE_ENV_FILE##*/}"
		update_game_cors_origins
		;;
	esac
	local RALLAR_REPLICA_LINK_DIR="${staging_dir}/link"
	check_rallar_new_build
}

# Puts the checked environment file in place together with the units of the servers that read it. A failure before the
# last rename leaves the old file, for the old build that can still start.
install_checked_environment_and_units() {
	local env_file="$1"
	shift
	install -m 0600 -o root -g root "${staging_dir}/${env_file##*/}" "${env_file}.new"
	install_rallar_role_units "$@"
	mv -f -- "${env_file}.new" "${env_file}"
}

RALLAR_BLACK_BOX_PAGES_DIR=/var/www/rallar-black-box

# Copies the new build's pages beside the published ones, so that a full disk ends the rollout with both untouched.
prepare_rallar_black_box_pages() {
	local build_dir="$1" new_dir="${RALLAR_BLACK_BOX_PAGES_DIR}.new"
	rm -rf -- "${new_dir}"
	install -d -m 0755 -o caddy -g caddy "${new_dir}" "${new_dir}/headless"
	rsync -a "${build_dir}/apps/rallar-black-box/dist/" "${new_dir}/"
	rsync -a "${build_dir}/apps/rallar-black-box-headless/dist/" "${new_dir}/headless/"
	chown -R caddy:caddy "${new_dir}"
}

# A rollout that was killed between the two renames left no published pages.
publish_rallar_black_box_pages() {
	local old_dir="${RALLAR_BLACK_BOX_PAGES_DIR}.old"
	rm -rf -- "${old_dir}"
	[[ ! -e "${RALLAR_BLACK_BOX_PAGES_DIR}" ]] || mv -- "${RALLAR_BLACK_BOX_PAGES_DIR}" "${old_dir}"
	mv -- "${RALLAR_BLACK_BOX_PAGES_DIR}.new" "${RALLAR_BLACK_BOX_PAGES_DIR}"
	rm -rf -- "${old_dir}"
}

require_command git
require_command npm
require_command bun
require_rallar_min_bun_version
require_command rsync
require_command curl
require_command openssl
require_command caddy

if [[ ! -d "${RALLAR_CHECKOUT_DIR}/.git" ]]; then
	echo "Missing git checkout at ${RALLAR_CHECKOUT_DIR}. Run 02-deploy-controller.sh first." >&2
	exit 1
fi

case "${RALLAR_CONTROLLER_ROLE}" in
api)
	validate_rallar_api_existing_store_configuration "${RALLAR_API_ENV_FILE}"
	require_writable_api_diagnostic_configuration
	operator_token_ttl_ms="$(resolve_operator_token_ttl_ms)"
	;;
games)
	read_rallar_game_database_url "${RALLAR_RELIC_ENV_FILE}" "${RALLAR_RELIC_DATABASE_ROLE}" "${RALLAR_RELIC_DATABASE_NAME}" "${RALLAR_RELIC_STORE_FAILURE_FILE}" >/dev/null
	read_rallar_game_database_url "${RALLAR_AR_EYE_ENV_FILE}" "${RALLAR_AR_EYE_DATABASE_ROLE}" "${RALLAR_AR_EYE_DATABASE_NAME}" "${RALLAR_AR_EYE_STORE_FAILURE_FILE}" >/dev/null
	;;
esac

running_build_dir="$(read_rallar_running_build_dir)"
rallar_playwright_operation_stage "rollout-checkout"
if [[ -n "${kept_build_dir}" ]]; then
	new_commit="${RALLAR_REPO_REF}"
else
	new_commit="$(resolve_rallar_bun_runnable_commit "${RALLAR_CHECKOUT_DIR}" "${RALLAR_REPO_REF}")"
fi
if [[ "${RALLAR_CONTROLLER_ROLE}" == api ]]; then
	require_rallar_api_rollout_allowed "${running_build_dir}" "${new_commit}"
fi
running_build_changes="$(read_rallar_build_changes "${running_build_dir}")"
if [[ -n "${running_build_changes}" ]]; then
	echo "The running build has local changes; refusing controlled rollout:" >&2
	printf '%s\n' "${running_build_changes}" >&2
	exit 1
fi

previous_revision="$(git -C "${running_build_dir}" rev-parse --short HEAD)"

echo "==> Controlled rollout from ${previous_revision} to ${RALLAR_REPO_REF}"
echo "Running build: ${running_build_dir}"
echo "Services:"
printf "  %s\n" "${services[@]}"
echo
case "${RALLAR_CONTROLLER_ROLE}" in
api)
	echo "Note: the rollout preserves the API-v1 Postgres store ${RALLAR_API_DATABASE_NAME} and applies migrations before the API starts."
	;;
games)
	echo "Note: the rollout preserves the game Postgres stores and applies migrations before the game servers start."
	;;
esac

trap restart_stopped_services_on_error ERR

current_revision="$(git -C "${RALLAR_CHECKOUT_DIR}" rev-parse --short "${new_commit}")"

builds_to_keep=()
if [[ "${RALLAR_CONTROLLER_ROLE}" == api ]]; then
	mapfile -t builds_to_keep < <(
		read_rallar_api_builds_to_keep "$(git -C "${running_build_dir}" rev-parse HEAD)" "${new_commit}" "${kept_build_dir:+1}"
	)
fi
cleanup_rollout_disk_pressure "${builds_to_keep[@]}"

if [[ -n "${kept_build_dir}" ]]; then
	RALLAR_BUILD_DIR="${kept_build_dir}"
	echo "Kept build: ${RALLAR_BUILD_DIR}"
else
	echo "==> Adding the new build's folder"
	create_rallar_build_dir "${RALLAR_CHECKOUT_DIR}" "${new_commit}"
	echo "New build: ${RALLAR_BUILD_DIR}"

	echo "==> Installing npm dependencies"
	rallar_playwright_operation_stage "rollout-npm-dependencies"
	runuser -u rallar -- npm --prefix "${RALLAR_BUILD_DIR}" ci
	cleanup_rollout_npm_transients
	print_rollout_disk_summary "after npm dependency cleanup"
fi
carry_rallar_api_hold "${running_build_dir}" "${RALLAR_BUILD_DIR}"

if [[ "${RALLAR_CONTROLLER_ROLE}" == "api" || "${RALLAR_CONTROLLER_ROLE}" == "control" ]] &&
	{ [[ "${RALLAR_INSTALL_PLAYWRIGHT}" == "1" || "${RALLAR_INSTALL_PLAYWRIGHT}" == "true" ]]; }; then
	install_rallar_playwright_browser "${RALLAR_BUILD_DIR}" "${RALLAR_BLACK_BOX_BROWSER_ENGINE}"
fi

if [[ "${RALLAR_CONTROLLER_ROLE}" == "api" && -z "${kept_build_dir}" ]]; then
	echo "==> Building rallar-black-box SPA"
	rallar_playwright_operation_stage "rollout-spa-build"
	build_rallar_black_box_spa "${RALLAR_BUILD_DIR}"
fi

if [[ "${RALLAR_ROLE_HAS_POSTGRES}" == "1" ]]; then
	echo "==> Ensuring the PostgreSQL server"
	rallar_playwright_operation_stage "rollout-postgres-server"
	install_rallar_api_postgres_server
	prepare_rallar_database_backup
fi

if [[ "${RALLAR_CONTROLLER_ROLE}" == control ]]; then
	staging_dir="$(mktemp -d)"
else
	staging_dir="$(create_rallar_replica_link_staging_dir)"
fi
trap 'rm -rf -- "${staging_dir}"' EXIT
if [[ "${RALLAR_CONTROLLER_ROLE}" != control ]]; then
	echo "==> Preparing the replica link certificates"
	prepare_rallar_replica_link_certificates "${staging_dir}"
fi

echo "==> Checking the new build's configuration"
check_new_build_configuration

if [[ "${RALLAR_CONTROLLER_ROLE}" == control ]]; then
	echo "==> Copying the stored runs"
	copy_control_snapshot
else
	echo "==> Installing the replica link certificates"
	install_rallar_replica_link_certificates "${staging_dir}"
fi

# Everything from here to the stop leaves the running build as it is, and everything after the stop is time without a server.
if [[ "${RALLAR_CONTROLLER_ROLE}" == api ]]; then
	echo "==> Preparing SPA static files"
	prepare_rallar_black_box_pages "${RALLAR_BUILD_DIR}"
fi

is_database_backup_applied=0
if [[ "${RALLAR_ROLE_HAS_POSTGRES}" == 1 ]] && ! does_rallar_database_backup_restart_postgres; then
	echo "==> Applying the database backup settings"
	rallar_playwright_operation_stage "rollout-database-backup"
	apply_rallar_database_backup
	is_database_backup_applied=1
fi

has_every_migration=0
if [[ "${RALLAR_CONTROLLER_ROLE}" == api ]]; then
	echo "==> Asking whether a migration waits"
	rallar_playwright_operation_stage "rollout-migration-status"
	if has_rallar_api_postgres_store_every_migration "${RALLAR_BUILD_DIR}" "$(read_rallar_api_database_url "${RALLAR_API_ENV_FILE}")"; then
		has_every_migration=1
	fi
fi

echo "==> Stopping services for publish/start"
stopped_services=1
for service in "${services[@]}"; do
	systemctl stop "${service}"
done

if [[ "${RALLAR_ROLE_HAS_POSTGRES}" == 1 && "${is_database_backup_applied}" == 0 ]]; then
	echo "==> Applying the database backup settings"
	rallar_playwright_operation_stage "rollout-database-backup"
	apply_rallar_database_backup
fi

# The units change after the stop: until then a server that ends is started again as the build it was. Each game's unit
# and environment change right before that game's migration, so the second game can still start as the old build when the
# first fails.
echo "==> Installing the systemd units of the new build"
case "${RALLAR_CONTROLLER_ROLE}" in
api)
	rallar_playwright_operation_stage "rollout-postgres-store"
	install_checked_environment_and_units "${RALLAR_API_ENV_FILE}" "${RALLAR_ROLE_APP_SERVICES[@]}"
	if [[ "${has_every_migration}" == 1 ]]; then
		rm -f -- "${RALLAR_API_STORE_FAILURE_FILE}"
	else
		migrate_rallar_api_postgres_store "${RALLAR_BUILD_DIR}" "$(read_rallar_api_database_url "${RALLAR_API_ENV_FILE}")"
	fi
	;;
control)
	install_rallar_role_units "${RALLAR_ROLE_APP_SERVICES[@]}"
	echo "==> Updating control-server browser origins"
	update_control_allowed_origins
	;;
games)
	rallar_playwright_operation_stage "rollout-postgres-store"
	install_checked_environment_and_units "${RALLAR_RELIC_ENV_FILE}" "${RALLAR_RELIC_SERVICE}"
	select_rallar_postgres_store "${RALLAR_RELIC_DATABASE_ROLE}" "${RALLAR_RELIC_DATABASE_NAME}" "${RALLAR_RELIC_STORE_FAILURE_FILE}"
	migrate_rallar_api_postgres_store "${RALLAR_BUILD_DIR}" "$(read_rallar_api_database_url "${RALLAR_RELIC_ENV_FILE}")"
	install_checked_environment_and_units "${RALLAR_AR_EYE_ENV_FILE}" "${RALLAR_AR_EYE_SERVICE}"
	select_rallar_postgres_store "${RALLAR_AR_EYE_DATABASE_ROLE}" "${RALLAR_AR_EYE_DATABASE_NAME}" "${RALLAR_AR_EYE_STORE_FAILURE_FILE}"
	migrate_rallar_api_postgres_store "${RALLAR_BUILD_DIR}" "$(read_rallar_api_database_url "${RALLAR_AR_EYE_ENV_FILE}")"
	;;
esac

echo "==> Starting services"
rallar_playwright_operation_stage "rollout-service-start"
systemctl enable --now "${RALLAR_ROLE_APP_SERVICES[@]}"

# Caddy alone reads these, so they change while the servers start.
if [[ "${RALLAR_CONTROLLER_ROLE}" == api ]]; then
	echo "==> Publishing SPA static files"
	publish_rallar_black_box_pages
	echo "==> Writing SPA public env audit"
	write_rallar_black_box_spa_env_file
fi
echo "==> Writing Caddyfile"
write_rallar_role_caddyfile

# Caddy asks only the API servers whether they are up: at once when it starts or reloads, and then every
# health_interval. So on api it reloads once they answer: a reload before that leaves the players out for one more
# interval. The other roles reload at once, which closes no socket that has already returned.
if [[ "${RALLAR_INCLUDE_CADDY}" == "1" || "${RALLAR_INCLUDE_CADDY}" == "true" ]]; then
	systemctl start caddy.service
elif [[ "${RALLAR_CONTROLLER_ROLE}" != api ]]; then
	systemctl reload caddy.service || systemctl restart caddy.service
fi

rallar_playwright_operation_stage "rollout-service-health"
if [[ "${RALLAR_CONTROLLER_ROLE}" == api ]]; then
	for api_replica_port in "${RALLAR_API_REPLICA_PORTS[@]}"; do
		wait_for_url "API-v1 config ${api_replica_port}" "http://127.0.0.1:${api_replica_port}/api/config"
	done
	systemctl reload caddy.service || systemctl restart caddy.service
fi
stopped_services=0
trap - ERR

case "${RALLAR_CONTROLLER_ROLE}" in
api)
	for api_replica_port in "${RALLAR_API_REPLICA_PORTS[@]}"; do
		wait_for_url "API-v1 docs ${api_replica_port}" "http://127.0.0.1:${api_replica_port}/api/docs"
	done
	;;
control)
	wait_for_url "control health" "http://127.0.0.1:5180/health" -H "x-forwarded-proto: https"
	if [[ "${RALLAR_PRESERVE_PUBLIC_SETTINGS:-0}" == 1 ]]; then
		verify_rallar_control_public_cors >/dev/null 2>&1 || {
			echo 'Public control CORS verification failed for preserved settings.' >&2
			exit 1
		}
	else
		verify_rallar_control_public_cors
	fi
	;;
games)
	wait_for_url "Relic Hunter config" "http://127.0.0.1:${RALLAR_RELIC_PORT}/api/config"
	wait_for_url "AR Eye Hunter config" "http://127.0.0.1:${RALLAR_AR_EYE_PORT}/api/config"
	;;
esac

if [[ "${RALLAR_CONTROLLER_ROLE}" == "api" ]]; then
	deployment_browser_status="not-verified"
	if verify_rallar_playwright_browser \
		"${RALLAR_BUILD_DIR}" "${RALLAR_BLACK_BOX_BROWSER_ENGINE}"; then
		deployment_browser_status="passed"
	elif [[ "${RALLAR_INSTALL_PLAYWRIGHT}" == "1" || "${RALLAR_INSTALL_PLAYWRIGHT}" == "true" ]]; then
		echo "Playwright browser verification failed after an explicit install." >&2
		exit 1
	else
		echo "Playwright browser is not verified for this deployment; run-only Hetzner recipes will be rejected." >&2
	fi

	rallar_playwright_operation_stage "deployment-readiness"
	RALLAR_DEPLOYMENT_BROWSER_STATUS="${deployment_browser_status}" \
		RALLAR_DEPLOYMENT_API_HEALTH_STATUS=passed \
		RALLAR_DEPLOYMENT_CONTROL_HEALTH_STATUS=passed \
		RALLAR_DEPLOYMENT_PUBLIC_HEALTH_STATUS=passed \
		write_rallar_deployment_readiness "${RALLAR_BUILD_DIR}"
	note_completed_rallar_api_rollout "${RALLAR_CHECKOUT_DIR}" "${RALLAR_BUILD_DIR}"
fi

refresh_rallar_alerts "${SCRIPT_DIR}"

echo
"${SCRIPT_DIR}/07-status-controller.sh"

# Nothing that can fail comes after this: an undo that ends red is one that `undo` completes.
if [[ "${RALLAR_CONTROLLER_ROLE}" == "api" ]]; then
	complete_rallar_api_undo "${RALLAR_BUILD_DIR}" "${new_commit}"
fi

echo
echo "Rollout complete: ${previous_revision} -> ${current_revision}"
