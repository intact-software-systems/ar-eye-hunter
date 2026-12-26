import * as THREE from 'three';
import {
    expect,
    it
} from 'vitest';
import { recordDisposals } from './record-disposals.ts';

import { ThreeRigidModels } from '../../../game-assets/three/three-rigid-models.ts';

function createFixture() {
    const scene = new THREE.Group();
    const material = new THREE.MeshStandardMaterial();
    material.map = new THREE.Texture();
    material.map.colorSpace = THREE.SRGBColorSpace;
    material.roughnessMap = material.map;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
    mesh.name = 'Core';
    scene.add(mesh);
    const track = new THREE.NumberKeyframeTrack('Core.position[x]', [0, 6], [0, 12]);
    const model = { scene, animations: [new THREE.AnimationClip('Orbit', 6, [track])] };
    const level = {
        file: 'beacon.glb',
        heightMetres: 3,
        textureSize: 32,
        textureBytes: 1024,
        bytes: 2,
        clipSeconds: { Orbit: 6 }
    };
    const downloads: string[] = [];
    const fetch = async (url: RequestInfo | URL) => {
        downloads.push(String(url));
        return new Response('ok');
    };
    const files = { beacon: [level, { ...level, file: 'small.glb' }] };
    const models = new ThreeRigidModels({ files, baseUrl: '/game/', fetch, parse: async () => model });
    return { scene, mesh, model, models, fetch, files, downloads };
}

it('shares geometry and colour maps, isolating motion, tint and instance lifetime', async () => {
    const { models, downloads, mesh } = createFixture();
    const first = new AbortController();
    const second = new AbortController();
    const disposed = recordDisposals(mesh.geometry);
    const [a, b] = await Promise.all([models.read('beacon', 0, first.signal), models.read('beacon', 0, second.signal)]);
    expect(downloads).toEqual(['/game/beacon.glb']);
    const left = a.right!;
    const right = b.right!;
    left.pose('Orbit', .25, 0xff0000);
    right.pose('Orbit', .75, 0x00ff00);
    const red = left.root.getObjectByName('Core');
    const green = right.root.getObjectByName('Core');
    if (!(red instanceof THREE.Mesh && green instanceof THREE.Mesh)) {
        throw new Error('Both instances must contain the animated core');
    }
    expect(red.position.x).toBeCloseTo(3);
    expect(green.position.x).toBeCloseTo(9);
    expect(red.material.color.getHex()).toBe(0xff0000);
    expect(green.material.color.getHex()).toBe(0x00ff00);
    expect(red.geometry).toBe(green.geometry);
    expect(red.material.map).toBe(green.material.map);
    expect(red.material.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(red.material.roughnessMap.colorSpace).toBe(THREE.NoColorSpace);
    left.dispose();
    first.abort();
    expect(disposed).toEqual([]);
    right.pose('Orbit', .5, 0xffffff);
    expect(green.position.x).toBeCloseTo(6);
    second.abort();
    right.dispose();
    await Promise.resolve();
    expect(disposed).toEqual([mesh.geometry.uuid]);
});

it('releases late parse results and rejects unselected files before fetching', async () => {
    const { files, fetch, model, mesh, downloads } = createFixture();
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<typeof model>();
    const models = new ThreeRigidModels({
        files,
        baseUrl: '/',
        fetch,
        parse: () => {
            started.resolve();
            return pending.promise;
        }
    });
    const controller = new AbortController();
    expect((await models.read('../external', 0, controller.signal)).left).toBeInstanceOf(Error);
    expect(downloads).toEqual([]);
    const texture = mesh.material.map!;
    const disposed = recordDisposals(texture);
    const load = models.read('beacon', 1, controller.signal);
    await started.promise;
    controller.abort();
    pending.resolve(model);
    expect((await load).left?.name).toBe('AbortError');
    expect(disposed).toEqual([texture.uuid]);
});

it('recolours a rigid part without an authored clip, preserving its base colour', async () => {
    const { models, model, mesh } = createFixture();
    model.animations.length = 0;
    mesh.material.color.setHex(0x8099ff);
    const lifetime = new AbortController();
    const instance = (await models.read('beacon', 0, lifetime.signal)).right!;
    const part = instance.root.getObjectByName('Core');
    if (!(part instanceof THREE.Mesh)) {
        throw new Error('Missing rigid part');
    }
    instance.tint(0x00ff00);
    expect(part.material.color.getHex()).toBe(0x009900);
    instance.tint(0xff00ff);
    expect(part.material.color.getHex()).toBe(0x8000ff);
    expect(mesh.material.color.getHex()).toBe(0x8099ff);
    lifetime.abort();
});
