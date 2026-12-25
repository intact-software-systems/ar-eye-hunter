# 3F · A wave, a landing and a turn

[Village approach, working motor, puffin approach and landing](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/motion.jpg)

Low above High. Approach the waiting basket carrier. Pip tips the lid
and waves the spout. A first replay showed **How did you do that?**
over the face, competing with the flood hint. The invitation now sits
above both. A test initially caught the 320 button ending at 385 px.
After waiting for Play to accept input and moving the prompt, both widths
passed twice, including opening Meet Pip. The picture shows the changed
view. Both reviewers requested bounded motion. The kettle holds a tilt
under reduced motion and resets it for carrying.

At the mill, walk to the motor, activate it and step back. The paddle glow
follows the turn. Fast motors and reduced motion get steady light. On the
Highlands, hide residents, leave ambient wildlife on and stand still.
The puffin flares its wings before settling on the post. It's small in this
view. The pose checks make the difference more apparent than stills do.
Three behaviour checks failed first. All 16 motion and wildlife checks
then passed, including a missing model and reduced motion. In the combined
replay I pressed W before Play was ready and missed the motor prompt.
Waiting for Edit world before walking and replaying the mill and puffin
separately worked at both settings.

## Blender reference

[Reference layout, game from the bank and a step closer](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/blender.jpg)

I staged fresh GLBs from the repository's [fjord landmarks](../../../../assets/3d/fjord-landmarks/README.md)
and [Pip](../../../../assets/3d/pip-kettle/README.md) in Blender 5.3.1,
using the existing export script. The first panel is a Three.js study
with a plain bank, one cabin module, a lantern, heather, shore post,
waterfall, frost pine and tilted lid. It uses the 390 portrait camera,
58° vertical field, eye at (0, 5, 14) tilted down .37 radians. The
second panel uses that opening view in the game. The third moves closer.
The reference roof reads clearly at distance but would replace the
maker's stall and its walk-up space. Keep the editable stall, window
glow and existing moving lid. The assembled face and eyes matter more
to the greeting than another model. No new art was needed in the install.

## Destination repeats

The [49-route inventory](destinations.md) ran again at both widths after
the village work and after motion and adventures. Each pass reached Home
98 times out of 98. This counts exits, including Back home, across the
same original destinations. The newly added village was checked separately.
Short timed shortcuts can produce different progress. On the second
repeat the 390 Escape room run had the key after 1.95 seconds where
the first had already won. These runs exercise navigation, not a speed
benchmark or proof every alternative solves a mission. The invitation
position fix followed these runs.

## Runtime timing check

Measured in the 3F working tree on codex/fjordfall-five at 935bdacdb7
plus the changes recorded in 17dd233fbb. Darwin arm64, Node 26.15.0,
Chromium 158.0.8127.18 with Metal requested at 390 × 844. Open Little
Fjord Village, take one step, lay a plank and resume. Hold W for 1.6 s
and drag right in 20 steps. Collect animation frame timestamps over 2.9 s.
Two runs per fixed quality. One browser worker with other suites running.
No screenshot during the sample. The input column measures keydown to
the next animation timestamp, excluding display scanout and hardware delay.

| Quality | Intervals | Median ms | p95 ms | Input to next frame ms |
| ------- | --------: | --------: | -----: | ---------------------: |
| Low     |       168 |      16.7 |   16.7 |                   16.6 |
| Low     |       168 |      16.7 |   16.8 |                    9.8 |
| High    |       171 |      16.7 |   16.8 |                    7.1 |
| High    |       172 |      16.7 |   16.8 |                    9.6 |

The temporary probes ran with these commands.

```sh
bash tmp/place/probe.sh probe
node_modules/.bin/playwright test -c tmp/place/view.ts time.spec.ts --project=touch --workers=1 --fully-parallel --reporter=line
```

Both settings held a similar median during this short walk. The effect
of detail on sustained frame time is inconclusive. No CPU, memory or
leak profiling was performed. Repeat on a physical phone before making
a quality or thermal recommendation.
