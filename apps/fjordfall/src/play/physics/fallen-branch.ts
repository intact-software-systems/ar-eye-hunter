import { shellBank } from '../../terrain/shell-bank.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';
import { overlaps } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';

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
