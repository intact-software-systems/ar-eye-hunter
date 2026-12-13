import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import {
    expect,
    it,
    vi
} from 'vitest';

import { AdaptiveModels } from '../../game-assets/adaptive-models.ts';

import { ModelScene } from './model-scene.ts';
import { prepareModelLevels, toModelLevels } from './prepare-model-levels.ts';
import { replayFrames } from './replay-frames.ts';

it('keeps a bounded local caster set on explicit Ultra and restores the floor when leaving it', async () => {
    const levels = await prepareModelLevels('signal-pillar');
    const fixture = new ModelScene(new Map(levels.map((level, index) => [String(index), level])));
    const { scene, engine, parent } = fixture;
    try {
        const camera = new FreeCamera('camera', new Vector3(0, 1, 0), scene);
        const key = new DirectionalLight('sun', new Vector3(0.55, -0.65, 0.76), scene);
        const initial = key.position.clone();
        const floor = MeshBuilder.CreateGround('floor', { width: 120, height: 120 }, scene);
        const material = new StandardMaterial('grid', scene);
        material.emissiveColor.set(1, 1, 1);
        floor.material = material;
        engine.getCaps().maxTextureSize = 4096;
        vi.spyOn(engine, 'version', 'get').mockReturnValue(2);
        const models = new AdaptiveModels(scene, {
            baseUrl: '',
            files: { pillar: toModelLevels(levels, 4.8) },
            quality: 'ultra',
            fetch: async (url) => fixture.response(String(url)),
            requestRedraw: () => {}
        });
        models.addShadowFloor(floor, { material, diffuse: 0.67, emissive: 0.14 });
        const shadedFloor = MeshBuilder.CreateGround('shaded floor', {}, scene);
        shadedFloor.receiveShadows = true;
        models.addShadowFloor(shadedFloor);
        parent.position.z = 2;
        const pillar = models.place('pillar', parent);
        models.update(camera, 0);
        await expect.poll(() => pillar.level).toBe(0);
        models.update(camera, 0);
        expect(floor.receiveShadows).toBe(false);
        engine.getCaps().depthTextureExtension = true;
        models.setQuality('auto');
        models.update(camera, 0);
        expect(key.getShadowGenerator()).toBeNull();
        models.setQuality('ultra');
        models.update(camera, 0);
        expect(floor.receiveShadows).toBe(true);
        expect(material.emissiveColor.r).toBeCloseTo(0.14);
        const map = key.getShadowGenerator()!.getShadowMap()!;
        expect(map.renderList?.some((mesh) => mesh.isDescendantOf(pillar.model!))).toBe(true);

        replayFrames(models, 40, 50);
        models.update(camera, 0);
        await expect.poll(() => pillar.level).toBe(1);
        expect(floor.receiveShadows).toBe(false);

        replayFrames(models, 120, 33.4);
        models.update(camera, 0);
        await expect.poll(() => pillar.level).toBe(0);
        expect(floor.receiveShadows).toBe(true);
        const restored = key.getShadowGenerator()!.getShadowMap()!;
        const old = pillar.model!;
        parent.position.z = 9;
        models.update(camera, 0);
        await expect.poll(() => pillar.model !== old).toBe(true);
        models.update(camera, 0);
        expect(restored.renderList?.some((mesh) => mesh.isDescendantOf(pillar.model!))).toBe(true);
        expect(restored.renderList?.some((mesh) => mesh.isDisposed())).toBe(false);

        const positions = Array.from({ length: 20 }, () => new TransformNode('pillar', scene));
        const others = positions.map((position, i) => {
            position.position.z = 3 + i / 2;
            return models.place('pillar', position);
        });
        models.update(camera, 0);
        await expect.poll(() => others).toMatchObject(others.map(() => ({ model: expect.anything() })));
        models.update(camera, 0);
        expect(restored.renderList).toHaveLength(16);
        parent.position.z = 36;
        models.update(camera, 0);
        expect(restored.renderList?.some((mesh) => mesh.isDescendantOf(parent))).toBe(false);
        const previous = key.position.clone();
        camera.position.z = 28;
        models.update(camera, 0);
        expect(key.position.z - previous.z).toBeCloseTo(28);
        expect(restored.renderList?.length).toBeGreaterThan(0);
        expect(restored.renderList?.every((mesh) => mesh.isDescendantOf(parent))).toBe(true);
        camera.position.x = 100;
        models.update(camera, 0);
        expect(restored.renderList).toHaveLength(0);
        camera.position.x = 0;
        models.setQuality('high');
        models.update(camera, 0);
        expect(key.getShadowGenerator()).toBeNull();
        expect(key.position.equals(initial)).toBe(true);
        expect(floor.receiveShadows).toBe(false);
        expect(shadedFloor.receiveShadows).toBe(true);
        expect(material.emissiveColor.r).toBe(1);
        models.setQuality('ultra');
        models.update(camera, 0);
        expect(floor.receiveShadows).toBe(true);
        models.dispose();
        expect(floor.receiveShadows).toBe(false);
        expect(shadedFloor.receiveShadows).toBe(true);
        expect(key.getShadowGenerator()).toBeNull();
    }
    finally {
        fixture.engine.dispose();
    }
});
