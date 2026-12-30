#!/usr/bin/env bash

to_rallar_headless_worker_env_value() {
	local value="$1"
	if [[ "${value}" == *$'\n'* || "${value}" == *$'\r'* ]]; then
		echo "Environment values may not contain newlines." >&2
		exit 1
	fi
	value="${value//\\/\\\\}"
	value="${value//\"/\\\"}"
	value="${value//\$/\\\$}"
	value="${value//\`/\\\`}"
	printf '"%s"' "${value}"
}

write_rallar_headless_worker_env_line() {
	local destination="$1"
	local key="$2"
	local value="$3"
	local quoted_value
	quoted_value="$(to_rallar_headless_worker_env_value "${value}")" || return $?
	printf '%s=%s\n' "${key}" "${quoted_value}" >>"${destination}" || return $?
}

write_rallar_headless_worker_env_var() {
	local destination="$1"
	local key="$2"
	local value="${!key-}"
	if [[ -n "${value}" || ("${key}" == RALLAR_BLACK_BOX_ROUTINE_BROWSER_DIAGNOSTICS && "${!key+x}" == x) ]]; then
		write_rallar_headless_worker_env_line "${destination}" "${key}" "${value}" || return $?
	fi
}

rallar_headless_worker_registers_agents() {
	local register
	register="$(printf '%s' "${RALLAR_BLACK_BOX_REGISTER-}" | tr '[:upper:]' '[:lower:]')"
	[[ "${register}" == 1 || "${register}" == true || "${register}" == yes || "${register}" == on ]]
}

# Every registered agent signs in as its own user, named after its agent id and its room. Member
# rows never expire and a connect lists every group its user is a member of, so a user shared by
# runs in different rooms carries each earlier room into every later connect. A run in a room of its
# own therefore signs in as users no earlier run used, and a run that reuses a room reuses its users.
to_rallar_headless_worker_agent_username() {
	local agent_id="$1"
	local room_id="$2"
	if [[ -z "${room_id}" ]]; then
		echo "Per-agent users need RALLAR_BLACK_BOX_ROOM_ID for their names." >&2
		return 1
	fi
	local room_digest
	room_digest="$(printf '%s' "${room_id}" | sha256sum | cut -c1-12)" || return $?
	# A caller without pipefail would otherwise name every user with an empty suffix.
	if ! [[ "${room_digest}" =~ ^[0-9a-f]{12}$ ]]; then
		echo "sha256sum gave no digest of RALLAR_BLACK_BOX_ROOM_ID to name the per-agent users." >&2
		return 1
	fi
	printf '%s-%s' "${agent_id}" "${room_digest}"
}

write_rallar_headless_worker_registered_agent_credentials() {
	local destination="$1"
	if [[ -z "${RALLAR_BLACK_BOX_PASSWORD-}" ]]; then
		echo "RALLAR_BLACK_BOX_REGISTER needs RALLAR_BLACK_BOX_PASSWORD for the per-agent users." >&2
		return 1
	fi

	local local_index agent_id username
	for ((local_index = 1; local_index <= RALLAR_BLACK_BOX_AGENT_COUNT; local_index += 1)); do
		agent_id="${RALLAR_BLACK_BOX_AGENT_PREFIX}-$(printf '%02d' "$((RALLAR_BLACK_BOX_AGENT_START_INDEX + local_index - 1))")"
		# The room alone decides a refusal, so it comes before the first agent's lines are written.
		username="$(to_rallar_headless_worker_agent_username "${agent_id}" "${RALLAR_BLACK_BOX_ROOM_ID-}")" || return $?
		write_rallar_headless_worker_env_line "${destination}" "RALLAR_BLACK_BOX_AGENT_${local_index}_USERNAME" "${username}" || return $?
		write_rallar_headless_worker_env_line "${destination}" "RALLAR_BLACK_BOX_AGENT_${local_index}_PASSWORD" "${RALLAR_BLACK_BOX_PASSWORD}" || return $?
	done
}

# Gives every agent an env file names an account, so that the agents' pages only log in and never hold the invitation
# code (D1469). An account that exists is left as it is, and needs no code.
register_rallar_headless_worker_agents() (
	set -euo pipefail
	# shellcheck disable=SC1090
	source "$1"
	response_file="$(mktemp)"
	trap 'rm -f "${response_file}"' EXIT

	for ((local_index = 1; local_index <= RALLAR_BLACK_BOX_AGENT_COUNT; local_index += 1)); do
		username_key="RALLAR_BLACK_BOX_AGENT_${local_index}_USERNAME"
		password_key="RALLAR_BLACK_BOX_AGENT_${local_index}_PASSWORD"
		username="${!username_key-}"
		if [[ -z "${username}" ]]; then
			echo "The agents' env file has no ${username_key}." >&2
			exit 1
		fi
		credentials="$(AGENT_USERNAME="${username}" AGENT_PASSWORD="${!password_key-}" jq -nc \
			'{username: env.AGENT_USERNAME, password: env.AGENT_PASSWORD}')"
		if ! status="$(INVITATION_CODE="${RALLAR_BLACK_BOX_INVITATION_CODE-}" jq -c \
			'if env.INVITATION_CODE == "" then . else .invitationCode = env.INVITATION_CODE end' <<<"${credentials}" |
			write_rallar_agent_auth_request register "${username}" "${response_file}")"; then
			echo "Registering ${username} failed before an HTTP response." >&2
			exit 1
		fi
		if [[ "${status}" == 201 ]]; then
			echo "Registered ${username}."
		elif [[ "${status}" == 409 ]] && is_rallar_existing_user_answer "${response_file}"; then
			echo "${username} is already registered."
		elif [[ "${status}" == 401 || "${status}" == 403 ]]; then
			login_status="$(write_rallar_agent_auth_request login "${username}" /dev/null <<<"${credentials}")" || login_status=none
			if [[ "${login_status}" != 200 ]]; then
				echo "Registering ${username} returned HTTP ${status}, and it has no account with this password." >&2
				echo "The secret RALLAR_BLACK_BOX_INVITATION_CODE must hold the server's current invitation code." >&2
				exit 1
			fi
			echo "${username} has an account."
		else
			echo "Registering ${username} returned HTTP ${status}." >&2
			exit 1
		fi
	done
)

# Sends the JSON body on standard input to the API's register or login route and prints the HTTP status.
write_rallar_agent_auth_request() {
	local operation="$1" username="$2" response_file="$3" request_id
	request_id="$(printf '%s-%s-%s' "${operation}" "${username}" "${RALLAR_BLACK_BOX_RUN_ID}" | tr -c 'A-Za-z0-9_-' '-')"
	curl -sS --max-time 60 -o "${response_file}" -w '%{http_code}' -X POST \
		-H 'content-type: application/json' --data @- \
		"${RALLAR_API_BASE_URL%/}/api/auth/${operation}/requests/${request_id:0:128}"
}

is_rallar_existing_user_answer() {
	jq -e '.type == "api-mutation-failure" and .version == "canonical.v2" and .status == 409 and .retry == null and (
		.code == "auth-user-exists" or
		(.code == "auth-mutation-rejected" and .message == "Auth username already exists")
	)' "$1" >/dev/null 2>&1
}

write_rallar_headless_worker_env_file() (
	local destination="$1"
	tmp_env_file="$(mktemp "$(dirname "${destination}")/.headless-worker.env.XXXXXX")" || exit $?
	trap 'rm -f "${tmp_env_file}"' EXIT
	chmod 0600 "${tmp_env_file}" || exit $?

	cat >"${tmp_env_file}" <<EOF_ENV || exit $?
# Written by scripts/hosted-rallar/controller/09-start-headless-workers.sh.
# Contains credentials; keep this file root-readable only.
EOF_ENV

	local required_vars=(
		RALLAR_BLACK_BOX_SPA_URL RALLAR_BLACK_BOX_CONTROL_URL
		RALLAR_API_BASE_URL RALLAR_BLACK_BOX_RUN_ID
		RALLAR_BLACK_BOX_ROOM_ID RALLAR_BLACK_BOX_AGENT_PREFIX
		RALLAR_BLACK_BOX_AGENT_COUNT RALLAR_BLACK_BOX_AGENT_START_INDEX
		PLAYWRIGHT_BROWSERS_PATH
	)
	local optional_vars=(
		RALLAR_BLACK_BOX_CONTROL_READ_TOKEN RALLAR_BLACK_BOX_REPORT_UPLOAD_URL RALLAR_BLACK_BOX_ENVIRONMENT
		RALLAR_BLACK_BOX_TRANSPORT RALLAR_BLACK_BOX_STATS_INTERVAL_MS
		RALLAR_BLACK_BOX_HEARTBEAT_INTERVAL_MS RALLAR_APPLICATION_ID
		RALLAR_BLACK_BOX_APPLICATION_ID RALLAR_WORKSPACE_ID
		RALLAR_BLACK_BOX_WORKSPACE_ID
		RALLAR_BLACK_BOX_RESTORE_SESSION RALLAR_BLACK_BOX_LOGOUT_ON_CLOSE
		RALLAR_BLACK_BOX_LEAVE_ROOM_ON_CLOSE RALLAR_BLACK_BOX_HEADLESS_ENTRY
		RALLAR_BLACK_BOX_BROWSER_LOG_LEVEL RALLAR_BLACK_BOX_BROWSER_ENGINE
		RALLAR_BLACK_BOX_HEADLESS RALLAR_BLACK_BOX_LAUNCH_TIMEOUT_MS
		RALLAR_BLACK_BOX_READY_TIMEOUT_MS RALLAR_BLACK_BOX_RTC_CAPTURE_MODE
		RALLAR_BLACK_BOX_ROUTINE_BROWSER_DIAGNOSTICS
		RALLAR_BLACK_BOX_EVENT_HISTORY RALLAR_BLACK_BOX_EVENT_HISTORY_MAX_EVENTS
	)

	local key
	for key in "${required_vars[@]}" "${optional_vars[@]}"; do
		write_rallar_headless_worker_env_var "${tmp_env_file}" "${key}" || exit $?
	done

	if rallar_headless_worker_registers_agents; then
		write_rallar_headless_worker_registered_agent_credentials "${tmp_env_file}" || exit $?
	else
		write_rallar_headless_worker_env_var "${tmp_env_file}" RALLAR_BLACK_BOX_USERNAME || exit $?
		write_rallar_headless_worker_env_var "${tmp_env_file}" RALLAR_BLACK_BOX_PASSWORD || exit $?
		while IFS= read -r key; do
			write_rallar_headless_worker_env_var "${tmp_env_file}" "${key}" || exit $?
		done < <(compgen -e | grep -E '^RALLAR_BLACK_BOX_AGENT_[0-9]+_(USERNAME|PASSWORD)$' | sort || true)
	fi

	mv "${tmp_env_file}" "${destination}" || exit $?
	chmod 0600 "${destination}" || exit $?
)

# Gives every agent of a worker's env file a new run token, so a worker that is started again does not join with one that
# ended. Needs rallar-control-server.sh, which the caller loads.
replace_rallar_headless_worker_run_tokens() (
	local destination="$1"
	tmp_env_file="$(mktemp "$(dirname "${destination}")/.headless-worker.env.XXXXXX")" || exit $?
	trap 'rm -f "${tmp_env_file}"' EXIT
	chmod 0600 "${tmp_env_file}" || exit $?
	sed -E '/^RALLAR_BLACK_BOX_(AGENT_[0-9]+_)?CONTROL_TOKEN=/d' "${destination}" >"${tmp_env_file}" || exit $?
	issue_rallar_agent_run_tokens "${tmp_env_file}" "$(to_rallar_run_token_ttl_seconds)" || exit $?
	mv "${tmp_env_file}" "${destination}" || exit $?
)

# Writes the headless worker systemd unit. The control-role deploy installs the unit so the host
# is ready; 09-start-headless-workers.sh rewrites it with the current npm path and env file before
# starting. The worker no longer depends on api-v1, which lives on its own server.
write_rallar_headless_worker_unit() {
	local service_name="$1"
	local env_file="$2"
	local build_dir="$3"
	local npm_bin unit_path="${RALLAR_SYSTEMD_UNIT_DIR:-/etc/systemd/system}/$1"

	npm_bin="$(command -v npm)"
	cat >"${unit_path}.new" <<EOF_SERVICE || return 1
[Unit]
Description=Rallar Black Box headless browser worker
After=network-online.target rallar-black-box-control.service
Wants=network-online.target
# A worker whose run tokens ended cannot join again: it stops after five starts, until 09 issues new ones.
StartLimitIntervalSec=3600
StartLimitBurst=5

[Service]
Type=simple
User=rallar
Group=rallar
WorkingDirectory=${build_dir}
Environment=CI=1
Environment=HOME=/opt/rallar
EnvironmentFile=${env_file}
ExecStart=${npm_bin} --workspace rallar-black-box run worker:headless
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
KillMode=control-group
TimeoutStopSec=45
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF_SERVICE
	mv -f -- "${unit_path}.new" "${unit_path}" || return 1

	systemctl daemon-reload
	systemctl enable "${service_name}" >/dev/null
}
