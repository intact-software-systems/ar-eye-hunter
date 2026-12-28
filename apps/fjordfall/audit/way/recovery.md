# The fish is there, but I cannot edit it

[Find Your Way](README.md) · [Original offline journey](../../../../tests/playwright/fjordfall/visit-creation.spec.ts) · [Save and retry tests](../../../../packages/tests/fjordfall/world/release-creation.test.ts)

## From a timing failure to a reproducible cause

On the untouched build, Step ashore → close tab → open offline → Continue sometimes showed one object in Build without selecting it. Edit creation and Visit creation disappeared. The observed tablet sweep caught this once. Replaying the original test without observation hooks in Chromium with Metal at 820 × 1180 reproduced it once in nine attempts. This showed a lost selection. The object itself was still there.

The release saves the world and the editing context separately. For a destination without an existing workspace, the app could enter Play before the write containing the selection completed. Holding that write reproduced early entry. Refusing it reproduced an apparent success. We now initialise a missing workspace from the destination, preserve any existing one, and wait for the selection to be durable. A failed workspace save leaves the already placed fish in Build for retry.

Review then found two workspace revisions for a single placement. Refusing only the second write showed a false failure even though the first had saved the correct selection. Entering Play keeps the last editing workspace, so it can reuse that saved revision. Initial world creation still has to save. Regression tests check both the revision and refusal paths. The same nine offline repetitions passed after the correction.

## What a player can recover

A separate WebKit phone probe refused one workspace write on Swim now in a disposable browser session. This sequence records the first fix before the redundant write was removed.

| Action           | Result                                                                                                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Swim now         | [Build reports the workspace failure](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recovery/Retry-Swim%20now.jpg).                                               |
| Home             | [Retry replaces the two recent cards while Continue stays visible](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recovery/Retry-Home%20screen.jpg).               |
| Retry draft save | [Home offers the project again](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recovery/Retry-Retry%20draft%20save.jpg).                                           |
| Reload offline   | [Continue is available](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recovery/Retry-Reload.jpg).                                                                 |
| Continue         | [The selected fish has a Visit action](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recovery/Retry-Continue.jpg).                                                |
| Visit creation   | [Follow fish and Become fish are available](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recovery/Retry-Visit%20creation.jpg).                                   |
| Edit world       | [The original is still present](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/way/recovery/Retry-Edit%20world.jpg). The exported world contained exactly one swimmer. |

This fixes a missing selection. It does not establish physical storage durability if the operating system kills the browser during a write.
