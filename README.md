# Rallar

Rallar is a browser-first realtime platform for room-based applications:
authentication, rooms, WebSocket events, WebRTC data channels, local and server
data, collaborative CRDT documents, and server-authoritative game matches.
Black Box is the operator console for proving those behaviors with recipes.

- [Product](docs/product.md) — subproducts and what the platform is for.
- [Architecture](docs/architecture.md) — choices and the alternatives they refuse.
- [Documentation index](docs/README.md)
- [Quickstart](docs/rallar-quickstart-and-recipes.md)
- [Examples](examples/README.md)
- [Production deployment](docs/production-deployment.md)
- [Server handbook](docs/server-handbook.md) — something is wrong on the live servers, what now?

People changing the repository start at [AGENTS.md](AGENTS.md).

## Prerequisites

- Node 26 or later for npm, Vitest and the other Node tooling. `.nvmrc` names the major (`nvm use`,
  `fnm use`), the root `package.json` `engines` field repeats it for npm, and every workflow step that
  sets up Node installs it. Below Node 26 there is no native `Temporal`, and each unit test that calls
  `vi.useFakeTimers()` fails with `Cannot redefine property: Now`, so the repository's Vitest configurations stop before any test with
  `This repository needs Node >=26 (.nvmrc), running v<version>`. npm itself only warns at install.
- Bun for the server apps and their tests. Bun does not read the Node version.

## Common Commands

Daily local confidence:

```sh
npm run test:ci
```

That runs unit tests, Bun-native tests, app-local Playwright, and the
self-contained Rallar full-stack memory gate.

Focused test gates:

```sh
npm run test:unit
npm run test:bun
npm run test:e2e
npm run test:full-stack
```

Rallar app development:

```sh
npm run dev:rallar
npm run dev:rallar:servers
npm run dev:rallar:all
```

Real integration runs:

```sh
npm run test:integration:postgres
npm run test:integration:rallar
npm run test:integration:rallar:live
```

The integration commands start Docker Postgres and run API-v1 migrations via
`db:test:up`. Stop the compose database explicitly with:

```sh
npm run db:down
```

Older `test:e2e:rallar-black-box:*` and `dev:rallar-black-box:*` command names
remain as compatibility aliases, but new docs prefer the shorter `test:rallar:*`
and `dev:rallar:*` names.

## Run Environment Notes

- `npm run test:e2e` and `npm run test:full-stack` start local HTTP servers in the Playwright flow (`127.0.0.1` + local ports).
- In sandboxed environments that block loopback binds, these commands can fail with `listen EPERM` / `Operation not permitted` even when application code is healthy.
- In normal local or CI environments with loopback bind allowed, both suites pass.
