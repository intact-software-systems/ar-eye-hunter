# Game Night on home Wi-Fi

Allow about 15 minutes for **Run one Checkers evening** alone. Schedule the other
exercises separately. Use six independent browser sessions, including Safari on a
physical iPhone and Chrome on a physical Android phone. Label the sessions A to F.
Use temporary names and keep the invitation private. Have a stopwatch ready.

Open the same trusted HTTPS site and its `/api/config` path on each device. Check that
both respond. Stop if the certificate is untrusted. Record reachability failures
separately from problems joining or playing.

## Connect two households

Use two independent home networks with three browser profiles each. Avoid recording links,
addresses or player identities. Each house hosts a party with a different temporary label.
Time **Find nearby** to a usable choice and compare it with opening a private link. Confirm
only expected labels appear and check the matching codes before approving guests.

Follow [Gather two parties](README.md#gather-two-parties). Verify one pairing, five people
joining and the sixth choosing to stay home first, then joining. Confirm the lobby refuses a
seventh guest. Play Checkers across homes, reload a player's phone after a move, resume that
seat, finish and release the table. Play again against someone else. Return all six phones to
their parties and compare the two original rosters. Repeat with discovery disabled and private
party links. Record counts, timing, device and browser versions and any steps that failed.
Leave rollout disabled if the test requires a shared event secret or a fresh party after play.

## Match two parties on separate networks

With nearby discovery off and [matching enabled](README.md#find-an-opponent), gather three
players on one network and two on another. Keep party links inside each home.
Select the same **Match game** at both homes. Try Black Hole first. Cancel a search,
start again and reload during search. Verify the chosen game stays fixed through
retry and appears on both invitations. Accept without exchanging links between hosts. Let one guest stay home
and join later. Queue two people from the same party first. Verify separate tables and move
one offer to a fresh phone using the transfer link and code. Confirm each gets an opponent
from the other house. Play, reload, resume, release and change opponents. Return to both
original gatherings. Record wait times, release order and any failed steps without identifiers.
Keep rollout off until the physical phones pass.

## Check installation and return

Use a separate evening for this check. On both phones open the library,
choose **Save as an app** and follow the instructions. Launch from the Home Screen. Check the icon and
standalone layout, including the edges of the display. Keep another participant
in a normal browser throughout. Scan the host's code inside each installed app.
Choose **Play next** and **Take seat**. Play one turn, return to the library on
one phone and close both apps. Launch again from the icons and choose
**Resume Game Night**, then **Resume seat**. Check the original position and
verify with the host that each player appears once in the same seat.

Close the apps and disconnect one phone from all networks. Reopen it and start
a local game from the cached library. Leave that game and reconnect. If the
library was evicted, reconnect and tap **Retry** instead. Verify the same
place is available through **Resume Game Night**. Restore the original
network settings, close the evening and check that a fresh launch no longer
offers it after the device observes closure.

## Receive a table alert with the app closed

Use a trusted HTTPS origin with Web Push enabled and internet access for delivery.
Keep the host's roster open on another device. Use one Checkers table, two seated
players and a fifth player in a normal browser without alerts. Run this sequence
once on each installed phone with the other phone out of the queue.

1. On the test phone choose **Notify me when my table is ready**, grant permission
   and wait for confirmation. Choose **Play next**. Check the host sees the waiting
   player. Close the installed app, lock the screen and release the occupied table.
2. Tap the system notification immediately. Check that the lock screen showed no
   names or invitation details. Confirm the guest sees the offer and time remaining.
   Choose **Take seat**. The host should see the same guest once. Fill the other seat
   with the browser player. Verify both can play.
3. Release the table, fill it again and queue the phone followed by the browser
   player. Close the app and release again. Have the browser player take the other
   seat. Wait for the host to see the phone's offer expire. Have another guest take
   its place. Open the old notification. Check the expiry explanation, choose
   **Play next** and verify the seated pair can still play.
4. Hand hosting over. Disconnect the phone briefly while waiting, then reconnect
   and repeat the timely return with the new host. Turn off alerts on this phone
   and verify queueing and taking a seat from the lobby still work.

Record delivered, missed, timely and expired returns separately. Count a tap only
when a real system notification arrived. If the host confirms a live offer but the
notification never arrives, record the miss and use the lobby. An opened URL or
simulated worker event cannot prove delivery.

## Receive a turn of friend Checkers with the phone locked

Nobody has run this yet. Use two phones, a trusted HTTPS origin with Web Push enabled and internet access. Run it once
with an iPhone and once with an Android phone as the test phone.

1. On an iPhone open the site in Safari, sign in and open a table. Check that the page explains the Home Screen and asks for
   nothing. Save the app, close the page, open the app from the Home Screen and sign in.
2. Open a table of Checkers with the friend, and wait for the board on both phones. Choose **Tell me when it’s my turn**, allow notifications and wait for the
   confirmation. Play a turn and lock the phone.
3. Wait half a minute, then play on the other phone. Record how long the notification takes. Check that the lock screen shows
   no name and no move. Tap it: the same game must open with the friend's turn.
4. Repeat with the app closed, with another game of Checkers open in it, and after a resignation and an offer of a rematch.
   Two turns without a look must leave one notification.
5. Play five turns while the game is in view on both phones. No notification may come, because the server sends none to a
   player who is there. Then lock the test phone and check that the next turn still brings one.
6. Turn on airplane mode on the test phone while the game is in view, close the app and turn airplane mode off again. Play on
   the other phone. The server counts the test phone as there for up to about two minutes after it lost its connection, so
   the notification can take that long. Record the time.
7. End the game. Check that no notification comes or stays.

## Inspect a missed seat in a field build

1. Before joining, open **Diagnostics** in the header. Check the display mode,
   service worker, push support and notification permission. Close the drawer,
   join and opt in. Check the event consent after confirmation. On a new
   launch, an unknown consent means this client has no confirmation yet.
2. After a late return, check for a recovered click, private refresh and expired
   offer. Verify no claim happened until you chose **Take seat** on a live offer.
3. During a separate round interrupt the connection briefly. Restore the network
   and reconnect. Compare lobby and round status, occurrence and last revision
   with the other player. Check that an old sample is marked stale.
4. As a watcher in Battleship, Signal Runs or Mist Patrol, inspect the preview.
   Stop if you see a name, code, link, identifier, board position, fleet, rack
   or formation. If safe, choose
   **Copy diagnostics** and compare the pasted text with the preview at copy
   time. Delete the copy and clear the clipboard after the check.

## Run one Checkers evening

1. A chooses **Host Game Night**, **Checkers** and **Two tables** and creates the
   event. A uses **Copy link** and keeps the participant invitation in a private
   temporary note for step 8. Time each scan until the lobby appears.
   B, C and D scan the same invitation together, enter names and tap **Join**. Refresh D
   during admission. A should see four participants including one host. Nobody signs in.
2. B uses the Android phone and chooses **Play next** and **Take seat**. C chooses **Play next** on the iPhone
   and locks it while the offer is visible. Keep C locked for more than two minutes.
   E and F join. D, E and F each queue and take a seat in turn. Wait for the last
   offer if necessary. Unlock C. Confirm the four seated players retain their seats
   and C can queue again. A and C should **Watch** Table 1 and choose **Play next**.
3. Play an opening move on Table 2. On Table 1 check B is Red.
   Disable cellular data, move c3 to d4 and immediately
   switch Wi-Fi off. Turn Wi-Fi back on and start timing recovery when it reconnects.
   Use **Reconnect** or **Resume seat** if prompted.
   Compare the move list, position and turn across
   both players and watchers. An accepted move appears once. If you see
   **Round interrupted · no winner**, record it. In either case, leave Table 1
   in place until step 4.
4. Time both rotations in steps 4 and 5 from confirmation until the next
   pair's first move. On Table 1, A chooses **Release table** and taps
   **End interrupted round** if shown, otherwise **Confirm release**.
   A and C choose **Take seat** when they receive
   their offers. Check the opening position and empty history. Read the seat labels
   to find Red. Play one move. Verify the previous pair cannot move. Table 2 should
   retain its first move and accept a reply. If an old release request is still
   pending, let it arrive and verify the replacement survives. Record this as
   untested if no delayed request occurred. A new release targets the new round.
5. The previous pair queue again. A releases Table 1 a second time. The returning
   pair take seats and play from a clean opening without scanning again.
6. A uses **Offer hosting** for a seated player. That player chooses **Accept hosting**.
   Verify only the new host has release controls. Close A's browser. Verify play
   continues and the new host can release Table 1.
7. Close all the new host's tabs without handing over. Wait for **Claim hosting**
   (at least two minutes under the local policy). Two survivors try to claim at
   once. Verify only one gains organizer controls.
8. The organizer selects **Close Game Night** and **Confirm close**. Check that
   existing tabs show the event is closed and play has stopped. Open the link
   saved in step 1 in a fresh browser session. Verify the visitor cannot join
   and sees a message that the event is closed or the invitation has expired.
   A full event or connection error leaves closure unverified.

Stop on unauthorized play, duplicate seats, disclosure of private information or
unexplained disagreement. Record the step, temporary labels and last agreed move
number. Even if you stop early, delete the private note, clear the link from the
clipboard and restore any network settings you changed. A browser simulation
does not establish a phone result.

## Record the outcome

Record the build revision for each run. For each temporary session label (A to F),
record device, OS and browser versions, display mode and network type. Compare
what the host and guest observed as the guest joined the queue, received an offer,
took a seat or saw the offer expire. Note any disagreement. Repeat the comparison
after host handoff and network interruption.

Keep physical installation and notification delivery marked **pending** for each
phone until observed on that device. Record delivered and missed notifications
separately from timely and expired returns. For each exercise record successes
over attempts, elapsed seconds where timed, interventions and any untested steps.
Share only this summary. Exclude names, URLs, QR and transfer codes, screenshots,
credentials, private boards and raw traces.

## Move a guest between browser and installed app

Open the same invitation on both devices. Join in the browser, fill the lobby,
and queue ahead of another waiting guest. Select **Get transfer code**. Enter
the code in the installed app and choose **Transfer my place**. Compare the
roster and queue with the host. Expect a single place and the same order.
Check that the old browser explains the move. Opt in separately in the app.

Repeat with an active offer and compare the remaining time. Test cancelling a
code before redemption. If the receiving device loses its reply, reopen the
invitation there and retry with the original code. Open an old notification on
the source and verify it cannot take a seat. Never record the code.

## Watch a timed game

Create a Four in a Row night with **30 seconds per turn** and two tables.
Open **TV view** on an unseated guest device. Fill both tables. Check both
boards against the players’ screens. On one table play a move, lock the next
player’s phone for 35 seconds and then resume. Compare the last move, winner
and **Time expired** message with the TV. Open **Evening standings** on the
phone before release. Expect one win and one loss even after a host change.
Keep the other pair playing within the time limit throughout this check.
Release their unfinished table and wait 35 seconds. It should add no
result. Repeat with **Computer at Table 2** and check its separate totals.

## Run an eight-person Tournament Night

Use three personal phones, one shared tablet in a fresh browser profile and a TV
browser or laptop on HDMI. Give the TV its own clean browser profile. Keep the
organiser's controls on the phone. Start timing when Alex chooses **Host Game Night**.

1. Alex hosts Four in a Row with two human tables. Pair the TV and open Tournament Night.
   Show the QR only while Bea and Cam join. Have them register before anyone else.
2. Add Dani and Eli manually. Alex registers on the host phone. Add Fran, Gio and Hal
   manually. Read each person their player number and check their consent before showing
   names. Write down the numbered seat list privately. Pair the tablet as Station 1.
3. Preview seven matches and the estimated finish. Confirm attendance and lock the draw.
   Check that the QR disappears. Ask someone across the room to read the opening pairings.
4. Call Bea and Cam on phones and Dani and Eli at the tablet. Everyone confirms their own
   seat. Record time to the first legal move. Ask a viewer to identify whose turn it is on
   both boards and who plays next. Feature one table, then switch back to Auto.
5. For this scripted trial have Bea win first while the tablet is busy. Time each wait
   for the tablet. Have Dani beat Eli, Fran beat Alex and Gio beat Hal. Play both
   semifinals on the tablet. Have Dani beat Bea, then Fran beat Gio.
6. Hand hosting to Bea. Call Dani and Fran on the tablet. Pair a fresh TV browser during
   the final. Check that it shows the same position without taking a seat. Have Dani win.
7. Ask a viewer to identify the champion and read the final pairing. Count seven accepted
   results. Close the evening. Check that the TV and station clear and neither can enter
   the next event. Confirm attendance and name permissions again before reuse.

Record device and browser versions, first move time, equipment waits, missed calls,
assistance, viewing distance, readability and any repeated result. Keep names, pairing codes and invitations
out of the report. Require zero account prompts for manual players, zero private device
loans and zero duplicate advances. Check an opted-in notification on a real phone with
Tournament Night open. Record whether a tap opens the correct board with readiness still
unconfirmed. Browser automation cannot assess room-distance readability or OS delivery.

## Score a Black Hole finish

Use two phones and a paired TV. Start an untimed Black Hole night. Have Red
start and alternate placements from left to right in this list.

`A1 B1 B2 C1 E1 C2 C3 D1 D2 D3 D4 F3 E3 E2 F1 E4 E5 F4 F5 F6`

After C1, reconnect one phone and check four moves appear once each. At the
finish only F2 should be empty. Check the four highlighted neighbours on all
three screens. Red has 3 and 8, Blue has 6 and 7. Red wins 11 to 13.
Check the standings before release. Repeat on a shared tournament station.
Confirm both seats first. The TV should show the finish, then return to the
draw in Auto when idle. Call another match and check the station clears.

## Check a Stigespill race

Use two phones to start **Stigespill Tactical** with a Friend invitation. Check the
variant on both phones. Roll, then disconnect the active phone before selecting a pawn.
Reconnect within a minute. Compare the roll and both available destinations with the
original screen. Choose a pawn and verify one move on each phone. After the result, vote
to switch to **Stigespill Classic** and check that a roll now moves the pawn automatically.

Try both variants with four named players on Same Screen. Switch off networking.
Zoom and pan the board. Compare the move list with any climb, slide or shared square.
Check that a roll and a pawn choice use a single handover in Pass and play, and that
the last player starts the rematch.

In a timed Tactical night, roll and wait before choosing. Check the same die
on TV and both phones. A choice must use the time left after rolling.
Repeat on tournament phones and restart the referee while choosing. Finish
the saved roll. In Classic, compare the automatic move on a station and TV.

## Same Screen on a shared device

Record the device, OS, browser version, installed or browser mode, game, player
count, layout and observed outcome for each run. Use temporary names. Keep
private hands and invitation links out of recordings.

1. On a signed-out phone, visit another site in the same tab before opening
   the library. Filter the games, open Four in a Row and choose Same Screen.
   Enter two different 18-character names. Swipe back or use Android Back.
   Reopen setup and check both names. Start with Tabletop and disconnect Wi-Fi
   and mobile data. Play from opposite ends. Check for clipped controls and
   confirm the second player can move immediately.
2. Use system Back after a move. Check that Stay has focus. Press Back again
   and verify the same discs, move list and active player. Repeat with the
   on-screen Back control and choose Leave. Forward must never restart play.
   Return to the library and check the filter, scroll position and focus.
   One more Back should return to the preceding site.
3. On a landscape tablet, play Checkers in Pass and play with rotation on.
   Make a double jump. Check for one handover after the second capture and
   verify a move from the opposite edge after Ready. Switch to Couch and
   finish by keyboard on a large display. Check focus and turn announcements.
4. Install the app while online and open each game to load its assets. Close
   it, disconnect and launch again. Start a fresh round in each cached game.
   Check that no previous round or player names return.
5. For Battleship, Dominoes, Signal Runs and Mist Patrol in each layout,
   check the screen and screen
   reader before Ready, at handover, after switching apps and after cancelling
   an exit. Require Ready again before revealing any private position.
   Check that results and rematches reveal neither player's previous secrets.

### Physical device results

Pending. Browser emulation cannot verify system gestures, installed launches
on mobile operating systems or readability from opposite seats.

### Automated checks before device testing

Run the [320 px touch checks](browser/local/catalogue.spec.ts) for every game,
player count and layout. These check that the opening control is reachable.
Use the separate gameplay tests for moves, handovers and results. Check the
[offline installation](browser/install/offline.spec.ts) after a failed update.

A separate desktop Chromium run enabled the back-forward cache, revealed a
Dominoes hand, navigated to another origin and went Back. The restored page
reported `pageshow.persisted`, displayed Ready and contained no hand or tiles
in its DOM. These results cover browser behavior only. Record physical runs
above when devices are available.

## Take the Sugoroku journey

- Start with four named players at 320 px. Zoom and drag the map. Try each layout offline.
  Roll with Enter. Check the die and two route descriptions before choosing with Space.
  In Pass and play, the next player should see Ready only after a route is chosen.
- Take Ridge to an inn. Check that the next turn for that player is skipped once.
  From Port with a 2, check that Ridge visits 4 and detours to 1 while River reaches 2.
  Try the same game against an Expert worker and reopen your saved setup.
- Invite a friend by QR. Drop the connection after rolling and reconnect. Compare the die,
  route choices and move list. Finish on or past 24, then vote to rotate seats.
- Pair a TV for a timed Game Night. Check both phones and TV against the same roll.
  Disconnect during the choice. The original deadline should decide a single loss.
  Check a full Easy reply at Table 2 and separate standings.
- Alternate with Checkers in a three-player league. Pair a station and check the 35-minute
  estimate. Confirm both Ready signals before rolling. Compare the winning move on TV.
  For a phone match, restart the referee after rolling and finish the saved choice.

## Build a harbour in Harbor Tiles

- Star Harbor Tiles and open How to play. Start four-player Expert on a narrow
  phone and disconnect. Select Hook, flip it and rotate three times. Preview
  from A2. Check the last ring on B4 before placing. Check three worker replies,
  reconnect and inspect Play again from the same account.
- On each Same Screen layout, name two to four players. Confirm Red starts and
  Blue has six points only at a two-player table. Preview Pier at B1 and check
  the six-point gain. Test zoom, touch, Tab and Space. Try an overlap. Verify
  the handover in Pass and play and the rotated seats after a rematch.
- Invite friends by QR and code. Compare the board before and after reconnect,
  including the last move and score. Confirm previews stay local. Finish,
  remember an opponent, vote for a rematch, then try a game change.
- Host untimed and timed Game Nights. Seat a pair, add Easy at Table 2 and pair
  the TV. Watch a forced pass. Check a full new turn for the same player and
  a single loss on a disconnected timeout. Release and compare both standings.
- Run an alternating tournament with Checkers. Check the station stays hidden
  until both players are ready. Compare a flipped placement on phones and TV,
  restart the referee during a phone match, then verify the recovered shape,
  points and result. Try a drawn physical knockout and swap seats on replay.

## Signal Runs

- Star the game. Read How to play. Start four seats at Expert and disconnect
  after loading. At 320px use Space to select a tile, preview a new route
  and undo. Draw and wait for three replies. Reopen the recent setup.
- Try each Same Screen layout with names. Check the screen and screen reader
  before Ready, after hiding the page, on each handover and after rematch.
- Use a Friend invitation. Rearrange a public route locally. Confirm an invalid
  row blocks Commit and the other phone sees no preview. Commit a split,
  reconnect and check that each device shows only its own rack.
- During a timed Game Night compare each phone with TV. Check an invalid
  preview leaves the clock alone and a draw renews it. Disconnect through
  expiry. Check the Easy table records its result separately.
- Call two players to a shared station. After both confirm, require Ready
  again before showing any tiles. Submit, reload and interrupt connectivity.
  Each time check the previous hand is gone before handing over. Check TV,
  the host and diagnostics contain no rack or supply order.
- On phones, resume a tournament after a referee restart. Compare the
  committed routes, rack counts and scores. Finish by going out or passing
  around an empty supply. Confirm a tied knockout swaps the replay seats.

## Mist Patrol

- On a narrow phone, start Computer on each side. Use **Change formation**,
  zoom, Space and Enter. Go offline after loading and deploy. Check three
  question marks opposite your patrol. Select a unit and verify dashed
  targets. Try a scout within two steps and check the public reveal.
- On Tabletop, Couch and Pass and play use two names. Change a formation
  and switch apps. Require Ready before returning, after every move and
  after rotating the seats on rematch.
- Join a Friend table from its QR or pasted link. Use different formations.
  Disconnect and reconnect. Check your own formation survives and the
  other stays hidden. Resign, vote on a rematch and agree to switch games.
- Pair a TV for timed Game Night. Toggle formations and watch the clock
  continue. Deploy and check the next player gets 30 seconds. Disconnect
  until timeout. Check the winner, release and try untimed Table 2 with
  Easy. Compare separate standings.
- On Tournament Night, play on phones and repeat at a station. Confirm both
  seats and deploy. Only on the shared station, reload and check that
  **Ready for turn** appears before the active patrol is visible.
  Verify the patrol stays hidden until the player taps the button.
  Restart the referee during the phone game and check positions and public
  history. If the referee restarts during a station game, pair the station again
  and replay the call. Leave Blue
  moving B5 to B4 and back as Red walks A1 to A3 and C1 to C3. Verify the
  win waits for Blue’s reply. Inspect the TV for the public finish, with
  no undisclosed identities. Use a trusted station and avoid recording
  private payloads or invitation details.

## Run the six paired games on real equipment

Use two phones, a shared tablet and a TV. Record devices, browser versions,
network changes, elapsed time and any missed alerts. Time two-seat matches
from Ready to result before relying on the tournament estimates. Separate
real push delivery from the browser suite's simulated notifications.

1. Install the library, disconnect and start each game on the narrow phone.
   Use each computer level and switch starting seats. Check How to play,
   favourite, Play again, large text, keyboard focus and tap targets.
   Try each Same Screen layout with two, three and four names. Hide the page
   during a private turn. Returning must require Ready again.
2. Start Friend from an invitation. Drop the connection after an action and
   reconnect. Inspect the other phone, watcher, TV, move list and copied
   diagnostics. Check each pair below. A retry must never count twice.
3. Host a timed night for each game. Let one clock expire. Disconnect before
   another deadline. Confirm one result each and no extra time. Try a second
   table against Easy, then two human tables. Check separate standings, an
   alert on a locked phone, transfer, host handover and release.
4. Match two parties on the same title. Try cancellation, retry and opt-in.
   In a separate mixed night pair each game with Checkers. Change both tables
   to one of the choices. Switch one back and check the original queue.
5. Run each pair as a three-person league. Confirm the station with both
   players and pass it before Ready for turn. Check the final board on Auto
   TV, alternating assignments and tied points. Restart the referee during
   a phone match, then during a station match. Expect restored phone play
   and recall of the unbound station. Check swapped seats on a knockout draw.

| Pair                           | What to verify                                                                                                                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Festival Faces and Ridge Lines | Rejoin after Hide without a preview. Compare all five features after the last submission. On the map, cut a supply line and check projected points against the round score.                     |
| Night Market and Waypoints     | Sell the last available crate and check the next seller cannot repeat it. Finish a project early and compare its points with a later contribution. Keep private goals covered until settlement. |
| Lantern Case and Word Ferries  | Seal early and wait for the other investigation. Check the answer stays hidden. Open the word list offline, try to reuse a tile, then deliver a valid word. Only the delivery goes public.      |
