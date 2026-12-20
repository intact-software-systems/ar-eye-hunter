import type { Route } from './routes.ts';

export const currentRoutes: readonly Route[] = [
    {
        area: 'Personal work',
        mode: 'Home',
        from: 'Library with a resident in the current world',
        action: 'Edit in Archipelago',
        to: 'Create with the chosen resident',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'For several matches, choose who to edit first. Edit a copy still opens a separate draft. See library/placement/placement-review.tsx and library-play.spec.ts.',
        exit: 'Apply changes updates that resident. Cancel keeps the original. Create restores the parked draft.'
    },
    {
        area: 'Arrival',
        mode: 'Create',
        from: 'Wake up preview',
        action: 'Choose how to play',
        to: 'Movement and destination choices',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Draft',
        note:
            'Replaces Play now. The movement button places a copy. Opening this step leaves the paper untouched. See drawing/wake/wake-arrival.tsx and wake-arrival.spec.ts.',
        exit: 'Change movement, Escape or browser Back returns to the preview. Back to drawing leaves it.',
        images: ['effortless/{size}-reply.png', 'effortless/{size}-choose.png']
    },
    {
        area: 'Personal work',
        mode: 'Home',
        from: 'Library card with a blocked copy',
        action: 'Back to placement',
        to: 'Unfinished Build preview',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Draft',
        note:
            'Even if Draw hid the pending placement, this opens Build in one action. See library/placement/use-copy.tsx and library-play.spec.ts.',
        exit: 'Cancel abandons the preview. Keep here commits it. The blocked copy was never placed.'
    },
    {
        area: 'Personal work',
        mode: 'Home',
        from: 'Library over an unfinished resident edit',
        action: 'Back to drawing',
        to: 'Create with Apply changes and Cancel',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Draft',
        note:
            'When an active edit is hidden under Draw or Build, return to the model. See world/studio/open-draft-copy.ts and library-play.spec.ts.',
        exit: 'Cancel leaves the resident unchanged.'
    },
    {
        area: 'Personal work',
        mode: 'Home',
        from: 'Saved drawing',
        action: 'Copies, gifts & files',
        to: 'Additional actions on this card',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Duplicate, gift and file actions share one disclosure. Opening it shares nothing. See library/collection/library-card.tsx and drawing-gift.spec.ts.',
        exit: 'Use the same button to fold the choices.'
    },
    {
        area: 'Playing',
        mode: 'Home',
        from: 'Home with live swimmer',
        action: 'Continue',
        to: 'Steering fish',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Rows 17–18. Dive and Rise return directly in the same session. See travel.md, controls/use-play-session.ts and home-button.spec.ts.',
        exit: 'Home keeps this live session available. Reopening the saved world separately starts on shore.'
    },
    {
        area: 'Playing',
        mode: 'Home',
        from: 'Home with live flight',
        action: 'Continue',
        to: 'Steering flyer',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Rows 21–23. Up and Down return without another Visit. See travel.md, controls/use-play-session.ts and home-button.spec.ts.',
        exit: 'Home returns to the live flight card.'
    },
    {
        area: 'Playing',
        mode: 'Home',
        from: 'Home with live drive',
        action: 'Continue',
        to: 'Steering vehicle',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Rows 24–26. Gas and Brake return without boarding again. See travel.md, controls/use-play-session.ts and home-button.spec.ts.',
        exit: 'Home returns to the live drive card.'
    },
    {
        area: 'Arrival',
        mode: 'Home',
        from: 'Home after reopening Mountain Workshop',
        action: 'Play from start · 2 placed',
        to: 'Workshop starting point',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'The recent card beside Continue Build starts the player at the original map coordinates. See recheck.md, home/project-cards.tsx and discovery-trails.spec.ts.',
        exit: 'Edit world returns to Build with the world unchanged.'
    },
    {
        area: 'Personal work',
        mode: 'Home',
        from: 'Home with live swimmer',
        action: 'My library',
        to: 'Library during Play',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Row 36. A uniquely linked trout now offers a visit from Play. See library.md, library/placement/placement-review.tsx and library-play.spec.ts.',
        exit: 'Visit in Archipelago reaches the resident. Close returns to Home.'
    },
    {
        area: 'Personal work',
        mode: 'Home',
        from: 'Library during Play',
        action: 'Visit in Archipelago',
        to: 'Beside fish',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Rows 36–37. Follow fish is available beside the original swimmer. See library.md, library/placement/placement-review.tsx and library-play.spec.ts.',
        exit: 'Edit world → Home → My library also offers Try a copy.',
        images: ['library/after-{size}-play.jpg', 'library/after-{size}-visit.jpg']
    },
    {
        area: 'Personal work',
        mode: 'Home',
        from: 'Library during Edit',
        action: 'Try a copy',
        to: 'Trial swimmer',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Row 40 replacement on the saved trout card. Restart identifies a temporary trial. See library.md, library/placement/use-copy.tsx and library-play.spec.ts.',
        exit: 'Back restores the library and the button that launched the trial.'
    },
    {
        area: 'Personal work',
        mode: 'Play',
        from: 'Trial swimmer',
        action: 'Back',
        to: 'Library during Edit',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Row 40 return. The trial leaves the original export unchanged. See library.md, library/placement/use-copy.tsx and library-play.spec.ts.',
        exit: 'Close → Continue returns to the editor.'
    },
    {
        area: 'Arrival',
        mode: 'Home',
        from: 'Living gallery over library',
        action: 'Browser Back',
        to: 'Library with gallery launcher focused',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Draft',
        note:
            'Rows 30–31 return. One Back after Keep as version and Living gallery stays on Home. See history.md, controls/actions/dialog-back.ts and home-panel-back.spec.ts.',
        exit: 'Browser Back closes My library next.'
    },
    {
        area: 'Arrival',
        mode: 'Home',
        from: 'Library with gallery launcher focused',
        action: 'Browser Back',
        to: 'Home with My library focused',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Draft',
        note:
            'The launcher regains focus without leaving the page. See history.md, controls/actions/dialog-back.ts and home-panel-back.spec.ts.',
        exit: 'Another Back reaches the previous document. This sequence excludes reload.'
    },
    {
        area: 'Placement',
        mode: 'World',
        from: 'Build after a failed Redo save',
        action: 'Retry',
        to: 'Build with placement saved',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Failed save',
        note:
            'Draw another stays disabled until Retry succeeds. The player remains in Build. See history.md, controls/actions/studio-header.tsx and draw-play-repeat.spec.ts.',
        exit: 'Draw another is now available.'
    },
    {
        area: 'Placement',
        mode: 'World',
        from: 'Build with placement saved',
        action: 'Draw another',
        to: 'Fresh paper',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'After the Redo write settles, the new sheet has zero painted cells and one object remains in the world. See history.md, controls/actions/studio-header.tsx and draw-play-repeat.spec.ts.',
        exit: 'Draw immediately. Draw mine focuses the paper. Ideas opens starters and tracing. See effortless.md.'
    },
    {
        area: 'Adventures',
        mode: 'Play',
        from: 'Rescue in a car at rest',
        action: 'Hold Gas',
        to: 'Moving rescue car',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Adventure',
        device: 'Phone',
        note:
            'Compact portrait and landscape. Holding the pedal produced a positive speed reading. See repeat.md, controls/actions/action-buttons.tsx and touch-layout.spec.ts.',
        exit: 'Release the pedal. Speed returns to zero.'
    },
    {
        area: 'Building',
        mode: 'Create',
        from: 'Trout with kit wing preview',
        action: 'Pair wings',
        to: 'Wing pair preview',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Draft',
        note:
            'The hint names the left and right picture edges. Front is an available single placement. See recheck.md, parts/assembly/combine.tsx and attachment-fit.spec.ts.',
        exit: 'Attach pair adds both. Front switches to a single wing before attachment.'
    },
    {
        area: 'Building',
        mode: 'Create',
        from: 'Wing pair preview',
        action: 'Front',
        to: 'Single wing on painted side',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Draft',
        note:
            'Front becomes selected, Fits disappears from that side and Pair wings is hidden. See recheck.md, parts/assembly/combine.tsx and attachment-fit.spec.ts.',
        exit: 'Cancel leaves the preview without attaching.'
    },
    {
        area: 'Arrival',
        mode: 'Home',
        from: 'Home',
        action: 'Play · Choose world or adventure',
        to: 'Choose world',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Empty',
        note:
            'Unknown sample 804 on tablet. The chooser starts on Adventures with Worlds and Design available. See coverage.md, home/world-chooser.tsx and world-favourites.spec.ts.',
        exit: 'Blank world opens fresh paper. Worlds → Home restores the opening screen.'
    },
    {
        area: 'Arrival',
        mode: 'Home',
        from: 'Choose world',
        action: 'Blank world',
        to: 'Paper',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Empty',
        note:
            'Unknown sample 255 on phone. The export names the empty world Blank world. See coverage.md, home/world-chooser.tsx and first-swim.spec.ts.',
        exit: 'Worlds → Home restores the chooser launcher.'
    },
    {
        area: 'Arrival',
        mode: 'Home',
        from: 'Design your world',
        action: 'Create world',
        to: 'Paper',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Empty',
        note:
            'Unknown sample 270 on phone. Choosing Snow on a blank landscape preserved the weather in the export. See coverage.md, terrain/world-designer.tsx and weather.spec.ts.',
        exit: 'Close the world panel, then Build → Play opens the world with Play menu available.'
    },
    {
        area: 'Arrival',
        mode: 'World',
        from: 'Local worlds after meeting Mouse',
        action: 'New world',
        to: 'Paper',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Empty',
        note:
            'Unknown sample 944 on phone. The export has a different world ID and no objects. See coverage.md, library/library-menu.tsx and friend-dance.spec.ts.',
        exit: 'After closing the export panel, Try the trout enables Make 3D.'
    },
    {
        area: 'Personal work',
        mode: 'World',
        from: 'Local worlds',
        action: 'Import world',
        to: 'Build with Sky',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Unknown sample 926 on phone. The imported flyer appears under My creations. See coverage.md, library/world-files.tsx and what-if.spec.ts.',
        exit: 'Keep both saves Sky and a swimming variation. Reload and export confirmed both.'
    },
    {
        area: 'System states',
        mode: 'Create',
        from: 'Saved drawings offline',
        action: 'Resume 1',
        to: 'Place Creation 1',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Preview',
        note:
            'Unknown sample 1619 on phone. Reopening a rotated preview shows Keep here and Cancel. See coverage.md, controls/actions/resume-paper.tsx and fresh-paper.spec.ts.',
        exit: 'Keep here retains one quarter turn. Draw another → Resume drawing → Resume 1 recovers the second sketch.'
    },
    {
        area: 'Playing',
        mode: 'Play',
        from: 'Invite Pip',
        action: 'Browser Back',
        to: 'Play in Little Fjord Village',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Samples 1408–1409 reached the invitation. Browser Back previously left it open. Reopening after dismissal showed no selected destination. See controls/encounters/invite-resident.tsx and little-village.spec.ts.',
        exit: 'Back and Escape also reach Quick build. Reopen Invite Pip to choose Meet at Café table.'
    },
    {
        area: 'Playing',
        mode: 'Play',
        from: 'Actions for a 48-letter creation',
        action: 'Browser Back',
        to: 'Play beside the vehicle',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Placed',
        note:
            'Samples 1323–1324 reached the menu. At 320 × 568 on both engines browser Back now restores Actions focus with Drive visible. See controls/actions/context-actions.tsx and context-actions.spec.ts.',
        exit: 'Close and Escape also dismiss. Reopen the menu and choose Drive to reach Exit.'
    },
    {
        area: 'Personal work',
        mode: 'Play',
        from: 'Trial swimmer from Home',
        action: 'Browser Back',
        to: 'Library with Try a copy focused',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Draft',
        note:
            'After Restart, the trial ends without keeping its changes. See history.md, controls/actions/dialog-back.ts and home-panel-back.spec.ts.',
        exit: 'Another Back restores the My library launcher on Home.'
    },
    {
        area: 'Personal work',
        mode: 'Home',
        from: 'Library with Try a copy focused',
        action: 'Browser Back',
        to: 'Home with My library focused',
        priority: 'Clear',
        evidence: 'Replay',
        work: 'Draft',
        note:
            'The original saved Blue trout was unchanged on reopening. See history.md, controls/actions/dialog-back.ts and home-panel-back.spec.ts.',
        exit: 'Back reaches the prior document. Continue instead reopens the draft.'
    }
];
