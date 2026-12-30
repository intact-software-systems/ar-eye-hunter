import { materialFor } from '../../play/physics/material-physics.ts';
import { COVE_GROUND } from '../cove.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { overlaps, projectedRadius, spawnPad } from './footprint.ts';
import { computeWaterDepth, fliesOverWater, supported, type PlacementBounds } from './placement-bounds.ts';

export function coveWaterIssue(item: WorldObject) {
    const enabled = item.abilities?.enabled;
    if (item.swim || enabled?.includes('Float')) {
        return '';
    }
    if (fliesOverWater(item)) {
        return 'Choose Air or use Powers to switch to Float or Swim for water.';
    }
    if (enabled?.includes('Drive') || (item.material && item.material !== 'Wood')) {
        return 'Choose land or use Powers to switch to Float or Swim for water.';
    }
    return '';
}
interface PlacementSite {
    readonly item: WorldObject;
    readonly terrain: FjordWorld['terrain'];
    readonly existing: boolean;
}

function offBankIssue(box: PlacementBounds, { item, terrain, existing }: PlacementSite) {
    const bank = 'Place entirely on the banks or bridge.';
    if (terrain) {
        return bank;
    }
    // Existing Wood and Float homes could use the whole cove before the channel was playable.
    const [near, , far] = COVE_GROUND;
    if (
        existing && (materialFor(item) === 'Wood' || item.abilities?.enabled.includes('Float')) &&
        Math.abs(box.x) + projectedRadius(box, 0) <= near.maxX &&
        box.z - projectedRadius(box, Math.PI / 2) >= far.minZ && box.z + projectedRadius(box, Math.PI / 2) <= near.maxZ
    ) {
        return '';
    }
    if (!computeWaterDepth(undefined, box)) {
        return item.abilities?.enabled.includes('Float') ? 'Choose open water to float.' : bank;
    }
    if (fliesOverWater(item) && (item.height ?? 0) > 0) {
        return '';
    }
    const issue = coveWaterIssue(item);
    return existing && issue ? bank : issue;
}

export function placementIssue(
    box: PlacementBounds,
    bounds: readonly PlacementBounds[],
    site: PlacementSite
) {
    if (box.width <= 0) {
        return 'Draw some blocks first.';
    }
    if (box.depthIssue) {
        return box.depthIssue;
    }
    if (!supported(site.terrain, box)) {
        const issue = offBankIssue(box, site);
        if (issue) {
            return issue;
        }
    }
    if (overlaps(box, spawnPad)) {
        return 'Players start here. Choose another spot.';
    }
    if (
        bounds.some((other) => other.bottom < box.top - 1e-8 && box.bottom < other.top - 1e-8 && overlaps(other, box))
    ) {
        return 'Objects cannot overlap.';
    }
}
