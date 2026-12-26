import { jsonEquals } from '@shared/repository/state-utils.ts';

import { duplicateCreations } from '../collection.ts';
import { withPlacement } from '../history/build-workspace.ts';
import { placeRevision } from '../placement/place-revision.ts';
import { mode } from './creation-mode.ts';
import type { StudioSession } from './studio-session.ts';

export async function editCreation(session: StudioSession, source?: 'arrival') {
    const item = session.selection;
    if (!item || session.view.mode !== 'Build' || session.view.pending || session.tabs.submittedDraft) {
        return;
    }
    if (session.view.editing) {
        mode(session, 'Create');
        session.message('Finish the current edit first.');
        return;
    }
    const room = session.room;
    if (room) {
        if (session.requesting || room.edits.saving) {
            session.message('Wait for the current edit to finish.');
            return;
        }
        session.requesting = true;
        const granted = await room.leases.acquire(item).catch(() => false);
        session.requesting = false;
        if (session.room !== room || session.disposed) {
            return;
        }
        if (!granted) {
            session.message('Editing unavailable. Check permissions or try again shortly.');
            return;
        }
        if (
            session.view.mode !== 'Build' || session.view.pending || !session.selection ||
            !jsonEquals(session.selection, item)
        ) {
            room.leases.release();
            return;
        }
    }
    session.publish({
        ...session.tabs.editCreation(session.view, item),
        arrivalReturn: source === 'arrival' ? session.view.arrival : undefined
    });
}
export function cancelEdit(session: StudioSession) {
    const { editing, world, arrivalReturn } = session.view;
    if (!editing || session.tabs.submittedDraft) {
        return;
    }
    session.publish({
        ...session.tabs.open('Build', session.view),
        ...session.tabs.finishCreation(),
        arrival: arrivalReturn,
        arrivalFocus: arrivalReturn ? 'edit' : undefined,
        pending: undefined,
        selected: world.objects.some((item) => item.id === editing.id) ? editing.id : '',
        tool: 'Orbit',
        invalid: ''
    });
}
export function applyChanges(session: StudioSession) {
    const { editing, draft, world, mode } = session.view;
    if (!editing || !draft || mode !== 'Create') {
        return;
    }
    const current = world.objects.find((item) => item.id === editing.id);
    if (!current || !jsonEquals(current, editing)) {
        session.message('The original changed or was removed. Save as new or cancel this edit.');
        return;
    }
    if (session.room && !session.room.leases.token(editing.id)) {
        session.message('Editing access expired. Save as new or cancel this edit.');
        return;
    }
    placeRevision(session, withPlacement(draft, editing), 'move');
}
export function saveAsNew(session: StudioSession) {
    const { editing, draft, world, mode } = session.view;
    if (!editing || !draft || mode !== 'Create') {
        return;
    }
    const { group, ...source } = draft;
    const copy = duplicateCreations(world.id, [source], session.dependencies.nextId);
    if (!copy.right) {
        session.message(copy.left!);
        return;
    }
    placeRevision(session, copy.right.objects[0], 'copy');
}
