#!/usr/bin/env bash
# usage: pg.sh init|start|stop : the kit's own PostgreSQL
. "$(dirname "$0")/env.sh"; D=$PG_DATA; cd /; pg(){ runuser -u postgres -- "$PG_BIN/pg_ctl" -D "$D" "$@"; }
case $1 in
 init) [ -f "$D/PG_VERSION" ] && exit 0
  runuser -u postgres -- "$PG_BIN/initdb" -D "$D" -A trust -U postgres --locale=C -E UTF8 >/dev/null && printf "port=%s\nlisten_addresses='127.0.0.1'\nunix_socket_directories='%s'\nmax_connections=200\n" "$PG_PORT" "$D" | runuser -u postgres -- tee -a "$D/postgresql.conf" >/dev/null;;
 start) # a container that restarted leaves the file of a server that is gone, and its number may belong to another program now
  p=$(head -1 "$D/postmaster.pid" 2>/dev/null); [ -n "$p" ] && ! grep -qs postgres "/proc/$p/comm" && rm -f "$D/postmaster.pid"
  pg status >/dev/null || pg -l "$D/log" -w start >/dev/null || { tail -5 "$D/log" >&2; exit 1; };;
 stop) pg status >/dev/null && pg -m fast -w stop >/dev/null || true;;
esac
