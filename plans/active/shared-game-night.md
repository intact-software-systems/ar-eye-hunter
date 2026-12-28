# Shared Game Night across Rallar Table and Rallar Cards

Implementation proposal for review. Table is the first consumer of the extracted UI
and middleware. Cards is the second independent SPA. Game Night becomes a separate
host once both games can participate in the same event. Each game keeps its own
launch page, release cycle and standalone play.

## What players should be able to do

Six friends join one evening from a QR code without creating accounts. Two play
Checkers in Table while four play Hearts in Cards. A TV shows the board, the current
trick and public scores. A player reloads Cards and gets their own hand back. After
the games, the players return to the same lobby, swap activities and play again.
Nobody scans a second invitation. Closing one court leaves the other match intact.

Use this as the release exercise across three distinct HTTPS origins. Start with
Checkers and Hearts because the first already supports Game Night and the second
requires four private views. Both choices are proposed pilot scope.

## Ownership and dependencies

| Owner                   | Reuse or extract                                                                                 | Keep outside this boundary                      |
| ----------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| Rallar shared contracts | Scoped room references, events and match results. Add explicit activity and occurrence bindings. | Game rules and UI labels                        |
| Rallar Web              | Guest admission, invitation recovery, offer refresh, device transfer, launch and return          | React, app routing and service worker ownership |
| Rallar React            | Optional accessible controls driven by browser state and actions                                 | Global CSS, mandatory shell or credentials      |
| Rallar Server and API   | Event authority, scoped admission, delegation, pairing and accepted result records               | Legal moves, hands and board positions          |
| Table and Cards         | Game setup, referee, private and public views, native results and standalone modes               | Other applications' credentials and rosters     |
| Game Night              | Activity selection, host controls, TV composition, evening scoring and navigation                | Game state and independent identity stores      |

Reuse [room events](../../packages/shared-server/rallar-system/room-events/),
[the browser event owner](../../packages/shared-web/browser/rooms/events/rallar-room-event.ts)
and [shared React panels](../../packages/shared-react/). Keep dependencies pointing
from apps into packages. Neither SPA imports the other. Keep the platform usable
without React. Prefer an existing service or component when its semantics fit.

Phases 1 and 2 can ship separately in Table. Phase 3 proves mixed activities in one
scope. Phase 4 can start after the first two. Phase 5 needs both 3 and 4. Phase 6
moves hosting only after the cross-app journey works. Revisit the next two slices
after each pair using the observed failures and adoption costs.

## Phase 1 — Join and resume through shared UI

**Deliverable:** A Table guest can join, take a seat, disconnect and resume using
shared controls with the current invitations and event service.

1. Exercise [guest entry](../../apps/rallar-table/browser/game-night/guest-lobby.spec.ts)
   and [recovery](../../apps/rallar-table/browser/game-night/recovery.spec.ts) through
   visible controls. Add coverage for denied camera access followed by paste,
   an expired offer opened from an alert, and switching accounts on one device.
2. Separate [admission](../../apps/rallar-table/src/game-night/game-night-admission.ts)
   and [visit recovery](../../apps/rallar-table/src/game-night/game-night-visits.ts)
   from Table's game selection. Let shared-web own scoped visit restoration,
   cancellation and invalidation using existing guest grants and credential storage.
   Preserve initial `rallar.setup` and the separate post-login `rallar.start` path.
   Reread the private event view before offering a claim. A click never takes a seat.
3. Move reusable parts of [scanning](../../apps/rallar-table/src/qr-scanner.tsx)
   and [seating](../../apps/rallar-table/src/game-night/seating.tsx) to shared-react.
   Provide QR, paste, guest name, queue, offer countdown and resume controls.
   Accept labels, theme variables and actions. Keep Table link decoding, titles,
   layout choices and worker click routing in the app. Release camera streams,
   subscriptions and timers on exit.
4. Replace the corresponding Table implementations in the same change. Check
   existing matchmaking and party panels before adding controls. A signed-in
   party and a guest gathering have different admission rules.

**Exit:** Verify keyboard and phone entry, focus recovery, screen-reader status,
reload, expired offers and transfer to a second device. The old device loses its
place and the receiving device chooses its own alert consent. Run affected
shared-web and shared-react tests, Table typecheck/build and the guest, visits,
alerts and transfer browser suites. No change to invitation format or storage
scope is required for this slice.

## Phase 2 — Verify participation in shared middleware

**Deliverable:** The Table referee calls a reusable server admission capability
before accepting a participant and before disclosing another private view.

1. Use [player verification](../../apps/rallar-table/server/verify-player.ts) and
   [round verification](../../apps/rallar-table/server/verify-round.ts) to separate
   authenticated state reads from Table policy. Preserve bounded retries of the
   full session and membership read on throttling. Keep manual redirect handling
   and require a direct successful response on Workers. Never forward a bearer
   credential to another origin.
2. In shared-server, check the principal, session, full lobby and court references,
   event lifetime, role and current occurrence against authoritative state.
   Players need a claimed offer, matching offer revision and active court session.
   Watchers need current viewing rights and receive no player seat. Keep lobby,
   standings and organizer access distinct. Distinguish unavailable verification
   from denial. Neither permits private output.
3. Integrate through [EventCourts](../../apps/rallar-table/server/event-courts.ts)
   and [TableRound](../../apps/rallar-table/server/table-round.ts). Recheck access
   on reconnect, commands and protected publication. Discard pending work if
   the socket, seat or occurrence changed during verification. Keep game choice,
   board projection, rules, clock consequences and socket framing in Table.
   Preserve the existing [endpoint origins and limits](../../apps/rallar-table/server/attach-tables.ts).
4. Move reusable assertions into server behavior tests. Retain end-to-end tests
   for [seat replacement](../../apps/rallar-table/tests/game-night/round.test.ts),
   [hidden fleets](../../apps/rallar-table/tests/game-night/battleship.test.ts)
   and [Worker reads](../../apps/rallar-table/tests/verify-player.test.ts).
   Run shared-server checks, Table and Worker builds and the browser rotation
   and fleet scenarios. Remove superseded local verification in this slice.

**Exit:** Wrong workspace, revoked watcher, delayed verification and replacement
offer all fail closed. A throttled legitimate player can recover. A released
court cannot leak the previous match. The shared package has no Table imports.

## Phase 3 — Choose an activity per court

Today [Table parses ordinary lobby titles](../../apps/rallar-table/src/game-night/round.ts),
[limits layouts](../../apps/rallar-table/src/game-night/table-layout.ts) and
applies one game to every court. The [event contract](../../packages/shared/api/room-events/room-event.ts)
has an event-level matched activity and court capacities. Neither identifies a
different game for each allocation.

**Outcome:** A trusted, deployment-configured catalogue identifies application,
activity, variant, supported seat counts, capabilities, protocol version and
approved launch origin. Bind the selected activity and settings to a court
occurrence before offers. A party queues for a compatible activity and size.
Changing activity requires release and a new occurrence. Existing matched events
retain their agreed activity. Display names can change without changing rules.

**Exit:** Run Checkers and Hex simultaneously in Table. Rotate one court, rename
the event and reconnect both groups. Reject old offers, unsupported variants and
incompatible parties. The other match continues unchanged. Decide the public
contract migration before changing existing readers or persisted events.

## Phase 4 — Prove independent adoption in Rallar Cards

**Outcome:** A separately built and deployed Cards SPA offers one complete
four-player Hearts match with its own invitation, shared join and resume UI,
server referee and public spectator view. Cards owns dealing, passing, legal
plays and scoring. Table remains independently deployable. Keep generic deck
or game-engine work out of this pilot.

**Exit:** Four separate browsers join Cards without a Game Night host. A fifth
watches. Check delivered messages as well as the UI for hidden cards. Recover
one seat, deny its replaced session, complete the match and start another.
Run both app builds and the same shared admission scenarios against both games.
Use the differences to decide which remaining lobby, alert and match controls
belong in shared-react.

## Phase 5 — Launch across origins and return with a result

**Outcome:** Table's host can allocate Hearts alongside Checkers. Keep the event
court in the host scope and link its occurrence to a distinct destination match
with a full room reference. Rallar owns the binding. Neither a bare room ID nor
a matching display name establishes access.

- After explicit acceptance, exchange a short-lived, single-use launch grant for
  a destination session. Bind it to participant, role, destination, activity,
  occurrence and match. Allow only registered launch and return destinations.
  Keep reusable secrets out of URLs, logs, referrers and browser messages.
  Never copy organizer rights or depend on cross-origin storage.
- Preserve the event identity and return path. A failed launch offers retry from
  the event after revalidation or releases the seat on expiry. A repeated
  redemption cannot create another seat. A lost response must recover the
  existing assignment. Revocation and rotation invalidate destination access.
- Use [Rallar match results](../../packages/shared-server/game/match-result.ts)
  with server authority for both pilot games. Accept one final result per bound
  attempt from the authorized referee. A repeated identical report returns the
  same receipt. Reject conflicting or stale reports. Preserve native scores
  separately from evening points. Release after acceptance or explicit abandonment.
  An interrupted match earns no points.

**Exit:** Test separate origins with guest and signed-in players, blocked
navigation, installed-app return, grant replay, wrong destination, event closure
and a lost result acknowledgement followed by restart. Show one seat and one
score after recovery. Verify that unrelated application traffic remains isolated.

## Phase 6 — Host the evening in Game Night

**Outcome:** A standalone Game Night SPA owns the common invitation, activity
picker, queue, organizer controls, standings and return screen. It launches both
games through the same contract. Table and Cards retain standalone entry.
Reuse [pairing](../../apps/rallar-table/server/screen-pairing.ts) for expiring,
single-use, role-specific screen grants. Keep read-only TVs separate from playing
stations. Game servers publish approved public views only. Clear a tile immediately
on rotation or loss of access.

Replace [in-memory evening totals](../../apps/rallar-table/server/evening-scores.ts)
for shared evenings with standings derived from accepted results. Keep human and
computer categories distinct. Defer unified tournament policy until guest
stations, manual entrants and account-based tournaments have explicit parity
criteria. Existing Table tournaments must remain playable throughout.

**Exit:** Run the six-person exercise above including host transfer, a paired TV,
one disconnected phone and a second round with changed seats. Repeat with one
game offline. Other courts stay usable, stale displays clear and returning guests
retain their identity. Check [display](../../apps/rallar-table/tests/game-night/display.test.ts)
and [standings](../../apps/rallar-table/tests/game-night/standings.test.ts) regressions.

## Rollout and decisions before implementation

- Pilot new capabilities per deployment and activity. Start with Table only,
  then allow Cards, then enable the independent host. Observe failed joins,
  expired grants, successful returns, duplicate results and time to regain a
  seat without collecting credentials, private game data or player names.
- Halt new launches on any private disclosure, duplicate seat or incorrect
  score. Revoke affected access, preserve valid return and result processing,
  drain unaffected matches and restore the last proven host for new evenings.
  Exercise rollback before enabling each new origin.
- Before changing a public contract or stored format, review current consumers,
  select an approved migration and document any necessary compatibility period,
  owner and removal condition. Prefer draining old events before cutover.
  Record accepted decisions in [the decision record](../../docs/decisions/README.md).
- Route incoming durable mutations through AppInbox. Include authenticated API
  black-box coverage, conflict and replay tests, and restart verification for
  new authoritative state. Validate each affected app independently. Retire
  superseded paths when their consumers move and verify old links according
  to the approved migration. Remove this plan when the rollout is complete.
