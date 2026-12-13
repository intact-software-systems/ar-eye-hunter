import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Scene } from '@babylonjs/core/scene.js';
import {
    expect,
    it,
    vi
} from 'vitest';

import { AdaptiveModels } from '../../game-assets/adaptive-models.ts';
import {
    createEnvironmentCube,
    environmentCubeSize,
    environmentIntensity
} from '../../game-assets/environment-cube.ts';

import { replayFrames } from './replay-frames.ts';

const palette = { sky: '#0044ff', ground: '#8c000c', key: '#00ff00' };

it('places the authored sky above the horizon and ground below on all four sides', () => {
    const faces = createEnvironmentCube(palette);
    expect(faces).toHaveLength(6);
    for (const face of faces) {
        expect(face.byteLength).toBe(16 * 16 * 4);
    }
    const middle = 4 * (8 * environmentCubeSize + 8);
    const sky = [0, 68, 255, 255];
    const ground = [140, 0, 12, 255];
    expect([...faces[2].slice(middle, middle + 4)]).toEqual(sky);
    expect([...faces[3].slice(middle, middle + 4)]).toEqual(ground);
    for (const face of [faces[0], faces[1], faces[4], faces[5]]) {
        expect([...face.slice(0, 4)]).toEqual(sky);
        expect([...face.slice(-4)]).toEqual(ground);
        expect(face[middle - 4 * environmentCubeSize + 1]).toBeGreaterThan(240);
    }
});

it('uploads once per Ultra palette, releases on downgrade and restores the previous intensity', () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    const { engine, scene, camera, models, upload } = new ReflectionScene();
    try {
        scene.environmentIntensity = 0.4;
        models.setEnvironment(palette);
        expect(models.quality).toBe('ultra');
        models.update(camera, 0);
        expect(upload).not.toHaveBeenCalled();

        models.setQuality('ultra');
        models.update(camera, 0);
        const cube = scene.environmentTexture;
        expect(cube?.gammaSpace).toBe(false);
        expect(cube?.getInternalTexture()?.generateMipMaps).toBe(true);
        expect(scene.environmentIntensity).toBe(environmentIntensity);
        models.update(camera, 0);
        expect(upload).toHaveBeenCalledTimes(1);

        models.setEnvironment({ ...palette, sky: '#ffffff' });
        models.update(camera, 0);
        expect(upload).toHaveBeenCalledTimes(2);
        expect(upload.mock.calls[1][0]).not.toEqual(upload.mock.calls[0][0]);
        expect(scene.textures).not.toContain(cube);
        const replacement = scene.environmentTexture;
        models.setQuality('high');
        models.update(camera, 0);
        expect(scene.textures).not.toContain(replacement);
        expect(scene.environmentTexture).toBeNull();
        expect(scene.environmentIntensity).toBe(0.4);

        models.setQuality('ultra');
        models.update(camera, 0);
        const last = scene.environmentTexture;
        expect(last).toBeTruthy();
        models.dispose();
        expect(scene.textures).not.toContain(last);
        expect(scene.environmentTexture).toBeNull();
        expect(scene.environmentIntensity).toBe(0.4);
    }
    finally {
        engine.dispose();
        vi.unstubAllGlobals();
    }
});

it('releases and recreates the Ultra cube as measured draw spacing changes', () => {
    const { engine, scene, camera, models } = new ReflectionScene();
    try {
        models.setEnvironment(palette);
        models.setQuality('ultra');
        models.update(camera, 0);
        const original = scene.environmentTexture;
        expect(original).toBeTruthy();
        for (let i = 0; i < 40; i++) {
            models.update(camera, 0.05);
        }
        expect(scene.environmentTexture).toBe(original);
        replayFrames(models, 40, 50);
        models.update(camera, 0);
        expect(scene.environmentTexture).toBeNull();
        expect(scene.textures).not.toContain(original);

        replayFrames(models, 120, 33.4);
        models.update(camera, 0);
        expect(scene.environmentTexture).toBeTruthy();
        expect(scene.environmentTexture).not.toBe(original);
    }
    finally {
        engine.dispose();
    }
});

it('leaves unsupported devices and scenes with their own environment alone', () => {
    const { engine, scene, camera, models, upload } = new ReflectionScene();
    try {
        models.setQuality('ultra');
        models.update(camera, 0);
        engine.getCaps().textureLOD = false;
        models.setEnvironment(palette);
        models.update(camera, 0);
        expect(upload).not.toHaveBeenCalled();

        engine.getCaps().textureLOD = true;
        const external = new Texture(null, scene);
        scene.environmentTexture = external;
        models.setQuality('high');
        models.update(camera, 0);
        models.setQuality('ultra');
        models.update(camera, 0);
        expect(upload).not.toHaveBeenCalled();
        expect(scene.environmentTexture).toBe(external);

        scene.environmentTexture = null;
        models.setEnvironment({ ...palette, key: '#ffff00' });
        models.update(camera, 0);
        const owned = scene.environmentTexture;
        expect(owned).toBeTruthy();
        scene.environmentTexture = external;
        scene.environmentIntensity = 0.3;
        models.dispose();
        expect(scene.textures).not.toContain(owned);
        expect(scene.environmentTexture).toBe(external);
        expect(scene.environmentIntensity).toBe(0.3);
    }
    finally {
        engine.dispose();
    }
});

it('honours a device quality cap and releases a live cube with the scene', () => {
    const capped = new ReflectionScene(2048);
    const capable = new ReflectionScene();
    try {
        for (const { models, camera } of [capped, capable]) {
            models.setEnvironment(palette);
            models.setQuality('ultra');
            models.update(camera, 0);
        }
        expect(capped.upload).not.toHaveBeenCalled();
        const cube = capable.scene.environmentTexture;
        expect(cube).toBeTruthy();
        capable.scene.dispose();
        expect(capable.scene.environmentTexture).toBeNull();
        expect(capable.scene.environmentIntensity).toBe(1);
    }
    finally {
        capped.engine.dispose();
        capable.engine.dispose();
    }
});

class ReflectionScene {
    readonly engine = new NullEngine();
    readonly scene = new Scene(this.engine);
    readonly camera = new FreeCamera('eye', Vector3.Zero(), this.scene);
    readonly models: AdaptiveModels;
    readonly upload;

    constructor(maxTextureSize = 4096) {
        const { engine, scene } = this;
        engine.getCaps().maxTextureSize = maxTextureSize;
        engine.getCaps().textureLOD = true;
        vi.spyOn(engine, 'version', 'get').mockReturnValue(2);
        // NullEngine has no WebGL cube upload. Back the real Babylon texture with its in-memory equivalent.
        this.upload = vi.spyOn(engine, 'createRawCubeTexture').mockImplementation(
            (faces, size, format, type, mipmaps, invertY, sampling) =>
                engine.createRawTexture(faces?.[0] ?? null, size, size, format, mipmaps, invertY, sampling, null, type)
        );
        this.models = new AdaptiveModels(scene, {
            files: {},
            baseUrl: '',
            quality: 'auto',
            fetch,
            requestRedraw: () => {}
        });
    }
}
