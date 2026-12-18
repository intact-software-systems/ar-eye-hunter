import { computeVolume } from '../../drawing/extrusion.ts';
import { createObject } from '../fjord-world.ts';
import { type StudioMode } from '../studio-view.ts';
import { validateWorld } from '../world-file.ts';
import { suggestOutline } from './outline-preview.ts';
import { previewRevision } from './revision-preview.ts';
import { select } from './selection-tools.ts';
import type { StudioSession } from './studio-session.ts';

export function mode(session: StudioSession, mode: StudioMode, released?: StudioSession['released']) {
    if (mode === 'Create' && session.tabs.submittedDraft) {
        reportSubmission(session);
        return;
    }
    if (mode === 'Create' && !session.view.draft) {
        create(session);
        return;
    }
    if (session.view.editing && session.view.pending && mode !== 'Build') {
        select(session, session.view.selected);
    }
    if (mode === 'Play') {
        const issues = validateWorld(session.view.world);
        if (issues.length) {
            session.message(issues[0]);
            return;
        }
    }
    if (session.room && (mode === 'Play' || session.view.mode === 'Play')) {
        session.room.setPlaying(mode === 'Play');
        return;
    }
    session.released = released;
    session.publish(session.tabs.open(mode, session.view));
}
export function create(session: StudioSession) {
    if (session.tabs.submittedDraft) {
        reportSubmission(session);
        return;
    }
    if (session.view.editing) {
        mode(session, 'Create');
        session.message('Finish editing this creation before making a new drawing 3D.');
        return;
    }
    const { world, draft } = session.view;
    if (!computeVolume(world.sketch).count) {
        session.message('Draw a shape before making it 3D.');
        return;
    }
    if (session.draftMatchesDrawing) {
        mode(session, 'Create');
        return;
    }
    if (draft) {
        session.publish({ revision: previewRevision(session.view, draft, world.sketch), notice: '' });
        return;
    }
    session.tabs.resetCreation();
    const item = createObject(world, session.nextId(), { x: 0, z: 7.6 });
    session.publish({
        ...session.tabs.open('Create', session.view),
        selected: item.id,
        draft: item,
        outline: session.room ? undefined : suggestOutline(item, world.sketch),
        draftSource: world.sketch
    });
}

function reportSubmission(session: StudioSession) {
    session.message(
        session.room?.edits.waitingForOwner
            ? 'Your draft is waiting for owner review.'
            : 'Waiting for the room to confirm the change.',
        'waiting'
    );
}
