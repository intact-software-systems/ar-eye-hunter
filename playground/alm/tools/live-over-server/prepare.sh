#!/bin/bash
# prepare.sh: run as root from the repository root, once after each start of the machine. Needs a PostgreSQL on 127.0.0.1 (user and password `app`).
set -e
PORT=${BENCH_PG_PORT:-5439}
export PGPASSWORD=app
P="-h 127.0.0.1 -p $PORT -U app"
psql $P -lqt postgres | cut -d'|' -f1 | grep -qw bench_template || {
	createdb $P bench_template
	(cd apps/api-v1 && DATABASE_URL=postgres://app:app@127.0.0.1:$PORT/bench_template bunx prisma migrate deploy)
}
for c in INPUT:--dport OUTPUT:--sport; do
	iptables -C ${c%%:*} -p tcp ${c##*:} 18300 2>/dev/null || iptables -A ${c%%:*} -p tcp ${c##*:} 18300
done
sysctl -qw net.ipv4.ip_forward=1 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0 net.ipv4.tcp_congestion_control=cubic
ip addr add 10.9.0.1/32 dev lo 2>/dev/null || true
iptables -P FORWARD ACCEPT
