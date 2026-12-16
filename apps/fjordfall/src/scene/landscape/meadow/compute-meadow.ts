import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import type { Terrain } from '../../../terrain/landscapes.ts';
import {
    columnEdits,
    groundLevel,
    inside,
    terrainCell,
    type Cell
} from '../../../terrain/voxel-world.ts';
import { SPAWN } from '../../../world/cove.ts';
import type { GroundPoint } from '../../../world/fjord-world.ts';
import type { Footprint } from '../../../world/footprint.ts';

export type Plant = 'Grass' | 'Flowers' | 'Reeds' | 'Pine' | 'Leaf';
export interface Planting extends GroundPoint {
    readonly y: number;
    readonly turn: number;
    readonly scale: number;
}

interface MeadowSite {
    readonly world: Terrain;
    readonly spawn: GroundPoint;
    readonly clearings: readonly Footprint[];
}

export function computeMeadow(site: MeadowSite, origin: GroundPoint) {
    const beds: Record<Plant, Planting[]> = { Grass: [], Flowers: [], Reeds: [], Pine: [], Leaf: [] };
    const { world } = site;
    const density = Math.sqrt((world.generation?.vegetation ?? 30) / 100);
    for (let x = origin.x; x < origin.x + 16; x++) {
        for (let z = origin.z; z < origin.z + 16; z++) {
            if (!inside(world, x, z) || columnEdits(world, x, z).length) {
                continue;
            }
            const y = groundLevel(world, { x, z });
            if (terrainCell(world, { x, y: y - 1, z }) !== 'Grass') {
                continue;
            }
            const random = createSeededRandom(world.seed ^ Math.imul(x, 73856093) ^ Math.imul(z, 19349663));
            const root = computeRoot({ x, y, z }, random);
            const patch = Math.sin(x * .72 + z * .34 + world.seed) + Math.sin(z * .94 - x * .41);
            const bank = besideWater(world, { x, y, z });
            if (random() >= density * (bank ? 1.4 : .96 + patch * .42) || reserved(site, root)) {
                continue;
            }
            const species = random();
            if (bank) {
                beds.Reeds.push(root);
            }
            else if (
                species >= .2 && species < .24 && Math.hypot(root.x - site.spawn.x, root.z - site.spawn.z) > 9 &&
                Math.hypot(root.x - SPAWN.x, root.z - SPAWN.z) > 9 && (Math.abs(root.x) > 2 || root.z < -9)
            ) {
                beds.Pine.push(root);
                beds.Leaf.push({ ...root, y: y + 1.7 * root.scale });
            }
            else {
                const bed = species < .2 ? beds.Flowers : beds.Grass;
                bed.push(root);
                const extra = { ...root, x: x + .78, z: z + .28, turn: root.turn + 1, scale: root.scale * .72 };
                if (patch > .35 && !reserved(site, extra)) {
                    beds.Grass.push(extra);
                }
            }
        }
    }
    return beds;
}

function reserved(site: MeadowSite, root: GroundPoint) {
    if (
        Math.hypot(root.x - SPAWN.x, root.z - SPAWN.z) < 2.6 ||
        Math.hypot(root.x - site.spawn.x, root.z - site.spawn.z) < 2.6
    ) {
        return true;
    }
    return site.clearings.some((box) =>
        Math.abs(root.x - box.x) < box.width / 2 + 2 && Math.abs(root.z - box.z) < box.depth / 2 + 2
    );
}

function besideWater(world: Terrain, { x, y, z }: Cell) {
    for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        if (
            terrainCell(world, { x: x + dx, y: y - 1, z: z + dz }) === 'Water' &&
            terrainCell(world, { x: x + dx, y, z: z + dz }) === 'Air'
        ) {
            return true;
        }
    }
    return false;
}

function computeRoot({ x, y, z }: Cell, random: () => number): Planting {
    return {
        x: x + .24 + .52 * random(),
        z: z + .24 + .52 * random(),
        y,
        turn: random() * Math.PI * 2,
        scale: .73 + .52 * random()
    };
}
