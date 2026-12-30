# Drawing and placement · second pass

The feature freeze stays in place. Real phone, iPad and unaided first-time human sessions remain pending.

## Evidence before changes

[Earlier software attempts](anywhere.md) missed the hand-drawn fish on all four layouts. On the merged build fb79c3753, two more independent players on desktop and portrait phone chose Try the trout and added a stripe. They reached water 6.84 m and 7.34 m from the rock. Ahead remained visible as they tried to get closer. Neither created the requested fish from scratch.

With just the paper change, another portrait attempt drew the fish in five strokes. The player reached nearby water, stalled at 6 m and correctly predicted that swimming did not change home. All three fish attempts needed keys to choose a landmark. The native menu does not appear in the screenshot driver. This is insufficient evidence to replace a device picker.

On the unchanged landscape phone build the bird player chose Choose world and selected the current Archipelago. This opened the same copy preview as Preview here. Two Back actions led to Keep for later, Place preview and Free. The original perched at (4.7, 9.4) and flew at 19 km/h. The player was unsure which pine matched the reference.

## Choices

[Decision FJ181](../../../../../docs/decisions/fjordfall/fj181.md) keeps the direct drawing surface, puts the trout with the other starters and distinguishes a local copy from other destinations. The explicit starter choice costs an extra tap. Swimming to nearby water and guiding towards a landmark now have distinct feedback. Saving a home stays explicit.

## How to read the results

Each player saw one task, an isolated synthetic profile and screenshots. The browser used Chromium with Mesa. Desktop (1366 × 768) used a mouse. Portrait (390 × 844), landscape (844 × 390) and tablet (820 × 1180) used touch emulation for taps and mouse input for drags, holds and scrolling. Keys are recorded separately. Times include tool and rendering delays. Compare saved state before and after reopening offline in the same profile. Partial or unverified outcomes earn no credit.

The Anything, Anywhere run uses production bundle `index-D-WSOwD6.js` from 9887c2dfa. Use the same split rock (−2.5, 17.5) and 10 m radius, pine (5.5, 8.5), grass near the cabin in place of the obscured path, and unstriped Pebble as in the earlier run. The tree photograph is ambiguous. Moving only the camera never counts as flying the bird. The first goal requires a hand-drawn fish. For the other creative goals the earlier rules allow a customised starter.

## What the first two goals revealed

All four fish players explicitly kept a home within 7 m. Three still chose the trout through Ideas. On the blank paper only Ideas had a visible button background. Draw mine looked like a caption. The next revision gives the drawing choice that background. It keeps Ideas available.

All four bird players placed a stationary drawing and flew the camera. None reached the guidance inside Fly preview. At the decision point, the tiny word Stay under Powers was the only indication of the consequence. The revision explains how to choose Fly when a stationary creation is over a treetop. Placement alone never changes its powers. The compact browser check covers the tree surface and 2 m above it, then verifies the chosen power and coordinates after saving.

## A swimming label during a drive

On the landscape phone the player chose Drive now. The save screen showed a submerged car with “Swimming copy · 75%”. The saved car drove correctly. The default swim preview had replaced the greeting during the save. Reproducing the wait with a held world save and an already visible preview exposed the same message. The revised screen shows the drawing while the quick launch saves. The selected swimming editor retains its size readout.

## The fixed square on the road

One desktop player tried to place the fish on the protected player start. Two touch players expected the highlighted tile to move with the fish. Both the fixed tile and the movable preview had a mint outline. The fixed tile now shows boot prints. The warning says “Players start here. Choose another spot.” Collision rules, player start coordinates and the number of blocks in the scene stay the same.

## Playing with five creations

Three players used the first object as scenery or left it in practice. The drawing shortcut said Wake up. Two players explicitly described it as the shorter play route after discovering it. The [movement preview](../../../../../docs/decisions/fjordfall/fj119.md) and the 3D editor serve different purposes. Retain both and name the paper shortcut Move & play. No step was added. Three partial outcomes stay in the [first round](drawing-challenge.md).

## Follow-up checks

The starting tile revision was checked with four fresh players. Desktop and tablet used production bundle `index-DLfqXmGv.js`, as did portrait. Landscape used the same tile and warning on `index-CGJR-zwG.js`. Each predicted moving the fish and confirming once. Desktop tapped grass at (300, 310), portrait dragged to (315, 261), landscape tapped (99, 204) and tablet tapped (464, 416). Each needed two inputs. Landscape requested one additional frame. No corrections. One 490-cell fish reopened per profile, on grass (−6.9, 8), road (0, −6), grass (−5.7, 8.8) and wood (0, −6.2), respectively. No player reported confusing the fixed square with the preview.

On `index-CGJR-zwG.js` three players drew the fish by hand. Desktop and landscape both deliberately visited the rock without moving home. Portrait striped a template and also left home unchanged. All three correctly predicted the original home, which reopened at (13.5, 27.5). Only tablet drew by hand and kept the new home, at (−3.14, 24.12). The desktop and portrait players recovered the menu with B and Enter. Landscape and tablet selected Cabin first and then tapped the adjacent rock marker. The saved-home criterion still matters even if the player is satisfied with visiting.

The new treetop cue reached the desktop and portrait players inside ordinary placement. Landscape used the earlier Fly preview explanation. Each predicted a saved perch, confirmed once and flew the bird rather than moving the camera. Reopening found one flyer per profile, on leaves at (5.4, 9), (4.4, 10) and (4.6, 9), respectively. The desktop player flew at 21 km/h and the landscape player at 12 km/h. The cropped tree remained hard to identify.

The tablet player flew at 12 km/h and correctly predicted the home would remain. One 35-cell flyer remained on leaves at (3.7, 14.4). This is the neighbouring pine, so the result is partial. Across these fresh checks all four flew the bird and three used the intended tree. The main score still includes the original four misses.

The fish retries and first three bird retries used `index-CGJR-zwG.js`. The tablet bird and five-creation retries used `index-Dq__hm8a.js` with extra room for enlarged drawing labels at widths up to 340 px. The challenge layouts start at 390 px or wider.

Three of four fresh players played with five distinct creations. Desktop and landscape each chose five starters. Both saved five residents with 490, 594, 1,170, 909 and 1,827 cells. Tablet drew five, used five movement choices and reopened five residents with 19, 13, 10, 13 and 1 cells. Overlap near the bridge remained visible. Portrait tried five variations of one drawing in preview and correctly predicted the final single 105-cell drawing. No residents reopened. Counting previews as separate creations would conceal that miss.

## Simplicity

The [second challenge](simplicity-challenge.md) uses `index-DSAleRkx.js` from 9e11bc533. The 320 px enlarged-text check previously split Paper after four letters. Increasing its slot from 60 to 72 px kept the word on one line. This change is limited to narrow portrait screens. It does not affect any of the four starting sizes.

All four players flew the bird. Only the landscape player chose the intended pine. The three other homes reopened on the neighbouring tree. The reference shows a trunk without enough surroundings to identify the tree reliably. Keep these misses. Check recognition with a wider reference before changing the controls again.

The required rock task still failed on desktop and tablet. Both players steered a swimmer and correctly anticipated the saved home. The homes were 16.55 m and 14.80 m from the rock. An accepted adjustment from a replacement pin does not measure distance from the original rock. Check both distances in the next placement comparison. Moving a home on arrival would contradict the three players who correctly predicted a temporary visit in the earlier fish checks.

Two players in Anything, Anywhere walked in practice only. All four in Simplicity walked on land and restored swimming. Keep the distinction between trying a change and applying it. Likewise, all four made a rounded model, but the players described stepped edges or difficulty seeing the effect of depth. Round affects depth and Smooth affects the finish. These observations do not establish that combining those controls would preserve what players want.

### Returning to an unfinished edit

All four players kept the first fish and drew another picture. Only desktop and portrait controlled the fish in Fjordfall. Landscape flew it in a test course and tablet used a private preview. The [challenge](../simplicity.md#the-simplicity-challenge) requires play in the intended world. Even though these players understood the save, both attempts are partial.

On tablet, Powers opened movement choices after placement. After entering Play without finishing the edit, the player tapped the same fish and chose Powers again. The game switched to Build before checking whether a new edit could start. The existing edit prevented the second edit. The player saw Abilities instead, tried Fly and Paddle and left both in preview.

Before the fix the [browser test](../../../../../tests/playwright/fjordfall/play-selection.spec.ts) found all five actions for the same resident during an edit. Resume edit now replaces Powers, Edit creation, Move, Make another and Shape in that state. Selecting another creation names the edit that will resume. A parked placement still takes precedence. The editor reopens with its tools collapsed. Open Powers to inspect the retained movement. No change is applied by resuming.

Four fresh follow-ups still produced two live interactions. On `index-BPy-BgUF.js` the landscape player saw Resume edit and Guide to creation, walked up to the stationary fish and drew a triangle. The tablet player flew in Try it, discarded the change and drew a flag. Both expected the unchanged resident and a new picture. Offline, the fish matched and the pictures had 88 and 63 cells. Neither controlled the live fish. The final revision limits resume to the labelled menu action so Edit fish retains its previous behaviour.

On `index-Bt3c6Xrd.js` desktop applied Fly and portrait applied Walk. Both steered, drew triangles and correctly predicted a separate picture and the original home. One resident reopened per profile at (0, 7.6), with 82 and 96 new cells on paper respectively. The change removes a dead end. It does not establish an improvement in live play. The next comparison should check whether a player can tell who will move before choosing Visit nearby, Try it or Steer it.
