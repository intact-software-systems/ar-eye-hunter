# Server handbook

For the person who runs the live servers, when something is wrong. Start with the first look, then open the section that
fits.

**Workflow** means: this repository on GitHub, **Actions**, choose the workflow on the left, **Run workflow**. It works in a
phone's browser. A field for a commit wants all 40 characters: **Code**, then the number of commits above the files, then
the copy button beside the commit.

**The commit that ran last** stands in the log of the newest run that rolled out, green or red: `Rollout complete: … -> <commit>`. A run
without that line did not finish a rollout, so look one further back. Do not take the commit of a green run: it may have rolled out nothing. For all 40
characters, open `github.com/intact-software-systems/ar-eye-hunter/commit/<commit>`.

**Sign in** means, with `games` in both places for that server:

```sh
ssh root@api.rallar.intactss.com
cd ~/rallar-controller && export RALLAR_CONTROLLER_ROLE=api
```

## First look

1. Open these on the phone. Text that begins with `{` is good; its `build.id` is the commit that runs.

   | Address                                                                            | Players who need it                                            |
   | ---------------------------------------------------------------------------------- | -------------------------------------------------------------- |
   | [api.rallar.intactss.com/api/time](https://api.rallar.intactss.com/api/time)       | Grumpy Town, Dropworks, Rallar Table, Fjordfall, AR Eye Hunter |
   | [relic.rallar.intactss.com/api/time](https://relic.rallar.intactss.com/api/time)   | Relic Hunters                                                  |
   | [ar-eye.rallar.intactss.com/api/time](https://ar-eye.rallar.intactss.com/api/time) | AR Eye Hunter                                                  |

2. Look under **Actions**. A rollout stops the servers for some seconds: before the shorter stop they answered again after 9 to 13 seconds, and players were away longer. It takes longer when it changes the database. Wait for its end.
3. For the API, run the workflow **Deploy Hetzner Controller** with `action` = `inspect` and `ref` = the newest commit on `main`.

   | The step "Inspect reviewed source on controller" | It means                                                                                                                                                                            |
   | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | is green, both API values under `health` are 200 | the API works: [One game is down](#one-game-is-down)                                                                                                                                |
   | is green, one of those values is not 200         | an API server answers with an error: [Everything is down](#everything-is-down), step 3                                                                                              |
   | says `evidence: database`                        | PostgreSQL does not answer: [Postgres](./hosted-server-alerts-runbook.md#postgres)                                                                                                  |
   | says `evidence: health probe`                    | an API server or the public address does not answer: [Everything is down](#everything-is-down)                                                                                      |
   | cannot connect                                   | open `/api/time`. It answers: only GitHub's key or host key is refused, and players notice nothing. It does not: [Machine silent](./hosted-server-alerts-runbook.md#machine-silent) |

4. The same workflow with `action` = `logs` shows the API's last 30 minutes, at most 500 lines.

The other machines have no such actions: sign in and run `./07-status-controller.sh`. When only test runs fail, run **Manage Hetzner
Headless Browsers** with `check-access`: it says whether the control server accepts GitHub's key.

## Everything is down

1. `/api/time` of the API does not load at all: [Machine silent](./hosted-server-alerts-runbook.md#machine-silent). If the machine is
   lost: [here](#the-database-is-damaged-or-the-machine-is-lost). An error 502 or 503 means that the machine works and its servers do not. Go on.
2. Run `inspect`. For `database`, sign in and follow [Postgres](./hosted-server-alerts-runbook.md#postgres). **Do not roll out**: the
   servers would stay stopped until a later rollout succeeds.
3. For `health probe`, look at the newest rollout under **Actions**. If it says `stays stopped`: [A server stays stopped](#a-server-stays-stopped).
   Otherwise read `logs`, then sign in and run `./06-restart-controller.sh`: it starts the build that is there. Good is `Controller services started.`
   If you cannot sign in: **Deploy Hetzner Controller**, `action` = `rollout`, `ref` = the commit that ran last. Good is a green run and that commit under
   `/api/time`.
4. It started with a release: [A release made it worse](#a-release-made-it-worse). Otherwise sign in:
   [API server](./hosted-server-alerts-runbook.md#api-server).

## One game is down

- **Relic Hunters or AR Eye Hunter**, and its own address does not answer: sign in to `games` and run `./06-restart-controller.sh`, or run
  **Deploy Hetzner Games** with the commit that ran last there (its rollouts are in that workflow and in **Deploy Web + API**). Good is
  `Controller services started.` or a green run. Otherwise: [Game server](./hosted-server-alerts-runbook.md#game-server).
- **Any other game**, or the address answers: the fault is in the game's page. If it began with the last **Deploy Web + API**,
  [go back with the page](#a-games-page). If no page loads, look at [Cloudflare's status](https://www.cloudflarestatus.com/).

## Players are thrown out or cannot sign in

- **Everybody once, a moment ago**: a rollout or a restart. The pages reconnect by themselves.
- **Again and again, or nobody can sign in**: run `inspect`, then `logs`. Joining and saving hang although all is green:
  [Queue](./hosted-server-alerts-runbook.md#queue).
- **"Too many attempts"**: that player waits a minute.
- **"Wrong username or password"**, for one player: Relic Hunters has accounts of its own. A forgotten password
  cannot be reset; the player makes a new account.

## Nobody can make an account

| The game says                            | Do                                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| "This invitation code does not work"     | send the current code. If you changed the GitHub secret, run **Deploy Hetzner Controller** with `rollout`: only then it counts |
| "New accounts cannot be registered here" | the server has no code: [set it](./hosted-accounts.md#set-the-code), then the same rollout                                     |

AR Eye Hunter and Relic Hunters make no accounts; [the accounts page](./hosted-accounts.md) says where theirs come from.

## A release made it worse

### The API: take the last update back

1. **Undo API Update**, and choose `undo`. It brings back the build that ran before, and holds later ones: merges do not reach the API until you
   release the hold. Every player loses the connection for some seconds, as at each rollout. When another rollout runs, it waits for that one.
   The server keeps that build, so nothing is downloaded: 9 to 15 s on a test machine. The page says when the build had to be made again; that takes some minutes.
2. Good is a green run. Its page says from which commit to which the API went. Join a room to check. Still bad: `undo` once more goes one update further back.
   Start it only once for each update: two runs of `undo` are two updates back.
3. Repair `main`: open the faulty pull request, **Revert**, and merge that. Merge nothing else until step 4: each merge still publishes the web pages, and after
   some days of merges the newer pages meet the older API.
4. Only after the repair: **Undo API Update** with `release the hold`. The newest commit of `main` goes to the API at once, without a distributed test.
   Without the repair that is the bad update again.

What the page of the run can say instead:

| It says                                   | Do                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "There is no earlier rollout to go back"  | The server notes each rollout that completes, and knows none before the one that runs. Nothing was changed. Revert on `main` and merge; when the page says that an earlier hold stays, `release the hold` after that                                                                                                            |
| "changed the database in a way"           | The build before may not be able to use the database any more; the page names the migration and why. Nothing was changed. A revert does not bring back what a migration removed; that needs a new migration. Revert or repair on `main` and merge; when the page says that an earlier hold stays, `release the hold` after that |
| "could not tell whether"                  | The server could not judge the migrations. Nothing was changed. Start `undo` once more; when it says the same, revert or repair on `main` and merge                                                                                                                                                                             |
| "The undo failed"                         | The hold stays. Look at `/api/time`, then start `undo` again: it completes the same undo and goes no further back. A server that does not start: [A server stays stopped](#a-server-stays-stopped)                                                                                                                              |
| nothing, or the run was cancelled or lost | Look at `/api/time` first, and again after some minutes: the server may still complete what it began. Then start the same action again only when the commit has not changed                                                                                                                                                     |
| "the rollout of … failed"                 | After `release the hold`: the hold is gone. Look at `/api/time`, then start **Deploy Hetzner Controller** with `rollout`                                                                                                                                                                                                        |
| "API rollouts are on hold"                | On the page of another workflow: that run did not reach the API. A run of a push is green all the same; a run that somebody started is red. Nothing is broken. To let other commits in, release the hold                                                                                                                        |

With Cloudflare TURN on, the button cannot go back to a build from before that mode existed: that build refuses the setting, so the undo fails. Then first
[take the Cloudflare values away](../scripts/hosted-rallar/controller/README.md#switching-to-cloudflare-turn), and start `undo` again.

The button leaves two things as they are. **The database**: a build from before may not read what a newer one saved. **The web pages**: they stay on the
newer release, and a newer page can refuse an older API. Then [take the page back too](#a-games-page).

### The API while GitHub is away

Sign in and run the same script. It needs neither GitHub nor a download while the server still has the build, as it normally has for the last update.
A second undo right after it mostly has its build too:

```sh
./25-undo-api-rollout.sh undo
```

Good is `The API went back from`. `The server did not have that build any more` means that it must download: then it fails until GitHub and the
packages can be reached, and the running build goes on. `./25-undo-api-rollout.sh release the hold` needs GitHub, so wait with it. `Controller mutation already in progress` means that another
rollout runs: wait and start again.

### The games server

1. Hold the automatic update: **Settings**, **Secrets and variables**, **Actions**, **Variables**: `GAMES_SERVER_AUTOMATIC_UPDATE` = `off`.
2. **Deploy Hetzner Games** with the full commit: the last one of `main` before the fault, and none older than `f79f67a02`.
3. Check `/api/time`, and join a room.
4. Revert the faulty pull request. Just before you merge that, delete the variable, so that the merge rolls out.

### A game's page

In the Cloudflare dashboard, open the game's Worker and roll back to an earlier deployment. The next **Deploy Web + API** replaces it, so revert on
`main` too.

More: [the API](../scripts/hosted-rallar/controller/README.md#going-back-on-the-api) and
[the games](../scripts/hosted-rallar/controller/README.md#github-action-games-server-rollout).

### A server stays stopped

The rollout's database change did not finish. Roll the same commit out once more; when it came from an undo, start `undo` again, which does that. If that fails too, an older commit alone does not help:

1. Hold the automatic update. API: **Actions**, **Run Hetzner Supported Distributed Manifests**, the menu **…**, **Disable workflow**, and cancel
   its runs that wait. Games server: the variable [above](#the-games-server).
2. Sign in and [look whether there are backups](#the-database-is-damaged-or-the-machine-is-lost). Without them there is no tested way back: change
   nothing, keep `~/rallar-controller-rollout.log`, and get help.
3. Restore the minute before the first failed rollout, in UTC. **Everything saved after that minute is lost**, for every game on that server:

   ```sh
   ./23-restore-database.sh --to-time '2026-12-29 14:05:00' --replace-existing-database
   ```

   Good is `Restored in`. It then names `./08-rollout-controller.sh`: do not run that, because it takes `main` and the failing change again.
4. Roll out the commit that ran last from GitHub: **Deploy Hetzner Controller** with `rollout` and that commit as `ref`, or **Deploy Hetzner Games**.
   Then repair `main`, and let the automatic update in again. While API rollouts are on hold, the server takes only the held commit: `release the hold` lets
   the others in, and comes after the repair.

## The disk is full

PostgreSQL stops on a full disk, so nobody can play. Sign in, run `df -h /`, and follow [Disk](./hosted-server-alerts-runbook.md#disk).
On `api` up to three builds of about 1 GB each are normal: the running one, and what an undo returns to.
When there is room again: `systemctl restart postgresql`, then `./06-restart-controller.sh`. Good is
`Controller services started.`

## The database is damaged or the machine is lost

A restore is only possible if backups were on; they are off until someone [sets them up](./database-backup-runbook.md#set-it-up).
`./07-status-controller.sh` says it under "Database backups". For a lost machine, look for its `database-backup.env` in the password manager.

- **Backups were on**: do the steps of the restore runbook in order: [damaged](./database-backup-runbook.md#the-database-is-damaged) or
  [lost](./database-backup-runbook.md#a-server-is-lost). Where it says `./08-rollout-controller.sh`, roll out the commit that ran last from GitHub.
- **They were off, and the machine is lost**: all accounts and saved games are gone, and you start with an empty database. Follow
  [lost](./database-backup-runbook.md#a-server-is-lost) without steps 4 and 8, and do not put back `api-v1.env` (on `games`: the two files
  `…-server-v1.env`): the deploy makes new ones. For the API, then run **Deploy Hetzner Controller** with `rollout`, which brings the invitation code,
  and [name the administrator](./hosted-accounts.md#name-the-administrator) again.
- **They were off, and the database is damaged**: there is no tested way. Change nothing, keep the files, and get help.

## An alert arrived

Alerts come only after they are [set up](./hosted-server-alerts-runbook.md#set-up) on a machine. Open the link in the
message; it leads to the right section of the [alerts runbook](./hosted-server-alerts-runbook.md). The name in brackets is the machine.

## A certificate expires

Players notice nothing until its end. Sign in within days: [Certificate](./hosted-server-alerts-runbook.md#certificate).

## Strangers misuse the service

1. **Replace the code**: 24 letters and digits from a password manager. Save it as the secret
   `RALLAR_BLACK_BOX_INVITATION_CODE` (**Settings**, **Environments**, **production**) and run **Deploy Hetzner Controller** with `rollout`.
   Good is a green run, and the old code is refused.
2. **Close new accounts**: do the same and give the code to nobody. To close them fully:
   [When the code spreads](./hosted-accounts.md#when-the-code-spreads).
3. **In a room**, its owner can remove a player where the game offers it.
4. **Last resort**: sign in, `./04-stop-controller.sh`. All games on that server stop. `./05-start-controller.sh`, or the next rollout,
   starts them again.

## Regular chores

- **After a merge**: the runs of `main` are green. A red one: [what to do](../scripts/hosted-rallar/controller/README.md#the-automatic-update-of-the-api).
- **Each month, once backups are on**, on `api` and `games`: `./07-status-controller.sh` says `healthy` under "Database backups" and shows no `WARNING`.
- **To switch to Cloudflare TURN**: first roll out the code, then add both Cloudflare secrets and run **Deploy Hetzner Controller** again. The automatic
  update does not copy them: [the order](../scripts/hosted-rallar/controller/README.md#switching-to-cloudflare-turn).
- **After a change in `/etc/rallar`**: renew [the copy in the password manager](./database-backup-runbook.md#before-you-need-it).
- **Twice a year, once backups are on**: [practise a restore](./database-backup-runbook.md#practise).
- **Once a year at least**: roll out `api` and `games`, so that their internal certificates are renewed.
- **Now, once**: sign in from the phone, and open the Hetzner console and Cloudflare there.

## Never

- Roll out while PostgreSQL does not answer or the disk is full.
- Let an old and a new server run at once, or change the backups' encryption key.
- Delete files in `pg_wal`, or the build that the servers run from.
- Run an old run of **Run Hetzner Supported Distributed Manifests** again: it can take the API back.
- Put a code, a key or a log from a server into an issue, a pull request or a chat. This repository is public.
