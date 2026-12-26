import {
    collectionPlacement,
    duplicateCreations,
    moveSource,
    transformCollection
} from '../collection.ts';
import type {
    GroundPoint,
    PlacementKind,
    WorldObject
} from '../fjord-world.ts';
import { withPlacement } from '../history/build-workspace.ts';
import { findSpot } from '../release/find-spot.ts';
import { computePlacementPreview } from '../studio-view.ts';
import { create, mode } from '../studio/creation-mode.ts';
import { select } from '../studio/selection-tools.ts';
import type { StudioSession } from '../studio/studio-session.ts';
import { preview } from './preview.ts';

export function beginCopy(session: StudioSession, item: WorldObject) {
    beginCollection(session, [item]);
}

export function beginCollection(session: StudioSession, items: readonly WorldObject[]) {
    session.publish(session.tabs.beginCollection(session.view, items));
}

export function beginPlacement(
    session: StudioSession,
    kind: PlacementKind,
    source?: 'arrival' | { readonly surface: 'Water'; readonly gridSnap: boolean; }
) {
    if (session.view.editing) {
        session.message('Finish editing in Create before starting another placement.');
        return;
    }
    if (kind === 'new') {
        if (session.view.mode !== 'Create') {
            create(session);
        }
        if (session.view.mode === 'Create') {
            session.publish(session.tabs.beginPlacement(session.view));
        }
        return;
    }
    const item = session.selection;
    if (!item || session.view.mode !== 'Build') {
        return;
    }
    const { world } = session.view;
    const members = moveSource(world, item);
    if (kind === 'copy') {
        const copy = duplicateCreations(world.id, members, session.dependencies.nextId);
        if (!copy.right) {
            session.message(copy.left!);
        }
        else if (item.group) {
            beginCollection(session, copy.right.objects);
        }
        else {
            const clone = { ...copy.right.objects[0], name: item.name.slice(0, 42) + ' copy' };
            beginCopy(session, withPlacement(clone, { ...clone, x: item.x + 2 }));
        }
        return;
    }
    const search = source === 'arrival' ? undefined : source;
    const spot = search && !item.group && !session.room && !world.game
        ? findSpot(world, { pending: item, gridSnap: search.gridSnap }, search.surface)
        : undefined;
    const proposal = item.group
        ? collectionPlacement(members)
        : spot && typeof spot !== 'string'
        ? transformCollection({ pending: item }, spot)
        : { pending: item };
    const preview = computePlacementPreview(world, kind, { ...proposal, shared: !!session.room });
    session.publish({
        selected: proposal.pending.id,
        arrivalReturn: source === 'arrival' && preview.pending ? session.view.arrival : undefined,
        placement: kind,
        tool: 'Move',
        ...preview,
        ...(typeof spot === 'string' ? { missingSurface: search?.surface, invalid: spot } : {})
    });
}

export function cancelPlacement(session: StudioSession) {
    if (session.archiving && session.view.placement === 'move') {
        return;
    }
    const { draft, pending, selected, arrivalReturn } = session.view;
    select(session, selected);
    if (arrivalReturn && pending && arrivalReturn === session.selection) {
        session.publish({ arrival: arrivalReturn, arrivalFocus: 'move' }, 'transient');
    }
    if (session.view.editing || (draft && draft.id === pending?.id)) {
        mode(session, 'Create');
    }
}

export function placeAt(session: StudioSession, point: GroundPoint) {
    if (session.view.pending) {
        const manual = !session.room && !session.view.companions?.length;
        preview(session, { ...session.view.pending, ...point }, manual ? { missingSurface: undefined } : undefined);
    }
}
