# The one place for paths. Change a value by setting it before setup.sh (WORK=/data/series ./setup.sh ...); setup.sh keeps it in my.env.
KIT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); [ -f "$KIT/my.env" ] && . "$KIT/my.env"
: "${CLONE:=/home/user/ar-eye-hunter}"                    # the clone; only fetched into, never changed
: "${WORK:=$HOME/series-work}"                            # everything the kit writes: trees, pages, rows, tables, logs
: "${PG_DATA:=/var/lib/postgresql/series-kit}"            # a PostgreSQL of its own; one that already runs is not touched
: "${PG_PORT:=55899}"
: "${PG_BIN:=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
: "${CHROMIUM:=$(ls /opt/pw-browsers/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell 2>/dev/null | sort -V | tail -1)}"
: "${NODE_DIR:=$(ls -d /opt/nvm/versions/node/v26*/bin "$HOME"/.nvm/versions/node/v26*/bin 2>/dev/null | sort -V | tail -1)}"
: "${BUN:=$(command -v bun || echo "$HOME/.bun/bin/bun")}"
: "${MACHINE:=$(hostname)}"                               # the name in every row
: "${MAX_MIN:=100}"                                       # series.sh ends itself before this many minutes and is called again
CLONE=$(realpath -m "$CLONE"); WORK=$(realpath -m "$WORK"); PG_DATA=$(realpath -m "$PG_DATA")
[ -n "$NODE_DIR" ] && PATH=$NODE_DIR:$PATH; PATH=$PATH:/usr/sbin:/sbin
export KIT CLONE WORK PG_DATA PG_PORT PG_BIN CHROMIUM NODE_DIR BUN MACHINE MAX_MIN PATH
