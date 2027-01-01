# Rallar Party

Trivia and Sketch use temporary accounts for private games. No registration is required. Reload in the same browser to recover an active seat. Arena publication requires separate consent.

Start a private Trivia game from the repository root with Node 26 and Bun. Run
`npm --workspace rallar-party run dev:api` and `npm --workspace rallar-party run dev`
in separate terminals. Open http://127.0.0.1:5282 in an isolated browser context
for each guest. The local API uses an in-memory database by default. A local
profile is for loopback testing. A phone needs a trusted origin reachable from
that device.

Choose **Host Trivia**, then **Invite players**. Other players open the QR link
or paste it into **Private invitation** and choose **Join game**. The host starts
with two to six players. Each question lasts twenty seconds. The first accepted
choice counts, one point for correct and zero for wrong or absent. The host
advances after each reveal. Once the fifth question closes, each returning
player confirms **Play again** before the host starts a rematch.
While the host is away, any seated player can start, advance and begin the
rematch. If everyone from an unfinished game has left, the people in the room
can start a new one.

## Playing from Game Night

In an evening with a six-seat Trivia court, each player claims a seat
and opens Trivia from Game Night. The quiz needs two to six players.
Once two have arrived, any seated player can start it and advance
after a reveal. Others can join until it starts. Someone who opens
Trivia later sees that the quiz started without them and can play the
next one. Reopening the same game preserves the question deadline. Use
**Return to Game Night** after the fifth question. The organizer collects the standings once,
then releases the court. Each player gets one evening point for every
place between their rank and the number of people who played. A seat
that did not play gets none and holds nothing up. Closing the evening
ends access immediately.

This match has no separate invitations, rematches or public audience.
The paired Game Night TV stays in the lobby. Standalone Trivia remains
available when the evening has no Trivia court.

## Private screens

The public app address opens the entry page. By default, guest games stay out of
discovery. Anyone with a valid player link
can preview the game name and open seats, then choose **Join game** to
take an available seat. Share each link or QR code only with people you trust.

With one spectator enabled in the temporary-room policy, the host can open
**Invite one watcher**. Use the separate Watch link or QR code on a TV in
its own browser profile and choose **Watch**. The TV shows the current
question and timer, then the explanation and standings. It has no vote.
Anyone with a valid watch link can take the open viewing spot.
**Remove watcher** disconnects the viewer and invalidates both the player
and watch links. Players already in the game can keep playing.

## Ownership

- [Party](src/party.tsx) renders the lobby and phone views. The shared
  [guest entry](../../packages/shared-web/game/temporary-game-seat.ts) owns
  admission and recovery. The [game feed](../../packages/shared-web/game/temporary-game-feed.ts)
  rereads private state before offering a retry with the same request ID.
- [Server startup](server/api.ts) installs the shared
  [guest routes](../api-v1/src/game/serve-temporary-game.ts) and
  [AppInbox turn service](../../packages/shared-server/game/temporary-game.ts).
  It verifies room and guest authority, checks the roster and runs
  [Trivia decisions](server/trivia-game.ts). The group guard, save, opening
  deadline and acknowledgement commit together. A conflict returns to AppInbox.
- [Scheduled delivery](../../packages/shared-server/game/temporary-game-deadline.ts)
  enqueues a separate server command. The current occurrence and cutoff must
  still match. [Question closure](server/trivia-state.ts) projects scores and
  the final validated result. Browsers receive only their own accepted answer,
  current question and permitted reveal. Neither a browser clock nor a host
  command closes a question.

Run `npm --workspace rallar-party test`, `npm --workspace rallar-party run build`
and `npm --workspace rallar-party run test:browser`. The Chromium journey starts
both servers itself and plays five real answer windows. Stop local servers
before running it. For a standalone persistent API run `bun server/api.ts`
from this directory with strict read authorization, both room data bindings,
stable credentials, a persistent database and queue workers. The local clock
comparison assumes calibration and decision on the same node.

## Public Trivia

Standalone games start private.
After the game starts, each player can open **Arena audience** and
sign in with a distinct account registered on this server. Each must
agree to this match. A searchable alias is optional. Only then can the
host publish and independently enable Watch or Arena TV.

These broadcasts take no private screen spot. They show the current
question and choices, with the solution only after closure. They omit
individual answers, names, invitations and future prompts. Any player
can withdraw to hide the match without ending play. A new game needs
fresh consent. Signing out alone keeps the existing decision.

## Sketch

Choose **Sketch** or open `/sketch`. The host invites
one partner and optionally one watcher. Once the partner arrives, choose
**Start drawing**. The artist has a 12 by 12 pad. Tap or drag to draw,
start on ink to erase, or move with arrow keys and press Space. Drafts
stay on the device until **Share drawing**. Reloading loses unshared work.

Both players share a two-minute deadline and earn one point together if
the partner solves the drawing in three guesses. Use a single English word.
The game checks each guess privately. The partner sees the answer when
the round ends. A watcher sees the shared picture, time, remaining attempts
and outcome. The watcher never receives the word or guesses. Choose
**Exit game** and host another room to play again.

[Sketch](server/sketch-game.ts) uses the same temporary rooms, guest roles,
AppInbox actions, deadline service and browser timer as Trivia. A single
artist submits one picture, so there are no concurrent edits for a CRDT to
merge. Guesses require an authoritative score and must stay out of room
messages. The save contains the submitted picture, prompt and outcome.
Treat invited viewers as trusted. Keep public play disabled until content
reporting, moderation, retention and deletion have approved owners.
Sketch has no Game Night or Arena integration.

For a configured deployment, add a two-player temporary room policy with
one spectator under `rallar-party-sketch`. Register its room-owned binding
in workspace `default`, namespace `rallar-party`, store `sketch`. Serve both
paths from the same origin.

## Production Worker

Follow the [game deployment runbook](../../docs/production-deployment.md#game-workers).
Allow both [public addresses](../../docs/production-deployment.md#public-addresses) of the Worker on the game API.
Use `PARTY_API_TARGET` for an alternate HTTPS API origin.

Hetzner runs Trivia and Sketch on the shared API-v1 replicas.
