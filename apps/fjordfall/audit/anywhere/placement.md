# Anything, Anywhere · From the workshop to a home

[Baseline](baseline.md) · [Workshop](workshop.md) · [Plan](../../../../plans/active/fjordfall-anything-anywhere.md)

## Why the fish changed worlds

The first round showed a consistent difference between choosing a power and getting to play with it. The starting world draws a river between its banks. The original swimming search used only voxel terrain. A quick swim therefore sent the drawing to another world even when the player was looking straight at water.

Use the existing channel. Keep the bridge, piers, workshop island, shore decorations and a margin near the banks out of the swimming space. The visible waterline sits 3.41 m below land. Eight metres of playable depth is a design choice. Entering a clear pool, swimming and keeping the home must agree about that surface. Older floating and wooden homes outside the new search area still load. Ground vehicles cannot drive through the cliff. A raised flyer can cross the channel.

## What the player sees

| Check | Phone | Desktop |
| --- | --- | --- |
| First view of the drawing | [Phone](placement/ghost-phone-initial.jpg) | [Desktop](placement/ghost-desktop-initial.jpg) |
| Swimming and direction | [Phone](placement/ghost-phone-swimming.jpg) | [Desktop](placement/ghost-desktop-swimming.jpg) |
| Reduced motion | [Phone](placement/ghost-phone-reduced.jpg) | [Desktop](placement/ghost-desktop-reduced.jpg) |

The first placement camera showed a bank covering the entire drawing. A ray from the portrait chase camera to the boat hit ground first. The new checks use the real landscape. They also caught foam on top of playable water. Below are separate Play captures from the cove.

| Quality | At home | Above | Below |
| --- | --- | --- | --- |
| Low | [Home](placement/cove-final-Low-home.jpg) | [Above](placement/cove-final-Low-above.jpg) | [Below](placement/cove-final-Low-below.jpg) |
| Ultra | [Home](placement/cove-final-Ultra-home.jpg) | [Above](placement/cove-final-Ultra-above.jpg) | [Below](placement/cove-final-Ultra-below.jpg) |

## What changes when

- Choosing Water for a still drawing prefers space to turn. Swim, Float and Keep as is preserve the choice of movement. Choosing Swim first starts a water search. A free position still has to fit. An unsuccessful search blocks confirmation until the player chooses a point or another surface.
- Surface checks consider the whole rotated drawing. Dry worlds, narrow pools, shallow water and obstructions have separate recovery messages. A new island is a separate choice. The existing island preview labels any proposed change of scale.
- Place here commits the first resident. Move here applies the new pose and movement together. Editing a resident preserves the library original. Single-resident moves wait for storage before replacing the original. Separate group, attachment and shared editing rules still apply.
- Undo adjustment walks back through up to 32 recent preview states. A long drag can use several states. Undo placement acts on the committed world. Moving in Play is temporary until Keep here.
- Place and play again without an extra visit to the inspector. Play chooses the saved resident by ID. A swimmer uses swimming controls and a vehicle starts under player control. A still creation is approached on foot.

## Evidence and limits

The first tests rejected local swimming. Later checks caught a walker stranded on water, a boat hovering at the height of the road, rotation escaping a surface check and a second tap on Move opening the underlying guide. Each now has a regression case. Five consecutive creations survived offline export and comparison on desktop, tablet and phone browser projects. The first fish changed home deliberately. The second went roaming and retained its original home. A held save and two different storage failures also exercise the return to Play after opening new paper.

These are automated browser and simulation results. They do not measure real touch comfort, physical device performance or unaided human understanding. The feature freeze remains.

## Small-screen follow-up

The initial action strip crowded the screen at 320 pixels and hid Advanced in short landscape. The corrected strip uses the side of the landscape screen and leaves 55.9% for the scene at 568 × 320. The 16 focused browser checks include the Guide, Resume, visible actions and keyboard focus after Undo.

| CSS viewport | Adjust | Saved |
| --- | --- | --- |
| 320 × 568 | [More tools](placement/more320.jpg) | [Arrival](placement/arrive320.jpg) |
| 390 × 780 | [More tools](placement/more390.jpg) | [Arrival](placement/arrive390.jpg) |
| 568 × 320 | [More tools](placement/more568.jpg) | [Arrival](placement/arrive568.jpg) |
