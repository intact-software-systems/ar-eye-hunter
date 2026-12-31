# A competitor who leaves a tournament match

### TN3

- Date: 2026-12-27
- Status: In force; amended by TN5
- Question: "What should happen when a player leaves a tournament match that is under way, A (it runs on) or B (it
  pauses)?"
- Options:
  - "A: The match runs on (my recommendation). The clock keeps running and the remaining player can keep playing.
    Whoever left can come back, but loses the time they were away."
  - "B: The match pauses until the player is back." It would also need a time limit.
- Decision: "A: Match runs on", whether that competitor left or chose to watch. The other one plays on, the server's
  clock ends each phase, and the score decides, a tie too. The one who left can send nothing until they join again as a
  player. Their seat stays free for them, and nobody else can put them out while the match is played
  ([TN4](tn4.md#tn4)).
- How a competitor leaves: AR Eye Hunter's page has a button that works during a match. The page of Relic Hunters asks
  its player to withdraw or to finish the match first, as before, so there the account leaves by a request to the API.
- Leaving is not withdrawing: A withdrawal from the bracket is offered during a match and ends it at once. The opponent
  wins when the no-show time is over, ten minutes after the scheduled start by default. This entry does not change that.
- Both competitors away: The first competitor owns the match's room, and a room keeps its last owner, so that player
  stays a member without a connection. The clock needs no connection and ends such a match as well: after one minute in
  AR Eye Hunter, after at most twelve and a half minutes in Relic Hunters, within the 15 minutes that an empty room is
  kept.
- Reason, as the change gives it: The clock and the score decide a match, and neither needs both competitors in the room.
- Database writes outside AppInbox: none.
- Code and tests: `packages/relic-hunters/server/relic-tournament.ts` and
  `packages/ar-eye-hunter/server/arena-tournament-mutation.ts` check the player who sends a command, and no longer the
  presence of both; through each game's HTTP routes, with the commands a leaving page sends:
  `apps/relic-hunter-server-v1/test/relic-tournament-leave.test.ts`,
  `apps/ar-eye-hunter-server-v1/test/arena-tournament-leave.test.ts`; in a browser, where
  the other player plays on: `tests/playwright/ar-eye-hunter/tournaments.spec.ts`,
  `tests/playwright/relic-hunters/full-stack-tournaments.spec.ts`
- Source: the maintainer's answer in the coordinating session, and the pull request that makes this change
