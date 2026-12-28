#!/usr/bin/env bash
# Records the machine's processes and CPU counters every second, until it is stopped.
# Usage: sample-runner-processes.sh <log file>
set -euo pipefail

mkdir -p "$(dirname "$1")"
while true; do
	# Not date +%s%3N: Ubuntu 26.04's date prints the milliseconds without their leading zeros.
	epoch_us="${EPOCHREALTIME//[!0-9]/}"
	echo "${epoch_us%???}"
	ps -eo pid,ppid,pcpu,rss,comm
	head -1 /proc/stat
	sleep 1
done >"$1"
