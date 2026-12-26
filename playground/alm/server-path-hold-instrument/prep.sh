# Starts PostgreSQL and makes the migrated template once.
D=/var/tmp/alm-diag-pg.L6XI; pg_isready -q -h 127.0.0.1 -p 5439 || su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D $D/data -l $D/log -w -t 30 -o '-p 5439 -k $D' start" >/dev/null
export PGPASSWORD=app; P="-h 127.0.0.1 -p 5439 -U app"
psql $P -lqt postgres | cut -d'|' -f1 | grep -qw bench_template || { createdb $P bench_template && (cd /home/user/ar-eye-hunter/apps/api-v1 && DATABASE_URL=postgres://app:app@127.0.0.1:5439/bench_template bunx prisma migrate deploy 2>&1 | tail -1); }
for c in INPUT:--dport OUTPUT:--sport; do iptables -C ${c%%:*} -p tcp ${c##*:} 18300 2>/dev/null || iptables -A ${c%%:*} -p tcp ${c##*:} 18300; done
bash $(dirname $0)/net.sh; pg_isready -h 127.0.0.1 -p 5439
