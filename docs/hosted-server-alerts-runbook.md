# Hosted Server Alerts Runbook

Each hosted machine checks itself every 15 seconds and sends one message when something is wrong and one when
it is over. A service outside the machines sends a message when a machine is silent. This page says what each
message means for players and what to do first.

Run the commands on the machine the message names in brackets (`api`, `control` or `games`), as `root` in
`~/rallar-controller`, with `RALLAR_CONTROLLER_ROLE` set to that name.

## First look

```sh
./07-status-controller.sh        # services, open faults, memory, recent logs
systemctl list-jobs              # is something starting or stopping now?
journalctl -u rallar-alerts -n 50 --no-pager
```

A message during a rollout or a fault run is expected when a server was away for more than a minute.
`18-fault-api-replica.sh` stops a server on purpose. Wait for the message that it is over before you act.

## Limits

| Alert                                                      | Limit                               | Why this limit                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A server, PostgreSQL or Caddy does not answer              | 60 s                                | A rollout stops the servers for 9 to 13 s, and starting takes some seconds more. Four times that is quiet in every normal rollout and still tells within 2 minutes.                                                                                                             |
| [Certificate](#certificate)                                | 10 days before its end              | Caddy renews when a third of the lifetime is left: 30 days of 90, 21 of the [64 days](https://letsencrypt.org/2026/10/07/64-day-certs.html) from February 2027, 15 of the 45 days from 2028. At 10 days renewal has failed for at least 5 days, and there is time to repair it. |
| [Connections](#connections)                                | 60 % of `max_connections`, for 60 s | Three API servers keep up to 6 configured connections each (`database` in `defaults-config.json`), and a local run counted 21. Ubuntu's PostgreSQL allows 100. At 60 something opens connections it does not close, and 40 are left for the repair.                             |
| [Queue](#queue)                                            | an entry due for 60 s, for 60 s     | A request waits at most 30 s for its queue entry (`RALLAR_APP_INBOX_WAIT_MAX_ELAPSED_MS`). An entry that waits twice that failed for its player already. A rollout holds entries up for 13 s.                                                                                   |
| [Memory](#memory)                                          | 90 % without the cache, for 3 min   | A rollout builds the pages on the machine and needs more for a short time.                                                                                                                                                                                                      |
| [Disk](#disk), [files](#inodes)                            | 85 %                                | A build takes about 1 GB and about 70,000 files. On a disk of 40 GB with Ubuntu's usual number of files, 15 % is room for about six builds. Files run out about as early as space, because a build's files are small.                                                           |
| [A machine is silent](#machine-silent), set at the service | 1 ping a minute, 3 minutes of grace | A restart of the machine for an update takes about a minute.                                                                                                                                                                                                                    |

A fault is over after 5 good minutes, so a server that crashes again and again sends one message and not many.
The message that it is over comes that much later and says when it became good. To see at once whether a repair
worked, ask the server itself: `curl -i http://127.0.0.1:8080/api/config`.
While PostgreSQL is away the servers send no message of their own, because they cannot work without it.

## Machine silent

The outside service has heard nothing for 4 minutes. **Players:** when it is `api`, nobody can play the four
games on the shared server. When it is `games`, Relic Hunters and AR Eye Hunter are down. When it is `control`,
players notice nothing.

1. Open the public address of the API, `/api/config`. If it answers, only the alerts stopped: sign in and run
   `systemctl status rallar-alerts`.
2. If it does not answer, open the machine in the hosting console. If it is off, start it. If it is on and you
   cannot sign in, use the console's own screen, then restart it.
3. If the machine is lost, build a new one with `scripts/hosted-rallar/controller/README.md`, from "Copy
   Scripts To The VM", and restore the database.

When the service reports a failure and not silence, its text holds messages that could not be delivered: act on
those, then check the address in `/etc/rallar/alerts.secrets.env`.

## API server

`API server <port> does not answer`. **Players:** nothing changes while another API server answers; Caddy sends
them there, and pages reconnect by themselves. With all of them down nobody can play.

1. `./07-status-controller.sh`: does it name a store failure? Then the last rollout's migration failed. Read
   "Controlled Rollout" in the controller README before you start anything.
2. `journalctl -u 'rallar-api-v1*' -n 100 --no-pager`: why did it stop? systemd starts it again after 5 s, so
   it either fails at each start or it hangs.
3. It hangs or you see no reason: `systemctl restart <unit>`. Port 8080 is `rallar-api-v1`, 8081
   `rallar-api-v1-2`, 8082 `rallar-api-v1-3`.
4. It fails since a rollout: roll the last good commit out with **Deploy Hetzner Controller**.

## Game server

The same for `rallar-relic-hunter-server-v1` or `rallar-ar-eye-hunter-server-v1`. **Players:** that game is
down, the others are not. The way back is **Deploy Hetzner Games**.

## Control server

**Players** notice nothing. Test runs do not work. `systemctl restart rallar-black-box-control`, and see
"Control Server Memory" in the controller README when it ran out of memory. This can wait for the day.

## Postgres

PostgreSQL does not answer. **Players:** nobody can sign in, join a room or save. Do this before anything else.

1. `systemctl status 'postgresql*' --no-pager` and `tail -n 50 /var/log/postgresql/*.log`.
2. Is the disk full? `df -h /`. See [Disk](#disk) and free space first; PostgreSQL does not start without it.
3. `systemctl restart postgresql`. Wait for `runuser -u postgres -- psql -c 'select 1'`.
4. The API servers start again by themselves. If one does not within a minute: `./06-restart-controller.sh`.
5. If the log speaks of damaged data, stop and do not try repairs. Copy the data folder and restore a backup.

## Caddy

**Players:** nobody can reach this machine, although the servers work.

1. `systemctl status caddy --no-pager` and `journalctl -u caddy -n 50 --no-pager`.
2. `caddy validate --config /etc/caddy/Caddyfile`, then `systemctl restart caddy`.

## Certificate

**Players:** nothing yet. When the certificate ends, browsers refuse to connect. The message says when.

1. `journalctl -u caddy --since '7 days ago' --no-pager | grep -iE 'renew|obtain|acme|error'`.
2. Usual reasons: the name no longer leads to this machine, port 80 or 443 is closed, or a limit of the
   certificate authority. Repair it, then `systemctl reload caddy`. Caddy tries again by itself.

## Connections

**Players:** nothing yet. At the limit new requests fail.

1. Who holds them:
   `runuser -u postgres -- psql -c "select usename, state, count(*), min(state_change) from pg_stat_activity group by 1, 2 order by 3 desc"`.
2. Restart one API server at a time and look again. If the number falls, keep the logs for the repair.

## Queue

An entry in the queue is due and no server takes it. **Players:** joining, inviting and saving time out,
although the servers answer.

1. What waits:
   `runuser -u postgres -- psql rallar_api_v1 -c "select ri_type_id, ri_status, count(*), min(created_ts) from resource_inbox where ri_status in ('NEW', 'RETRY') group by 1, 2"`.
2. `journalctl -u 'rallar-api-v1*' -n 200 --no-pager | grep -iE 'queue|circuit|error'`.
3. Restart the API servers one at a time. If the number falls, they had stopped taking entries: keep the logs.
4. If one entry stays and new ones pass, players are fine. Do not delete it: it shows what no server can take.

## Memory

**Players:** slow answers. Linux may stop a server to free memory.

1. `ps -eo rss,etime,args --sort=-rss | head`. Is a rollout or a build running? Then wait for its end.
2. An API server that is much larger than the others: `systemctl restart <unit>`.
3. `dmesg -T | grep -i 'killed process'` says what Linux stopped already.

## Disk

**Players:** nothing yet. When the disk is full PostgreSQL stops and nobody can play.

1. `du -xh --max-depth=2 / 2>/dev/null | sort -h | tail -20`.
2. Old builds: `ls /opt/rallar/releases`. A rollout removes those that nothing uses. Never delete the one the
   units name.
3. Logs: `journalctl --vacuum-size=500M`. Test runs: `/tmp/rallar-distributed-runs`.
4. `/var/lib/postgresql` grows: look for WAL that is kept, `du -sh /var/lib/postgresql/*/main/pg_wal`. Never
   delete files there by hand.

## Inodes

The disk has space but nearly no room for more files. The same as [Disk](#disk), and
`du -x --inodes --max-depth=3 / 2>/dev/null | sort -n | tail -20` shows where they are.

## Set up

Once for each machine. No address or key belongs in the repository, a workflow or a chat.

1. Choose where messages go and write it as an [Apprise address](https://appriseit.com/services/), for example
   `pover://<user key>@<application token>?priority=high` for Pushover.
2. At [healthchecks.io](https://healthchecks.io) make one check for each machine, named `api`, `control` and
   `games`: period 1 minute, grace 3 minutes. Give it a way to the phone, and e-mail as a second way. Copy each
   check's ping address.
3. On the machine, with the scripts of the current commit:

   ```sh
   cd ~/rallar-controller
   RALLAR_CONTROLLER_ROLE=api ./23-configure-alerts.sh   # or control, or games
   ```

   It asks for both addresses, installs Monit and Apprise, starts `rallar-alerts` and sends a test message.
4. Prove it once, on `control`, where players notice nothing: `systemctl stop rallar-black-box-control`. A message
   comes within 2 minutes. Start it again and wait for the second message. Then `systemctl stop rallar-alerts`,
   wait 5 minutes for the outside service, and start it again.

Before planned work, pause the check at the outside service and `systemctl stop rallar-alerts`. A rollout
starts the alerts again. To remove them for good: `systemctl disable --now rallar-alerts` and delete
`/etc/rallar/alerts.secrets.env`.

## How it works

`scripts/hosted-rallar/controller/rallar-alerts.sh` writes the checks of the machine's role for Monit.
`rallar-alert-check.sh` is one check and `rallar-alert-message.sh` writes and delivers the messages. A message
that cannot be delivered is kept in `/var/lib/rallar-alerts/outbox` and tried again every 15 seconds. After 5
minutes the outside service is told. When the alerts are stopped while they send a message, it can come twice. `npm run test:live-alerts` runs all of it against real servers.
