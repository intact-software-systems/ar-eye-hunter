# Rallar Hub — find and open Rallar applications

A visitor looking for board games opens Table. A visitor who wants to
build a realtime application opens Rallar Platform. Both can follow ordinary
links with scripts disabled, no account and the Rallar API offline.

Propose an independent static site under `apps/rallar-hub`. Use the existing
web build and deployment path. Add client interactions only where they
improve navigation. No runtime directory service is needed.

## What belongs in the directory

Account for every deployed browser app in the release check. Publish one
entry per approved destination. Deployment alone grants no publicity.
Omit internal apps and the Hub self-link. Keep server processes, headless
runners, operator endpoints and previews out of all public artifacts.
Black Box remains an operator console. A public explanation of it can
live on Platform without revealing an operational URL.

| Visitor intent            | Owner and handoff                                                                                                                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find an application       | Hub groups approved app descriptions and links to their landing pages. Each app owns its identity, claims, artwork and supported entry points.                                                                                                                                                    |
| Find a game or tournament | [Arena](https://github.com/intact-software-systems/ar-eye-hunter/pull/1517) phase 1 owns game browsing. Arena alone presents approved live discovery. Show Table once, without a row for every board game.                                                                                        |
| Organize an evening       | [Game Night](https://github.com/intact-software-systems/ar-eye-hunter/pull/1508) owns invitations, activity choices and return. Link to the supported host landing page. Add the independent host only when available.                                                                            |
| Play Hearts or Trivia     | [Cards](https://github.com/intact-software-systems/ar-eye-hunter/pull/1520) and [Party](https://github.com/intact-software-systems/ar-eye-hunter/pull/1521) can each appear after standalone release and approval. Neither requires a live Arena listing. A party roster is never an app listing. |
| Learn or build            | [Rallar Platform](https://github.com/intact-software-systems/ar-eye-hunter/pull/1523) owns capability pages, examples and demos. Hub supplies the public application link. Both sites can ship independently.                                                                                     |

Apply the [shared audience proposal](https://github.com/intact-software-systems/ar-eye-hunter/pull/1508)
at its existing owners. A published app reveals nothing about participation.
Hub never queries parties, rooms, players, tournaments or nearby activity.
Even an opted-in alias has no place here. Public website content is
readable anonymously. The live **Public** choice has a narrower audience
of eligible signed-in viewers. Never generate static content from it.

## Implementation order and parallel work

- **Wave 1.** Start phase 1 alongside Arena phase 1 and Platform phase 1.
  Coordinate one metadata review with Arena for Table and Relic Hunters.
  The app owners supply the fields. Each site builds its own view.
- **Wave 2.** Expand the validated pilot to phase 2 as owners approve
  destinations. Coordinate deployment checks with new app registrations.
  Add Cards and Party individually after standalone release and approval.
- **Wave 3.** Build phase 3 filters and sharing from the approved catalogue
  while Platform works on its controller demo. Public links need no room API.
- **Wave 4.** Add phase 4 links as stable pages become available. A published
  Platform phase 1 lesson is sufficient. Do not wait for the interactive
  demo or generate a second set of capability descriptions.

## Phase 1 — Open two real applications from a static page

1. Start with Table and Relic Hunters, the same examples as Arena. Inspect
   [Table's manifest](../../apps/rallar-table/public/manifest.webmanifest)
   for name, description and icon. Select approved fields only. For a
   single-title app reuse its public description where appropriate.
   Where a field is missing, let the app supply it at source. Do not
   introduce a second catalogue of games or require a PWA manifest.
   Coordinate this proof with Arena phase 1. Use the same app-owned fields
   directly at build time. Hub needs Table once. Arena reads Checkers from
   Table's game catalogue. Both may use the same approved Relic Hunters
   description. Keep activity keys, seat counts and game launch rules
   with games. Neither site builds or fetches the other to resolve a link.
2. Trace browser destinations through the [deployment workflow](../../.github/workflows/deploy.yml),
   app Worker configuration and [production deployment rules](../../docs/production-deployment.md).
   Resolve the canonical public landing URL for the target environment
   during the build. A Worker name, workspace, API address and Rallar
   application ID serve different purposes. Never derive one from another
   by spelling convention. Verify explicit mappings against deployment.
3. Render accessible headings, a short description and a descriptive
   anchor for each approved app. Use the repository's TypeScript and Vite
   tooling to emit HTML. Keep content selection pure and app-local.
   Import no sibling SPA bundle or server configuration into browser code.
   No Rallar setup, login, cookies or client router is needed to open a link.

**Acceptance**

Build from a clean checkout without another app's generated files. A direct
test checks the two expected destinations and rejects a duplicate identity,
untrusted origin, embedded credentials or invitation URL. In a browser with
scripts and API access blocked, open both links with the keyboard and return
using Back. Repeat on a narrow touch viewport with artwork unavailable.

## Phase 2 — Cover the deployed portfolio

1. Reconcile the release inventory with AR Eye Hunter, Relic Hunters,
   Grumpy Town, Dropworks, Fjordfall and Rallar Table. Check separately
   hosted browser surfaces too. Require an explicit publication decision
   at the application owner. Report unclassified apps in the build check
   and omit them from output. Keep exclusions and their reasons private.
2. Use one validated set of public fields for HTML and static
   `/catalog.json`. Verify and reuse the deployment's app key for
   each entry where stable. Include display name, short purpose,
   canonical link and optional approved category, image and documentation
   link. Distinguish an available app from an approved preview. Never
   advertise a draft proposal as playable. Escape text and validate asset
   origins as well as links.
3. Integrate Hub with the existing release gate and extend the
   [deployment coverage test](../../packages/tests/hetzner/deploy-release-gate.test.ts)
   at its owner where necessary. Account for the Hub build itself.
   Keep runtime API permissions absent. A broken approved entry should
   fail validation with the owning app named. Allow explicit withdrawal
   independently of repairing that app.

**Acceptance**

Compare the built HTML and JSON by identity and destination. Exercise a
new app, a changed origin, a deliberately excluded console and a withdrawn
listing. Inspect generated pages, assets and search data for excluded
values. Confirm the remaining links work when one destination is offline.
Publish through the existing gated static deployment and check direct GETs.

## Phase 3 — Help people choose

Add local search and category filters when the portfolio warrants them.
Use meaningful task labels and app-provided device or guest requirements.
Keep the unfiltered list usable without JavaScript. Allow a visitor to
copy a canonical link or display its QR code locally with `uqr`, already
used by [Table](../../apps/rallar-table/src/table-invitation.tsx). Keep the
copy action if rendering fails. Never encode the current browser URL or
an invitation. Scanning a public code cannot request a seat.

**Acceptance**

Find a game and a non-game destination by purpose. Check keyboard focus,
empty results, reset, Back and scanning on another device. No search terms
or browsing history are sent to a service.

## Phase 4 — Connect Hub, Platform and participating apps

Use Platform's published capability links for optional **How it works**
actions. Platform can use the same approved app destinations for case
studies. Resolve both from approved source fields and deployment settings.
The generated catalogue is a public readout. It cannot authorize a launch,
redirect or invitation. Omit unresolved optional links without blocking
either build. Start with ordinary **All apps**
links. Consider a shared switcher only after two apps demonstrate the same
need. Keep destinations independent of a user's current room or session.

**Acceptance**

Follow Hub to Table, its Platform explanation and back to Hub. Repeat
with Platform absent. Existing app entry and private invitations keep
working. Withdraw the app link at its owner and check regenerated Hub HTML,
JSON and Platform case studies. Keep the lesson readable. Removing a Hub
listing alone never changes game access or Arena publication policy.

## Delivery and rollback

Follow [AGENTS.md](../../AGENTS.md) and the [code standard](../../.agents/skills/rallar-code-writing/references/repo-code-style.md).
Check existing owners before adding code. Keep generation and tests in
TypeScript, remove affected unused paths after checking consumers and
avoid migrations, speculative packages and duplicate URL lists. Review
the next slice after each exercise. Record settled architecture through
the existing decision process.

For implementation run focused generation tests, the deployment checks,
app typecheck and build, then visible browser tests against built output.
Agree on the public origin and publication owners before rollout. Withdraw
a listing by rebuilding all outputs and invalidating affected caches.
For a site regression restore a known-good build with current exclusions.
Never restore a withdrawn link as part of rollback.
