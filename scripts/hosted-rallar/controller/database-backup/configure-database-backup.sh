#!/usr/bin/env bash

# Copies this server's PostgreSQL continuously to S3-compatible storage with pgBackRest: every change within about a
# minute, a full backup each day, 14 days back, encrypted before it leaves the server. docs/database-backup-runbook.md
# says how to set it up and how to restore. The settings file is the switch: without it nothing is installed and nothing
# is copied, and the status file says `not-configured`.

RALLAR_DATABASE_BACKUP_SOURCE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "${RALLAR_DATABASE_BACKUP_SOURCE_DIR}/../rallar-apt-sources.sh"
source "${RALLAR_DATABASE_BACKUP_SOURCE_DIR}/../rallar-api-effective-env.sh"

RALLAR_DATABASE_BACKUP_ENV_FILE="${RALLAR_DATABASE_BACKUP_ENV_FILE:-/etc/rallar/database-backup.env}"
RALLAR_DATABASE_BACKUP_STATE_DIR="${RALLAR_DATABASE_BACKUP_STATE_DIR:-/var/lib/rallar-database-backup}"
RALLAR_DATABASE_BACKUP_POSTGRES_DIR="${RALLAR_DATABASE_BACKUP_POSTGRES_DIR:-/etc/postgresql}"
# The units and PostgreSQL's restore command run copies, because the folder a rollout's scripts are copied to and the folder of a build both go away.
RALLAR_DATABASE_BACKUP_INSTALL_DIR=/usr/local/lib/rallar-database-backup
RALLAR_DATABASE_BACKUP_TIMERS=(rallar-database-backup-status.timer rallar-database-backup.timer)

# Older releases do not notice when the random generator fails while they make an encryption key:
# https://pgbackrest.org/news.html, 2026-10-04. Ubuntu 24.04's own package is older.
RALLAR_PGBACKREST_MIN_VERSION=2.59.3
RALLAR_DATABASE_BACKUP_RETENTION_DAYS=14
# PostgreSQL hands over a WAL file at least this often when anything was written, so this is most of what a lost server loses.
RALLAR_DATABASE_BACKUP_WAL_SECONDS=60
# WAL files that wait for unreachable storage may take this share of the disk; then the oldest are dropped.
RALLAR_DATABASE_BACKUP_WAITING_WAL_DISK_PERCENT=10
# The status is written each minute and its job may take five.
RALLAR_DATABASE_BACKUP_STATUS_OUTDATED_SECONDS=300

is_rallar_database_backup_configured() {
	[[ -e "${RALLAR_DATABASE_BACKUP_ENV_FILE}" || -L "${RALLAR_DATABASE_BACKUP_ENV_FILE}" ]]
}

# Sets the RALLAR_BACKUP_* settings from the settings file.
read_rallar_database_backup_settings() {
	local key value
	for key in RALLAR_BACKUP_S3_ENDPOINT RALLAR_BACKUP_S3_REGION RALLAR_BACKUP_S3_BUCKET \
		RALLAR_BACKUP_S3_ACCESS_KEY RALLAR_BACKUP_S3_SECRET_KEY RALLAR_BACKUP_ENCRYPTION_KEY; do
		if ! value="$(read_rallar_api_file_value "${RALLAR_DATABASE_BACKUP_ENV_FILE}" "${key}")" || [[ -z "${value}" ]]; then
			echo "The database backup settings need ${key}." >&2
			return 1
		fi
		printf -v "${key}" '%s' "${value}"
	done
	if [[ ! "${RALLAR_BACKUP_S3_ENDPOINT}" =~ ^[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then
		echo "RALLAR_BACKUP_S3_ENDPOINT must be a host name without https://." >&2
		return 1
	fi
	if ((${#RALLAR_BACKUP_ENCRYPTION_KEY} < 32)); then
		echo "RALLAR_BACKUP_ENCRYPTION_KEY must contain at least 32 characters." >&2
		return 1
	fi
}

# Makes the text of the GitHub secret the settings file, once all of it was read. Without the secret the file stays as it
# is. Another bucket is fine, because the backup job starts a new set of backups there. Another encryption key is not:
# with it this server can neither read nor continue the backups it has.
write_rallar_database_backup_settings() {
	local settings="$1" incomplete
	[[ -n "${settings}" ]] || return 0
	incomplete="$(mktemp "${RALLAR_DATABASE_BACKUP_ENV_FILE}.XXXXXX")" || return 1
	# A phone can leave spaces and carriage returns around a line.
	sed 's/^[[:space:]]*//; s/[[:space:]]*$//' <<<"${settings}" >"${incomplete}"
	if ! validate_rallar_new_database_backup_settings "${incomplete}"; then
		rm -f -- "${incomplete}"
		echo "Correct the GitHub secret RALLAR_DATABASE_BACKUP_SETTINGS. The settings on this server were not changed." >&2
		return 1
	fi
	mv -f -- "${incomplete}" "${RALLAR_DATABASE_BACKUP_ENV_FILE}"
}

validate_rallar_new_database_backup_settings() {
	local current_file="${RALLAR_DATABASE_BACKUP_ENV_FILE}" current_key status=0
	local RALLAR_DATABASE_BACKUP_ENV_FILE="$1"
	read_rallar_database_backup_settings || return 1
	[[ -e "${current_file}" ]] || return 0
	current_key="$(read_rallar_api_file_value "${current_file}" RALLAR_BACKUP_ENCRYPTION_KEY)" || status=$?
	((status != 3)) || return 0
	((status == 0)) || return 1
	if [[ "${current_key}" != "${RALLAR_BACKUP_ENCRYPTION_KEY}" ]]; then
		echo "The secret has another encryption key than this server, and the backups so far can be read with their own key alone." >&2
		return 1
	fi
}

is_rallar_pgbackrest_current() {
	local version
	version="$(pgbackrest version 2>/dev/null)" || return 1
	printf '%s\n' "${RALLAR_PGBACKREST_MIN_VERSION}" "${version#pgBackRest }" | sort --version-sort --check=quiet
}

# Everything but pgbackrest itself keeps coming from Ubuntu: the preferences below shut out the other packages of the
# PostgreSQL project's archive. Its signing key is part of Ubuntu's postgresql-common.
install_rallar_pgbackrest() {
	is_rallar_pgbackrest_current && return 0
	echo "==> Installing pgBackRest from the PostgreSQL package archive"
	local apt_dir
	apt_dir="$(mktemp -d "${TMPDIR:-/tmp}/rallar-apt-pgbackrest.XXXXXX")" || return 1
	write_rallar_apt_profile ubuntu "${apt_dir}/apt.conf" || return 1
	printf 'deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt %s-pgdg main\n' \
		"$(. /etc/os-release && printf '%s' "${VERSION_CODENAME}")" >"${apt_dir}/apt.conf.d/pgdg.list"
	printf 'Package: *\nPin: origin apt.postgresql.org\nPin-Priority: -1\n\nPackage: pgbackrest\nPin: origin apt.postgresql.org\nPin-Priority: 600\n' \
		>"${apt_dir}/preferences"
	printf 'Dir::Etc::preferences "%s/preferences";\n' "${apt_dir}" >>"${apt_dir}/apt.conf"
	chmod -R a+rX "${apt_dir}"
	env DEBIAN_FRONTEND=noninteractive APT_CONFIG="${apt_dir}/apt.conf" apt update || return 1
	env DEBIAN_FRONTEND=noninteractive APT_CONFIG="${apt_dir}/apt.conf" apt install -y --no-install-recommends pgbackrest || return 1
	rm -rf -- "${apt_dir}"
	if ! is_rallar_pgbackrest_current; then
		echo "pgBackRest ${RALLAR_PGBACKREST_MIN_VERSION} or later is required." >&2
		return 1
	fi
}

# Prints the version and the name of the one PostgreSQL cluster of this server as a path, such as `16/main`.
read_rallar_postgres_cluster() {
	local clusters
	clusters="$(pg_lsclusters --no-header | awk '{ print $1 "/" $2 }')" || return 1
	if [[ ! "${clusters}" =~ ^[0-9]+/[A-Za-z0-9_-]+$ ]]; then
		echo "Expected exactly one PostgreSQL cluster on this server." >&2
		return 1
	fi
	printf '%s' "${clusters}"
}

read_rallar_postgres_data_dir() {
	local cluster
	cluster="$(read_rallar_postgres_cluster)" || return 1
	printf '/var/lib/postgresql/%s' "${cluster}"
}

read_rallar_postgres_service() {
	local cluster
	cluster="$(read_rallar_postgres_cluster)" || return 1
	printf 'postgresql@%s.service' "${cluster/\//-}"
}

rallar_database_backup_stanza() {
	printf 'rallar-%s' "${RALLAR_CONTROLLER_ROLE}"
}

compute_rallar_waiting_wal_limit_bytes() {
	local disk_bytes
	disk_bytes="$(df --output=size --block-size=1 -- "$1" | tail -n 1)" || return 1
	printf '%s' "$((disk_bytes * RALLAR_DATABASE_BACKUP_WAITING_WAL_DISK_PERCENT / 100))"
}

# Each role has a folder of its own in the bucket, encrypted with that server's key.
write_rallar_pgbackrest_configuration() {
	local configuration_file="${1:-/etc/pgbackrest/pgbackrest.conf}" data_dir stanza waiting_wal_limit_bytes
	data_dir="$(read_rallar_postgres_data_dir)" || return 1
	waiting_wal_limit_bytes="$(compute_rallar_waiting_wal_limit_bytes "${data_dir}")" || return 1
	stanza="$(rallar_database_backup_stanza)"
	install -d -m 0755 /etc/pgbackrest || return 1
	install -d -m 0750 -o postgres -g postgres /var/spool/pgbackrest || return 1
	install -m 0640 -o root -g postgres /dev/stdin "${configuration_file}" <<EOF_CONFIGURATION
[global]
repo1-type=s3
repo1-path=/${stanza}
repo1-s3-endpoint=${RALLAR_BACKUP_S3_ENDPOINT}
repo1-s3-region=${RALLAR_BACKUP_S3_REGION}
repo1-s3-bucket=${RALLAR_BACKUP_S3_BUCKET}
repo1-s3-uri-style=path
repo1-s3-key=${RALLAR_BACKUP_S3_ACCESS_KEY}
repo1-s3-key-secret=${RALLAR_BACKUP_S3_SECRET_KEY}
repo1-cipher-type=aes-256-cbc
repo1-cipher-pass=${RALLAR_BACKUP_ENCRYPTION_KEY}
repo1-bundle=y
repo1-retention-full-type=time
repo1-retention-full=${RALLAR_DATABASE_BACKUP_RETENTION_DAYS}
archive-push-queue-max=${waiting_wal_limit_bytes}
compress-type=zst
start-fast=y
io-timeout=20
log-level-console=warn
log-level-file=off

[global:archive-get]
archive-async=y
process-max=4

[${stanza}]
pg1-path=${data_dir}
EOF_CONFIGURATION
}

install_rallar_database_backup_scripts() {
	install -d -m 0755 "${RALLAR_DATABASE_BACKUP_INSTALL_DIR}" || return 1
	install -m 0755 "${RALLAR_DATABASE_BACKUP_SOURCE_DIR}"/{read-backup-storage,record-database-backup-status,restore-wal-file,take-database-backup-when-due}.sh \
		"${RALLAR_DATABASE_BACKUP_INSTALL_DIR}/"
}

write_rallar_database_backup_units() {
	local unit_dir="${RALLAR_SYSTEMD_UNIT_DIR:-/etc/systemd/system}" stanza
	stanza="$(rallar_database_backup_stanza)"
	install_rallar_database_backup_scripts || return 1
	cat >"${unit_dir}/rallar-database-backup-status.service" <<EOF_UNIT
[Unit]
Description=Record the state of the database backups

[Service]
Type=oneshot
User=postgres
StateDirectory=rallar-database-backup
TimeoutStartSec=300
ExecStart=${RALLAR_DATABASE_BACKUP_INSTALL_DIR}/record-database-backup-status.sh ${stanza}
EOF_UNIT
	cat >"${unit_dir}/rallar-database-backup-status.timer" <<EOF_UNIT
[Unit]
Description=Record the state of the database backups each minute

[Timer]
OnCalendar=minutely
AccuracySec=1s

[Install]
WantedBy=timers.target
EOF_UNIT
	cat >"${unit_dir}/rallar-database-backup.service" <<EOF_UNIT
[Unit]
Description=Take a database backup when one is due

[Service]
Type=oneshot
User=postgres
StateDirectory=rallar-database-backup
TimeoutStartSec=infinity
Nice=19
IOSchedulingClass=idle
ExecStart=${RALLAR_DATABASE_BACKUP_INSTALL_DIR}/take-database-backup-when-due.sh ${stanza}
EOF_UNIT
	cat >"${unit_dir}/rallar-database-backup.timer" <<EOF_UNIT
[Unit]
Description=Take a database backup when one is due

[Timer]
OnActiveSec=5s
OnCalendar=*:0/15

[Install]
WantedBy=timers.target
EOF_UNIT
}

write_rallar_postgres_archiving_settings() {
	local cluster
	cluster="$(read_rallar_postgres_cluster)" || return 1
	install -m 0644 /dev/stdin "${RALLAR_DATABASE_BACKUP_POSTGRES_DIR}/${cluster}/conf.d/rallar-database-backup.conf" <<EOF_SETTINGS
archive_mode = on
archive_command = 'pgbackrest --stanza=$(rallar_database_backup_stanza) archive-push %p'
archive_timeout = ${RALLAR_DATABASE_BACKUP_WAL_SECONDS}
EOF_SETTINGS
}

remove_rallar_postgres_archiving_settings() {
	rm -f -- "${RALLAR_DATABASE_BACKUP_POSTGRES_DIR}"/*/*/conf.d/rallar-database-backup.conf
}

read_rallar_postgres_archive_mode() {
	(cd / && runuser -u postgres -- psql --no-psqlrc -Atqc 'SHOW archive_mode')
}

# Lets PostgreSQL take up the written or removed settings. It restarts only when WAL archiving goes on or off, so its
# clients must be stopped by then.
apply_rallar_postgres_archiving_settings() {
	local wanted="$1" service running
	service="$(read_rallar_postgres_service)" || return 1
	running="$(read_rallar_postgres_archive_mode)" || running=unknown
	if [[ "${running}" == "${wanted}" ]]; then
		systemctl reload "${service}"
		return
	fi
	echo "==> Restarting PostgreSQL to turn WAL archiving ${wanted}"
	if ! systemctl restart "${service}"; then
		remove_rallar_postgres_archiving_settings
		systemctl restart "${service}" || true
		echo "PostgreSQL did not start with WAL archiving ${wanted}." >&2
		return 1
	fi
	running="$(read_rallar_postgres_archive_mode)" || running=unknown
	if [[ "${running}" != "${wanted}" ]]; then
		echo "PostgreSQL still answers that WAL archiving is ${running}, not ${wanted}: another of its settings overrides it." >&2
		return 1
	fi
}

# A drill turns copying off in the database's own configuration, which goes before every file in conf.d.
is_rallar_drill_database() {
	grep -qs '^archive_mode = .*off' "$(read_rallar_postgres_data_dir)/postgresql.auto.conf"
}

# What can be refused is refused here, while the servers still run. The storage is not asked: an unreachable storage
# must not hold up a rollout, and the status reports it within a minute.
prepare_rallar_database_backup() {
	local settings_files=("${RALLAR_DATABASE_BACKUP_POSTGRES_DIR}"/*/*/conf.d/rallar-database-backup.conf)
	if ! is_rallar_database_backup_configured; then
		[[ ! -e "${settings_files[0]}" ]] || read_rallar_postgres_cluster >/dev/null
		return
	fi
	read_rallar_postgres_cluster >/dev/null || return 1
	if is_rallar_drill_database; then
		echo "This database was restored with --drill, so it is never copied. A server that goes live needs a restore without --drill." >&2
		echo "To practise the deploy, remove ${RALLAR_DATABASE_BACKUP_ENV_FILE} from this machine first." >&2
		return 1
	fi
	read_rallar_database_backup_settings || return 1
	install_rallar_pgbackrest
}

# Runs while the servers that use the database are stopped.
apply_rallar_database_backup() {
	if ! is_rallar_database_backup_configured; then
		remove_rallar_database_backup
		return
	fi
	read_rallar_database_backup_settings || return 1
	write_rallar_pgbackrest_configuration || return 1
	write_rallar_database_backup_units || return 1
	systemctl daemon-reload || return 1
	write_rallar_postgres_archiving_settings || return 1
	apply_rallar_postgres_archiving_settings on || return 1
	systemctl enable --now "${RALLAR_DATABASE_BACKUP_TIMERS[@]}"
}

# Without its settings an earlier setup would keep PostgreSQL's WAL files for ever. The backups in the storage stay.
remove_rallar_database_backup() {
	local settings_files=("${RALLAR_DATABASE_BACKUP_POSTGRES_DIR}"/*/*/conf.d/rallar-database-backup.conf)
	if [[ -e "${settings_files[0]}" ]]; then
		systemctl disable --now "${RALLAR_DATABASE_BACKUP_TIMERS[@]}" || return 1
		remove_rallar_postgres_archiving_settings || return 1
		apply_rallar_postgres_archiving_settings off || return 1
		rm -f -- /etc/pgbackrest/pgbackrest.conf
	fi
	install -d -m 0755 "${RALLAR_DATABASE_BACKUP_STATE_DIR}" || return 1
	printf '{"schemaVersion":1,"state":"not-configured","problems":[],"checkedAt":"%s","newestBackup":null,"newestArchivedWal":null,"waitingWal":null,"damagedWal":[],"newestVerification":null}\n' \
		"$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"${RALLAR_DATABASE_BACKUP_STATE_DIR}/status.json"
}

print_rallar_database_backup_status() {
	local status_file="${RALLAR_DATABASE_BACKUP_STATE_DIR}/status.json"
	if [[ ! -r "${status_file}" ]]; then
		echo "Database backups are not configured: a lost server loses its database."
		return 0
	fi
	jq -r --argjson outdatedSeconds "${RALLAR_DATABASE_BACKUP_STATUS_OUTDATED_SECONDS}" 'if .state == "not-configured" then
		"Database backups are not configured: a lost server loses its database."
		else ((now - (.checkedAt | fromdate)) as $age | if $age > $outdatedSeconds then
				"OUT OF DATE: the minute job stopped \($age / 60 | floor) minutes ago (systemctl status rallar-database-backup-status). Last known:"
			else empty end),
			"\(.state)\(if .problems == [] then "" else ": " + (.problems | join(", ")) end), checked \(.checkedAt)",
			"newest backup:   \(.newestBackup.completedAt // "none")",
			"newest WAL file: \(.newestArchivedWal.archivedAt // "none")" end' "${status_file}"
}
