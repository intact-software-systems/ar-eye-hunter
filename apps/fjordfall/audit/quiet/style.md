# One visual language · paper and workshop

The frozen build at dfecc83fb8 gave Make 3D, Wake up and Play the same solid
fill on paper in Dark. The trout workshop gave equal prominence to placing
the drawing and bringing it to life in all three themes. The existing
[workshop recovery check](../../../../tests/playwright/fjordfall/workshop-recovery.spec.ts)
failed because both actions were mint. The expanded [drawing check](../../../../tests/playwright/fjordfall/drawing-table.spec.ts)
failed on the competing Wake up highlight after the first stroke.

## 1A · Group related tools

The palette, workshop categories, view controls and object tabs share a
surface. The active tool has an inset line. Keyboard focus can still outline
a different choice. Use the shared [studio styles](../../src/studio.css)
for 44 px minimum targets, 20 px icons, 10 px control and 14 px group radii,
and 4, 8 and 12 px gaps within tools, groups and panels. The
[theme colours](../../src/controls/themes.css) keep warnings amber and
alerts distinct from successful saves. Keep warning text and symbols in place.

## 1B · Lead with one action

On fresh solo paper the emphasis goes to Make 3D, then Bring to life in the
workshop. Placement remains one tap away. In a shared room the primary
action is placement. Guided steps, Apply changes and resumed work retain
their own next action. This preserves [FJ88](../../../../docs/decisions/fjordfall/fj88.md#fj88).
The first pass left Light dependent on fill and weight. A second comparison
without focus showed two flat buttons. Give the primary action a rounder
silhouette and a raised edge so selection, emphasis and focus differ.

| Original                                                                                                                                                                                    | After                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Paper with three solid actions](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/style/paper-before.jpg)  | [Paper with Make 3D emphasised](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/style/paper-after.jpg)               |
| [Two mint choices on phone](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/style/phone-before.jpg)       | [Single highlighted workshop action on phone](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/style/phone-after.jpg) |
| [Desktop with individual boxes](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/style/desktop-before.jpg) | [Grouped desktop tools](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/style/desktop-after.jpg)                     |
| [First Light pass without focus](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/style/light-flat.jpg)    | [Raised primary in Light without focus](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/quiet/style/light-raised.jpg)      |

The original dark screens include a keyboard focus ring on Play or Bring
to life. The final captures show the idle screen. The Light pair compares
idle states. These are intermediate style checks. The clipped object name,
multiple navigation rows and Fly copy offer still require the navigation
and creative experience slices.

## Evidence

- Run Start drawing → Try the trout → Make 3D on phone WebKit at 390 × 844
  and desktop Chromium at 1366 × 768. Compare Dark, Light and High contrast.
  Six of six initial pairs failed the distinct fill check. After the change
  all twelve local checks for visible buttons, focus and unfocused primary
  treatment passed. These checks use the built-in trout and temporary
  screenshot probes against production builds.
- Sixteen focused appearance, short-screen starter and workshop recovery
  runs passed. Eight drawing-table runs passed across the two engines at
  320 × 568, 390 × 844, 568 × 320 and 768 × 561. The production build passed
  with Vite's large chunk warning. No physical-device observations were made.
