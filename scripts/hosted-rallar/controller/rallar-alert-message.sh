#!/usr/bin/env bash
set -Eeuo pipefail

# The messages about this host. Monit starts it: `fault` in each round in which a check is a fault, `deliver` in every
# round and `heartbeat` once a minute. Installed by rallar-alerts.sh beside the settings it reads.
#
# <state>/open/<check>   a fault that was told: since when, and as its file time when it was last seen
# <state>/outbox/<file>  a message that is not delivered yet

source "$(dirname -- "${BASH_SOURCE[0]}")/settings.sh"

# Monit starts a delivery in the round in which it records faults, so faults of one moment may still be on their way.
GATHER_SECONDS=3
# After this time without delivery, the outside check is told, which has a way of its own to the maintainer.
UNDELIVERED_SECONDS=300

# What is wrong, and what players notice.
print_alert_texts() {
	case "$1" in
	api-server-*) printf '%s\n' "API server ${1#api-server-} does not answer" 'The other API servers serve them. With none left, nobody can play.' ;;
	game-server-relic) printf '%s\n' 'The Relic Hunters server does not answer' 'Relic Hunters cannot be played. Other games are not affected.' ;;
	game-server-ar-eye) printf '%s\n' 'The AR Eye Hunter server does not answer' 'AR Eye Hunter cannot be played. Other games are not affected.' ;;
	control-server) printf '%s\n' 'The control server does not answer' 'Players notice nothing. Test runs do not work.' ;;
	postgres) printf '%s\n' 'PostgreSQL does not answer' 'Nobody can sign in, join a room or save.' ;;
	caddy) printf '%s\n' 'Caddy does not answer' 'Nobody can reach the host names above.' ;;
	certificate) printf '%s\n' 'A certificate is not renewed' 'Nothing yet. After its end browsers refuse to connect.' ;;
	connections) printf '%s\n' 'Too many database connections' 'Nothing yet. At the limit requests fail.' ;;
	queue) printf '%s\n' 'The work queue does not drain' 'Commands time out: joining, inviting and saving fail or are slow.' ;;
	database-backup) printf '%s\n' 'The database is not backed up' 'Nothing yet. If this machine is lost now, saved work is lost with it.' ;;
	memory) printf '%s\n' 'Memory is nearly full' 'Slow answers. Linux may stop a server to free memory.' ;;
	disk) printf '%s\n' 'The disk is nearly full' 'Nothing yet. On a full disk PostgreSQL stops.' ;;
	inodes) printf '%s\n' 'The disk has nearly no room for more files' 'Nothing yet. Without room PostgreSQL stops.' ;;
	*) printf '%s\n' "$1 failed" 'Not known.' ;;
	esac
}

# The runbook has one section for all servers of a kind.
print_runbook_section() {
	case "$1" in
	api-server-*) echo api-server ;;
	game-server-*) echo game-server ;;
	*) echo "$1" ;;
	esac
}

format_time() {
	date -u -d "@$1" '+%Y-%m-%d %H:%M:%S UTC'
}

# Written under one name for each check, so a full disk leaves no pile of parts. The first line is the title.
write_message_part() {
	printf '%s\n' "$2" >"${RALLAR_ALERTS_STATE_DIR}/message-$1"
}

# The rename lets a delivery only see whole messages.
queue_message() {
	mv -- "${RALLAR_ALERTS_STATE_DIR}/message-$1" "${RALLAR_ALERTS_STATE_DIR}/outbox/$(date +%s.%N)-$1"
}

record_fault() {
	local name="$1" failing_seconds="$2" open_file="${RALLAR_ALERTS_STATE_DIR}/open/$1" since texts
	if [[ -e "${open_file}" ]]; then
		touch -- "${open_file}"
		return 0
	fi
	since=$(($(date +%s) - failing_seconds))
	mapfile -t texts < <(print_alert_texts "${name}")
	write_message_part "${name}" "PROBLEM: ${texts[0]}
Since about $(format_time "${since}").
Seen: $(print_seen_detail)
Players: ${texts[1]}
First step: ${RALLAR_ALERTS_RUNBOOK_URL}#$(print_runbook_section "${name}")"
	# Both are written before either counts: with the message alone it would come again in each round.
	echo "${since}" >"${RALLAR_ALERTS_STATE_DIR}/since-${name}"
	queue_message "${name}"
	mv -- "${RALLAR_ALERTS_STATE_DIR}/since-${name}" "${open_file}"
}

# Monit's own words, on one line and without its prefix for programs. The end of a long one, where a check says what it saw:
# Monit puts the error output, such as a warning of PostgreSQL, before it.
print_seen_detail() {
	local detail="${MONIT_DESCRIPTION:-no detail}"
	detail="${detail//$'\n'/ }"
	detail="${detail#status failed (1) -- }"
	((${#detail} <= 200)) || detail="...${detail: -200}"
	printf '%s' "${detail}"
}

# After a stop Monit needs its rounds to see a fault again, so each gets the whole time from now.
keep_open_faults() {
	local open_file
	for open_file in "${RALLAR_ALERTS_STATE_DIR}"/open/*; do
		touch -- "${open_file}"
	done
}

# A fault is over when it was not seen for a while. The file stays until its message is written, so none is lost.
record_recoveries() {
	local open_file name seen texts
	for open_file in "${RALLAR_ALERTS_STATE_DIR}"/open/*; do
		seen="$(stat -c %Y "${open_file}")"
		(($(date +%s) - seen >= RALLAR_ALERTS_OVER_SECONDS)) || continue
		name="${open_file##*/}"
		mapfile -t texts < <(print_alert_texts "${name}")
		write_message_part "${name}" "OVER: ${texts[0]}
It lasted from about $(format_time "$(cat "${open_file}")") to about $(format_time "${seen}")."
		queue_message "${name}"
		rm -- "${open_file}"
	done
}

send_message() {
	local title="$1" body="$2" address="${RALLAR_ALERTS_URL}"
	# Apprise then sends a text over the service's limit in parts. Refused, it would hold up every later message.
	[[ "${address}" == *\?* ]] && address+='&' || address+='?'
	address+='overflow=split'
	# As a file, because the address is a secret and any user can read the arguments of a process.
	timeout 45 apprise --title "[${RALLAR_CONTROLLER_ROLE}] ${title}" --body "${body}" \
		--config <(printf '%s\n' "${address}")
}

deliver_messages() {
	local files body title
	files=("${RALLAR_ALERTS_STATE_DIR}"/outbox/*)
	((${#files[@]} > 0)) || return 0
	sleep "${GATHER_SECONDS}"
	files=("${RALLAR_ALERTS_STATE_DIR}"/outbox/*)
	if ((${#files[@]} == 1)); then
		title="$(head -n 1 "${files[0]}")"
		body="$(tail -n +2 "${files[0]}")"
	else
		title="${#files[@]} messages"
		# What players notice and the first step are often the same, so each such line comes once.
		body="$(sed -s '$G' "${files[@]}" | awk '!/^(Players|First step): / || !told[$0]++')"
	fi
	send_message "${title}" "${body}"
	rm -- "${files[@]}"
}

# The outside check tells the maintainer when these stop, so it also covers this program and Monit.
send_heartbeat() {
	local url="${RALLAR_ALERTS_HEARTBEAT_URL:-}" files body='Every message was delivered.'
	[[ -n "${url}" ]] || return 0
	files=("${RALLAR_ALERTS_STATE_DIR}"/outbox/*)
	if ((${#files[@]} > 0)) && (($(date +%s) - $(stat -c %Y "${files[0]}") >= UNDELIVERED_SECONDS)); then
		url+='/fail'
		body="Messages could not be delivered:
$(sed -s '$G' "${files[@]}")"
	fi
	printf 'url = "%s"\n' "${url}" | curl --silent --show-error --fail --max-time 10 --retry 2 --output /dev/null \
		--data-binary "${body}" --config -
}

shopt -s nullglob
RALLAR_ALERTS_URL=''
RALLAR_ALERTS_HEARTBEAT_URL=''
if [[ -r "${RALLAR_ALERTS_SECRET_FILE}" ]]; then
	source "${RALLAR_ALERTS_SECRET_FILE}"
fi

case "${1:-}" in
fault) record_fault "$2" "$3" ;;
start) keep_open_faults ;;
deliver)
	deliver_messages
	record_recoveries
	;;
heartbeat) send_heartbeat ;;
test) send_message 'TEST: alerts work' 'You get this because alerts were set up on this machine. Nothing is wrong.' ;;
*)
	echo "Usage: $0 fault <check> <seconds> | start | deliver | heartbeat | test" >&2
	exit 2
	;;
esac
