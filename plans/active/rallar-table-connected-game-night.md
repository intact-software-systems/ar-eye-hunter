# Rallar Table Phase 6 — Connected Game Night

**Product and implementation proposal** for [PR #1238](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238). Keep the plan and all implementation on `codex/rallar-table`.

## A night around two tables

Bea installs Rallar Table, opens the host's invitation in the app and joins the Checkers queue. She chooses **Notify me when my table is ready**, puts her phone away and helps with dinner. When a pair finishes, the host releases the table. Bea taps **Your table is ready**, sees the time left and chooses **Take seat**. The host sees one Bea in one seat. The other game continues.

If Bea is too late, opening the same alert explains what happened and offers **Play next** when eligible. If she declines notifications, she can watch a game while waiting and take the seat in the lobby. Nobody needs an account, an installation or notification permission to join.

The primary success measure is whether the guest and host agree on the seat after the phone has been closed, disconnected or replaced. Record delivered alerts, timely returns, expired returns and missed deliveries separately in field trials. Require zero duplicate seats, unauthorized claims, interrupted unrelated rounds or leaked private views. Push delivery is best effort.

## Starting point

The [Game Night pilot](../../apps/rallar-table/README.md#game-night-pilot) supports six guests, two tables and one game per evening, currently Checkers or Battleship. [Navigation](../../apps/rallar-table/src/game-night/game-night-navigation.ts) keeps the active or paused lobby in tab history. [Event entry](../../apps/rallar-table/src/game-night/event.ts) restores a scoped visit. [Seating](../../apps/rallar-table/src/game-night/seating.tsx) already owns queue actions, offer expiry and explicit seat acceptance.

The [pickup event example](../../examples/pickup-event/README.md) demonstrates installation, push consent, recovery and guest transfer. Reuse the [Rallar event SDK](../../packages/shared-web/browser/rooms/events/) for those operations. Table owns the words, screens, navigation and match experience. Preserve the existing referee and private views. No platform changes are assumed. Reproduce any gap against the public behavior before proposing a shared fix.

## First two implementation slices

### 1. Install Rallar Table and return to a night

- Add a stable app identity, scoped start URL, standalone manifest, regular and maskable icons, Home Screen icon and a TypeScript service worker to the [Vite app](../../apps/rallar-table/vite.config.ts). Serve the built worker with the correct scope over trusted HTTPS. Keep invitations and guest data out of installation metadata.
- Offer **Install Rallar Table** from the library and before joining. Use the browser install flow where available and show Home Screen instructions otherwise. Hide the invitation to install in standalone mode. Keep **Continue in browser** available. Support small screens, safe areas, keyboard navigation and screen readers.
- Launch to the library with **Resume Game Night** for a known visit. Retain only a scoped lobby reference for discovery alongside existing credentials. Revalidate the visit through event entry. Clear invalid references on confirmed removal or closure. Preserve retry on connection loss. When storage is separate, guide the player to scan or paste the invitation in the installed app before joining. Never silently create a second participant.
- Start with a network-dependent app. Leave API requests, round traffic, credentials, invitations and private views out of response caches. Offer retry on connection loss and defer disruptive updates until play is safe. A failed registration must leave ordinary browser play usable.

**Exit test.** Inspect the production manifest, icon responses, worker scope and update behavior. From visible controls join, pause, close and reopen with empty tab history. Compare the roster with the host. Test fresh storage, disabled Game Night, invitation cleanup, unavailable network, a worker update during play and normal Computer and Friend launches. Install and relaunch on a physical iPhone and Android phone.

### 2. Get a table-ready alert and return safely

1. Prepare the worker and read `readCourtAlertPublicKey` before the gesture. Confirm the active worker understands alert clicks. Operators configure the same VAPID keys on API replicas through secret storage. Only the public key reaches the app. Show unavailable, permission denied, pending, enabled and retry states independently from **Play next**.
2. Call `enableCourtReadyNotifications` directly from the guest's tap. Confirm consent for this event and device before showing success. **Turn off alerts** uses `disableCourtReadyNotifications` without unsubscribing other events. Cover denied permission, lost replies, changed guest, removal and closure. Never prompt on page load.
3. Use [notification decoding](../../packages/shared-web/browser/rooms/events/court-alert-notification.ts) with generic Table wording and preserve the SDK tag and data. Use [click handling](../../packages/shared-web/browser/rooms/events/court-alert-click.ts) for both existing windows and cold starts. Keep the lock screen free of names, invitations and board details.
4. Resolve an alert before ordinary invitation routing. Handle a launch fragment, a focused window message and a Home Screen launch that lost its URL. Use scoped saved event references to read pending SDK clicks even without tab history. If several events have alerts, let the player choose. Protect an active match with a return banner. Reject malformed or foreign scope and require existing guest access.
5. Refresh the private event view and use `courtAlertStatus` with server time. Present the existing seat controls only for a confirmed live offer. A tap never claims a seat. Show an old offer as expired even when a newer offer exists. Present the new offer separately. On uncertain time or failed refresh, retain the hint and offer retry. Clear only the handled hint after explicit action. Repeat taps after acceptance lead back to the occupied seat.

**Exit test.** Exercise real queue rotation with two tables. Test cold and warm opens, duplicate clicks, older alerts after reassignment, missing credentials, offline retry and consent withdrawal. Verify the host's roster, occurrence and unaffected game after each case. A simulated click proves routing only. Require real closed-app delivery and both timely and late opens on each physical platform.

## Rallar diagnostics panel

Include a developer-only, read-only **Rallar diagnostics** drawer in Phase 6. Make it available in field builds during alert qualification and keep it off in ordinary builds. A tester should be able to explain why a guest missed a seat without opening a remote debugger.

| Question                        | Evidence to display when available                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Can this device receive alerts? | Standalone state, worker readiness, push capability, permission and confirmed event consent                             |
| What happened after the tap?    | Relative times for click recovery, refresh, current or expired offer, claim outcome and reconnect                       |
| Is the game connected?          | Actual transport per connection, measured round-trip time and sample age, disconnects, retries and last successful sync |
| Who controls play?              | Local role, host or director status, referee mode, table occurrence and last accepted match revision                    |

Treat missing measurements as unknown and distinguish inapplicable modes. Separate the lobby, Friend connection and round socket. Show stale observations as stale. Reuse existing observations without sending probes, opening connections or affecting game decisions. Keep a bounded in-memory history and clear it on identity or event changes.

**Copy diagnostics** previews an allowlisted report for manual sharing. Exclude names, identifiers, URLs, codes, credentials, endpoints, raw messages, board positions and hidden pieces. No automatic upload. Prove that a forced disconnect and expired offer are distinguishable, that opening the drawer leaves play unchanged and that a Battleship spectator cannot recover private data from either view or export.

## Remaining Phase 6 outcomes

Promote the next outcomes after reviewing installation and alert evidence. Bring transfer forward if separate browser storage prevents a reliable return.

| Outcome                         | Player-visible release condition                                                                                                                                                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move a guest to another device  | A waiting or offered player can use Rallar guest transfer even at capacity. Position and original deadline survive. Cancellation, retry after a lost reply and an old-device alert are understandable. The recipient opts in separately.                                   |
| More games at Game Night        | Start with Hex, Reversi and Four in a Row using the existing rules and boards. Each supports queue, play, watch, reconnect, result and rotation while retaining Computer and Rallar Friend play.                                                                           |
| Mixed human and computer tables | A host can offer an explicitly labeled computer opponent with player consent. Waiting humans have priority before a round starts. No fake guest accounts, mid-round displacement or hidden-information advantage.                                                          |
| Evening standings and TV view   | A read-only display follows both tables without taking a seat. Count each completed round once across reconnect and host handoff. Separate computer results, omit interrupted games and reveal only spectator-safe information. Explain any loss of history after restart. |
| Optional timed games            | Pilot one public two-player game with an untimed default. The referee resolves timeout versus move once. Both players and watchers agree after backgrounding or reconnect. Offer deadlines remain independent of game clocks.                                              |

Keep public matchmaking, permanent rankings, correspondence play and durable match recovery outside this phase.

## Evidence and rollout

- Start each slice with the current user journey and a failing behavioral case for any bug. Use separate implementation, testing, product review and PR review agents. Assign findings to a separate test-first fixer and repeat both reviews until clean. Record material decisions, results and remaining risks in the same draft PR.
- Run focused Table tests, affected [Rallar event tests](../../packages/tests/shared-web/rooms/events/), then Table typecheck, production build and [Game Night browser journeys](../../apps/rallar-table/browser/game-night/). Check builds with Game Night enabled and disabled. Exercise visible controls against a real event. Use deterministic browser fixtures for provider failures.
- Extend the [Wi-Fi field test](../../apps/rallar-table/field-test.md) with an independent host, installed iPhone and Android clients and a guest without alerts. Record OS, browser, build, delivery outcome and observed seat transitions without personal data. Repeat after host handoff and a network interruption. Leave physical results explicitly pending until observed.
- Roll out installation first, then opt-in alerts in a configured pilot. Keep the existing lobby usable if push fails. On rollback hide new enrollment, preserve opt-out and safe handling of in-flight clicks, and ship a replacement worker at the same scope. Verify existing installations recover without clearing guest credentials. Gate later capabilities independently.
