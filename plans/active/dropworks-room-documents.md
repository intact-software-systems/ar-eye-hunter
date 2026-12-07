# Separate reusable room documents from Dropworks

Deliver two reviewable parts on the existing feature PR. The deployable game is static HTML, JavaScript and assets in apps/dropworks. Its multiplayer dependency is the ordinary shared Rallar API. An operator provisions an application ID, temporary rooms and document permissions through configuration. Brushes, limits, levels, ownership of strokes, readiness, undo, retry and the physics outcome belong to the SPA.

## Part one — Rallar room documents

Support opt-in documents for invited temporary rooms with two write permissions. A live participant writes a contribution document belonging to their authenticated principal. The live room owner writes the accepted document. Admitted participants can read the current documents. A room-owned positive document generation scopes the currently accessible documents. Validate the full room, scope, author or owner, lease and socket generation across incoming operations, HTTP catch-up and outgoing delivery. Reauthorize durable changes inside AppInbox. Keep byte and count quotas and the default denial of guest access to other document types. The service treats the contents as ordinary CRDT operations.

Remove the drawing-specific reducer, replay projection, claims, publisher, freeze and seed checks, and API special cases from the platform. Preserve unrelated applications and public entry points. Provide application-neutral tests and a three-server PostgreSQL exercise that checks author isolation, owner access, wrong room or generation denial, and replacement socket delivery. Verify that the API builds independently of game sources and contains no imports or identifiers for this game.

## Part two — Dropworks

Use Dropworks for the workspace, app, docs, launch commands, test artifacts and CI. Name the first challenge Raise the Drawbridge. Put operator configuration and instructions with the game. Place one canonical game reducer in the SPA. Keep pointer input and fullscreen presentation, Three.js rendering, physics stepping, room transport and game decisions in the owners that perform them.

Each browser authors its own contributions. The host admits ink into the accepted drawing from committed, authenticated contributions, enforcing the 16-slot rule, stroke ownership, deduplication, readiness and attempt transitions. Peers derive the board from the host-authored document. Freeze one committed revision for the shared simulation. Preserve fast local ink, solo play, RTC previews and poses with per-peer WebSocket fallback, recoverable host disconnection, retry and guest reconnect. Never trust a sender identity supplied by a drawing payload.

Prove four independent users can draw concurrently and receive the same result, including during slow confirmations. Cover forged or stale contributions, race for the last slot, duplicate notification, guest Undo, retry, mixed RTC and WebSocket, and host recovery. Run the app production build and browser tests against the shared API. Verify that a game rule or brush change only rebuilds the SPA. Keep deployment guidance in projects/dropworks, and publish the verified revision to this PR.

## Delivery

Work test-first and use the current feature branch. Preserve the plan in the pull request history. Retire its active file when the work is complete. Run focused integration and browser checks, review the platform and game boundaries, then follow the required release gate on the pushed head. Existing prototype rooms can be restarted for the new protocol. No data migration or dedicated game server is required.
