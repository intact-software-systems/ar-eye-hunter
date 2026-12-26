import { extrude } from '../library/village/village-drawing.ts';
import { SELF } from '../rules/object-rule.ts';
import type { TerrainMaterial } from '../terrain/landscapes.ts';
import { createObject, createWorld } from '../world/fjord-world.ts';

export function iceCave(world: ReturnType<typeof createWorld>, edits: Record<string, TerrainMaterial>) {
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
