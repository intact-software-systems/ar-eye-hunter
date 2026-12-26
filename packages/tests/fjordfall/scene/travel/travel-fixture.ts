import { readFile } from 'node:fs/promises';

import { defaults } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { travelParts } from '../../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../../game-assets/three/three-rigid-models.ts';

export const world = createWorld('cove');
export const boot: WorldObject = {
    ...createObject(world, 'boot', { x: 0, z: 8 }),
    sketch: {
        ...world.sketch,
        depth: 3,
        grid: world.sketch.grid.map((_, i) => Number(i < 640 && (i % 64 < 3 || (i >= 512 && i % 64 < 17))))
    },
    abilities: { ...defaults, enabled: ['Drive', 'Fly'] },
    scale: 1.5,
    travelDesign: { version: 1, ...travelParts }
};

export function models(fetch: typeof globalThis.fetch) {
    const level = { bytes: 40000, textureBytes: 0, textureSize: 0, heightMetres: 1, clipSeconds: {} };
    return new ThreeRigidModels({
        baseUrl: '',
        files: {
            'feather-wing': [{ ...level, file: 'feather-wing' }],
            'spoke-wheel': [{ ...level, file: 'spoke-wheel' }],
            'atlas-beacon': [{ ...level, file: 'atlas-beacon' }]
        },
        parse: parseRigidModel,
        fetch
    });
}

export async function art(url: RequestInfo | URL) {
    const path = new URL('../../../../../assets/3d/' + url + '/' + url + '.glb', import.meta.url);
    return new Response(Uint8Array.from(await readFile(path)));
}
