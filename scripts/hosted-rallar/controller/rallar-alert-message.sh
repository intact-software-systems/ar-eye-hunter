#!/usr/bin/env bash
set -Eeuo pipefail

# The messages about this host. Monit starts it: `fault` and `recovered` when a check changes, `deliver` in each round
# and `heartbeat` once a minute. Installed by rallar-alerts.sh beside the settings it reads.
#
# <state>/open/<check>     a fault that was told, with the time since when
# <state>/recheck/<check>  a fault from before Monit started again, until Monit sees it again or it is over
# <state>/outbox/<file>    a message that is not delivered yet

source "$(dirname -- "${BASH_SOURCE[0]}")/settings.sh"

# One push message has about 1,000 characters on the smallest service, so it takes three.
MESSAGES_PER_DELIVERY=3
# Monit starts a delivery in the round in which it records faults, so faults of one moment may still be on their way.
GATHER_SECONDS=3
# Longer than the slowest check needs to fail again after a start (3 minutes for memory).
RECHECK_SECONDS=300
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
	caddy) printf '%s\n' 'Caddy does not answer' 'Nobody can reach this machine.' ;;
	certificate) printf '%s\n' 'A certificate is not renewed' 'Nothing yet. After its end browsers refuse to connect.' ;;
	connections) printf '%s\n' 'Too many database connections' 'Nothing yet. At the limit requests fail.' ;;
	queue) printf '%s\n' 'The work queue does not drain' 'Commands time out: joining, inviting and saving fail or are slow.' ;;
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

# The first line is the title. The rename lets a delivery only see whole messages.
write_message() {
	local name="$1" message="$2" file
	file="$(mktemp "${RALLAR_ALERTS_STATE_DIR}/message.XXXXXX")"
	printf '%s\n' "${message}" >"${file}"
	mv -- "${file}" "${RALLAR_ALERTS_STATE_DIR}/outbox/$(date +%s.%N)-${name}"
}

record_fault() {
	local name="$1" failing_seconds="$2" since texts
	[[ ! -e "${RALLAR_ALERTS_STATE_DIR}/open/${name}" ]] || return 0
	if [[ -e "${RALLAR_ALERTS_STATE_DIR}/recheck/${name}" ]]; then
		mv -- "${RALLAR_ALERTS_STATE_DIR}/recheck/${name}" "${RALLAR_ALERTS_STATE_DIR}/open/${name}"
		return 0
	fi
	since=$(($(date +%s) - failing_seconds))
	mapfile -t texts < <(print_alert_texts "${name}")
	write_message "${name}" "PROBLEM: ${texts[0]}
Since about $(format_time "${since}").
Seen: $(print_seen_detail)
Players: ${texts[1]}
First step: ${RALLAR_ALERTS_RUNBOOK_URL}#$(print_runbook_section "${name}")"
	echo "${since}" >"${RALLAR_ALERTS_STATE_DIR}/open/${name}"
}

# Monit's own words, on one line and without its prefix for programs.
print_seen_detail() {
	local detail="${MONIT_DESCRIPTION:-no detail}"
	detail="${detail//$'\n'/ }"
	detail="${detail#status failed (1) -- }"
	printf '%.200s' "${detail}"
}

record_recovery() {
	local name="$1" good_seconds="$2" state_file since good_since texts
	for state_file in "${RALLAR_ALERTS_STATE_DIR}"/{open,recheck}/"${name}"; do
		[[ -e "${state_file}" ]] || continue
		since="$(cat "${state_file}")"
		good_since=$(($(date +%s) - good_seconds))
		mapfile -t texts < <(print_alert_texts "${name}")
		write_message "${name}" "OVER: ${texts[0]}
It lasted from about $(format_time "${since}") to about $(format_time "${good_since}")."
		rm -- "${state_file}"
	done
}

# Monit forgets at a stop which faults it told, and tells them again. Those are not told twice.
recheck_open_faults() {
	local state_file
	for state_file in "${RALLAR_ALERTS_STATE_DIR}"/open/*; do
		touch -- "${state_file}"
		mv -- "${state_file}" "${RALLAR_ALERTS_STATE_DIR}/recheck/"
	done
}

record_recoveries_during_stop() {
	local state_file
	for state_file in "${RALLAR_ALERTS_STATE_DIR}"/recheck/*; do
		(($(date +%s) - $(stat -c %Y "${state_file}") < RECHECK_SECONDS)) || record_recovery "${state_file##*/}" "${RECHECK_SECONDS}"
	done
}

send_message() {
	local title="$1" body="$2"
	# As a file, because the address is a secret and any user can read the arguments of a process.
	timeout 45 apprise --title "[${RALLAR_CONTROLLER_ROLE}] ${title}" --body "${body}" \
		--config <(printf '%s\n' "${RALLAR_ALERTS_URL}")
}

deliver_messages() {
	local files body title
	record_recoveries_during_stop
	files=("${RALLAR_ALERTS_STATE_DIR}"/outbox/*)
	((${#files[@]} > 0)) || return 0
	sleep "${GATHER_SECONDS}"
	files=("${RALLAR_ALERTS_STATE_DIR}"/outbox/*)
	files=("${files[@]:0:MESSAGES_PER_DELIVERY}")
	if ((${#files[@]} == 1)); then
		title="$(head -n 1 "${files[0]}")"
		body="$(tail -n +2 "${files[0]}")"
	else
		title="${#files[@]} messages"
		body="$(sed -s '$G' "${files[@]}")"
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
$(sed -s '$G' "${files[@]:0:MESSAGES_PER_DELIVERY}")"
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
recovered) record_recovery "$2" "$3" ;;
recheck) recheck_open_faults ;;
deliver) deliver_messages ;;
heartbeat) send_heartbeat ;;
test) send_message 'TEST: alerts work' 'You get this because alerts were set up on this machine. Nothing is wrong.' ;;
*)
	echo "Usage: $0 fault <check> <seconds> | recovered <check> <seconds> | recheck | deliver | heartbeat | test" >&2
	exit 2
	;;
esac
