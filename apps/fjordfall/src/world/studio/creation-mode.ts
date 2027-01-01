import { computeVolume } from '../../drawing/extrusion.ts';
import { firstShape } from '../../drawing/forms/first-shape.ts';
import {
    createObject,
    placeObject,
    type WorldObject
} from '../fjord-world.ts';
import { fitsDraftWorkspace } from '../storage/workspace-size.ts';
import type { StudioMode, StudioView } from '../studio-view.ts';
import {
    inspectWorld,
    validateWorld
} from '../world-file.ts';
import { suggestOutline, type OutlinePreview } from './outline-preview.ts';
import { previewRevision } from './revision-preview.ts';
import { select } from './selection-tools.ts';
import type { StudioSession } from './studio-session.ts';

interface PreparedCreation {
    readonly block: WorldObject;
    readonly model: WorldObject;
    readonly outline: OutlinePreview | undefined;
}

export function canSwitchMode(view: StudioView) {
    return !view.archiving || !view.pending;
}

export function mode(session: StudioSession, mode: StudioMode, released?: StudioSession['released']) {
    if (!canSwitchMode(session.view)) {
        return;
    }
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
    // Play keeps the last editing workspace. A first visit still needs to save the initial world.
    const transient = mode === 'Play' && session.view.worlds.length > 0;
    session.publish(session.tabs.open(mode, session.view), transient ? 'transient' : 'save');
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
    const { model, outline } = prepareCreation(session, session.nextId());
    session.publish({
        ...session.tabs.open('Create', session.view),
        selected: model.id,
        draft: model,
        outline,
        draftSource: world.sketch
    });
}

export function prepareCreation(session: StudioSession, id: string): PreparedCreation {
    const { world } = session.view;
    const block = createObject(world, id, { x: 0, z: 7.6 });
    const outline = session.room ? undefined : suggestOutline(block, world.sketch);
    if (!session.room && !outline) {
        const sketch = firstShape(world.sketch, block.sketch);
        if (sketch !== block.sketch) {
            const model: WorldObject = sketch.depth > block.sketch.depth
                ? { ...block, sketch, surface: 'Smooth' }
                : { ...block, sketch };
            const workspace = { ...session.tabs.snapshot(session.view), draftSource: world.sketch };
            if (
                inspectWorld(placeObject(world, model, 'new')).world && fitsDraftWorkspace(workspace, world.id, model)
            ) {
                return { block, model, outline };
            }
        }
    }
    return { block, model: block, outline };
}

function reportSubmission(session: StudioSession) {
    session.message(
        session.room?.edits.waitingForOwner
            ? 'Your draft is waiting for owner review.'
            : 'Waiting for the room to confirm the change.',
        'waiting'
    );
}
