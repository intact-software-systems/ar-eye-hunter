---
name: rallar-games
description: Changes existing AR Eye Hunter, Relic Hunters, Rallar Game, and Rallar Motion behavior. Use when editing those games, game rooms, or game UI. A new app belongs to building-rallar-apps. GroupRef, WS, and RTC routing belong to rallar-realtime.
---

# Rallar Games

**REQUIRED SUB-SKILL:** Use `rallar-code-writing` when writing, generating,
refactoring, or reviewing TypeScript.

**REQUIRED SUB-SKILL:** Use `building-rallar-apps` when creating a new browser
game. Keep `rallar-games` focused on existing games and Rallar Game or Rallar
Motion behavior.

## Start Here

Read `references/game-entrypoints.md` for the current app/package map. Then inspect the concrete game path with `rg`; avoid assuming AR Eye and Relic share the same runtime.

Useful searches:

```bash
rg -n "createRoom|rooms.create|createAndSwitch|waitForPresence|joinRoom|roomId|RallarGame|directorAuthority|egress|Squad Link|presenceNotices|authority|motion|rtc|realtime\\.room|messages\\.room|RallarAI" apps/ar-eye-hunter-v1 apps/relic-hunters-v1 apps/relic-hunter-server-v1 packages/relic-hunters packages/shared-web packages/shared
```

## Implementation Guidance

Use `rallar-3d-assets` for shared models, animated characters, Blender layouts,
lighting and Asset Studio inspection in an existing game.

- Keep pure rules in `packages/relic-hunters`; keep browser orchestration in `apps/relic-hunters-v1`.
- Relic server-side authority and expedition setup live in `apps/relic-hunter-server-v1`.
- AR Eye’s main browser hook is `useRallarArena`; Relic’s browser hook is `useRelicHunters`.
- Use package APIs for Rallar Game, Motion, AI, and rooms instead of local duplicates.
- New game-room creation that should replace the current room should use
  `rallar.rooms.createAndSwitch(...)`, then a room-bound handle from
  `rooms.session(...)`.
- For room-scoped game/motion traffic, prefer typed channels on `rallar.messages`: a
  `purpose: 'live'` channel with a `publication` policy for replaceable low-latency values
  (poses, cursors, per-frame movement), and a `command`/`notification` channel for traffic that
  must arrive. Prefer `rallar.realtime.room<T>(...)` only for raw-bytes lanes or custom per-peer
  targeting a typed channel cannot express; it has no envelope, receipt, or fallback, so do not
  hand-roll a WS fallback around it — a live channel's send strategy is that fallback. See
  `examples/room-live-channel/README.md`.
- Room handles scope sends, peer selection, and readiness, not receive-side
  filtering. Game message callbacks must validate the `GroupRef` in
  `message.raw.targets` with `isSameGroupRef`; each shared realtime payload
  must carry and validate a full `roomRef`, or use a room-unique realtime lane.
- Use Rallar Game diagnostics for `directorAuthority`, `egress`, ready peers,
  and appointment issues before adding app-local transport heuristics.
- Rallar Game's default browser-director appointment policy allows elected active
  members to appoint only when no owner/admin session and no active director
  session are present. Keep appointment calls on `rallar.director.appoint(...)`,
  not generic room metadata updates.
- AR Eye's browser UI derives Squad Link and presence notices from the Rallar
  connection, RTC lane, and director diagnostics; keep that derivation pure and
  testable.
- Preserve room display-name filters when changing room names; both games filter visible room lists by their base game phrase.
- For frontend changes, validate text fit and real flows with browser/playwright when the UI changes materially.

## Validation

Use the `rallar-testing` skill to select validation commands. Build both game
apps after shared game/realtime changes.
