import { createTrout } from '../drawing/create-trout.ts';
import type { PlayFrame } from '../play/solo-play.ts';
import { createTerrain } from '../terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';

export const lagoonLantern = { x: 11.5, z: 16.5 } as const;

interface Lagoon extends FjordWorld {
    readonly terrain: ReturnType<typeof createTerrain>;
}
export function createLagoon(): Lagoon {
    const world = createWorld('lagoon-demo');
    const terrain = createTerrain('Archipelago', 256, 715);
    const swimmer: WorldObject = {
        ...createObject(world, 'trout', { x: 9.5, z: 29.5 }),
        sketch: createTrout(),
        solid: false,
        speed: 2,
        turns: 2,
        swim: {
            mode: 'Follow path',
            personality: 'Playful',
            radius: 6,
            route: [
                { x: 10.5, z: 27.7, depth: .12 },
                { x: 8.5, z: 25.45, depth: .12 },
                { x: 10.5, z: 25.45, depth: .12 }
            ]
        }
    };
    return { ...world, objects: [swimmer], terrain };
}

export function resolveLanternArrival(frame: PlayFrame, arrival: number | undefined) {
    const trout = frame.poses.find((pose) => pose.id === 'trout');
    if (!trout) {
        return;
    }
    const distance = Math.hypot(trout.x - lagoonLantern.x, trout.z - lagoonLantern.z);
    // The shallow shelf stops a full-size trout eight metres from the bank. Allow for turning near its edge.
    if (arrival !== undefined && frame.tick >= arrival) {
        return distance < 10.5 ? arrival : undefined;
    }
    return distance <= 9.35 ? frame.tick : undefined;
}
