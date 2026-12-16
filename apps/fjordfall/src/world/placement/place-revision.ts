import { type WorldObject } from '../fjord-world.ts';
import { fitsRevisionPreview } from '../storage/workspace-size.ts';
import { computePlacementPreview } from '../studio-view.ts';
import type { StudioSession } from '../studio/studio-session.ts';
import { place } from './confirm-placement.ts';

export function placeRevision(session: StudioSession, item: WorldObject, placement: 'copy' | 'move') {
    if (session.room?.offline || session.view.busy || session.tabs.submittedDraft) {
        session.message('Wait for the connection before placing your changes.');
        return;
    }
    const preview = computePlacementPreview(session.view.world, placement, { pending: item });
    if (!preview.pending) {
        session.publish(preview);
        return;
    }
    const inPlace = placement === 'move' && !preview.invalid;
    const revision = { placement, selected: placement === 'move' ? item.id : '', pending: preview.pending };
    if (
        !session.room && !inPlace &&
        !fitsRevisionPreview(session.tabs.snapshot(session.view), session.view.world.id, revision)
    ) {
        session.message('The placement preview would exceed 4 MiB. Undo an edit or clear some face finishes.');
        return;
    }
    session.publish({
        ...session.tabs.open('Build', session.view),
        ...preview,
        ...revision,
        tool: 'Move',
        partTool: undefined
    }, inPlace ? 'transient' : 'save');
    if (inPlace) {
        place(session);
    }
}
