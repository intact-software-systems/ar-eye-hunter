#!/usr/bin/env bash
# usage: ./series.sh <block>... | one|two|three : runs the blocks in the background, one after the other; call the same line again to go on after a stop
#        ./series.sh --here <block>... : in the foreground    ./series.sh --status | --stop | --tables
. "$(dirname "$0")/env.sh"; cd "$KIT"; [ -f "$WORK/setup.json" ] || { echo "Run ./setup.sh first."; exit 1; }
case ${1:-} in
 ''|--help) sed -n 2,3p "$0"; python3 -I plan.py; python3 -I plan.py --lists;;
 --here) shift; exec python3 -I series.py "$@";;
 --status|--stop|--tables) exec python3 -I series.py "$1";;
 *) python3 -I series.py --check "$@" || exit 1; setsid nohup python3 -I series.py "$@" >> "$WORK/series.log" 2>&1 < /dev/null & sleep 3; tail -2 "$WORK/series.log"; echo "It runs in the background. ./series.sh --status shows where it is; the log is $WORK/series.log";;
esac
