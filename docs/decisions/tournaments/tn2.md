# Request ids of players and clocks

### TN2

- Date: 2026-12-26
- Status: In force
- Question: Which AppInbox row does a request id name in the three inboxes that both players and a server clock send
  to: the tournament bracket, the Relic expedition and the AR Eye tournament arena?
- Options: Bind a player's request id to that player inside the row's request id; put the player into the row's
  context, as group commands do; give the clock a topic of its own, as matchmaking does; reserve a prefix for the clock.
- Decision: A player's row is keyed by a digest of the player's principal and the request id. The clock's row is keyed by
  its own id. The row's context stays the match. A request id therefore belongs to its sender: two players, or a player
  and the clock, can use the same one, and each gets its own command run and its own answer. A repeat from the same
  sign-in reads that player's first answer, a refusal too, for as long as the row is kept. A repeat of the clock's
  command changes nothing.
- Reason, as measured and read for the change: The context is the queue's claim unit. Keeping it on the match keeps one
  match's rows from being computed beside each other by one server, which group commands get from an exclusion key that
  application topics do not have. A topic of its own for the clock, or a reserved prefix, says nothing about two
  players, and it moves the clock's waiting rows to a new name. Here the clock's key is the one it had, so its waiting
  rows run on either side of an update. A player's row that waits across the update is refused once and writes nothing,
  and the player's repeat runs. A player's row stored before the update keeps its earlier id until it is removed, by
  default one day after it finished. A refusal keeps its request id because a repeat must answer what the first request
  answered, also when the first answer was lost on the way.
  An id is held to 128 characters before it is digested, as the row key is.
- Code and tests: `packages/shared-server/rallar-system/app-inbox/to-app-inbox-actor-request-id.ts`,
  `packages/shared-server/rallar-system/tournaments/register-tournament-inbox.ts`,
  `packages/relic-hunters/server/relic-game-inbox-service.ts`,
  `packages/ar-eye-hunter/server/arena-tournament-inbox.ts`,
  `packages/tests/shared-server/rallar-system/tournaments/tournament-service.test.ts`,
  `packages/tests/relic-hunters/relic-tournament-clock.test.ts`,
  `packages/tests/ar-eye-hunter/server/tournament-mutation.test.ts`; through each game's HTTP route:
  `apps/api-v1/test/tournaments/tournament-clock-request-id.test.ts`,
  `apps/relic-hunter-server-v1/test/relic-tournament-request-id.test.ts`,
  `apps/ar-eye-hunter-server-v1/test/arena-tournament-clock-request-id.test.ts`
- Source: [PR #1434](https://github.com/intact-software-systems/ar-eye-hunter/pull/1434)
