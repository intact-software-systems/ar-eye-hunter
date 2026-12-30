# Server handbook

For the person who runs the live servers, when something is wrong. Start with the first look, then open the section that
fits.

**Workflow** means: this repository on GitHub, **Actions**, choose the workflow on the left, **Run workflow**. It works in a
phone's browser. A field for a commit wants all 40 characters: **Code**, then the number of commits above the files, then
the copy button beside the commit.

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

2. Look under **Actions**. A rollout stops the servers for about 13 seconds: wait for its end.
3. For the API, run the workflow **Deploy Hetzner Controller** with `action` = `inspect` and `ref` = the newest commit on `main`.

   | The step "Inspect reviewed source on controller" | It means                                                                                       |
   | ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
   | is green, both API values under `health` are 200 | the API works: [One game is down](#one-game-is-down)                                           |
   | says `evidence: database`                        | PostgreSQL does not answer: [Postgres](./hosted-server-alerts-runbook.md#postgres)             |
   | says `evidence: health probe`                    | an API server or the public address does not answer: [Everything is down](#everything-is-down) |
   | cannot connect                                   | the machine is away: [Machine silent](./hosted-server-alerts-runbook.md#machine-silent)        |

4. The same workflow with `action` = `logs` shows the API's last 30 minutes.

The other machines have no such actions: sign in and run `./07-status-controller.sh`. When only test runs fail, run **Manage Hetzner
Headless Browsers** with `check-access`: it says whether the control server accepts GitHub's key.

## Everything is down

1. `/api/time` of the API does not load at all: [Machine silent](./hosted-server-alerts-runbook.md#machine-silent). An
   error 502 or 503 means that the machine works and its servers do not. Go on.
2. Run `inspect`. For `database`, sign in and follow [Postgres](./hosted-server-alerts-runbook.md#postgres). **Do not roll out**: the
   servers would stay stopped until a later rollout succeeds.
3. For `health probe`, look at the newest rollout under **Actions**. If it says `stays stopped`: [A server stays stopped](#a-server-stays-stopped).
   Otherwise read `logs`, then start the servers again: **Deploy Hetzner Controller**, `action` = `rollout`, `ref` = the commit of
   the newest green run of **Run Hetzner Supported Distributed Manifests**. Good is a green run and that commit under `/api/time`.
4. It started with a release: [A release made it worse](#a-release-made-it-worse). Otherwise sign in:
   [API server](./hosted-server-alerts-runbook.md#api-server).

## One game is down

- **Relic Hunters or AR Eye Hunter**, and its own address does not answer: run **Deploy Hetzner Games** with the commit of the newest
  green run of **Deploy Web + API**. Good is a green run. Otherwise sign in: [Game server](./hosted-server-alerts-runbook.md#game-server).
- **Any other game**, or the address answers: the fault is in the game's page. If it began with the last **Deploy Web + API**,
  [go back with the page](#a-release-made-it-worse). If no page loads, look at [Cloudflare's status](https://www.cloudflarestatus.com/).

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

Going back leaves the database as it is. An older release may not read what a newer one saved, so go back as little as possible: take the
last commit of `main` before the fault, and none older than `f79f67a02`, the first with the invitation code.

1. **Hold the automatic update**, or the next push to `main` rolls forward again.
   - API: **Actions**, **Run Hetzner Supported Distributed Manifests**, the menu **…**, **Disable workflow**. Cancel its runs that wait.
   - Games server: **Settings**, **Secrets and variables**, **Actions**, **Variables**: `GAMES_SERVER_AUTOMATIC_UPDATE` = `off`.
2. **Go back.**
   - API: **Deploy Hetzner Controller**, `action` = `rollout`, `ref` = the full commit.
   - Games server: **Deploy Hetzner Games** with the full commit.
   - A game's page: in the Cloudflare dashboard, open the game's Worker and roll back to an earlier deployment. The next **Deploy Web + API**
     replaces it.
3. **Check** that `/api/time` shows the commit, and join a room. `Controller mutation already in progress` means that another rollout
   runs: wait and start again.
4. **Repair `main`**: open the faulty pull request, **Revert**, and merge that. Then enable the workflow and delete the variable.

More: [the API](../scripts/hosted-rallar/controller/README.md#going-back-on-the-api) and
[the games](../scripts/hosted-rallar/controller/README.md#github-action-games-server-rollout).

### A server stays stopped

The rollout's database change did not finish. Roll the same commit out once more. If that fails too, an older commit does not help: sign in and read `~/rallar-controller-rollout.log`. The way back is
[Undo a mistake](./database-backup-runbook.md#undo-a-mistake), to the minute before the rollout, and then the earlier commit.

## The disk is full

PostgreSQL stops on a full disk, so nobody can play. Sign in, run `df -h /`, and follow [Disk](./hosted-server-alerts-runbook.md#disk).
When there is room again: `systemctl restart postgresql`, then `./06-restart-controller.sh`. Good is
`Controller services started.`

## The database is damaged or the machine is lost

Do the steps of the restore runbook in order: [damaged](./database-backup-runbook.md#the-database-is-damaged),
[lost](./database-backup-runbook.md#a-server-is-lost), or [undo a mistake](./database-backup-runbook.md#undo-a-mistake).

## An alert arrived

Open the link in the message; it leads to the right section of the [alerts runbook](./hosted-server-alerts-runbook.md). The name in brackets is the
machine.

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
- **Each month**, on `api` and `games`: `./07-status-controller.sh` says `healthy` under "Database backups" and shows no `WARNING`.
- **After a change in `/etc/rallar`**: renew [the copy in the password manager](./database-backup-runbook.md#before-you-need-it).
- **Twice a year**: [practise a restore](./database-backup-runbook.md#practise).
- **Once a year at least**: roll out `api` and `games`, so that their internal certificates are renewed.
- **Now, once**: sign in from the phone, and open the Hetzner console and Cloudflare there.

## Never

- Roll out while PostgreSQL does not answer or the disk is full.
- Let an old and a new server run at once, or change the backups' encryption key.
- Delete files in `pg_wal`, or the build that the servers run from.
- Run an old run of **Run Hetzner Supported Distributed Manifests** again: it can take the API back.
- Put a code, a key or a log from a server into an issue, a pull request or a chat. This repository is public.
