import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { expect, it } from 'vitest';

import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { Wildlife } from '../../../../../apps/fjordfall/src/scene/wildlife/wildlife.ts';
import { starterTerrain } from '../../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../../game-assets/three/three-rigid-models.ts';

const files = { 'fjord-wildlife': [{ file: 'fjord-wildlife.glb', bytes: 184948, textureSize: 0, textureBytes: 0, heightMetres: 2.81, clipSeconds: {} }] };
const terrain = starterTerrain('Snowlands');
const frame = new SoloPlay({ ...createWorld('hills'), terrain }).advance(0, idleInput);
const view: Wildlife.View = { frame, terrain, flowers: [], level: 2, reduced: false, night: false, companion: undefined };

it('uses painted geometry from all four animal silhouettes and releases the final reservation on teardown', async () => {
    const baseUrl = '../../../../../assets/3d/fjord-wildlife/';
    const models = new ThreeRigidModels({
        files,
        baseUrl,
        parse: parseRigidModel,
        fetch: async (path) => new Response(Uint8Array.from(await readFile(new URL(String(path), import.meta.url))))
    });
    const ready = Promise.withResolvers<void>();
    const wildlife = new Wildlife(models, ready.resolve);
    const lease = new AbortController();
    try {
        wildlife.draw(view);
        const { right } = await models.read('fjord-wildlife', 0, lease.signal);
        expect(right).toBeDefined();
        await ready.promise;
        const disposed = new Set<string>();
        for (const name of ['Rabbit', 'Puffin', 'Fish', 'Whale']) {
            const source = right!.root.getObjectByName(name);
            const model = wildlife.root.getObjectByName(name);
            if (!(source instanceof THREE.Mesh) || !(model instanceof THREE.Mesh)) {
                throw new Error('Missing animal ' + name);
            }
            expect(model.geometry).toBe(source.geometry);
            source.geometry.addEventListener('dispose', () => disposed.add(name));
        }
        lease.abort();
        expect(disposed.size).toBe(0);
        wildlife.dispose();
        await Promise.resolve();
        expect(disposed.size).toBe(4);
    }
    finally {
        lease.abort();
        wildlife.dispose();
    }
});

it('cancels loading when the scene closes before delivery', async () => {
    const response = Promise.withResolvers<Response>();
    const models = new ThreeRigidModels({
        files,
        baseUrl: '',
        parse: parseRigidModel,
        fetch: async (_file, init) => {
            init?.signal?.addEventListener('abort', () => response.resolve(new Response(undefined, { status: 408 })));
            return response.promise;
        }
    });
    const wildlife = new Wildlife(models, () => {
        throw new Error('Abandoned redraw');
    });
    wildlife.draw(view);
    wildlife.dispose();
    expect((await response.promise).status).toBe(408);
});
