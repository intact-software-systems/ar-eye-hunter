import { computeSize, computeVolume, GRID_SIZE } from '../drawing/extrusion.ts';
import { visibleSurface } from '../drawing/sculpt/block-stroke.ts';
import { createWorkshop } from '../library/village/create-workshop.ts';
import { createVillageDrawing, extrude } from '../library/village/village-drawing.ts';
import { moveFacePaint } from '../materials/face-paint.ts';
import { sampleDrawing } from '../parts/assembly/invention.ts';
import { joinPaint } from '../parts/assembly/join-paint.ts';
import { createTerrain, type Terrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { protectedCell } from '../terrain/voxel-world.ts';
import { createObject, createWorld, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';

export function exhibitId(index: number) {
    return 'exhibit-' + index;
}

function island(): Terrain {
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = -12; x < 12; x++) {
        for (let z = -12; z < 18; z++) {
            if (protectedCell(x, z)) {
                continue;
            }
            const radius = Math.hypot(x + .5, z - 5.5) + .55 * Math.sin(x + z / 3);
            const pier = x >= 3 && x < 6 && z >= -10 && z < 6;
            if (radius > 10) {
                edits[[x, -2, z].join(',')] = 'Water';
            }
            edits[[x, -1, z].join(',')] = pier ? 'Wood' : radius > 10 ? 'Water' : radius > 8 ? 'Sand' : 'Grass';
        }
    }
    return {
        ...createTerrain('Archipelago', 256, 174),
        generation: { mountains: 20, water: 85, islands: 65, vegetation: 35, climate: 'Mild' },
        edits
    };
}

function miniature(base: WorldObject, source: WorldObject) {
    const volume = computeVolume(source.sketch);
    const width = volume.maxX - volume.minX + 1;
    const height = volume.maxRow - volume.minRow + 1;
    const span = Math.max(width, height);
    // At minimum object scale, 24 blocks fit across the phone view from spawn.
    if (span > 24) {
        const divisor = span > 48 ? 4 : 2;
        const margin = (length: number) => Math.floor((GRID_SIZE - Math.ceil(length / divisor)) / 2);
        return joinPaint(
            { base, donor: source },
            sampleDrawing(source, divisor),
            margin(width) + margin(height) * GRID_SIZE
        );
    }
    const { cells } = visibleSurface(volume, source.parts ?? []);
    if (cells === volume.cells && !Object.keys(source.sketch.overrides).length) {
        return source.sketch;
    }
    // The island can be shared. Rebuild only visible blocks so resetting an
    // override or increasing depth cannot recover hidden artwork.
    const overrides: Record<number, number> = {};
    cells.forEach((ink, block) => {
        if (ink) {
            overrides[block] = ink;
        }
    });
    return moveFacePaint({ ...source.sketch, grid: base.sketch.grid, overrides }, cells, (i) => i);
}

function exhibit(world: FjordWorld, source: WorldObject, index: number) {
    const point = { x: [0, -4, 4][index], z: 7.2 };
    const base = createObject(world, exhibitId(index), point);
    const sketch = miniature(base, source);
    const { width, height, depth } = computeSize(computeVolume(sketch));
    const scale = Math.min(2, Math.max(.5, 1.05 / Math.max(width, height, depth)));
    const stand = extrude([
        '22222222222222222222',
        '1BBBBBBBBBBBBBBBBBB1',
        '1DDDDDDDDDDDDDDDDDD1',
        '1D7777777227777777D1',
        '1DDDDDDDDDDDDDDDDDD1',
        'BBBBBBBBBBBBBBBBBBBB'
    ], 16);
    return [
        { ...createObject({ ...world, sketch: stand }, 'stand-' + index, point), name: 'Display stand' },
        {
            ...base,
            sketch: structuredClone(sketch),
            name: source.name,
            scale,
            height: .6
        }
    ];
}

export function createHarbour(id: string, exhibits: readonly WorldObject[]): FjordWorld {
    const world = { ...createWorld(id), name: 'My island', terrain: island() };
    let next = 0;
    const workshop = createWorkshop(
        { ...world, terrain: createTerrain('Archipelago', 256, 174) },
        () => 'cottage-' + ++next
    );
    if (typeof workshop === 'string') {
        throw new Error(workshop);
    }
    const cottage = workshop.objects.map((item) => ({ ...item, x: item.x - 2, z: item.z + 5 }));
    const lamps = [3.4, 5.6].map((x, index) => ({
        ...createVillageDrawing(world, 'Lamp'),
        id: 'pier-' + index,
        x,
        z: -9.5
    }));
    const gallery = exhibits.slice(0, 3).flatMap((source, index) => exhibit(world, source, index));
    return { ...world, objects: [...cottage, ...lamps, ...gallery] };
}
