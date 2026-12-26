# Fjordfall · Anything I draw comes alive

A child draws a crooked yellow boot with one red eye. They choose **Make 3D →
Bring to life → Swim**. The boot swims. They tap the heel, add a striped fin
and turn it until the boot swims toe first. When they stop at the lantern by
the jetty, the fin settles. They take the same boot back to the workshop and
wonder what would happen if it had wings.

That last question is the product goal. A first-time player from age eight
should be able to try an idea, recognise their own marks in motion and invent
a second use for the drawing without a tutorial. A player who loves building
can keep refining the parts, rules and world around it.

## What changes for the player

[Today's workshop](../../apps/fjordfall/player-guide.md#release-a-swimmer) already
offers free swimming, personalities, suggested parts, editable clips and a
private original. Keep those strengths. The gap is most obvious when a drawing
looks nothing like a fish.

1. **Motion comes first.** Preview the chosen behaviour immediately on any
   valid creation. No classification, rigging, account or download is required.
   A sculpture can also stay still.
2. **The player decides what a part means.** Prefer a tail drawn by the player.
   Offer a small illustrated tray of extras when they want one. Let them tap
   a face, flip, recolour, preview and undo. Show the direction of travel.
   Never replace a painted face or silently overwrite a hand-edited track.
3. **The world responds.** A friendly boot comes when fed. A lantern turns
   as it passes. A friend can see it too once the creator shares a copy.
   Keep the original private and let the creator try a different personality.
4. **Make it again, differently.** A fin decorates a swimmer. Wings can
   suggest Fly and wheels can suggest Drive. The player confirms a change in
   ability and can always remove the decoration without losing the behaviour.

Use the existing **Bring to life** entry. Put fine controls under Parts and
Animate. Give every placement a keyboard alternative and a still preview.
Avoid a compulsory asset browser, automatic skeleton fitting or a separate
editor for each kind of creature.

## Two playable increments

### 1. Find the lantern

Give the disposable **Explore lagoon** demo one landmark visible from the
starting view. Dress a shore lantern with the existing
[Atlas beacon](../../assets/3d/atlas-beacon/asset.json) as its moving core.
Use its Orbit clip to acknowledge a nearby swimmer. Let the game decide
proximity, with a static colour change for reduced motion. Keep the landmark
outside navigable water and out of saved terrain. This small encounter tests
the shared Three.js path before commissioning a kit of parts.

- Select the beacon under a Fjordfall budget through the existing
  [Vite pipeline](../../scripts/prepare-game-assets/README.md#add-another-vite-game).
  Compare scale, pivot, tint and clip timing with Asset Studio. Check the
  production bundle for accidental Babylon imports.
- Enter from Home on phone and desktop, approach, leave, return and exit.
  Check the response once per approach. Repeat on Low, offline after install,
  with a failed GLB load and with a late load after leaving. A simple built-in
  lamp must still respond. The demo leaves no project behind.
- Compare install bytes, time to first playable frame, slow-frame times and
  retained resources after ten visits with the same scene before the change.
  Require bounded resource use and no wait for art before play. Reduce detail
  or keep the simple lamp on devices where the model disrupts play.

### 2. Give a boot a tail

Author one original, tintable, hinged fin in Blender. In the private Swim
preview let the player pick the rear face and see a proposed heading. Confirm
orientation separately from the cosmetic clip. Drive the fin from simulated
swim and rest state. Preview, cancel or keep the change as one undoable edit.
Release the swimmer near a clear bank in Archipelago and revisit it from
My library. Keep the same attachment in preview, play and an exported copy.

- Test a boot, an asymmetric scribble, a layered fish with a painted eye and
  a creation with an existing animated tail. Check flip, repaint, removal,
  undo, redo, rest, steering and a blocked launch. If the attachment face is
  removed, offer reattachment or removal before committing the shape edit.
- Extend [first swim](../../tests/playwright/fjordfall/first-swim.spec.ts)
  through the visible controls. Reopen offline and import on a second device.
  Compare the original pixels, selected face, direction, tint and motion.
  Run [swim rules](../../packages/tests/fjordfall/play/swim.test.ts) with
  and without art available. The route and collisions must agree.
- Start in solo. Before writing new fields, settle and test the format
  version, export, import and room compatibility rules. Read older creations
  unchanged. Reject unsupported edits or transfers visibly before replacing
  anything. Never strip an attachment to make a transfer appear successful.

## One Blender pipeline for Rallar games

Follow [FJ34](../../docs/decisions/fjordfall/fj34.md#fj34). Share the artist
workflow and prepared files. Give Three.js its own narrow runtime entry in
[game-assets](../../packages/game-assets/). This keeps Fjordfall on its
current renderer and lets another Three.js game use the same work.

| Owner                         | Responsibility                                                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Blender and asset preparation | Editable source, rights, revision, metres, pivots, clips, attachment points, validated GLBs and per-game geometry, texture and download limits           |
| Shared Three.js runtime       | Load the selected detail, share immutable resources, isolate each instance's pose and tint, play clips and release resources on cancellation or disposal |
| Fjordfall                     | Part placement, player intent, undo, saves, accepted simulation, collision, rules, accessibility and fallback appearance                                 |
| Asset Studio and game tests   | Compare the same pose and material across detail levels, then prove it works inside each consuming game                                                  |

Use [Studio's Three.js inspection path](../../tests/game-asset-preview/inspected-model.ts)
as a reference. Keep viewer controls and Babylon dependencies out of the
Three.js entry. Start with rigid clips. Extend to skinned characters and
named sockets when a playable use requires them. Preserve animation phase
when changing detail. Verify both existing Babylon games still consume the
same prepared assets.

The app owns the canvas and frame loop. Apply accepted poses to model roots.
Keep per-frame updates outside React. Cancel stale loads on world changes,
redraw on completion and rebuild presentation after context loss. Include
essential art in the versioned offline build within a measured install budget.
A missing model must never block drawing, swimming or saving.

Persist a stable part identity, revision and local placement with the player's
choices. Resolve only approved assets from the game selection. Keep URLs,
binary models and renderer state out of worlds and room messages. Preserve
unknown art references where the format is understood and show a removable
placeholder. Treat Blender layout markers as suggestions subject to terrain,
clearance and game checks. A decorative mesh cannot grant an ability, move
a collision boundary or award a point.

## Where this can grow

| Opportunity             | What a player could make                                                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Living creations        | A dragon that glides and perches, a robot that waves, a boat that rocks, or a walking house that follows a friend                                                                                           |
| Building kit            | Mix drawn parts with wings, wheels, propellers, hinges, lanterns and doors. Connect them with existing triggers and rules.                                                                                  |
| Seven Nordic landscapes | Recognisable timber workshops, orange bridges, waterwheels, caves and kelp forests. Use restrained colours and chunky silhouettes so a child's bright drawing stays legible. Preserve editable terrain.     |
| Adventures              | Rescue the Trout with a homemade vehicle, relight the Lost Lighthouse by boat, explore Dragon Island by air or build a Viking village together. Keep objectives editable and accept surprising solutions.   |
| Shared play             | Adapt the Rallar Explorer for expressive visitors who can wave, carry and ride. Share confirmed creations through the room's existing authority. Keep drafts private and allow different graphics settings. |

## How we will know

Watch five first-time players try their own drawings on touch and desktop.
Proposed first target: four can animate and release an unconventional drawing
without coaching within two minutes of **Make 3D**. Then give them another
minute without instructions. Record how many try a second behaviour, alter a
part or invent a game. Ask which details make the creature theirs. Keep the
drawings on the device.

If players hunt for a model before trying motion, simplify the tray. If they
lose sight of their own work, quiet the scenery. Expand the kit only when the
first part earns repeat use. If the runtime causes trouble, revert to the
built-in visuals while preserving saved choices and the underlying simulation.

## Play the two increments

**Explore lagoon** from Home. Watch the trout approach the shore and come
back for a second pass. The lantern belongs to this disposable demo. Leave
with **Back home** to draw in a private project.

**Start drawing → Draw mine**. Paint a boot with the toe on the right.
Choose **Make 3D → Bring to life → Swim**. See it swim before adding
anything. Choose **Add fin**, tap the left heel or use the arrow keys and
Enter, then try **Berry** and **Right**. Pause to compare flat and upright.
**Keep** makes one edit. **Cancel** discards the preview.

| [Lantern on approach](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/first-play/phone-shore-lantern.png) | [A fin on the heel](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/first-play/phone-heel-fin.png) |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| <img src="../../apps/fjordfall/first-play/phone-shore-lantern.png" width="260" alt="A trout swims past the lit lantern in Explore lagoon">                                      | <img src="../../apps/fjordfall/first-play/phone-heel-fin.png" width="260" alt="The selected heel block, rightward heading and striped Berry fin on a yellow boot">       |

**Choose world → Archipelago**. A large boot may need a smaller swimming
copy. Confirm the size on the release button or try deeper water.
[FJ36](../../docs/decisions/fjordfall/fj36.md) keeps the original size in
the workshop. Choose **Follow fish** to see the boot lead with its toe.

[The boot and its striped fin in Follow](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/first-play/desktop-boot-follow.png)

Revisit **My library → Edit a copy** to make another version. Remove the fin
and check which way the boot swims. If a shape edit takes away the hinge,
pick a new spot or remove the fin. [FJ35](../../docs/decisions/fjordfall/fj35.md)
keeps direction independent of decoration. Use world export and import to
move a copy between devices. Designs with these choices stay out of rooms
and account sync until readers there support them.

### First-time player session

Use a fresh local project for each of five players. Include touch and
desktop. Keep the walkthrough above out of sight. Invite each player to
draw something unusual and make it swim in a world. Start timing at
**Make 3D**. Record time to the first moving preview and to release, where
they paused and whether help was needed. Stop the timed attempt after
two minutes. Anyone who needed a hint counts as assisted.

Leave the next minute open. Record what the player tries first, whether
they return to a part and what they change. Ask “What makes it yours?”
Keep anonymous observations only. Leave drawings on the device.

Compare the unaided release count with four out of five. Report spontaneous
remixes separately. These observations are still needed before expanding
the kit. Browser checks establish that the interactions work and cannot
measure whether players discover them.
