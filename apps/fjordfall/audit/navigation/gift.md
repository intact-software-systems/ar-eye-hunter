# A gift from My library

[The navigation audit](routes.md) found that a local file handoff was hidden in Play together. The first browser test found the working draft but no gift action on its card.

Open **My library**, choose a drawing, then **Make a gift**. The selected drawing goes directly to the preview. A working draft, a saved draft and a saved creation each have one drawing to offer. Choosing a past version uses that version. Whole worlds, games and collections do not get this shortcut. The existing **Play together → Make a gift** chooser remains available.

[One editable trout with Cancel and Download gift visible in a short landscape viewport](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/navigation/library-gift.png)

Both routes use the same [drawing copy rules](../../src/library/drawing-gift.ts), world validation and preview. Only **Download gift** writes a file. A friend can import it through Worlds → Import. Cancel and Done return focus to the chosen card. The file excludes the private name and version history. No network connection, account or live room is required.

The [offline browser tests](../../../../tests/playwright/fjordfall/drawing-gift.spec.ts) passed on touch WebKit. They covered cancelling from an autosave, downloading from the saved version at 480 × 320, and the original chooser with a separate recipient editing their copy. All four [gift format tests](../../../../packages/tests/fjordfall/library/drawing-gift.test.ts) passed.
