# Another drawing in this world

## Build and Play · 1C, 3A and 3B

All four initial WebKit and touch Chromium tests stopped at Draw another.
A new resident already clears the canvas. Draw another in Build and Draw
in solo Play now open that paper directly. The Play control remembers the
walk when possible. Quick build still offers access to the current canvas.
Neither shared rooms nor adventures offer the solo switch.

If the paper has work on it, first write its drawing and workspace to
private device storage under this world's identifier. Only switch after
saving the replacement world. Resume shows a thumbnail, restores against
the current world, and removes the earlier copy once the workspace has
saved. Placement and undo still belong to the current world. An interrupted
write can leave an extra recoverable draft. An unavailable original or
invalid placement can prevent resuming an edit.

In both engines, the first drawing survived Build and Play switches in the
same export. A second run rotated a trout, started another sketch before
confirming, reloaded offline, resumed the trout, placed it once, and recovered
the second sketch without changing the resident. The initial script rotated
into a blocked spot. Choosing nearby land before switching made the pending
pose valid. A second script correction used Draw another after placement
because the selected object's inspector also had a Draw action.

## Home and storage failures · 3A, 3C and 4A

The original Draw new returned a different world identifier on both engines.
Home now separates Draw new from New world. The first preserves the current
editable project, while the second deliberately creates another. From a
game, New world remains available outside the adventure.

A storage test blocked the first attempt to open the drawing shelf. Home
showed an error. Continue recovered the identical world export, and repeating
Draw new then Resume drawing restored the original. This covers failure before
a switch. A crash between independent writes can still leave a spare draft.
The shelf is local to this device.

Adding New world exposed overlapping controls at 320 pixels. Restoring
the existing narrow-screen width limit keeps room for the trout shortcut.
All 12 targeted Home, adventure, offline and retry checks passed across WebKit and touch Chromium, including both orientations at normal and enlarged text size.
