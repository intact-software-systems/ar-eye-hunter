# Relic Hunters lets a competitor leave the room of a match being played

### TN5

- Date: 2026-12-28
- Status: In force
- Other entries: amends TN3
- Question: "Should Relic Hunters also let a player leave the room during a tournament match?"
- Options: "A: Keep it as it is", "B: Let them leave"
- Decision: "Sounds like we should let them leave." "Leave room" works for a competitor while a match is played, as
  "Leave arena" does in AR Eye Hunter. Before, the page refused it and asked the player to withdraw or to finish first.
- Publishing: "May I publish the Relic Hunters change as its own pull request and merge it once it's green?" Answer:
  "yes publish it".
- Leaving is not withdrawing: The page sends no command to the game. The match runs on ([TN3](tn3.md#tn3)), the seat
  stays the player's own ([TN4](tn4.md#tn4)), and "Enter tournament match" in the bracket brings them back as a player
  while the match runs, also after a reload.
- A leave chosen while a command is still under way, such as a plan just sent, waits for that command to end and then
  leaves by itself, so the plan still counts. Before, the page refused it with a message below the visible part of the
  panel. This holds for every expedition. Beside the button the page says "Leaving…" from the press on.
- The competitor who owns the room leaves it with the page only: a room keeps its last owner as a member.
- What the page says: Both games show the same sentence beside the button: `TOURNAMENT_LEAVE_NOTICE`.
- Where the page refuses another room to a player who is in a match, it names "Leave room". It named "Leave expedition"
  before, a button that a tournament match does not show.
- A page that has not read the game yet cannot tell a match from another expedition. It still asks the player to
  refresh before leaving, as before.
- Outside a tournament "Leave room" still takes the player's hunter out of the expedition first.
- Reason not recorded
- Database writes outside AppInbox: none.
- Code and tests: `apps/relic-hunters-v1/src/game/runtime/relic-expedition-participation.ts`,
  `apps/relic-hunters-v1/src/game/runtime/relic-departure.ts`,
  `apps/relic-hunters-v1/src/game/runtime/unfinished-expedition-refusal.ts`, `packages/shared-react/tournament-panel.tsx`,
  `apps/relic-hunters-v1/src/game/relic-hunters-runtime.ts`, `apps/relic-hunters-v1/tests/relic-hunters-runtime.test.ts`,
  `apps/relic-hunters-v1/tests/relic-tab-return.test.ts`,
  `tests/playwright/relic-hunters/full-stack-tournaments.spec.ts`,
  `tests/playwright/ar-eye-hunter/tournaments.spec.ts`
- Source: the maintainer's answers of 2026-12-28 in the coordinating session, and the pull request that makes this change
