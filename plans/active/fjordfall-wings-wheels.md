# Fjordfall · My drawing can fly or drive

Draw a crooked boot, give it wings, then land and drive away on wheels.
The player recognises the same red eye from drawing through play.
This extends [living drawings](fjordfall-living-drawings.md).
The new request brings both parts forward ahead of the first-time study.
Whether people discover and reuse them remains an open question.

## Global Constraints

Use the existing Three.js asset pipeline, ability settings, play simulation
and history. Keep every drawing, painted detail, animation and unrelated
ability intact. The player confirms motion. Parts are optional and removable.
Art failures cannot change movement, collisions or controls. Work in solo and
keep unsupported transfers explicit. Use touch and keyboard. Respect reduced
motion. Test a non-vehicle drawing and an unusual silhouette. Reopen saved
work offline and import it in a fresh browser.

### Task 1: Give drawings a pair of wings and rolling wheels

Author two original, small, tintable rigid models through the existing Blender
workflow. Create one wing with a root hinge and one wheel with a central axle.
Use mirrored placement for the other side. Make each silhouette and moving
detail readable at game scale. Supply editable sources, verified exports,
metadata and game budgets. Compare prepared poses and materials. Check that
the existing striped fin and lantern still build.

### Task 2: Take off and drive

From Bring to life, offer Fly and Drive directly. Preview motion immediately.
Let players keep either or both abilities and remove or recolour each part
without removing the ability. Fit to the drawing, including after shape edits.
Use the existing trial and placement paths. Flap while flying and roll with
distance travelled. Confirm real control, idle and reversal, cancel, undo and
redo, existing behaviour conflicts, failed loads, offline restart and a second
browser. Keep the route understandable on a phone.

## Play the result

[Try the boot on a phone](../../apps/fjordfall/player-guide.md#fly-or-drive-a-drawing).
The [workshop](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/first-play/phone-travel-drive.png)
and [flight](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/first-play/phone-travel-flight.png)
show the same red eye and dark sole. Compare the
[toe-first version](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/first-play/phone-travel-side.png)
after setting a different front.

[FJ37](../../docs/decisions/fjordfall/fj37.md) records the fit and transfer
decision. The [wing](../../assets/3d/feather-wing) and
[wheel](../../assets/3d/spoke-wheel) include the editable Blender sources.
The [browser tests](../../tests/playwright/fjordfall/travel.spec.ts)
cover the drawing, controls, history, missing art and offline round trip.
The next product question is whether a new player can discover the second
ability, land, and drive away without help.
