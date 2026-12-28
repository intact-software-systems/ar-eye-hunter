import * as THREE from 'three';
import {
    expect,
    it,
    vi
} from 'vitest';

import { LostLighthouse } from '../../../../../apps/fjordfall/src/scene/landscape/lost-lighthouse.ts';
import { ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

const level = { file: 'beacon.glb', bytes: 2, heightMetres: 2.93, textureSize: 256, textureBytes: 1024, clipSeconds: { Orbit: 6 } };
const files = { 'atlas-beacon': [level] };

function createBeacon() {
    const scene = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.name = 'Lamp';
    scene.add(mesh);
    const track = new THREE.NumberKeyframeTrack('Lamp.rotation[y]', [0, 6], [0, Math.PI * 2]);
    return { scene, animations: [new THREE.AnimationClip('Orbit', 6, [track])] };
}

function visibleLight(lighthouse: LostLighthouse) {
    const bounds = new THREE.Box3();
    const warmWindows = new THREE.Box3();
    lighthouse.root.updateMatrixWorld();
    lighthouse.root.traverseVisible((node) => {
        if (node instanceof THREE.Mesh) {
            bounds.expandByObject(node, true);
            const material = node.material;
            if (material instanceof THREE.MeshBasicMaterial && material.color.r > material.color.b) {
                warmWindows.expandByObject(node, true);
            }
        }
    });
    return { bounds, warmWindows };
}

it('keeps the pier and tower visible on Low and lights both with a sweeping or steady beam', () => {
    const models = new ThreeRigidModels({ files: {}, baseUrl: '/', fetch, parse: async () => createBeacon() });
    const lighthouse = new LostLighthouse(models, vi.fn());
    const frame = { tick: 0, level: 0, reduced: false, powered: false };
    lighthouse.play(frame);
    const dark = visibleLight(lighthouse);
    expect(dark.bounds.max.y).toBeGreaterThan(10);
    expect(dark.bounds.max.z).toBeCloseTo(4, 0);
    expect(dark.warmWindows.isEmpty()).toBe(true);

    const lit = { ...frame, powered: true };
    lighthouse.play(lit);
    const east = visibleLight(lighthouse);
    expect(east.warmWindows.max.z).toBeGreaterThan(3.5);
    expect(east.warmWindows.max.y).toBeGreaterThan(6);
    expect(east.bounds.max.x).toBeGreaterThan(15);
    lighthouse.play({ ...lit, tick: 90 });
    expect(visibleLight(lighthouse).bounds.min.z).toBeLessThan(-15);
    lighthouse.play({ ...lit, tick: 90, reduced: true });
    expect(visibleLight(lighthouse)).toEqual(east);
    lighthouse.play(frame);
    expect(visibleLight(lighthouse)).toEqual(dark);
    lighthouse.dispose();
});

it('samples the latest phase after loading, freezes the authored orbit, and releases the model on Low', async () => {
    const loaded = Promise.withResolvers<void>();
    const beacon = createBeacon();
    const released = Promise.withResolvers<void>();
    const lamp = beacon.scene.getObjectByName('Lamp');
    if (!(lamp instanceof THREE.Mesh)) {
        throw new Error('Missing lamp in fixture');
    }
    lamp.geometry.addEventListener('dispose', () => released.resolve());
    const models = new ThreeRigidModels({ files, baseUrl: '/', fetch: async () => new Response('ok'), parse: async () => beacon });
    const lighthouse = new LostLighthouse(models, loaded.resolve);
    const frame = { tick: 0, level: 3, reduced: false, powered: true };
    lighthouse.play(frame);
    lighthouse.play({ ...frame, tick: 450 });
    await loaded.promise;
    const crown = lighthouse.root.getObjectByName('Lamp');
    expect(crown?.rotation.y).toBeCloseTo(Math.PI / 2);
    lighthouse.play({ ...frame, tick: 500, reduced: true });
    expect(crown?.rotation.y).toBeCloseTo(0);
    lighthouse.play({ ...frame, level: 0 });
    await released.promise;
    expect(lighthouse.root.getObjectByName('Lamp')).toBeUndefined();
    expect(visibleLight(lighthouse).bounds.max.x).toBeGreaterThan(15);
    lighthouse.dispose();
});

it('detaches and cancels a pending lantern download when leaving the world', async () => {
    const started = Promise.withResolvers<AbortSignal>();
    const models = new ThreeRigidModels({
        files,
        baseUrl: '/',
        fetch: async (_, init) => {
            if (init?.signal) {
                started.resolve(init.signal);
            }
            return new Response('ok');
        },
        parse: async () => createBeacon()
    });
    const lighthouse = new LostLighthouse(models, vi.fn());
    const scene = new THREE.Scene();
    scene.add(lighthouse.root);
    lighthouse.play({ tick: 0, level: 3, reduced: false, powered: true });
    const signal = await started.promise;
    lighthouse.dispose();
    expect(signal.aborted).toBe(true);
    expect(scene.children).toHaveLength(0);
});
