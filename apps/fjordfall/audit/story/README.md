# The Living Storybook in play

Try **Build → Games → My story** in a blank world. Pick Treasure hunt,
move the treasure ahead of the key and read the hint. Put the key back,
practise the ending and take a postcard. Return to the editor. Only
**Keep story** changes the course.

[Product plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/b51a445f1fe4d0160b5f6d7fb20aaea168ef9586/plans/active/fjordfall-the-living-storybook.md) ·
[What survives a visit](../../../../docs/decisions/fjordfall/fj162.md#fj162)

## Five ways to play

Each guide records the starting behaviour, review findings, checks and
limits of the implementation.

| Guide                                                    | Try it                                                                                                                  | Scope                                                                                                                                              |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [The Little Wonders](wonders.md) · 1A–F                  | Put a running invention near two friends. Watch who approaches. Play Pass or Hide twice and stop.                       | Familiar friends remember a toy and game. Watching alone teaches no permanent trick.                                                               |
| [A World That Changes Because of Me](crossing.md) · 2A–F | Repair the bridge, follow the courier and raise the span for a mail boat. Paint the sandy channel beside the Rain lily. | Couriers look for a nearby straight crossing. Story Harbour is an editable copy with a working example of a delivery route.                        |
| [My Extraordinary Self](self.md) · 3A–F                  | Try a boot as a pair of wings, dress for a flight and save a greeting.                                                  | The wardrobe stays on the device. Solo flight returns to its launch point. Visitors see a standard explorer.                                       |
| [The Greatest Adventure Is Mine](adventures.md) · 4A–F   | Recast one of eight prompts with your drawings, rehearse a scene and invite someone to play a copy.                     | The board checks dependencies. Play through the terrain to check physical access. Rehearsals keep the normal spawn and required pickups.           |
| [The Art of Enchantment](places.md) · 5A–F               | Follow the stream to a cave. Return on a winter night.                                                                  | See [movement and optional camera shots](wonders.md) for 5A, 5B and 5E, and [paired postcards](crossing.md) for 5F. The player chooses the moment. |

[Lanterns in the winter valley](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/story/winter.png)

## Evidence on PR #1181

- All 2,393 Fjordfall tests in 302 files passed. The production build,
  app type checks and maintained test type check passed.
- 33 phone WebKit journeys passed across the affected play flows.
  After fixing selected drawing identity, all four story journeys passed
  again in both WebKit and touch Chromium. These counts overlap.
- Four two-client Chromium journeys passed with local services, including
  a simulated outage, rejoining, permissions and leaving the originals intact.
- [Installation measurements](installation.md) show 1,956,544 gzip response
  bytes in both browsers, including the offline installation.
- Sub-agent reviews led to fixes for narrow decks, missing toys, reordered
  underwater clues, camera framing and casting a selected drawing.

## Still to observe

The browser runs use emulated phone viewports. Check frame pacing, heat
and touch comfort on physical phones. In the [first-play study](../worth-showing/field-trial.md),
observe whether players can explain a friend's intentions, notice the
courier crossing and invent another solution without prompting. No player
observations were available for this implementation.
