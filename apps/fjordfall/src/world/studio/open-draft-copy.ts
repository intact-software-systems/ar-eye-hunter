import { Either } from '@shared/resilience/Either.ts';

import { isVersion, type LibraryVersion } from '../../library/library-version.ts';
import { copyWorld } from '../../library/placement/copy-world.ts';
import { isWorkingDraft, type WorkingDraft } from '../../library/working-drafts.ts';
import { toDrawing } from '../../materials/face-paint.ts';
import { createTestCourse } from '../../play/create-test-course.ts';
import { swimClearance } from '../../play/swimming/swimming-space.ts';
import { lagoonSites } from '../../terrain/lagoon-sites.ts';
import { swimStarter } from '../../terrain/starter-terrain.ts';
import { transformCollection } from '../collection.ts';
import { placeObject, type FjordWorld } from '../fjord-world.ts';
import { inspectWorld } from '../world-file.ts';
import { commit } from './editor-history.ts';
import type { StudioSession } from './studio-session.ts';

export function resolveUnfinishedWork(session: StudioSession) {
    const { view, tabs } = session;
    if (tabs.snapshot(view).pending) {
        return 'Build';
    }
    if (view.draft && (view.editing || view.mode !== 'Draw')) {
        return 'Create';
    }
    const { sketch } = view.world;
    if (view.draft || sketch.layers || sketch.grid.some(Boolean) || Object.keys(sketch.overrides).length) {
        return 'Draw';
    }
}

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
        session.room || view.busy || view.status !== 'Saved' || view.mode === 'Play' || resolveUnfinishedWork(session)
    ) {
        return 'Finish your current drawing or placement first, or open a new world.';
    }
    const result = copyLibraryItem(session, entry, links);
    if (!result.right) {
        return result.left!;
    }
    const item = entry.kind === 'Autosave'
        ? result.right.objects[0]
        : { ...result.right.objects[0], libraryVersion: entry.id };
    const sketch = entry.kind !== 'Creation' && entry.world.sketch.grid.some(Boolean)
        ? entry.world.sketch
        : toDrawing(item.sketch);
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

export function playLibraryCopy(
    session: StudioSession,
    entry: LibraryVersion | WorkingDraft,
    links: ReadonlyMap<string, string>
) {
    const { mode, busy, status, pending, draftNotice, draftSaving, world } = session.view;
    if (session.room || busy || status !== 'Saved' || mode === 'Play' || pending || draftNotice || draftSaving) {
        return 'Finish saving or placing in a private world first.';
    }
    const copy = copyLibraryItem(session, entry, links);
    if (!copy.right) {
        return copy.left!;
    }
    const [item] = copy.right.objects;
    const course = item.swim ? swimmingCourse(copy.right) : createTestCourse(world, item);
    if (!course) {
        return 'Choose a world with deeper water for this swimmer.';
    }
    const check = inspectWorld(course);
    if (!check.world) {
        return check.issues[0];
    }
    const { target, multi, outline, revision, terrainTool, dragBrush, notice } = session.view;
    session.publish({
        mode: 'Play',
        notice: '',
        testing: {
            kind: 'object',
            label: 'creation',
            source: item.id,
            world: course,
            libraryReturn: { mode, target, multi, outline, revision, terrainTool, dragBrush, notice }
        }
    }, 'transient');
    return '';
}

function swimmingCourse(copy: FjordWorld) {
    const [pending] = copy.objects;
    const terrain = swimStarter('Sky Islands');
    const [site] = lagoonSites(terrain, swimClearance(pending));
    if (site) {
        const fish = transformCollection({ pending }, { ...pending, ...site.water });
        return { ...copy, terrain, objects: [fish.pending] };
    }
}

function copyLibraryItem(
    session: StudioSession,
    entry: LibraryVersion | WorkingDraft,
    links: ReadonlyMap<string, string>
): Either<string, FjordWorld> {
    const valid = entry.kind === 'Autosave'
        ? isWorkingDraft(entry)
        : (entry.kind === 'Creation' || entry.kind === 'Draft') && isVersion(entry);
    if (!valid) {
        return Either.ofLeft('Choose a valid draft or creation.');
    }
    return copyWorld(entry.world, links, session.dependencies.nextId);
}
