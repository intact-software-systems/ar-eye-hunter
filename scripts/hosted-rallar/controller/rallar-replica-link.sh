#!/usr/bin/env bash

# The replica links of the API and game servers (live delivery, slice 3): the private certificate authority of this
# host, the one link certificate its processes share, and the six settings each unit gives its process.
# The authority's key never leaves the host and is never printed. Without a certificate a process that needs its links
# does not start. Only a rollout renews it, once less than a year is left, so a host may go without one for a year.

RALLAR_REPLICA_LINK_AUTHORITY_DIR="${RALLAR_REPLICA_LINK_AUTHORITY_DIR:-/etc/rallar/replica-link-ca}"
# Outside /etc/rallar, which only root can enter: the servers run as the rallar user and read these files.
RALLAR_REPLICA_LINK_DIR="${RALLAR_REPLICA_LINK_DIR:-/etc/rallar-replica-link}"
# The processes of one host reach each other over loopback, so their links bind only loopback.
RALLAR_REPLICA_LINK_HOSTNAME="127.0.0.1"
# A process listens for its links this many ports above its HTTP port.
RALLAR_REPLICA_LINK_PORT_OFFSET=100
RALLAR_REPLICA_LINK_AUTHORITY_DAYS=3650
RALLAR_REPLICA_LINK_CERTIFICATE_DAYS=730
RALLAR_REPLICA_LINK_RENEWAL_DAYS=365
RALLAR_REPLICA_LINK_WARNING_DAYS=180

# Prints the unit lines that give one server its replica link settings.
print_rallar_replica_link_environment() {
	local http_port="$1"
	local link_port=$((http_port + RALLAR_REPLICA_LINK_PORT_OFFSET))
	cat <<EOF_UNIT
Environment=RALLAR_REPLICA_LINK_LISTEN_HOSTNAME=${RALLAR_REPLICA_LINK_HOSTNAME}
Environment=RALLAR_REPLICA_LINK_LISTEN_PORT=${link_port}
Environment=RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS=wss://${RALLAR_REPLICA_LINK_HOSTNAME}:${link_port}
Environment=RALLAR_REPLICA_LINK_CERTIFICATE_PATH=${RALLAR_REPLICA_LINK_DIR}/link.crt
Environment=RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH=${RALLAR_REPLICA_LINK_DIR}/link.key
Environment=RALLAR_REPLICA_LINK_CA_PATH=${RALLAR_REPLICA_LINK_DIR}/ca.crt
EOF_UNIT
}

# Gives this host an authority and a link certificate that both last, and changes no file when they already do.
ensure_rallar_replica_link_certificates() (
	staging_dir="$(create_rallar_replica_link_staging_dir)" || exit 1
	trap 'rm -rf -- "${staging_dir}"' EXIT
	prepare_rallar_replica_link_certificates "${staging_dir}" || exit 1
	install_rallar_replica_link_certificates "${staging_dir}"
)

# Makes the live folders where they are missing, and prints a new folder to prepare their files in. It is inside the
# live folder: the servers' user can enter it there, and a rename puts the prepared files in place.
create_rallar_replica_link_staging_dir() {
	local staging_dir
	install -d -m 0700 -o root -g root "${RALLAR_REPLICA_LINK_AUTHORITY_DIR}" || return 1
	install -d -m 0750 -o root -g rallar "${RALLAR_REPLICA_LINK_DIR}" || return 1
	# A killed run leaves its folder, which holds copies of the keys. No other run uses one: the callers hold the
	# controller lock.
	rm -rf -- "${RALLAR_REPLICA_LINK_DIR:?}"/new.?????? || return 1
	staging_dir="$(mktemp -d "${RALLAR_REPLICA_LINK_DIR}/new.XXXXXX")" || return 1
	install -d -m 0750 -o root -g rallar "${staging_dir}" || return 1
	printf '%s' "${staging_dir}"
}

# Fills the folders authority and link of the staging folder: with the live files while they last, or with new ones.
# New ones pass the same check as the live ones before they count, since a step that made them can fail unnoticed:
# `openssl ca` of OpenSSL 3.0 ends well without a certificate when request and key do not match, and an extension
# file that could not be written is empty.
prepare_rallar_replica_link_certificates() {
	local authority_dir="$1/authority" link_dir="$1/link"
	local live_authority_dir="${RALLAR_REPLICA_LINK_AUTHORITY_DIR}" live_link_dir="${RALLAR_REPLICA_LINK_DIR}"
	install -d -m 0700 -o root -g root "${authority_dir}" || return 1
	install -d -m 0750 -o root -g rallar "${link_dir}" || return 1

	if is_rallar_replica_link_authority_usable "${live_authority_dir}"; then
		cp -p "${live_authority_dir}/ca.key" "${live_authority_dir}/ca.crt" "${authority_dir}/" || return 1
		echo "Replica link authority kept: $(read_rallar_certificate_expiry "${authority_dir}/ca.crt")."
	else
		create_rallar_replica_link_authority "${authority_dir}" &&
			is_rallar_replica_link_authority_usable "${authority_dir}" || {
				echo "The new replica link authority cannot be used; the live files stay as they are." >&2
				return 1
			}
		echo "Replica link authority created: $(read_rallar_certificate_expiry "${authority_dir}/ca.crt")."
	fi
	if is_rallar_replica_link_certificate_usable "${authority_dir}" "${live_link_dir}"; then
		cp -p "${live_link_dir}/ca.crt" "${live_link_dir}/link.key" "${live_link_dir}/link.crt" "${link_dir}/" || return 1
		echo "Replica link certificate kept: $(read_rallar_certificate_expiry "${link_dir}/link.crt")."
	else
		issue_rallar_replica_link_certificate "${authority_dir}" "${link_dir}" &&
			is_rallar_replica_link_certificate_usable "${authority_dir}" "${link_dir}" || {
				echo "The new replica link certificate cannot be used; the live files stay as they are." >&2
				return 1
			}
		echo "Replica link certificate issued: $(read_rallar_certificate_expiry "${link_dir}/link.crt")."
	fi
}

# Puts the prepared files in place by renames only, so a full disk cannot damage the pair the servers use. A run that
# ends between two renames leaves files that do not match, which the next run replaces.
install_rallar_replica_link_certificates() {
	mv -f "$1/authority/ca.key" "$1/authority/ca.crt" "${RALLAR_REPLICA_LINK_AUTHORITY_DIR}/" &&
		mv -f "$1/link/ca.crt" "$1/link/link.key" "$1/link/link.crt" "${RALLAR_REPLICA_LINK_DIR}/"
}

read_rallar_certificate_expiry() {
	local expiry
	expiry="$(openssl x509 -in "$1" -noout -enddate)" || return 1
	printf 'valid until %s' "${expiry#notAfter=}"
}

# Whether a certificate stays valid for at least a number of days from now.
is_rallar_certificate_valid_for_days() {
	openssl x509 -in "$1" -noout -checkend "$(($2 * 86400))" >/dev/null 2>&1
}

is_rallar_key_of_certificate() {
	local key_path="$1" certificate_path="$2" key_public certificate_public
	key_public="$(openssl pkey -in "${key_path}" -pubout 2>/dev/null)" || return 1
	certificate_public="$(openssl x509 -in "${certificate_path}" -noout -pubkey 2>/dev/null)" || return 1
	[[ "${key_public}" == "${certificate_public}" ]]
}

# An authority must be one that may issue certificates, and outlive the certificate it would issue today.
is_rallar_replica_link_authority_usable() {
	local authority_dir="$1"
	is_rallar_certificate_valid_for_days "${authority_dir}/ca.crt" "${RALLAR_REPLICA_LINK_CERTIFICATE_DAYS}" &&
		[[ "$(openssl x509 -in "${authority_dir}/ca.crt" -noout -ext basicConstraints 2>/dev/null)" == *CA:TRUE* ]] &&
		is_rallar_key_of_certificate "${authority_dir}/ca.key" "${authority_dir}/ca.crt"
}

is_rallar_replica_link_certificate_usable() {
	local authority_dir="$1" link_dir="$2"
	is_rallar_certificate_valid_for_days "${link_dir}/link.crt" "${RALLAR_REPLICA_LINK_RENEWAL_DAYS}" &&
		is_rallar_key_of_certificate "${link_dir}/link.key" "${link_dir}/link.crt" &&
		cmp -s "${authority_dir}/ca.crt" "${link_dir}/ca.crt" &&
		openssl verify -CAfile "${authority_dir}/ca.crt" -verify_ip "${RALLAR_REPLICA_LINK_HOSTNAME}" \
			"${link_dir}/link.crt" >/dev/null 2>&1
}

create_rallar_replica_link_authority() (
	umask 077
	authority_dir="$1"
	cat >"${authority_dir}/authority.ext" <<'EOF_CONFIG'
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign
subjectKeyIdentifier = hash
EOF_CONFIG
	run_rallar_openssl_quietly req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
		-subj '/CN=Rallar replica link authority' -keyout "${authority_dir}/ca.key" -out "${authority_dir}/ca.csr" || exit 1
	sign_rallar_replica_link_request "${authority_dir}" "${authority_dir}/ca.csr" "${authority_dir}/ca.crt" \
		-selfsign -extfile "${authority_dir}/authority.ext" -days "${RALLAR_REPLICA_LINK_AUTHORITY_DAYS}"
)

# Leaves the key and the certificate, link.key and link.crt, beside the authority's.
create_rallar_replica_link_certificate() (
	umask 077
	authority_dir="$1"
	cat >"${authority_dir}/link.ext" <<EOF_CONFIG
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = serverAuth,clientAuth
subjectAltName = IP:${RALLAR_REPLICA_LINK_HOSTNAME}
EOF_CONFIG
	run_rallar_openssl_quietly req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
		-subj '/CN=Rallar replica link' -keyout "${authority_dir}/link.key" -out "${authority_dir}/link.csr" || exit 1
	sign_rallar_replica_link_request "${authority_dir}" "${authority_dir}/link.csr" "${authority_dir}/link.crt" \
		-cert "${authority_dir}/ca.crt" -extfile "${authority_dir}/link.ext" -days "${RALLAR_REPLICA_LINK_CERTIFICATE_DAYS}"
)

# Signs with the authority's key. Every certificate of the links starts a day before it is made: a server refuses one
# that has not started by its own clock, which can be behind the clock that made it. The days count from now.
# `openssl ca` is the only command of OpenSSL before 3.4 that takes a start; its database is of no use here.
sign_rallar_replica_link_request() {
	local authority_dir="$1" request="$2" certificate="$3" start
	shift 3
	start="$(print_rallar_replica_link_start)" || return 1
	: >"${authority_dir}/issued.txt" || return 1
	openssl rand -hex 16 >"${authority_dir}/serial.txt" || return 1
	cat >"${authority_dir}/issue.cnf" <<EOF_CONFIG || return 1
[ca]
default_ca = issue
[issue]
database = ${authority_dir}/issued.txt
serial = ${authority_dir}/serial.txt
new_certs_dir = ${authority_dir}
default_md = sha256
policy = any_name
[any_name]
commonName = supplied
EOF_CONFIG
	run_rallar_openssl_quietly ca -batch -notext -config "${authority_dir}/issue.cnf" \
		-keyfile "${authority_dir}/ca.key" -in "${request}" -out "${certificate}" -startdate "${start}" "$@"
}

# The second form is for macOS, where developers make certificates for local servers.
print_rallar_replica_link_start() {
	date -u -d '1 day ago' +%Y%m%d%H%M%SZ 2>/dev/null || date -u -v-1d +%Y%m%d%H%M%SZ
}

issue_rallar_replica_link_certificate() {
	local authority_dir="$1" link_dir="$2"
	create_rallar_replica_link_certificate "${authority_dir}" || return 1
	install -m 0644 -o root -g root "${authority_dir}/ca.crt" "${link_dir}/ca.crt" &&
		install -m 0640 -o root -g rallar "${authority_dir}/link.key" "${link_dir}/link.key" &&
		install -m 0644 -o root -g root "${authority_dir}/link.crt" "${link_dir}/link.crt"
}

# openssl reports progress on stderr also when it succeeds; only a failure's text is of use.
run_rallar_openssl_quietly() {
	local output
	output="$(openssl "$@" 2>&1)" || {
		printf 'openssl %s failed: %s\n' "$1" "${output}" >&2
		return 1
	}
}

# One line for the status output: when the certificate ends, and a warning when no rollout renewed it in time.
print_rallar_replica_link_certificate_status() {
	local certificate="${RALLAR_REPLICA_LINK_DIR}/link.crt"
	if [[ -d "${RALLAR_REPLICA_LINK_DIR}" && ! -x "${RALLAR_REPLICA_LINK_DIR}" ]]; then
		echo "Replica link certificate: run this as root to read ${certificate}."
	elif [[ ! -e "${certificate}" ]]; then
		echo "WARNING: no replica link certificate at ${certificate}; 08-rollout-controller.sh issues it."
	elif ! read_rallar_certificate_expiry "${certificate}" >/dev/null 2>&1; then
		echo "WARNING: the replica link certificate at ${certificate} is damaged; run 08-rollout-controller.sh, which replaces it."
	elif ! is_rallar_certificate_valid_for_days "${certificate}" "${RALLAR_REPLICA_LINK_WARNING_DAYS}"; then
		echo "WARNING: the replica link certificate is $(read_rallar_certificate_expiry "${certificate}"); run 08-rollout-controller.sh, which renews it. A server cannot start with an expired one."
	else
		echo "Replica link certificate: $(read_rallar_certificate_expiry "${certificate}")."
	fi
}
