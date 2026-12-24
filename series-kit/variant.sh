#!/usr/bin/env bash
# usage: ./variant.sh [patch, default variant.patch] : after a setup.sh with the frozen build as ours. Commits the frozen build with variant.patch in a worktree of its own (local, never pushed),
# sets it up as ours, and keeps the frozen build as a third one. Then: ./series.sh variant
set -euo pipefail; . "$(dirname "$0")/env.sh"; F=$WORK/frozen.json; P=${1:-variant.patch}; T=$WORK/${P%.patch}-source
[ -f "$F" ] || python3 -I -c 'import json,sys; json.dump(json.load(open(sys.argv[1]))["ours"],open(sys.argv[2],"w"))' "$WORK/setup.json" "$F"
FROZEN=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["commit"])' "$F"); MAIN=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["main"]["commit"])' "$WORK/setup.json")
[ "${FROZEN:0:8}" = f5ae2671 ] || { echo "ours was ${FROZEN:0:8}, not the frozen f5ae2671"; exit 1; }
if [ ! -d "$T" ]; then git -C "$CLONE" worktree add -q --detach "$T" "$FROZEN"; git -C "$T" apply "$KIT/$P"; git -C "$T" -c core.hooksPath=/dev/null -c user.name=kit -c user.email=kit@localhost commit -qam "Variant: $P"; fi
"$KIT/setup.sh" "$(git -C "$T" rev-parse HEAD)" "$MAIN"
python3 -I - "$WORK/setup.json" "$F" <<'PY'
import json,sys
s=json.load(open(sys.argv[1])); f=json.load(open(sys.argv[2])); f['build']='frozen '+f['commit'][:8]; s['frozen']=f; json.dump(s,open(sys.argv[1],'w'),indent=1); print('ours is now the variant',s['ours']['commit'][:8]+', frozen is',f['commit'][:8])
PY
