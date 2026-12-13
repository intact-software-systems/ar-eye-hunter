import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Scene } from '@babylonjs/core/scene.js';
import {
    beforeAll,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import type { PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';
import { AdaptiveModels } from '../../game-assets/adaptive-models.ts';
import { placeExplorer } from '../../game-assets/place-explorer.ts';

import { prepareModelLevels, toModelLevels } from './prepare-model-levels.ts';

let scene: Scene;
let camera: FreeCamera;
let parent: TransformNode;
let levels: PreparedAssetLevel[];
let models: AdaptiveModels;
let downloads: string[];
let redraws: number;

beforeAll(async () => {
    levels = await prepareModelLevels('rallar-explorer');
});

beforeEach(() => {
    const engine = new NullEngine();
    engine.getCaps().maxTextureSize = 8192;
    scene = new Scene(engine);
    camera = new FreeCamera('camera', new Vector3(0, 0.94, 0), scene);
    camera.minZ = 0.1;
    camera.fov = Math.PI / 2;
    parent = new TransformNode('owner', scene);
    parent.position.z = 0.8;
    downloads = [];
    redraws = 0;
    models = createModels(async (url) => response(Number(String(url).slice(-1))));
    return () => engine.dispose();
});

function createModels(fetch: typeof globalThis.fetch): AdaptiveModels {
    const explorer = toModelLevels(levels, 1.88, 'art/');
    const hero = { ...explorer[0], textureSize: 1024, clipSeconds: {} };
    return new AdaptiveModels(scene, {
        files: {
            hero: [hero],
            tiered: [hero, { ...explorer[1], textureSize: 512, clipSeconds: {} }],
            'rallar-explorer': explorer
        },
        baseUrl: '/nested/',
        quality: 'ultra',
        fetch: (url, init) => {
            downloads.push(String(url));
            return fetch(url, init);
        },
        requestRedraw: () => {
            redraws++;
        }
    });
}

function response(index: number): Response {
    return new Response(Uint8Array.from(levels[index].bytes));
}

it('projects the scaled owner into the camera viewport, suppresses jitter and wakes after culling', async () => {
    const placement = models.place('rallar-explorer', parent);
    parent.position.z = -5;
    models.update(camera, 0);
    expect(downloads).toEqual([]);
    parent.position.z = 2;
    models.update(camera, 0);
    await expect.poll(() => placement.level).toBe(1);
    expect(redraws).toBe(1);
    expect(models.diagnostics().placements[0].pixels).toBeCloseTo(120.32);
    parent.position.z = 2.28;
    models.update(camera, 0);
    expect(downloads).toEqual(['/nested/art/1']);
    camera.viewport.height = 0.5;
    models.update(camera, 0);
    await expect.poll(() => placement.level).toBe(2);
    parent.scaling.setAll(0.5);
    models.update(camera, 0);
    await expect.poll(() => placement.level).toBe(3);
    camera.position.x = 100;
    models.update(camera, 1);
    expect(placement.model?.isEnabled()).toBe(false);
    camera.position.x = 0;
    models.update(camera, 0);
    expect(placement.model?.isEnabled()).toBe(true);
    parent.dispose();
    expect(models.diagnostics().placements).toHaveLength(0);
    expect(scene.skeletons).toHaveLength(0);
});

it('retains the blended grip pose and clock when independent explorers cross detail bands', async () => {
    const other = new TransformNode('other', scene);
    other.position.z = 10;
    const near = models.place('rallar-explorer', parent);
    const far = models.place('rallar-explorer', other);
    models.update(camera, 0);
    await expect.poll(() => [near.level, far.level]).toEqual([0, 3]);
    const otherHeld = new TransformNode('other-held', scene);
    expect(near.attachItem('Grip.R', otherHeld)).toBe(true);
    const held = new TransformNode('held', scene);
    expect(far.attachItem('Grip.R', held)).toBe(true);
    for (let i = 0; i < 60; i++) {
        const speed = i < 12 ? 1.5 : 4;
        near.update({ speed, elapsedSeconds: 1 / 60 });
        far.update({ speed, elapsedSeconds: 1 / 60 });
        models.update(camera, 1 / 60);
    }
    const [close, distant] = models.diagnostics().placements;
    expect(close.samples).toBeGreaterThanOrEqual(60);
    expect(distant.samples).toBeLessThanOrEqual(16);
    for (const actor of [near, far]) {
        actor.update({ speed: 0, elapsedSeconds: 0.06, action: 'Jump' });
    }
    models.update(camera, 0.06);
    const previous = held.computeWorldMatrix(true).clone();
    const original = far.model;
    models.setQuality('low');
    models.update(camera, 0);
    await expect.poll(() => near.level).toBe(3);
    models.setQuality('ultra');
    parent.position.z = 10;
    other.position.z = 0.8;
    models.update(camera, 0);
    await expect.poll(() => far.level).toBe(0);
    expect(original?.isDisposed()).toBe(true);
    expect(held.parent).toBe(far.model?.joint('Grip.R'));
    expect(held.computeWorldMatrix(true).getTranslation().z).toBeCloseTo(previous.getTranslation().z - 9.2);
    expect(far.model?.clip).toBe('Jump');
    expect(otherHeld.parent).toBe(near.model?.joint('Grip.R'));
    expect(held.computeWorldMatrix(true).getTranslation().x).toBeCloseTo(otherHeld.computeWorldMatrix(true).getTranslation().x);
    expect(scene.skeletons).toHaveLength(2);
    expect(downloads).toEqual(['/nested/art/0', '/nested/art/3']);
    parent.setEnabled(false);
    const before = models.diagnostics().placements[0].samples;
    for (let i = 0; i < 30; i++) {
        models.update(camera, 1 / 60);
    }
    expect(models.diagnostics().placements[0].samples).toBe(before);
    parent.setEnabled(true);
    models.update(camera, 0);
    expect(near.model?.clip).toBe('Idle');
    expect(far.model?.clip).toBe('Idle');
    models.dispose();
    expect(scene.skeletons).toHaveLength(0);
    expect(scene.meshes).toHaveLength(0);
});

it('abandons superseded downloads and keeps the current actor after a corrupt replacement without retry storms', async () => {
    const slow = Promise.withResolvers<Response>();
    const cache = createModels(async (url) => {
        if (String(url).endsWith('/0')) {
            return slow.promise;
        }
        return String(url).endsWith('/3') ? response(3) : new Response('broken');
    });
    const actor = cache.place('rallar-explorer', parent);
    cache.update(camera, 0);
    await expect.poll(() => downloads.length).toBe(1);
    cache.setQuality('low');
    cache.update(camera, 0);
    await expect.poll(() => actor.level).toBe(3);
    slow.resolve(response(0));
    cache.setQuality('medium');
    cache.update(camera, 0);
    await expect.poll(() => actor.error).toBeInstanceOf(Error);
    for (let i = 0; i < 60; i++) {
        cache.update(camera, 1 / 60);
    }
    expect(actor.level).toBe(3);
    expect(scene.skeletons).toHaveLength(1);
    expect(downloads).toEqual(['/nested/art/0', '/nested/art/3', '/nested/art/2']);
    cache.setQuality('ultra');
    cache.update(camera, 0);
    await expect.poll(() => actor.level).toBe(0);
    expect(actor.error).toBeUndefined();
    expect(downloads).toEqual(['/nested/art/0', '/nested/art/3', '/nested/art/2', '/nested/art/0']);
});

it('cancels live downloads on scene destruction without waking the dead scene', async () => {
    const slow = Promise.withResolvers<Response>();
    const signals: AbortSignal[] = [];
    const cache = createModels(async (_, init) => {
        if (init?.signal) {
            signals.push(init.signal);
        }
        return slow.promise;
    });
    cache.place('rallar-explorer', parent);
    cache.update(camera, 0);
    await expect.poll(() => downloads.length).toBe(1);
    scene.dispose();
    expect(signals[0].aborted).toBe(true);
    slow.resolve(response(0));
    await slow.promise;
    expect(redraws).toBe(0);
    expect(cache.diagnostics().placements).toHaveLength(0);
});

it('recovers if the parent is disabled between draws while its initial download finishes', async () => {
    const first = models.place('rallar-explorer', parent);
    const other = new TransformNode('also waiting', scene);
    other.position.z = 0.8;
    const witness = models.place('rallar-explorer', other);
    models.update(camera, 0);
    parent.setEnabled(false);
    await expect.poll(() => witness.level).toBe(0);
    expect(first.model).toBeUndefined();
    parent.setEnabled(true);
    models.update(camera, 0);
    await expect.poll(() => first.level).toBe(0);
    expect(downloads).toHaveLength(1);
});

it('opens on the accepted movement and keeps its pose on an idle redraw', async () => {
    const actor = models.place('rallar-explorer', parent);
    actor.update({ speed: 4, elapsedSeconds: 0.1 });
    models.update(camera, 0.1);
    await expect.poll(() => actor.level).toBe(0);
    expect(actor.model?.clip).toBe('Run');
    models.update(camera, 0);
    expect(actor.model?.clip).toBe('Run');
});

it('suppresses a loaded model when no level fits the new texture cap and restores it without a download', async () => {
    const actor = models.place('hero', parent);
    models.update(camera, 0);
    await expect.poll(() => actor.level).toBe(0);
    models.setQuality('low');
    models.update(camera, 0);
    expect(actor.model?.isEnabled()).toBe(false);
    expect(models.diagnostics().placements[0].visible).toBe(false);
    models.setQuality('medium');
    models.update(camera, 0);
    expect(actor.model?.isEnabled()).toBe(true);
    expect(downloads).toHaveLength(1);
});

it('restores the current running pose when a camera-only redraw unculls an actor', async () => {
    const actor = models.place('rallar-explorer', parent);
    actor.update({ speed: 4, elapsedSeconds: 0.2 });
    models.update(camera, 0.2);
    await expect.poll(() => actor.level).toBe(0);
    const pose = actor.model?.joint('Grip.R')?.computeWorldMatrix(true).clone();
    camera.position.x = 100;
    models.update(camera, 0);
    camera.position.x = 0;
    models.update(camera, 0);
    expect(actor.model?.clip).toBe('Run');
    expect(actor.model?.joint('Grip.R')?.computeWorldMatrix(true).m).toEqual(pose?.m);
});

it.each([undefined, 'Interact'] as const)('preserves mid-stride switches with action %s during download, culling and detail changes', async (action) => {
    const slow = Promise.withResolvers<Response>();
    const waiting = createModels(async () => slow.promise);
    const delayed = waiting.place('rallar-explorer', parent);
    const visible = models.place('rallar-explorer', parent);
    const owner = new TransformNode('offscreen', scene);
    owner.position.copyFrom(parent.position);
    const hidden = models.place('rallar-explorer', owner);
    models.update(camera, 0);
    await expect.poll(() => [visible.level, hidden.level]).toEqual([0, 0]);

    owner.position.x = 100;
    for (const [index, speed] of [0, 1.5, 4, 1.5, 4, 1.5, 4].entries()) {
        const elapsedSeconds = speed ? 0.06 : 0.2;
        for (const actor of [visible, delayed, hidden]) {
            actor.update({
                speed,
                elapsedSeconds,
                direction: index < 5 ? -Math.PI / 2 : Math.PI / 2,
                action: index === 1 || index === 5 ? action : undefined,
                ground: { left: -0.08, right: index / 60 },
                reach: { x: 0.4, y: 1.1, z: 0.25 + index * 0.02 },
                gaze: { x: -index / 10, y: 1.6, z: 2 }
            });
        }
        models.update(camera, elapsedSeconds);
        waiting.update(camera, elapsedSeconds);
    }
    owner.position.x = 0;
    models.update(camera, 0);
    slow.resolve(response(0));
    await expect.poll(() => delayed.level).toBe(0);
    expect(delayed.model?.clip).toBe(action ?? 'Run');
    for (const name of ['Grip.R', 'Head', 'Foot.R']) {
        const reference = visible.model!.joint(name)!.computeWorldMatrix(true);
        for (const actor of [delayed, hidden]) {
            expect(actor.model?.joint(name)?.computeWorldMatrix(true).m).toEqual(reference.m);
        }
    }
    models.setQuality('low');
    models.update(camera, 0);
    await expect.poll(() => visible.level).toBe(3);
    for (const name of ['Grip.R', 'Head', 'Foot.R']) {
        expect(visible.model?.joint(name)?.computeWorldMatrix(true).m).toEqual(delayed.model!.joint(name)!.computeWorldMatrix(true).m);
    }
});

it('applies and removes support on a zero-time redraw even at distant sampling rates', async () => {
    parent.position.z = 10;
    const actor = models.place('rallar-explorer', parent);
    models.update(camera, 0);
    await expect.poll(() => actor.level).toBe(3);
    const foot = actor.model!.joint('Foot.L')!;
    const start = foot.computeWorldMatrix(true).getTranslation().y;
    for (const ground of [{ left: 0.09, right: 0 }, undefined]) {
        actor.update({ speed: 0, elapsedSeconds: 0, ground });
        models.update(camera, 0);
        expect(foot.computeWorldMatrix(true).getTranslation().y).toBeCloseTo(start + (ground?.left ?? 0), 5);
    }
});

it('counts each midpoint once even when a load, cull, detail switch or skipped pose spans it', async () => {
    const slow = Promise.withResolvers<Response>();
    const waiting = createModels(async () => slow.promise);
    const delayed = placeExplorer(waiting, parent);
    const reference = models.place('rallar-explorer', parent);
    models.place('rallar-explorer', parent);
    const owner = new TransformNode('distant', scene);
    owner.position.z = 10;
    const distant = models.place('rallar-explorer', owner);
    models.update(camera, 0);
    await expect.poll(() => [reference.level, distant.level]).toEqual([0, 3]);
    const midpoint = levels[0].clipSeconds.Interact / 2;

    const step = (elapsedSeconds: number, action?: 'Interact') => {
        for (const actor of [reference, distant, delayed]) {
            actor.update({ action, elapsedSeconds, speed: 1.5 });
        }
        models.update(camera, elapsedSeconds);
        waiting.update(camera, elapsedSeconds);
    };
    step(midpoint - 0.01, 'Interact');
    const samples = distant.model?.samples;
    step(0.02);
    expect(distant.model?.samples).toBe(samples);
    expect(models.diagnostics().placements.map((placement) => placement.interactions)).toEqual([1, 0, 1]);
    expect(delayed.interactions).toBe(1);

    step(0.1, 'Interact');
    owner.position.x = 100;
    models.setQuality('low');
    step(midpoint);
    await expect.poll(() => reference.level).toBe(3);
    expect(distant.model?.isEnabled()).toBe(false);
    expect([reference.interactions, distant.interactions, delayed.interactions]).toEqual([2, 2, 2]);
    step(1);
    owner.position.x = 0;
    slow.resolve(response(0));
    await expect.poll(() => delayed.level).toBe(0);
    models.update(camera, 0);
    waiting.update(camera, 0);
    expect([reference.interactions, distant.interactions, delayed.interactions]).toEqual([2, 2, 2]);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const light = delayed.model?.joint('Grip.R')?.getChildMeshes()[0];
    expect(light?.scaling.x).toBe(1);
});

it('pulses the held light only during the second half of Interact and releases it with the actor', async () => {
    const actor = placeExplorer(models, parent);
    models.update(camera, 0);
    await expect.poll(() => actor.level).toBe(0);
    const light = actor.model?.joint('Grip.R')?.getChildMeshes()[0];
    if (!light?.material) {
        throw new Error('Expected a held light');
    }
    const material = light.material;
    const half = levels[0].clipSeconds.Interact / 2;
    const scale = (elapsedSeconds: number, action?: 'Interact') => {
        actor.update({ action, elapsedSeconds, speed: 1.5 });
        models.update(camera, elapsedSeconds);
        scene.onBeforeRenderObservable.notifyObservers(scene);
        return light.scaling.x;
    };
    expect(light.isPickable).toBe(false);
    expect(light.checkCollisions).toBe(false);
    expect(scale(half / 2, 'Interact')).toBe(1);
    const peak = scale(half / 2);
    expect(peak).toBeGreaterThan(1);
    expect(scale(0)).toBe(peak);
    expect(scale(half / 2)).toBeLessThan(peak);
    expect(scale(half / 2)).toBe(1);
    expect(actor.interactions).toBe(1);
    actor.dispose();
    expect(light.isDisposed()).toBe(true);
    expect(scene.materials).not.toContain(material);
});

it('releases the held material once when the parent recursively disposes a still-loading explorer', () => {
    placeExplorer(models, parent);
    const material = parent.getChildMeshes()[0].material!;
    const dispose = vi.spyOn(material, 'dispose');
    parent.dispose(false, true);
    // interaction: recursive mesh cleanup must not double-release a Babylon material.
    expect(dispose).toHaveBeenCalledOnce();
});

it('advances the initial run phase across all accepted frames during a slow download', async () => {
    const slow = Promise.withResolvers<Response>();
    const waiting = createModels(async () => slow.promise);
    const actor = waiting.place('rallar-explorer', parent);
    const reference = models.place('rallar-explorer', parent);
    reference.update({ speed: 4, elapsedSeconds: 0.2 });
    models.update(camera, 0.2);
    for (let i = 0; i < 10; i++) {
        actor.update({ speed: 4, elapsedSeconds: 0.02 });
        waiting.update(camera, 0.02);
    }
    slow.resolve(response(0));
    await expect.poll(() => [actor.level, reference.level]).toEqual([0, 0]);
    const expected = reference.model?.joint('Grip.R')?.computeWorldMatrix(true).getTranslation();
    if (!expected) {
        throw new Error('Missing reference grip');
    }
    expect(actor.model?.joint('Grip.R')?.computeWorldMatrix(true).getTranslation().z).toBeCloseTo(expected.z, 5);
});

it.each([
    { clip: 'Walk', before: 4, landing: { speed: 0, elapsedSeconds: 0.5 }, step: { speed: 1.5, elapsedSeconds: 0.1 } },
    { clip: 'Run', before: 3, landing: { speed: 6, elapsedSeconds: 0.125 }, step: { speed: 6, elapsedSeconds: 0.125 } }
])('keeps $clip in phase when a jump ends before the model arrives', async ({ clip, before, landing, step }) => {
    const slow = Promise.withResolvers<Response>();
    const waiting = createModels(async () => slow.promise);
    const actor = waiting.place('rallar-explorer', parent);
    const reference = models.place('rallar-explorer', parent);
    models.update(camera, 0);
    await expect.poll(() => reference.level).toBe(0);
    for (
        const motion of [
            { action: 'Jump', speed: before, elapsedSeconds: 0.15 },
            { speed: before, elapsedSeconds: 0.35 },
            landing,
            step
        ] as const
    ) {
        for (const placement of [actor, reference]) {
            placement.update(motion);
        }
        models.update(camera, motion.elapsedSeconds);
        waiting.update(camera, motion.elapsedSeconds);
    }
    slow.resolve(response(0));
    await expect.poll(() => actor.level).toBe(0);
    expect(actor.model?.clip).toBe(clip);
    const pose = reference.model?.joint('Grip.R')?.computeWorldMatrix(true);
    expect(pose).toBeDefined();
    expect(actor.model?.joint('Grip.R')?.computeWorldMatrix(true).m).toEqual(pose?.m);
});

it('does not keep displaying an oversized model after a compatible replacement fails', async () => {
    const cache = createModels(async (url) => String(url).endsWith('/0') ? response(0) : new Response('broken'));
    const actor = cache.place('tiered', parent);
    cache.update(camera, 0);
    await expect.poll(() => actor.level).toBe(0);
    cache.setQuality('low');
    cache.update(camera, 0);
    await expect.poll(() => actor.error).toBeInstanceOf(Error);
    expect(actor.model?.isEnabled()).toBe(false);
    cache.setQuality('ultra');
    cache.update(camera, 0);
    expect(actor.model?.isEnabled()).toBe(true);
});

const explorerLayout = {
    placements: [
        { id: 'guard', model: 'rallar-explorer', anchor: 'Gate', translation: [0, 0, 0], scale: 1, yaw: 0 }
    ]
} as const;

it('shares a delayed level across room replacements and leaves only live placements', async () => {
    const slow = Promise.withResolvers<Response>();
    const cache = createModels(async (url) => String(url).endsWith('/0') ? slow.promise : response(3));
    cache.placeLayout(parent, explorerLayout);
    let room = new TransformNode('bay', scene);
    room.position.z = 0.8;
    cache.placeLayout(room, explorerLayout);
    cache.update(camera, 0);
    for (let i = 0; i < 2; i++) {
        room.dispose();
        room = new TransformNode('bay', scene);
        room.position.z = 0.8;
        cache.placeLayout(room, explorerLayout);
        cache.update(camera, 0);
    }
    slow.resolve(response(0));
    const currentLevels = () => cache.diagnostics().placements.map((item) => item.level);
    await expect.poll(currentLevels).toEqual([0, 0]);
    expect(redraws).toBe(2);
    expect(scene.skeletons).toHaveLength(2);
    room.dispose();
    expect(parent.getChildMeshes().length).toBeGreaterThan(0);
    expect(scene.skeletons).toHaveLength(1);
    cache.setQuality('low');
    cache.update(camera, 0);
    await expect.poll(currentLevels).toEqual([3]);
    expect(downloads).toEqual(['/nested/art/0', '/nested/art/3']);
    scene.dispose();
    expect(scene.transformNodes).toHaveLength(0);
    expect(scene.onDisposeObservable.hasObservers()).toBe(false);
    expect(cache.diagnostics().placements).toHaveLength(0);
});

it.each([
    { rightHanded: false, expected: [10, 5, -4] },
    { rightHanded: true, expected: [10, 5, -16] }
])('places a scaled asymmetric landmark under a rotated parent (right-handed $rightHanded)', ({ rightHanded, expected }) => {
    scene.useRightHandedSystem = rightHanded;
    parent.position.set(10, 0, -5);
    parent.rotation.y = Math.PI / 2;
    const [{ anchor }] = models.placeLayout(
        parent,
        { placements: [{ ...explorerLayout.placements[0], translation: [5, 1, 2], yaw: Math.PI / 2, scale: 2 }] },
        80
    );
    // The two yaw rotations cancel in a left-handed scene and sum to a half-turn in glTF space.
    const point = Vector3.TransformCoordinates(new Vector3(1, 2, 3), anchor.computeWorldMatrix(true));
    expect(point.asArray()).toEqual(expected.map((coordinate) => expect.closeTo(coordinate, 6)));
});

it('reports missing model and repeated failed download once each in a scene', async () => {
    const cache = createModels(async () => new Response(null, { status: 503 }));
    const [guard] = explorerLayout.placements;
    const layout = { placements: [guard, { ...guard, model: 'absent' }] };
    for (let i = 0; i < 2; i++) {
        cache.placeLayout(parent, layout);
    }
    cache.update(camera, 0);
    await expect.poll(() => cache.diagnostics().failures).toEqual(expect.arrayContaining([
        expect.stringContaining('absent'),
        expect.stringContaining('503')
    ]));
    expect(cache.diagnostics().failures).toHaveLength(2);
    expect(parent.getChildMeshes()).toHaveLength(0);
});

it('moves only registered items across rigs, including on a joint with child bones', async () => {
    const actor = models.place('rallar-explorer', parent);
    const badge = new TransformNode('badge', scene);
    badge.position.set(0.1, 0.2, 0.3);
    badge.rotation.y = 0.45;
    const light = new TransformNode('light', scene);
    expect(actor.attachItem('Chest', badge)).toBe(true);
    expect(actor.attachItem('Grip.R', light)).toBe(true);
    expect(badge.isEnabled()).toBe(false);
    models.update(camera, 0);
    await expect.poll(() => actor.level).toBe(0);
    const chest = actor.model?.joint('Chest');
    const grip = actor.model?.joint('Grip.R');
    if (!chest || !grip) {
        throw new Error('Missing explorer joints');
    }
    const bones = chest.getChildren().filter((child) => child !== badge);
    expect(bones.length).toBeGreaterThan(0);
    expect(badge.parent).toBe(chest);
    expect(light.parent).toBe(grip);
    camera.position.x = 100;
    models.update(camera, 0);
    expect(badge.isEnabled()).toBe(false);
    camera.position.x = 0;
    models.update(camera, 0);
    expect(badge.isEnabled()).toBe(true);
    const matrix = badge.computeWorldMatrix(true).clone();
    const temporary = new TransformNode('temporary', scene);
    temporary.parent = grip;
    models.setQuality('low');
    models.update(camera, 0);
    await expect.poll(() => actor.level).toBe(3);
    expect(bones.every((bone) => bone.isDisposed())).toBe(true);
    expect(temporary.isDisposed()).toBe(true);
    expect(badge.parent).toBe(actor.model?.joint('Chest'));
    expect(badge.computeWorldMatrix(true).equals(matrix)).toBe(true);
    expect(light.parent).toBe(actor.model?.joint('Grip.R'));
    expect(light.isDisposed()).toBe(false);
    badge.dispose();
    models.setQuality('ultra');
    models.update(camera, 0);
    await expect.poll(() => actor.level).toBe(0);
    expect(badge.parent).toBeNull();
    actor.dispose();
    expect(light.isDisposed()).toBe(true);
});

it('keeps unresolved items hidden and releases them even if no model ever arrives', async () => {
    const actor = models.place('rallar-explorer', parent);
    const pending = models.place('absent', parent);
    const item = new TransformNode('item', scene);
    const missing = new TransformNode('missing', scene);
    expect(pending.attachItem('Chest', item)).toBe(true);
    expect(actor.attachItem('Chest', item)).toBe(false);
    expect(actor.attachItem('unknown', missing)).toBe(true);
    models.update(camera, 0);
    await expect.poll(() => actor.level).toBe(0);
    expect(actor.model?.isEnabled()).toBe(true);
    expect(missing.isEnabled()).toBe(false);
    expect(item.isEnabled()).toBe(false);
    pending.dispose();
    expect(item.isDisposed()).toBe(true);
    expect(pending.attachItem('Chest', new TransformNode('late', scene))).toBe(false);
    parent.dispose();
    expect(missing.isDisposed()).toBe(true);
});

it('refuses foreign items and cycles without taking ownership', () => {
    const actor = models.place('rallar-explorer', parent);
    const ancestor = new TransformNode('ancestor', scene);
    parent.parent = ancestor;
    const foreign = new TransformNode('foreign', new Scene(scene.getEngine()));
    for (const item of [parent, ancestor, foreign]) {
        expect(actor.attachItem('Chest', item)).toBe(false);
    }
    actor.dispose();
    expect(ancestor.isDisposed()).toBe(false);
    expect(foreign.isDisposed()).toBe(false);
});

it('warms the coarsest eligible level and measures its retained GLB and texture estimate', async () => {
    const signal = new AbortController().signal;
    models.setQuality('low');
    expect((await models.prefetch('hero', signal)).left).toBeInstanceOf(Error);
    expect((await models.prefetch('rallar-explorer', signal)).right).toBe(true);
    expect(models.diagnostics().sources).toEqual({
        retained: 1,
        pending: 0,
        idle: 1,
        budgetBytes: 16 * 1024 * 1024,
        estimatedBytes: levels[3].bytes.byteLength + levels[3].textureBytes,
        evictions: 0
    });
    const actor = models.place('rallar-explorer', parent);
    models.update(camera, 0);
    await expect.poll(() => actor.level).toBe(3);
    expect(downloads).toEqual(['/nested/art/3']);
    expect(models.diagnostics().sources.idle).toBe(0);
});
