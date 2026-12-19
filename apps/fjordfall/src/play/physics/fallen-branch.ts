import { shellBank } from '../../terrain/shell-bank.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';
import { overlaps, projectedRadius, type Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import { collisionStride } from './collision.ts';

export const fallenBranch = { x: shellBank.x, z: 13.5, width: 3.6, depth: .6, yaw: 0 };
// Allow the last clear step before collision from either side or either end.
const reach = { ...fallenBranch, width: fallenBranch.width + .6, depth: fallenBranch.depth + .6 };

function distanceToBranch({ x, z }: GroundPoint) {
    return Math.hypot(
        Math.max(0, Math.abs(x - fallenBranch.x) - fallenBranch.width / 2),
        Math.max(0, Math.abs(z - fallenBranch.z) - fallenBranch.depth / 2)
    );
}

export function branchFits(terrain: FjordWorld['terrain'], objects: readonly PlayObject[]) {
    if (!terrain || objects.some((body) => overlaps(body.box, fallenBranch))) {
        return false;
    }
    for (let x = -5; x < 0; x++) {
        if (groundLevel(terrain, { x, z: 13 }) !== 0 || terrainCell(terrain, { x, z: 13, y: -1 }) === 'Water') {
            return false;
        }
    }
    return true;
}

// Follow the face to its nearer end, then slide along the end until the direct path opens.
// The regular sweep still checks this step against terrain, drawings and the branch itself.
export function aroundBranch(from: Footprint, to: Footprint) {
    // Leave one sweep sample clear so a diagonal step cannot clip the corner midway.
    const corner = { ...to, width: to.width + 2 * collisionStride, depth: to.depth + 2 * collisionStride };
    if (!overlaps(corner, fallenBranch)) {
        return to;
    }
    const step = Math.hypot(to.x - from.x, to.z - from.z);
    const edge = projectedRadius(from, Math.PI / 2) + fallenBranch.depth / 2;
    if (Math.abs(from.z - fallenBranch.z) >= edge - 1e-8) {
        const side = from.x < fallenBranch.x ? -1 : 1;
        return { ...from, x: from.x + side * step };
    }
    return { ...from, z: from.z + Math.sign(to.z - from.z) * step };
}

// A drawing noses up to the fork and lifts it. Leave the way open until this visit ends.
export class FallenBranch {
    private raisedAt?: number;
    private previous?: { driver: PlayObject; distance: number; };
    lift = 0;
    near(walker: GroundPoint) {
        return this.raisedAt === undefined && distanceToBranch(walker) < 1.5;
    }
    advance(driver: PlayObject | undefined, tick: number) {
        if (this.raisedAt === undefined) {
            if (!driver || driver.flying || driver.bottom > .5) {
                this.previous = undefined;
                return;
            }
            const distance = distanceToBranch(driver.box);
            const previous = this.previous;
            this.previous = { driver, distance };
            if (driver !== previous?.driver || distance >= previous.distance || !overlaps(driver.box, reach)) {
                return;
            }
            this.raisedAt = tick;
            this.previous = undefined;
        }
        this.lift = Math.min(1, (tick - this.raisedAt) / 22);
    }
}
