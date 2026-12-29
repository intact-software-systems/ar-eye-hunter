# Rallar Examples

These examples are small copyable recipes for the current Rallar package
surfaces. They are documentation examples, not standalone apps.

## Browser Facade

- [Room scoreboard](./room-scoreboard/README.md) shows one room clock to players and gives the appointed director start, pause, and resume controls.
- [Shared deadline poll](./shared-deadline-poll/README.md) compares a browser countdown with a delayed ballot.

- [Browser Startup And Room](./browser-startup-room/README.md): configure the
  browser facade, restore/login, create a funny RallarAI room name, switch to
  it, and subscribe to room/people state.
- [Room Realtime Channel](./room-realtime-channel/README.md): use
  `room.realtime<T>(...)` for low-latency room-scoped RTC traffic.
- [Room Message Channel](./room-message-channel/README.md): use
  `room.message<T>(...)` for typed room messages with RTC and WS options.
- [Room Live Channel](./room-live-channel/README.md): use
  `rallar.messages.room<T>({ purpose: 'live', ... })` for paced, replaceable
  values where only the newest of each stream matters.
- [Director Relay](./director-relay/README.md): route client intents and
  director outputs through the current room director appointment.
- [Media Calls](./media-calls/README.md): start targeted data/media calls,
  handle invites, and attach microphone/camera/screen sources.

## Product Helpers

- [Browser Data Store](./browser-data-store/README.md): persist local
  latest-value browser state through `rallar.data`.
- [Room CRDT Document](./room-crdt-document/README.md): open a room-scoped CRDT
  document for collaborative authored state.
- [Motion Smoothing](./motion-smoothing/README.md): smooth received snapshots
  with Rallar Motion and gate high-rate pose sends.

## Server And AI

- [Server Middleware](./server-middleware/README.md): compose
  `createRallarMiddleware` and the server facade.
- [Server application AppInbox](./server-app-inbox/README.md): register a non-game
  mutation through the public server API, admit durable work and replay exact results.
- [Server App Data](./server-app-data/README.md): persist app-owned server
  state with typed fresh reads; incoming writes use AppInbox.
- [Server Room Topics](./server-room-topics/README.md): validate, authorize,
  observe, transform, and fan out custom room-scoped WS topics, and restrict a
  topic's publishers and receivers to publication grants and subscribed
  sessions.
- [Server Authoritative Game](./server-authoritative-game/README.md): keep
  match truth on Rallar Server, accept commands, and publish room snapshots.
- [RallarAI Game Event](./rallar-ai-game-event/README.md): treat generated game
  content as proposal data until validated and accepted.
- [RallarAI Server With Ollama](./rallar-ai-server-ollama/README.md): keep a
  local Ollama provider private behind a server-side RallarAI flow.

## Guidance

For browser apps, prefer the golden path: `rallar.setup(...)`, then
`const room = await rallar.rooms.enter(...)`, then `room.message(...)` or
`room.realtime(...)`. This is the shorter form of the room/lane setup in
`apps/ar-eye-hunter-v1` and the runtime adapter shape in
`apps/relic-hunters-v1`.

Room handles scope sends, peer selection, and readiness. Their receive
listeners are topic/type or lane listeners and are not automatically room-filtered.
Validate message targets from `message.raw.targets` with
`isSameGroupRef`; put the full `roomRef` in shared realtime payloads and
validate it on receipt (or use a room-unique lane). Always inspect send results:
only the documented accepted message statuses and fully `sent` room realtime
status avoid a degraded-delivery state.

When creating a new room should replace the browser's current arena, use
`rallar.rooms.createAndSwitch(...)` and then `rallar.rooms.session(...)` for the
room-bound handle. Use `rooms.create(...)` only when staying in the previous
room is intentional.

Use the full browser facade from `@shared-web/browser/rallar.ts` when an app
needs several Rallar surfaces. Use narrower entry points such as
`@shared-web/browser/rallar-realtime.ts`, `rallar-data.ts`, `rallar-crdt.ts`, or
`rallar-media-calls.ts` when building a smaller bundle-specific integration.
