# Production Deployment

Production deployments run from `main`. Feature branches use **Branch Release
Gate** for repository validation and deploy nothing.

Server hosting is on Hetzner across three controller VMs. The API server and the
black-box SPA roll out by themselves after most merges: **Run Hetzner Supported
Distributed Manifests** starts on every `main` push and, when the change is
selected, deploys that commit in its "Prepare Hetzner controller" job. **Deploy
Hetzner Controller** does it by hand. The game servers roll out only by hand, with
**Deploy Hetzner Games**. The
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
then deploys `dist` with the Cloudflare CLI (`npx cf@<version> deploy ./dist`),
using the Worker named in the app's `cloudflare.config.ts`:

| App                     | Worker             | Production API                      |
| ----------------------- | ------------------ | ----------------------------------- |
| `apps/ar-eye-hunter-v1` | `ar-eye-hunter`    | `https://api.rallar.intactss.com`   |
| `apps/relic-hunters-v1` | `relic-hunters-v1` | `https://relic.rallar.intactss.com` |
| `apps/grumpy-town`      | `grumpy-town`      | `https://api.rallar.intactss.com`   |
| `apps/dropworks`        | `dropworks`        | `https://api.rallar.intactss.com`   |

Each Worker is served at `https://<worker>.intact-software-systems.workers.dev`.
A new web app joins by committing its `cloudflare.config.ts` and adding a matrix
entry; `packages/tests/hetzner/deploy-release-gate.test.ts` fails while an app
with a Cloudflare configuration has no entry. Its origin also belongs in the API
CORS defaults in `scripts/hosted-rallar/controller/rallar-public-spa-env.sh`,
which take effect at the next Hetzner rollout.

Only the deploy step receives `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN`. The token needs **Workers Scripts: Edit** on the account.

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
3. See that the API runs that commit (`build.id` of
   `https://api.rallar.intactss.com/api/time`) once its **Run Hetzner Supported
   Distributed Manifests** run has deployed it. If the change was not selected and
   the API needs it, start **Deploy Hetzner Controller** with that exact commit SHA. When the merge
   changes a game server, start **Deploy Hetzner Games** with it.
