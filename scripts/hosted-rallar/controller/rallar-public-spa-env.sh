#!/usr/bin/env bash

RALLAR_BLACK_BOX_SPA_ENV_FILE="${RALLAR_BLACK_BOX_SPA_ENV_FILE:-/etc/rallar/black-box-spa.env}"

read_rallar_public_spa_settings() {
	local key value mirror index
	local RALLAR_API_SECRET_FILE="${RALLAR_API_SECRET_FILE:-/etc/rallar/api-v1.secrets.env}"
	local keys=(
		RALLAR_BLACK_BOX_SPA_URL RALLAR_BLACK_BOX_CONTROL_URL RALLAR_API_BASE_URL
		RALLAR_API_CORS_ORIGINS RALLAR_BLACK_BOX_ALLOWED_ORIGINS
		RALLAR_BLACK_BOX_ROOM_ID RALLAR_BLACK_BOX_AGENT_PREFIX RALLAR_BLACK_BOX_AGENT_COUNT
		VITE_RALLAR_APPLICATION_ID VITE_RALLAR_WORKSPACE_ID
	)
	local originals=(RALLAR_API_BASE_URL RALLAR_BLACK_BOX_CONTROL_URL RALLAR_BLACK_BOX_ROOM_ID
		RALLAR_BLACK_BOX_AGENT_PREFIX RALLAR_BLACK_BOX_AGENT_COUNT)
	local mirrors=(VITE_RALLAR_API_BASE_URL VITE_RALLAR_CONTROL_URL VITE_RALLAR_ROOM_ID
		VITE_RALLAR_RUNNER_AGENT_PREFIX VITE_RALLAR_RUNNER_AGENT_COUNT)
	local "${keys[@]}"
	for key in "${keys[@]}"; do
		value="$(read_rallar_api_file_value "${RALLAR_BLACK_BOX_SPA_ENV_FILE}" "${key}")" || {
			echo "Cannot read public settings ${key}." >&2
			return 1
		}
		validate_rallar_public_setting_shape "${key}" "${value}" || {
			echo "Invalid public settings shape ${key}." >&2
			return 1
		}
		printf -v "${key}" '%s' "${value}"
	done
	for index in "${!originals[@]}"; do
		key="${originals[index]}"
		mirror="$(read_rallar_api_file_value "${RALLAR_BLACK_BOX_SPA_ENV_FILE}" "${mirrors[index]}")" || return 1
		[[ "${mirror}" == "${!key}" ]] || {
			echo "Invalid public settings mirror ${mirrors[index]}." >&2
			return 1
		}
	done
	validate_rallar_public_cors_consistency "${RALLAR_API_CORS_ORIGINS}" "${RALLAR_BLACK_BOX_ALLOWED_ORIGINS}" "${RALLAR_BLACK_BOX_SPA_URL%/}" || return 1
	for key in "${keys[@]}"; do printf '%s=%s\n' "${key}" "${!key}"; done
}

validate_rallar_public_cors_consistency() {
	local expected_api_cors="$1" expected_control_cors="$2" spa_origin="$3" api_cors control_cors
	api_cors="$(read_rallar_api_effective_env_value "${RALLAR_API_ENV_FILE:-/etc/rallar/api-v1.env}" CORS_ORIGINS)" || {
		echo 'Cannot read public settings API CORS.' >&2
		return 1
	}
	control_cors="$(read_rallar_api_file_value "${RALLAR_CONTROL_ENV_FILE:-/etc/rallar/control-server.env}" RALLAR_BLACK_BOX_ALLOWED_ORIGINS)" || {
		echo 'Cannot read public settings control CORS.' >&2
		return 1
	}
	[[ "${api_cors}" == "${expected_api_cors}" && "${control_cors}" == "${expected_control_cors}" ]] || {
		echo 'Invalid public settings API or control CORS mismatch.' >&2
		return 1
	}
	[[ ",${api_cors}," == *",${spa_origin},"* && ",${control_cors}," == *",${spa_origin},"* ]] || {
		echo 'Invalid public settings SPA origin missing from CORS.' >&2
		return 1
	}
}

validate_rallar_public_setting_shape() {
	local key="$1" value="$2"
	case "${key}" in
	RALLAR_BLACK_BOX_SPA_URL | RALLAR_API_BASE_URL)
		[[ "${value}" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$ ]]
		;;
	RALLAR_BLACK_BOX_CONTROL_URL)
		[[ "${value}" =~ ^wss?://[A-Za-z0-9.-]+(:[0-9]{1,5})?/[A-Za-z0-9/_-]+$ ]]
		;;
	RALLAR_API_CORS_ORIGINS | RALLAR_BLACK_BOX_ALLOWED_ORIGINS)
		[[ "${value}" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?(,https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?)*$ ]]
		;;
	RALLAR_BLACK_BOX_AGENT_COUNT)
		[[ "${value}" =~ ^[1-9][0-9]*$ ]]
		;;
	*)
		[[ "${value}" =~ ^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$ ]]
		;;
	esac
}

rallar_public_url_origin() {
	local url="${1:-}"
	local scheme rest host

	if [[ "${url}" != http://* && "${url}" != https://* ]]; then
		return 1
	fi

	scheme="${url%%://*}"
	rest="${url#*://}"
	host="${rest%%/*}"
	if [[ -z "${scheme}" || -z "${host}" ]]; then
		return 1
	fi

	printf '%s://%s' "${scheme}" "${host}"
}

rallar_public_control_health_url() {
	local url="${1:-}"
	local scheme rest host

	if [[ "${url}" != http://* && "${url}" != https://* && "${url}" != ws://* && "${url}" != wss://* ]]; then
		return 1
	fi

	scheme="${url%%://*}"
	rest="${url#*://}"
	host="${rest%%/*}"
	if [[ -z "${scheme}" || -z "${host}" ]]; then
		return 1
	fi

	case "${scheme}" in
	ws)
		scheme="http"
		;;
	wss)
		scheme="https"
		;;
	esac

	printf '%s://%s/health' "${scheme}" "${host}"
}

rallar_csv_append_unique() {
	local list="${1:-}"
	shift || true

	local value
	for value in "$@"; do
		if [[ -z "${value}" ]]; then
			continue
		fi
		if [[ -z "${list}" ]]; then
			list="${value}"
		elif [[ ",${list}," != *",${value},"* ]]; then
			list="${list},${value}"
		fi
	done

	printf '%s' "${list}"
}

apply_rallar_public_spa_defaults() {
	RALLAR_API_HOST="${RALLAR_API_HOST:-api.rallar.intactss.com}"
	RALLAR_CONTROL_HOST="${RALLAR_CONTROL_HOST:-control.rallar.intactss.com}"
	RALLAR_BLACKBOX_HOST="${RALLAR_BLACKBOX_HOST:-blackbox.rallar.intactss.com}"

	RALLAR_BLACK_BOX_SPA_URL="${RALLAR_BLACK_BOX_SPA_URL:-https://${RALLAR_BLACKBOX_HOST}}"
	RALLAR_BLACK_BOX_CONTROL_URL="${RALLAR_BLACK_BOX_CONTROL_URL:-wss://${RALLAR_CONTROL_HOST}/control}"
	RALLAR_API_BASE_URL="${RALLAR_API_BASE_URL:-https://${RALLAR_API_HOST}}"
	RALLAR_BLACK_BOX_ROOM_ID="${RALLAR_BLACK_BOX_ROOM_ID:-hetzner-headless-room}"
	RALLAR_BLACK_BOX_AGENT_PREFIX="${RALLAR_BLACK_BOX_AGENT_PREFIX:-controller}"
	RALLAR_BLACK_BOX_AGENT_COUNT="${RALLAR_BLACK_BOX_AGENT_COUNT:-1}"
	RALLAR_BLACK_BOX_APPLICATION_ID="${RALLAR_BLACK_BOX_APPLICATION_ID:-${RALLAR_APPLICATION_ID:-rallar-server}}"
	RALLAR_BLACK_BOX_WORKSPACE_ID="${RALLAR_BLACK_BOX_WORKSPACE_ID:-${RALLAR_WORKSPACE_ID:-default}}"
}

# Takes the settings that are baked into the pages of a build from the file that its rollout wrote.
use_rallar_black_box_page_settings() {
	local settings_file="$1" name value
	for name in RALLAR_API_BASE_URL RALLAR_BLACK_BOX_CONTROL_URL RALLAR_BLACK_BOX_ROOM_ID RALLAR_BLACK_BOX_AGENT_PREFIX \
		RALLAR_BLACK_BOX_AGENT_COUNT VITE_RALLAR_APPLICATION_ID VITE_RALLAR_WORKSPACE_ID; do
		value="$(read_rallar_api_file_value "${settings_file}" "${name}")" || return 1
		printf -v "${name/#VITE_RALLAR_/RALLAR_BLACK_BOX_}" '%s' "${value}"
	done
}

apply_rallar_public_cors_defaults() {
	apply_rallar_public_spa_defaults

	local spa_origin api_defaults control_defaults
	spa_origin="$(rallar_public_url_origin "${RALLAR_BLACK_BOX_SPA_URL}" || printf 'https://%s' "${RALLAR_BLACKBOX_HOST}")"
	# Both addresses of every page that calls the API (scripts/public-apps/public-root.ts).
	api_defaults="$(rallar_csv_append_unique \
		"https://${RALLAR_BLACKBOX_HOST},https://ar-eye-hunter.intact-software-systems.workers.dev,https://relic-hunters-v1.intact-software-systems.workers.dev,https://grumpy-town.intact-software-systems.workers.dev,https://dropworks.intact-software-systems.workers.dev,https://fjordfall.intact-software-systems.workers.dev,https://rallar-table.intact-software-systems.workers.dev,https://rallar-game-night.intact-software-systems.workers.dev,https://rallar-cards.intact-software-systems.workers.dev,https://rallar-party.intact-software-systems.workers.dev" \
		"https://areye.rallar.app,https://relic.rallar.app,https://grumpytown.rallar.app,https://dropworks.rallar.app,https://fjordfall.rallar.app,https://table.rallar.app,https://gamenight.rallar.app,https://cards.rallar.app,https://party.rallar.app" \
		"${spa_origin}")"
	control_defaults="${spa_origin}"

	RALLAR_API_CORS_ORIGINS="$(rallar_csv_append_unique "${RALLAR_API_CORS_ORIGINS:-${api_defaults}}" "${spa_origin}")"
	RALLAR_BLACK_BOX_ALLOWED_ORIGINS="$(rallar_csv_append_unique "${RALLAR_BLACK_BOX_ALLOWED_ORIGINS:-${control_defaults}}" "${spa_origin}")"
}

verify_rallar_control_public_cors() {
	apply_rallar_public_cors_defaults

	local spa_origin health_url headers_file body_file http_code allow_origin
	spa_origin="$(rallar_public_url_origin "${RALLAR_BLACK_BOX_SPA_URL}" || printf 'https://%s' "${RALLAR_BLACKBOX_HOST}")"
	health_url="$(rallar_public_control_health_url "${RALLAR_BLACK_BOX_CONTROL_URL}" || printf 'https://%s/health' "${RALLAR_CONTROL_HOST}")"
	headers_file="$(mktemp)"
	body_file="$(mktemp)"

	echo "Checking public control CORS: ${health_url} from ${spa_origin}"
	http_code="$(
		curl -sS \
			-D "${headers_file}" \
			-o "${body_file}" \
			-w '%{http_code}' \
			-H "Origin: ${spa_origin}" \
			"${health_url}" || true
	)"

	allow_origin="$(
		awk '
      BEGIN { value = "" }
      tolower($1) == "access-control-allow-origin:" {
        $1 = ""
        sub(/^[[:space:]]+/, "")
        sub(/\r$/, "")
        value = $0
      }
      END { print value }
    ' "${headers_file}"
	)"

	if [[ "${http_code}" != 2* && "${http_code}" != 3* ]]; then
		echo "Public control health returned HTTP ${http_code}; this usually means Caddy cannot reach rallar-black-box-control." >&2
		echo "Response headers:" >&2
		sed 's/^/  /' "${headers_file}" >&2
		echo "Response body:" >&2
		sed 's/^/  /' "${body_file}" >&2
		rm -f "${headers_file}" "${body_file}"
		return 1
	fi

	if [[ "${allow_origin}" != "${spa_origin}" && "${allow_origin}" != "*" ]]; then
		echo "Public control CORS mismatch for ${health_url}." >&2
		echo "Expected Access-Control-Allow-Origin: ${spa_origin} or *" >&2
		echo "Actual Access-Control-Allow-Origin: ${allow_origin:-<missing>}" >&2
		echo "Configured RALLAR_BLACK_BOX_ALLOWED_ORIGINS=${RALLAR_BLACK_BOX_ALLOWED_ORIGINS}" >&2
		rm -f "${headers_file}" "${body_file}"
		return 1
	fi

	rm -f "${headers_file}" "${body_file}"
	echo "  ok: Access-Control-Allow-Origin=${allow_origin}"
}

# Builds both SPAs with the checkout's build baked in (read_rallar_checkout_build, rallar-controller-role.sh).
build_rallar_black_box_spa() {
	local checkout_dir="$1" RALLAR_BUILD_ID RALLAR_BUILD_COMMITTED_AT_EPOCH_MS

	read_rallar_checkout_build "${checkout_dir}" || return 1
	apply_rallar_public_spa_defaults
	runuser -u rallar -- env \
		VITE_RALLAR_PROVIDER=browser-rallar \
		VITE_RALLAR_API_BASE_URL="${RALLAR_API_BASE_URL}" \
		VITE_RALLAR_CONTROL_URL="${RALLAR_BLACK_BOX_CONTROL_URL}" \
		VITE_RALLAR_ROOM_ID="${RALLAR_BLACK_BOX_ROOM_ID}" \
		VITE_RALLAR_APPLICATION_ID="${RALLAR_BLACK_BOX_APPLICATION_ID}" \
		VITE_RALLAR_WORKSPACE_ID="${RALLAR_BLACK_BOX_WORKSPACE_ID}" \
		VITE_RALLAR_RUNNER_AGENT_PREFIX="${RALLAR_BLACK_BOX_AGENT_PREFIX}" \
		VITE_RALLAR_RUNNER_AGENT_COUNT="${RALLAR_BLACK_BOX_AGENT_COUNT}" \
		RALLAR_BUILD_ID="${RALLAR_BUILD_ID}" \
		RALLAR_BUILD_COMMITTED_AT_EPOCH_MS="${RALLAR_BUILD_COMMITTED_AT_EPOCH_MS}" \
		npm --prefix "${checkout_dir}" --workspace rallar-black-box run build

	runuser -u rallar -- env \
		VITE_RALLAR_PROVIDER=browser-rallar \
		VITE_RALLAR_API_BASE_URL="${RALLAR_API_BASE_URL}" \
		VITE_RALLAR_CONTROL_URL="${RALLAR_BLACK_BOX_CONTROL_URL}" \
		VITE_RALLAR_ROOM_ID="${RALLAR_BLACK_BOX_ROOM_ID}" \
		VITE_RALLAR_APPLICATION_ID="${RALLAR_BLACK_BOX_APPLICATION_ID}" \
		VITE_RALLAR_WORKSPACE_ID="${RALLAR_BLACK_BOX_WORKSPACE_ID}" \
		VITE_RALLAR_RUNNER_AGENT_PREFIX="${RALLAR_BLACK_BOX_AGENT_PREFIX}" \
		VITE_RALLAR_RUNNER_AGENT_COUNT="${RALLAR_BLACK_BOX_AGENT_COUNT}" \
		RALLAR_BUILD_ID="${RALLAR_BUILD_ID}" \
		RALLAR_BUILD_COMMITTED_AT_EPOCH_MS="${RALLAR_BUILD_COMMITTED_AT_EPOCH_MS}" \
		npm --prefix "${checkout_dir}" --workspace rallar-black-box-headless run build
}

write_rallar_black_box_spa_env_file() {
	apply_rallar_public_cors_defaults

	local env_file="${RALLAR_BLACK_BOX_SPA_ENV_FILE}"
	local tmp_env_file

	install -d -m 0700 -o root -g root "$(dirname "${env_file}")"
	tmp_env_file="$(mktemp "$(dirname "${env_file}")/.black-box-spa.env.XXXXXX")"
	chmod 0644 "${tmp_env_file}"
	{
		printf '# Written by scripts/hosted-rallar/controller/rallar-public-spa-env.sh.\n'
		printf '# Public, non-secret values baked into the rallar-black-box SPA build.\n'
		printf 'RALLAR_BLACK_BOX_SPA_URL=%s\n' "${RALLAR_BLACK_BOX_SPA_URL}"
		printf 'RALLAR_BLACK_BOX_CONTROL_URL=%s\n' "${RALLAR_BLACK_BOX_CONTROL_URL}"
		printf 'RALLAR_API_BASE_URL=%s\n' "${RALLAR_API_BASE_URL}"
		printf 'RALLAR_API_CORS_ORIGINS=%s\n' "${RALLAR_API_CORS_ORIGINS}"
		printf 'RALLAR_BLACK_BOX_ALLOWED_ORIGINS=%s\n' "${RALLAR_BLACK_BOX_ALLOWED_ORIGINS}"
		printf 'RALLAR_BLACK_BOX_ROOM_ID=%s\n' "${RALLAR_BLACK_BOX_ROOM_ID}"
		printf 'RALLAR_BLACK_BOX_AGENT_PREFIX=%s\n' "${RALLAR_BLACK_BOX_AGENT_PREFIX}"
		printf 'RALLAR_BLACK_BOX_AGENT_COUNT=%s\n' "${RALLAR_BLACK_BOX_AGENT_COUNT}"
		printf 'VITE_RALLAR_PROVIDER=browser-rallar\n'
		printf 'VITE_RALLAR_API_BASE_URL=%s\n' "${RALLAR_API_BASE_URL}"
		printf 'VITE_RALLAR_CONTROL_URL=%s\n' "${RALLAR_BLACK_BOX_CONTROL_URL}"
		printf 'VITE_RALLAR_ROOM_ID=%s\n' "${RALLAR_BLACK_BOX_ROOM_ID}"
		printf 'VITE_RALLAR_APPLICATION_ID=%s\n' "${RALLAR_BLACK_BOX_APPLICATION_ID}"
		printf 'VITE_RALLAR_WORKSPACE_ID=%s\n' "${RALLAR_BLACK_BOX_WORKSPACE_ID}"
		printf 'VITE_RALLAR_RUNNER_AGENT_PREFIX=%s\n' "${RALLAR_BLACK_BOX_AGENT_PREFIX}"
		printf 'VITE_RALLAR_RUNNER_AGENT_COUNT=%s\n' "${RALLAR_BLACK_BOX_AGENT_COUNT}"
	} >"${tmp_env_file}"
	install -m 0644 -o root -g root "${tmp_env_file}" "${env_file}"
	rm -f "${tmp_env_file}"
}
