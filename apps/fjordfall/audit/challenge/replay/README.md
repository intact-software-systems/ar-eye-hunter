# Returning to the same drawings

[Original audit](../README.md) · [The full day](../day/day.md)

## 1 · Find every stroke

Draw the bicycle on dark paper. The first [two navy circles](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/gallery/bicycle-paper.jpg)
almost disappeared. Changing the paper rescued the wheels but made
the [cream rocket](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/gallery/rocket-light.jpg) harder to see. The crab
needs both colours on the same sheet.

**Paper** beside the colours now shows the sheet you can switch to.
It shares the Light paper setting in Options. A thin contrasting edge
under the paint separates faint strokes from empty space. This is a
canvas effect. It never enters the drawing, fill boundaries or model.

| Subject | Dark                                                                                                                                                                                              | Light                                                                                                                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bicycle | [Outlined wheels and saddle](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/bicycle-dark.jpg)       | [Both rings on light paper](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/bicycle-light.jpg)          |
| Rocket  | [Pale fuselage on dark paper](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/rocket-dark.jpg)       | [Outline around cream on light paper](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/rocket-light.jpg) |
| Crab    | [Dark pupils and smile on dark paper](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/crab-dark.jpg) | [Light eye stalks on light paper](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/crab-light.jpg)       |

The [browser regression](../../../../../tests/playwright/fjordfall/drawing-paper.spec.ts)
first measured only 37 and 26 in the red channel at the dark stroke
edge on 320 and 390 px WebKit. The control was missing. After the change
both edge checks passed. The quick switch updates Options, and one Undo
removes the last mark even after switching twice. Export retained the
first ink alone. A narrow brush layout initially pushed the canvas by
44 px. Retesting the compact row covered both portrait and landscape.
The six frames above replay the audit recipes in WebKit at 390 × 844.

### Place a fill precisely

Hold Fill over a small pocket to magnify the target in the opposite
corner. Slide to retarget or release off the page to cancel. This keeps
the crab's open claws under the maker's control. The initial test found
no enlarged pixels and nine newly coloured cells after release outside.
A second failing case found a spill when zoom brought offscreen cells
under the release point. The gesture now checks both visible bounds and
the grid. [Six checks](../../../../../tests/playwright/fjordfall/drawing-assists.spec.ts)
passed across WebKit and Chromium including undo, retarget and zoom.
Independent reviews checked the magnifier, the compact brush layout
and the release boundary.

### Keep a held stroke intact

A second tap on Paper during a held stroke changed the sheet and
lost all seven painted cells in touch Chromium. The switch now reads
the canvas's existing busy flag. All seven cells survive and Paper
works immediately after release. Chromium also exposed a test that
pressed Clear after the first stroke enabled that button. The test
now directs the second arrow key to the canvas. All 18 paper checks
passed on WebKit and touch and desktop Chromium.

## 2 · A way past the car

The parked car covered 55.5% of the first frame in the repeat flight
test. The new entry view shows the bridge, both wings and the ground
beside the car. The same red-pixel measure fell to 4.7% on both entries.
The player can still Drive. The camera changes, the world stays put.

| After landing and entering Play                                                                                                                                                        | Home and back                                                                                                                                                                | At the water                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Both wings and bridge](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/after-flight.jpg) | [Path past the car](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/return.jpg) | [Whale and player](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/whale.jpg) |

The first fix worked for a centred car. Independent review found that
parking two metres to one side put a corner beyond the screen, and the
avatar hid the whale. A second test caught a clipped wing. The entry
camera now checks all eight corners including fitted parts, looks down
past the player and yields to walls even if that crops the view.
Walking out of reach, boarding or changing camera ends this framing.
Small vehicles that fit already keep their usual view.

[Projection tests](../../../../../packages/tests/fjordfall/play/arrival-view.test.ts)
and the other play tests passed (478 total), as did the two WebKit
journeys. Compare the original [return](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/day/35-returned.jpg) and
[whale](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/day/18-whale.jpg). The [full return](#a-day-in-fjordfall-replayed) and
[cabin controls](#visit-the-whale-and-find-the-way-out) follow below.

### Meet the drawing on its painted side

| Ground                                                                                                                                                                   | Ground                                                                                                                                                                        | Sky                                                                                                                                                               | Sky                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Fish tail](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/fish-world.jpg) | [Forked tongue](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/snake-world.jpg) | [Bat](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/bat-world.jpg) | [Dragon](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/dragon-world.jpg) |

The fish and snake could turn edge-on. A small angle to the painted
face shows the tail, tongue and depth together. The first flight now
clears the ridge behind the wings. Four WebKit replays at 1.55 seconds
retained the saved position, rotation and scale. The first sky adjustment
also lifted ordinary companions when looking up. A regression reproduced
that side effect. The rise is now limited to a flying greeting.
[Greeting tests](../../../../../packages/tests/fjordfall/play/companion-greeting.test.ts)
and related tests passed (65 total). The wings still compete with some
drawings. The motion work below covers that choice separately.

The landscape tap test hit sky at the old location. Tapping the visible
trout passed in WebKit. A parallel Chromium pass timed out saving
before the tap in some cases. All four affected Ground and Fly checks passed
on desktop and touch Chromium with one worker and Metal rendering.

## 3 · Keep my signature

### Try a finish at the size I will keep

[Original comparison](../finishes.md) · [Browser checks](../../../../../tests/playwright/fjordfall/finish-drawing.spec.ts)

| Kept                                                                                                                                                                    | First meeting                                                                                                                                                                         | What to look for            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| [Jellyfish](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/jellyfish.jpg) | [Jellyfish in Play](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/jellyfish-world.jpg) | Two eyes and a red smile    |
| [Lantern](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/lantern.jpg)     | [Lantern in Play](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/lantern-world.jpg)     | Flame between the rails     |
| [Mushroom](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/mushroom.jpg)   | [Mushroom in Play](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/mushroom-world.jpg)   | Two cream spots             |
| [Moon](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/imaginary.jpg)      | [Moon in Play](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/imaginary-world.jpg)      | Dark pupil and detached dot |
| [Flower](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/flower.jpg)       | [Flower in Play](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/flower-world.jpg)       | Petal ring and green stem   |

The original pattern covered the smile. Even sparse stars landed on the
eyes in the first repeat. Magical now keeps the underlying ink and skips
colours with less than a tenth of the largest unlocked colour's coverage.
This is a colour rule. Spots that share ink with a large stalk still
participate. Select one colour to target a flame or tentacles. Full
sparkle retains the original effect, including in previously saved worlds.
Both paint menus use the same labels.

Hold Plain to compare the same shape and angle. Round already uses Soft,
so Done leaves Undo alone. Mixed finishes are identified on reopening.
Keep gives the stage back to the drawing. Tap Paint to continue.
The five pairs above used Round and Magical in the full WebKit phone
view. These captures precede the separate greeting adjustment.
Independent reviews found the mixed-state and second-menu discrepancies.
All 14 WebKit finish checks and 10 style tests passed after corrections.

### Shape the side without repainting

| Try shapes | Side                                                                                                                                                                                      | Kept                                                                                                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fan out    | [Arm tips in three planes](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/octopus-side.jpg) | [Eight painted arms](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/octopus.jpg) |
| Deep band  | [Thicker seat](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/chair-side.jpg)               | [Space below the seat](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/chair.jpg) |

The first spread still projected as one block. A test counted one group
of tips from the side. Fan out now bends separated ends gradually into
three bands, leaving visible gaps. Deep band extends the widest horizontal
strip independently of the legs. The [castle](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/castle-side.jpg) also has
a horizontal strip, which is why the control describes a band instead
of guessing what the drawing represents. Use Camera → Side and switch
between My original and a shape before committing. Both alternatives are
optional. Thin drawings can keep their original depth.

The four [geometry tests](../../../../../packages/tests/fjordfall/drawing/depth-variants.test.ts)
and three [phone journeys](../../../../../tests/playwright/fjordfall/try-shapes.spec.ts)
passed. Checking the paper after placement was the wrong test because
placing a draft clears the sheet. We now compare the paper before
placement and the complete placed sketch after Undo and Redo.

### Recess a bell

| Before                                                                                                                                                                       | Preview                                                                                                                                                                        | Kept                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Solid end](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/trumpet-before.jpg) | [Gold inset](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/trumpet-preview.jpg) | [Recessed bell](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/trumpet-after.jpg) |

The original thin lip can be too narrow to carve safely. Choose Round,
then Shape by touch → Recess → Right side. Tap the bell and choose Deeper.
Four steps gave the trumpet a hollow end with a back wall. Recess uses
the existing sculpt thickness guard. Other carving tools are unchanged.
The initial ring hid the result, and changing gestures lost the mirror
and edge settings. The repeat checks cover both corrections.
All 379 drawing tests, six Shape by touch journeys and the WebKit
trumpet replay passed. Independent reviews closed both depth changes.

The follow-up greeting run also passed all 12 tap checks across phone
WebKit and Chromium desktop and tablet with Metal rendering.

## 4 · Find my friend's home

Here starts the meeting directly for a ground or flying friend.
Change world opens the list for a different home or manual placement.
Swimming keeps its water checks. A blocked position still opens the
map. The narrow and landscape checks initially found a duplicate list
and a second confirmation. A regression in the longer path also exposed
a missing world name reference. After corrections, six discovery checks,
22 focused phone journeys and a desktop keyboard return passed.

| Width | Launch destination                                                                                                                                                                  | Home                                                                                                                                                                                     | Worlds                                                                                                                                                                            |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 320   | [Bird beside paper car](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/place320.jpg)  | [Continue and recent projects](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/home320.jpg) | [Both saves visible](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/library320.jpg) |
| 390   | [Bird and car at launch](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/place390.jpg) | [Two covers](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/home390.jpg)                   | [Save list](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/library390.jpg)          |

The bird identifies the home even after the car arrives. Resting
companions count. Chosen covers and favourites remain available.
Compare the [original two cars](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/day/16-home.jpg). In the first
repeat the second row was clipped at 320 pixels. Both rows now fit.
The [identity tests](../../../../../tests/playwright/fjordfall/save-identity.spec.ts),
favourite and offline cover checks passed, plus both replay widths.
Recognising these without help still needs a first-time player.

### Keep the names I chose

The repeat exports contain Creation 1 and Creation 2. Only a conflicting
default copy receives the next available number. Independent review
reproduced two missed paths, a retained draft launched twice and a
swimmer entering a saved island. Both now use the same naming rule.
All 65 focused tests passed. Explicit companion names bypass numbering.
An older drawing carries only a name. A deliberate name identical to
an inferred default can still be ambiguous. No save migration was added.

## 5 · See what I made happen

### Bring the villager home

| Solo at 320 px                                                                                                                                                                        | Guest who helped                                                                                                                                                                    | Host                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Rabbit on the doorstep](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/reunion320.jpg) | [You brought Villager home](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/guest.jpg) | [Helper credited](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/host.jpg) |

The old [guest](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/day/31-peerwin.jpg) and [host](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/day/32-team.jpg)
saw reeds and the underside of the village. The first camera fix showed
a house with no rabbit. It had landed inside a six-metre-wide building.
The lift, dragon and stairs tests now check a clear spot on the doorstep.
The game credits the escort using the rescue's player order and tells
the helper “You”. Untimed open adventures omit the timer and ranking.
The result is a still shot in both motion settings.

[Portrait](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/reunion390.jpg) · [Landscape](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/reunion760.jpg) ·
[Guest returns](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/guest-back.jpg) · [Host returns](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/host-back.jpg)

Back to play works independently for each player. Review caught an
automatic light label covering the rabbit and a held Forward input
moving the player another 16 metres behind the shot. The light remains
on. Its label waits until the shot ends. Held controls send idle input
while ticks continue. A fresh direction or look resumes control.
The [unit checks](../../../../../packages/tests/fjordfall/controls/reunion-view.test.ts)
and outcome tests passed (19 total), as did three solo layouts and
three adventure journeys. A [real local room](../../../../../tests/playwright/fjordfall/multiplayer.spec.ts)
passed with two phone viewports and with a desktop host and phone guest.
The first visit measured 1,977,322 gzip response bytes in WebKit at
this stage, including offline installation.

### Try wings and water before choosing a home

| Width | Bird with wings                                                                                                                                                  | Rocket with its own fins                                                                                                                                             | Fish in water                                                                                                                                                    |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 320   | [Bird](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/bird320.jpg) | [Rocket](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/rocket320.jpg) | [Fish](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/fish320.jpg) |
| 390   | [Bird](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/bird390.jpg) | [Rocket](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/rocket390.jpg) | [Fish](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/fish390.jpg) |

Fly shows the drawing with its fitted wings. Turn off Extra wings to
keep just the painted silhouette. The [returning rocket](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/rocket-reload390.jpg)
keeps the choice with the companion. Older companions still receive
wings. Review caught a malformed optional setting discarding the whole
friend. Reading now drops just that setting. Swim shows a side view
and Try Archipelago opens placement in water. Both widths reached the
water preview. The five movement checks, 32 focused unit tests and six
recipe replays passed.

### Drive on the wheels I drew

| Nose  | Painted wheels                                                                                                                                                           | Extra wheels                                                                                                                                                          | Moving                                                                                                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Left  | [Painted](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/leftPainted.jpg)  | [Fitted](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/leftExtra.jpg)  | [Driving](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/left-drive.jpg)  |
| Right | [Painted](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/rightPainted.jpg) | [Fitted](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/rightExtra.jpg) | [Driving](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/right-drive.jpg) |

The car's rims touch diagonally. The first pass missed them. Expanding
the selection too far picked up a bumper. Offer Painted wheels for a
matching pair low on the drawing, with manual marking for other shapes.
The thumbnail and arrows set which end leads. Players can still fit a
kit. A renamed or extensively reworked pair may need manual selection.

Review reproduced a lost heading after switching kits, a 124 px jump
at 320 px and a second set of wheels after reopening and adding wings.
The [mirrored drives](../../../../../tests/playwright/fjordfall/painted-travel.spec.ts)
now hold Forward until the speed rises, preserve opposite spins and
keep the comparison in place. Four WebKit checks and both 390 px
replays passed. All 64 focused unit checks passed after the reopen fix.

### Visit the whale and find the way out

| Width | At the dock                                                                                                                                                      | In the cabin                                                                                                                                                       | Back outside                                                                                                                                                       | Driving                                                                                                                                                            |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 320   | [Dock](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/320dock.jpg) | [Cabin](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/320cabin.jpg) | [Shore](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/320shore.jpg) | [Drive](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/320drive.jpg) |
| 390   | [Dock](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/390dock.jpg) | [Cabin](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/390cabin.jpg) | [Shore](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/390shore.jpg) | [Drive](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/390drive.jpg) |

Drive whale used to be the obvious action even when the visitor wanted
to go inside. Board cabin now faces the fittings and puts Return to
shore within reach immediately. The buttons use the existing landing
checks. Walking through still works and keeps its cooldown. The controls
depend on the linked cabin and dock, so a broken link cannot strand a
visitor through the new boarding action.

The missing action and wrong arrival view reproduced before the change.
Both widths completed the trip and drove separately. All 28 focused
unit checks and four [island journeys](../../../../../tests/playwright/fjordfall/secret-islands.spec.ts)
passed. Independent review also tried a full-width engine.

## A Day in Fjordfall replayed

One continuous Chromium journey at 390 × 844 went from the bird and
its round Lagoon house to a second drawing. The car drove on its
painted wheels, flew, landed and returned to the same world. After
the whale cabin, the player completed The Floating Village solo, then
hosted a second player who brought the villager home. The journey used
a local server and two browser contexts.

| Driving                                                                                                                                                             | Flying                                                                                                                                                              | After landing                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Driving](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/rolling.jpg) | [Flying](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/airborne.jpg) | [Entering Play](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/first.jpg) |

| Back from the village                                                                                                                                                   | Open Friend’s home                                                                                                                                                  | Check decorations                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Bird on Home](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/recent.jpg) | [Return](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/returned.jpg) | [Round roof, flowers, portrait and lantern](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/proof.jpg) |

The route used the home badge, with no save number in the selection.
Export showed Creation 1 and Creation 2. The bird was still resting in
its house. A second entry reproduced the view without walking backwards.

### One more camera correction

The first repeat with a side-facing car showed the car but lost the
landmark behind the toolbar. Both nose directions failed the projection
test. Allowing for fitted wings restored the bridge on the tall phone.
Review then found four shorter or wider layouts still failed. Reserve
vertical room for the route as well, only on this parked view. The
far wing is still behind the body from this angle.

| Before                                                                                                                                                                    | Re-enter at 390 × 844                                                                                                                                                    | Resize to 320 × 568                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Hidden bridge](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/blocked.jpg) | [Clear approach](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/again.jpg) | [Compact](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/compact.jpg) |

[Landscape at 844 × 390](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/challenge/replay/wide.jpg) · [Original day](../day/day.md)

## Verification and limits

The final build passed 2,514 Fjordfall unit tests, application and test
type checks, and the full Day replay. The focused WebKit pass covered
43 journeys before the last camera correction. The camera checks then
covered both nose directions across five aspect ratios. All six first
visit and offline checks passed across WebKit and Chromium. Both
measured 1,979,060 gzip response bytes including offline installation,
20,940 below the two-million-byte limit. Screenshots stay outside the app.

The browser runs used simulated phone sizes. A physical phone and a
first-time maker remain the next test. Let the maker draw a shape with
a hole, make a friend and find its home after a trip. Observe where
they pause or need help without naming the tools.
