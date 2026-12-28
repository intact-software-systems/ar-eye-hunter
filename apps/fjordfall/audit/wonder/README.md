# The Wonder of Creation

Draw a crooked bird. Give it one round cheek and a scarf. Make a house
for it and try walking through the door. If the bird is too big, widen
the door or make the bird smaller. Keep the version you like.

## Five ways to start

| Slices                                               | Start here                         | What to try                                                                                                    |
| ---------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [1A–F · Everything I Make Is Amazing](shapes.md)     | Make 3D → Try shapes               | Turn the drawing sideways. Compare the tips, edit a cheek in Shape by touch, then try Wild in Paint.           |
| [2A–F · A Life of Their Own](friends.md)             | My friends → Introduce             | Play twice, remember a place, teach a step and offer a ride. See who joins a welcome.                          |
| [3A–F · Build Anything, Live Anywhere](homes.md)     | Build → Landscape → Create terrain | Turn a picture into a walk-in room. Paint the windows, check the doorway, mark a road and ride the post line.  |
| [4A–F · A Thousand Ways to Adventure](adventures.md) | Build → Games → Open adventures    | Escort villagers. Try different endings in rehearsal. Bring a friend to the railway or save your own festival. |
| [5A–F · A World Worth Getting Lost In](valley.md)    | Choose world → Follow the stream   | Look behind the falls. Try Secret islands to drive a whale, invert a garden walk or leave a clue.              |

[Original plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-wonder-of-creation.md) ·
[Product decisions](../../../../docs/decisions/fjordfall/fj164.md#fj164) ·
[Originals and Polish](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/wonder/raw.jpg) · [Shape comparisons](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/wonder/taper.jpg)

## What carries over

Shape and finish previews commit on Keep. Building a room writes editable
terrain. An adventure rehearsal leaves the village alone. Save a copy to
experiment with another ending. A guest can keep the shared world locally,
so review everything in that world before hosting. Use a separate route
world for a visitor who should see only a clue.

A meeting place belongs to the friends. A lift trip or a dance lasts
for the visit. A whale cabin is a linked room. In the upside-down garden
only the first-person view inverts. The simulation still uses the path
beneath it. Each guide describes the limits and the tests behind it.

## Evidence still needed

The drawings are team examples. The browser journeys exercise emulated
phones. On a physical phone, watch for a finger hiding a tip, a missed
touch after rotation, stutter during shaping and heat after repeated trips.
Let a new maker choose a drawing and play unaided. Record which shape they
keep, whether they find a friend and whether they can find their way back.
Keep anonymous observations separate from automated results.

## Integration review

The first whole-game run included tests written ahead of their changes.
It also exposed a stale Broken Bridge test. The victory screen now has
one slot for a crossing or an onward journey. The updated test still
requires a solo win before the crossing appears. The subsequent full
run passed all 2,459 tests in 308 files. All 12 Secret islands checks
passed again after grouping each sign's coordinates.

The production build passed with the existing chunk-size warning.
The maintained test type check passed. The structure and scoped style
checks completed with advisory findings. We kept the island layout,
room construction and stored friendship validation together within
their respective files. Each has a single entry point for reviewing
the resulting world, room or saved bond. Untrusted input stays at
the save boundary. The guides above record the sub-agent reviews
and the changes they prompted.

The WebKit integration run passed 30 of 31 journeys. The narrow cabin
failure led to a layout correction and a regression test with a mural
already selected. The repaired case passed on both WebKit and Chromium,
as did the small-phone touch interruption and the minimum scarf width.
The two-client railway and remix evidence is in [Adventures](adventures.md).

## First visit

The [cold installation check](../../../../tests/playwright/fjordfall/first-visit.spec.ts)
measured **1,972,612 gzip response bytes** in both WebKit and touch
Chromium including the offline worker. Neither repeated asset bodies.
This adds 16,068 bytes to the [previous measurement](../story/installation.md)
and leaves 27,388 bytes below the 2,000,000 byte target. The measurement
covers the responses needed to install the game. It excludes network
headers and player-made worlds.
