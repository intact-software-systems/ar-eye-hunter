# The room of a tournament match being played

### TN4

- Date: 2026-12-28
- Status: In force
- Question: "Protect both tournament seats, and merge it with "match runs on" once green?"
- Options: "A: Protect and merge", "B: Leave as today"
- Decision: "A: Protect and merge". While a tournament match is played, nothing changes in its room that touches the two
  seats or the entry. A competitor gives up and takes back their own seat by their own command, and nobody else does
  either for them or takes a seat. The room keeps its state, its join mode and its limits. A command that would write
  anything else is refused with 403 `group-policy-denied`. The room does not become the lobby of an event either.
- A match room has no lobby, also in an application whose other rooms have one (`group.roomLobbyPoliciesByApplication`):
  a lobby hands on the seat of a player who is away.
- Judged by what a command would write, not by its name. Only the commands named as writing neither members nor settings
  skip the check, so a new command that `computeGroupMutation` computes falls under it. The changes of event rooms are
  computed beside it; `attachLobby` keeps a match room from becoming one.
- Unchanged: Others may join to watch, the managers put out spectators and change the room's name and listing, and the
  ownership can pass to the other competitor. The owner of a room still cannot leave it or only watch before passing it
  on. Before a match there is no room, and after it the room is managed as any other.
- Reason, as the change gives it: The bracket binds the match to its two competitors and to its room, so both stay
  until the match has its result. The room of an event works in the same way.
- What ends a match: Its clock and its score, a withdrawal by either competitor, or the organizer who cancels the
  tournament. Retention still removes a room that is empty for 15 minutes, and a guest's time still ends.
- Cost: A manager cannot put out the other competitor before the match is over: one minute in AR Eye Hunter, at most
  twelve and a half minutes in Relic Hunters. Commands on members and settings read the match of the room, and only in
  rooms with exactly two seats, which every match room has.
- The match is read outside the write transaction, after its room: it starts in the transaction that creates the room,
  so a command that finds the room finds the match. A match that ends after the read leads to one refusal, which the
  next request does not get.
- Database writes outside AppInbox: none.
- Code and tests: `packages/shared-server/rallar-system/tournaments/assert-tournament-room-kept.ts`,
  `apps/api-v1/test/tournaments/tournament-match-room-governance.test.ts`
- Source: the maintainer's answer of 2026-12-28 in the coordinating session, and the pull request that makes this change
