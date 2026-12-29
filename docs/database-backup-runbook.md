# Database backup and restore runbook

One page for the API server and the games server. The database is copied to S3-compatible storage by
[pgBackRest](https://pgbackrest.org): every change within about a minute, a full backup each day, 14 days back, encrypted
before it leaves the server. A server without `/etc/rallar/database-backup.env` copies nothing and says so.

## Before you need it

A new server needs these besides the database. Keep a copy of each **off the server**, in a password manager, and renew
the copy when you change one. The first cannot be made again: without its encryption key every backup is lost.

| What                                                                                                         | If it is lost                                                                         |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `/etc/rallar/database-backup.env`                                                                            | no restore at all                                                                     |
| `/etc/rallar/api-v1.env`, on the games server `relic-hunter-server-v1.env` and `ar-eye-hunter-server-v1.env` | the deploy refuses; see [Without the environment file](#without-the-environment-file) |
| `/etc/rallar/api-v1.secrets.env`, when it exists                                                             | its TURN credentials must be set again (`13-configure-metered-turn.sh`)               |
| Access to the Hetzner project, to the DNS of the domain and to this repository's settings                    | no new server, or nobody reaches it                                                   |

Caddy gets new certificates by itself, and the replica link certificates are made by the deploy.

## Set it up

1. Create a bucket for backups alone, in another location than the server, in a Hetzner project of its own: a key there
   reaches every bucket of its project. Turn on versioning, with a lifecycle rule that removes old versions after 14
   days, so that a deleted backup can still be brought back.
2. Create an S3 access key in that project.
3. On the server, as root. The encryption key is new and is never changed afterwards:

   ```sh
   umask 077
   cat >/etc/rallar/database-backup.env <<EOF
   RALLAR_BACKUP_S3_ENDPOINT=<location>.your-objectstorage.com
   RALLAR_BACKUP_S3_REGION=<location>
   RALLAR_BACKUP_S3_BUCKET=<bucket>
   RALLAR_BACKUP_S3_ACCESS_KEY=<access key>
   RALLAR_BACKUP_S3_SECRET_KEY=<secret key>
   RALLAR_BACKUP_ENCRYPTION_KEY=$(openssl rand -hex 32)
   EOF
   ```

4. Copy the file to the password manager now.
5. Roll the server out (`08-rollout-controller.sh`). This once, PostgreSQL restarts while the servers are stopped.
6. After two minutes `07-status-controller.sh` shows `healthy` under "Database backups", with a first backup.
7. Do [a drill](#practise). A backup nobody has restored is a hope.

To stop, remove the file and roll out. The backups in the bucket stay.

## Is it working

`/var/lib/rallar-database-backup/status.json` is written each minute and holds no secret. `07-status-controller.sh` prints
it. `state` is `healthy`, `failing` or `not-configured`; `problems` says why it fails:

| Problem               | It means                                                                | Do                                                                                                     |
| --------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `storage-unreadable`  | the storage does not answer, or a key is wrong                          | check the provider and the settings file; what waits is copied by itself afterwards                    |
| `wal-stalled`         | the newest copied change is more than 5 minutes old                     | the reason is in `/var/log/postgresql/postgresql-16-main.log`                                          |
| `wal-lost`            | the storage was away so long that changes were dropped to save the disk | nothing: a new full backup follows within a quarter of an hour. A moment in the gap cannot be restored |
| `no-backup`           | there is no backup yet                                                  | `journalctl -u rallar-database-backup`                                                                 |
| `backup-overdue`      | the newest backup is more than 26 hours old                             | the same                                                                                               |
| `verification-failed` | a stored backup is damaged                                              | the same log names it. Remove it as below; a new one follows within a quarter of an hour               |
| `database-unreadable` | PostgreSQL does not answer on this server                               | `systemctl status 'postgresql@*'`                                                                      |

A `checkedAt` that is more than a few minutes old means that the minute job itself has stopped.

While the storage is away, PostgreSQL keeps what is not copied yet. At a tenth of the disk pgBackRest drops the oldest,
so the database keeps running. `waitingWal` shows how far that is.

On the server, `pgbackrest` runs as `postgres`; the stanza is `rallar-api` or `rallar-games`:

```sh
cd / && runuser -u postgres -- pgbackrest info
cd / && runuser -u postgres -- pgbackrest --stanza=rallar-api expire --set=<label>   # removes a damaged backup
```

## A server is lost

Make sure that the old server is off and stays off. If it still ran, both would copy to the same place.

1. Create an Ubuntu 24.04 server. The PostgreSQL major version must be the old one's, 16.
2. Copy the scripts to it, set `RALLAR_CONTROLLER_ROLE`, and run `01-install-runtime.sh`, as in the
   [controller README](../scripts/hosted-rallar/controller/README.md#copy-scripts-to-the-vm).
3. Put the kept files back in `/etc/rallar`, owned by root, mode `0600`.
4. Restore:

   ```sh
   ./23-restore-database.sh
   ```

   It ends with the time of the last change in the database: compare it with when the server was lost. It refuses a server
   that already has a database. If you deployed first by mistake, the copy of the old database is safe, because pgBackRest
   refuses to mix two databases; restore with `--replace-existing-database`.
5. Deploy, at the commit that ran before if you know it: `RALLAR_REPO_REF=<commit> ./02-deploy-controller.sh`. A newer
   commit applies its migrations. Do not deploy an older one than the database's.
6. Point the DNS records of the role at the new address. Players come back as their DNS answer expires, so keep the
   records' lifetime at 5 minutes.
7. Renew the repository secrets for the server: its address (`HETZNER_HOST`) and its host key (`HETZNER_KNOWN_HOSTS`), or
   the workflows refuse it. A games server has its own pair.
8. Look at the status. The first new backup comes within a quarter of an hour.

When `restore` fails, what the server had before is put back:

- `no backup set found to restore`, with a storage error above it: a wrong key, bucket or address.
- `key/value found outside of section`: a wrong encryption key.
- A checksum, decompression or missing-file error: that backup is damaged. Take an older one from `pgbackrest info`:
  `./23-restore-database.sh --backup <label>`. It also ends at the newest change, only later.
- `PostgreSQL stopped while it read the WAL files`: a file of changes could not be read, so the database would have been
  older than it looks. When the storage was away, run the same command again. When one file is damaged, the lines below
  name it; restore to just before it with `--to-time`.

## Undo a mistake

This puts the whole database back to a moment, and loses everything saved after it. On the running server:

```sh
./23-restore-database.sh --to-time '2026-12-29 14:05:00' --replace-existing-database   # UTC
./08-rollout-controller.sh
```

The time must be within the last 14 days and before the newest copied change. The database of before is kept in the folder
that the script names. Remove it later, because it takes disk space.

## Without the environment file

The database has the accounts and everything saved, but its password was in the lost file. Give it a new one, and write a
file with new secrets, before the deploy (API server):

```sh
password="$(openssl rand -hex 32)"
(cd / && runuser -u postgres -- psql -q -c "ALTER ROLE rallar PASSWORD '${password}'")
umask 077
cat >/etc/rallar/api-v1.env <<EOF
DATABASE_URL=postgres://rallar:${password}@127.0.0.1:5432/rallar_api_v1
RALLAR_AUTH_CREDENTIAL_SECRET=$(openssl rand -hex 32)
RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET=$(openssl rand -hex 32)
RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS=<client ids of the operators>
EOF
```

The control server must then get the same `RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET`.

## Practise

Twice a year, and after a change of PostgreSQL or pgBackRest: create a small server for an hour, follow
[A server is lost](#a-server-is-lost) up to the restore, and run it as

```sh
./23-restore-database.sh --drill
```

`--drill` keeps that server from copying into the real backups, which the old server goes on using. Note how long each step
took and what the last change was, then delete the server.
