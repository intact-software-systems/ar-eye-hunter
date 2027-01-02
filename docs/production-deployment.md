# Production Deployment

Production deployments run from `main`. Feature branches use **Branch Release
Gate** for repository validation and deploy nothing. When something is wrong on the live
servers, start at the [server handbook](./server-handbook.md).

Server hosting is on Hetzner across three controller VMs. The API server is updated
by **Run Hetzner Supported Distributed Manifests** at each push to `main` that
changes its code or selects a test there (see
[The automatic update of the API](../scripts/hosted-rallar/controller/README.md#the-automatic-update-of-the-api));
it does not wait for the Release Gate of `main`. **Deploy Hetzner Controller** rolls
it out by hand. The game servers are updated
by **Deploy Hetzner Games**, which **Deploy Web + API** calls after the pages are
live and which can be started by hand. The black-box control server is updated by
**Deploy Hetzner Control Server**, by hand. The
[controller scripts](../scripts/hosted-rallar/controller/README.md) cover every
server, the control server included.
The browser apps are Cloudflare Workers that serve static assets, deployed by
**Deploy Web + API**. Hetzner also serves the black-box SPA at
`blackbox.rallar.intactss.com`.

## Repository workflow

`.github/workflows/deploy.yml` accepts pushes to `main` and explicit manual
dispatches. It never listens to `pull_request` or non-main push events. Every
main push is validated by the shared release gate unless an operator explicitly
uses the manual `skip_release_gate` break-glass input from `main`.

The `cloudflare-web` job deploys each web app only after its Release Gate passes
for that commit. It builds the app at that commit with its production API URL,
then deploys the static assets or prebuilt game Worker with the Cloudflare CLI,
using the Worker named in the app's `cloudflare.config.ts`:

| App                      | Worker              | Production API                      |
| ------------------------ | ------------------- | ----------------------------------- |
| `apps/ar-eye-hunter-v1`  | `ar-eye-hunter`     | `https://api.rallar.intactss.com`   |
| `apps/relic-hunters-v1`  | `relic-hunters-v1`  | `https://relic.rallar.intactss.com` |
| `apps/grumpy-town`       | `grumpy-town`       | `https://api.rallar.intactss.com`   |
| `apps/dropworks`         | `dropworks`         | `https://api.rallar.intactss.com`   |
| `apps/rallar-arena`      | `rallar-arena`      | Static games and app directory      |
| `apps/fjordfall`         | `fjordfall`         | `https://api.rallar.intactss.com`   |
| `apps/rallar-table`      | `rallar-table`      | `https://api.rallar.intactss.com`   |
| `apps/rallar-game-night` | `rallar-game-night` | `https://api.rallar.intactss.com`   |
| `apps/rallar-cards`      | `rallar-cards`      | `https://api.rallar.intactss.com`   |
| `apps/rallar-party`      | `rallar-party`      | `https://api.rallar.intactss.com`   |

For a single release, dispatch **Deploy Web + API** on `main` with
`worker` set to the exact Worker name. Keep the Release Gate enabled.
The matrix still checks the builds. Only the selected Worker publishes
and the games server stays unchanged. Unknown targets fail.
An empty selection keeps the normal rollout.

A new web app joins by committing its `cloudflare.config.ts`, adding a matrix
entry and giving it a [public address](#public-addresses);
`packages/tests/hetzner/deploy-release-gate.test.ts` fails while an app
with a Cloudflare configuration has no entry.

Arena publishes Games at `/`, Apps at `/apps/` and `/catalog.json` in one
Worker. Check both routes and the JSON after publishing. The directory
lists approved destinations and never exposes private rooms.

Fjordfall uses `VITE_RALLAR_API_BASE_URL` for hosted builds and the same-origin Vite proxy locally.
If the controller overrides `RALLAR_API_CORS_ORIGINS`, include both addresses of
Fjordfall in that list.

The hosted API grants CRDT access in application `fjordfall`, workspace `default`, for
`fjordfall` (room), `fjordfall-library` (principal) and `fjordfall-copy` (app). A final
disabled wildcard denies other documents. Keep it last. An existing
`RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON` override takes precedence on rollout.
The controller's read-only inspection reports the SHA-256 of that setting for each replica.
Deploying the SPA alone leaves API access policies unchanged.

Only the deploy step receives `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN`. The token needs **Workers Scripts: Edit** on the account and
**Zone > Workers Routes > Edit** on `rallar.app`. Without the second, a deployment
cannot attach the domains and its job fails.

## Public addresses

Rallar Arena is at `https://rallar.app` and every other app at a name under it.
`scripts/public-apps/public-root.ts` owns and lists the names ([D1503](./decisions/alm/d1503.md)).
`https://<worker>.intact-software-systems.workers.dev` answers too for now. The two are
different sites to a browser: sign-ins, saved games and installed apps do not carry over.
A Game Night opened on its workers.dev address cannot start a match or collect a result.

To change a name, change it in `public-root.ts` and in the CORS defaults of
`rallar-public-spa-env.sh` and `rallar-controller-role.sh` in `scripts/hosted-rallar/controller/`.
Those scripts also run without a checkout, so they hold the list themselves;
`spa-env-script.test.ts` and `rollout-configuration-check.test.ts` in
`packages/tests/hetzner/` fail until they agree.

Before the merge, look in the `rallar.app` zone in Cloudflare for the new name. The
deployment replaces a DNS record, or another Worker's domain, on that name without asking.

The API and the game servers accept the new address from their next rollout:

- The game servers follow the pages.
- The API rolls out from its own workflow on the same push, before or after the pages.
  When it is first, a launch through Game Night works on neither address until
  the pages are out. That is accepted while no players are invited (D1503).
- An API rollout that keeps the server's settings, as every run of **Run Hetzner Supported
  Distributed Manifests** started by hand does, keeps the old origins too. The new build
  refuses it with `Missing game Worker origin` and the running API stays, until a
  rollout that does not keep them has succeeded: one from a push, or **Deploy Hetzner
  Controller** by hand with its default settings. When the push's rollout failed, run that run again
  instead of starting one by hand; [which jobs to run again][api-red] depends on what it selected.

To remove the workers.dev addresses:

- in `public-root.ts`, `workersDev` and the second entry of `publicOrigins`;
- the same addresses in the two controller scripts;
- in `deploy.yml`, the address that **Keep the files of older builds** reads.

[api-red]: ../scripts/hosted-rallar/controller/README.md#the-automatic-update-of-the-api

## Files of older builds

A page that is still open from an older build can load its later parts after a
deployment (D1291). `scripts/keep-older-page-files/main.ts` runs between the
build and the deploy step:

- The files are stored on the live site itself. Each site publishes
  `older-page-files.json`: its files under `assets/`, their checksums, and since
  when each older one is no longer part of the newest build. The next deployment
  reads that list and those files from the live site, checks them and publishes
  them again.
- A file is kept for at least 7 days after the deployment that replaced it, and
  until the next deployment after that. When a site
  would hold more than 19,000 files, those replaced longest ago go first and the
  job says how many. Cloudflare refuses more than 20,000.
- A file of the new build is never replaced, and only files under `assets/` are
  kept, so never `index.html`.
- When the list or a file cannot be read back, the deployment goes on without it
  and the job shows a warning. Each read is tried again for about 15 seconds
  first, because such a file is gone; keeping goes on from the new build. The
  first deployment with this step finds no list, so pages opened before it are
  not helped.
- Two deployments never run at the same time: `deploy.yml` has one concurrency
  group and does not cancel a running deployment.
- A rollback in the Cloudflare dashboard brings back that version's files and list,
  also files removed with `drop_older_files`.
  Pages opened on a newer build then need a reload, also after the next deployment.
- To remove an older file at once, start **Deploy Web + API** by hand with
  `drop_older_files` and, not to wait for the Release Gate, `skip_release_gate`.
  It publishes the new build alone. Check that the run finished: a newer push
  cancels a run that is still waiting, and then deploys the older files again.
  Pages opened before it may need a reload.

## Page headers

The builds of Grumpy Town, Dropworks, Rallar Table and Fjordfall write a `_headers` file into `dist`
([D1498](./decisions/alm/d1498.md)). Cloudflare serves its headers with every published file and never
serves the file itself. `scripts/page-headers/` owns the policy: Content-Security-Policy with
`frame-ancestors 'none'`, Permissions-Policy, Referrer-Policy, Strict-Transport-Security and
X-Content-Type-Options.

The same file lets a browser keep the files of `dist/assets` for a year without asking again, because their
names carry a hash of their content ([D1511](./decisions/alm/d1511.md)). Each file has a rule of its own.
Never write one for `/assets/*`: the server answers an address it does not know with the page's HTML, and a
browser would keep that in the place of a script. Cloudflare reads 100 rules, so of Rallar Table's files the
ones that its HTML names come first and about half are still asked about: its first screen gains, opening a
game there does not. Everything outside `assets` is still asked about too.

- A game that starts to use something new, such as another origin, a device feature or a frame, states it
  as a need in `createPageHeadersPlugin` in its `vite.config.ts`.
- The policy names the API that `VITE_RALLAR_API_BASE_URL` gives at build time. Rallar Table reaches
  the API through its own origin.
- `vite preview` serves the same headers, so check a change on the built page. `vite dev` serves none.
  The `page-headers.spec.ts` of each game in `tests/playwright/` fails on whatever the browser refuses.
  `npx playwright test --config apps/<game>/iphone.config.ts` plays the same journey in WebKit, the engine of
  Safari, on the screen of an iPhone. It needs `npx playwright install webkit`. The Games Release Gate runs both.
  WebKit has no camera of its own there, so only Chromium scans an invitation.
- See what a live page serves with `curl -I` and the page's address.
- After a change of the policy, open each game on a phone and join a friend; in Rallar Table also scan an invitation. A
  browser reports what it refuses only in its own console.
- If something is refused, roll that game's Worker back in the Cloudflare dashboard, which brings back that version's
  headers too. Then merge a revert before anything else, because the next push to `main` publishes all games again.
- Fjordfall opens its stored page first, so its players close the game everywhere and open it again to get the change.

## Game Workers

Table, Game Night, Cards and Party package the built assets and server entry
together with `scripts/game-worker/build.ts`. The Worker serves the SPA,
forwards same-origin API and WebSocket traffic and returns the page origin
in the API settings. The API keeps rooms and their move lists.
Checkers, Hearts, Trivia and Beacon Dash have no game server: the players' pages judge the moves of the room's move list.

All four deploy automatically with the other apps. The default API origin is
`https://api.rallar.intactss.com`. To override it, use `TABLE_API_TARGET`,
`GAME_NIGHT_API_TARGET`, `CARDS_API_TARGET` or `PARTY_API_TARGET`.

The Hetzner API controller runs API-v1 with the rooms of these games on
every replica. The
separate **Deploy Hetzner Games** workflow still owns the other game servers.

Game Night needs the API and the Workers of Table, Cards and Game Night from the same release. Publish the release that
moved Checkers and Hearts to the room's move list (RM16, RM20) while no evening and no match of Hearts runs:

- While the pages and the API are of different releases, an evening with a collected result does not load, and
  Checkers and Hearts may not open.
- A match of Hearts that runs during the update is lost.

Publish the release that gave court rooms their own minimum (RM21) with the API and the Workers of Party and Game Night together, while no
evening runs:

- A court of Trivia that was opened before the update cannot be entered again after it.
- The former Party page cannot read a court room that names a minimum.
- An API from before this release cannot read such a stored room either, and its cleanup of ended rooms stops at it. So do
  not roll the API back past this release once such a court was opened.

Publish the release that moved Trivia to the room's move list and deleted Sketch (RM27) while no evening runs and nobody plays
Trivia or Sketch:

- The API goes first. Check that it is out before the Workers of Party and Game Night are published.
- Do not take the API back alone, because the new pages need it.
- An evening that is open during the update cannot go on with its Trivia court.
- Nothing removes the stored saves of Trivia and Sketch by itself any more. Four hours after the update, when every room opened before it
  has expired, an admin sends `POST /api/admin/operations/maintenance/prune-expired/requests/{requestId}` once with
  `{ "categories": ["app-data"], "appData": { "namespace": "rallar-party" }, "dryRun": false }`. It deletes expired rows only, and
  without `"dryRun": false` it only counts them.

The hosted API registers the same games on every replica. Game Night offers
Checkers through Table, Hearts through Cards, and Trivia and Beacon Dash through Party. Private
rooms and event results stay out of public listings.

Verify the API rollout separately from Worker publication.
Check **Run Hetzner Supported Distributed Manifests** for the deployed
commit and compare `/api/time`. The staged configuration check validates
the profile, strict state reads, database, both origins of each Worker and policies before stopping services. If the controller overrides
`RALLAR_API_CORS_ORIGINS`, include both origins of the four game Workers, including
Table for Checkers. An alternate API must serve the same contracts.
Keep Table, Cards, Party and Game Night on the same API.

Confirm that each selected route requires guest authorization. With test
guests on an approved deployment, create an invitation, join in another
profile, reload and confirm private access. Collect results from Checkers, Hearts and Trivia back
in Game Night. Verify an unrelated room cannot read a hand or answer.
Keep private links and credentials out of logs.

To roll back, restore the last compatible Worker version and keep its API
available for existing rooms. No page, API server or game server goes back behind 59d6e29a14
([why](rallar-alm-upgrade-rule.md#the-rule), rule 1). Deployment does not authorize discovery or public play.

## Cloudflare settings

Cloudflare Git integration is off: no Worker has a Workers Builds connection, so
a push never builds in Cloudflare and nothing ships before the Release Gate. The
former `ar-eye-hunter` Pages project has no Git connection and serves only a
redirect from `ar-eye-hunter.pages.dev` to the `ar-eye-hunter` Worker.

A `Workers Builds:*` or `Cloudflare Pages` check on any commit means a Git
connection was added back; remove it in the Cloudflare dashboard.

## Human verification

1. Merge only after Branch Release Gate passes.
2. Confirm the resulting `main` commit runs **Deploy Web + API**, that each
   `Deploy <worker> to Cloudflare` job ran after its release gate, and that the
   Workers serve the new build.
3. The API follows by itself when its code changed: read the notice **What this run
   did** of that commit's **Run Hetzner Supported Distributed Manifests**. Roll the
   control server out from that exact commit SHA with **Deploy Hetzner Control
   Server**. The game servers follow by themselves when their code changed: confirm
   that the run's `Games server` jobs are green or skipped.
