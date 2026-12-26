# The Magic of Playing

[Product plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-magic-of-playing.md) · [Art direction](../../../../docs/decisions/fjordfall/fj165.md)

Start with the [Sculpture Challenge](sculpture.md) and the
[Animation Challenge](movement.md). Follow the same sports car and
teapot in both. Their [new drawings](../../../../tests/playwright/fjordfall/drawings/playing-drawings.ts) join ten returning
subjects. All comparisons use the game, without external rendering.

## Try the five initiatives

| Phases                           | What to try                                                                                               | Evidence and decisions                                                                   |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1–2 · Beautiful from Every Angle | Round out a car, check a hole, taper the bow and bend just one ear.                                       | [Body and framing](#give-the-drawing-volume) · [Touch and materials](touch.md)           |
| 3–4 · The Joy of Movement        | Change the weight, sit on the chair, bank a bird and lend a hop to a robot.                               | [Contact and rider](contact.md) · [Motion and borrowed tracks](character.md)             |
| 5–6 · Little Lives               | Watch a curious friend find a machine. Join a game, hang a portrait and return for a dance.               | [Outings and reunions](lives.md)                                                         |
| 7–8 · The Endless Toybox         | Try paddles, keep both versions, toss a toy and rebuild a tower. Attach a guest's contribution.           | [Experiments and toys](toybox.md) · [Assembly, review and families](experiments.md)      |
| 9–10 · A World Worth Exploring   | Start the mill, find the den, dive into the reef, reach the garden, help a traveller and keep a shortcut. | [Four trails and a dive](trails.md) · [Snow tracks](wilderness.md) · [Valley](valley.md) |

[Two whole journeys and the final install](journeys.md) ·
[Model packing comparison](packing.md) ·
[What travels with the drawing](../../../../docs/decisions/fjordfall/fj166.md)

[Sports car from paper to play](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/sculpture/sports.jpg)

## What the two passes tell us

From the end, the tyres form a roller even with Plain paint. Give the
car two tyre tracks. The bicycle is a counterexample to widening every
stroke. Its frame benefits from thin tubes. Reviewers agreed on the
car and flagged the camera separately. I would keep the bird's fine
wing outline even where a fuller body improves its head.

The walking elephant already wears a shoe on its trunk in preview.
The chair and sailboat perch the rider on their highest point. Fix
where parts meet the drawing before adding more movement. The jellyfish
and octopus swimming clips are useful controls. The bright flight
silhouette is brief, so check the lighting state before changing paint.

## Give the drawing volume

Use **Try shapes → Full body** on a drawing with a substantial core.
The sports car started six blocks deep across a 57-block drawing.
Now the broad strokes reach 16 blocks, the gold stripe stays visible
and the wheels sit on separate tracks. Compare [the original](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/sculpture/sports.jpg)
with [the end view](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/sportsright.jpg). No template replaces the paper.
A rim painted against two colours initially selected only the hub.
A second regression caught a hub sharing ink with the roof. Selection
now stops within the wheel. Narrow bicycle supports keep a central rim.

**Check holes** opens the existing region editor. Fill an opening or
leave it open. Cancel returns to the same comparison. The teapot's
handle stays hollow all the way through. In **Shape → Draw another view
→ Top**, taper either end and refine the mask by hand. Tapering the other
end preserves the first edit. The same conflict preview protects the side.

Before the changes the three actions were missing. Review reproduced
lost edits on cancel and on a second taper, and detached bicycle rims.
All eight focused WebKit journeys and fifteen painted movement tests
passed after correction. The revised hole check also exercised filling
and reopening. [Packing the art](packing.md) freed space for the tools.

## See the whole toy

All twelve original entries cropped the creation. After the first fix
all twelve repeat entries framed it without moving the walking start.
This applies to a lone nearby sculpture without rules and to a parked
ride. The normal first-person view is retained for toys that fit. Use
Camera or walk away to leave the framing. Review found Fly without
wheels missed the check. The new tests for the sculpture and the flyer
failed on the cropped corners, then passed in the 480 play checks.

[All twelve arrivals at 390 by 844](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playing/arrivals.jpg)

[Adjust a tip or a pair](touch.md) · [Feel a change of weight](contact.md)
