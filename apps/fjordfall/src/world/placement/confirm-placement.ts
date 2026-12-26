import { jsonEquals } from '@shared/repository/state-utils.ts';

import { placementWorld } from '../collection.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { createPlacementDraft } from '../release-creation.ts';
import type { StudioView } from '../studio-view.ts';
import { commitEdit } from '../studio/editor-history.ts';
import { select } from '../studio/selection-tools.ts';
import type { StudioSession } from '../studio/studio-session.ts';
import { requiredResidentSurface } from './resident-surface.ts';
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
        const issue = attachmentIssue(session.view, pending, attachment);
        if (issue) {
            session.message(issue);
            return;
        }
    }
    if (session.room || placement !== 'new') {
        return commitPlacement(session, 'confirm', attachment?.target);
    }
    if (!draft || draft.id !== pending.id || !draftSource || !jsonEquals(world.sketch, draftSource)) {
        session.message('The drawing changed. Open Draw and try Make 3D again.');
        return;
    }
    const current = () =>
        !session.disposed && !session.room && !session.view.busy && session.view.mode === 'Build' &&
        session.view.pending === pending && session.view.world === world && session.view.draft === draft;
    session.publish({ archiving: true });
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
        commitPlacement(session, 'confirm', attachment?.target);
    }
    finally {
        session.publish({ archiving: false });
    }
}

function attachmentIssue(view: StudioView, pending: WorldObject, attachment: Snap) {
    const aligned = snapPlacement(view.world, { pending, companions: view.companions }, attachment);
    if (typeof aligned === 'string') {
        return aligned;
    }
    if (
        Math.abs(aligned.x - pending.x) > 1e-8 || Math.abs(aligned.z - pending.z) > 1e-8 ||
        Math.abs(aligned.height - (pending.height ?? 0)) > 1e-8
    ) {
        return 'Preview the snap again before attaching.';
    }
}

export function place(session: StudioSession) {
    if (!session.archiving && !session.view.missingSurface && !session.view.invalid) {
        return commitPlacement(session, 'apply');
    }
}

function commitPlacement(session: StudioSession, action: 'confirm' | 'apply', target?: WorldObject) {
    const { pending, editing, draft, world, placement } = session.view;
    if (!pending) {
        return;
    }
    if (
        editing && placement === 'move' &&
        (pending.id !== editing.id || !jsonEquals(world.objects.find((item) => item.id === editing.id), editing))
    ) {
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
    if (
        !session.room && placement === 'move' &&
        (action === 'confirm' && !target && !view.companions?.length ||
            editing && requiredResidentSurface(editing, pending))
    ) {
        return saveResidentMove(session, view, next);
    }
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

async function saveResidentMove(session: StudioSession, view: StudioView, world: FjordWorld) {
    const issue = session.tabs.worldIssue(view, world);
    if (issue || view.status !== 'Saved' || session.tabs.submittedDraft) {
        session.message(issue || 'Finish saving the world before moving this creation.');
        return;
    }
    session.publish({ archiving: true, status: 'Saving', notice: '' });
    const status = await session.dependencies.library.save(world, () => {});
    if (session.disposed) {
        return;
    }
    if (status !== 'Saved') {
        const notice = status === 'Conflict'
            ? 'Changed in another tab. Reopen the world before moving this creation.'
            : 'Could not save the move. Your original is unchanged. Try Move here again.';
        session.publish({ archiving: false, status: 'Saved', notice }, 'transient');
        return;
    }
    session.tabs.record(view, world);
    session.publish({
        ...(view.editing ? session.tabs.finishCreation() : {}),
        archiving: false,
        status: 'Saved',
        world,
        worlds: [world, ...view.worlds.filter((item) => item.id !== world.id)],
        pending: undefined,
        selected: view.selected,
        tool: 'Orbit',
        arrival: view.pending
    });
    session.saveWorkspace();
}
