# Shared-Test Architecture Notes

`packages/shared-test` owns reusable black-box, browser-agent, fixture, and
comparison tooling for Rallar. It should test observable network and browser
behavior without becoming another implementation of the Rallar browser facade or
server facade.

## Current Public Surface

- `black-box-runner/` is the provider-neutral scenario runner for JSON recipes.
  Its core step vocabulary is HTTP, WS, RTC, ASSERT, SET, PARALLEL, SERVER, and related
  runner utilities.
- `black-box-runner/docs/` contains the active recipe guide, artifact docs,
  provider docs, and historical iteration plans.
- `rallar-bb-test/` is the browser/control-agent recipe runtime used by visible
  and remote browser workflows. It provides portable commands such as
  `configure`, `recipe.*`, `rtc.*`, `ws.*`, `http.request`, `wait`, `assert`,
  `health`, `stats`, `close`, and `reset`.
- `rallar-bb-test/docs/` documents schema contracts, distributed-run handoff,
  composite primitives, runtime diagnostics, and companion coverage boundaries.
- `json-compare/` and fixtures support stable artifact and result comparisons.
- `network-impairment/` is the seeded schedule a network impairment relay follows for one flow and
  direction: `createNetworkImpairmentLink` decides, per unit, a release time or a drop. It holds no
  clock, timer or socket; the relay that moves the traffic supplies each arrival time. Two
  user-space loopback relays move real traffic by it: `NetworkImpairmentDatagramRelay` gives each UDP
  port a stand-in port, for WebRTC, and `NetworkImpairmentStreamRelay` stands in front of a TCP
  server and stops reading a sender whose bytes it holds. Both replace their impairment while they
  run, offering what they still hold to the new one as if it arrived then, and both stall: the
  stream relay holds and pushes back, the datagram relay drops and counts. `NetworkImpairmentRelayLinks`
  counts each direction under a name and derives its seed from the name of its sequence;
  `NetworkImpairmentHeldUnits` holds each unit until its time. These are Node-only modules.
  The datagram relay names a link by the owners of its two ports and the place of their connection
  among those two owners' connections, `sender>receiver#1`, and holds the packets of a port until
  the port has an owner. The stream relay counts a link per accepted connection and gives every
  connection the one sequence of its direction. It carries a page's HTTP with its WebSocket, and
  the datagram relay a peer connection's ICE and DTLS handshake with its data. Under a latency the
  stream relay's bound on held bytes also caps a direction at that bound per latency.
  `network-impairment/relayed-peer-connections/` puts a Playwright page's WebRTC traffic through the
  datagram relay without changing the page's code: `initRelayedPeerConnections` exposes a binding and
  installs `installRelayedPeerConnections`, the one function here that runs in the page, which
  exchanges every remote candidate for its stand-in before the browser sees it.
  `RelayedPeerEndpoints` gives each gathered UDP port its page's label as owner and opens its
  stand-in, and `relayed-ice-candidates.ts` rewrites candidate and SDP text. A candidate that is
  not an IPv4 UDP host candidate is removed, so a relayed page connects only to another page of the
  same test. `tests/playwright/rallar-black-box/network-impairment-relays/` proves both relays
  against a real Chromium.
- `wire-meter/` measures what a Rallar product costs in bytes. `BrowserWireRecorder` records the frames and
  HTTP exchanges between one Playwright context and the API, `WireByteProxy` counts what each WebSocket
  connection carries on the wire, or behind TLS what all connections of one browser do, and
  `computeWireFigures` and `toWireReport` turn a window into figures that hold no frame. They run in Node and
  start `bun` to compress what the server sends with the zlib the server uses:
  `run-compute-deflated-byte-lengths.ts` is that Bun command, and `compute-deflated-byte-lengths.ts` runs in
  both. The workloads that use them are in `tests/playwright/wire-meter/`, run with `npm run perf:wire`.
  `WIRE_BUDGETS` holds the accepted limits; `computeWireBudgetVerdict` says of one whether the runs are within
  it, exceed it or measured nothing.
- `hosted-caddy/` runs the hosted api role's Caddyfile in Docker, with the Caddy version the idle
  room's limits were measured with. The file is written by the rollout's own script, so a test or measurement never meets a copy of
  the hosted rules.
- `create-test-group.ts` is the single construction point for `Group` in tests.
  Its defaults are annotated `Group`, so a new required field on the aggregate
  fails to compile here instead of failing at runtime in every test that omits
  it. It lives in this package rather than `packages/tests` because the root
  `tsconfig.json` excludes `packages/tests` from type checking.

## Provider Truth

- `rallar-stub` is a fake provider for parser, reporting, and smoke tests.
- `rallar-memory` is deterministic and in-memory; use it for runner semantics
  without live browser/network cost.
- `rallar-signaling` is the explicit signaling-only Rallar provider.
- `rallar` remains a backward-compatible alias for the signaling-only provider
  and should be treated as legacy naming.
- `rallar-browser` and `rallar-remote-browser` are the browser-backed providers
  for real Rallar RTC/data-channel readiness and visible browser control.

## Boundaries

- Do not add first-class recipe commands for Rallar facade methods such as
  `auth.login`, `rooms.join`, `messages.rtc.send`, `messages.room`,
  `realtime.sendJson`, `realtime.room`, `data.open`, `calls.start`, or
  `media.start`.
- Express Rallar behavior through HTTP, WS, RTC, wait/assert, provider config,
  and observable artifacts.
- Provider adapters may call Rallar internals or browser facade methods, but the
  recipe contract should remain network/control oriented.
- Historical iteration docs are useful provenance. Active behavior contracts
  should live in schema, provider, recipe-guide, artifact, runbook, and
  companion-coverage docs.

## Rallar Black Box Contract Ownership

`packages/shared-test/rallar-bb-test` owns the reusable control-agent and
distributed-run contracts:

- command and recipe schemas;
- control protocol envelopes and parsers;
- control run and distributed run snapshot wire types;
- distributed artifact parsing and analysis;
- reusable black-box recipe fixtures and builders.

`apps/rallar-black-box` is a consumer and operator UI. It may expose
compatibility re-exports, but new shared protocol or artifact behavior should
start in `packages/shared-test`.

`apps/rallar-black-box-control-server` must import shared contracts from
`@shared-test/rallar-bb-test/*`, not from the SPA source tree.

## Browser Runtime Navigation

The browser runtime is one installed lifecycle owner, with separate authentication,
message, CRDT and observation effects. Start at
[`installBlackBoxRallarRuntime`](./black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime.ts),
which installs the command surface on `window.__blackBoxRallar`.

| Entry and owner                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Result and failure boundary                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Runtime composition](./black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts)                                                                                                                                                                                                                                                                                                                                                                                   | Constructs the real browser facade dependencies consumed by commands and observations.                                                                               |
| [Connection runtime](./black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-connection-runtime.ts), its [connect](./black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-connect-operation.ts) and [close](./black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-close-operation.ts) operations, and [lifecycle controller](./black-box-runner/browser/rallar-browser-runtime/lifecycle-controller.ts)                     | Serialize authentication/connect/close; generation changes cancel stale work and close drains owned effects.                                                         |
| [Authentication](./black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-authentication.ts)                                                                                                                                                                                                                                                                                                                                                                                | Registration/login produce the connection session or a normalized authentication failure.                                                                            |
| [RTC send](./black-box-runner/browser/rallar-browser-runtime/messaging/black-box-rallar-rtc-send-controller.ts) and [WebSocket send](./black-box-runner/browser/rallar-browser-runtime/messaging/black-box-rallar-ws-send-controller.ts) controllers, [delivery ledger](./black-box-runner/browser/rallar-browser-runtime/messaging/black-box-rallar-delivery-ledger.ts) and [input decoders](./black-box-runner/browser/rallar-browser-runtime/messaging/decode-black-box-rallar-send-input.ts) | The window surface decodes each command input once; the ledger reads each handle through the session delivery registry, so a handle it evicted reads `unobservable`. |
| [CRDT controller](./black-box-runner/browser/rallar-browser-runtime/crdt/black-box-rallar-crdt-controller.ts), [input decoder](./black-box-runner/browser/rallar-browser-runtime/crdt/decode-black-box-rallar-crdt-input.ts) and [resource controller](./black-box-runner/browser/rallar-browser-runtime/crdt/black-box-rallar-crdt-resource-controller.ts)                                                                                                                                      | Validate commands before document effects; reserve handles, serialize operations and drain pending work on close.                                                    |
| [Director controller](./black-box-runner/browser/rallar-browser-runtime/director-controller.ts)                                                                                                                                                                                                                                                                                                                                                                                                  | Own director appointment and relay subscriptions through resign/stop/close.                                                                                          |
| [Health reader](./black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-health-reader.ts) and [diagnostics](./black-box-runner/browser/rallar-browser-runtime/black-box-rallar-diagnostics.ts)                                                                                                                                                                                                                                                                             | Return connection/RTC/resource observations and emit normalized events without owning the observed services.                                                         |

## Control And Artifact Navigation

The `rallar-bb-test` public entry is [`mod.ts`](./rallar-bb-test/mod.ts).
Browser execution and offline artifact analysis are distinct consumers of its
shared command and evidence contracts; they do not route through each other.

| Entry and owner                                                                                                                                                            | Result and failure boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Browser control agent](./rallar-bb-test/browser-control-agent.ts)                                                                                                         | `createRallarBlackBoxBrowserControlAgent` composes a given control connection and recipe runtime into start/dispose plus observable snapshots; `createDefaultRallarBlackBoxBrowserControlAgent` builds both for the agent page.                                                                                                                                                                                                                                                                                                   |
| [Recipe runtime](./rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts) and [browser adapter](./rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts) | `createRallarBlackBoxTestRuntime` dispatches commands with explicitly supplied clock, sleeper and ID factory; `createDefaultRallarBlackBoxTestRuntime` composes those defaults and accepts selective overrides; `createRallarBlackBoxBrowserTestRuntime` routes each browser command to its `browser/` owner, whose transport observations become runtime results/events.                                                                                                                                                         |
| [SPA runtime bridge](./rallar-bb-test/browser-rallar-runtime-bridge.ts)                                                                                                    | `createSpaBrowserRallarRuntime` validates connection configuration and delegates commands to the installed browser owner.                                                                                                                                                                                                                                                                                                                                                                                                         |
| [Control client](./rallar-bb-test/control-client.ts) and [control protocol](./rallar-bb-test/control-protocol.ts)                                                          | Exchange validated control envelopes, commands and snapshots; socket lifecycle belongs to the client.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [Distributed run](./rallar-bb-test/distributed-run.ts) and [run contract](./rallar-bb-test/docs/distributed-run-contract.md)                                               | Manifest and run contracts only: [validation](./rallar-bb-test/distributed-run-validation.ts) decodes manifests and [target resolution](./rallar-bb-test/distributed/resolve-distributed-run-targets.ts) resolves agents, without sockets or browsers.                                                                                                                                                                                                                                                                            |
| [Artifact pipeline](./rallar-bb-test/distributed-artifact-pipeline.ts) and [artifact analysis](./rallar-bb-test/distributed-artifact-analysis.ts)                          | `parseDistributedArtifactPipeline` validates files into evidence; analysis returns derived reports instead of executing commands.                                                                                                                                                                                                                                                                                                                                                                                                 |
| [Run monitor](./rallar-bb-test/distributed-run-monitor.ts) and [tuning](./rallar-bb-test/compute-distributed-run-tuning-inventory.ts)                                      | `deriveDistributedRunMonitor` composes the [run observation owners](./rallar-bb-test/distributed-run-observation/) into one snapshot; [analysis](./rallar-bb-test/distributed-run-analysis/) owns report, failure explanations and verdict, [history](./rallar-bb-test/distributed-run-history/) owns filters, labels and comparison, and tuning owns configurable inputs. Recipe authoring lives in [preflight](./rallar-bb-test/distributed-recipe-preflight/) and [targeting](./rallar-bb-test/distributed-recipe-targeting/). |

The [ALM command dispatcher](./rallar-bb-test/alm/browser-adapter-alm-commands.ts)
captures the command wait deadline before invoking the installed messaging owner.
[HTTP requests](./rallar-bb-test/browser/browser-http-requests.ts),
[WebSocket commands](./rallar-bb-test/browser/browser-web-socket-commands.ts),
[RTC stream scheduling](./rallar-bb-test/browser/browser-rtc-stream.ts), and
[browser feature commands](./rallar-bb-test/browser/browser-rallar-feature-commands.ts)
own their transport effects. The
[recipe runtime](./rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts) owns result
caching, state, cancellation and cleanup; it delegates bounded scheduling and collected evidence to
[loop execution](./rallar-bb-test/loop/loop-command-execution.ts),
[parallel execution](./rallar-bb-test/parallel/parallel-command-execution.ts) and
[recipe commands](./rallar-bb-test/recipe/run-recipe-commands.ts), and assert evaluation to
[assert outcomes](./rallar-bb-test/assert/compute-assert-command-outcome.ts).

The [control command validator](./rallar-bb-test/control/validate-rallar-black-box-test-command.ts)
owns recursive wire validation and reports every issue; per-family field rules sit beside it in
`control/`. It and [schema publication](./rallar-bb-test/schema.ts) read the fields each command may
carry from one [command field definition](./rallar-bb-test/schema/rallar-black-box-command-fields.ts),
so the headless agent never loads the JSON Schema or the capability catalog.
[Schema publication](./rallar-bb-test/schema.ts)
uses finite local references to canonical command and recipe definitions;
[JSON validation](./rallar-bb-test/schema/json-schema-validation.ts) resolves those
references and requires explicit v1 recipes throughout nested command trees.
Reusable [recipe fixtures](./rallar-bb-test/recipe-fixtures.ts) and
[Hetzner manifests](./rallar-bb-test/hetzner-distributed-manifests.ts) compose the
capability owners in their adjacent `fixtures/` and `hetzner/` directories.

Command/schema ownership is described in
[schemas and capabilities](./rallar-bb-test/docs/schema-and-capabilities.md);
observable event fields are defined by the
[runtime diagnostic contract](./rallar-bb-test/docs/runtime-diagnostic-contract.md).
The ALM conformance lane's own evidence — the per-cell runner regime and how to
read a red against it — is described by the
[ALM observation artifact](./rallar-bb-test/docs/alm-observation-artifact.md).
What an ALM send comes to on each carrier, and what proves each such outcome, is
stated once in the carrier matrix; the
[ALM carrier matrix](./rallar-bb-test/docs/alm-carrier-matrix.md) page explains
how to read and change it.
The [ALM publication workload family](./rallar-bb-test/docs/alm-publication-workload.md)
describes one point of that family: its parameters, what each role runs, its fifteen local points,
what each field of its figures record means, and the games' frame sizes three of the points send.
These maps keep the independent command, control and analysis families directly
locatable without moving unrelated owners merely to change a directory count.

## Validation

Common package-focused checks:

```bash
npm --workspace @ar-eye-hunter/shared-test run check
npm --workspace @ar-eye-hunter/shared-test run bb:matrix:quick
```

For narrow changes, run the closest command from
`black-box-runner/docs/black-box-runner-recipe-guide.md`,
`black-box-runner/docs/black-box-runner-recipe-matrix.md`, or the relevant
`rallar-bb-test` contract test before the broad package check.
