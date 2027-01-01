import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { packetLimit, packWorld } from '../../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
import { createObject, createWorld, type FjordWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

/** A world a player can make whose shared drawing takes `parts` parts: one creation painted face by face at random. */
export async function createWorldOfParts(parts: number): Promise<FjordWorld> {
    let faces = parts === 1 ? 0 : parts * 1800;
    for (let attempt = 0; attempt < 8; attempt++) {
        const world = createPaintedWorld(faces);
        const length = (await packWorld(world)).length;
        if (Math.ceil(length / packetLimit) === parts) {
            return world;
        }
        faces = Math.round(faces * (parts - .5) * packetLimit / length);
    }
    throw new Error(`No world of ${parts} parts.`);
}

function createPaintedWorld(faces: number): FjordWorld {
    const world = createWorld('shared');
    const sketch = createTrout();
    const depth = 16;
    const total = sketch.grid.length * depth * 6;
    const random = createRandom();
    const faceInks: Record<number, number> = {};
    for (let face = 0; faces && face < total; face++) {
        if (random() * total < faces) {
            faceInks[face] = 1 + Math.floor(random() * 16);
        }
    }
    const grid = sketch.grid.map(() => 1);
    return {
        ...world,
        objects: [{ ...createObject(world, 'painted', { x: 0, z: 8 }), scale: .5, sketch: { ...sketch, depth, grid, ...(faces ? { faceInks } : {}) } }]
    };
}

/** The same numbers on every run, which pack as badly as any others. */
function createRandom() {
    let state = 1;
    return () => (state = state * 48271 % 0x7fffffff) / 0x7fffffff;
}
