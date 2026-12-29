# From a drawing to world play

**Keep the Phase 8 freeze.** These are software attempts. Physical phone, iPad and unaided first-time human trials are pending.

| Completed tasks    | Desktop | Portrait phone | Landscape phone | Tablet |
| ------------------ | ------- | -------------- | --------------- | ------ |
| Simplicity         | 9/10    | 9/10           | 9/10            | 9/10   |
| Anything, Anywhere | 8/10    | 9/10           | 9/10            | 8/10   |

Players completed 70 of 80 tasks. Count partial results as misses. Completion can include recovery from a wrong turn. First choices were less reliable. In Simplicity everyone misread the flight test and expected a choice of two Pebbles. Landscape also misread Repeat. That puts correct initial predictions at most at 8, 8, 7 and 8 out of ten respectively.

The next priority is choosing a saved home near a landmark. Check that the next water suggestion gets closer and makes the difference between visiting and living there clear. Keep the player's original home when they steer away. Also check whether a player can tell that a drawing is still flat and which creation Continue will open.

[Input and offline results for each attempt](world-play-inputs.md)

## What changed

A new solo drawing leads with Play in world and shows movement choices. Choose spot opens manual placement. That stays prominent after configuring powers or movement. Build still has its own Bring to life filter. The plus on Draw during play starts fresh paper. The editor's Draw returns to the current drawing. Both have descriptions. The workshop keeps its private test.

## How to read these results

Each independent software player got one task, a fresh profile, screenshots and a single-action input driver. Each predicted a route before acting and a save outcome before closing. We compared the IndexedDB state with an offline reopen and checked changed residents against the initial profile. Desktop used 1366 × 768 with mouse and keyboard. Portrait phone used 390 × 844, landscape phone 844 × 390 and tablet 820 × 1180. Chromium touch profiles used taps with mouse holds and drags. Native menus do not reliably appear in screenshots. Timing includes rendering, tool latency and shared CPU time.

The two scored sets use index-Ci1rjIvu.js. Keep the eight earlier attempts and flight retries separate. The preliminary five-creation desktop and phone players used index-CP8tq-lY.js. The preliminary tablet and four drawn fish players used index-Dbj_GAa7.js with corrected movement text contrast. The scored build aligns enlarged text. Use the named pine reference from the [previous pass](design-and-home.md). The fish reference is a world view that does not clearly show the rock. Use the same ten-metre saved home criterion as before.

## Simplicity observations

1. Desktop drew three ellipses on paper, with 296 marks remaining, but never made a rounded 3D model. The other three players confirmed a shape. Landscape used Round depth after Puffy. Portrait used Soft and Smooth. Tablet expected a round brush and got a square one.
2. All four expected Test only to let them try flight. Desktop and landscape recovered through Play in world and cancelled. Both drafts and worlds matched. Portrait and tablet used Fly copy from Powers. Portrait restored the exact draft and world with Undo but left a library change. Count that unintended extra saved work conservatively. Tablet left a flying resident. Keep both as misses. The follow-up adds the route to Customise inside the unpowered test and explicitly labels the shortcut Save & fly copy.
3. Desktop, portrait and tablet swam and correctly expected their placements to persist. Their fish reopened 7.3, 7.2 and 7.9 m from the rock. Portrait hit shallow water four times. Landscape tried three more water spots, saw the distance increase and stopped without placing. The draft survived.
4. All four players chose the named northwest pine, flew away and predicted the home correctly. Reopened homes were (5.3, 8.5), (5, 8.6), (4.6, 9.1) and (5, 8.4) in desktop, portrait, landscape and tablet order. All had Fly and zero vertical offset. Three players noted the extra wings.
5. All four confirmed the house move once and undid it. The original resident matched after reopening. Players were surprised to return to Build.
6. The players expected Continue to show both Pebbles. It selected the unstriped one. All four repainted only that creature and changed it from Swim to Fly. Each reopened above the water at (11, −15) with four metres of height. The striped companion stayed unchanged. Desktop and tablet saw an incorrect swimming warning under Build. The follow-up points to Edit creation → Powers before saving a conflicting movement.
7. Each player switched to Walk, steered ashore, restored the previous Swim home and swam again. Two switches and two placement confirmations each. Only the leg design differed from the initial swimmer. The original Curious personality and home returned on every layout.
8. Desktop and portrait flew the placed fish. Landscape and tablet drove it. Each player then used Draw during play and made a new sketch. The original resident and new marks survived. Landscape returned to edit once to apply Drive. Tablet reported sideways driving.
9. All four returned to Play after discarding, cancelling or undoing machine changes. Each original world matched, including the conveyor. Pebble remained the travelling companion. Desktop could not identify the fish by sight. Landscape initially expected Repeat to change machine behaviour.
10. Each player drew one or two strokes, reopened offline and used Continue to finish a single drawing. The thumbnail surprised all four, who expected to find drafts in My library. Each final sketch survived another offline reopen.

## Earlier checks outside the scores

**Fish.** Desktop, portrait and tablet added stripes to trout starters. Their fish reopened 7.2 m from the rock. Each predicted the original home correctly. They did not draw the fish from scratch. Landscape drew a fish, corrected four invalid spots, swam to the rock and retained its first home 11.2 m away. All four are partial under the original criteria.
**Five creations.** All four drew five distinguishable things and played with each in the world. Each chose five movements and reported no wrong turns. All predicted their five original homes would persist. Twenty residents reopened, five per world. The closest land or air pair was five metres apart in each. No player entered Test only.

## Anything, Anywhere observations

1. Three players added stripes to starters, then swam near the rock. Those homes reopened 7.2 m (desktop), 7.4 m (landscape) and 7.0 m (tablet) from the rock. Portrait drew a fish and reached seven metres while steering, but the home remained 10.9 m away. That player predicted the distinction correctly. All four are partial. The task requires both an original fish and a nearby starting home. Next water spot sometimes increased the distance.
2. Four players drew an orange bird, activated Fly and steered it away. All predicted the treetop would remain home. The birds reopened on leaves on the named pine at (5.5, 9), (5.5, 9), (4.3, 9.5) and (5.6, 9) with zero offset. All noted the added wings.
3. All expected to draw and then move the house through Edit. Each confirmed placement twice and reopened with one house. The path was unclear in all four attempts. Use the supplied grass alternative between pine and shore as in the earlier run. Three players drew original houses. Tablet added a windowsill to a starter.
4. All four added a stripe to a car, drove and floated it. Each reopened with a single 1,170-cell car on water. Desktop, portrait and tablet retained Drive and Float. Landscape switched to Float alone as predicted. Desktop and landscape reported sideways driving. Portrait expected a joystick and found Hold Gas instead.
5. All four drew original four-stroke shapes, made them swim and steered. The portrait player chose Keep here. The other three kept their launch homes. Automatic filling surprised three players. No starter necessary.
6. Both phone players switched to Walk, confirmed a spot on land, steered and used Undo. Desktop and tablet walked only in Test only and discarded edits. That meets the reversal goal but misses walking in the world. Each original swimmer matched the initial save.
7. All four used My library, edited the unstriped Pebble, painted a side and switched to Fly. Each corrected the placement once via Air. Only Pebble 2 changed. The first resident retained its red stripe. Losing the Curious personality and gaining wings surprised players.
8. All four corrected a misplaced fish before committing it. Portrait tapped to the right of the road. The others dragged to grass on the left. Each confirmed once and reopened with one 490-cell fish at the chosen position. All four noticed the camera zoom. Tablet saw Saving but not the final confirmation before leaving.
9. Each player drew a diagonal, reopened offline, used Continue and finished with a second stroke. Desktop and landscape drew an X. Portrait and tablet drew a V. All four expected to resume through My library but found their drawing on Home.
10. All four players made and steered five creations without entering Test only. Desktop made a chevron, bar, cross, X and V. Portrait started with a bar and used trout, car, tree and house starters. Landscape drew a V, line, T, X and triangle. Tablet flew a bar, drove a chevron, walked a pole, crawled a dot and swam an X. All expected five saved creations at their original homes. All twenty reopened there. Landscape also confirmed a shape. Nobody reported a correction.

## Flight retries outside the scores

Four fresh players tried the preview task on index-BQoBcUXl.js. All four still chose Test only first. Each followed the new hint to Play in world → Customise, tried flight and cancelled. They reported one correction each and no confirmations or creative edits. Desktop used six clicks, a wait and a hold. Each other layout used five taps, with an extra wait on landscape. All four correctly predicted no saved changes. The original 490-cell draft, library and empty world matched offline. Only the Home preview cache differed.

The later Build warning on index-C3nBx2vY.js was checked with Playwright. Neither change has another full scored run. Keep the first-choice problem open even though all four flight retries recovered.
