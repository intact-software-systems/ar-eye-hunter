#!/usr/bin/env bash
# usage: [MACHINE=<name>] ./setup.sh <ours> <main> [<tree of ours> <tree of main>]
# Commits: branch names, tags or full hashes. With two trees given (their dependencies installed) it checks their commits and uses them; else it makes its own from the clone.
# Changes nothing in the clone but fetched objects and remote names, and starts nothing that stays. Can be called again.
set -uo pipefail; . "$(dirname "$0")/env.sh"; [ $# = 2 ] || [ $# = 4 ] || { sed -n 2,5p "$0"; exit 2; }
echo "== what is needed"; bad=0; need(){ if eval "$2" >/dev/null 2>&1; then echo "  ok       $1"; else echo "  MISSING  $1  ->  $3"; bad=1; fi; }
need "root" '[ "$(id -u)" = 0 ]' "run as root (packets are dropped in the kernel)"
need "Linux on x86-64" '[ "$(uname -sm)" = "Linux x86_64" ]' "another machine"
need "Node 26 ($(node --version 2>/dev/null))" 'node --version | grep -q "^v26"' ". /opt/nvm/nvm.sh && nvm install 26, or NODE_DIR=<its bin folder>"
need "Bun ($("$BUN" --version 2>/dev/null))" '"$BUN" --version' "curl -fsSL https://bun.sh/install | bash, or BUN=<file>"
need "Python 3" 'python3 -I -c "import fcntl"' "apt-get install -y python3"
need "PostgreSQL ($("$PG_BIN/postgres" --version 2>/dev/null | cut -d' ' -f3))" '[ -x "$PG_BIN/initdb" ] && command -v psql runuser' "apt-get install -y postgresql, or PG_BIN=<its bin folder>"
need "Chromium ($("$CHROMIUM" --version 2>/dev/null | grep -o '[0-9.]*$'))" '"$CHROMIUM" --version' "CHROMIUM=<chrome-headless-shell of Playwright 1.65>"
need "git, tar, xz" 'command -v git && command -v tar && command -v xz' "apt-get install -y git tar xz-utils"
need "nftables ($(nft --version 2>/dev/null | cut -d' ' -f2))" 'command -v nft' "apt-get install -y nftables"
need "4 cores ($(nproc))" '[ "$(nproc)" -ge 4 ]' "a larger machine; with fewer the delays grow and runs do not count"
need "12 GB of memory ($(awk '/MemTotal/{printf "%.0f",$2/1e6}' /proc/meminfo))" '[ $(awk "/MemTotal/{print int(\$2/1e6)}" /proc/meminfo) -ge 12 ]' "a larger machine; 30 players take about 5 GB"
mkdir -p "$WORK"/{trees,pages,runs,rows,tables} || exit 1
need "3 GB of free disk ($(df -BG --output=avail "$WORK" | tail -1 | tr -d ' '))" '[ $(df -BG --output=avail "$WORK" | tail -1 | tr -dc 0-9) -ge 3 ]' "space, or WORK=<another folder>"
need "the clone $CLONE" 'git -C "$CLONE" rev-parse --git-dir' "CLONE=<the clone>"
[ $bad = 0 ] || { echo "Nothing was done. Install what is missing and call this again."; exit 1; }
need "packets of one UDP port can be dropped" 'node "$KIT/check-drop.mjs"' "nft must work in this container's network (kernel support, root)"
[ $bad = 0 ] || exit 1
cat > "$KIT/my.env" <<X
$(for v in CLONE WORK PG_DATA PG_PORT PG_BIN CHROMIUM NODE_DIR BUN MACHINE MAX_MIN; do printf ': "${%s:=%s}"\n' $v "${!v}"; done)
X
echo "== commits"; G(){ git -C "$CLONE" "$@"; }
G fetch -q --no-tags origin +refs/heads/main:refs/remotes/origin/main || echo "  main could not be fetched; going on with what the clone has"
commit(){ local r c; for r in "refs/remotes/origin/$1" "$1"; do c=$(G rev-parse -q --verify "$r^{commit}") && break; done
 if [ -z "$c" ] || G show-ref -q "refs/remotes/origin/$1"; then G fetch -q --no-tags origin "$1" && c=$(G rev-parse FETCH_HEAD); fi; [ -n "$c" ] && echo "$c"; }
OURS=$(commit "$1") || { echo "  $1 not found; give the branch or the full hash"; exit 1; }; MAIN=$(commit "$2") || { echo "  $2 not found; give the branch or the full hash"; exit 1; }
# a shallow clone may not reach the point where the two meet
for d in 200 1000 5000; do [ "$(G merge-base "$OURS" "$MAIN" 2>/dev/null)" = "$MAIN" ] && break; [ "$(G rev-parse --is-shallow-repository)" = true ] || break; G fetch -q --no-tags --deepen=$d origin "$OURS" main; done
LINE=$(G rev-list --first-parent origin/main); on(){ case $LINE in *"$1"*) return 0;; esac; return 1; }
on "$MAIN" || { echo "  $MAIN is not on main's own line"; exit 1; }
on "$OURS" && { echo "  $OURS is on main: it is not ours"; exit 1; }
B=$(G merge-base "$OURS" origin/main); [ "$B" = "$MAIN" ] || { echo "  the main that ours has merged is ${B:0:8}, not ${MAIN:0:8}: the two would differ in more than our change"; exit 1; }
echo "  ours ${OURS:0:8}, main ${MAIN:0:8}, and ours has exactly that main merged"
echo "== trees, dependencies, pages"
link(){ python3 -I - "$1" "$2" <<'PY'
import os,sys
M,W=sys.argv[1:]
link=lambda s,d: os.path.lexists(d) or os.symlink(os.readlink(s) if os.path.islink(s) else s,d)
for nm in ['node_modules']+[f'{g}/{p}/node_modules' for g in ('apps','packages') for p in os.listdir(f'{W}/{g}')]:
    s,d=os.path.join(M,nm),os.path.join(W,nm)
    if not os.path.isdir(s): continue
    os.makedirs(d,exist_ok=True)
    for e in os.listdir(s):
        if e.startswith('.vite'): continue
        se=os.path.join(s,e)
        if (e.startswith('@') or e=='.bin') and os.path.isdir(se) and not os.path.islink(se):
            os.makedirs(os.path.join(d,e),exist_ok=True)
            for f in os.listdir(se): link(os.path.join(se,f),os.path.join(d,e,f))
        else: link(se,os.path.join(d,e))
PY
}
fits(){ python3 -I - "$1" "$2" <<'PY'
# do the installed packages have the versions of this lock file?
import json,sys
try: have=json.load(open(sys.argv[1]+'/node_modules/.package-lock.json'))['packages']
except Exception: sys.exit(1)
want=json.load(open(sys.argv[2]))['packages']
sys.exit(any(k.startswith('node_modules/') and not v.get('link') and not v.get('optional') and have.get(k,{}).get('version')!=v.get('version') for k,v in want.items()))
PY
}
tree(){ # <commit> <given tree or empty> -> TREE
 local c=${1:0:8} t=$2; if [ -n "$t" ]; then TREE=$(cd "$t" && pwd) || exit 1; [ "$(git -C "$TREE" rev-parse HEAD)" = "$1" ] || { echo "  $t is at $(git -C "$TREE" rev-parse --short=8 HEAD), not $c"; exit 1; }
  [ -z "$(git -C "$TREE" status --porcelain --untracked-files=no)" ] || { echo "  $t has changed files"; exit 1; }; [ -e "$TREE/node_modules/vite" ] || { echo "  $t has no dependencies: npm ci there"; exit 1; }; echo "  $c: the given tree $TREE"; return; fi
 TREE=$WORK/trees/$c; [ -f "$TREE/.ready" ] && return; rm -rf "$TREE"; mkdir -p "$TREE"; G archive "$1" packages apps scripts assets package.json package-lock.json tsconfig.json | tar -x -C "$TREE" || exit 1
 local h=$(sha1sum < "$TREE/package-lock.json" | cut -c1-8) from; if fits "$CLONE" "$TREE/package-lock.json"; then from=$CLONE; echo "  $c: the clone's installed dependencies fit"; else from=$WORK/deps-$h
  if [ ! -f "$from/.ready" ]; then echo "  $c: installing the dependencies (0.7 GB)"; rm -rf "$from"; mkdir -p "$from"; (cd "$TREE" && tar -c package.json package-lock.json $(ls -d apps/*/package.json packages/*/package.json)) | tar -x -C "$from"; (cd "$from" && npm ci --ignore-scripts --no-audit --no-fund --include-workspace-root -w apps/api-v1 -w apps/rallar-black-box -w apps/relic-hunters-v1 -w apps/relic-hunter-server-v1 $(ls -d packages/*/ | sed 's/^/-w /') > "$WORK/npm.log" 2>&1) || { tail -5 "$WORK/npm.log"; exit 1; }; touch "$from/.ready"; fi; fi
 link "$from" "$TREE" && touch "$TREE/.ready"; }
page(){ # <name> <commit> <tree> : the probe page and the Relic page
 local k=$(cat "$KIT"/probe/* | sha1sum | cut -c1-6); PAGE=$WORK/pages/${2:0:8}-$k; RELIC=$WORK/pages/${2:0:8}-relic
 [ -f "$PAGE/index.html" ] || (cd "$3" && W=$3 OUT=$PAGE npx vite build --config "$KIT/probe/vite.config.mjs" > "$WORK/build.log" 2>&1) || { tail -20 "$WORK/build.log"; exit 1; }
 [ -f "$RELIC/index.html" ] || (cd "$3/apps/relic-hunters-v1" && API_BASE_URL= npx vite build --outDir "$RELIC" --emptyOutDir > "$WORK/build-relic.log" 2>&1) || { tail -5 "$WORK/build-relic.log"; echo "  the Relic page could not be built: everything but the block lobby will run"; }
 echo "  ${2:0:8}: pages ready"; }
tree "$OURS" "${3:-}"; TO=$TREE; page ours "$OURS" "$TO"; PO=$PAGE; RO=$RELIC; tree "$MAIN" "${4:-}"; TM=$TREE; page main "$MAIN" "$TM"; PM=$PAGE; RM=$RELIC
echo "== database"; "$KIT/pg.sh" init && "$KIT/pg.sh" start || exit 1; Q(){ psql -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PG_PORT" -U postgres "$@"; }
Q postgres -c "do \$\$ begin if not exists (select from pg_roles where rolname='app') then create role app login superuser password 'app'; end if; end \$\$" || exit 1
for x in "ours $OURS $TO" "main $MAIN $TM"; do set -- $x; db=tpl_$1_${2:0:8}
 [ "$(Q postgres -c "select 1 from pg_database where datname='$db'")" = 1 ] && continue; PGOPTIONS="-c client_min_messages=warning" Q postgres -c "drop database if exists making with (force)" -c "create database making owner app" || exit 1
 for m in "$3"/apps/api-v1/prisma/migrations/*/migration.sql; do PGOPTIONS='-c client_min_messages=warning' psql -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PG_PORT" -U app making -f "$m" >/dev/null || { echo "  $m failed"; "$KIT/pg.sh" stop; exit 1; }; done; Q postgres -c "alter database making rename to $db" || exit 1; done; "$KIT/pg.sh" stop; echo "  ready and stopped"
python3 -I - "$WORK/setup.json" "$MACHINE" ours "$OURS" "$TO" "$PO" "$RO" main "$MAIN" "$TM" "$PM" "$RM" <<'PY'
import json,sys,os,subprocess,re,platform
f,m,*r=sys.argv[1:]; o=lambda *c: subprocess.run(c,capture_output=True,text=True).stdout.strip(); cpu=re.search(r'model name\s*: (.*)',open('/proc/cpuinfo').read()); T=r[2]
v=lambda p: json.load(open(f'{T}/node_modules/{p}/package.json'))['version']
d=dict(machine=dict(name=m,cores=os.cpu_count(),cpu=cpu and cpu[1],memoryGB=round(int(re.search(r'MemTotal:\s*(\d+)',open('/proc/meminfo').read())[1])/1e6,1),kernel=platform.release(),node=o('node','--version')[1:],bun=o(os.environ['BUN'],'--version'),postgres=o(os.environ['PG_BIN']+'/postgres','--version').split()[2],chromium=o(os.environ['CHROMIUM'],'--version').split()[-1],playwright=v('playwright'),nft=o('nft','--version').split()[1][1:]))
for k in (0,5): n,c,t,p,q=r[k:k+5]; d[n]=dict(commit=c,build=f'{n} {c[:8]}',tree=t,page=p,relic=q,template=f'tpl_{n}_{c[:8]}')
json.dump(d,open(f,'w'),indent=1); print('== this machine\n  '+', '.join(f'{k} {x}' for k,x in d['machine'].items()))
PY
echo "Ready. Next: ./series.sh calibrate"
