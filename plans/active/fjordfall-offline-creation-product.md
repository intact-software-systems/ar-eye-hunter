# Fjordfall · Make a creature you imagined

Product proposal for a private, offline prototype. Read alongside the [implementation plan](fjordfall-offline-creation-prototype.md). The [feature freeze](../../docs/decisions/fjordfall/fj175.md) stays in force. This proposal does not authorize production changes.

## The promise

A beginner can sketch a lopsided creature, give it volume, attach a curly tail and make one ear enormous. When they turn it around, the tail is where they meant it to be. After closing the game they can reopen it offline and change their mind.

The hardest moment is often the second stroke. A player who liked the body may be scared to spoil it. Let them see where the next line will land, try it, and undo it with one touch. Keep the camera still while their finger is down.

The current [drawing trials](../../apps/fjordfall/audit/way/simplicity/spatial-drawing.md) recorded confusion between paint and volume, strokes sinking into a tilted model and difficult edits on the back. Those were simulated tasks. Ask people separately whether the result looks like the creature they imagined.

## One toy, three levels of help

| What the player wants | What they experience                                                                                                | What stays theirs                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Draw freely           | Always soften small tremors, round the body, taper the tail and blend its join. Show the attachment while drawing.  | Keep the exact input, colour, sharp corners and deliberate asymmetry.                                        |
| Try a variation       | Tap **Sparkle** beside a selected ear. A faint second ear appears on the opposite side. **Keep** or **Dismiss**.    | Nothing changes on dismissal. Either ear can be stretched separately after acceptance.                       |
| Get unstuck           | Tap **Help me make** and choose a picture of a creature. See one optional trace at a time for a body, ear and tail. | Draw over it, depart from it, skip or leave. Keep every mark. The guide never makes a choice for the player. |

Use pictures and short action words. Give Sparkle an accessible name such as “Try another ear” when that is the actual suggestion. A pause never opens a menu. Help is available from the blank page. A guide can demonstrate where to start without replacing the player's work with a finished example.

### A first minute to try

1. Draw a crooked pear. As its ends approach, a faint line shows how the loop would close. Lift to see a plump body. A wide gap leaves a line the player can continue.
2. Start on its side and sweep a curl into the air. A small ring marks the join. The stroke stays anchored there even when the finger crosses another part. Lift to see a rounded tail.
3. Drag the background to look behind it. Pull the grip on the new tail to bend it. Tap the body to reveal its fullness grip. Return it to the starting point to recover the old shape.
4. Draw one long ear. Try a matching ear with Sparkle. Keep it, shrink just one and turn the creature again. Undo once to recover the matching pair.
5. Reopen offline. Compare **Show original** with the finished creature. **Use original** restores the source sketch as an editable version. Switching back must recover the finished version, even after a restart.

### When intentions collide

- On empty paper a drag draws. Once a body exists, empty background turns it. Show a small turn cue after the first body appears. Keep an explicit turn control for someone unable to start outside the body.
- On the body a drag draws. A tap selects and reveals a grip. Only a drag starting on that grip reshapes. Dragging the fullness grip up makes the body rounder and down makes it flatter. Tapping an eye should never stretch the head. No timed hold, pressure or second finger is required.
- A point on the body is ambiguous. For this experiment a tap selects. Offer a visible **Add dot** at the selected spot. Compare with current dot drawing before proposing any change to the main game.
- Make each action reversible. Put Undo and Redo within thumb reach. Rotation is view-only. Interrupting a gesture preserves the previous edit. Labels, outlines and still previews must work without colour or movement cues.

## How far offline can go

The game can calculate plausible thickness from outline width, attach a curve to a touched surface, mirror a chosen part and show a hand-authored example. It cannot know whether that curve is a horn, a branch or a nose. Let the player choose its meaning. No model, prompt, remote inference, account or network is needed during play.

An installed web game needs one successful download on this device and browser profile. Test reopening with connectivity disabled. A fresh device with no installed copy cannot fetch a website offline. Local data can be evicted or cleared. Use disposable trial drawings and tell participants before they start.

### Where this could lead

- **Island.** Outline shallow water beside a jetty and pull up. Preview a reachable shore. Walk onto the same island, then undo from a safe location.
- **House.** Draw a footprint, lift the walls and preview a roof. Help can demonstrate an entrance. The explorer must walk through it both ways.
- **Creature.** Bring the same odd animal outside, watch it follow the explorer and return to change one ear without losing its identity.

These are future tests of the same gestures. Terrain safety, walkable interiors, movement and production saves each need separate evidence. The first prototype stops at the editable creature.

## Decide from people and devices

First ask “Make a strange animal with a curly tail and one very long ear. Look at its back, then change something you dislike.” Give no gesture hints. Ask what they expect before they start a second stroke. Record the first attempt before any coaching. Then ask them to try a matching ear, reject it, and find help making a different creature. Record requested help separately from coaching. Finish by asking what still looks wrong and whether they want to keep creating.

Compare with the existing workshop using equivalent creatures and alternate the starting version. Report first encounters separately from crossover attempts. Record time to first satisfying volume, missed attachments, accidental turns, corrections, help use and whether players recognise their own silhouette. Ask them to rate control and resemblance separately from prettiness. Collect anonymised notes only.

Aim for 10/10 independent first attempts per layout. Start with five new players per device family for discovery. Report actual counts by device and orientation. Five observations cannot establish ten successes. Repeat confusion by two players on one gesture sends it back for redesign. Any lost work, silent replacement or failed recovery blocks expansion. Prefer the prototype only if players need fewer corrections and rate control and resemblance at least as highly as the existing workshop. Investigate mixed results before expanding.

Run on physical phones and iPads in both orientations. Check one-handed touch, larger text, reduced motion and optional Pencil input. Keep desktop mouse and keyboard usable. Browser automation can establish correctness and catch layout failures. Physical trials and the separate [freeze criteria](fjordfall-find-your-way.md#release-the-feature-freeze-only-when) remain pending.
