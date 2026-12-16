import { isVersion, type LibraryVersion } from '../../library/library-version.ts';
import { copyWorld } from '../../library/placement/copy-world.ts';
import { isWorkingDraft, type WorkingDraft } from '../../library/working-drafts.ts';
import { toDrawing } from '../../materials/face-paint.ts';
import { placeObject } from '../fjord-world.ts';
import { inspectWorld } from '../world-file.ts';
import { commit } from './editor-history.ts';
import type { StudioSession } from './studio-session.ts';

export function openDraftCopy(
    session: StudioSession,
    entry: LibraryVersion | WorkingDraft,
    links: ReadonlyMap<string, string>
) {
    const view = session.view;
    if (view.draftNotice) {
        return 'Check the workspace warning first, or open a new world.';
    }
    if (
        session.room || view.busy || view.status !== 'Saved' || view.mode === 'Play' || view.draft ||
        session.tabs.snapshot(view).pending ||
        view.world.sketch.layers || view.world.sketch.grid.some(Boolean) ||
        Object.keys(view.world.sketch.overrides).length
    ) {
        return 'Finish your current drawing or placement first, or open a new world.';
    }
    if (entry.kind === 'Autosave' ? !isWorkingDraft(entry) : entry.kind !== 'Draft' || !isVersion(entry)) {
        return 'Choose a valid draft.';
    }
    const result = copyWorld(entry.world, links, session.dependencies.nextId);
    if (!result.right) {
        return result.left!;
    }
    const item = entry.kind === 'Autosave'
        ? result.right.objects[0]
        : { ...result.right.objects[0], libraryVersion: entry.id };
    const sketch = entry.world.sketch.grid.some(Boolean) ? entry.world.sketch : toDrawing(item.sketch);
    const world = { ...view.world, sketch };
    const check = inspectWorld(placeObject(world, item, 'new'));
    if (!check.world) {
        return check.issues[0];
    }
    if (!commit(session, world)) {
        return session.view.notice || 'Cannot open this drawing.';
    }
    session.tabs.resetCreation();
    session.publish({
        ...session.tabs.open('Create', session.view),
        selected: item.id,
        draft: item,
        draftSource: sketch
    });
    return '';
}
