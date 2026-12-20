import { jsonEquals } from '@shared/repository/state-utils.ts';
import { placementWorld } from '../collection.ts';
import { type WorldObject } from '../fjord-world.ts';
import { createPlacementDraft } from '../release-creation.ts';
import { commitEdit } from '../studio/editor-history.ts';
import { select } from '../studio/selection-tools.ts';
import type { StudioSession } from '../studio/studio-session.ts';
import {
    attachCreations,
    snapPlacement,
    type Snap
} from './snap.ts';

export async function confirmPlacement(session: StudioSession, attachment?: Snap) {
    const { pending, placement, world, draft, invalid, draftSource } = session.view;
    if (!pending || invalid || session.view.missingSurface || session.archiving || session.view.busy) {
        return;
    }
    if (attachment) {
        const aligned = snapPlacement(world, { pending, companions: session.view.companions }, attachment);
        if (typeof aligned === 'string') {
            session.message(aligned);
            return;
        }
        if (
            Math.abs(aligned.x - pending.x) > 1e-8 || Math.abs(aligned.z - pending.z) > 1e-8 ||
            Math.abs(aligned.height - (pending.height ?? 0)) > 1e-8
        ) {
            session.message('Preview the snap again before attaching.');
            return;
        }
    }
    if (session.room || placement !== 'new') {
        commitPlacement(session, attachment?.target);
        return;
    }
    if (!draft || draft.id !== pending.id || !draftSource || !jsonEquals(world.sketch, draftSource)) {
        session.message('The drawing changed. Open Draw and try Make 3D again.');
        return;
    }
    const current = () =>
        !session.disposed && !session.room && !session.view.busy && session.view.mode === 'Build' &&
        session.view.pending === pending && session.view.world === world && session.view.draft === draft;
    session.archiving = true;
    session.publish({});
    try {
        const saved = await session.files.writeVersion(
            createPlacementDraft(draft, draftSource, session.nextId()),
            { current, sourceVersion: draft.libraryVersion }
        );
        if (!current()) {
            return;
        }
        if (!saved.right) {
            session.message(saved.left! + ' Your draft is still here. Try placing it again.');
            return;
        }
        session.publish({ pending: { ...pending, libraryVersion: saved.right.id } });
        commitPlacement(session, attachment?.target);
    }
    finally {
        session.archiving = false;
        session.publish({});
    }
}
export function place(session: StudioSession) {
    if (!session.archiving && !session.view.missingSurface) {
        commitPlacement(session);
    }
}
function commitPlacement(session: StudioSession, target?: WorldObject) {
    const { pending, editing, draft, world, placement } = session.view;
    if (!pending) {
        return;
    }
    if (editing && placement === 'move' && !world.objects.some((item) => jsonEquals(item, editing))) {
        session.message('The original changed. Return to Create to save as new.');
        return;
    }
    const token = editing && placement === 'move' ? session.room?.leases.token(editing.id) : undefined;
    if (editing && placement === 'move' && session.room && !token) {
        session.message('Editing access expired. Return to Create and save as new.');
        return;
    }
    const placed = placementWorld(world, placement, { pending, companions: session.view.companions });
    const next = target ? attachCreations(placed, pending, target) : placed;
    const view = target ? { ...session.view, pending: next.objects.find((o) => o.id === pending.id) } : session.view;
    if (!commitEdit(session, { world: next, token, view })) {
        return;
    }
    if (editing || draft?.id === pending.id) {
        if (session.room) {
            session.tabs.submittedDraft = view.pending;
        }
        else {
            session.publish(session.tabs.finishCreation());
        }
    }
    select(session, pending.id);
    if (!session.room) {
        session.publish({ arrival: session.selection }, 'transient');
    }
}
