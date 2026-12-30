#!/usr/bin/env bash
set -Eeuo pipefail

RALLAR_API_ENV_FILE="${RALLAR_API_ENV_FILE:-/etc/rallar/api-v1.env}"
RALLAR_API_SECRET_FILE="${RALLAR_API_SECRET_FILE:-/etc/rallar/api-v1.secrets.env}"
RALLAR_CONTROL_ENV_FILE="${RALLAR_CONTROL_ENV_FILE:-/etc/rallar/control-server.env}"
RALLAR_BLACK_BOX_SPA_ENV_FILE="${RALLAR_BLACK_BOX_SPA_ENV_FILE:-/etc/rallar/black-box-spa.env}"
RALLAR_API_STORE_FAILURE_FILE="${RALLAR_API_STORE_FAILURE_FILE:-/etc/rallar/api-v1.store-failure}"
RALLAR_DEPLOYMENT_READINESS_PATH="${RALLAR_DEPLOYMENT_READINESS_PATH:-/var/lib/rallar-black-box-control/deployment-readiness.json}"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]:-}")" && pwd)"
if [[ -r "${SCRIPT_DIR}/rallar-controller-role.sh" ]]; then
	source "${SCRIPT_DIR}/rallar-controller-role.sh"
	source "${SCRIPT_DIR}/rallar-build-folders.sh"
fi
if declare -F apply_rallar_controller_role >/dev/null 2>&1; then
	apply_rallar_controller_role
else
	# Streamed over SSH stdin without sibling scripts; hardcode the api role's three-replica facts.
	RALLAR_CONTROLLER_ROLE="api"
	RALLAR_ROLE_HAS_POSTGRES=1
	RALLAR_ROLE_APP_SERVICES=(rallar-api-v1.service rallar-api-v1-2.service rallar-api-v1-3.service)
	RALLAR_API_REPLICA_PORTS=(8080 8081 8082)
fi

inspect_fail() {
	echo "Hosted inspect could not obtain required nonsecret evidence: $1." >&2
	return 1
}

inspect_configuration() {
	local key value status source_file configuration='{}'
	for key in RALLAR_TIMING_LOGS RALLAR_APP_INBOX_PHASE_TIMING \
		RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE \
		RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE RALLAR_RTC_TOPOLOGY_MESH_PARAM_K; do
		if value="$(read_rallar_api_effective_env_value "${RALLAR_API_ENV_FILE}" "${key}")"; then
			source_file=environment
			if [[ -e "${RALLAR_API_SECRET_FILE}" || -L "${RALLAR_API_SECRET_FILE}" ]]; then
				if read_rallar_api_file_value "${RALLAR_API_SECRET_FILE}" "${key}" >/dev/null; then
					source_file=secret
				else
					status=$?
					[[ "${status}" == 3 ]] || return "${status}"
				fi
			fi
			case "${key}:${value}" in
			RALLAR_TIMING_LOGS:0 | RALLAR_TIMING_LOGS:1 | RALLAR_APP_INBOX_PHASE_TIMING:true | RALLAR_APP_INBOX_PHASE_TIMING:false) ;;
			RALLAR_RTC_TOPOLOGY_*:*) [[ "${value}" =~ ^[1-9][0-9]*$ ]] || {
				inspect_fail "invalid ${key}"
				return 1
			} ;;
			*)
				inspect_fail "invalid ${key}"
				return 1
				;;
			esac
			configuration="$(jq -cn --argjson prior "${configuration}" --arg key "${key}" --arg value "${value}" \
				--arg source "${source_file}" '$prior + {($key): {present: true, value: $value, source: $source}}')" || return 1
		else
			status=$?
			[[ "${status}" == 3 ]] || return "${status}"
			configuration="$(jq -cn --argjson prior "${configuration}" --arg key "${key}" \
				'$prior + {($key): {present: false, value: null, source: null}}')" || return 1
		fi
	done
	printf '%s' "${configuration}"
}

inspect_operator_settings() {
	local projection key value settings='{}'
	projection="$(read_rallar_public_spa_settings)" || return 1
	while IFS='=' read -r key value; do
		settings="$(jq -cn --argjson prior "${settings}" --arg key "${key}" --arg value "${value}" \
			'$prior + {($key): {present: true, value: $value, source: "spa-environment"}}')" || return 1
	done <<<"${projection}"
	printf '%s' "${settings}"
}

inspect_service_state() {
	local unit="$1" state
	state="$(systemctl is-active "${unit}" 2>/dev/null)" || [[ -n "${state}" ]] || return 1
	case "${state}" in active | inactive | failed | activating | deactivating | reloading | unknown) printf '%s' "${state}" ;;
	*)
		inspect_fail "service state"
		return 1
		;;
	esac
}

inspect_service_process() {
	local unit="$1" pid
	pid="$(systemctl show --property MainPID --value "${unit}" 2>/dev/null)" || {
		inspect_fail "service process"
		return 1
	}
	[[ "${pid}" =~ ^[0-9]+$ ]] || {
		inspect_fail "service process"
		return 1
	}
	if [[ "${pid}" == 0 ]]; then printf false; else printf true; fi
}

inspect_health_code() {
	local url="$1" code
	local curl_args=(--silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 10)
	if [[ "${url}" == 'http://127.0.0.1:5180/health' ]]; then
		curl_args+=(--header 'x-forwarded-proto: https')
	fi
	code="$(curl "${curl_args[@]}" "${url}" 2>/dev/null)" || {
		inspect_fail "health probe"
		return 1
	}
	[[ "${code}" =~ ^[1-5][0-9][0-9]$ ]] || {
		inspect_fail "health status"
		return 1
	}
	printf '%s' "${code}"
}

inspect_source_state() {
	local build_dir deployed_commit dirty package_hash schema_hash migrations='[]'
	local migration_file migration_name migration_hash migration_files checkout_status
	build_dir="$(read_rallar_running_build_dir 2>/dev/null)" || {
		inspect_fail "running build"
		return 1
	}
	deployed_commit="$(git -C "${build_dir}" rev-parse --verify HEAD 2>/dev/null)" || {
		inspect_fail "commit"
		return 1
	}
	[[ "${deployed_commit}" =~ ^[0-9a-f]{40}$ ]] || {
		inspect_fail "commit"
		return 1
	}
	checkout_status="$(git --no-optional-locks -C "${build_dir}" status --porcelain 2>/dev/null)" || {
		inspect_fail "checkout status"
		return 1
	}
	if [[ -n "${checkout_status}" ]]; then dirty=true; else dirty=false; fi
	package_hash="$(sha256sum "${build_dir}/package-lock.json" 2>/dev/null)" || {
		inspect_fail "package lock"
		return 1
	}
	schema_hash="$(sha256sum "${build_dir}/apps/api-v1/prisma/schema.prisma" 2>/dev/null)" || {
		inspect_fail "schema"
		return 1
	}
	package_hash="${package_hash%% *}"
	schema_hash="${schema_hash%% *}"
	[[ "${package_hash}" =~ ^[0-9a-f]{64}$ && "${schema_hash}" =~ ^[0-9a-f]{64}$ ]] || {
		inspect_fail "source hash"
		return 1
	}
	migration_files="$(find "${build_dir}/apps/api-v1/prisma/migrations" -name migration.sql -type f 2>/dev/null | LC_ALL=C sort)" || {
		inspect_fail "migration files"
		return 1
	}
	[[ -n "${migration_files}" ]] || {
		inspect_fail "migration files"
		return 1
	}
	while IFS= read -r migration_file; do
		migration_name="$(basename "$(dirname "${migration_file}")")"
		[[ "${migration_name}" =~ ^[0-9]{14}_[a-z0-9_]+$ ]] || {
			inspect_fail "migration name"
			return 1
		}
		migration_hash="$(sha256sum "${migration_file}" 2>/dev/null)" || {
			inspect_fail "migration hash"
			return 1
		}
		migration_hash="${migration_hash%% *}"
		[[ "${migration_hash}" =~ ^[0-9a-f]{64}$ ]] || {
			inspect_fail "migration hash"
			return 1
		}
		migrations="$(jq -cn --argjson prior "${migrations}" --arg name "${migration_name}" --arg checksum "${migration_hash}" \
			'$prior + [{name: $name, checksum: $checksum}]')" || return 1
	done <<<"${migration_files}"
	jq -cn --arg deployedCommit "${deployed_commit}" --argjson dirty "${dirty}" \
		--arg packageLockSha256 "${package_hash}" --arg prismaSchemaSha256 "${schema_hash}" \
		--argjson sourceMigrations "${migrations}" \
		'{deployedCommit: $deployedCommit, dirty: $dirty, packageLockSha256: $packageLockSha256,
		prismaSchemaSha256: $prismaSchemaSha256, sourceMigrations: $sourceMigrations}'
}

inspect_database() {
	local database
	database="$(runuser -u postgres -- psql --no-psqlrc --quiet -At -v ON_ERROR_STOP=1 -d rallar_api_v1 -c "
BEGIN TRANSACTION READ ONLY;
SELECT json_build_object(
  'databaseOid', (SELECT oid::bigint FROM pg_database WHERE datname = 'rallar_api_v1'),
  'roleOid', (SELECT oid::bigint FROM pg_roles WHERE rolname = 'rallar'),
  'runtimeStateTableOid', 'runtime_state_store'::regclass::oid::bigint,
  'totalRows', (SELECT count(*) FROM runtime_state_store),
  'authUserRows', (SELECT count(*) FROM runtime_state_store WHERE store_namespace = 'auth-users:by-username'),
  'groupRows', (SELECT count(*) FROM runtime_state_store WHERE store_namespace = 'group-state:groups'),
  'migrations', (SELECT coalesce(json_agg(json_build_object('name', migration_name, 'checksum', checksum,
    'applied', finished_at IS NOT NULL AND rolled_back_at IS NULL,
    'failed', finished_at IS NULL AND rolled_back_at IS NULL) ORDER BY migration_name), '[]'::json) FROM _prisma_migrations)
);
COMMIT;" 2>/dev/null)" || {
		inspect_fail "database"
		return 1
	}
	database="$(printf '%s\n' "${database}" | jq -ce 'select(type == "object") |
		select(all(.databaseOid, .roleOid, .runtimeStateTableOid, .totalRows, .authUserRows, .groupRows; type == "number" and . >= 0)) |
		select(.migrations | type == "array") |
		select(all(.migrations[]; (.name | test("^[0-9]{14}_[a-z0-9_]+$")) and (.checksum | test("^[0-9a-f]{64}$")) and (.applied | type == "boolean") and (.failed | type == "boolean"))) |
		{databaseOid, roleOid, runtimeStateTableOid, totalRows, authUserRows, groupRows,
		migrations: [.migrations[] | {name, checksum, applied, failed}]}' 2>/dev/null)" || {
		inspect_fail "database projection"
		return 1
	}
	printf '%s' "${database}"
}

# The queue table and its results by type, state, creation month, expiry year and whether the expiry has passed: how many
# rows wait for their end, are due for removal, or have no end yet. The inspect does not depend on it, so a count that
# fails is recorded with its reason. Topics stay out: they are not reviewed for a public log.
inspect_queue_rows() {
	local answer rows reason
	answer="$(
		PGOPTIONS='-c statement_timeout=20s -c lock_timeout=2s -c max_parallel_workers_per_gather=0' \
			runuser -u postgres -- psql --no-psqlrc --quiet -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -d rallar_api_v1 -c "
BEGIN TRANSACTION READ ONLY;
SELECT jsonb_build_object(
  'resourceInbox', (SELECT coalesce(jsonb_agg(g ORDER BY g.rows DESC), '[]'::jsonb) FROM (
    SELECT coalesce(substring(type_id from '^([A-Z_]+)(:|\$)'), 'OTHER') AS type, status, to_char(created, 'YYYY-MM') AS \"createdMonth\",
      extract(year FROM expires)::int AS \"expiryYear\", expired, sum(rows)::bigint AS rows FROM (
      SELECT ri_type_id AS type_id, ri_status AS status, date_trunc('month', created_ts) AS created, date_trunc('year', expire_ts) AS expires,
        expire_ts <= (now() AT TIME ZONE 'UTC') AS expired,
        count(*) AS rows FROM resource_inbox GROUP BY 1, 2, 3, 4, 5) raw GROUP BY 1, 2, 3, 4, 5) g),
  'resourceInboxResults', (SELECT coalesce(jsonb_agg(g ORDER BY g.rows DESC), '[]'::jsonb) FROM (
    SELECT coalesce(substring(type_id from '^([A-Z_]+)(:|\$)'), 'OTHER') AS type, status, to_char(created, 'YYYY-MM') AS \"createdMonth\",
      extract(year FROM expires)::int AS \"expiryYear\", expired, sum(rows)::bigint AS rows FROM (
      SELECT ris_type_id AS type_id, ris_status AS status, date_trunc('month', created_ts) AS created, date_trunc('year', expire_ts) AS expires,
        expire_ts <= (now() AT TIME ZONE 'UTC') AS expired,
        count(*) AS rows FROM resource_inbox_results GROUP BY 1, 2, 3, 4, 5) raw GROUP BY 1, 2, 3, 4, 5) g)
);
COMMIT;" 2>&1
	)" || true
	rows="$(jq -cR 'fromjson? | objects | {resourceInbox, resourceInboxResults} |
		select(all(.[]; type == "array")) |
		map_values(map({type, status, createdMonth, expiryYear, expired, rows})) |
		select(all(.[][]; (.type | test("^[A-Z_]{1,40}$")) and (.status | test("^[A-Z_]{1,20}$")) and
			(.createdMonth | test("^[0-9]{4}-[0-9]{2}$")) and (.expiryYear | type == "number") and (.expired | type == "boolean") and (.rows | type == "number")))' \
		<<<"${answer}" 2>/dev/null)" || rows=''
	if [[ -z "${rows}" ]]; then
		case "${answer}" in
		*"  57014"*) reason='cut off after 20 s in the database server' ;;
		*"  55P03"*) reason='cut off after 2 s of waiting for a lock' ;;
		*) if [[ "${answer}" =~ ERROR:\ \ ([0-9A-Z]{5}) ]]; then reason="database error ${BASH_REMATCH[1]}"; else reason='no usable answer'; fi ;;
		esac
		rows="{\"notRecorded\":\"the queue rows could not be counted: ${reason}\"}"
	fi
	printf '%s' "${rows}"
}

# Expose only the digest of the CRDT override. Without it the running replica uses its build's profile.
inspect_crdt_policy() {
	local pid digest
	pid="$(systemctl show --property MainPID --value "$1")" || return 1
	[[ "${pid}" =~ ^[0-9]+$ ]] || return 1
	if [[ "${pid}" == 0 ]]; then
		printf null
		return
	fi
	digest="$(LC_ALL=C awk -v RS='\0' '
		/^RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON=/ {
			sub(/^[^=]*=/, "")
			if (++found > 1 || !length) exit 1
			printf "%s", $0
		}
	' "${RALLAR_PROC_ROOT:-/proc}/${pid}/environ" | sha256sum)" || return 1
	if [[ "${digest}" == "$(printf '' | sha256sum)" ]]; then
		printf null
	else
		printf '"%s"' "${digest%% *}"
	fi
}

inspect_services() {
	local policy policy_digests='{}'
	local control_state postgres_state caddy_state headless_state
	local control_process headless_process services processes
	local api_replica_service api_replica_states='{}' api_replica_processes='{}' replica_state replica_process
	postgres_state="$(inspect_service_state postgresql.service)" || return 1
	caddy_state="$(inspect_service_state caddy.service)" || return 1
	control_state='not-local'
	headless_state='not-local'
	control_process='"not-local"'
	headless_process='"not-local"'
	if [[ "${RALLAR_CONTROLLER_ROLE}" == 'api' ]]; then
		for api_replica_service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
			replica_state="$(inspect_service_state "${api_replica_service}")" || return 1
			replica_process="$(inspect_service_process "${api_replica_service}")" || return 1
			policy="$(inspect_crdt_policy "${api_replica_service}")" || return 1
			policy_digests="$(jq -cn --argjson acc "${policy_digests}" --arg service "${api_replica_service}" \
				--argjson digest "${policy}" '$acc + {($service): $digest}')" || return 1
			api_replica_states="$(jq -cn --argjson acc "${api_replica_states}" --arg service "${api_replica_service}" \
				--arg state "${replica_state}" '$acc + {($service): $state}')" || return 1
			api_replica_processes="$(jq -cn --argjson acc "${api_replica_processes}" --arg service "${api_replica_service}" \
				--argjson process "${replica_process}" '$acc + {($service): $process}')" || return 1
		done
	fi
	if [[ "${RALLAR_CONTROLLER_ROLE}" == 'control' ]]; then
		control_state="$(inspect_service_state rallar-black-box-control.service)" || return 1
		headless_state="$(inspect_service_state rallar-black-box-headless-worker.service)" || return 1
		control_process="$(inspect_service_process rallar-black-box-control.service)" || return 1
		headless_process="$(inspect_service_process rallar-black-box-headless-worker.service)" || return 1
	fi
	services="$(jq -cn \
		--arg control "${control_state}" --arg postgres "${postgres_state}" --arg caddy "${caddy_state}" \
		--arg headless "${headless_state}" --argjson apiReplicas "${api_replica_states}" \
		'{control: $control, postgres: $postgres, caddy: $caddy, headless: $headless, apiReplicas: $apiReplicas}')" || return 1
	processes="$(jq -cn --argjson apiReplicas "${api_replica_processes}" --argjson control "${control_process}" \
		--argjson headless "${headless_process}" --argjson crdtPolicySha256 "${policy_digests}" \
		'{apiReplicas: $apiReplicas, control: $control, headless: $headless, crdtPolicySha256: $crdtPolicySha256}')" || return 1
	jq -cn --argjson services "${services}" --argjson processes "${processes}" '{services: $services, processes: $processes}'
}

inspect_activity() {
	local jobs rollout_activity recipe_activity
	jobs="$(systemctl list-jobs --no-legend --no-pager 2>/dev/null)" || {
		inspect_fail "system jobs"
		return 1
	}
	jobs="$(printf '%s\n' "${jobs}" | awk '$1 ~ /^[0-9]+$/ { n++ } END { print n+0 }')"
	rollout_activity=false
	recipe_activity=false
	if pgrep -f '[0]8-rollout-controller.sh|[0]2-deploy-controller.sh' >/dev/null 2>&1; then rollout_activity=true; else
		[[ "$?" == 1 ]] || {
			inspect_fail "rollout activity"
			return 1
		}
	fi
	if pgrep -f '[1]4-run-distributed-recipe.sh' >/dev/null 2>&1; then recipe_activity=true; else
		[[ "$?" == 1 ]] || {
			inspect_fail "recipe activity"
			return 1
		}
	fi
	jq -cn --argjson jobCount "${jobs}" --argjson rolloutProcessPresent "${rollout_activity}" \
		--argjson recipeProcessPresent "${recipe_activity}" \
		'{jobCount: $jobCount, activity: {rolloutProcessPresent: $rolloutProcessPresent, recipeProcessPresent: $recipeProcessPresent}}'
}

inspect_health() {
	local operator_settings="$1"
	local api_loopback control_loopback api_public control_public
	local api_base_url control_url control_host control_scheme
	case "${RALLAR_CONTROLLER_ROLE}" in
	control)
		api_loopback='not-local'
		control_loopback="$(inspect_health_code http://127.0.0.1:5180/health)" || return 1
		control_url="$(printf '%s' "${operator_settings}" | jq -r '.RALLAR_BLACK_BOX_CONTROL_URL.value // empty')" || return 1
		control_scheme=https
		if [[ "${control_url}" == ws://* ]]; then control_scheme=http; fi
		control_host="${control_url#*://}"
		control_host="${control_host%%/*}"
		control_public="$(inspect_health_code "${control_scheme}://${control_host}/health")" || return 1
		api_public='not-configured'
		;;
	*)
		# The api role probes every api-v1 replica loopback; the public URL is served by Caddy
		# round-robin across the same replicas. (The games role uses this branch once wired.)
		api_loopback=200
		for api_replica_port in "${RALLAR_API_REPLICA_PORTS[@]}"; do
			replica_loopback="$(inspect_health_code "http://127.0.0.1:${api_replica_port}/api/config")" || return 1
			if [[ "${replica_loopback}" != 200 ]]; then
				api_loopback="${replica_loopback}"
				break
			fi
		done
		api_base_url="$(printf '%s' "${operator_settings}" | jq -r '.RALLAR_API_BASE_URL.value')" || return 1
		api_public="$(inspect_health_code "${api_base_url%/}/api/config")" || return 1
		control_loopback='not-local'
		control_public='not-configured'
		;;
	esac
	jq -cn \
		--arg apiLoopback "${api_loopback}" --arg controlLoopback "${control_loopback}" \
		--arg apiPublic "${api_public}" --arg controlPublic "${control_public}" \
		'{apiLoopback: $apiLoopback, controlLoopback: $controlLoopback, apiPublic: $apiPublic, controlPublic: $controlPublic}'
}

inspect_hosted_controller() {
	local configuration operator_settings operator_settings_sha256 source_state readiness database queue_rows services activity health
	configuration="$(inspect_configuration)" || return 1
	operator_settings="$(inspect_operator_settings)" || return 1
	operator_settings_sha256="$(printf '%s' "${operator_settings}" | jq -cS 'with_entries(.value = .value.value)' | sha256sum)" || {
		inspect_fail 'public settings fingerprint'
		return 1
	}
	operator_settings_sha256="${operator_settings_sha256%% *}"
	[[ "${operator_settings_sha256}" =~ ^[0-9a-f]{64}$ ]] || {
		inspect_fail 'public settings fingerprint'
		return 1
	}
	source_state="$(inspect_source_state)" || return 1
	if [[ "${RALLAR_CONTROLLER_ROLE}" == 'control' ]]; then
		readiness="$(jq -ce '{deployedCommit, apiHealthStatus, controlHealthStatus, publicHealthStatus} |
			select(.deployedCommit | test("^[0-9a-f]{40}$")) |
			select(all(.apiHealthStatus, .controlHealthStatus, .publicHealthStatus; . == "passed" or . == "failed"))' \
			"${RALLAR_DEPLOYMENT_READINESS_PATH}" 2>/dev/null)" || {
				inspect_fail "readiness"
				return 1
			}
	else
		readiness='{"deployedCommit":null,"note":"deployment-readiness is a control-host marker"}'
	fi
	database="$(inspect_database)" || return 1
	queue_rows="$(inspect_queue_rows)"
	services="$(inspect_services)" || return 1
	activity="$(inspect_activity)" || return 1
	health="$(inspect_health "${operator_settings}")" || return 1
	jq -cn --argjson source "${source_state}" \
		--argjson configuration "${configuration}" --argjson operatorSettings "${operator_settings}" \
		--arg operatorSettingsSha256 "${operator_settings_sha256}" \
		--argjson readiness "${readiness}" --argjson database "${database}" --argjson queueRows "${queue_rows}" \
		--argjson services "${services}" --argjson activity "${activity}" --argjson health "${health}" \
		--argjson failureFence "$([[ -e "${RALLAR_API_STORE_FAILURE_FILE}" || -L "${RALLAR_API_STORE_FAILURE_FILE}" ]] && echo true || echo false)" \
		'$source + {configuration: $configuration, operatorSettings: $operatorSettings, operatorSettingsSha256: $operatorSettingsSha256, readiness: $readiness,
		database: $database, queueRows: $queueRows, failureFence: $failureFence, health: $health} + $services + $activity'
}

if [[ "${1:-}" == "--inspect" ]]; then
	if ! declare -F read_rallar_api_effective_env_value >/dev/null; then
		# Normal local invocation; the workflow streams this same reader before this script.
		SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]:-}")" && pwd)"
		source "${SCRIPT_DIR}/rallar-api-effective-env.sh"
	fi
	if ! declare -F read_rallar_public_spa_settings >/dev/null; then
		SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]:-}")" && pwd)"
		source "${SCRIPT_DIR}/rallar-public-spa-env.sh"
	fi
	inspect_hosted_controller
	exit
fi

echo "==> Service status"
for service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
	systemctl status "${service}" --no-pager || true
done
if [[ "${RALLAR_ROLE_HAS_POSTGRES}" == "1" ]]; then
	systemctl status postgresql.service --no-pager || true
fi
systemctl status caddy.service --no-pager || true

echo
echo "==> Configuration profile"
case "${RALLAR_CONTROLLER_ROLE}" in
api)
	api_profile=""
	if [[ -r "${RALLAR_API_ENV_FILE}" ]]; then
		api_profile="$(grep -E '^RALLAR_API_CONFIGURATION_PROFILE=' "${RALLAR_API_ENV_FILE}" | tail -n 1 | cut -d= -f2- || true)"
	fi
	if [[ -z "${api_profile}" ]]; then
		echo "RALLAR_API_CONFIGURATION_PROFILE not found in ${RALLAR_API_ENV_FILE}"
	elif [[ "${api_profile}" == "prod" ]]; then
		echo "RALLAR_API_CONFIGURATION_PROFILE=prod on this VM's Postgres; rollouts preserve the store."
	else
		echo "WARNING: RALLAR_API_CONFIGURATION_PROFILE=${api_profile}; the controller runs the prod profile on this VM's Postgres. Run 08-rollout-controller.sh to apply it."
	fi
	;;
games)
	for env_file in "${RALLAR_RELIC_ENV_FILE}" "${RALLAR_AR_EYE_ENV_FILE}"; do
		game_profile=""
		if [[ -r "${env_file}" ]]; then
			game_profile="$(grep -E '^RALLAR_API_CONFIGURATION_PROFILE=' "${env_file}" | tail -n 1 | cut -d= -f2- || true)"
		fi
		printf '%s: %s\n' "$(basename "${env_file}")" "${game_profile:-<missing>}"
	done
	;;
esac

if [[ "${RALLAR_ROLE_HAS_POSTGRES}" == "1" ]]; then
	for service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
		failure_file="$(rallar_role_service_failure_file "${service}" || true)"
		if [[ -n "${failure_file}" && -e "${failure_file}" ]]; then
			echo "ERROR: $(cat "${failure_file}")"
		fi
	done
fi

# Not there when the script is streamed over SSH stdin without its sibling scripts.
if [[ "${RALLAR_ROLE_HAS_POSTGRES}" == "1" && -r "${SCRIPT_DIR}/database-backup/configure-database-backup.sh" ]]; then
	source "${SCRIPT_DIR}/database-backup/configure-database-backup.sh"
	echo
	echo "==> Database backups"
	print_rallar_database_backup_status
fi
if [[ "${RALLAR_CONTROLLER_ROLE}" != control && -r "${SCRIPT_DIR}/rallar-replica-link.sh" ]]; then
	source "${SCRIPT_DIR}/rallar-replica-link.sh"
	echo
	echo "==> Replica link certificate"
	print_rallar_replica_link_certificate_status
fi

if [[ -r "${SCRIPT_DIR}/rallar-alerts.sh" ]]; then
	source "${SCRIPT_DIR}/rallar-alerts.sh"
	echo
	echo "==> Alerts"
	print_rallar_alerts_status
fi

echo
echo "==> Memory"
free -h

for service in "${RALLAR_ROLE_APP_SERVICES[@]}"; do
	echo
	echo "==> Recent ${service} logs"
	journalctl -u "${service}" -n 40 --no-pager || true
done
