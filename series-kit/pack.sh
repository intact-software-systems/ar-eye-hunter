#!/usr/bin/env bash
# usage: ./pack.sh : rows, tables, calibration and log in one small archive    ./pack.sh --text [<block>...] : the same as text under 60 KB, to copy    ./pack.sh --unpack <folder> < text
. "$(dirname "$0")/env.sh"; N=series-$MACHINE; case ${1:-} in
 --unpack) mkdir -p "$2" && sed '/^BEGIN/d;/^END/d' | base64 -d | tar -xJ -C "$2" && find "$2" -type f; exit;; --text) shift; T=1;; esac
cd "$WORK" || exit 1; F="setup.json"; [ -f series.log ] && F="$F series.log"; [ $# = 0 ] && F="$F rows tables"; for b in "$@"; do F="$F rows/$b.jsonl tables/$b.md"; done
tar -c $F | xz -9e > "$N.tar.xz"; if [ -z "${T:-}" ]; then ls -l "$PWD/$N.tar.xz"; exit; fi
S=$(base64 -w 120 "$N.tar.xz"); [ ${#S} -lt 60000 ] || { echo "${#S} characters are too many for one text. Name fewer blocks: ./pack.sh --text <block>"; ls -l rows; exit 1; }; echo "BEGIN $N"; echo "$S"; echo "END $N"
