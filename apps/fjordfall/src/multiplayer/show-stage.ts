import { wholeCreation } from '../parts/animation/animation-track.ts';
import { createClip } from '../parts/animation/animation.ts';
import { SELF } from '../rules/object-rule.ts';
import { song } from '../rules/tunes.ts';
import {
    createTerrain,
    type Terrain,
    type TerrainMaterial
} from '../terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import { miniatureCopy } from '../world/miniature-copy.ts';
import { stageFace } from './stage-face.ts';

function stageFloor(): Terrain {
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = -4; x < 4; x++) {
        for (let z = 5; z <= 8; z++) {
            const edge = x === -4 || x === 3 || z === 5;
            edits[[x, 0, z].join(',')] = edge ? 'Wood' : (x + z) % 2 ? 'Sand' : 'Snow';
        }
    }
    return { ...createTerrain('Archipelago', 256, 174), edits };
}

function performer(world: FjordWorld, source: WorldObject, slot: 'Solo' | 'Star' | 'Moon'): WorldObject {
    const name = slot === 'Moon' ? 'Moon' : 'Star';
    const base = createObject(world, name.toLowerCase(), { x: 0, z: 0 });
    const { item, width, depth } = miniatureCopy(base, source);
    const copy = stageFace(source, item);
    const dance = name === 'Star' ? createClip('Bob', 'y', 3) : createClip('Swing', 'z', 3);
    const sound = name === 'Star' ? song(['C', 'E', 'G']) : 'Chime';
    return {
        ...copy,
        // Align the front edges so a deeper drawing cannot steal both players' prompts.
        x: slot === 'Solo' ? 0 : slot === 'Star' ? -width / 2 : .5 + width / 2,
        z: 7.65 - depth / 2,
        name,
        parts: [{ ...wholeCreation(copy), id: 'dance', clip: { ...dance, loop: false, repeat: 2 } }],
        rules: [{
            id: 'perform',
            trigger: 'Interact',
            actions: [
                { kind: 'Start animation', target: SELF, name: 'dance' },
                { kind: 'Play sound', target: SELF, sound }
            ]
        }]
    };
}

export function showStage(source: WorldObject, partner?: WorldObject): FjordWorld {
    const world = createWorld('show-stage');
    const objects = [performer(world, source, partner ? 'Star' : 'Solo')];
    if (partner) {
        objects.push(performer(world, partner, 'Moon'));
    }
    return { ...world, name: 'Show stage', terrain: stageFloor(), objects };
}
