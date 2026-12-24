#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

RALLAR_CONTROL_HTTP_URL="${RALLAR_CONTROL_HTTP_URL:-https://control.rallar.intactss.com}"
RALLAR_DISTRIBUTED_MANIFEST_PATH="${RALLAR_DISTRIBUTED_MANIFEST_PATH:-}"
RALLAR_DISTRIBUTED_ARTIFACT_DIR="${RALLAR_DISTRIBUTED_ARTIFACT_DIR:-/tmp/rallar-distributed-runs}"
RALLAR_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS="${RALLAR_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS:-}"
DEFAULT_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS=300
RALLAR_DISTRIBUTED_READY_TIMEOUT_SECONDS="${RALLAR_DISTRIBUTED_READY_TIMEOUT_SECONDS:-120}"
RALLAR_DISTRIBUTED_RUN_ID="${RALLAR_DISTRIBUTED_RUN_ID:-}"
RALLAR_DISTRIBUTED_CONTROL_RUN_ID="${RALLAR_DISTRIBUTED_CONTROL_RUN_ID:-}"
RALLAR_BLACK_BOX_APPLICATION_ID="${RALLAR_BLACK_BOX_APPLICATION_ID:-}"
RALLAR_BLACK_BOX_WORKSPACE_ID="${RALLAR_BLACK_BOX_WORKSPACE_ID:-}"
RALLAR_BLACK_BOX_ROOM_ID="${RALLAR_BLACK_BOX_ROOM_ID:-}"
RALLAR_CONTROL_ENV_FILE="${RALLAR_CONTROL_ENV_FILE:-/etc/rallar/control-server.env}"

require_command() {
	if ! command -v "$1" >/dev/null 2>&1; then
		echo "Missing required command: $1. Run 01-install-runtime.sh first." >&2
		exit 1
	fi
}

validate_positive_integer() {
	local key="$1"
	local value="$2"
	if ! [[ "${value}" =~ ^[1-9][0-9]*$ ]]; then
		echo "${key} must be a positive integer. Received: ${value}" >&2
		exit 1
	fi
}

read_env_value() {
	local env_file="$1"
	local key="$2"
	if [[ ! -r "${env_file}" ]]; then
		return 0
	fi
	grep -E "^${key}=" "${env_file}" | tail -n 1 | cut -d= -f2- || true
}

urlencode() {
	jq -nr --arg value "$1" '$value|@uri'
}

safe_artifact_dir_name() {
	local value="$1"
	local safe="${value//[^A-Za-z0-9_.-]/-}"
	while [[ "${safe}" == *--* ]]; do
		safe="${safe//--/-}"
	done
	safe="${safe#-}"
	safe="${safe%-}"
	if [[ -z "${safe}" ]]; then
		echo "Could not derive a safe artifact directory name from: ${value}" >&2
		return 1
	fi
	printf '%s' "${safe}"
}

safe_bundle_file_name() {
	local value="$1"
	case "${value}" in
	"" | */* | *\\* | *..* | $'.'* | *$'\n'* | *$'\r'*) return 1 ;;
	esac
	if [[ "${value}" =~ ^[A-Za-z0-9_.-]+$ ]]; then
		printf '%s' "${value}"
		return 0
	fi
	return 1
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

control_get() {
	local path="$1"
	if ((${#curl_args[@]} > 0)); then
		curl -fsS "${curl_args[@]}" "$(control_url "${path}")"
	else
		curl -fsS "$(control_url "${path}")"
	fi
}

control_get_json_to_file() {
	local path="$1"
	local destination="$2"
	local label="${3:-$(basename "${destination}")}"
	local tmp_file
	tmp_file="$(mktemp "${destination}.tmp.XXXXXX")"

	set +e
	control_get "${path}" >"${tmp_file}"
	local status=$?
	set -e

	if [[ "${status}" -ne 0 || ! -s "${tmp_file}" ]]; then
		rm -f "${tmp_file}"
		if [[ -s "${destination}" ]]; then
			echo "Keeping existing ${label} after failed GET ${path}" >&2
		else
			echo "Could not export ${label} from GET ${path}" >&2
		fi
		return 1
	fi

	if ! jq -e . "${tmp_file}" >/dev/null; then
		rm -f "${tmp_file}"
		if [[ -s "${destination}" ]]; then
			echo "Keeping existing ${label} after invalid JSON from GET ${path}" >&2
		else
			echo "Could not export ${label}: GET ${path} returned invalid JSON" >&2
		fi
		return 1
	fi

	mv "${tmp_file}" "${destination}"
}

control_get_text_to_file() {
	local path="$1"
	local destination="$2"
	local label="${3:-$(basename "${destination}")}"
	local tmp_file
	tmp_file="$(mktemp "${destination}.tmp.XXXXXX")"

	set +e
	control_get "${path}" >"${tmp_file}"
	local status=$?
	set -e

	if [[ "${status}" -ne 0 ]]; then
		rm -f "${tmp_file}"
		if [[ -e "${destination}" ]]; then
			echo "Keeping existing ${label} after failed GET ${path}" >&2
		else
			echo "Could not export ${label} from GET ${path}" >&2
		fi
		return 1
	fi

	mv "${tmp_file}" "${destination}"
}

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

control_post_error_file_name() {
	local phase="$1"
	local safe="${phase//[^A-Za-z0-9_.-]/-}"
	safe="${safe#-}"
	safe="${safe%-}"
	if [[ -z "${safe}" ]]; then
		safe="request"
	fi
	printf 'control-post-%s-error.json' "${safe}"
}

write_control_post_error_artifact() {
	local phase="$1"
	local path="$2"
	local response_file="$3"
	local exit_status="$4"
	local artifact_dir="$5"
	local error_file_name error_file metadata_file response_file_name
	error_file_name="$(control_post_error_file_name "${phase}")"
	error_file="${artifact_dir}/${error_file_name}"
	metadata_file="${artifact_dir}/control-post-error-metadata.json"
	response_file_name=""

	if [[ -s "${response_file}" ]]; then
		mv "${response_file}" "${error_file}"
		response_file_name="${error_file_name}"
		echo "Saved failed POST ${path} response body to ${error_file}" >&2
	else
		rm -f "${response_file}"
		echo "Saved failed POST ${path} metadata to ${metadata_file}" >&2
	fi

	jq -n \
		--arg phase "${phase}" \
		--arg method "POST" \
		--arg path "${path}" \
		--arg httpStatus "${CONTROL_POST_LAST_HTTP_CODE}" \
		--arg curlStatus "${CONTROL_POST_LAST_CURL_STATUS}" \
		--arg exitStatus "${exit_status}" \
		--arg responseFile "${response_file_name}" \
		--arg atEpochSeconds "$(date +%s)" \
		'{
      phase: $phase,
      method: $method,
      path: $path,
      httpStatus: (if $httpStatus == "" then null else $httpStatus end),
      curlStatus: (if $curlStatus == "" then null else ($curlStatus | tonumber) end),
      exitStatus: ($exitStatus | tonumber),
      responseFile: (if $responseFile == "" then null else $responseFile end),
      atEpochSeconds: ($atEpochSeconds | tonumber)
    }' >"${metadata_file}"
}

control_post_json_to_file() {
	local path="$1"
	local body="$2"
	local destination="$3"
	local label="${4:-$(basename "${destination}")}"
	local phase="${5:-request}"
	local tmp_file
	tmp_file="$(mktemp "${destination}.tmp.XXXXXX")"

	set +e
	control_post "${path}" "${body}" >"${tmp_file}"
	local status=$?
	set -e

	if [[ "${status}" -ne 0 || ! -s "${tmp_file}" ]]; then
		local return_status="${status}"
		if [[ "${return_status}" -eq 0 ]]; then
			return_status=1
		fi
		write_control_post_error_artifact "${phase}" "${path}" "${tmp_file}" "${return_status}" "$(dirname "${destination}")"
		if [[ -s "${destination}" ]]; then
			echo "Keeping existing ${label} after failed POST ${path}" >&2
		else
			echo "Could not export ${label} from POST ${path}" >&2
		fi
		return "${return_status}"
	fi

	if ! jq -e . "${tmp_file}" >/dev/null; then
		write_control_post_error_artifact "${phase}" "${path}" "${tmp_file}" 1 "$(dirname "${destination}")"
		if [[ -s "${destination}" ]]; then
			echo "Keeping existing ${label} after invalid JSON from POST ${path}" >&2
		else
			echo "Could not export ${label}: POST ${path} returned invalid JSON" >&2
		fi
		return 1
	fi

	mv "${tmp_file}" "${destination}"
}

# A recorder that fails leaves the run's result alone: it is started beside the run, and its exit code is only logged.
api_host_recorder_pid=""
api_host_record_file=""
start_api_host_recorder() {
	api_host_record_file="${run_artifact_dir}/api-host-figures.json"
	# In a session of its own: `timeout` around this script signals the whole process group, and the recorder then still
	# finishes its record.
	setsid "${SCRIPT_DIR}/19-record-api-host-figures.sh" --record "${api_host_record_file}" &
	api_host_recorder_pid=$!
}

stop_api_host_recorder() {
	local exit_code=0
	kill -TERM "${api_host_recorder_pid}" 2>/dev/null || true
	wait "${api_host_recorder_pid}" || exit_code=$?
	if [[ "${exit_code}" == 0 ]]; then
		return
	fi
	if [[ -f "${api_host_record_file}" ]]; then
		echo "The api host figures end before the run did: the recorder exited with code ${exit_code}." >&2
	else
		echo "The api host figures were not recorded: the recorder exited with code ${exit_code}." >&2
	fi
}

# A fault that does not complete leaves the run's result alone: it runs beside the run, its exit code is only logged,
# and whoever judges the run reads the record.
api_replica_fault_pid=""
api_replica_fault_record_file=""
manifest_names_api_replica_fault() {
	jq -e '(.metadata // {}) | has("apiReplicaFault")' "$1" >/dev/null
}

start_api_replica_fault() {
	api_replica_fault_record_file="${run_artifact_dir}/api-replica-fault.json"
	# An earlier run under the same id may have left its record.
	rm -f -- "${api_replica_fault_record_file}"
	# In a session of its own, as the recorder is: a signal to this script's process group does not cut its restore short.
	RALLAR_CONTROL_HTTP_URL="${RALLAR_CONTROL_HTTP_URL}" RALLAR_BLACK_BOX_ADMIN_TOKEN="${admin_token}" \
		setsid "${SCRIPT_DIR}/20-fault-api-replica-in-window.sh" \
		--manifest "${run_artifact_dir}/manifest.json" --record "${api_replica_fault_record_file}" \
		--runner-process-id "$$" &
	api_replica_fault_pid=$!
}

# TERM ends a fault that has not stopped its replica, and makes one that has start every replica before it ends.
stop_api_replica_fault() {
	local exit_code=0
	if [[ -z "${api_replica_fault_pid}" ]]; then
		return
	fi
	# A fault can have ended long ago and its process id be another process's by now, so only a job still running gets TERM.
	if [[ $'\n'"$(jobs -pr)"$'\n' == *$'\n'"${api_replica_fault_pid}"$'\n'* ]]; then
		kill -TERM "${api_replica_fault_pid}" 2>/dev/null || true
	fi
	wait "${api_replica_fault_pid}" || exit_code=$?
	if [[ "${exit_code}" != 0 ]]; then
		echo "The api replica fault did not complete: exit code ${exit_code}. Its record, if it tried the stop: ${api_replica_fault_record_file}" >&2
	fi
}

terminal_state() {
	case "$1" in
	passed | failed | cancelled | timed-out) return 0 ;;
	*) return 1 ;;
	esac
}

wait_for_state() {
	local distributed_run_id="$1"
	local distributed_run_path_id="$2"
	local timeout_seconds="$3"
	local mode="$4"
	local snapshot state

	for _ in $(seq 1 "${timeout_seconds}"); do
		if control_get_json_to_file \
			"/distributed-runs/${distributed_run_path_id}" \
			"${run_artifact_dir}/distributed-run.json" \
			"distributed-run.json"; then
			snapshot="$(cat "${run_artifact_dir}/distributed-run.json")"
			state="$(jq -r '.state // "unknown"' <<<"${snapshot}")"
		else
			state="unknown"
		fi

		if [[ "${mode}" == "ready" ]]; then
			if [[ "${state}" == "ready" || "${state}" == "running" ]] || terminal_state "${state}"; then
				echo "${state}"
				return 0
			fi
		else
			if terminal_state "${state}"; then
				echo "${state}"
				return 0
			fi
		fi
		sleep 1
	done

	echo "Timed out waiting for distributed run ${distributed_run_id} (${mode})." >&2
	return 1
}

write_bundle_files() {
	local bundle_file="$1"
	if [[ ! -s "${bundle_file}" ]]; then
		return 0
	fi
	jq -r '.files | keys[]' "${bundle_file}" | while IFS= read -r file_name; do
		case "${file_name}" in
		control-run.json | events.jsonl | results.jsonl)
			echo "Skipping bundle preview ${file_name}; direct artifact fetch is authoritative." >&2
			continue
			;;
		esac
		if ! safe_name="$(safe_bundle_file_name "${file_name}")"; then
			echo "Skipping unsafe bundle file name: ${file_name}" >&2
			continue
		fi
		jq -r --arg fileName "${file_name}" '.files[$fileName]' "${bundle_file}" >"${run_artifact_dir}/${safe_name}"
	done
}

# The run's own small exports come first: a bundle GET serializes the whole run and can fail or take the
# server down, and each fetch failure only skips its own file.
export_artifacts() {
	local distributed_run_id="$1"
	local control_run_id="$2"
	local distributed_run_path_id="$3"
	local control_run_path_id="$4"

	control_get_json_to_file \
		"/distributed-runs/${distributed_run_path_id}" \
		"${run_artifact_dir}/distributed-run.json" \
		"distributed-run.json" || true

	if [[ -n "${control_run_id}" ]]; then
		control_get_text_to_file \
			"/runs/${control_run_path_id}/events.jsonl" \
			"${run_artifact_dir}/events.jsonl" \
			"events.jsonl" || true
		control_get_text_to_file \
			"/runs/${control_run_path_id}/results.jsonl" \
			"${run_artifact_dir}/results.jsonl" \
			"results.jsonl" || true
		control_get_json_to_file \
			"/runs/${control_run_path_id}/failure-bundle" \
			"${run_artifact_dir}/failures.json" \
			"failures.json" || true
		control_get_json_to_file \
			"/runs/${control_run_path_id}" \
			"${run_artifact_dir}/control-run.json" \
			"control-run.json" || true
	fi

	control_get_json_to_file \
		"/fleet/reports/${distributed_run_path_id}" \
		"${run_artifact_dir}/fleet-report.json" \
		"fleet-report.json" || true

	control_get_json_to_file \
		"/distributed-runs/${distributed_run_path_id}/artifacts" \
		"${run_artifact_dir}/distributed-artifact-bundle.json" \
		"distributed-artifact-bundle.json" || true
	write_bundle_files "${run_artifact_dir}/distributed-artifact-bundle.json"

	control_get_json_to_file \
		"/fleet/reports/${distributed_run_path_id}/artifacts" \
		"${run_artifact_dir}/fleet-report-artifact-bundle.json" \
		"fleet-report-artifact-bundle.json" || true
	if [[ -s "${run_artifact_dir}/fleet-report-artifact-bundle.json" ]]; then
		jq -r '.files["summary.md"] // empty' "${run_artifact_dir}/fleet-report-artifact-bundle.json" \
			>"${run_artifact_dir}/fleet-report-summary.md" || true
	fi
}

build_create_body() {
	local source_manifest_file="$1"
	jq -n -c --slurpfile manifest "${source_manifest_file}" '{manifest: $manifest[0]}'
}

resolve_terminal_timeout_seconds() {
	local manifest_path="$1"
	local recommended
	if [[ -n "${RALLAR_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS}" ]]; then
		printf '%s' "${RALLAR_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS}"
		return 0
	fi
	recommended="$(jq -r '.metadata.recommendedTerminalTimeoutSeconds // empty' "${manifest_path}")"
	printf '%s' "${recommended:-${DEFAULT_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS}}"
}

validate_manifest_scope() {
	local manifest_path="$1"
	local actual_scope
	actual_scope="$(jq -c '{
    distributedRunId,
    controlRunId,
    applicationId: .group.applicationId,
    workspaceId: .group.workspaceId,
    groupId: .group.groupId
  }' "${manifest_path}")"

	if ! jq -e \
		--arg distributedRunId "${RALLAR_DISTRIBUTED_RUN_ID}" \
		--arg controlRunId "${RALLAR_DISTRIBUTED_CONTROL_RUN_ID}" \
		--arg applicationId "${RALLAR_BLACK_BOX_APPLICATION_ID}" \
		--arg workspaceId "${RALLAR_BLACK_BOX_WORKSPACE_ID}" \
		--arg groupId "${RALLAR_BLACK_BOX_ROOM_ID}" \
		'.distributedRunId == $distributedRunId and
      .controlRunId == $controlRunId and
      .group.applicationId == $applicationId and
      .group.workspaceId == $workspaceId and
      .group.groupId == $groupId' \
		"${manifest_path}" >/dev/null; then
		echo "Manifest group does not match worker scope or run identity. Actual: ${actual_scope}" >&2
		echo "Expected run=${RALLAR_DISTRIBUTED_RUN_ID}, control=${RALLAR_DISTRIBUTED_CONTROL_RUN_ID}, application=${RALLAR_BLACK_BOX_APPLICATION_ID}, workspace=${RALLAR_BLACK_BOX_WORKSPACE_ID}, group=${RALLAR_BLACK_BOX_ROOM_ID}." >&2
		return 1
	fi
}

run_self_test() {
	require_command jq

	case "${RALLAR_DISTRIBUTED_SCRIPT_SELF_TEST}" in
	terminal-timeout)
		printf 'terminalTimeoutSeconds=%s\n' "$(resolve_terminal_timeout_seconds "${RALLAR_DISTRIBUTED_MANIFEST_PATH}")"
		return 0
		;;
	validate-manifest-scope)
		validate_manifest_scope "${RALLAR_DISTRIBUTED_MANIFEST_PATH}"
		printf 'manifestScope=valid\n'
		return 0
		;;
	create-body)
		if [[ -z "${RALLAR_DISTRIBUTED_MANIFEST_PATH}" ]]; then
			echo "Missing RALLAR_DISTRIBUTED_MANIFEST_PATH for create-body self-test." >&2
			return 1
		fi
		if [[ ! -r "${RALLAR_DISTRIBUTED_MANIFEST_PATH}" ]]; then
			echo "Distributed manifest not found: ${RALLAR_DISTRIBUTED_MANIFEST_PATH}" >&2
			return 1
		fi
		build_create_body "${RALLAR_DISTRIBUTED_MANIFEST_PATH}"
		return 0
		;;
	post-failure)
		local output_file="${RALLAR_DISTRIBUTED_SELF_TEST_OUTPUT_FILE:-/tmp/rallar-control-post-self-test.json}"
		if control_post "/distributed-runs" '{"manifest":{}}' >"${output_file}"; then
			echo "Expected control_post to fail." >&2
			return 1
		fi
		printf 'saved_body=%s\n' "$(cat "${output_file}")"
		return 0
		;;
	get-preserve)
		local output_dir="${RALLAR_DISTRIBUTED_ARTIFACT_DIR:-/tmp/rallar-distributed-get-preserve}"
		local output_file="${output_dir}/distributed-run.json"
		mkdir -p "${output_dir}"
		control_get() {
			return 22
		}
		control_get_json_to_file "/distributed-runs/dist-preserve" "${output_file}" "distributed-run.json" || true
		printf 'preservedState=%s\n' "$(jq -r '.state // "unknown"' "${output_file}")"
		return 0
		;;
	export-order)
		run_artifact_dir="${RALLAR_DISTRIBUTED_ARTIFACT_DIR:-/tmp/rallar-distributed-export-order}"
		mkdir -p "${run_artifact_dir}"
		control_get() {
			printf 'GET %s\n' "$1" >>"${run_artifact_dir}/export-order.log"
			if [[ "$1" == */artifacts ]]; then
				return 22
			fi
			printf '{"path":"%s"}\n' "$1"
		}
		export_artifacts "dist/1" "run/1" "$(urlencode "dist/1")" "$(urlencode "run/1")"
		cat "${run_artifact_dir}/export-order.log"
		return 0
		;;
	post-json-evidence)
		local output_dir="${RALLAR_DISTRIBUTED_ARTIFACT_DIR:-/tmp/rallar-distributed-post-json-evidence}"
		local output_file="${output_dir}/distributed-run.json"
		mkdir -p "${output_dir}"
		control_post_json_to_file \
			"/distributed-runs" \
			'{"manifest":{}}' \
			"${output_file}" \
			"distributed-run.json" \
			"create" && {
			echo "Expected control_post_json_to_file to fail." >&2
			return 1
		}
		printf 'postErrorBody=%s\n' "$(cat "${output_dir}/control-post-create-error.json")"
		printf 'postErrorPhase=%s\n' "$(jq -r '.phase' "${output_dir}/control-post-error-metadata.json")"
		return 0
		;;
	esac

	local encoded safe_artifact safe_bundle unsafe_bundle
	encoded="$(urlencode "run/with space")"
	safe_artifact="$(safe_artifact_dir_name "dist/run with space")"
	safe_bundle="$(safe_bundle_file_name "events.jsonl")"
	if safe_bundle_file_name "../secret.json" >/dev/null 2>&1; then
		unsafe_bundle="accepted"
	else
		unsafe_bundle="rejected"
	fi

	printf 'encoded=%s\n' "${encoded}"
	printf 'safe_artifact=%s\n' "${safe_artifact}"
	printf 'safe_bundle=%s\n' "${safe_bundle}"
	printf 'unsafe_bundle=%s\n' "${unsafe_bundle}"
}

if [[ "${RALLAR_DISTRIBUTED_SCRIPT_SELF_TEST:-0}" != "0" ]]; then
	run_self_test
	exit 0
fi

if [[ "$(id -u)" != "0" ]]; then
	echo "Run this script as root." >&2
	exit 1
fi

require_command curl
require_command jq

if [[ -z "${RALLAR_DISTRIBUTED_MANIFEST_PATH}" ]]; then
	echo "Missing RALLAR_DISTRIBUTED_MANIFEST_PATH." >&2
	exit 1
fi
if [[ ! -r "${RALLAR_DISTRIBUTED_MANIFEST_PATH}" ]]; then
	echo "Distributed manifest not found: ${RALLAR_DISTRIBUTED_MANIFEST_PATH}" >&2
	exit 1
fi

validate_positive_integer RALLAR_DISTRIBUTED_READY_TIMEOUT_SECONDS "${RALLAR_DISTRIBUTED_READY_TIMEOUT_SECONDS}"
manifest_file="${RALLAR_DISTRIBUTED_MANIFEST_PATH}"
terminal_timeout_seconds="$(resolve_terminal_timeout_seconds "${manifest_file}")"
validate_positive_integer RALLAR_DISTRIBUTED_TERMINAL_TIMEOUT_SECONDS "${terminal_timeout_seconds}"
echo "RALLAR_OPERATION_STAGE=manifest-scope-validation"
validate_manifest_scope "${manifest_file}"
if manifest_names_api_replica_fault "${manifest_file}"; then
	"${SCRIPT_DIR}/20-fault-api-replica-in-window.sh" --manifest "${manifest_file}" --check
fi
echo "RALLAR_OPERATION_STAGE=recipe-execution"

distributed_run_id="$(jq -r '.distributedRunId // empty' "${manifest_file}")"
control_run_id="$(jq -r '.controlRunId // .distributedRunId // empty' "${manifest_file}")"
if [[ -z "${distributed_run_id}" ]]; then
	echo "Distributed manifest must contain distributedRunId, or set RALLAR_DISTRIBUTED_RUN_ID." >&2
	exit 1
fi

distributed_run_path_id="$(urlencode "${distributed_run_id}")"
control_run_path_id="$(urlencode "${control_run_id}")"
run_artifact_name="$(safe_artifact_dir_name "${distributed_run_id}")"
run_artifact_dir="${RALLAR_DISTRIBUTED_ARTIFACT_DIR%/}/${run_artifact_name}"
mkdir -p "${run_artifact_dir}"
cp "${manifest_file}" "${run_artifact_dir}/manifest.json"
start_api_host_recorder

echo "==> Creating distributed run ${distributed_run_id}"
create_body="$(build_create_body "${manifest_file}")"
if ! control_post_json_to_file \
	"/distributed-runs" \
	"${create_body}" \
	"${run_artifact_dir}/distributed-run.json" \
	"distributed-run.json" \
	"create"; then
	final_state="failed"
else
	echo "==> Staging distributed run ${distributed_run_id}"
	if ! control_post_json_to_file \
		"/distributed-runs/${distributed_run_path_id}/stage" \
		"{}" \
		"${run_artifact_dir}/distributed-run.json" \
		"distributed-run.json" \
		"stage"; then
		final_state="failed"
	else
		if ! ready_state="$(wait_for_state "${distributed_run_id}" "${distributed_run_path_id}" "${RALLAR_DISTRIBUTED_READY_TIMEOUT_SECONDS}" ready)"; then
			ready_state="timed-out"
		fi
		echo "Ready state: ${ready_state}"

		if terminal_state "${ready_state}"; then
			final_state="${ready_state}"
		else
			echo "==> Starting distributed run ${distributed_run_id}"
			if ! control_post_json_to_file \
				"/distributed-runs/${distributed_run_path_id}/start" \
				"{}" \
				"${run_artifact_dir}/distributed-run.json" \
				"distributed-run.json" \
				"start"; then
				final_state="failed"
			else
				if manifest_names_api_replica_fault "${manifest_file}"; then
					start_api_replica_fault
				fi
				if ! final_state="$(wait_for_state "${distributed_run_id}" "${distributed_run_path_id}" "${terminal_timeout_seconds}" terminal)"; then
					final_state="timed-out"
				fi
			fi
		fi
	fi
fi

# Before anything is written: with the output closed, as after a dropped SSH session, a write ends this script, and the
# replica would stay down for the rest of its hold.
stop_api_replica_fault
echo "Final state: ${final_state}"
stop_api_host_recorder
export_artifacts "${distributed_run_id}" "${control_run_id}" "${distributed_run_path_id}" "${control_run_path_id}"

jq -n \
	--arg distributedRunId "${distributed_run_id}" \
	--arg controlRunId "${control_run_id}" \
	--arg state "${final_state}" \
	--arg artifactDir "${run_artifact_dir}" \
	'{
    distributedRunId: $distributedRunId,
    controlRunId: $controlRunId,
    state: $state,
    ok: ($state == "passed"),
    artifactDir: $artifactDir
  }' >"${run_artifact_dir}/runner-summary.json"

echo "Artifacts: ${run_artifact_dir}"
if [[ "${final_state}" != "passed" ]]; then
	exit 1
fi
