#!/usr/bin/env bash
set -Eeuo pipefail

KNOWN_WORKFLOW_NAME="hetzner-distributed-recipe.yml"
WORKFLOW_NAME="${KNOWN_WORKFLOW_NAME}"
REF="main"
ROLLOUT_BEFORE_RUN="true"
INSTALL_PLAYWRIGHT="true"
NPM_CI="false"
WAIT_FOR_AGENTS="true"
READY_TIMEOUT_SECONDS="120"
TERMINAL_TIMEOUT_SECONDS="300"
TERMINAL_TIMEOUT_SECONDS_EXPLICIT="0"
REGISTER_BEFORE_LOGIN="true"
STOP_AFTER_RUN="true"
SERVER_TIMING="0"
HEADLESS_ENTRY="headless"
BROWSER_ENGINE="chromium"
OPERATOR_PHASE="full"
DRY_RUN="0"
FAST_MODE="0"
ALLOW_DIAGNOSTIC="0"
RUN_ID=""
ROOM_ID=""
RTC_CAPTURE_MODE=""
MANIFEST_INPUT=""
SECRET_ENVIRONMENT="production"
REQUIRED_GITHUB_SECRETS=(
	HETZNER_HOST
	HETZNER_USER
	HETZNER_SSH_PRIVATE_KEY
	HETZNER_KNOWN_HOSTS
	RALLAR_BLACK_BOX_USERNAME
	RALLAR_BLACK_BOX_PASSWORD
)
RTC_TOPOLOGY_ENV_KEYS=(
	RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT
	RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE
	RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE
	RALLAR_RTC_TOPOLOGY_MESH_PARAM_K
)

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/controller/rallar-api-rollout-cause.sh"

usage() {
	cat <<'USAGE'
Usage: scripts/hosted-rallar/dispatch-distributed-recipe.sh <manifest.json> [options]

Options:
  --ref <ref>                    Git ref to dispatch. Default: main.
  --run-id <id>                  Control run id. Default: manifest slug + UTC timestamp.
  --room-id <id>                 Explicit stable room id. Default: isolate each spawned Hetzner run.
  --rtc-capture-mode <mode>      Optional RUN capture mode; blank preserves the authored manifest.
  --workflow <name>              Workflow file name. Default: hetzner-distributed-recipe.yml.
  --rollout-before-run <bool>    Pass rollout_before_run. Default: true.
  --operator-phase <phase>       Pass operator_phase. Values: full, prepare, run. Default: full; run never restarts the API.
  --install-playwright <bool>    Pass install_playwright. Default: true.
  --npm-ci <bool>                Pass npm_ci. Default: false.
  --wait-for-agents <bool>       Pass wait_for_agents. Default: true.
  --ready-timeout-seconds <n>    Pass ready_timeout_seconds. Default: 120.
  --terminal-timeout-seconds <n> Pass terminal_timeout_seconds. Default: the manifest's recommendation, else 300.
  --register-before-login <bool> Pass register_before_login. Default: true.
  --stop-after-run <bool>        Pass stop_after_run. Default: true.
  --headless-entry <entry>       Pass headless_entry. Values: operator-spa, headless. Default: headless.
  --browser-engine <engine>      Pass browser_engine. Values: chromium, firefox, webkit. Default: chromium.
  --fast                         Skip rollout, Playwright install, and npm ci with a shorter ready timeout.
  --keep-headless                Keep browsers running after artifacts and analysis for debugging.
  --server-timing                Run with the API's timing logs on; the run rolls the API out to apply them.
  --allow-diagnostic            Allow manifests marked as diagnostic.
  --dry-run                     Print whether the run restarts the API and the inputs, then stop; calls no gh.
  -h, --help                    Show this help.
USAGE
}

fail() {
	echo "$1" >&2
	exit 1
}

require_command() {
	if ! command -v "$1" >/dev/null 2>&1; then
		fail "Missing required command: $1"
	fi
}

sanitize_run_id() {
	local value="$1"
	local safe
	safe="$(printf '%s' "${value}" | tr -c 'A-Za-z0-9_.-' '-' | sed -E 's/-+/-/g; s/^-|-$//g')"
	if [[ -z "${safe}" ]]; then
		fail "Could not derive a safe run id from: ${value}"
	fi
	printf '%s' "${safe}"
}

normalize_bool() {
	local key="$1"
	local value="$2"
	case "${value}" in
	true | 1 | yes | on)
		printf 'true'
		;;
	false | 0 | no | off)
		printf 'false'
		;;
	*)
		fail "${key} must be a boolean: true, false, 1, 0, yes, no, on, or off. Received: ${value}"
		;;
	esac
}

validate_positive_integer() {
	local key="$1"
	local value="$2"
	if ! [[ "${value}" =~ ^[1-9][0-9]*$ ]]; then
		fail "${key} must be a positive integer. Received: ${value}"
	fi
}

normalize_browser_engine() {
	case "$1" in
	chromium | firefox | webkit)
		printf '%s' "$1"
		;;
	*)
		fail "browser_engine must be chromium, firefox, or webkit. Received: $1"
		;;
	esac
}

normalize_headless_entry() {
	case "$1" in
	operator-spa | headless)
		printf '%s' "$1"
		;;
	*)
		fail "headless_entry must be operator-spa or headless. Received: $1"
		;;
	esac
}

normalize_operator_phase() {
	case "$1" in
	full | prepare | run)
		printf '%s' "$1"
		;;
	*)
		fail "operator_phase must be full, prepare, or run. Received: $1"
		;;
	esac
}

# Asks the runner's own rule once for each server timing the API can run with, since only the host knows which it is.
print_api_restart_statement() {
	local requested_server_timing=false api_server_timing cause rollout_cause=""
	local unchanged_timings=()
	if [[ "${WORKFLOW_NAME}" != "${KNOWN_WORKFLOW_NAME}" ]]; then
		echo "Restart  : MAY restart the API: this script knows the rule of ${KNOWN_WORKFLOW_NAME} only, not of ${WORKFLOW_NAME}."
		return 0
	fi
	if [[ "${SERVER_TIMING}" == "1" ]]; then
		requested_server_timing=true
	fi
	for api_server_timing in "${RALLAR_API_SERVER_TIMINGS[@]}"; do
		cause="$(resolve_rallar_api_rollout_cause \
			"${OPERATOR_PHASE}" "${ROLLOUT_BEFORE_RUN}" "${requested_server_timing}" "${api_server_timing}")"
		if [[ -n "${cause}" ]]; then
			rollout_cause="${cause}"
		else
			unchanged_timings+=("${api_server_timing}")
		fi
	done
	if [[ "${#unchanged_timings[@]}" -eq 0 ]]; then
		echo "Restart  : WILL restart the API: ${rollout_cause}, and a rollout stops and starts every replica."
	elif [[ -z "${rollout_cause}" ]]; then
		echo "Restart  : WILL NOT restart the API: operator_phase ${OPERATOR_PHASE} rolls nothing out; the API keeps its build and settings."
	else
		echo "Restart  : MAY restart the API: it will unless the API runs with server timing ${unchanged_timings[*]}. Only the host knows: RALLAR_TIMING_LOGS in ${RALLAR_API_ENV_FILE}, as the last rollout left it."
	fi
}

github_secret_names() {
	{
		gh secret list
		gh secret list --env "${SECRET_ENVIRONMENT}" 2>/dev/null || true
	} | awk '{print $1}' | sort -u
}

require_github_secrets() {
	local available_names secret
	local missing=()

	available_names="$(github_secret_names)"
	for secret in "${REQUIRED_GITHUB_SECRETS[@]}"; do
		if ! grep -qx "${secret}" <<<"${available_names}"; then
			missing+=("${secret}")
		fi
	done

	if ((${#missing[@]} > 0)); then
		local joined
		printf -v joined '%s, ' "${missing[@]}"
		joined="${joined%, }"
		fail "Missing required GitHub secret(s): ${joined}. Set them as repository secrets or ${SECRET_ENVIRONMENT} environment secrets before dispatching ${WORKFLOW_NAME}."
	fi
}

while [[ $# -gt 0 ]]; do
	case "$1" in
	--ref)
		[[ $# -ge 2 ]] || fail "--ref requires a value."
		REF="$2"
		shift 2
		;;
	--run-id)
		[[ $# -ge 2 ]] || fail "--run-id requires a value."
		RUN_ID="$2"
		shift 2
		;;
	--room-id)
		[[ $# -ge 2 ]] || fail "--room-id requires a value."
		ROOM_ID="$2"
		shift 2
		;;
	--rtc-capture-mode)
		[[ $# -ge 2 ]] || fail "--rtc-capture-mode requires a value."
		RTC_CAPTURE_MODE="$2"
		shift 2
		;;
	--workflow)
		[[ $# -ge 2 ]] || fail "--workflow requires a value."
		WORKFLOW_NAME="$2"
		shift 2
		;;
	--rollout-before-run)
		[[ $# -ge 2 ]] || fail "--rollout-before-run requires a value."
		ROLLOUT_BEFORE_RUN="$2"
		shift 2
		;;
	--operator-phase)
		[[ $# -ge 2 ]] || fail "--operator-phase requires a value."
		OPERATOR_PHASE="$2"
		shift 2
		;;
	--install-playwright)
		[[ $# -ge 2 ]] || fail "--install-playwright requires a value."
		INSTALL_PLAYWRIGHT="$2"
		shift 2
		;;
	--npm-ci)
		[[ $# -ge 2 ]] || fail "--npm-ci requires a value."
		NPM_CI="$2"
		shift 2
		;;
	--wait-for-agents)
		[[ $# -ge 2 ]] || fail "--wait-for-agents requires a value."
		WAIT_FOR_AGENTS="$2"
		shift 2
		;;
	--register-before-login)
		[[ $# -ge 2 ]] || fail "--register-before-login requires a value."
		REGISTER_BEFORE_LOGIN="$2"
		shift 2
		;;
	--stop-after-run)
		[[ $# -ge 2 ]] || fail "--stop-after-run requires a value."
		STOP_AFTER_RUN="$2"
		shift 2
		;;
	--headless-entry)
		[[ $# -ge 2 ]] || fail "--headless-entry requires a value."
		HEADLESS_ENTRY="$2"
		shift 2
		;;
	--browser-engine)
		[[ $# -ge 2 ]] || fail "--browser-engine requires a value."
		BROWSER_ENGINE="$2"
		shift 2
		;;
	--ready-timeout-seconds)
		[[ $# -ge 2 ]] || fail "--ready-timeout-seconds requires a value."
		READY_TIMEOUT_SECONDS="$2"
		shift 2
		;;
	--terminal-timeout-seconds)
		[[ $# -ge 2 ]] || fail "--terminal-timeout-seconds requires a value."
		TERMINAL_TIMEOUT_SECONDS="$2"
		TERMINAL_TIMEOUT_SECONDS_EXPLICIT="1"
		shift 2
		;;
	--fast)
		FAST_MODE="1"
		ROLLOUT_BEFORE_RUN="false"
		INSTALL_PLAYWRIGHT="false"
		NPM_CI="false"
		WAIT_FOR_AGENTS="true"
		READY_TIMEOUT_SECONDS="60"
		# Only the fallback for a manifest that recommends no terminal timeout; fast mode skips setup, not the run.
		if [[ "${TERMINAL_TIMEOUT_SECONDS_EXPLICIT}" != "1" ]]; then
			TERMINAL_TIMEOUT_SECONDS="180"
		fi
		shift
		;;
	--keep-headless)
		STOP_AFTER_RUN="false"
		shift
		;;
	--server-timing)
		SERVER_TIMING="1"
		shift
		;;
	--allow-diagnostic)
		ALLOW_DIAGNOSTIC="1"
		shift
		;;
	--dry-run)
		DRY_RUN="1"
		shift
		;;
	-h | --help)
		usage
		exit 0
		;;
	-*)
		fail "Unknown option: $1"
		;;
	*)
		if [[ -n "${MANIFEST_INPUT}" ]]; then
			fail "Only one manifest path can be supplied."
		fi
		MANIFEST_INPUT="$1"
		shift
		;;
	esac
done

ROLLOUT_BEFORE_RUN="$(normalize_bool rollout_before_run "${ROLLOUT_BEFORE_RUN}")"
INSTALL_PLAYWRIGHT="$(normalize_bool install_playwright "${INSTALL_PLAYWRIGHT}")"
NPM_CI="$(normalize_bool npm_ci "${NPM_CI}")"
WAIT_FOR_AGENTS="$(normalize_bool wait_for_agents "${WAIT_FOR_AGENTS}")"
REGISTER_BEFORE_LOGIN="$(normalize_bool register_before_login "${REGISTER_BEFORE_LOGIN}")"
STOP_AFTER_RUN="$(normalize_bool stop_after_run "${STOP_AFTER_RUN}")"
HEADLESS_ENTRY="$(normalize_headless_entry "${HEADLESS_ENTRY}")"
BROWSER_ENGINE="$(normalize_browser_engine "${BROWSER_ENGINE}")"
OPERATOR_PHASE="$(normalize_operator_phase "${OPERATOR_PHASE}")"
validate_positive_integer ready_timeout_seconds "${READY_TIMEOUT_SECONDS}"
validate_positive_integer terminal_timeout_seconds "${TERMINAL_TIMEOUT_SECONDS}"

[[ -n "${MANIFEST_INPUT}" ]] || {
	usage >&2
	exit 1
}

require_command git
require_command jq

repo_root="$(git rev-parse --show-toplevel)"

if [[ -n "${RTC_CAPTURE_MODE}" ]]; then
	require_command node
	RTC_CAPTURE_MODE="$(
		cd "${repo_root}"
		node --import tsx --input-type=module -e '
			import { parseRtcCaptureMode } from "./packages/shared/webrtc/rtc-capture-configuration.ts";
			const value = process.argv[1];
			parseRtcCaptureMode(value.trim() === "" ? undefined : value).fold(
				(issues) => { throw new Error(issues.map((issue) => issue.message).join("\n")); },
				(capture) => { if (capture.mode !== undefined) process.stdout.write(capture.mode); }
			);
		' -- "${RTC_CAPTURE_MODE}"
	)"
fi

if [[ -r "${MANIFEST_INPUT}" ]]; then
	manifest_absolute="$(cd "$(dirname "${MANIFEST_INPUT}")" && pwd -P)/$(basename "${MANIFEST_INPUT}")"
elif [[ -r "${repo_root}/${MANIFEST_INPUT}" ]]; then
	manifest_absolute="$(cd "$(dirname "${repo_root}/${MANIFEST_INPUT}")" && pwd -P)/$(basename "${MANIFEST_INPUT}")"
else
	fail "Manifest path does not exist: ${MANIFEST_INPUT}"
fi

case "${manifest_absolute}" in
"${repo_root}"/*) manifest_path="${manifest_absolute#"${repo_root}/"}" ;;
*) fail "Manifest must be inside the current git repository: ${MANIFEST_INPUT}" ;;
esac

agent_count="$(jq -r '.targetPolicy.expectedParticipantCount // empty' "${manifest_absolute}")"
if ! [[ "${agent_count}" =~ ^[1-9][0-9]*$ ]]; then
	fail "Manifest targetPolicy.expectedParticipantCount must be a positive integer: ${manifest_path}"
fi

source_room_id="$(jq -r '.group.groupId // empty' "${manifest_absolute}")"
application_id="$(jq -r '.group.applicationId // empty' "${manifest_absolute}")"
workspace_id="$(jq -r '.group.workspaceId // empty' "${manifest_absolute}")"
[[ -n "${source_room_id}" ]] || fail "Manifest group.groupId is required: ${manifest_path}"
[[ -n "${application_id}" ]] || fail "Manifest group.applicationId is required: ${manifest_path}"
[[ -n "${workspace_id}" ]] || fail "Manifest group.workspaceId is required: ${manifest_path}"

diagnostic="$(jq -r '((.metadata.diagnostic == true) or (.metadata.expectedFailure == true)) | tostring' "${manifest_absolute}")"
if [[ "${manifest_path}" == */diagnostic/* || "${diagnostic}" == "true" ]]; then
	if [[ "${ALLOW_DIAGNOSTIC}" != "1" ]]; then
		fail "Refusing to dispatch diagnostic manifest without --allow-diagnostic: ${manifest_path}"
	fi
fi

recommended_terminal_timeout_seconds="$(jq -r '.metadata.recommendedTerminalTimeoutSeconds // empty' "${manifest_absolute}")"
if [[ -n "${recommended_terminal_timeout_seconds}" ]]; then
	validate_positive_integer metadata.recommendedTerminalTimeoutSeconds "${recommended_terminal_timeout_seconds}"
	if [[ "${TERMINAL_TIMEOUT_SECONDS_EXPLICIT}" != "1" ]]; then
		TERMINAL_TIMEOUT_SECONDS="${recommended_terminal_timeout_seconds}"
	fi
fi
load_stream_frames="$(jq -r '.metadata.loadEstimate.streamFrames // empty' "${manifest_absolute}")"
load_logical_fanout_messages="$(jq -r '.metadata.loadEstimate.logicalFanoutMessages // empty' "${manifest_absolute}")"
if [[ -n "${load_stream_frames}" ]]; then
	validate_positive_integer metadata.loadEstimate.streamFrames "${load_stream_frames}"
fi
if [[ -n "${load_logical_fanout_messages}" ]]; then
	validate_positive_integer metadata.loadEstimate.logicalFanoutMessages "${load_logical_fanout_messages}"
fi
rtc_topology_env_lines=()
for rtc_topology_env_key in "${RTC_TOPOLOGY_ENV_KEYS[@]}"; do
	rtc_topology_env_value="$(
		jq -r --arg key "${rtc_topology_env_key}" '.metadata.rtcTopologyEnv[$key] // empty' "${manifest_absolute}"
	)"
	if [[ -n "${rtc_topology_env_value}" ]]; then
		validate_positive_integer "metadata.rtcTopologyEnv.${rtc_topology_env_key}" "${rtc_topology_env_value}"
		rtc_topology_env_lines+=("${rtc_topology_env_key}=${rtc_topology_env_value}")
	fi
done
if [[ "${#rtc_topology_env_lines[@]}" -gt 0 ]]; then
	if [[ "${ROLLOUT_BEFORE_RUN}" != "true" ]]; then
		fail "Manifest ${manifest_path} requires rollout_before_run=true so API RTC topology env can be applied."
	fi
fi
validate_positive_integer terminal_timeout_seconds "${TERMINAL_TIMEOUT_SECONDS}"

if [[ "${DRY_RUN}" != "1" ]]; then
	require_command gh
	require_github_secrets
fi

if [[ -z "${RUN_ID}" ]]; then
	manifest_slug="$(basename "${manifest_path}" .json)"
	RUN_ID="${manifest_slug}-$(date -u +%Y%m%dT%H%M%SZ)"
fi
safe_run_id="$(sanitize_run_id "${RUN_ID}")"

mode="custom"
if [[ "${OPERATOR_PHASE}" != "full" ]]; then
	mode="${OPERATOR_PHASE} phase"
elif [[ "${ROLLOUT_BEFORE_RUN}" == "true" ]]; then
	mode="rollout"
elif [[ "${FAST_MODE}" == "1" &&
	"${INSTALL_PLAYWRIGHT}" == "false" &&
	"${NPM_CI}" == "false" &&
	"${WAIT_FOR_AGENTS}" == "true" &&
	"${READY_TIMEOUT_SECONDS}" == "60" ]]; then
	mode="fast"
fi

if [[ "${DRY_RUN}" == "1" ]]; then
	echo "Dry run of ${WORKFLOW_NAME}"
else
	echo "Dispatching ${WORKFLOW_NAME}"
fi
echo "Manifest : ${manifest_path}"
echo "Ref      : ${REF}"
echo "Mode     : ${mode}"
print_api_restart_statement
echo "Run ID   : ${safe_run_id}"
echo "Agents   : ${agent_count}"
if [[ -n "${ROOM_ID}" ]]; then
	echo "Room     : ${ROOM_ID} (explicit)"
else
	echo "Room     : isolated per run"
fi
echo "Entry    : ${HEADLESS_ENTRY}"
echo "Browser  : ${BROWSER_ENGINE}"
echo "Register : ${REGISTER_BEFORE_LOGIN}"
echo "Stop headless: ${STOP_AFTER_RUN}"
if [[ "${SERVER_TIMING}" == "1" ]]; then
	echo "Timing   : API timing logs on"
fi
echo "Timeout  : ${TERMINAL_TIMEOUT_SECONDS}"
if [[ -n "${load_stream_frames}" && -n "${load_logical_fanout_messages}" ]]; then
	echo "Load     : stream frames=${load_stream_frames}, logical fanout=${load_logical_fanout_messages}"
fi
if [[ "${#rtc_topology_env_lines[@]}" -gt 0 ]]; then
	echo "Topology : ${rtc_topology_env_lines[*]}"
fi

workflow_args=(
	workflow run "${WORKFLOW_NAME}"
	--ref "${REF}"
	-f "manifest_path=${manifest_path}"
	-f "agent_count=${agent_count}"
)
if [[ -n "${ROOM_ID}" ]]; then
	workflow_args+=(-f "room_id=${ROOM_ID}")
fi
if [[ -n "${RTC_CAPTURE_MODE}" ]]; then
	workflow_args+=(-f "rtc_capture_mode=${RTC_CAPTURE_MODE}")
fi
# Sent only when asked for: a ref whose workflow predates the input refuses the dispatch.
if [[ "${SERVER_TIMING}" == "1" ]]; then
	workflow_args+=(-f "server_timing=true")
fi
if [[ "${OPERATOR_PHASE}" != "full" ]]; then
	workflow_args+=(-f "operator_phase=${OPERATOR_PHASE}")
fi
workflow_args+=(
	-f "application_id=${application_id}"
	-f "workspace_id=${workspace_id}"
	-f "register_before_login=${REGISTER_BEFORE_LOGIN}"
	-f "headless_entry=${HEADLESS_ENTRY}"
	-f "browser_engine=${BROWSER_ENGINE}"
	-f "rollout_before_run=${ROLLOUT_BEFORE_RUN}"
	-f "install_playwright=${INSTALL_PLAYWRIGHT}"
	-f "npm_ci=${NPM_CI}"
	-f "wait_for_agents=${WAIT_FOR_AGENTS}"
	-f "ready_timeout_seconds=${READY_TIMEOUT_SECONDS}"
	-f "terminal_timeout_seconds=${TERMINAL_TIMEOUT_SECONDS}"
	-f "stop_after_run=${STOP_AFTER_RUN}"
	-f "ref=${REF}"
	-f "run_id=${safe_run_id}"
)

if [[ "${DRY_RUN}" == "1" ]]; then
	echo "Inputs   :"
	for workflow_arg in "${workflow_args[@]}"; do
		if [[ "${workflow_arg}" == *=* ]]; then
			echo "  ${workflow_arg}"
		fi
	done
	echo "Dry run: nothing was dispatched. GitHub secrets were not checked."
	exit 0
fi

gh "${workflow_args[@]}"

echo "Dispatched ${WORKFLOW_NAME}"
