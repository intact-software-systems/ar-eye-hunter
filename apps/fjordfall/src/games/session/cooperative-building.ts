import { AREA, GRID_SIZE } from '../../drawing/extrusion.ts';
import { createObject, type FjordWorld } from '../../world/fjord-world.ts';

const supplies = ['Timber', 'Copper'] as const;

function tower(wood: boolean) {
    const grid = Array<number>(AREA).fill(0);
    const trim = wood ? 8 : 2;
    const block = wood ? 11 : 3;
    const columns = Array.from({ length: 30 }, (_, x) => 17 + (wood ? x : 29 - x));
    for (let row = 0; row < 44; row++) {
        for (let x = 0; x < 30; x++) {
            let ink = 0;
            if (row < 2 || row === 7 || row === 8) {
                ink = trim;
            }
            else if (row < 7 || x < 10 || (row < 16 && x + row < 26)) {
                ink = row % 5 === 0 ? 13 : block;
                if (x > 2 && x < 7 && row > 14 && row < 23) {
                    ink = trim;
                }
            }
            else if (row > 39 && x < 13) {
                ink = 13;
            }
            grid[(row + 10) * GRID_SIZE + columns[x]] = ink;
        }
    }
    return grid;
}

function crate(wood: boolean) {
    const grid = Array<number>(AREA).fill(0);
    const trim = wood ? 8 : 2;
    const block = wood ? 11 : 3;
    for (let row = 0; row < 14; row++) {
        for (let x = 0; x < 14; x++) {
            const edge = row < 2 || x < 2 || row >= 12 || x >= 12;
            const brace = Math.abs(x - row) < 2 || Math.abs(x + row - 13) < 2;
            const ink = brace ? trim : block;
            grid[(row + 25) * GRID_SIZE + x + 25] = edge ? 14 : ink;
        }
    }
    return grid;
}

export function cooperativeBuilding(world: FjordWorld): FjordWorld {
    const objects = supplies.flatMap((item, i) => {
        const wood = i === 0;
        const x = wood ? -1.5 : 1.5;
        const supply = createObject(world, 'supply-' + i, { x: wood ? -.87 : .87, z: 5 });
        const site = createObject(world, 'tower-' + i, { x, z: 0 });
        const light = wood ? '#46ffc2' : '#ffae45';
        return [
            {
                ...supply,
                name: item + ' crate',
                solid: false,
                light,
                sketch: { ...supply.sketch, grid: crate(wood), depth: 8 }
            },
            {
                ...site,
                name: item + ' tower',
                solid: false,
                light,
                sketch: { ...site.sketch, grid: tower(wood), depth: 12 }
            }
        ];
    });
    return {
        ...world,
        objects,
        game: {
            instructions:
                'Build the gate. Walk through a crate and onto its matching strip. Raise both sides solo or with a friend.',
            spawn: { x: 0, z: 10 },
            seconds: 120,
            goal: 0,
            teams: true,
            objectives: supplies.flatMap((item, i) => [
                { kind: 'Collect' as const, item, object: 'supply-' + i, points: 0 },
                { kind: 'Build' as const, item, object: 'tower-' + i, points: 10 }
            ])
        }
    };
}
