# Database backup and restore runbook

One page for the API server and the games server. The database is copied to S3-compatible storage by
[pgBackRest](https://pgbackrest.org): every change within about a minute, a full backup each day, 14 days back, encrypted
before it leaves the server. A server without `/etc/rallar/database-backup.env` copies nothing and says so.

In a hurry? [A server is lost](#a-server-is-lost), [The database is damaged](#the-database-is-damaged), or [Undo a mistake](#undo-a-mistake).

Run every command as root in `~/rallar-controller` on the server, and say which server it is first:

```sh
export RALLAR_CONTROLLER_ROLE=api      # or games
```

## Before you need it

A new server needs more than the database. Keep these **off the server**, in a password manager, one entry per server,
and renew the copy when you change one. The first cannot be made again: without its encryption key every backup is lost.

| Keep                                                                                                                  | API server                                 | Games server                                                   | If it is lost                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backup settings and encryption key, in `/etc/rallar`                                                                  | `database-backup.env`                      | `database-backup.env`, the same one unless written by hand     | no restore at all                                                                                                                                             |
| Server settings, in `/etc/rallar`                                                                                     | `api-v1.env`                               | `relic-hunter-server-v1.env` and `ar-eye-hunter-server-v1.env` | the deploy refuses; see [Without the environment file](#without-the-environment-file)                                                                         |
| Addresses of the alerts, in `/etc/rallar`                                                                             | `alerts.secrets.env`, when it exists       | the same                                                       | the next rollout from GitHub brings them, when they are saved there                                                                                           |
| Further secret settings, such as the TURN credentials and the [administrator](./hosted-accounts.md), in `/etc/rallar` | `api-v1.secrets.env`, when it exists       | -                                                              | set each one again; the TURN credentials with `13-configure-metered-turn.sh`. The next rollout from GitHub brings the [invitation code](./hosted-accounts.md) |
| `/root/.ssh/authorized_keys`                                                                                          | with the public key of the deploy workflow | with its own                                                   | GitHub cannot roll out; make a new key pair and renew the secret                                                                                              |
| Access                                                                                                                | the Hetzner project, the domain's DNS      | the same                                                       | no new server, or nobody reaches it                                                                                                                           |

Also **keep the server's address**. In the Hetzner console, under **IPs**, **Primary IPs**, turn off the deletion of each
server's IPv4 address together with its server. A new server in the same location can then take the address over, and
no DNS record has to change. An address that is kept costs € 0.50 a month without VAT, used or not, and moves only within its
location ([price](https://docs.hetzner.com/general/infrastructure-and-availability/ipv4-pricing/),
[rules](https://docs.hetzner.com/cloud/servers/primary-ips/faq/), read on 2026-12-30).

Caddy gets new certificates by itself, and the replica link certificates are made by the deploy.

## Set it up

Once, for both servers, in a browser. Nobody signs in to a server.

1. In the Hetzner console make a project for the backups alone: a key there reaches every bucket of its project. In it,
   create a bucket in another location than the servers, with **Object Lock** on. That makes it keep a deleted backup, so
   that one can still be brought back. Set no default retention. The servers themselves tell the bucket to remove
   deleted backups after 14 days.
2. In that project, create an S3 access key.
3. Make an encryption key: 64 random letters and digits from a password manager. It is never changed afterwards.
4. Fill this in, and keep it in the password manager **first**: GitHub never shows a secret again, and without the
   encryption key every backup is lost.

   ```text
   RALLAR_BACKUP_S3_ENDPOINT=<location>.your-objectstorage.com
   RALLAR_BACKUP_S3_REGION=<location>
   RALLAR_BACKUP_S3_BUCKET=<bucket>
   RALLAR_BACKUP_S3_ACCESS_KEY=<access key>
   RALLAR_BACKUP_S3_SECRET_KEY=<secret key>
   RALLAR_BACKUP_ENCRYPTION_KEY=<encryption key>
   ```

5. Save the same text as the GitHub secret `RALLAR_DATABASE_BACKUP_SETTINGS`, in the environment `production`.
6. The next rollout of each server turns its backups on: a merge to `main` that changes the server, or by hand **Deploy Hetzner
   Controller** with the action `rollout` for the API and **Deploy Hetzner Games** for the games. This once, PostgreSQL
   restarts while the servers are stopped.
7. After a quarter of an hour `./07-status-controller.sh` shows `healthy` under "Database backups", with a first backup. When
   the [alerts](./hosted-server-alerts-runbook.md) are set up, they say so when it does not.
8. [Practise](#practise). A backup nobody has restored is a hope.

Both servers use the same text; each has a folder of its own in the bucket. Every rollout writes it to
`/etc/rallar/database-backup.env`. Without the secret a rollout leaves that file as it is, so a file written by hand works too.

- **A setting is missing or wrong**: the rollout says which one and ends before it builds or stops anything. So does every
  later one, until the secret is correct or deleted.
- **A new access key, or another bucket**: change the secret. In another bucket a new set of backups begins; keep the old
  bucket for 14 days.
- **Another encryption key** is refused, because the server could not read its backups any more. To begin anew with one,
  name a new bucket as well and remove the file on each server first.
- **To stop**: delete the secret, remove the file on the server, and roll out. The backups in the bucket stay.

When the storage does not take the rule for deleted backups, `journalctl -u rallar-database-backup` says so after each
backup, and the bucket grows until somebody adds the rule. A bucket that has rules already keeps its own.

## A server is lost

Do these in order. Working in `tmux` keeps a command running when your connection drops.

1. **Turn the old server off** in the Hetzner console, or delete it, and keep its address. If it ran on, both servers would
   copy into the same backups and spoil them.
2. **Create an Ubuntu 24.04 server**, as large as the old one. Then give it the address:
   - In the same location: turn the new server off, take the kept primary IPv4 address from the old server, assign it to the new one,
     and turn it on.
   - When that location is lost or the address is gone: point the DNS records of the server at the new address **now**. The deploy asks
     for certificates, and gets them only when the names lead to this server. Players follow as their DNS answer expires,
     so keep the lifetime of the records at 5 minutes.
3. **Prepare it.** Copy the scripts to this one server, from the root of the repository on your own computer. Do not use the loop in the
   controller README: it replaces the scripts on every live server.

   ```sh
   server=<address of the new server>
   ssh root@"${server}" 'mkdir -p ~/rallar-controller'
   scp -r scripts/hosted-rallar/controller/. root@"${server}":~/rallar-controller/
   ssh root@"${server}"
   ```

   After the address moved, your SSH refuses the server with `REMOTE HOST IDENTIFICATION HAS CHANGED`, because a new server has a
   new host key. Remove the old key with `ssh-keygen -R "${server}"`, also for the server's name, and connect again. Compare
   the fingerprint it shows with the one that `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` prints in the server's console at Hetzner.

   On the server, in `~/rallar-controller`, run `chmod +x *.sh`, set `RALLAR_CONTROLLER_ROLE`, and run `./01-install-runtime.sh`.
   Put the kept files of **this** server back: those in
   `/etc/rallar` owned by root with mode `0600` (`database-backup.env` is the text of `RALLAR_DATABASE_BACKUP_SETTINGS`), and the workflow's line in `/root/.ssh/authorized_keys`.
4. **Restore the database:**

   ```sh
   ./23-restore-database.sh
   ```

   When the last copied change is less than 5 minutes old, it refuses until you have checked step 1 and add `--old-server-is-off`.
   It ends with the time of the last change in the database: compare it with when the server was lost.
5. **Deploy**, at the commit that ran before if you know it. A newer commit applies its migrations; do not deploy an older
   one than the database's.

   ```sh
   RALLAR_INSTALL_PLAYWRIGHT=0 RALLAR_REPO_REF=<commit> ./02-deploy-controller.sh
   ```

   `RALLAR_INSTALL_PLAYWRIGHT=0` leaves out the browser that only test runs use. The deploy asks the servers for an answer
   the moment it has started them. If it ends there with `Couldn't connect to server`, everything is in place and they
   were still starting: go on with the next step.
6. **Check it as a player.** `./03-smoke-controller.sh` must pass, and then open one game in a browser and join a room.
7. **Tell GitHub**, or it refuses the server at its next rollout: a new server has a new host key. Print it on the server, with the
   value of `HETZNER_HOST`, or `relic.rallar.intactss.com` for the games server:

   ```sh
   printf '<host> %s\n' "$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
   ```

   - API server: `HETZNER_KNOWN_HOSTS`, and `HETZNER_HOST` when it is an address that changed.
   - Games server: `HETZNER_GAMES_KNOWN_HOSTS` alone. Its address is a name in `deploy-hetzner-games.yml`, which follows
     the DNS.
8. Look at the status after a quarter of an hour: `healthy`, with a new backup.
9. **Set the alerts up again**: the next rollout from GitHub does it when the alert secrets are saved, otherwise
   `./24-configure-alerts.sh` ([alerts runbook](./hosted-server-alerts-runbook.md#set-up)).

If you deployed before you restored, the backups are safe, because pgBackRest refuses to mix two databases. Restore with
`--replace-existing-database`, then roll out.

### When the restore fails

It says what is wrong and puts back what was here before, also after Ctrl-C or a lost connection. On a server that had
its servers, `./05-start-controller.sh` starts them again. Once the restored database has begun a new history in the backups,
right after PostgreSQL has read all changes, the restore can only go on, and Ctrl-C does nothing any more.

What it says before `==> Reading the WAL files` is about the settings or a backup, and what it says after that is about the
files with the changes since:

- `cannot be read with`: a wrong key, bucket or address in `database-backup.env`, or the storage does not answer.
- An error before that line, about a checksum, decompression or a missing file: that backup is damaged. Take an older one from
  `pgbackrest info`: `--backup <label>`. It also ends at the newest change, only later.
- `[058]`: the newest backup is not part of the history to restore. Take an older one with `--backup`; see also
  [Two servers copy](#two-servers-copy).
- `The stored WAL file … is damaged` and `could not restore file … from archive`: an older backup stops at the same file. Restore to just before it:
  add `--to-time` with the time after `It had read the changes up to (UTC)`. If that says `the backup itself`, nothing was
  saved between the backup and the file: take the backup before it with `--backup`, and it names a time.
- `could not restore file … from archive` without `is damaged`: the storage went away, so run the same command again.
- `recovery ended before configured recovery target was reached`: nothing was saved after the time you gave, or a WAL file
  before it is missing, which the lines above it then say. Give an earlier time.

A restore can also end well and say `The WAL file … is not in the storage, but later ones are`. It then has everything up to
that file, and nothing after it. When there is a backup from after the gap, restore that one: without `--backup` and `--to-time`.

When the script itself was killed or the machine restarted during the restore, nothing was put back. **Run the same restore
again**, with `--replace-existing-database`, and with `--old-server-is-off` when it asks for that. Do not move the folder
`main.before-restore-<time>` back by hand: the half restored database may have begun a new history in the backups already, and
the next restore would follow that one. To have the database of before again, see "Back to the database with the mistake" below.

## The database is damaged

The server works, but PostgreSQL does not start and its log speaks of damaged data. Look in the Hetzner console that no
second server with this role runs. Then, on this server:

```sh
export RALLAR_CONTROLLER_ROLE=api      # or games
./23-restore-database.sh --replace-existing-database --old-server-is-off
./08-rollout-controller.sh
```

This restores the newest copied change. The damaged database is kept in `main.before-restore-<time>`. `--old-server-is-off` is
needed because a database that does not answer cannot say that the newest copies are its own.

## Undo a mistake

This puts the whole database back to a moment, and loses everything saved after it. On the running server:

```sh
export RALLAR_CONTROLLER_ROLE=api      # or games
./23-restore-database.sh --to-time '2026-12-29 14:05:00' --replace-existing-database   # UTC
./08-rollout-controller.sh
```

The time must be within the last 14 days and before the newest copied change. The servers stay down between the two
commands, so look at the database first if you are not sure of the moment.

- **Another moment**, earlier or later: run it again with the other time. It finds the history that was in use then.
- **Back to the database with the mistake**: the restore prints the command for it at its start and at its end. It follows the history of
  before to its end: `--replace-existing-database --timeline <number> --backup <label>`. Then roll out.
- Remove the kept folders later, because they take disk space.

## Is it working

`./07-status-controller.sh` prints `/var/lib/rallar-database-backup/status.json`, which is written each minute and holds no
secret. `state` is `healthy`, `failing` or `not-configured`; `problems` says why it fails:

| Problem               | It means                                                                | Do                                                                                                                                              |
| --------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage-unreadable`  | the storage does not answer, or a key is wrong                          | check the provider and the settings file; what waits is copied by itself afterwards                                                             |
| `wal-stalled`         | the newest copied change is more than 5 minutes old                     | the reason is in `/var/log/postgresql/postgresql-16-main.log`                                                                                   |
| `other-server-copies` | another server copies, or copied, into these backups                    | at once: [Two servers copy](#two-servers-copy)                                                                                                  |
| `wal-lost`            | the storage was away so long that changes were dropped to save the disk | nothing: a new full backup follows within a quarter of an hour. No moment between the gap and that backup can be restored                       |
| `wal-damaged`         | a stored file of changes since the newest backup is damaged             | the same                                                                                                                                        |
| `no-backup`           | there is no backup yet                                                  | `journalctl -u rallar-database-backup`                                                                                                          |
| `backup-overdue`      | the newest backup is more than 26 hours old                             | the same                                                                                                                                        |
| `verification-failed` | a stored backup is damaged, or the backups could not be read back       | the same log says which. Remove a damaged one as below; a new one is taken within half an hour. The rest is tried again each quarter of an hour |
| `database-unreadable` | PostgreSQL does not answer on this server                               | `systemctl status 'postgresql@*'`                                                                                                               |

A `checkedAt` that is more than 5 minutes old means that the minute job itself has stopped. The rest is then no longer
true; `07-status-controller.sh` says `OUT OF DATE`.

While the storage is away, PostgreSQL keeps what is not copied yet. When that reaches a tenth of the whole disk, pgBackRest
drops the oldest. So keep more than a tenth of the disk free: on a fuller one PostgreSQL can run out of space first, and
then it stops. `waitingWal` shows how far that is.

On the server, `pgbackrest` runs as `postgres`; the stanza is `rallar-api` or `rallar-games`:

```sh
cd / && runuser -u postgres -- pgbackrest info
cd / && runuser -u postgres -- pgbackrest --stanza=rallar-api expire --set=<label>   # removes a damaged backup
```

### Two servers copy

PostgreSQL begins a new history, a timeline, with each restore, and the next restore follows the newest one. If two servers
copy, that can be the wrong one.

1. Decide which server is the right one. Turn the other one off. If this is the old server and the new one is in use, that was all.
2. If the other one began the newer timeline, a restore for practice without `--drill` for example, remove its part on the
   right server. A name that begins with `00000002` is of timeline 2:

   ```sh
   backups() { (cd / && runuser -u postgres -- pgbackrest --stanza=rallar-api "$@"); }
   backups info                               # its backups: "wal start" begins with its timeline
   backups repo-ls archive/rallar-api/16-1    # its folders and its .history file
   backups expire --set=<label>               # each of its backups
   backups repo-rm --recurse archive/rallar-api/16-1/0000000200000000
   backups repo-rm archive/rallar-api/16-1/00000002.history
   ```

3. Within a minute the status is `healthy` again.

If the right server is lost before that, `./23-restore-database.sh --timeline 1` follows its timeline all the same.

### A new PostgreSQL major version

Not supported yet. The settings expect one PostgreSQL 16 on the server: a rollout refuses a server with two, before it stops
anything, and a backup restores only into the major version it was made with. Ubuntu 24.04 stays on 16. An upgrade needs a
change of these scripts first.

## Without the environment file

The database has the accounts and everything saved, but its password was in the lost file. Give it a new one, and write a
file with new secrets, after the restore and before the deploy (API server):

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

Twice a year, and after a change of PostgreSQL or pgBackRest. The real server stays on and is not touched: leave its power,
its address, the DNS and the GitHub secrets alone. Note the time after each step; the goal is 4 hours for all of them.

1. Create a server for an hour, as large as the real one, with an address of its own.
2. Prepare it as in step 3 of [A server is lost](#a-server-is-lost), with the address of this new server, and
   without `api-v1.secrets.env` and the workflow's line.
3. Restore. `--drill` keeps this server from ever copying into the real backups:

   ```sh
   ./23-restore-database.sh --drill
   ```

4. Deploy, under names that exist on this server alone, so that Caddy asks nobody for certificates of the real names:

   ```sh
   rm /etc/rallar/database-backup.env
   export RALLAR_API_HOST=api.localhost RALLAR_BLACKBOX_HOST=blackbox.localhost     # API server
   export RALLAR_RELIC_HOST=relic.localhost RALLAR_AR_EYE_HOST=ar-eye.localhost     # games server
   RALLAR_INSTALL_PLAYWRIGHT=0 RALLAR_REPO_REF=<commit> ./02-deploy-controller.sh
   CURL_CA_BUNDLE=/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt ./03-smoke-controller.sh
   ```

5. Write down how long each step took and what the last change was. Then delete the server.

A practice server does not go live. If it has to, restore again on it without `--drill`.
