import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { expect, it } from 'vitest';

import { AdaptiveModels } from '../../game-assets/adaptive-models.ts';
import { ExplorerOutfit } from '../../game-assets/explorer-outfit.ts';
import { placeExplorer } from '../../game-assets/place-explorer.ts';

import { ModelScene } from './model-scene.ts';
import { prepareModelLevels } from './prepare-model-levels.ts';

it.each(['rallar-explorer', 'rallar-scout'] as const)('changes accessories on %s through loading, hiding and switching detail', async (id) => {
    const levels = await prepareModelLevels(id);
    const fixture = new ModelScene(new Map(levels.map((level, index) => [String(index), level])));
    const { scene, parent, engine } = fixture;
    try {
        engine.getCaps().maxTextureSize = 4096;
        const camera = new FreeCamera('camera', new Vector3(0, 0.94, 0), scene);
        parent.position.z = 2;
        const ready = Promise.withResolvers<void>();
        const models = new AdaptiveModels(scene, {
            baseUrl: '',
            files: { [id]: levels.map(({ textureSize, clipSeconds }, index) => ({ file: String(index), heightMetres: 1.879, textureSize, clipSeconds })) },
            quality: 'ultra',
            fetch: async (url) => {
                await ready.promise;
                return fixture.response(String(url));
            },
            requestRedraw: () => {}
        });
        const actor = placeExplorer(models, parent, id);
        const outfit = new ExplorerOutfit(actor, scene);
        models.update(camera, 0);

        const initial = new Set(parent.getChildMeshes());
        outfit.update({ headlamp: true, shoulderGuard: false });
        const removed = parent.getChildMeshes().find((mesh) => !initial.has(mesh))!;
        expect(removed.isEnabled()).toBe(false);
        const removedMaterial = removed.material!;
        outfit.update({ headlamp: false, shoulderGuard: true });
        expect(removed.isDisposed()).toBe(true);
        expect(scene.materials).not.toContain(removedMaterial);
        const guard = parent.getChildMeshes().find((mesh) => !initial.has(mesh))!;

        ready.resolve();
        await expect.poll(() => actor.level).toBe(0);
        expect(guard.parent).toBe(actor.model!.joint('Arm.L'));
        const elapsedSeconds = levels[0].clipSeconds.Interact / 2 + 0.01;
        actor.update({ speed: 1.5, elapsedSeconds, action: 'Interact' });
        models.update(camera, elapsedSeconds);
        const rig = actor.model!;
        const grip = rig.joint('Grip.R')!.getChildMeshes()[0];
        const stride = rig.joint('Thigh.L')!.computeWorldMatrix(true).clone();
        outfit.update({ headlamp: true, shoulderGuard: true });
        const [lamp] = rig.joint('Head')!.getChildMeshes();
        expect(lamp.isEnabled()).toBe(true);
        expect(lamp.isPickable || guard.isPickable).toBe(false);
        expect(actor.model).toBe(rig);
        expect(actor.interactions).toBe(1);
        expect(actor.baseClip).toBe('Walk');
        expect(rig.joint('Thigh.L')!.computeWorldMatrix(true).equals(stride)).toBe(true);

        camera.position.x = 100;
        models.update(camera, 0);
        expect(lamp.isEnabled() || guard.isEnabled()).toBe(false);
        outfit.update({ headlamp: true, shoulderGuard: true });
        camera.position.x = 0;
        models.setQuality('low');
        models.update(camera, 0);
        await expect.poll(() => actor.level).toBe(levels.length - 1);
        expect(lamp.parent).toBe(actor.model!.joint('Head'));
        expect(guard.parent).toBe(actor.model!.joint('Arm.L'));
        expect(grip.parent).toBe(actor.model!.joint('Grip.R'));
        expect(actor.interactions).toBe(1);

        const materials = [lamp.material, guard.material];
        outfit.update({ headlamp: true, shoulderGuard: false });
        expect(guard.isDisposed()).toBe(true);
        expect(lamp.isEnabled()).toBe(true);
        actor.dispose();
        expect(lamp.isDisposed()).toBe(true);
        for (const material of materials) {
            expect(scene.materials).not.toContain(material);
        }
    }
    finally {
        engine.dispose();
    }
});
