# Database backups with a tried restore

Status: in progress. The code is built; [the open slice](#open-slice) is not done. The settled choices are in
[D1471](../../docs/decisions/alm/d1471.md), the operator's page is the
[runbook](../../docs/database-backup-runbook.md).

## Problem

A server machine can be lost with its disk. The first production release (up to 50 invited players, the four games on
the shared API server) may then be down for at most 4 hours and may lose only minutes of saved work. There is no
standby server. All production additions together may cost at most 20 euros a month.

So the database needs a continuous copy off the machine, and a restore that has been carried out and measured.

## Outcomes

1. Every change reaches storage off the machine within about a minute, also when the players do nothing.
2. The copy is encrypted before it leaves the machine, is kept for 14 days and expires by itself.
3. A restore onto a new, empty machine, to the newest state or to a point in time, is one command and one page.
4. The restore is proven by a test that loses a machine, and measures what was lost and how long it took.
5. A server without backup settings rolls out as before, and says that backups are not configured.
6. A machine-readable status tells an alert the newest backup and the newest copied change.

## Choices

### pgBackRest, from the PostgreSQL project's own package archive

Read on 2026-12-29:

| Tool                    | Maintained                                                                                                               | On Ubuntu 24.04                                | Encrypts before upload       | Bounds the disk | Verdict                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ---------------------------- | --------------- | ---------------------------------------------------------------------- |
| pgBackRest 2.60.2       | Stopped in April 2026, resumed in May with several sponsors; five feature and fix releases since, the last on 2026-12-21 | `apt.postgresql.org` 2.60.2; Ubuntu's own 2.50 | yes, AES-256                 | yes, a setting  | chosen                                                                 |
| WAL-G 3.0.10            | yes, 2026-11-18                                                                                                          | a binary from GitHub, no package               | yes                          | none found      | second choice: no package updates; no disk limit found                 |
| Barman 3.19 (cloud)     | yes                                                                                                                      | Ubuntu 3.10, PostgreSQL archive newer          | no, only on the storage side | none found      | the storage provider would hold readable data                          |
| plain `archive_command` | -                                                                                                                        | -                                              | our own code                 | our own code    | base backups, encryption, expiry, checks and restore would all be ours |

- The minimum is 2.59.3. Earlier releases did not check for a failure of the random generator when they made an
  encryption key (the project's advisory of 2026-10-04). Ubuntu's 2.50 is older, so it is not used.
- The package comes from `apt.postgresql.org`, whose signing key Ubuntu's `postgresql-common` already carries. Only
  the package `pgbackrest` may come from there; PostgreSQL itself stays Ubuntu's.
- If pgBackRest stops again, WAL-G is the way out. The two share no format, so a change starts with a new full backup.

### One copy of the whole PostgreSQL server

pgBackRest copies the whole PostgreSQL cluster. The same setup therefore covers the API's database and, on the games
machine, both game databases. Each role has a folder of its own in the bucket.

### A full backup each day, 14 days

A daily full backup keeps the restore short and leaves no backup that depends on another. The write-ahead log (WAL,
PostgreSQL's record of every change) since the oldest kept backup stays with it, so each moment of the last 14 days
can be restored.

### A lost range is found by our own check

Tried against pgBackRest 2.60.2: when the disk limit made it drop six WAL files, `pgbackrest verify` still answered
`missing: 0` and `status: ok`. It also exits 0 when it finds a damaged backup. So the status counts the WAL files since
the newest backup itself, and reads the text of `verify`, not its exit code.

### One history per server

PostgreSQL begins a new timeline with each restore, and the next restore follows the newest one. Tried: a second machine
restored without `--drill` while the first one ran. The first one's status stayed `healthy`, and its own next restore failed
with pgBackRest's error 058. So:

- a restore refuses while another server wrote to the storage in the last 5 minutes, and names the option for a server that is off;
- the status counts only its own server's timeline, and reports a newer one, or an older one that is still written;
- a restore to a moment follows the timeline that was in use then. Tried: a second try at a later moment gave the state of
  the first try, or failed. The moment a timeline began is the time its history file was stored;
- a restore only goes forward once PostgreSQL has left recovery. Tried: Ctrl-C in that second put the old database back, while
  the new timeline was already in the storage. The status then stayed on `other-server-copies`, and the next restore refused or failed.
  A machine that restarted there and got its old folder back by hand ended the same way, so the runbook says to restore again;
- going back to the database before a restore is a restore to the end of its timeline, not a second way.

### A restore that stops early is a failure

PostgreSQL takes any failed restore command for the end of the WAL, opens the database there and reports success. Tried:
the storage went away during a restore, and 18,000 of 1,500,000 rows came back with exit status 0. So the restore command
ends with a status above 125 unless pgBackRest says that the file is not in the storage. PostgreSQL then stops, and the
restore puts back what was there.

A WAL file that is not in the storage does end the restore, because only the newest state has no next file. When later files
are there, the restore says so. Tried: without that line it ended with 300 of 577 rows and exit status 0.

A damaged WAL file has the same effect, because PostgreSQL also takes a damaged record for the end of the WAL. Tried: with some
damaged bytes pgBackRest 2.60.2 handed the file over without a complaint, and the restore ended with exit status 0 before
the damage. So the restore compares each file with the SHA-1 checksum in its stored name. The backup job reads each new file
back the same way within a quarter of an hour, and takes a new full backup when one is damaged; the daily verification
alone would have found it a day later.

The way out is a restore to just before the damaged file, so the restore names the last change it could read, from the WAL files
themselves: PostgreSQL's own answer came too late for a short restore. Tried: a restore to that moment still failed, because PostgreSQL 16
reads ahead of the changes it makes (`recovery_prefetch`). A restore to a moment turns that off.

Tried as well: when PostgreSQL stopped on such a file before systemd had read its process id, `systemctl start` waited without
end, and so did the restore. The restore therefore asks systemd itself whether PostgreSQL is still there.

### What limits the disk

PostgreSQL keeps each WAL file until it is copied. When the waiting files pass a tenth of the whole disk, pgBackRest drops the
oldest. The database keeps running, as long as more than that tenth was free; on a fuller disk it can stop first. The status says `wal-lost`, and a new full backup
follows by itself when the storage answers again.

### A minute job

PostgreSQL hands over a WAL file 60 seconds after the last one, except right after its start: measured on PostgreSQL
16.16, the first one came after 300 seconds (`checkpoint_timeout`). The status job therefore closes an overdue file.

PostgreSQL closes no WAL file when nothing was written, so an idle database and a broken copy would look alike. The
status job writes one mark into the WAL each minute. It is a log record, not a row: no table changes, and no
application code is involved.

## Costs

Hetzner Object Storage: € 6.49 a month without VAT, with 1 TB of storage and 1 TB of outgoing traffic for all buckets together. A kept
server address: € 0.50 a month each. Both read on 2026-12-30 from
[the storage page](https://www.hetzner.com/storage/object-storage/) and
[the address prices](https://docs.hetzner.com/general/infrastructure-and-availability/ipv4-pricing/).

## Open slice

**Bucket bought, first server set up, full recovery timed on a rented server.** It is done when a real server's status is
`healthy`, and the runbook's "Practise" was followed to the smoke check on a rented server, with the time of each step
written down and below 4 hours in all.

The [alerts](../../docs/hosted-server-alerts-runbook.md#database-backup) read the status.

## Acceptance

- `packages/tests/hetzner/database-backup-restore.test.ts` passes: latest state, a moment, a later moment after it, back to the
  database of before, unreachable storage, wrong keys, another role, a lost connection, Ctrl-C after the end of recovery, damaged and
  missing backups, a damaged WAL file and the restore to just before it, a missing WAL file, a lost WAL range, another server that copies, a drill, and an unconfigured server.
- The measured loss is at most two minutes, and the measured restore leaves the 4 hours to the machine itself.
