#!/bin/sh
# The database every run copies, and the page of the way under test. Usage: prepare.sh <repository copy> <dist directory>
set -e
here=$(cd "$(dirname "$0")" && pwd)
export PGPASSWORD=app
psql -h localhost -U app -d appdb -tAc "select 1 from pg_database where datname='pace_template'" | grep -q 1 || {
    psql -h localhost -U app -d appdb -qc 'create database pace_template'
    (cd "$here/../../../apps/api-v1" && DATABASE_URL=postgresql://app:app@localhost:5432/pace_template bunx prisma migrate deploy)
}
cd "$1"
LIVE_PACE_DIST="$2" npx vite build --config playground/alm/live-pace/vite.config.ts
