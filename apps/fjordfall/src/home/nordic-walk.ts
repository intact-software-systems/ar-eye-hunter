import { createVillageDrawing, extrude } from '../library/village/village-drawing.ts';
import { defaultBehavior } from '../play/autonomy.ts';
import { SELF } from '../rules/object-rule.ts';
import { pine } from '../terrain/archipelago-shore.ts';
import { createTerrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { createObject, createWorld } from '../world/fjord-world.ts';

// Front gable faces spawn. Leave a skylight for the lamp, which stands on the
// highest surface of its column like any other player drawing.
function cabin(edits: Record<string, TerrainMaterial>, centre: number, front: number) {
    for (let dx = -2; dx <= 2; dx++) {
        const x = centre + dx;
        const roof = 5 - Math.abs(dx);
        for (let z = front - 4; z <= front; z++) {
            edits[[x, -1, z].join(',')] = 'Road';
            for (let y = 0; y < roof; y++) {
                const wall = z === front || z === front - 4 || Math.abs(dx) === 2;
                const door = z === front && !dx && y < 2;
                const window = y === 1 && (z === front && Math.abs(dx) === 1 || z === front - 2);
                if (wall && !door && !window) {
                    edits[[x, y, z].join(',')] = 'Wood';
                }
            }
            if (dx !== 1 || z !== front - 2) {
                edits[[x, roof, z].join(',')] = 'Rock';
            }
        }
    }
}

export function nordicWalk(id: string) {
    const edits: Record<string, TerrainMaterial> = {};
    carveBank(edits);
    return populateValley(id, edits);
}
function carveBank(edits: Record<string, TerrainMaterial>) {
    // The dry path straddles x = 0, turning right beneath the overhang.
    for (let z = -11; z <= -7; z++) {
        for (let x = -8; x <= 10; x++) {
            const ridge = x >= 1 && x <= 3 ? 4 : 5 - Math.floor(Math.abs(x - 1) / 2) + Math.round(Math.sin(x - z));
            for (let y = -1; y <= ridge; y++) {
                if (z > -11 && x >= -1 && x <= 3 && y >= 0 && y < 3) {
                    edits[[x, y, z].join(',')] = 'Air';
                    continue;
                }
                edits[[x, y, z].join(',')] = y === ridge ? 'Grass' : 'Rock';
            }
        }
    }
    for (let z = -6; z <= 17; z++) {
        const bank = 1 + Math.round(.55 - .55 * Math.cos((z + 2) / 2));
        for (let x = bank; x < bank + 3; x++) {
            edits[[x, -1, z].join(',')] = 'Water';
        }
        if (z < 9) {
            edits[[z % 4 === 0 || z % 4 === 1 ? -1 : 0, -1, z].join(',')] = 'Road';
        }
        if (z % 3 === 0) {
            edits[[bank + 3, 0, z].join(',')] = 'Grass';
        }
    }
    for (let x = 1; x <= 3; x++) {
        for (let y = 0; y <= 5; y++) {
            edits[[x, y, -6].join(',')] = 'Water';
        }
        for (let z = -11; z <= -7; z++) {
            edits[[x, 5, z].join(',')] = 'Water';
        }
    }
    for (
        const [x, z, base] of [[-4, -5, 2], [-10, 9, 0], [5, -4, 0], [9, -6, 1], [7, 11, 1], [-6, 10, 0], [-10, 1, 3]]
    ) {
        for (let y = 0; y < base; y++) {
            edits[[x, y, z].join(',')] = 'Wood';
        }
        pine(edits, { x, z, base });
    }
}
function populateValley(id: string, edits: Record<string, TerrainMaterial>) {
    const world = createWorld(id);
    const cave = iceCave(world, edits);

    const objects = [[-5, 1], [8, 1]].flatMap(([x, z], index) => {
        cabin(edits, x, z);
        const porch = x < 0 ? x + 2.5 : x - 1.5;
        return [[x + 1.5, z - 1.5], [porch, z + 1.5]].map(([x, z], slot) => {
            const lamp = { ...createVillageDrawing(world, 'Lamp'), id: 'lantern-' + index + '-' + slot, x, z };
            return { ...lamp, behavior: { ...defaultBehavior(lamp), kind: 'React' as const, range: 22 } };
        });
    });
    const sketch = extrude([
        '  GG   GG  ',
        ' G4G   G4G ',
        ' G4G   G4G ',
        ' GGG   GGG ',
        ' GGGGGGGGG ',
        'GGGGGGGGGGG',
        'GGFGGGGGFGG',
        'GGFGG4GGFGG',
        ' GGGGGGGGG ',
        '  GG111GG  ',
        ' GGG111GGG ',
        ' GGG111GGG ',
        'GGGG   GGGG'
    ], 5);
    const hare = { ...createObject({ ...world, sketch }, 'hare', { x: -1.2, z: 3 }), name: 'Snow hare' };
    const terrain = { ...createTerrain('Highlands', 256, 715), season: 'Summer' as const, edits };
    return { ...world, objects: [...objects, hare, ...cave], name: 'Follow the stream', terrain };
}

function iceCave(world: ReturnType<typeof createWorld>, edits: Record<string, TerrainMaterial>) {
    for (let x = -17; x <= -2; x++) {
        for (let z = -13; z <= -6; z++) {
            const tunnel = x >= -8;
            if (tunnel && (z < -10 || z > -8)) {
                continue;
            }
            const cliff = z === -13 || z === -6 || x === -17;
            edits[[x, -1, z].join(',')] = z === -9 ? 'Road' : 'Snow';
            for (let y = 0; y <= 9; y++) {
                const wall = cliff && y <= 3;
                edits[[x, y, z].join(',')] = wall ? (y === 1 ? 'Rock' : 'Snow') : tunnel && y === 3 ? 'Snow' : 'Air';
            }
        }
    }
    const bell = {
        ...createObject(world, 'ice-bell', { x: -15, z: -9 }),
        name: 'Ice bell',
        sketch: extrude(['   22', '  D22D', ' D7777D', ' D7777D', 'D222222D', '   22'], 6),
        rules: [{
            id: 'wake',
            trigger: 'Interact',
            actions: [{ kind: 'Play sound', target: SELF, sound: 'Bell' }, { kind: 'Flash lights', target: SELF }]
        }]
    } as const;
    const gull = extrude([' GGG     GGG', '   GG   GG', '    GGGGG', '     GGG'], 2);
    const birds = [3, -3].map((z, index) => ({
        ...createObject(world, 'gull-' + index, { x: 1.75, z }),
        name: 'River gull',
        sketch: gull,
        solid: false
    }));
    const foam = {
        ...createObject(world, 'river-foam', { x: 2.5, z: -5.5 }),
        name: 'White water',
        sketch: extrude(
            ['   G  GG      G   G     G  ', '  GG GGG G GGGGGG GG  GGG G', 'GGGGGGGGGGGGGGGGGGGGGGGGGGG'],
            5
        ),
        solid: false
    };
    return [bell, ...birds, foam];
}
