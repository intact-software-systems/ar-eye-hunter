import { jsonEquals } from '@shared/repository/state-utils.ts';

import {
    collectionPlacement,
    moveSource,
    transformCollection
} from '../collection.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { placementSizes } from '../placement/placement-sizes.ts';
import { requiredResidentSurface } from '../placement/resident-surface.ts';
import { findSpot } from '../release/find-spot.ts';
import {
    computePlacementPreview,
    type StudioMode,
    type StudioView
} from '../studio-view.ts';
import type { WorkspaceTabs } from './workspace-tabs.ts';

export function withPlacement(item: WorldObject, source: WorldObject): WorldObject {
    const { height, scale, ...rest } = item;
    return transformCollection({ pending: item }, {
        ...rest,
        x: source.x,
        z: source.z,
        turns: source.turns,
        ...(source.scale === undefined ? {} : { scale: source.scale }),
        ...(source.height === undefined ? {} : { height: source.height })
    }).pending;
}

export function beginCollection(
    tabs: WorkspaceTabs,
    view: StudioView,
    items: readonly WorldObject[]
): Partial<StudioView> {
    if (view.mode !== 'Build' && tabs.build.pending) {
        return { notice: 'Finish or cancel the placement in Build first.' };
    }
    if (view.editing) {
        return { notice: 'Finish editing in Create before starting another placement.' };
    }
    const ids = new Set(items.map((item) => item.id));
    if (!ids.size || ids.size !== items.length || (view.draft && ids.has(view.draft.id))) {
        return { notice: 'Choose a collection with unique creation IDs.' };
    }
    const proposal = items.length === 1 ? { pending: items[0] } : collectionPlacement(items);
    const preview = computePlacementPreview(view.world, 'copy', { ...proposal, shared: tabs.shared });
    if (!preview.pending) {
        return preview;
    }
    return { ...open(tabs, 'Build', view), placement: 'copy', tool: 'Move', ...preview };
}

export function beginPlacement(tabs: WorkspaceTabs, view: StudioView): Partial<StudioView> {
    const { world, draft, draftSource } = view;
    if (!draft || !jsonEquals(world.sketch, draftSource)) {
        return { notice: 'The drawing changed. Open Draw and try Make 3D again.' };
    }
    const build = open(tabs, 'Build', view);
    if (build.pending?.id === draft.id) {
        return build;
    }

    let item = draft;
    const needsWater = requiredResidentSurface(undefined, draft) === 'Water';
    if (!tabs.shared && needsWater) {
        const water = findSpot(world, { pending: draft }, 'Water');
        if (typeof water !== 'string') {
            item = withPlacement(draft, water);
        }
    }
    let preview = computePlacementPreview(world, 'new', { pending: item, shared: tabs.shared });
    if (preview.invalid && !tabs.shared && !world.game && !item.height && !item.swim) {
        preview = suggestNearbyPlacement(world, item, needsWater) ?? preview;
    }
    if (!preview.pending) {
        return { notice: preview.notice ?? 'Cannot place this creation.' };
    }
    return { ...build, placement: 'new', tool: 'Move', ...preview };
}

function suggestNearbyPlacement(world: FjordWorld, item: WorldObject, needsWater: boolean) {
    const flies = item.abilities?.enabled.includes('Fly');
    if (needsWater && !flies) {
        return;
    }
    const surfaces = flies ? ['Air'] as const : ['Land', 'Road'] as const;
    const smaller = placementSizes.filter((size) => size < (item.scale ?? 1)).reverse();
    for (const scale of [item.scale, ...smaller]) {
        const pending = { ...item, scale };
        for (const surface of surfaces) {
            const spot = findSpot(world, { pending, preferredSpacing: 5, radius: 8 }, surface);
            if (typeof spot === 'string') {
                continue;
            }
            const preview = computePlacementPreview(world, 'new', { pending: withPlacement(item, spot) });
            if (preview.invalid === '') {
                return preview;
            }
        }
    }
}

export function open(tabs: WorkspaceTabs, mode: StudioMode, view: StudioView): Partial<StudioView> {
    const base: Partial<StudioView> = {
        mode,
        selected: '',
        ink: tabs.drawInk,
        tool: 'Orbit',
        pending: undefined,
        terrainTool: undefined,
        partTool: undefined,
        invalid: '',
        notice: ''
    };
    if (mode === 'Create') {
        return { ...base, ...tabs.create, selected: view.draft?.id ?? '' };
    }
    if (mode !== 'Build') {
        return base;
    }
    const { world, draft } = view;
    const { selected, pending, placement } = tabs.build;
    const active = world.objects.find((item) => item.id === selected);
    const build = { ...base, ...tabs.build, selected: active?.id ?? '' };
    if (!pending || !placement) {
        return build;
    }
    if (
        (placement === 'move' && (!active || !jsonEquals(moveSource(world, pending), tabs.moveSource))) ||
        (placement === 'new' && (draft?.id !== pending.id || !jsonEquals(world.sketch, view.draftSource)))
    ) {
        return {
            ...build,
            pending: undefined,
            companions: undefined,
            tool: 'Orbit',
            notice: 'The source changed. Start placement again.'
        };
    }
    const item = draft?.id === pending.id
        ? withPlacement(draft, pending)
        : pending;
    const preview = computePlacementPreview(world, placement, {
        pending: item,
        companions: tabs.build.companions,
        shared: tabs.shared
    });
    return {
        ...build,
        pending: undefined,
        companions: undefined,
        ...preview,
        tool: preview.pending ? 'Move' : 'Orbit'
    };
}
