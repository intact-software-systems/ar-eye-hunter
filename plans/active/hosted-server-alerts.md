# Alerts for the hosted servers

## Problem

The first production release is for up to 50 invited players in four games on the shared API server. When a
server machine is lost, service must be back within 4 hours. One person repairs it, and does not watch a
screen. Today a fault is found when somebody looks at the status output or a player complains.

## Goal

The maintainer gets one message on the phone within minutes of a fault, with what is wrong, since when and
the first step, and one message when it is over. A rollout, which stops every API server for 9 to 13 seconds,
sends nothing. All additions to production together cost at most 20 euros a month, and this part should be
close to nothing.

## Choice

Read on 2026-12-29:

| Option                                     | Cost and limits                                                                                                                  | Judgment                                                                                                                                                                                                                                                                |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Healthchecks.io, pinged from each server   | [Free for 20 checks](https://healthchecks.io/pricing). Open source.                                                              | **Chosen for the outside check.** It notices a lost machine, a lost network and stopped alerts, with nothing open to the internet. Three checks are needed.                                                                                                             |
| UptimeRobot                                | [Free for 50 monitors, every 5 minutes](https://uptimerobot.com/pricing/).                                                       | An optional addition. It alone sees that the internet cannot reach a machine that works, such as after a firewall change. A lost machine then gives two messages.                                                                                                       |
| Better Stack                               | [Free for 10 monitors and heartbeats together; e-mail and Slack](https://betterstack.com/uptime/pricing). Paid from $29 a month. | Not chosen: the free plan has no push message, and the paid plan is over the budget.                                                                                                                                                                                    |
| Scheduled GitHub workflow                  | Free.                                                                                                                            | Not chosen. GitHub [says](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) that runs can be late or dropped under load, start at most every 5 minutes, and stop in a public repository after 60 days without activity. |
| Self-hosted monitor (Uptime Kuma, Grafana) | A machine of its own, or it is lost together with what it watches.                                                               | Not chosen: more to run than what it watches.                                                                                                                                                                                                                           |

Inside each machine **Monit** runs the checks. It is in Ubuntu 24.04 (5.33.0) and
[still released](https://www.mmonit.com/monit/changes/) (6.1.0 in November 2026). It owns the schedule, the
limits, how long a fault must last, and that each change acts once. The messages go out through **Apprise**,
also in Ubuntu, which knows more than 100 services behind one address, so the place is configuration.
Our own code is only the checks Monit cannot do, and the words.

For the phone the recommendation is **Pushover**: [$4.99 once](https://pushover.net/pricing), no subscription, a
priority that sounds at night. ntfy.sh is free, but [its terms](https://docs.ntfy.sh/terms/) exclude being the
only way for alerts. The maintainer chooses.

## Design

- `rallar-alerts.sh` writes the Monit configuration for the machine's role and the service `rallar-alerts`.
- `rallar-alert-check.sh` is one check. It only reads. What it cannot measure stays as it was, and what fails
  only because PostgreSQL is away sends no message of its own.
- `rallar-alert-message.sh` writes each message to a folder and delivers from there in the next round, so a
  message service that is away delays a message and does not lose it. Up to three messages that come together
  are sent as one. After 5 minutes without delivery it says so to the outside check, which has its own way out.
- `23-configure-alerts.sh` sets it up once per machine. A rollout then keeps it current. Without the secret
  file a rollout does what it did before, and the status output says `not configured`.
- The runbook, `docs/hosted-server-alerts-runbook.md`, has the limits and why, and a section for each alert.

## Slices

1. **Checks, messages and runbook, proven by run.** The checks for the three roles, set-up, rollout and
   status, tests in CI with stand-ins for Monit's calls, and a repeatable run against real servers.
2. **Backup too old.** Waits for the status of the database backups. It is one line in
   `print_rallar_role_checks`, one kind in `rallar-alert-check.sh`, one text and one runbook section. It needs
   from the backups: a path root can read, or a command, that gives the time of the newest finished base backup and of the
   newest archived WAL in a fixed form, what it shows before the first backup, and the age at which each is too old.

## Not covered

- That the internet cannot reach a machine which itself works: the optional outside monitor above.
- The Cloudflare Workers that serve the web apps.
- The replica link certificate. Every rollout renews it a year before its end and the status output warns.
