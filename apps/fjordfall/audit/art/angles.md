# Eight angles before changing the surface

The same paper drawing can make a convincing front and a narrow side.
Open each sheet at full size. The first two frames are paper and the first
Make 3D result. Across the top are Front, Back, Left, Right, Top, Bottom,
Front top right and Back top left. Below them is the same draft after accepting
Polish 3D. These are the workshop camera names. Front can face away from
the painted side.

| Drawing                                                                                                                                                                    | Drawing actions | Detail to compare                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------: | ---------------------------------------------------------------------------------------- |
| [Whale](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/whale.jpg)                |              24 | The spout stays separate. Look for the stepped belly and bands behind the green flipper. |
| [Robot](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/robot.jpg)                |              36 | Keep the horizontal visor, square head and both heart hands.                             |
| [Mug](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/mug.jpg)                    |              19 | The handle stays open, but the top is a filled stripe.                                   |
| [Fox](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/fox.jpg)                    |              16 | Eyes and nose repeat behind the skull.                                                   |
| [Cat](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/cat.jpg)                    |               9 | Five strokes leave an empty centre. Watch the floating eyes and whiskers.                |
| [Butterfly](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/butterfly.jpg)        |              16 | The wings swell beside the narrow body. Check the antennae.                              |
| [Dragon](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/dragon.jpg)              |              16 | Compare the curled tail tip and the neck.                                                |
| [Bear](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/bear.jpg)                  |              23 | The round ears meet the head. Look at the snout from both sides.                         |
| [Car](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/car.jpg)                    |              34 | Wheel edges meet the body. Keep the rear spoiler.                                        |
| [Castle](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/castle.jpg)              |              10 | Preserve the archway and straight battlements.                                           |
| [Flower](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/flower.jpg)              |              26 | The uneven lower petal crosses the thin stem.                                            |
| [Imaginary creature](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/monster.jpg) |              15 | Preserve the unequal eyes and slanted mouth.                                             |
| [Scribble](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/art/baseline/scribble.jpg)          |               6 | Keep a gap beside the loop and the separate orange stroke.                               |

## Replay

Baseline from the plan revision c49d6d1bb5 before geometry edits. The capture
scripts were removed with the pictures, so check out `69e66fb09e` first. From
the repository root run these in separate terminals.

```sh
node_modules/.bin/vite build apps/fjordfall --outDir ../../tmp/angles/dist --emptyOutDir
node_modules/.bin/vite preview apps/fjordfall --outDir ../../tmp/angles/dist --host 127.0.0.1 --port 4596 --strictPort
```

```sh
node_modules/.bin/tsx apps/fjordfall/audit/angles.ts whale robot
node_modules/.bin/tsx apps/fjordfall/audit/contact-sheet.ts whale robot
```

Omit names for all thirteen. Use a fresh FJORDFALL_CAPTURE directory for
each comparison and FJORDFALL_ORIGIN for another local build. Defaults are
tmp/angles and http://127.0.0.1:4596/. The [recipes](../../../../tests/playwright/fjordfall/drawings/art.ts) count each
stroke, fill, tool change and colour change once. Camera actions are separate.

The [replay](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/angles.ts) uses a clean touch WebKit page per drawing at
390 × 844, reduced motion, standard workshop light and camera auto-fit,
without manual zoom. Each saved viewport has the same scale on the
[sheet](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/contact-sheet.ts) as its comparison. Auto-fit can change projected size
when the geometry changes. The images compare appearance, not physical units.
All thirteen offered Polish. There are 234 captures, including 208 camera
views. Short phone control checks live in the [Polish test](../../../../tests/playwright/fjordfall/polish-3d.spec.ts).
These scripted drawings do not establish physical device speed or player preferences.
