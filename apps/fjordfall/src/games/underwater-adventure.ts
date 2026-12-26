import { AREA, GRID_SIZE } from '../drawing/extrusion.ts';
import { createTerrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { createObject, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';

function lagoon() {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -14; z <= 18; z++) {
        for (let x = -11; x <= 11; x++) {
            const edge = Math.min(12 - Math.abs(x), z + 15, 19 - z);
            const depth = Math.min(4, edge);
            const column = x + 16;
            edits[[column, -depth - 1, z].join(',')] = Math.sin(x * 2 + z) > .82 ? 'Rock' : 'Sand';
            for (let y = -depth; y < 0; y++) {
                edits[[column, y, z].join(',')] = 'Water';
            }
            const reef = Math.abs(x) > 2 && Math.abs(x) < 8 && Math.abs((x * 7 + z * 13) % 11) < 2;
            if (reef && depth === 4) {
                edits[[column, -4, z].join(',')] = 'Rock';
                if (x % 2) {
                    edits[[column, -3, z].join(',')] = 'Leaves';
                }
            }
        }
    }
    return { ...createTerrain('Blank world', 256, 1), fog: 52, edits };
}
const relics = {
    Pearl: [
        '     bbbbb     ',
        '   bbwwwwwbb   ',
        '  bwwwwwwwwwb  ',
        ' bwwwggwwwwwwb ',
        ' bwwggwwwwwwwb ',
        'bwwwwwwwwwwwwwb',
        'bwwwwwwwwwwwwwb',
        'bwwwwwwwwwwwwwb',
        ' bwwwwwwwwwwgb ',
        ' bwwwwwwwwwggb ',
        '  bwwwwwwgggb  ',
        '   bbgggggbb   ',
        '     bbbbb     '
    ],
    Coral: [
        '       o       ',
        '      orr    o ',
        '  o    rr   orr',
        ' or   orr    rr',
        ' rr    rr    rr',
        ' rro   rr  orr ',
        '  rrrr rrrrrr  ',
        '    rrrrrrr    ',
        'o     rrr     o',
        'rr    rrr    rr',
        ' rrrrrrrrrrrrr ',
        '     rrrrr     ',
        '      rrr      ',
        '     rrrrr     '
    ],
    Shell: [
        '   ooo o ooo   ',
        ' ooyyyoyoyyyoo ',
        'oywoyywywyyowyo',
        'oyywyowywoywyyo',
        ' oywoywywyowyo ',
        ' oyywywywywyyo ',
        '  oyywyyywyyo  ',
        '   oyywywyyo   ',
        '    oyywyyo    ',
        '     oyyyo     ',
        '    ooyyyoo    '
    ]
};
function carving(rows: readonly string[]) {
    const colours: Record<string, number> = { w: 16, b: 6, g: 7, y: 2, o: 3, r: 4, k: 15 };
    const grid = Array<number>(AREA).fill(0);
    rows.forEach((row, y) => {
        for (let x = 0; x < row.length; x++) {
            grid[(24 + y) * GRID_SIZE + x + 24] = colours[row[x]] ?? 0;
        }
    });
    return grid;
}

function reefFish(world: FjordWorld, x: number, z: number): WorldObject {
    const fish = createObject(world, 'fish-' + x, { x, z });
    const grid = carving([
        '       ooo       ',
        '    ooowwooo    o',
        '  oooowwwooow  oo',
        ' owkoowwwooowwooo',
        'oyyyoowwwooowwooo',
        ' oyyoyywwyyyw  oo',
        '   yyyywwyy     o',
        '      yyy        '
    ]);
    return {
        ...fish,
        name: 'Reef fish ' + x,
        solid: false,
        turns: x < 16 ? 2 : 0,
        sketch: { ...fish.sketch, grid, depth: 4 },
        speed: 1,
        swim: { mode: 'Stay nearby', personality: 'Social', radius: 4, route: [] }
    };
}

export function underwaterAdventure(world: FjordWorld): FjordWorld {
    const objects = Object.entries(relics).map(([name, rows], index) => {
        const item = createObject(world, 'reef-' + index, { x: 16, z: 5 - 5 * index });
        return { ...item, name, solid: false, sketch: { ...item.sketch, depth: 5, grid: carving(rows) } };
    });
    return {
        ...world,
        terrain: lagoon(),
        objects: [...objects, reefFish(world, 12, 3), reefFish(world, 20, 1), reefFish(world, 14, -6)],
        game: {
            diving: true,
            instructions: 'Find the pearl, coral and shell. Walk through each treasure to collect it.',
            goal: 30,
            seconds: 90,
            teams: false,
            spawn: { x: 16, z: 10 },
            objectives: objects.map(({ id, name }) => ({ kind: 'Collect', item: name, points: 10, object: id }))
        }
    };
}
