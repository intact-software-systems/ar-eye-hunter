# My Extraordinary Self

## Make it fit · 3A–B

From Home choose **My explorer → Wear**. Choose a drawing, choose Hair,
Horns, Tail, Fins or Jacket and tap **Try on**. Turn to check side and
back. Use Drawing fit to keep the full outline or reduce its size. Wear a
matching pair of boots. Keep the whole design together, or cancel. Undo
outfit restores the previous explorer while the fitting room stays open.

[A boot worn as a small tail and a crest](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/story/tail.png)

The original save check rejected the new fitted outfit. The phone test
also stopped at the missing Jacket choice. After adding the mounts,
91 focused unit checks and both phone WebKit journeys passed, including
offline recovery of the old boots and one-step outfit undo. Wearables
remain small copies of the front paint. Size changes keep the aspect
ratio and holes. Existing clothes default to full size.

## Wear what I can do · 3C–D

Open **Play menu → Become a drawing** and select the source. **Borrow a
feature** previews its paint on a tail, fins or wings. Keep the feature
for your regular look. Switching to the full drawing and back preserves
that choice. Remove it at Home. The companion and its lessons stay intact.

[My explorer flying on a pair of drawn boots](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/story/wings.png)

**Fly with wings** starts a solo flight from Play menu when wearing wings.
Steer and rise using the existing flight controls. **Land at start**
returns to the launch walker. The flight uses the free-flight view and
a trailing camera, so it cannot move inventory, skip a puzzle or strand
the explorer above water. It never grants flight in a room or game.
Free flight stays available separately for scenery shots.

The first WebKit run stopped at the missing borrowing action. Three
journeys then passed, including becoming the entire boot, fitting the
outfit, flying above the windmill and returning to walking controls.

## Express myself · 3E–F

Set a stride in My explorer. **Wardrobe** pairs a gesture with a companion
response. Keep the explorer and choose **My greeting** in Play menu. A
visitor responds if present. Saved looks include the pair and all clothes.
The device stores up to eight named copies, independently of current wear.
**Save look**, **Rename**, **Replace** and **Delete look** act immediately.
**Keep explorer** applies the current preview. Rooms show the standard
avatar to others and keep your private wardrobe on this device.

[Choosing a personal greeting and a saved outfit](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/story/wardrobe.png)

The first browser test stopped at the missing Wardrobe button. In the
combined run a 568 × 320 menu overflowed by 38 px. Compact rows and 44 px
controls fixed the layout. The gesture test now measures only visible
controls, excluding buttons in a closed nested photo dialog. All six
phone WebKit journeys then passed including offline recall, rename,
deletion, gesture and fitting. Review prompted a seventh test. A failed
storage read leaves writes disabled to protect the collection, with
**Back to looks** and **Done** still usable. That journey passed too.
The app typecheck passed. Real phone testing remains open.
