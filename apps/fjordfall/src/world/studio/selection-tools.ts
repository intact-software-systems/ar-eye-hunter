import { createTestCourse, swimmingCourse } from '../../play/create-test-course.ts';
import { groupCreations, ungroupCreations } from '../build/group-creations.ts';
import {
    placeObject,
    replaceObject,
    type WorldObject
} from '../fjord-world.ts';
import type { StudioView } from '../studio-view.ts';
import { inspectWorld, validateWorld } from '../world-file.ts';
import { update } from './edit-blocks.ts';
import { commit } from './editor-history.ts';
import type { StudioSession } from './studio-session.ts';

export function pickTarget(
    session: StudioSession,
    action?: NonNullable<StudioView['target']>['action'],
    candidate = action?.target ?? ''
) {
    session.publish({ target: action ? { action, candidate } : undefined });
}
export function select(session: StudioSession, selected: string) {
    if (session.view.mode === 'Create') {
        return;
    }
    session.publish({ selected, pending: undefined, tool: 'Orbit', notice: '', invalid: '' });
}
export function multi(session: StudioSession, ids?: readonly string[]) {
    session.publish({ multi: ids });
}
export function group(session: StudioSession, ids: readonly string[], anchor: string) {
    const result = groupCreations(session.view, ids, anchor);
    if (!result.world) {
        session.message(result.issue);
        return false;
    }
    if (!commit(session, result.world)) {
        return false;
    }
    select(session, anchor);
    return true;
}
export function ungroup(session: StudioSession) {
    const anchor = session.selection?.group;
    const { world, mode, pending } = session.view;
    if (!anchor || mode !== 'Build' || pending) {
        return false;
    }
    return commit(session, ungroupCreations(world, anchor));
}
export function tryObject(session: StudioSession, item: WorldObject, label: string) {
    if (label === 'machine') {
        const { mode, world, pending, busy } = session.view;
        if (!session.room && mode === 'Build' && !world.game && !pending && !busy && world.objects.includes(item)) {
            session.publish({ mode: 'Play', testing: { kind: 'object', world, label, source: item.id }, notice: '' });
        }
        return;
    }
    if (session.view.mode === 'Create' && session.view.draft?.id === item.id) {
        const check = inspectWorld(placeObject(session.view.world, item, session.view.editing ? 'move' : 'new'));
        if (!check.world) {
            session.message(check.issues[0]);
            return;
        }
        const world = label === 'creation' && item.swim
            ? swimmingCourse(check.world, item, 'Resident')
            : createTestCourse(session.view.world, item);
        if (!world) {
            session.message('Choose a world with deeper water for this swimmer.');
            return;
        }
        session.publish({
            mode: 'Play',
            testing: { kind: 'object', world, label, source: item.id, candidate: item },
            notice: ''
        });
        return;
    }
    if (session.view.mode !== 'Build' || item.id !== session.selection?.id || session.view.pending) {
        return;
    }
    const world = replaceObject(session.view.world, item);
    const [issue] = validateWorld(world);
    if (issue) {
        session.message(issue);
        return;
    }
    session.publish({ mode: 'Play', testing: { kind: 'object', world, label, source: item.id }, notice: '' });
}

export function testGame(session: StudioSession, world = session.view.world) {
    const { mode, pending, busy } = session.view;
    if (world.id !== session.view.world.id || session.room || mode !== 'Build' || pending || busy || !world.game) {
        return;
    }
    const [issue] = validateWorld(world);
    if (issue) {
        session.message(issue);
        return;
    }
    session.publish({ mode: 'Play', testing: { kind: 'game', world }, notice: '' });
}

export function finishTest(session: StudioSession, keep: boolean) {
    const testing = session.view.testing;
    if (!testing) {
        return;
    }
    if (testing.libraryReturn) {
        session.publish({ ...testing.libraryReturn, testing: undefined }, 'transient');
        return;
    }
    if (testing.candidate) {
        session.publish({ mode: 'Create', testing: undefined });
        if (keep && testing.candidate !== session.view.draft) {
            update(session, testing.candidate);
        }
        return;
    }
    session.publish({ mode: 'Build', testing: undefined });
    if (keep && testing.kind === 'object' && testing.label !== 'machine') {
        commit(session, testing.world);
    }
}
