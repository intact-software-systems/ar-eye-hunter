import {
    computeSize,
    computeVolume,
    type Sketch
} from '../../drawing/extrusion.ts';
import { createVillageDrawing, extrude } from '../../library/village/village-drawing.ts';
import { wholeCreation } from '../../parts/animation/animation-track.ts';
import { mechanismClip } from '../../parts/mechanism-clip.ts';
import { SELF } from '../../rules/object-rule.ts';
import { pine } from '../../terrain/archipelago-shore.ts';
import { createTerrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';

function millBank() {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -6; z < 9; z++) {
        for (let x = -1; x <= 0; x++) {
            edits[[x, -1, z].join(',')] = 'Road';
        }
        for (let x = 1; x <= 2; x++) {
            edits[[x, -1, z].join(',')] = 'Water';
        }
    }
    for (let x = -5; x <= 0; x++) {
        const ridge = 5 - Math.abs(x + 2.5);
        for (let z = -6; z <= -3; z++) {
            for (let y = 0; y <= Math.ceil(ridge); y++) {
                edits[[x, y, z].join(',')] = y >= ridge ? 'Rock' : y === 1 && x === -4 ? 'Air' : 'Wood';
            }
        }
    }
    for (const [x, z] of [[5, 0], [-6, 4], [8, -5], [-9, -4], [6, 7]]) {
        pine(edits, { x, z, base: 0 });
    }
    return { ...createTerrain('Highlands', 256, 715), edits };
}

function startWheel() {
    return [
        { kind: 'Switch on', target: 'wheel', name: 'paddles' },
        { kind: 'Play sound', target: SELF, sound: 'Bell' },
        { kind: 'Flash lights', target: 'wheel' }
    ] as const;
}

export function millTrail(id: string, sketch: Sketch | undefined, motor: boolean): FjordWorld {
    const world = createWorld(id);
    const wheel = waterwheel(world, motor);
    const starter = motor
        ? ['   222', ' 2DDDD2', ' 2D44D2', ' 2DDDD2', '   222']
        : ['  BBB', ' B   B', 'B     B', 'D77777D', 'D66666D', ' D666D ', '  DDD  '];
    const drawing = {
        ...createObject(world, 'invention', { x: 0, z: 4 }),
        sketch: sketch ?? extrude(starter, 5),
        scale: sketch ? .5 : motor ? 1.4 : .7
    };
    const invention: WorldObject = motor
        ? {
            ...drawing,
            x: -computeSize(computeVolume(drawing.sketch), drawing.scale).width / 2 - .12,
            name: 'motor',
            parts: [{
                ...wholeCreation(drawing),
                id: 'rotor',
                axis: 'z',
                clip: mechanismClip({ kind: 'Motor', rpm: 12, axis: 'z', backwards: true })
            }],
            rules: [{
                id: 'start',
                trigger: 'Interact',
                actions: [{ kind: 'Switch on', target: SELF, name: 'rotor' }, ...startWheel()]
            }]
        }
        : {
            ...drawing,
            name: 'Water bucket',
            solid: false,
            rules: [{
                id: 'carry',
                trigger: 'Proximity',
                radius: 1,
                actions: [{ kind: 'Give item', target: SELF, name: 'Water' }, { kind: 'Pick up', target: SELF }, {
                    kind: 'Play sound',
                    target: SELF,
                    sound: 'Chime'
                }]
            }]
        };
    return { ...world, name: 'The Mountain Workshop', terrain: millBank(), objects: [wheel, invention] };
}

function waterwheel(world: FjordWorld, motor: boolean): WorldObject {
    const mill = createVillageDrawing(world, 'Waterwheel');
    return {
        ...mill,
        id: 'wheel',
        name: 'Waterwheel',
        x: 1.1,
        z: -1.2,
        scale: .8,
        parts: mill.parts!.map((p) => ({ ...p, ability: 'Manual' })),
        rules: motor
            ? []
            : [{
                id: 'fill',
                trigger: 'Proximity',
                radius: 3,
                condition: { kind: 'Has item', name: 'Water' },
                actions: startWheel()
            }]
    };
}
