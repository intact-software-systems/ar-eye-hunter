# Rallar Platform — learn by trying a realtime room

A developer can find a recipe, see what it guarantees and follow it in a
supported environment. A product team can try the same behavior on two
devices. An AI coding agent can find the prerequisites, source and tests
from a stable URL without executing JavaScript.

Propose a separately deployed site under `apps/rallar-platform`. The name
refers to the public website here. The existing packages, services and
documentation retain ownership of Rallar itself.

## Audience and scope

| Audience                        | Starting question                              | Useful outcome                                                                                   |
| ------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Developers and AI coding agents | How do I connect a phone to a shared screen?   | Find a task page, inspect the current APIs and verify one working path.                          |
| Architects and evaluators       | What happens on disconnection or message loss? | Compare guarantees, limits and failure cases with an observable demo.                            |
| Product teams                   | What can people do together?                   | Try a room and open an approved application that uses the capability.                            |
| Operators                       | How is this verified under load?               | Read an approved explanation of Black Box. Operational controls and credentials remain separate. |

[Hub](https://github.com/intact-software-systems/ar-eye-hunter/pull/1522)
owns the public application directory. Each app owns its approved
description and entry points. Platform owns
technical explanations, task navigation, indexing and isolated demos.
Neither needs the other deployed to serve its first page.

[Arena](https://github.com/intact-software-systems/ar-eye-hunter/pull/1517)
owns game and tournament discovery. [Game Night](https://github.com/intact-software-systems/ar-eye-hunter/pull/1508)
owns the evening, cross-app launch and private display pairing.
[Cards](https://github.com/intact-software-systems/ar-eye-hunter/pull/1520)
and [Party](https://github.com/intact-software-systems/ar-eye-hunter/pull/1521)
own Hearts and Trivia. Their drafts describe future case studies. A demo
never joins a real event, reads a hand or answer, or acquires a display
grant. Use synthetic content and private, temporary sessions throughout.

## Implementation order and parallel work

- **Waves 1–2.** Publish the phase 1 task alongside Hub and Arena browsing.
  Use that same approved source for phase 2 agent discovery. Give Hub the
  canonical lesson URL when published. No directory build is required.
- **Wave 3.** Run phase 3 alongside the Game Night launch pilot and Party
  display work. Verify isolated guest admission, live delivery, limits and
  expiry first. Reuse existing room operations without taking a dependency
  on event grants or display pairing. Keep documentation available if the
  demo cannot open.
- **Wave 4.** Expand phase 4 only after the first demo proves isolation and
  recovery. Hub navigation can proceed independently.
- **Wave 5.** Begin phase 5 with a shipped Table feature. Other case studies
  depend on the specific feature being released and approved. Reuse the
  app owner's destination and existing recipe without waiting for the
  entire game roadmap.

## Phase 1 — Answer one developer question end to end

1. Build a static landing page and one permanent task page for connecting
   two browsers. Use the existing TypeScript, Vite and static asset build
   conventions. Provide **Read the recipe**, **Inspect source** and
   **Verify behavior** links that work without hydration. Keep application
   scripts out of the documentation path until explicitly requested.
2. Map the task to [product boundaries](../../docs/product.md),
   the [quickstart](../../docs/rallar-quickstart-and-recipes.md),
   [browser startup](../../examples/browser-startup-room/README.md) and
   [live channel recipe](../../examples/room-live-channel/README.md).
   Explain how a room establishes scope and why a newer position may
   replace an older one. Contrast a lost movement with a command requiring
   a recorded outcome. Use the [browser facade](../../packages/shared-web/browser/rallar.ts)
   and [room handle test](../../packages/tests/shared-web/rooms/room-session-live-channel.test.ts)
   as evidence when prose and implementation disagree.
3. Publish approved sections from their maintained sources at the same
   revision. Select safe excerpts explicitly and escape content. Resolve
   relative links for the public site. Avoid exposing internal paths as
   usable downloads when the reader lacks repository access. Keep
   credentials, operator instructions and unreviewed examples out of the
   build. Never maintain a second copy of a recipe in UI components.
4. State the supported toolchain, workspace aliases, server configuration
   and access required for each task. Label checkout-only examples clearly.
   Verify distribution, licensing and service access before offering an
   external install command, hosted account or independent quickstart.

**Acceptance**

A signed-out visitor with scripts disabled can navigate from the landing
page to the task and explain the delivery guarantee. A developer with the
stated checkout can run the linked focused test. Test the built route on
direct load, reload and keyboard navigation. Reject broken source anchors
and private links. Unknown documents return a real 404.

## Phase 2 — Make the same guidance discoverable by agents

1. Generate stable HTML and a plain Markdown representation of the approved
   task from the same source. Provide an agent entry page with prerequisites,
   task links, limits and validation steps. Use ordinary anchors, canonical
   URLs, a sitemap and a reviewed crawler policy. Index public documents
   only. Crawler directives provide no access control.
2. Derive a small static examples index from the [existing recipes](../../examples/README.md).
   Include task, capability, canonical page, required environment, supported
   version or revision and verification link. Start with the phase 1 task.
   Add an optional `llms.txt` pointer list from that selection only if useful.
   Link to Hub for app discovery. Keep the examples index limited to
   lessons. Even a **Public** game listing has a scoped audience and
   cannot be indexed here. Publish no agent tools, live room data,
   internal skills or privileged endpoints through these files.
3. Check the deployed asset routing for Markdown, JSON and missing pages
   against the [release workflow](../../.github/workflows/deploy.yml) and
   [deployment checks](../../packages/tests/hetzner/deploy-release-gate.test.ts).
   Verify response types and status codes directly. A successful SPA shell
   response can conceal a missing file.

**Acceptance**

Starting at the root, a plain HTTP client can find the task, current
example, prerequisites and verification path without running script.
Compare the facts in HTML, Markdown and JSON. Remove an example and ensure
all generated indexes drop it. Separately ask a fresh coding agent to
choose a channel for replaceable positions and justify it from the public
page. Record failures in the review. Index availability alone cannot
demonstrate agent understanding or guarantee search placement.

## Phase 3 — Try a phone as a controller

Enable **Try it** only in a dedicated demo application scope and workspace
with approved origins, two-person temporary rooms, enforced expiry,
bounded creation and traffic, and a deployment disable switch. Verify
guest support and limits first. Keep the static lesson available if any
prerequisite is missing. Page loads and crawlers must create no sessions.

Use [temporary room admission](../../packages/shared-web/browser/rooms/entry/temporary-room-creation.ts)
and existing invitation handling. A laptop starts the demo.
Render a short-lived invitation locally using `uqr` as
[Table does](../../apps/rallar-table/src/table-invitation.tsx). Provide a
copy fallback. Use [guest redemption](../../packages/shared-web/browser/rooms/entry/redeem-guest-invitation.ts)
after explicit acceptance of the preview. Verify temporary guests can send
and receive the intended live channel before offering the demo. Never
substitute an event transfer or an operator credential. Keep
invitation secrets out of indexes, telemetry, referrers and public links.
Use the existing guest lifecycle. For runtime boot use `rallar.setup(...)`
once and reserve `rallar.start(...)` for the post-login path.

Room membership belongs to Rallar. The admitted controller supplies bounded
coordinates. The display renders the newest valid point without durable
state. Use a paced room-bound live message handle. Validate the sender,
payload and full target in `message.raw.targets` with `isSameGroupRef`.
A listener may receive traffic for other rooms. On reconnect recheck
admission and send the current point. Never replay a motion history.
Dispose subscriptions, handles and timers on exit or switch and ignore
late completions. Keep rendering separate from session management.

**Acceptance**

Use two browser contexts and a real phone. Verify one visible move, keyboard
control, interrupted connectivity and recovery. Reject a third participant,
an expired invitation and traffic from a different workspace with the same
room ID. Fetch the public lesson and its agent index while the room is active.
Neither response may contain a live invitation, participant or room reference.
Close the room and verify cleanup. Disable demos during a second session
and confirm new creation stops while the lesson remains readable.

## Phase 4 — Expand from demonstrated demand

Add one lesson at a time. Candidates include a [shared deadline](../../examples/shared-deadline-poll/README.md),
[collaborative document](../../examples/room-crdt-document/README.md) and
[authoritative game](../../examples/server-authoritative-game/README.md).
Each lesson should explain who owns state and show one failure a developer
can reproduce. Preserve CRDT authorship, server game authority and the
distinction between a displayed countdown and an accepted action.
Require separate review before exposing persistent writes or compute.

**Acceptance**

For each addition run the owner's focused tests and reproduce the failure
through visible controls. Verify isolation between concurrent demos and
that a failed demo leaves the rest of the site readable.

## Phase 5 — Connect examples to real applications

Start with a verified Table use case. Use the same approved landing
destination as Hub, resolved from app and deployment inputs. Avoid a
runtime dependency on Hub or a second directory. If publication is
withdrawn, remove the link across generated formats and keep the lesson.
Add Cards, Party, Game Night or Arena only after the
demonstrated feature ships. Evaluate a public agent skill only if repeated
tasks reveal gaps in the published guidance. Keep one maintained source of
technical facts and verify any distribution terms first.

**Acceptance**

Trace a use case to released behavior, a supported recipe and a passing
check. Withdraw a link without breaking the technical lesson. Reject
claims that depend solely on an unimplemented proposal.

## Delivery and rollback

Follow [AGENTS.md](../../AGENTS.md) and the [repository standard](../../.agents/skills/rallar-code-writing/references/repo-code-style.md).
Keep changes at the current owner. Remove unused affected paths after
checking consumers. Avoid migrations, cloned SDKs, parallel admission
services and a public copy of Black Box. Revisit scope after each exercise.

For implementation pair direct generation tests with HTTP and browser
checks against the built site. Run app typecheck, build and the
[recipe integrity suite](../../packages/tests/repo/rallar-skill-app-examples-integrity.test.ts).
For live work add injected lifecycle tests, [guest creation](../../packages/tests/shared-web/rooms/temporary-room-creation.test.ts)
and [publication tests](../../packages/tests/shared-web/messages/publication/browser-live-channel-send.test.ts).
Roll back interactive access separately from static publication. Enforce
expiry on existing sessions. Regenerate every representation and purge
affected caches when withdrawing content.
