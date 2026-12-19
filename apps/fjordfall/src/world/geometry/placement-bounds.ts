import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import { materialFor } from '../../play/physics/material-physics.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { computeFootprint, onGround, overlaps, projectedRadius, spawnPad, type Footprint } from './footprint.ts';

export function supported(terrain: FjordWorld['terrain'], box: Footprint) {
    if (!terrain) {
        return onGround(box);
    }
    const dx = projectedRadius(box, 0), dz = projectedRadius(box, Math.PI / 2);
    for (let x = Math.floor(box.x - dx); x < Math.ceil(box.x + dx); x++) {
        for (let z = Math.floor(box.z - dz); z < Math.ceil(box.z + dz); z++) {
            if (groundLevel(terrain, { x, z }) <= -256) {
                return false;
            }
        }
    }
    return true;
}
export interface PlacementBounds extends Footprint {
    readonly bottom: number;
    readonly top: number;
    readonly floats: boolean;
}

export function placementBounds(
    item: WorldObject,
    terrain?: FjordWorld['terrain'],
    volume = computeVolume(item.sketch)
): PlacementBounds {
    const bottom = (terrain ? groundLevel(terrain, item) : 0) + (item.height ?? 0);
    return {
        ...computeFootprint(item, volume),
        bottom,
        top: bottom + computeSize(volume, item.scale).height,
        floats: materialFor(item) === 'Wood' || item.abilities?.enabled.includes('Float') === true
    };
}
export function placementIssue(
    box: PlacementBounds,
    bounds: readonly PlacementBounds[],
    terrain?: FjordWorld['terrain']
) {
    if (box.width <= 0) {
        return 'Draw some blocks first.';
    }
    const afloat = !terrain && box.floats && Math.abs(box.x) + projectedRadius(box, 0) <= 18 &&
        box.z - projectedRadius(box, Math.PI / 2) >= -42 && box.z + projectedRadius(box, Math.PI / 2) <= 18;
    if (!afloat && !supported(terrain, box)) {
        return 'Place entirely on the banks or bridge.';
    }
    if (overlaps(box, spawnPad)) {
        return 'Keep the spawn pad clear.';
    }
    if (
        bounds.some((other) => other.bottom < box.top - 1e-8 && box.bottom < other.top - 1e-8 && overlaps(other, box))
    ) {
        return 'Objects cannot overlap.';
    }
}
