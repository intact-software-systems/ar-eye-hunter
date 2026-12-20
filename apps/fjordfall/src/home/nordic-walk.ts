import { createVillageDrawing, extrude } from '../library/village/village-drawing.ts';
import { defaultBehavior } from '../play/autonomy.ts';
import { createTerrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { createObject, createWorld } from '../world/fjord-world.ts';
import { carveBank } from './carve-bank.ts';
import { iceCave } from './ice-cave.ts';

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
