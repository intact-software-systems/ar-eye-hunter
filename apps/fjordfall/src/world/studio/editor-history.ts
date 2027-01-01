import { playingShapeIssue } from '../../drawing/sculpt/shape-patch.ts';
import { swimSiteIssue } from '../../play/swimming/swim-issue.ts';
import { moveHome } from '../collection.ts';
import {
    replaceObject,
    type FjordWorld,
    type WorldObject
} from '../fjord-world.ts';
import { findSpot } from '../release/find-spot.ts';
import { editView, type StudioView } from '../studio-view.ts';
import { previewBlockRepair } from './revision-preview.ts';
import type { StudioSession } from './studio-session.ts';

interface WorldChange {
    readonly world: FjordWorld;
    readonly token: string | undefined;
    readonly view: StudioView;
}

interface NearbySwimHome {
    readonly issue: string;
    readonly nearby: WorldObject;
    readonly distance: number;
}

function accept(session: StudioSession, world: FjordWorld, token?: string) {
    session.room?.edits.edit(world, token);
    session.publish(editView(session.view, world));
    if (!session.room) {
        void session.files.save();
    }
}
export function commit(session: StudioSession, world: FjordWorld, token?: string) {
    return !session.archiving && commitEdit(session, { world, token, view: session.view });
}
export function commitEdit(session: StudioSession, change: WorldChange) {
    if (session.tabs.submittedDraft) {
        session.message('Wait for the room to confirm your draft before making another change.');
        return false;
    }
    if (session.room?.offline || session.view.busy || session.view.mode === 'Play') {
        return false;
    }
    return recordChange(session, change);
}

export function shapeInPlay(session: StudioSession, before: WorldObject, after: WorldObject) {
    const view = session.view;
    if (
        session.archiving || session.room || view.mode !== 'Play' || view.testing || view.busy || view.world.game ||
        view.status !== 'Saved' || !view.world.objects.includes(before) || after.id !== before.id
    ) {
        return 'Wait for saving or reopen Shape.';
    }
    const issue = playingShapeIssue(before, after);
    if (issue) {
        return issue;
    }
    if (previewBlockRepair(view, before, after)) {
        return 'Keep the face and fin attached or use Edit creation.';
    }
    const world = replaceObject(view.world, after);
    return recordChange(session, { world, view, token: undefined }) ? '' : session.view.notice;
}

export function renameShoreFriend(session: StudioSession, item: WorldObject, name: string) {
    const view = session.view;
    if (
        session.archiving || session.room || view.mode !== 'Play' || view.testing || view.busy ||
        view.status !== 'Saved' || !view.world.objects.includes(item)
    ) {
        return false;
    }
    const world = replaceObject(view.world, { ...item, name });
    return recordChange(session, { world, view, token: undefined });
}

function recordChange(session: StudioSession, { world, token, view }: WorldChange) {
    const issue = session.tabs.worldIssue(view, world);
    if (issue) {
        session.message(issue);
        return false;
    }
    session.tabs.record(session.view, world);
    accept(session, world, token);
    return true;
}
export function history(session: StudioSession, redo: boolean) {
    const { mode } = session.view;
    if (session.tabs.submittedDraft || mode === 'Play') {
        return;
    }
    if (mode !== 'Create' && (session.archiving || session.room?.offline)) {
        return;
    }
    // Until an edit is confirmed, another player can still change what a step beyond it would restore.
    if (mode !== 'Create' && session.room?.edits.saving && !session.room.edits.hasUnsent(mode)) {
        session.message('Wait for the room to save your edit, then try Undo or Redo again.');
        return;
    }
    const previous = session.tabs.step(session.view, redo);
    if (!previous) {
        return;
    }
    if (!previous.world) {
        session.publish(previous);
        return;
    }
    const arrival = session.arrival;
    accept(session, previous.world);
    if (redo || !arrival || session.view.notice) {
        session.publish({ tool: 'Orbit' });
        return;
    }
    const restored = previous.world.objects.find((item) => item.id === arrival.id);
    session.publish({ tool: 'Orbit', notice: arrivalUndo(arrival, restored), noticeKind: 'success' });
}

function arrivalUndo(arrival: WorldObject, restored: WorldObject | undefined) {
    if (!restored) {
        return 'Placement undone · Back in Build';
    }
    if (restored.x !== arrival.x || restored.z !== arrival.z || (restored.height ?? 0) !== (arrival.height ?? 0)) {
        return 'Move undone · Back in Build';
    }
    return 'Edit undone · Back in Build';
}

export function homeInPlay(
    session: StudioSession,
    before: WorldObject,
    kept: WorldObject | undefined
): string | NearbySwimHome {
    const view = session.view;
    if (
        session.archiving || session.room || view.mode !== 'Play' || view.testing || view.busy || view.world.game ||
        view.status !== 'Saved' || !view.world.objects.includes(before)
    ) {
        return 'Wait for saving or return to the creation.';
    }
    if (kept) {
        if (kept.id !== before.id) {
            return 'Return to the creation.';
        }
        const world = moveHome(view.world, before, kept);
        if (typeof world === 'string') {
            return world;
        }
        if (before.swim && !before.group && kept.swim) {
            const issue = swimSiteIssue(kept, world, 'Home only');
            if (issue) {
                return resolveNearbySwimHome(session, kept, issue);
            }
        }
        if (!recordChange(session, { world, view, token: undefined })) {
            return session.view.notice || 'Choose a clear spot.';
        }
    }
    session.released = before.swim ? { visit: before.id, action: 'Become' } : before.id;
    return '';
}

function resolveNearbySwimHome(session: StudioSession, kept: WorldObject, issue: string): string | NearbySwimHome {
    const { view } = session;
    const radius = 8;
    const spot = findSpot(view.world, { pending: kept, radius }, 'Water');
    if (typeof spot === 'string') {
        return issue;
    }
    const nearby = { ...kept, x: spot.x, z: spot.z };
    const distance = Math.hypot(nearby.x - kept.x, nearby.z - kept.z);
    // The search snaps to half cells. Check the actual distance and the full saved route.
    if (distance > radius || session.tabs.worldIssue(view, replaceObject(view.world, nearby))) {
        return issue;
    }
    return { issue, nearby, distance };
}
