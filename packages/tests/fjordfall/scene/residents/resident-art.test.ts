import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import {
    expect,
    it
} from 'vitest';

import { ResidentActor } from '../../../../../apps/fjordfall/src/scene/residents/resident-actor.ts';
import { parseRigidModel, ThreeRigidModels } from '../../../../game-assets/three/three-rigid-models.ts';

const assets = ['feather-wing', 'spoke-wheel', 'striped-fin', 'pebble-eye'];
const files = Object.fromEntries(assets.map((file) => [file, [{ file, bytes: 50000, textureBytes: 0, textureSize: 0, heightMetres: 1, clipSeconds: {} }]]));

async function readModel(file: RequestInfo | URL) {
    const path = new URL(`../../../../../assets/3d/${file}/${file}.glb`, import.meta.url);
    return new Response(Uint8Array.from(await readFile(path)));
}

it.each(['Kite', 'Bramble', 'Skim', 'Tumble', 'Glim'] as const)('keeps %s inside the site with real art, including the reduced-motion pose', async (name) => {
    const models = new ThreeRigidModels({ files, baseUrl: '', fetch: readModel, parse: parseRigidModel });
    const actor = new ResidentActor(name);
    try {
        await Promise.all([actor.load(models, () => {}), actor.face.load(models, () => {})]);
        const art = new THREE.Box3();
        const movingArt = new THREE.Box3();
        actor.root.traverseVisible((node) => {
            if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshStandardMaterial) {
                art.expandByObject(node, true);
                if (!actor.face.root.getObjectById(node.id)) {
                    movingArt.expandByObject(node, true);
                }
            }
        });
        expect(art.isEmpty()).toBe(false);
        if (name === 'Kite' || name === 'Bramble' || name === 'Skim') {
            expect(movingArt.isEmpty()).toBe(false);
        }
        const still = new THREE.Box3().setFromObject(actor.root, true);
        const occupied = still.clone();
        for (let tick = 0; tick <= 120; tick++) {
            actor.react({ tick, elapsed: tick, reduced: false, night: false });
            occupied.expandByObject(actor.root, true);
        }
        expect(occupied.min.x).toBeGreaterThanOrEqual(-1.001);
        expect(occupied.min.z).toBeGreaterThanOrEqual(-1.001);
        expect(occupied.max.x).toBeLessThanOrEqual(1.001);
        expect(occupied.max.z).toBeLessThanOrEqual(1.001);
        actor.react({ tick: 150, elapsed: 70, reduced: true, night: false });
        expect(new THREE.Box3().setFromObject(actor.root, true)).toEqual(still);
    }
    finally {
        actor.dispose();
    }
});

it('cancels pending art on teardown without redrawing an abandoned scene', async () => {
    const pending = Promise.withResolvers<Response>();
    const models = new ThreeRigidModels({ files, baseUrl: '', fetch: async () => pending.promise, parse: parseRigidModel });
    const actor = new ResidentActor('Kite');
    const staleFrames: string[] = [];
    const redraw = () => staleFrames.push(actor.root.uuid);
    const flight = actor.load(models, redraw);
    actor.dispose();
    actor.dispose();
    pending.resolve(await readModel('feather-wing'));
    await flight;
    expect(staleFrames).toEqual([]);
});
