import { jsonEquals } from '@shared/repository/state-utils.ts';

import { activeGait } from '../../abilities/travel/travel-design.ts';
import type { Placement } from '../collection.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { computeFootprint } from '../geometry/footprint.ts';
import { createSiteCheck } from '../release/site-clearance.ts';

export interface PlacementProposal extends Placement {
    readonly shared?: boolean;
}

export function requiredResidentSurface(original: WorldObject | undefined, item: WorldObject) {
    if (item.swim && !original?.swim) {
        return 'Water';
    }
    const enabled = item.abilities?.enabled ?? [];
    const floats = enabled.includes('Float');
    const drives = enabled.includes('Drive');
    if (floats === drives || (enabled.includes('Fly') && (item.height ?? 0) > 0)) {
        return;
    }
    const before = original?.abilities?.enabled ?? [];
    const lostFlight = before.includes('Fly') && !enabled.includes('Fly');
    const changedDrive = before.includes('Drive') !== drives;
    const changedFloat = before.includes('Float') !== floats;
    if (
        original && !lostFlight && !changedDrive && !changedFloat && activeGait(original) === activeGait(item) &&
        (original.height ?? 0) === (item.height ?? 0) && jsonEquals(computeFootprint(original), computeFootprint(item))
    ) {
        return;
    }
    return floats ? 'Water' : 'Land';
}

export function placementSurface(world: FjordWorld, { pending: item, shared, companions }: PlacementProposal) {
    if (shared || world.game || item.group || companions?.length) {
        return;
    }
    const original = world.objects.find((resident) => resident.id === item.id);
    return requiredResidentSurface(original, item);
}

export function residentSurfaceIssue(world: FjordWorld, proposal: PlacementProposal) {
    const item = proposal.pending;
    if (item.swim) {
        return '';
    }
    const surface = placementSurface(world, proposal);
    if (!surface) {
        return '';
    }
    const footprint = computeFootprint(item);
    if (surface === 'Land') {
        return !item.height &&
                (createSiteCheck(world, 'Land', [item])(footprint) || createSiteCheck(world, 'Road', [item])(footprint))
            ? ''
            : 'Choose land or a road for this movement.';
    }
    return !item.height && createSiteCheck(world, 'Water', [item])(footprint)
        ? ''
        : 'Choose open water to float.';
}
