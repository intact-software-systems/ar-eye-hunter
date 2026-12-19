import type { Sketch } from '../../drawing/extrusion.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { wholeCreation } from '../../parts/animation-track.ts';
import { createClip, restPose, type AnimationClip } from '../../parts/animation.ts';
import { SELF } from '../../rules/object-rule.ts';
import { createTerrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import { createObject, createWorld, type FjordWorld, type WorldObject } from '../../world/fjord-world.ts';

function lagoon() {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -7; z < 7; z++) {
        for (let x = -6; x < 6; x++) {
            const depth = Math.min(3, z + 8, 7 - z, 6 - x, x + 7);
            edits[[x, -depth - 1, z].join(',')] = (z % 3 === 0 && Math.abs(x) < 2) ? 'Snow' : 'Sand';
            for (let y = -depth; y < 0; y++) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    for (let z = -11; z <= -8; z++) {
        for (let x = -6; x < 6; x++) {
            edits[[x, -1, z].join(',')] = 'Sand';
            const height = Math.abs(x + .5);
            if (height > 1 && z < -8) {
                for (let y = 0; y < height + (z === -10 ? 2 : 0); y++) {
                    edits[[x, y, z].join(',')] = y + 1 >= height ? 'Leaves' : 'Rock';
                }
            }
        }
    }
    return { ...createTerrain('Highlands', 256, 77), edits };
}
function crossing(item: WorldObject) {
    const clip: AnimationClip = {
        ...createClip('Bob', 'z', 1),
        duration: 2,
        loop: false,
        name: 'Cross the reef',
        keys: Array.from(
            { length: 9 },
            (_, i) => ({ ...restPose, time: i / 4, translation: [i % 2 * 2, -(i % 2) * 2, -i * 8] })
        )
    };
    return { ...wholeCreation(item), id: 'cross', clip };
}
function anemones(world: FjordWorld) {
    const coral = extrude([
        ' 2     1  ',
        ' 3  2  3 2',
        ' 3 1 2 3 3',
        '  34  433 ',
        '   43 34  ',
        '  1 344 1 ',
        '   44444  ',
        '    554   '
    ], 4);
    return [5, 1, -2, -5, -7].flatMap((z, i) =>
        [-1, 1].map((side) => ({
            ...createObject(world, 'reef' + i + (side > 0 ? 'r' : 'l'), { x: side * (i % 2 * .7 + 1.9), z }),
            name: 'Coral',
            scale: i % 2 ? 2 : 1.25,
            sketch: coral,
            solid: false
        }))
    );
}
export function reefTrail(id: string, sketch: Sketch | undefined, shelter: boolean): FjordWorld {
    const world = createWorld(id);
    const fish = extrude(['   2   ', ' 67776 ', '6671716', ' 67776 ', '   2   '], 3);
    const swimmer = extrude(['   33   ', '  2222  ', ' 212212 ', '32F22F23', ' 222222 ', '  4334  '], 4);
    const shade = extrude(['  888  ', ' 88888 ', '8888888', 'D     D', 'D     D'], 5);
    const shoal: WorldObject[] = [-1, 0, 1].map((x, i) => {
        const small = {
            ...createObject(world, 'fish' + i, { x, z: i === 1 ? 1 : 2 }),
            sketch: fish,
            name: 'Sun fish',
            solid: false,
            light: '#6cfff6'
        };
        return { ...small, parts: [crossing(small)] };
    });
    const drawing = {
        ...createObject(world, 'invention', { x: 0, z: 4 }),
        name: shelter ? 'Reef shelter' : 'Reef swimmer',
        sketch: sketch ?? (shelter ? shade : swimmer),
        solid: false,
        scale: sketch ? .5 : 1
    };
    const actions = shoal.map((item) => ({ kind: 'Start animation' as const, target: item.id, name: 'cross' }));
    const guide: WorldObject = shelter
        ? {
            ...drawing,
            rules: [{
                id: 'lift',
                trigger: 'Proximity',
                radius: 1,
                actions: [{ kind: 'Pick up', target: SELF }, { kind: 'Give item', target: SELF, name: 'Shade' }]
            }]
        }
        : {
            ...drawing,
            parts: [crossing(drawing)],
            rules: [{
                id: 'lead',
                trigger: 'Interact',
                actions: [{ kind: 'Start animation', target: SELF, name: 'cross' }, ...actions]
            }]
        };
    const leader: WorldObject = {
        ...shoal[1],
        rules: [
            { id: 'glow', trigger: 'Proximity', radius: 7, actions: [{ kind: 'Light up', target: SELF }] },
            ...shelter
                ? [{
                    id: 'shade',
                    trigger: 'Proximity' as const,
                    radius: 2,
                    condition: { kind: 'Has item' as const, name: 'Shade' },
                    actions
                }]
                : []
        ]
    };
    return {
        ...world,
        name: 'The Coral Kingdom',
        terrain: lagoon(),
        objects: [guide, shoal[0], leader, shoal[2], ...anemones(world)]
    };
}
