import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import type { Terrain } from '../../../terrain/landscapes.ts';
import { terrainCell, type Cell } from '../../../terrain/voxel-world.ts';
import { SPAWN } from '../../../world/cove.ts';
import type { GroundPoint } from '../../../world/fjord-world.ts';
import type { Footprint } from '../../../world/geometry/footprint.ts';
import { ChunkColumns } from '../chunk-columns.ts';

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

interface MeadowPatch extends MeadowSite {
    readonly columns: ChunkColumns;
    readonly density: number;
}

export function supportsMeadow(world: Terrain) {
    if (world.landscape === 'Blank world' || world.generation?.vegetation === 0) {
        return false;
    }
    return world.landscape === 'Grasslands' || world.season === 'Spring';
}

export function computeMeadow(site: MeadowSite, origin: GroundPoint) {
    const beds: Record<Plant, Planting[]> = { Grass: [], Flowers: [], Reeds: [], Pine: [], Leaf: [] };
    const { world } = site;
    if (!supportsMeadow(world)) {
        return beds;
    }
    const columns = new ChunkColumns(world, origin);
    const flowerChance = world.season === 'Spring' ? .64 : .2;
    const density = Math.sqrt((world.generation?.vegetation ?? 30) / 100);
    const meadow = { ...site, columns, density };
    for (let x = origin.x; x < origin.x + 16; x++) {
        for (let z = origin.z; z < origin.z + 16; z++) {
            const plot = computePlot(meadow, x, z);
            if (!plot) {
                continue;
            }
            const { patch, bank, species } = plot;
            const root = { ...plot.root, y: columns.computeSurfaceHeight(plot.root) };
            if (world.landscape !== 'Grasslands') {
                beds.Flowers.push(root);
            }
            else if (bank) {
                beds.Reeds.push(root);
            }
            else if (species >= .2 && species < .24 && allowsPine(site.spawn, root)) {
                beds.Pine.push(root);
                beds.Leaf.push({ ...root, y: root.y + 1.7 * root.scale });
            }
            else {
                const bed = species < flowerChance ? beds.Flowers : beds.Grass;
                bed.push(root);
                const extra = { x: x + .78, z: z + .28, turn: root.turn + 1, scale: root.scale * .72 };
                if (patch > .35 && !reserved(site, extra)) {
                    beds.Grass.push({ ...extra, y: columns.computeSurfaceHeight(extra) });
                }
            }
        }
    }
    return beds;
}

interface MeadowPlot {
    readonly root: Planting;
    readonly patch: number;
    readonly bank: boolean;
    readonly species: number;
}

function computePlot(meadow: MeadowPatch, x: number, z: number): MeadowPlot | undefined {
    const { world, columns, density } = meadow;
    const y = columns.resolveDryLevel(x, z);
    if (y === undefined) {
        return;
    }
    const soil = terrainCell(world, { x, y: y - 1, z });
    if (soil !== 'Grass' && !(world.season === 'Spring' && (soil === 'Snow' || soil === 'Sand'))) {
        return;
    }
    const random = createSeededRandom(world.seed ^ Math.imul(x, 73856093) ^ Math.imul(z, 19349663));
    const root = computeRoot({ x, y, z }, random);
    const patch = Math.sin(x * .72 + z * .34 + world.seed) + Math.sin(z * .94 - x * .41);
    const bank = besideWater(world, { x, y, z });
    if (random() >= density * (bank ? 1.4 : .96 + patch * .42) || reserved(meadow, root)) {
        return;
    }
    const species = random();
    if (world.landscape !== 'Grasslands' && species >= .48) {
        return;
    }
    return { root, patch, bank, species };
}

function allowsPine(spawn: GroundPoint, root: GroundPoint) {
    return Math.hypot(root.x - spawn.x, root.z - spawn.z) > 9 &&
        Math.hypot(root.x - SPAWN.x, root.z - SPAWN.z) > 9 && (Math.abs(root.x) > 2 || root.z < -9);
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
