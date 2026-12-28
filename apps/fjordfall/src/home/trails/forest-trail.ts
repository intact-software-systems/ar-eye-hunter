import type { Sketch } from '../../drawing/extrusion.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { wholeCreation } from '../../parts/animation/animation-track.ts';
import {
    createClip,
    restPose,
    type AnimationClip
} from '../../parts/animation/animation.ts';
import { SELF } from '../../rules/object-rule.ts';
import { pine } from '../../terrain/archipelago-shore.ts';
import { createTerrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';

function rootTunnel() {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -8; z < 9; z++) {
        for (let x = -1; x <= 0; x++) {
            edits[[x, -1, z].join(',')] = 'Road';
        }
    }
    for (const x of [-5, 4]) {
        for (const z of [-6, -1, 4, 9]) {
            pine(edits, { x, z, base: 0 });
        }
    }
    for (let z = -6; z <= -1; z++) {
        for (let x = -3; x <= 2; x++) {
            const edge = Math.abs(x + .5);
            if (edge > 2) {
                for (let y = 0; y < 3; y++) {
                    edits[[x, y, z].join(',')] = 'Wood';
                }
            }
            if (edge > 1 && (z === -1 || z === -6)) {
                edits[[x, 2, z].join(',')] = 'Wood';
            }
            edits[[x, 3, z].join(',')] = 'Wood';
            edits[[x, 4, z].join(',')] = 'Leaves';
        }
    }
    pine(edits, { x: 0, z: -3, base: 5 });
    return { ...createTerrain('Highlands', 256, 715), edits };
}
function fireflies(world: FjordWorld): WorldObject[] {
    return [7, 5, 3, 0, -7].flatMap((z, i) => {
        const x = i % 2 ? 1.5 : -1.5;
        const fly = {
            ...createObject(world, 'fly' + i, { x, z }),
            name: 'Firefly',
            sketch: extrude(['7 7', ' 2 ', ' 1 '], 2),
            solid: false,
            height: 1.1
        };
        const grass = {
            ...createObject(world, 'fern' + i, { x, z }),
            name: 'Fern',
            sketch: extrude([' 9   8 ', '  9 8  ', '8 98  9', ' 88999 ', '  898  ', '   9   '], 2),
            solid: false
        };
        return [
            {
                ...fly,
                parts: [{
                    ...wholeCreation(fly),
                    id: 'glow',
                    ability: 'Automatic' as const,
                    clip: createClip('Bob', 'y', 2)
                }],
                light: '#ffad3c',
                rules: [{
                    id: 'light',
                    trigger: 'Proximity' as const,
                    radius: 14,
                    actions: [{ kind: 'Light up' as const, target: SELF }]
                }]
            },
            {
                ...grass,
                parts: [{
                    ...wholeCreation(grass),
                    id: 'sway',
                    ability: 'Automatic' as const,
                    clip: createClip('Swing', 'z', 6)
                }]
            }
        ];
    });
}

export function forestTrail(id: string, sketch: Sketch | undefined, traveller: boolean): FjordWorld {
    const world = createWorld(id);
    const lantern = ['  DDD  ', ' D   D ', ' DDDDD ', ' D212D ', ' D212D ', ' DDDDD '];
    const mouse = ['BB BB', 'BBBBB', 'B1B1B', ' 444 ', ' BBB ', 'B   B'];
    const drawing: WorldObject = {
        ...createObject(world, 'invention', { x: .4, z: 1.2 }),
        name: traveller ? 'Mouse guide' : 'Lantern',
        sketch: sketch ?? extrude(traveller ? mouse : lantern, 4),
        scale: sketch ? .5 : traveller ? 1 : .65,
        solid: false
    };
    const scamper: AnimationClip = {
        ...createClip('Bob', 'x', 1),
        name: 'Scamper',
        duration: 2,
        loop: false,
        keys: Array.from({ length: 9 }, (_, i) => ({ ...restPose, time: i / 4, translation: [0, i % 2 * 2, -i * 8] }))
    };
    const guide: WorldObject = traveller
        ? {
            ...drawing,
            parts: [{ ...wholeCreation(drawing), id: 'guide', clip: scamper }],
            rules: [{
                id: 'follow',
                trigger: 'Proximity',
                radius: 3,
                actions: [{ kind: 'Start animation', target: SELF, name: 'guide' }]
            }]
        }
        : {
            ...drawing,
            light: '#ffad3c',
            rules: [{
                id: 'shine',
                trigger: 'Proximity',
                radius: 2,
                actions: [{ kind: 'Light up', target: SELF }, { kind: 'Pick up', target: SELF }]
            }]
        };
    return { ...world, terrain: rootTunnel(), name: 'The Enchanted Forest', objects: [...fireflies(world), guide] };
}
