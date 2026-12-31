#!/usr/bin/env bash
# deploy/gereh: backups, restore, rollback and the Nginx patch, on a throwaway PostgreSQL cluster and a copy of the
# site file (nothing on this machine is touched). Run: bash tests/deploy/gereh.test.sh
set -Eeuo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d); chmod 755 "$T"
BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)
[[ -n $BIN ]] || { echo "PostgreSQL server binaries not found"; exit 1; }
export PATH=$BIN:$PATH PGHOST=$T/pg PGPORT=54329
pgrun() { if [[ $EUID -eq 0 ]]; then su postgres -s /bin/bash -c "PATH=$PATH; $1"; else bash -c "$1"; fi; }
mkdir "$T/pg"; [[ $EUID -eq 0 ]] && chown postgres "$T/pg"
trap 'pgrun "pg_ctl -D $T/pg/data -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$T"' EXIT
pgrun "initdb -D $T/pg/data -U postgres -A trust >/dev/null && pg_ctl -D $T/pg/data -w -o \"-k $T/pg -p $PGPORT -c listen_addresses=''\" -l $T/pg/log start >/dev/null"
export PGUSER=postgres
psql -qX -d postgres -c 'create role gereh login' -c 'create database gereh owner gereh'

mkdir -p "$T/app/shared/kyc" "$T/app/shared/paas-uploads/u1" "$T/app/releases" "$T/bk"
printf 'DATABASE_URL=postgres://gereh:x@127.0.0.1:5432/gereh\nAPP_SECRET=test-only\n' > "$T/app/shared/.env"
echo doc > "$T/app/shared/kyc/a.jpg"; echo zip > "$T/app/shared/paas-uploads/u1/a.zip"
cat > "$T/conf" <<EOF
APP_DIR=$T/app
APP_USER=gereh
PORT=3999
REPO=none
BACKUP_DIR=$T/bk
EOF
# the script without its last part (the command dispatch), and what would touch the machine replaced
sed '/^case ${1:-help} in/,$d' "$ROOT/deploy/gereh" > "$T/lib.sh"
cat > "$T/stubs.sh" <<'EOF'
need_root() { :; }
runuser() { shift 3; "$@"; }                 # runuser -u postgres -- cmd…
systemctl() { echo "systemctl $*" >> "$T/calls"; }
journalctl() { :; }
chown() { :; }
health() { [[ ! -e $T/unhealthy ]]; }
EOF
g() { (export GEREH_CONF=$T/conf T; bash -c 'source "$T/lib.sh"; source "$T/stubs.sh"; '"$1" 2>"$T/err"); }
q() { psql -qXAt -d gereh -c "$1"; }
n=0; ok() { n=$((n + 1)); echo "ok $n - $1"; }
no() { echo "not ok - $1"; cat "$T/err" >&2; exit 1; }

app="set role gereh; create schema drizzle; create table drizzle.m(id int); create table users(id text primary key); create table invoices(id text); insert into users values ('u1'),('u2'); insert into invoices values ('i1');"
q "$app"

# --- plain backup and restore
f=$(g cmd_backup); [[ -f $f && $(stat -c %a "$f") == 600 ]] || no "backup file"
tar -tzf "$T"/bk/gereh-files-*.tar.gz | sort | tr '\n' ' ' | grep -q "^.env kyc/ kyc/a.jpg paas-uploads/ .*a.zip" || no "files archive"
ok "a backup holds the database, settings, documents and uploads, readable by root only"
g "cmd_restore_test $f" || no "restore test"; grep -q "2 کاربر، 1 صورتحساب" "$T/err" || no "restore test count"; ok "restore-test loads it into a temporary database and drops it"
[[ -z $(psql -qXAt -d postgres -c "select 1 from pg_database where datname='gereh_restore_test'") ]] || no "temp database left"
for _ in 1 2; do # twice: a restored database can be dumped and restored again
  q "set role gereh; create table newer(id int); delete from users"
  g "echo yes | cmd_restore $f" || no "restore"
  [[ $(q 'select count(*) from users') == 2 && -z $(q "select 1 from pg_tables where tablename='newer'") ]] || no "restored state"
done
[[ $(q "select tableowner from pg_tables where tablename='users'") == gereh ]] || no "owner"
ok "restore brings back exactly the dump (newer tables go too), owned by the app"
head -c $(($(stat -c %s "$f") * 4 / 10)) "$f" > "$T/cut.dump"
if g "echo yes | cmd_restore $T/cut.dump"; then no "a broken dump was accepted"; fi
[[ $(q 'select count(*) from users') == 2 ]] || no "data lost"; ok "a broken dump changes nothing"

# --- a failing backup
pg_fail='pg_dump() { echo broken; return 1; }; export -f pg_dump; '
if g "$pg_fail cmd_backup"; then no "failed backup reported as good"; fi
ls "$T"/bk/*.part >/dev/null 2>&1 && no "partial file left"; ok "a failing pg_dump fails the backup"
mkdir -p "$T/app/releases/1"; ln -sfn "$T/app/releases/1" "$T/app/current"
build='build_release() { mkdir -p "$RELEASES/2/.next/static"; touch "$T/built"; echo "$RELEASES/2"; }; '
if g "$pg_fail $build cmd_deploy"; then no "update went on without a backup"; fi
[[ ! -e $T/built && $(readlink "$T/app/current") == "$T/app/releases/1" ]] || no "update touched the release"; ok "an update stops when the backup fails"
g "$pg_fail $build cmd_deploy --skip-backup" || no "--skip-backup"; [[ -e $T/built ]] || no "--skip-backup built nothing"; ok "…unless --skip-backup is given"

# --- update, then back with the data
ln -sfn "$T/app/releases/1" "$T/app/current"; rm -rf "$T/app/releases/2"
g "$build cmd_deploy" || no "update"
q "set role gereh; alter table users add column x int; insert into users values ('u3')"
if g 'echo no | cmd_rollback --with-db'; then no "rollback without consent"; fi
g 'echo yes | cmd_rollback --with-db' || no "rollback --with-db"
[[ $(readlink "$T/app/current") == "$T/app/releases/1" && $(q 'select count(*) from users') == 2 && -z $(q "select 1 from information_schema.columns where table_name='users' and column_name='x'") ]] || no "rolled back state"
ls "$T"/bk/before-rollback-*.dump >/dev/null || no "no copy of the state before the rollback"
ok "rollback --with-db returns the release and its data, keeping a copy of what it replaced"

# --- encryption and the off-site copy
H=$T/gpg; mkdir -m 700 "$H"
gpg --homedir "$H" --batch --quiet --passphrase '' --quick-gen-key 'backup test' rsa2048 encr never 2>/dev/null
gpg --homedir "$H" --armor --export > "$T/pub.asc"
echo "BACKUP_REMOTE=$T/remote" >> "$T/conf"; mkdir "$T/remote"
if g cmd_backup; then no "a plain backup was sent away"; fi; [[ -z $(ls "$T/remote") ]] || no "plain backup left the server"; ok "nothing unencrypted leaves the server"
echo "BACKUP_PUBLIC_KEY=$T/pub.asc" >> "$T/conf"; rm -f "$T"/bk/gereh-*
f=$(g cmd_backup) || no "encrypted backup"
[[ $f == *.dump.gpg && $(ls "$T/remote" | wc -l) == 2 && -z $(ls "$T"/bk/gereh-*.dump "$T"/bk/gereh-*.gz 2>/dev/null) ]] || no "plain files left"
gpg --homedir "$H" --batch --quiet -d "$T"/remote/gereh-2*.gpg > "$T/back.dump"; g "cmd_restore_test $T/back.dump" || no "decrypted dump"
if g "echo yes | cmd_restore $f"; then no "an encrypted file was loaded"; fi
ok "encrypted backups reach the remote, open with the private key and restore"
pgrun "pg_ctl -D $T/pg/data -m immediate stop" >/dev/null

# --- Nginx: a site file made by an older installer
N=$T/nginx; mkdir -p "$N/sites-enabled" "$N/conf.d"
site() { printf 'upstream gereh_app { server 127.0.0.1:3000; }\nserver {\n    listen 8099;\n    location = /api/paas/upload {\n        proxy_pass http://gereh_app;\n    }\n    location / {\n        proxy_pass http://gereh_app;\n    }\n}\n' > "$N/sites-enabled/gereh"; }
site; printf 'events {}\npid %s/pid;\nerror_log stderr;\nhttp { access_log off; include %s/sites-enabled/*; }\n' "$N" "$N" > "$N/nginx.conf"
export N NGINX_DIR=$N
g 'nginx() { command nginx -e stderr -c "$N/nginx.conf" "$@"; }; ensure_upload_nginx; ensure_upload_nginx' || no "nginx patch"
[[ $(grep -c gereh-uploads.conf "$N/sites-enabled/gereh") == 1 ]] || no "include"
grep -q "location = /api/dbaas/upload" "$N/snippets/gereh-uploads.conf" && grep -q "location = /api/wp/upload" "$N/snippets/gereh-uploads.conf" && ! grep -q "api/paas/upload" "$N/snippets/gereh-uploads.conf" || no "snippet"
nginx -e stderr -t -c "$N/nginx.conf" 2>/dev/null || no "nginx -t"
ok "missing upload paths are added once, the existing one is left alone, and nginx -t passes"
site; cp "$N/sites-enabled/gereh" "$N/before"
g 'nginx() { return 1; }; ensure_upload_nginx' || true
cmp -s "$N/sites-enabled/gereh" "$N/before" || no "site file not put back"; ok "a configuration Nginx refuses is put back"
echo "1..$n"
