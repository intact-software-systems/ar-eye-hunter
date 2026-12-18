import { setAbility } from '../abilities/ability.ts';
import { createWorkshop } from '../library/village/create-workshop.ts';
import { createVillageDrawing, extrude } from '../library/village/village-drawing.ts';
import { createTerrain, type Terrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { protectedCell } from '../terrain/voxel-world.ts';
import { createObject, createWorld, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { miniatureCopy } from '../world/miniature-copy.ts';

export type DisplayRole = 'Gallery' | 'Boat' | 'Fly';
export const keepsakes = {
    Tree: ['   66   ', '  6666  ', ' 666766 ', ' 666666 ', '66766666', '66666676', '   BB   ', '   BB   ', '   BB   '],
    'Rescue marker': [
        '1111111',
        '1112111',
        '1112111',
        '1222221',
        '1112111',
        '1112111',
        '1111111',
        '   B   ',
        '   B   '
    ],
    Postcard: [
        '11111111111',
        '14444447741',
        '14444447741',
        '14466644441',
        '14666666441',
        '13333333331',
        '14444444441',
        '11111111111',
        '     B     ',
        '     B     '
    ]
} as const;
export interface IslandLayout {
    readonly roles: readonly DisplayRole[];
    readonly square: boolean;
    readonly keepsake?: keyof typeof keepsakes;
}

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

function exhibit(world: FjordWorld, source: WorldObject, { index, role }: { index: number; role: DisplayRole; }) {
    const point = { x: [0, -4, 4][index], z: 7.2 };
    const base = createObject(world, exhibitId(index), point);
    const copy = { ...miniatureCopy(base, source).item, name: source.name };
    if (role === 'Boat') {
        return [setAbility({ ...copy, x: [1, 8, -3][index], z: -8 }, 'Float', true)];
    }
    if (role === 'Fly') {
        return [setAbility(copy, 'Fly', true)];
    }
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
            ...copy,
            height: .6
        }
    ];
}

function villageSquare(world: FjordWorld): WorldObject[] {
    const stage = { ...createVillageDrawing(world, 'Path'), name: 'Stage', id: 'stage', scale: 1.5, x: 5, z: 3 };
    const seat = createVillageDrawing(world, 'Seat');
    return [
        stage,
        ...[4, 6].map((x, index) => ({ ...seat, id: 'audience-' + index, name: 'Audience', turns: 2, x, z: 5 }))
    ];
}

export function createHarbour(
    id: string,
    exhibits: readonly WorldObject[],
    layout: IslandLayout = { roles: [], square: false }
): FjordWorld {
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
    return { ...world, objects: [...cottage, ...lamps, ...islandAdditions(world, exhibits, layout)] };
}

function islandAdditions(world: FjordWorld, exhibits: readonly WorldObject[], layout: IslandLayout) {
    const items = layout.square ? villageSquare(world) : [];
    if (layout.keepsake) {
        const sketch = extrude(keepsakes[layout.keepsake], layout.keepsake === 'Tree' ? 6 : 2);
        items.push({
            ...createObject({ ...world, sketch }, 'keepsake', { x: -7, z: 6 }),
            name: layout.keepsake,
            scale: 1.5
        });
    }
    const spaces = [0, 1, 2].filter((index) =>
        !world.objects.some((item) => item.id === exhibitId(index) || item.id === 'stand-' + index)
    );
    const gallery = exhibits.slice(0, spaces.length).flatMap((source, index) =>
        exhibit(world, source, { index: spaces[index], role: layout.roles[index] ?? 'Gallery' })
    );
    return [...items, ...gallery];
}

export function expandHarbour(world: FjordWorld, drawings: readonly WorldObject[], layout: IslandLayout) {
    const additions = islandAdditions(world, drawings, layout);
    const copies = additions.map((item) => item.id).filter((id) => id.startsWith('exhibit-'));
    if (copies.length !== drawings.length) {
        return 'Not enough room. Remove a display and stand in Build first.';
    }
    if (additions.some((item) => world.objects.some((old) => old.id === item.id))) {
        return 'That spot is taken. Remove the existing stage, seats or keepsake in Build first.';
    }
    return { island: { ...world, objects: [...world.objects, ...additions] }, copies };
}
