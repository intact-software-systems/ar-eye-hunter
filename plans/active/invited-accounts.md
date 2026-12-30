# Accounts on the hosted servers are made by invitation

Goal: an account on a hosted Rallar server is made with an invitation code, the servers accept no bundled demo login,
and the operator can name an administrator. Players keep what they have: an account that exists signs in as before.

The first production release is for invited people, up to 50 at once, in Grumpy Town, Dropworks, Rallar Table and
Fjordfall. The decisions and their options are in
[D1468](../../docs/decisions/alm/d1468.md) and [D1469](../../docs/decisions/alm/d1469.md); the operator's steps are in
[Accounts on the hosted servers](../../docs/hosted-accounts.md).

## What depends on registration and on the demo logins

| Who                                | Where                                                                                            | Needs                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Grumpy Town                        | `apps/grumpy-town/src/online/online-session.ts`                                                  | Registers what the player types; a guest link needs no account                    |
| Rallar Table                       | `apps/rallar-table/src/table-room.ts`                                                            | Registers what the player types; game night uses guest seats                      |
| Fjordfall                          | `apps/fjordfall/src/multiplayer/enter-room.ts`, `src/library/library-account.tsx`                | Registers in two forms: rooms and the library                                     |
| Dropworks                          | `apps/dropworks/src/multiplayer/enter-workshop.ts`                                               | Guest seats only, no account                                                      |
| AR Eye Hunter, Relic Hunters       | `use-arena-session-actions.ts`, `relic-hunters-browser.ts`                                       | Log in; a new account is made where the page has a field for the code             |
| Black-box page                     | `apps/rallar-black-box/src/auth-flow.ts`                                                         | Operators sign in; a checkbox registers first and falls back to the sign-in       |
| Hosted workers                     | `scripts/hosted-rallar/controller/09-start-headless-workers.sh`, `rallar-headless-worker-env.sh` | One user per agent and room, registered or signed in before the pages open        |
| GitHub-hosted workers              | `.github/workflows/github-free-distributed-recipe.yml`                                           | The same users, from the same script                                              |
| Run manifests that name principals | `scripts/hosted-rallar/actions/write-hetzner-run-manifest-principals.ts`                         | Registers or signs in each named agent                                            |
| Mixed RTC runs                     | `scripts/hosted-rallar/mixed-rtc/join-mixed-rtc-agent.ts`                                        | Registers a new user for each agent                                               |
| Smoke check                        | `scripts/hosted-rallar/controller/authenticated-ws-smoke.ts`                                     | Signs in with an account the operator names; registers nothing                    |
| Operators and administrators       | `RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS`, `AUTH_ADMIN_CLIENT_IDS`                                  | A registered account; the `prod` profile refuses a bundled identity in both lists |
| Local work, tests, CI              | profiles `dev` and `prod-in-memory`; `apps/api-v1/resources/authorised-clients.json`             | Open registration and the demo logins; neither profile changes                    |

## Slices

1. **A: no bundled logins, closed registration, an administrator that survives a rollout.** The `prod` profile, which
   every hosted server runs, turns the bundled logins off and lets only an administrator register accounts.
   `AUTH_ADMIN_CLIENT_IDS` stays in a server's environment file through a deploy and a rollout. Nothing new is required,
   so the servers start with the configuration they have. The three games say that new accounts are closed.
2. **B: the invitation code.** Registration mode `invitation`: the API compares the code in constant time before the
   AppInbox command exists, so the code is in no command, row or log. No code set means closed. A game
   shows the field for the code when the server asks for it, and keeps what was typed. The hosted runs send it from a secret.

## Acceptance

- The API with the hosted settings on PostgreSQL refuses a registration without a code, with a wrong one, and every
  registration while none is set; it accepts the right one; it refuses a demo login; the administrator works.
- A rollout of a server whose configuration names nothing new passes the configuration check and starts.
- Each of the three games makes an account with the code in a browser, from the form and from an invitation link.
- Existing accounts sign in without a code. `dev`, `prod-in-memory` and CI are as before.

## State

Both slices are built and reviewed once; the findings are fixed. They merge as one commit, so the maintainer decides on
the invitation code (D1469) before the merge. Until then slice B is in commits of its own and can be left out.
Still to do: that choice and the broad gate at handoff.
