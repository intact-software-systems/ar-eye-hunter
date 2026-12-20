import { defaults } from '../../abilities/ability.ts';
import type { Sketch } from '../../drawing/extrusion.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { wholeCreation } from '../../parts/animation/animation-track.ts';
import { createClip } from '../../parts/animation/animation.ts';
import { SELF } from '../../rules/object-rule.ts';
import { pine } from '../../terrain/archipelago-shore.ts';
import { createTerrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';

function skyGarden() {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -10; z <= -1; z++) {
        for (let x = -5; x < 5; x++) {
            const distance = Math.hypot(x + .5, z + 5.5);
            if (distance < 5) {
                edits[[x, 3, z].join(',')] = 'Grass';
                if (Math.abs(x + .5) < 1.6) {
                    for (let y = 1; y < 3; y++) {
                        edits[[x, y, z].join(',')] = 'Snow';
                    }
                }
                if (distance < 4) {
                    edits[[x, 2, z].join(',')] = 'Snow';
                }
            }
        }
    }
    for (const x of [-4, 3]) {
        pine(edits, { x, z: -8, base: 4 });
    }
    return { ...createTerrain('Sky Islands', 256, 831), edits };
}

function breeze(world: FjordWorld): WorldObject[] {
    const streamer = extrude([
        '    4    ',
        '   434   ',
        '  43434  ',
        ' 434 434 ',
        '434   434',
        '    D    ',
        '    D    ',
        '    D    ',
        '    D    '
    ], 3);
    const flower = extrude(['   5   ', '  525  ', '   5   ', '   9   ', '   9  8', '  8988 ', ' 8 9   '], 3);
    return [-1, 1].flatMap((side) =>
        [4, 1, -3, -7, -9].map((z, i) => {
            const flag = z > 0;
            const item = {
                ...createObject(world, 'wind' + i + (side > 0 ? 'r' : 'l'), {
                    x: side * (i === 0 ? 2.6 : i === 4 ? 1 : 1.65),
                    z
                }),
                name: flag ? 'Wind arrow' : 'Windflower',
                sketch: flag ? streamer : flower,
                solid: false,
                scale: flag ? 1.25 : 1.6
            };
            return {
                ...item,
                parts: [{
                    ...wholeCreation(item),
                    id: 'sway',
                    ability: 'Automatic' as const,
                    clip: createClip('Swing', 'x', 6)
                }]
            };
        })
    );
}

export function gardenTrail(id: string, sketch: Sketch | undefined, lift: boolean): FjordWorld {
    const world = createWorld(id);
    const drawing = {
        ...createObject(world, 'invention', { x: 0, z: 4 }),
        sketch: sketch ?? gardenSketch(lift),
        scale: sketch ? .5 : 1.45
    };
    const craft: WorldObject = lift
        ? {
            ...drawing,
            name: 'Cloud lift',
            solid: false,
            abilities: { ...defaults, enabled: ['Teleport'], destination: 'landing' },
            rules: [{
                id: 'lift',
                trigger: 'Proximity',
                radius: 1,
                actions: [{ kind: 'Teleport', target: SELF }, { kind: 'Play sound', target: SELF, sound: 'Chime' }]
            }]
        }
        : {
            ...drawing,
            name: 'Sky kite',
            abilities: { ...defaults, enabled: ['Fly'] }
        };
    const pads = lift ? landingPads(drawing) : [];
    return { ...world, name: 'The Cloud Islands', terrain: skyGarden(), objects: [craft, ...breeze(world), ...pads] };
}

function gardenSketch(lift: boolean): Sketch {
    const kite = extrude([
        '     3     ',
        '    323    ',
        '   32223   ',
        '  3211123  ',
        ' 321111123 ',
        '32222722223',
        '   27772   ',
        '    777    ',
        '     7     '
    ], 4);
    const pad = extrude([
        '222222222',
        'DDDDDDDDD',
        '  D   D  ',
        '   D D   ',
        '    D    ',
        '   D D   ',
        '  D   D  ',
        'DDDDDDDDD'
    ], 6);
    return lift ? pad : kite;
}

function landingPads(drawing: WorldObject): WorldObject[] {
    return [
        {
            ...drawing,
            id: 'ground',
            name: 'Ground landing',
            x: 0,
            z: 8,
            sketch: extrude(['2222'], 4),
            scale: 1,
            solid: false
        },
        {
            ...drawing,
            id: 'landing',
            name: 'Landing',
            x: 0,
            z: -2,
            sketch: extrude(['2222'], 4),
            scale: 1,
            solid: false
        },
        {
            ...drawing,
            id: 'return',
            name: 'Return lift',
            x: 0,
            z: -6,
            solid: false,
            abilities: { ...defaults, enabled: ['Teleport'], destination: 'ground' },
            rules: [{ id: 'return', trigger: 'Interact', actions: [{ kind: 'Teleport', target: SELF }] }]
        }
    ];
}
