import type { Sketch } from '../../drawing/extrusion.ts';
import {
    keySignal,
    tideGate,
    withTideGate
} from '../../games/tide-gate.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { wholeCreation } from '../../parts/animation/animation-track.ts';
import { mechanismClip } from '../../parts/mechanism-clip.ts';
import { SELF } from '../../rules/object-rule.ts';
import { createTerrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    replaceObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';

function ruins() {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = 2; z <= 8; z++) {
        for (let x = -1; x <= (z <= 3 ? 8 : 0); x++) {
            edits[[x, -1, z].join(',')] = 'Sand';
        }
    }
    for (const z of [-1, 6]) {
        for (let x = 3; x <= 15; x++) {
            const ridge = x % 4 === 0 ? 5 : x % 2 === 0 ? 3 : 1;
            for (let y = 0; y < ridge; y++) {
                edits[[x, y, z].join(',')] = y === ridge - 1 ? 'Leaves' : 'Rock';
            }
        }
    }
    return { ...createTerrain('Grasslands', 256, 413), edits };
}

export function valleyTrail(id: string, sketch: Sketch | undefined, carry: boolean): FjordWorld {
    const world = withTideGate({ ...createWorld(id), name: 'The Forgotten Valley', terrain: ruins() });
    const cog = extrude([
        '  66 66  ',
        ' 6777776 ',
        '67DDDDD76',
        '67D   D76',
        ' 7D 6 D7 ',
        '67D   D76',
        '67DDDDD76',
        ' 6777776 ',
        '  66 66  '
    ], 4);
    const drawing = {
        ...createObject(world, 'key', { x: 0, z: 4 }),
        name: 'Valley key',
        scale: sketch ? .5 : 1.5,
        solid: false,
        sketch: sketch ?? (carry ? extrude([' 666 ', '6   6', ' 666 ', '  6  ', '  66 ', '  6  ', '  666'], 3) : cog)
    };
    const connected = tideGate(world)!.connect(carry ? { ...drawing, sketch: cog } : drawing)!;
    const device = connected.objects.at(-1)!;
    const wheel = sunGear(world, cog);
    const key: WorldObject = {
        ...drawing,
        rules: [{
            id: 'carry',
            trigger: 'Proximity',
            radius: 1,
            actions: [
                { kind: 'Give item', target: SELF, name: 'Key' },
                { kind: 'Pick up', target: SELF },
                { kind: 'Play sound', target: SELF, sound: 'Chime' }
            ]
        }]
    };
    const lock = carry ? keySignal(false) : device.rules[0];
    const wired = replaceObject(connected, {
        ...device,
        rules: [
            lock,
            {
                ...lock,
                id: 'turn',
                actions: [{ kind: 'Switch on', target: wheel.id, name: 'teeth' }]
            }
        ]
    });
    return { ...wired, objects: [...wired.objects, wheel, ...carry ? [key] : []] };
}

function sunGear(world: FjordWorld, cog: Sketch): WorldObject {
    const gear = {
        ...createObject(world, 'gear', { x: 8.5, z: 1 }),
        name: 'Sun gear',
        turns: 1,
        solid: false,
        height: 2,
        sketch: cog,
        scale: 1.75
    };
    return {
        ...gear,
        parts: [{
            ...wholeCreation(gear),
            id: 'teeth',
            axis: 'z',
            clip: mechanismClip({ kind: 'Motor', rpm: 10, axis: 'z', backwards: false })
        }]
    };
}
