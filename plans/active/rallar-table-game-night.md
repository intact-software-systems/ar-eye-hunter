# Rallar Table Game Night — product and implementation plan

> Proposal for Phase 4. Use superpowers:subagent-driven-development for implementation. The checkboxes describe future work.

**Goal** — Six friends scan one invitation, play at two boards and take turns throughout an evening without creating accounts or exchanging another link.

**Architecture** — One private Rallar event hosts the evening. Each court is a table and each new occupancy identifies a separate round. Table presents the lobby and connects admitted players to the existing game rules and boards.

**Stack** — TypeScript, React, Three.js, Rallar browser room events, Vitest and Playwright.

**Spec** — The [product experience](#product-experience) and [field acceptance](#field-acceptance) below define the proposed release.

## Product experience

Four people meet for Checkers. Alex taps **Host Game Night** in the library and holds up a QR code. Bea, Cam and Dani scan it, pick display names and see one table. Bea and Cam tap **Play next** and accept their seats. Alex stays in the lobby with Dani. They follow the board and queue for the next game. When the game ends, Alex releases the table. Alex and Dani accept the new offers. Bea and Cam can now watch or join the back of the queue.

The defining moment is the second opening move. The organizer is now playing, the previous pair can still follow the evening, and nobody has had to organize another room.

**Interrupted rounds.** A confirmed early exit interrupts the round without awarding a win. On a temporary disconnect, pause play and let the same verified player resume if the authority still has the position and the occurrence is active. Give the organizer an explicit End interrupted round action after confirming the interruption. No automatic forfeit or replacement. If the director is lost and recovery is unavailable, end the round as interrupted. Reject any later return to a released round.

**Rotation.** Queue as individuals for the pilot. Rallar offers the oldest eligible players the seats. If only one enters, wait for the next valid offer to fill the other seat or let the organizer release the incomplete table. Start only with two confirmed players. The organizer releases finished rounds manually. Nobody is automatically requeued.

| Screen        | What people see and can do                                                                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Library       | Host Game Night, scan an invitation or continue using the existing computer and friend modes. Show hosting only where enabled.                                                    |
| Welcome       | Show the event and request a name and explicit Join. Explain expired, closed or full invitations and offer a way back. Provide a shareable link for people without camera access. |
| Lobby         | Show each table's game, occupied seats, turn and public board when available. Offer Watch, Play next and Leave queue. Distinguish watching from waiting for a seat.               |
| Seat offer    | Show the table, remaining time and Take seat. An expired offer returns to the current event with a clear way to queue again.                                                      |
| Board         | Keep the familiar board and move controls. Show who moves next, reconnection status and a confirmed leave action. Watchers get a read-only view.                                  |
| Result        | Show the outcome, Back to lobby and Play again through the queue. Give the organizer a clear release action. Confirm interruption of an unfinished round separately.              |
| Host controls | Share the participant invitation, manage occupancy, hand over control with acceptance and close the evening. Keep these available while the host plays.                           |

Keep table names, state and actions readable without relying on color. Announce offers and turn changes to assistive technology. Keep the primary action visible on a small phone in portrait. Never take a seat simply because someone opened a link.

## Global constraints

- Preserve all 13 [existing games](../../apps/rallar-table/README.md) against the computer and existing friend flows. Solo play stays independent of Rallar availability.
- Follow [Rallar's event contract](../../docs/product.md#guest-hosted-events) and the [pickup example](../../examples/pickup-event/README.md). Enable guest creation only for the intended application and workspace under the configured policy. Keep host proof on the creating device. Share only the participant invitation.
- Rallar owns admission, queue order, offers, membership, host rights and court release. Use the scoped event view and current grants. Names, countdowns, cached state and presence confer no rights. Never allocate seats in a second Table queue.
- The [existing game-night module](../../apps/rallar-table/server/game-night.ts) changes games for a fixed group. Leave that flow intact. A rotating table gets a fresh roster per occurrence. No substitutions in a live match. End the old subscription and discard its state before displaying another round.
- Keep organizer, game director, player and watcher rights separate. A host may watch. A watcher may queue. Neither role grants moves or private views. A host transfer alone cannot transfer a live game director.
- Keep changes in Table unless a minimal reproduction against a supported Rallar surface proves a platform defect. Capture expected and observed behavior and a failing shared regression before a platform fix. An unsupported capability is a product decision. No new persistence or platform API is assumed.

## Review focus

| Failure to challenge                              | Required observation                                                   | Proof   |
| ------------------------------------------------- | ---------------------------------------------------------------------- | ------- |
| A copied participant link opens on another device | The visitor cannot release a table or act as host                      | Slice 1 |
| A refresh follows a lost join response            | One participant survives and the user can recover or explicitly rejoin | Slice 1 |
| Two players have identical names                  | Offers and turns follow distinct admitted identities                   | Slice 2 |
| A phone sleeps through an offer                   | A late tap cannot displace the next person                             | Slice 2 |
| An old tab sends a move or release after rotation | The new game and its players remain unchanged                          | Slice 2 |

## Implementation

Paths below are relative to [apps/rallar-table](../../apps/rallar-table). Start with two independently demonstrable slices. Update the next two only when the earlier evidence is available.

### 1. Get four browsers into one private lobby

**Deliverable** — One signed-out host and three visitors can enter, leave and recover a shared lobby using a single invitation. Keep the entry behind an opt-in until the first playable rotation passes.

- [ ] Run the pickup example with the intended API policy and isolated browser profiles. Verify creation, participant redemption, view subscription, host-only actions and recovery after a dropped response. Record which operations work on the actual Table scope. Confirm guest credentials can coexist with an existing friend session without logging it out.
- [ ] Add `browser/game-night.spec.ts`. Start with the missing Host Game Night action. Exercise one QR, one copied link and a repeat open. Assert four distinct participants, no account prompt, no duplicate after refresh, no visitor host rights and clear disabled, invalid, full and closed states. Run the focused browser command below and confirm the first failure.
- [ ] Extend `src/main.tsx` and `src/library/game-library.tsx` with a lazy Game Night entry. Route both scans and initial URLs through the same classification before the current friend fallback. Preserve fragment removal and the existing friend code flow. Test malformed and wrong-scope invitations in `tests/game-night-invitation.test.ts` before extending `src/read-invitation.ts`.
- [ ] Create `src/game-night/event.ts` for scoped guest creation, redemption, event view subscription and cleanup using the [shared browser SDK](../../packages/shared-web/browser/rooms/events/rallar-room-event.ts). Reuse SDK credential storage and recovery. Create `src/game-night/lobby.tsx` to render the current view, share the participant QR and leave. Reuse the invitation UI and scanner without exposing host credentials.
- [ ] Repeat the focused checks. Inspect history, logs and failure artifacts for invitation or credential leakage. Verify a private friend link still opens the correct game and a computer match starts with the API offline. Review and commit the lobby independently.

### 2. Play, watch and rotate one Checkers table

**Deliverable** — Complete the four-person story above with the organizer outside the first pair. A lobby roster alone does not satisfy watching.

- [ ] Probe a two-seat court using the SDK's `enterCourt()` and inspect the admitted identities and director capability against `src/online/online-table.ts`, `src/online/table-presence.ts` and `src/table-participants.ts`. Checkers currently depends on the room creator. Prove who can start and advance the match when the host stays out. Probe spectator admission on a private court while keeping queue eligibility.
- [ ] If the existing director cannot run the court, evaluate a Table referee using existing Checkers rules and verified guest membership. The account check in `server/verify-player.ts` cannot be bypassed. If spectator entry costs a queue place, prove a permitted public board feed to the lobby. If either proof fails, keep the pilot private and publish the precise gap before expanding scope.
- [ ] Extend `browser/game-night.spec.ts` with the complete rotation. Assert both watchers see the same opening move, cannot move and occupy no seats. Finish a legal game, release its occurrence, admit the waiting pair and play another move. Confirm the new board starts clean. Run this test red before connecting the board.
- [ ] Extend `src/game-night/event.ts` and `lobby.tsx` with queue, offer, entry and release actions. Refresh the event view on resume or ambiguous completion. Use the server's offer expiry and occurrence identity. Verify that the guest retains lobby membership and identity across court entry and release. Keep the full event roster private to the organizer.
- [ ] Add `src/game-night/checkers-table.tsx` to connect the proven authority to the existing board. Derive the player seats from the admitted roster. Project only public positions for watchers. Reject unauthorized commands at the authority even with a modified UI. On director loss show an explicit interrupted state and a safe release path.
- [ ] Add adversarial tests in `tests/game-night-round.test.ts` and the browser journey for identical names, expired offers, duplicate claims, abandoned half-filled tables, interrupted rounds, same-player recovery and stale moves or releases. Assert no third player, no stranded court and no cross-round mutation. Re-run the focused checks, review and commit the playable pilot.

### Verification and review for both slices

From the repository root run `npm --workspace rallar-table run test:browser -- game-night.spec.ts` for each new journey. Run `npm --workspace rallar-table test`, `npm --workspace rallar-table run test:browser` and `npm --workspace rallar-table run build` before accepting each slice. Require the new assertions, existing journeys and build to pass. Add affected shared checks if a reproduced platform issue expands scope.

Keep one branch and one draft PR. Use separate agents for implementation and testing, then independent reviews of the player experience against this goal and the actual PR diff. A separate fixer reproduces each finding with a failing test before changing its owner. Repeat review until clean. Document evidence, decisions, limitations and the next outcome in the PR after each slice. Record accepted design rulings in the [Table decision record](../../docs/decisions/rallar-table.md).

## Later outcomes and release boundary

1. **A full evening.** Six devices, two simultaneous Checkers tables and two waiting watchers. One table rotates while the other continues unchanged. Demonstrate accepted host handover and the configured response to abrupt host loss.
2. **A second game with secrets.** Qualify Battleship separately against the server referee. Inspect actual watcher, opponent and former-player payloads for hidden ships. Verify guest identity on every command. Offer mixed games only after proving that players can consent to the offered game. Keep identical courts if matching cannot express preferences.
3. **A repeatable Rallar field test.** Reproduce the scenarios below on real devices. Promote repeatable platform failures to focused shared tests. Use the shared black-box runner for new REST coverage. Keep personal diagnostics opt-in and redacted.

The first public release requires the two-table Checkers evening and field acceptance. Battleship is a separate follow-on and cannot ship until its privacy checks pass. Extend the catalogue one game at a time by proving seat counts, authority, public projection, disconnect behavior and reset. Preserve existing modes for every game. Defer push alerts, transfer codes, tournaments, persistent standings and scheduled nights until the core evening works. Roll back by disabling new hosting, letting active nights finish or explicitly closing them, then hiding entry.

## Field acceptance

Run on trusted HTTPS over home Wi-Fi with at least one iPhone and one Android phone. First verify that each device can load the page and reach the API. Record network failures separately from admission and gameplay failures. Browser automation cannot substitute for a physical device result.

| Exercise                                             | Pass condition                                                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Scan together and refresh during entry               | Four distinct participants, one host, no duplicate seats or sign-in detour                                                          |
| Lock a phone during an offer and return after expiry | The current allocation wins and the stale phone can queue again                                                                     |
| Interrupt Wi-Fi immediately after a move             | All authorized views agree on the same turn and position after recovery, or explicitly show interruption. No second move is applied |
| Rotate twice without rescanning                      | Both waiting players play, former players lose control and every new board starts clean                                             |
| Hand over hosting and close the original browser     | Exactly one organizer can release the current occurrence. A separate director loss is reported honestly                             |
| Run two tables and release one twice                 | The other table continues and the replacement round survives the delayed release                                                    |
| Close the event and reopen the original QR           | No new admission or action against a closed table                                                                                   |

Record device and browser versions, successful attempts over total attempts, time from scan to lobby, time from release to next move, recovery time and any intervention needed. Compare observed states across devices using temporary labels. Exclude names, full URLs, credentials, private positions and raw traces. Any unauthorized move, private disclosure, duplicate seat or silent divergence blocks release. Report untested cases explicitly.
