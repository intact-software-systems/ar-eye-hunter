# Shared drawing in Dropworks

One to four invited players can draw anywhere on the same board. Rallar CRDT holds the finished strokes for one attempt. The host decides when the drawing closes, runs one Planck simulation, and publishes its poses and result. A phone that rejoins can recover the exact drawing used for the drop.

## What players experience

| Event | Room behavior |
|---|---|
| Two players start the sixteenth shape | The host grants the first reservation it accepts. A player can start moving their finger immediately. Show their line as tentative until confirmed, and show “Board full” if the request loses. Count completed shapes and open reservations together. |
| A player cancels or loses connection | Release their open reservation when cancellation or disconnection is detected. Keep their accepted strokes. Pause input on their device until it reconnects and catches up. |
| A player taps Ready | Enable Ready once their last edit has been accepted and they have no open stroke. Show **Keep drawing** while waiting. If the host accepts Keep drawing before the last ready vote, clear that player's vote. If it accepts the final vote first, freeze that attempt. |
| A guest leaves after finishing a ramp | Keep the ramp and the other players’ ready votes. Recheck readiness as soon as the active roster changes. A nonempty board drops if all remaining players are ready and the host is present. A returning guest starts unready if drawing is still open. |
| The host disconnects before the drop | Pause the workshop. When the original host returns to the active room, recover accepted ink, discard abandoned reservations, and refresh the roster before resuming. |
| The host loses Wi-Fi during the drop and the tab stays open | The host continues the same simulation locally. Guests see **Waiting for host**. When the host reconnects, guests resume watching if the drop is still running or see its final positions and result if it has finished. |
| The host chooses Edit & retry or Surprise me | Retry starts a new editable attempt with the frozen strokes and their owners. A new challenge starts empty. Late edits from the old attempt cannot enter either drawing. |

## Implementation

### 1. Admit invited players to one drawing

Start at the [guest frame policy](../../apps/api-v1/src/runtime/room-guest-frame-policy.ts), the [document authorizer](../../apps/api-v1/src/crdt/create-api-crdt-document-authorizer.ts), and the [room document example](../../examples/room-crdt-document/README.md). Today the frame policy rejects both CRDT topics for guests, and the room authorizer checks general membership and role. Neither check by itself expresses permission to edit one attempt.

Use an explicit host-authorized binding between the full room reference, the current attempt, and one drawing document. Only the authenticated room owner can activate or replace the binding. Use the existing AppInbox mutation path for authoritative changes. Apply the guest lease and binding checks to inbound edits, outgoing document delivery, and catch-up reads. Other rooms, documents, application scopes and administrative actions retain the default denial. Use the server-authorized path for document changes. A peer preview is disposable and cannot commit ink.

Give the game bounded edits for finishing a reserved stroke and undoing the player's own most recent accepted stroke. Validate the operation before accepting it into the shared document, including authenticated owner, attempt, editable phase, reservation, style, and coordinate bounds. A general-purpose map write would let a player replace another player's ink. Bind a reservation to an active session and one stroke ID. Retrying the same accepted operation has one effect. Key finished ownership to the admitted player so a renewed session for that player can still undo. A newly admitted player cannot inherit someone else's ink.

Open the drawing with Rallar’s `ws` document transport. Treat a successful local edit as pending until the server acknowledges its append. Render rejected or interrupted edits separately from accepted ink, then reconcile them on catch-up before enabling Ready. The [CRDT guide](../../docs/rallar-crdt-guide.md) describes the committed append response, authorized fanout and durable catch-up path.

**Evidence for this slice.** Two independent browser sessions create and join a workshop, add simultaneous strokes, undo independently, and recover the same drawing after reconnect. Exercise denied reads and writes for another document in the same room, another room, an expired lease and another player's stroke. Include actual guest catch-up and publication through the API. Check the affected server and browser packages.

### 2. Freeze a drawing and run the drop

Integrate through [WorkshopRound](../../apps/harbor-master/src/multiplayer/workshop-round.js), [WorkshopConnection](../../apps/harbor-master/src/multiplayer/workshop-connection.js), and the [drawing controls](../../apps/harbor-master/src/main.js). Retain the compact stroke representation used by solo play and the physics engine. Replace the editable multiplayer stroke array with the document view. Host room messages still carry readiness, board selection and attempt transitions. Keep RTC with per-peer WebSocket fallback for brush previews and motion.

Serialize reservation grants, release, readiness and the final close against the current attempt. Make accepted edits visible to the host before honoring that player's Ready vote. Fence closure against concurrent writes, and record the accepted document version and ordered stroke list as the input to one drop. Retries or duplicate final votes reuse that freeze. Guests joining mid-drop hydrate the frozen list before applying indexed physics poses. If the host reloads mid-simulation, preserve the prototype's existing **Edit & retry** recovery with that same drawing.

Keep solo play usable without a server. When starting a workshop from a solo drawing, seed the first document once. Version the shared workshop protocol. Include a player in the ready vote only once their tab has confirmed a compatible protocol and joined the attempt. An incompatible tab sees a reload prompt and cannot block the others from dropping.

Keep the final poses and result together with the frozen attempt ID while the host is offline. On reconnection to the active room, publish that state for the same attempt. Repeated deliveries have one visible outcome. A delayed result from an earlier attempt cannot replace the current board.

**Evidence for this slice.** In four browser sessions, compete for slot 16, cancel a reservation, retract Ready, disconnect a guest with finished ink, then drop with the remaining players. Assert the same ordered shapes and result on every device, including the returning guest. Exercise both orderings of Keep drawing versus the final vote, host pause and recovery, retry, reroll, and late delivery from a closed attempt. Check live RTC delivery and WebSocket fallback for previews separately from document convergence.

Run the app's round and physics tests with `npm test -w harbor-master`, its browser suite with `npm run test:browser -w harbor-master`, and its production build with `npm run build -w harbor-master`. Add focused authorization, AppInbox and black-box coverage for the affected API paths.

For the host recovery browser test, disconnect the host's network after the shapes start moving and leave its tab running until the result appears. Reconnect and verify that each guest leaves **Waiting for host** and shows the host's final positions and result for the original attempt. Repeat with a host-tab reload during simulation and verify that the frozen drawing reopens for retry.

## Why this approach

Direct guest access to an explicitly authorized document exercises Rallar's collaborative editing and catch-up in a real game. Having the host write every stroke on behalf of its guests would preserve the existing command model but would leave guest CRDT access untested. Opening the whole room CRDT topic would grant more access than one shared drawing requires.
