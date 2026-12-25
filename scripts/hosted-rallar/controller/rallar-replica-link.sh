#!/usr/bin/env bash

# The replica links of the API and game servers (live delivery, slice 3): the private certificate authority of this
# host, the one link certificate its processes share, and the six settings each unit gives its process.
# The authority's key never leaves the host and is never printed. Without a certificate a process that needs its links
# does not start, so a certificate is renewed by any rollout in the second half of its life, not close to its end.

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
ensure_rallar_replica_link_certificates() {
	local authority_dir="${RALLAR_REPLICA_LINK_AUTHORITY_DIR}" link_dir="${RALLAR_REPLICA_LINK_DIR}"
	install -d -m 0700 -o root -g root "${authority_dir}" || return 1
	install -d -m 0750 -o root -g rallar "${link_dir}" || return 1

	if is_rallar_replica_link_authority_usable "${authority_dir}"; then
		echo "Replica link authority kept: $(read_rallar_certificate_expiry "${authority_dir}/ca.crt")."
	else
		create_rallar_replica_link_authority "${authority_dir}" || return 1
		echo "Replica link authority created: $(read_rallar_certificate_expiry "${authority_dir}/ca.crt")."
	fi
	if is_rallar_replica_link_certificate_usable "${authority_dir}" "${link_dir}"; then
		echo "Replica link certificate kept: $(read_rallar_certificate_expiry "${link_dir}/link.crt")."
	else
		issue_rallar_replica_link_certificate "${authority_dir}" "${link_dir}" || return 1
		echo "Replica link certificate issued: $(read_rallar_certificate_expiry "${link_dir}/link.crt")."
	fi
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

# An authority must outlive the certificate it would issue today.
is_rallar_replica_link_authority_usable() {
	local authority_dir="$1"
	is_rallar_certificate_valid_for_days "${authority_dir}/ca.crt" "${RALLAR_REPLICA_LINK_CERTIFICATE_DAYS}" &&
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
	work_dir="$(mktemp -d "${authority_dir}/new.XXXXXX")" || exit 1
	trap 'rm -rf -- "${work_dir}"' EXIT
	cat >"${work_dir}/ca.cnf" <<'EOF_CONFIG'
[req]
prompt = no
distinguished_name = name
x509_extensions = authority
[name]
CN = Rallar replica link authority
[authority]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign
subjectKeyIdentifier = hash
EOF_CONFIG
	run_rallar_openssl_quietly req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
		-config "${work_dir}/ca.cnf" -days "${RALLAR_REPLICA_LINK_AUTHORITY_DAYS}" \
		-keyout "${work_dir}/ca.key" -out "${work_dir}/ca.crt" || exit 1
	# The certificate moves last: a run that ends between the two leaves a pair that does not match, which the next replaces.
	mv -f "${work_dir}/ca.key" "${authority_dir}/ca.key" &&
		mv -f "${work_dir}/ca.crt" "${authority_dir}/ca.crt"
)

issue_rallar_replica_link_certificate() (
	umask 077
	authority_dir="$1" link_dir="$2"
	work_dir="$(mktemp -d "${authority_dir}/new.XXXXXX")" || exit 1
	trap 'rm -rf -- "${work_dir}"' EXIT
	cat >"${work_dir}/link.ext" <<EOF_CONFIG
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = serverAuth,clientAuth
subjectAltName = IP:${RALLAR_REPLICA_LINK_HOSTNAME}
EOF_CONFIG
	run_rallar_openssl_quietly req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
		-subj '/CN=Rallar replica link' -keyout "${work_dir}/link.key" -out "${work_dir}/link.csr" || exit 1
	run_rallar_openssl_quietly x509 -req -in "${work_dir}/link.csr" -CA "${authority_dir}/ca.crt" \
		-CAkey "${authority_dir}/ca.key" -set_serial "0x$(openssl rand -hex 16)" \
		-days "${RALLAR_REPLICA_LINK_CERTIFICATE_DAYS}" -extfile "${work_dir}/link.ext" -out "${work_dir}/link.crt" || exit 1
	install -m 0644 -o root -g root "${authority_dir}/ca.crt" "${link_dir}/ca.crt" &&
		install -m 0640 -o root -g rallar "${work_dir}/link.key" "${link_dir}/link.key" &&
		install -m 0644 -o root -g root "${work_dir}/link.crt" "${link_dir}/link.crt"
)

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
	if [[ ! -r "${certificate}" ]]; then
		echo "WARNING: no replica link certificate at ${certificate}; 08-rollout-controller.sh issues it."
	elif ! is_rallar_certificate_valid_for_days "${certificate}" "${RALLAR_REPLICA_LINK_WARNING_DAYS}"; then
		echo "WARNING: the replica link certificate is $(read_rallar_certificate_expiry "${certificate}"); run 08-rollout-controller.sh, which renews it. A server cannot start with an expired one."
	else
		echo "Replica link certificate: $(read_rallar_certificate_expiry "${certificate}")."
	fi
}
