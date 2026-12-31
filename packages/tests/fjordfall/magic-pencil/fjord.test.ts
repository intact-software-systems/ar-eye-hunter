import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { expect, it, vi } from 'vitest';

import { Fjord } from '../../../../apps/fjordfall/magic-pencil/fjord.ts';

it('keeps the landing level with the explorer and the channel clear across resizes without downloaded scenery', async () => {
    const fjord = new Fjord();
    const download = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 503 }));
    await fjord.load();
    download.mockRestore();

    for (const [width, height] of [[10.5, 23], [23, 10.5]]) {
        fjord.frame(width, height);
        fjord.pose(2);
        fjord.model.updateMatrixWorld();
        expect(surface(fjord, 0, 3.38)).toBeCloseTo(0.22);
        expect(surface(fjord, 0, 3.95)).toBeCloseTo(0.22);
        expect(surface(fjord, 0, height / 1.348)).toBeCloseTo(0.22);
        expect(surface(fjord, 0, 3.3)).toBeUndefined();
        for (const side of [-1, 1]) {
            expect(surface(fjord, side * width * 0.42, -height * 0.38)).toBeGreaterThan(0);
            expect(surface(fjord, side * width * 0.47, height * 0.68)).toBeGreaterThan(0);
            expect(surface(fjord, side * 4.5, -3)).toBeUndefined();
            expect(surface(fjord, side * 4.5, 2.7)).toBeUndefined();
        }
    }
});

function surface(fjord: Fjord, x: number, z: number) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, 10, z), new THREE.Vector3(0, -1, 0));
    return ray.intersectObject(fjord.model)[0]?.point.y;
}

vi.mock('../../../../apps/fjordfall/src/scene/model-source.ts', async (original) => {
    const { modelSource } = await original<typeof import('../../../../apps/fjordfall/src/scene/model-source.ts')>();
    const bytes = readFileSync(new URL('../../../../assets/3d/fjord-landmarks/fjord-landmarks.glb', import.meta.url));
    const level = {
        file: 'data:model/gltf-binary;base64,' + bytes.toString('base64'),
        bytes: bytes.length,
        heightMetres: 8.18,
        textureBytes: 0,
        textureSize: 0,
        clipSeconds: {}
    };
    return { modelSource: { ...modelSource, baseUrl: '', files: { 'fjord-landmarks': [level] } } };
});

it('places the high beacon on the west side, a village opposite, and lanterns on both landing posts', async () => {
    const fjord = new Fjord();
    fjord.frame(10.5, 23);
    await fjord.load();
    fjord.model.updateMatrixWorld();
    expect(surface(fjord, -3.9, -8.7)).toBeGreaterThan(1.9);
    expect(surface(fjord, 4.2, -8.85)).toBeGreaterThan(0.75);
    expect(surface(fjord, -1.04, 3.55)).toBeGreaterThan(0.9);
    expect(surface(fjord, 1.04, 3.55)).toBeGreaterThan(0.9);
    fjord.dispose();
});
