#!/usr/bin/env bash

# How a controller script reaches the control server that holds the distributed runs. 14-run-distributed-recipe.sh sources
# it for the run; the runner workflow sources it in the prepare phase, with the copy of its own commit, since the
# revision it runs can be older than this file.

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

curl_args=()
admin_token="${RALLAR_BLACK_BOX_ADMIN_TOKEN:-$(read_env_value "${RALLAR_CONTROL_ENV_FILE}" "RALLAR_BLACK_BOX_ADMIN_TOKEN")}"
if [[ -n "${admin_token}" ]]; then
	curl_args=(-H "Authorization: Bearer ${admin_token}")
fi
CONTROL_POST_LAST_HTTP_CODE=""
CONTROL_POST_LAST_CURL_STATUS=""

control_post() {
	local path="$1"
	local body="${2:-}"
	local response_file body_file http_code curl_status
	local post_args
	CONTROL_POST_LAST_HTTP_CODE=""
	CONTROL_POST_LAST_CURL_STATUS=""
	response_file="$(mktemp /tmp/rallar-control-post.XXXXXX.json)"
	body_file=""
	post_args=(-sS -o "${response_file}" -w "%{http_code}" -H "Content-Type: application/json" -X POST)
	if [[ -n "${body}" ]]; then
		# A manifest body can exceed the kernel's single-argument limit (128 KiB), so curl reads it from a file.
		body_file="$(mktemp /tmp/rallar-control-post-body.XXXXXX.json)"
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
