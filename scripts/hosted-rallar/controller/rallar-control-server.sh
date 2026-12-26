#!/usr/bin/env bash

# How a controller script reaches the control server that holds the distributed runs, and how an agent gets the run token
# it joins with. The runner workflow sources it in the prepare phase, with the copy of its own commit, since the revision
# it runs can be older than this file; the GitHub agents' workflow sources it for their run tokens.

RALLAR_CONTROL_HTTP_URL="${RALLAR_CONTROL_HTTP_URL:-https://control.rallar.intactss.com}"
RALLAR_CONTROL_ENV_FILE="${RALLAR_CONTROL_ENV_FILE:-/etc/rallar/control-server.env}"

read_env_value() {
	local env_file="$1"
	local key="$2"
	if [[ ! -r "${env_file}" ]]; then
		return 0
	fi
	grep -E "^${key}=" "${env_file}" | tail -n 1 | cut -d= -f2- || true
}

control_url() {
	local path="$1"
	printf '%s/%s' "${RALLAR_CONTROL_HTTP_URL%/}" "${path#/}"
}

# The control server's HTTP address for the WebSocket address its agents join.
to_rallar_control_http_url() {
	local control_url="$1" scheme
	case "${control_url}" in
	ws://* | http://*) scheme="http" ;;
	wss://* | https://*) scheme="https" ;;
	*)
		echo "Unsupported control URL: ${control_url}" >&2
		return 1
		;;
	esac
	control_url="${control_url#*://}"
	printf '%s://%s' "${scheme}" "${control_url%%/*}"
}

# A token the caller is given comes before the machine's own: the control server it asks can be another one. A script that
# loads a worker's env file calls this again, since the file can hold the token.
read_rallar_control_token() {
	admin_token="${RALLAR_BLACK_BOX_ADMIN_TOKEN:-${RALLAR_BLACK_BOX_CONTROL_READ_TOKEN:-}}"
	admin_token="${admin_token:-$(read_env_value "${RALLAR_CONTROL_ENV_FILE}" "RALLAR_BLACK_BOX_ADMIN_TOKEN")}"
	# The worker reads its run with the token its run tokens were issued with.
	RALLAR_BLACK_BOX_CONTROL_READ_TOKEN="${admin_token}"
	curl_args=()
	if [[ -n "${admin_token}" ]]; then
		curl_args=(-H "Authorization: Bearer ${admin_token}")
	fi
}
read_rallar_control_token
CONTROL_POST_LAST_HTTP_CODE=""
CONTROL_POST_LAST_CURL_STATUS=""

control_post() {
	local path="$1"
	local body="${2:-}"
	local response_file body_file http_code curl_status
	local post_args
	CONTROL_POST_LAST_HTTP_CODE=""
	CONTROL_POST_LAST_CURL_STATUS=""
	response_file="$(mktemp "${TMPDIR:-/tmp}/rallar-control-post.XXXXXX.json")"
	body_file=""
	post_args=(-sS --connect-timeout 10 --max-time "${RALLAR_CONTROL_POST_MAX_SECONDS:-120}" -o "${response_file}" -w "%{http_code}" -H "Content-Type: application/json" -X POST)
	if [[ -n "${body}" ]]; then
		# A manifest body can exceed the kernel's single-argument limit (128 KiB), so curl reads it from a file.
		body_file="$(mktemp "${TMPDIR:-/tmp}/rallar-control-post-body.XXXXXX.json")"
		printf '%s' "${body}" >"${body_file}"
		post_args+=(--data-binary "@${body_file}")
	fi

	set +e
	if ((${#curl_args[@]} > 0)); then
		http_code="$(curl "${curl_args[@]}" "${post_args[@]}" "$(control_url "${path}")")"
	else
		http_code="$(curl "${post_args[@]}" "$(control_url "${path}")")"
	fi
	curl_status=$?
	set -e
	if [[ -n "${body_file}" ]]; then
		rm -f -- "${body_file}"
	fi
	CONTROL_POST_LAST_HTTP_CODE="${http_code}"
	CONTROL_POST_LAST_CURL_STATUS="${curl_status}"

	if [[ -s "${response_file}" ]]; then
		cat "${response_file}"
	fi

	if [[ "${curl_status}" -ne 0 ]]; then
		echo "POST ${path} failed before receiving an HTTP response (curl exit ${curl_status})." >&2
		if [[ -s "${response_file}" ]]; then
			echo "Response body:" >&2
			cat "${response_file}" >&2
			echo >&2
		fi
		rm -f "${response_file}"
		return "${curl_status}"
	fi

	if [[ ! "${http_code}" =~ ^[0-9][0-9][0-9]$ ]]; then
		echo "POST ${path} returned an invalid HTTP status: ${http_code}" >&2
		rm -f "${response_file}"
		return 22
	fi

	if [[ "${http_code}" != 2* ]]; then
		echo "POST ${path} failed with HTTP ${http_code}." >&2
		if [[ -s "${response_file}" ]]; then
			echo "Response body:" >&2
			cat "${response_file}" >&2
			echo >&2
		fi
		rm -f "${response_file}"
		return 22
	fi

	rm -f "${response_file}"
}

build_create_body() {
	local source_manifest_file="$1"
	jq -n -c --slurpfile manifest "${source_manifest_file}" '{manifest: $manifest[0]}'
}

# Resolving the targets decodes the manifest as creating the run does, and creates nothing. No agent is connected yet in the
# prepare phase, so only a refusal counts: an answer that names missing agents passes.
check_control_server_accepts_manifest() {
	local manifest_file="$1"
	local body answer
	body="$(build_create_body "${manifest_file}")"
	if ! answer="$(control_post "/distributed-runs/resolve-targets" "${body}")"; then
		echo "If ${RALLAR_CONTROL_HTTP_URL} does not know a property that the manifest uses, it runs an older build than this run: roll it out first." >&2
		# Last, because the runner's annotation is the last line of the evidence.
		echo "::error::The control server did not accept the manifest, no agent starts: ${answer:-no answer}" >&2
		return 1
	fi
	echo "The control server at ${RALLAR_CONTROL_HTTP_URL} accepts this run's manifest."
}

# Prints one run as the control server holds it.
read_control_run() {
	local run_path_id
	run_path_id="$(jq -nr --arg v "$1" '$v|@uri')"
	curl -fsS --max-time "${RALLAR_CONTROL_READ_MAX_SECONDS:-20}" ${curl_args[@]+"${curl_args[@]}"} \
		"$(control_url "runs/${run_path_id}")"
}

# How long the run tokens of a worker last: as long as its distributed run may take, with an hour for what comes before
# and after its waits, or a day for a worker that no run ends.
to_rallar_run_token_ttl_seconds() {
	local terminal_timeout_seconds="${RALLAR_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS:-}"
	if [[ -z "${terminal_timeout_seconds}" ]]; then
		printf '86400'
		return
	fi
	printf '%s' "$((${RALLAR_HEADLESS_READY_TIMEOUT_SECONDS:-0} + ${RALLAR_DISTRIBUTED_READY_TIMEOUT_SECONDS:-0} + terminal_timeout_seconds + 3600))"
}

# Appends the run token of each of a worker's agents to a file, as the variables the headless worker reads.
issue_rallar_agent_run_tokens() {
	local destination="$1" ttl_seconds="$2"
	local run_path_id local_index agent_id agent_path_id answer token
	run_path_id="$(jq -nr --arg v "${RALLAR_BLACK_BOX_RUN_ID}" '$v|@uri')"
	for ((local_index = 1; local_index <= RALLAR_BLACK_BOX_AGENT_COUNT; local_index += 1)); do
		agent_id="${RALLAR_BLACK_BOX_AGENT_PREFIX}-$(printf '%02d' "$((RALLAR_BLACK_BOX_AGENT_START_INDEX + local_index - 1))")"
		agent_path_id="$(jq -nr --arg v "${agent_id}" '$v|@uri')"
		answer="$(control_post "/runs/${run_path_id}/agents/${agent_path_id}/tokens" "{\"ttlMs\":$((ttl_seconds * 1000))}")" ||
			{
				echo "::error::The control server at ${RALLAR_CONTROL_HTTP_URL} issued no run token for ${agent_id}: ${answer:-no answer}" >&2
				return 1
			}
		token="$(jq -r '.token // empty' <<<"${answer}")"
		if [[ -z "${token}" ]]; then
			echo "::error::The control server at ${RALLAR_CONTROL_HTTP_URL} answered without a run token for ${agent_id}." >&2
			return 1
		fi
		if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
			echo "::add-mask::${token}"
		fi
		printf 'RALLAR_BLACK_BOX_AGENT_%s_CONTROL_TOKEN=%s\n' "${local_index}" "${token}" >>"${destination}"
	done
}

# Says whether the control server accepts the operator's key, and until when, without printing the key. It asks for the
# targets of a manifest that is empty: the server reads the key first, then refuses the manifest (400), and changes
# nothing. Fails when the key is not accepted.
check_rallar_operator_token() {
	local code_without_key code_with_key codes
	if [[ -z "${admin_token}" ]]; then
		echo "No key is set."
		return 1
	fi
	# HTTP itself refuses such a key with 400, before the server reads it.
	if [[ "${admin_token}" == *[[:cntrl:]]* ]]; then
		echo "The key holds a line break or a control character: set it again."
		return 1
	fi
	code_without_key="$(read_rallar_empty_manifest_status)"
	code_with_key="$(read_rallar_empty_manifest_status "${curl_args[@]}")"
	codes="(HTTP ${code_without_key} without a key, HTTP ${code_with_key} with it)"
	case "${code_without_key}:${code_with_key}" in
	401:400) echo "The control server accepts the key ${codes}. $(print_rallar_operator_token_expiry "${admin_token}")" ;;
	401:401)
		echo "The control server refuses the key ${codes}."
		return 1
		;;
	400:400)
		echo "The control server gives the same answer without a key, so this one cannot be checked ${codes}."
		return 1
		;;
	*)
		echo "The control server gave no answer about the key ${codes}."
		return 1
		;;
	esac
}

read_rallar_empty_manifest_status() {
	curl -sS -o /dev/null -w '%{http_code}' --max-time 20 -H 'Content-Type: application/json' -X POST -d '{}' "$@" \
		"$(control_url "distributed-runs/resolve-targets")" || true
}

# An operator token carries its end time; the admin token has none.
print_rallar_operator_token_expiry() {
	local claims expires_at_epoch_seconds
	if [[ ! "$1" =~ ^[^.]+\.([^.]+)\.[^.]+$ ]]; then
		printf 'It does not expire.'
		return
	fi
	claims="${BASH_REMATCH[1]//-/+}"
	if ! expires_at_epoch_seconds="$(jq -nr --arg v "${claims//_//}" '$v | @base64d | fromjson | .exp / 1000 | floor' 2>/dev/null)"; then
		printf 'Its end time cannot be read.'
		return
	fi
	printf 'It expires at %s UTC.' "$(jq -nr --argjson v "${expires_at_epoch_seconds}" '$v | strftime("%Y-%m-%d %H:%M:%S")')"
}
