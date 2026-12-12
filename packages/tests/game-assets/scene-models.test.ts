import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { SceneLoader } from '@babylonjs/core/Loading/sceneLoader.js';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Scene } from '@babylonjs/core/scene.js';
import { GLTFFileLoader, GLTFLoaderState } from '@babylonjs/loaders/glTF/glTFFileLoader.js';
import { NodeIO } from '@gltf-transform/core';
import { mergeDocuments, unpartition } from '@gltf-transform/functions';
import {
    beforeAll,
    beforeEach,
    expect,
    it
} from 'vitest';

import { SceneModels, type SceneModel } from '../../game-assets/scene-models.ts';

import { prepareModelLevels } from './prepare-model-levels.ts';

const explorer = 'rallar-explorer';
const beacon = 'atlas-beacon';
const pillar = 'signal-pillar';
const prepared = new Map<string, Uint8Array>();
let scene: Scene;
let models: SceneModels;
let parent: TransformNode;

beforeAll(async () => {
    for (const id of [explorer, beacon, pillar]) {
        prepared.set(id, (await prepareModelLevels(id))[0].bytes);
    }
});

beforeEach(() => {
    const engine = new NullEngine();
    scene = new Scene(engine);
    models = new SceneModels(scene, async (url) => response(String(url)));
    parent = new TransformNode('parent', scene);
    return () => engine.dispose();
});

it('shares geometry and materials while each skeleton and its grip follow only their own accepted motion', async () => {
    const other = new TransformNode('other', scene);
    parent.position.set(2, 3, 4);
    parent.rotation.y = 0.7;
    const [walker, runner] = await Promise.all([attach(explorer, parent), attach(explorer, other)]);
    const body = walker.getChildMeshes().find((mesh) => mesh.getTotalVertices());
    const copy = runner.getChildMeshes().find((mesh) => mesh.getTotalVertices());
    expect(body?.geometry).toBeTruthy();
    expect(body?.geometry).toBe(copy?.geometry);
    expect(body?.material).toBeTruthy();
    expect(body?.material).toBe(copy?.material);
    expect(body?.skeleton).not.toBe(copy?.skeleton);
    expect(walker.getChildMeshes().every((mesh) => !mesh.isPickable && !mesh.checkCollisions)).toBe(true);
    expect(scene.animatables).toHaveLength(0);
    expect(walker.clip).toBeUndefined();
    runner.update({ elapsedSeconds: 0.2, speed: 4 });
    expect(runner.clip).toBe('Run');
    const running = thigh(runner);
    walker.update({ elapsedSeconds: 0.5, speed: 1.5 });
    expect(thigh(walker)[3]).toBeCloseTo(0.199368, 5);
    expect(thigh(runner)).toEqual(running);
    const hand = walker.grip?.computeWorldMatrix(true).getTranslation();
    expect(hand).toBeDefined();
    walker.update({ elapsedSeconds: 0.5, speed: 0, action: 'Interact' });
    expect(walker.grip?.computeWorldMatrix(true).getTranslation()).not.toEqual(hand);
    expect(parent.position.asArray()).toEqual([2, 3, 4]);
    expect(parent.rotation.y).toBe(0.7);

    parent.dispose(false, true);
    expect(scene.skeletons).toHaveLength(1);
    expect(scene.materials).toContain(copy?.material);
    expect(copy?.isDisposed()).toBe(false);
    models.dispose();
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).toHaveLength(0);
    expect(scene.skeletons).toHaveLength(0);
    expect(scene.animationGroups).toHaveLength(0);
    expect(other.isDisposed()).toBe(false);
});

it('advances by distance across loop boundaries, crossfades poses, and consumes the remainder after each action', async () => {
    const actor = await attach(explorer, parent);
    actor.update({ elapsedSeconds: 3, speed: 0.75 });
    expect(actor.clip).toBe('Walk');
    expect(thigh(actor)[3]).toBeCloseTo(0.199368, 5);
    const walk = thigh(actor);
    actor.update({ elapsedSeconds: 0, speed: 0 });
    expect(thigh(actor)).toEqual(walk);
    actor.update({ elapsedSeconds: 0.08, speed: 0 });
    expect(thigh(actor)[3]).toBeCloseTo(0.10019, 3);
    actor.update({ elapsedSeconds: 0.08, speed: 0 });
    expect(thigh(actor)[3]).toBeCloseTo(0, 4);
    for (const [action, duration] of [['Jump', 0.5], ['Land', 10 / 24], ['Interact', 26 / 24]] as const) {
        actor.update({ elapsedSeconds: 0.2, speed: 1.5, action });
        expect(actor.clip).toBe(action);
        actor.update({ elapsedSeconds: duration + 0.3, speed: 1.5 });
        expect(actor.clip).toBe('Walk');
        expect(thigh(actor)[3]).toBeCloseTo(0.199368, 5);
    }
});

it('returns from culling mid-blend with the same pose as a continuously visible explorer', async () => {
    const visible = await attach(explorer, parent);
    const hidden = await attach(explorer, parent);
    for (const actor of [visible, hidden]) {
        actor.update({ elapsedSeconds: 0.1, speed: 1.5 });
        const interval = actor === hidden ? Infinity : 0;
        actor.update({ elapsedSeconds: 0.4, speed: 1.5 }, interval);
        actor.update({ elapsedSeconds: 0.08, speed: 0 }, interval);
    }
    hidden.update({ elapsedSeconds: 0, speed: 0 });
    expect(thigh(hidden)).toEqual(thigh(visible));
});

it('keeps the skinned soles near the ground throughout walk and run cycles', async () => {
    for (const speed of [1.5, 4]) {
        const actor = await attach(explorer, parent);
        const body = actor.getChildMeshes().find((mesh) => mesh.skeleton);
        if (!body?.skeleton) {
            throw new Error('Missing skinned body');
        }
        for (let i = 0; i < 24; i++) {
            actor.update({ elapsedSeconds: 1 / 24, speed });
            body.skeleton.prepare(true);
            body.refreshBoundingInfo(true, false);
            expect(Math.abs(body.getBoundingInfo().boundingBox.minimum.y)).toBeLessThan(0.015);
        }
        actor.dispose();
    }
});

it('finds the hand socket on a second skeleton', async () => {
    const io = new NodeIO();
    const bytes = prepared.get(explorer)!;
    const pair = await io.readBinary(bytes);
    const second = await io.readBinary(bytes);
    const root = pair.getRoot();
    root.listNodes().find((node) => node.getName() === 'Grip.R')!.setName('Palm');
    for (const node of second.getRoot().listNodes()) {
        if (node.getName() !== 'Grip.R') {
            node.setName(node.getName() + '-second');
        }
    }
    for (const clip of second.getRoot().listAnimations()) {
        clip.dispose();
    }
    mergeDocuments(pair, second);
    const [main, extra] = root.listScenes();
    main.listChildren()[0].addChild(extra.listChildren()[0]);
    extra.dispose();
    await pair.transform(unpartition());
    prepared.set('pair', await io.writeBinary(pair));

    const actor = await attach('pair', parent);
    expect(actor.grip?.parent?.name).toBe('Hand.R-second');
});

it('retires authored socket children with each level while keeping the held item', async () => {
    const io = new NodeIO();
    for (const [level, { bytes }] of (await prepareModelLevels(explorer)).entries()) {
        const document = await io.readBinary(bytes);
        const grip = document.getRoot().listNodes().find((node) => node.getName() === 'Grip.R')!;
        grip.addChild(document.createNode('AuthoredTip'));
        prepared.set('tip-' + level, await io.writeBinary(document));
    }

    let actor = await attach('tip-0', parent);
    const held = new TransformNode('held', scene);
    held.parent = actor.grip!;
    const initialNodes = scene.transformNodes.length;
    for (const level of [1, 2, 3, 2, 1, 0]) {
        const next = await attach('tip-' + level, parent);
        expect(next.resumeFrom(actor)).toBe(true);
        actor.dispose();
        actor = next;
        expect(held.parent).toBe(actor.grip);
        expect(actor.grip?.getChildren().map((node) => node.name).sort()).toEqual(['AuthoredTip', 'held']);
        expect(scene.transformNodes).toHaveLength(initialNodes);
    }
});

it('retains a held item and a partially blended action when changing model detail', async () => {
    const actor = await attach(explorer, parent);
    const replacement = await attach(explorer, parent);
    const item = new TransformNode('item', scene);
    if (!actor.grip) {
        throw new Error('Missing hand socket');
    }
    item.parent = actor.grip;
    actor.update({ elapsedSeconds: 0.35, speed: 4 });
    actor.update({ elapsedSeconds: 0.065, speed: 0, action: 'Jump' });
    const matrix = item.computeWorldMatrix(true).clone();
    expect(replacement.resumeFrom(actor)).toBe(true);
    expect(item.parent).toBe(replacement.grip);
    expect(item.computeWorldMatrix(true).equals(matrix)).toBe(true);
    for (const delta of [0.02, 0.15, 0.28]) {
        for (const model of [actor, replacement]) {
            model.update({ elapsedSeconds: delta, speed: 1.5 });
        }
        expect(thigh(replacement)).toEqual(thigh(actor));
        expect(replacement.clip).toBe(actor.clip);
    }
    actor.dispose();
    expect(item.isDisposed()).toBe(false);
});

it('turns the orrery about its elevated pivot and leaves the base stationary', async () => {
    const model = await attach(beacon, parent);
    const ring = model.getChildMeshes().find((mesh) => mesh.name === 'Orrery');
    const base = model.getChildMeshes().find((mesh) => mesh.name === 'Vault');
    if (!base) {
        throw new Error('Missing fixed base');
    }
    const rest = base.computeWorldMatrix(true).clone();
    model.update({ elapsedSeconds: 7.5, speed: 4 });
    expect(model.clip).toBe('Orbit');
    expect(Math.abs(ring?.rotationQuaternion?.y ?? 0)).toBeCloseTo(Math.SQRT1_2, 4);
    expect(ring?.position.y).toBeCloseTo(2.18);
    expect(base.computeWorldMatrix(true).equals(rest)).toBe(true);
});

it('keeps a shared download alive for other callers and uses hardware instances for static props', async () => {
    const download = Promise.withResolvers<Response>();
    const urls: string[] = [];
    const cache = new SceneModels(scene, async (url) => {
        urls.push(String(url));
        return download.promise;
    });
    const controller = new AbortController();
    const cancelled = cache.attach(pillar, parent, controller.signal);
    const removed = new TransformNode('removed', scene);
    const orphaned = cache.attach(pillar, removed);
    const survivor = cache.attach(pillar, parent);
    controller.abort();
    removed.dispose();
    expect((await cancelled).left?.name).toBe('AbortError');
    expect((await orphaned).left?.name).toBe('AbortError');
    download.resolve(response(pillar));
    const model = (await survivor).right;
    const copy = (await cache.attach(pillar, parent)).right;
    expect(urls).toEqual([pillar]);
    expect(model?.getChildMeshes().some((mesh) => mesh.isAnInstance)).toBe(true);
    expect(copy?.getChildMeshes().some((mesh) => mesh.isAnInstance)).toBe(true);
    model?.dispose();
    cache.dispose();
    expect(scene.meshes).toHaveLength(0);
});

it('aborts on scene replacement, ignores late completion, and permits recovery after a failed request', async () => {
    const download = Promise.withResolvers<Response>();
    const signals: AbortSignal[] = [];
    const cache = new SceneModels(scene, async (_, init) => {
        if (init?.signal) {
            signals.push(init.signal);
        }
        return signals.length === 1 ? new Response('', { status: 503 }) : download.promise;
    });
    expect((await cache.attach(beacon, parent)).left?.message).toContain('503');
    const pending = cache.attach(beacon, parent);
    scene.dispose();
    expect(signals[1].aborted).toBe(true);
    download.resolve(response(beacon));
    expect((await pending).left?.name).toBe('AbortError');
    expect(scene.meshes).toHaveLength(0);
    const next = new Scene(scene.getEngine());
    const replacement = new SceneModels(next, async () => response(beacon));
    expect((await replacement.attach(beacon, new TransformNode('next', next))).right).toBeDefined();
});

function response(id: string): Response {
    return new Response(Uint8Array.from(prepared.get(id) ?? []));
}

async function attach(id: string, parent: TransformNode): Promise<SceneModel> {
    const result = await models.attach(id, parent);
    if (!result.right) {
        throw result.left;
    }
    return result.right;
}

function thigh(actor: SceneModel): number[] {
    const bone = actor.nodes.skeletons[0].bones.find((bone) => bone.name === 'Thigh.R');
    const rotation = bone?.getTransformNode()?.rotationQuaternion;
    if (!rotation) {
        throw new Error('Missing right thigh');
    }
    return rotation.asArray();
}

it('releases decoded meshes when the cache closes between loader readiness and publication', async () => {
    const decoded: AbstractMesh[] = [];
    SceneLoader.OnPluginActivatedObservable.addOnce((loader) => {
        if (loader instanceof GLTFFileLoader) {
            loader.onMeshLoadedObservable.add((mesh) => decoded.push(mesh));
            loader.onLoaderStateChangedObservable.add((state) => {
                if (state === GLTFLoaderState.READY) {
                    models.dispose();
                }
            });
        }
    });
    expect((await models.attach(explorer, parent)).left?.name).toBe('AbortError');
    expect(decoded.length).toBeGreaterThan(0);
    await expect.poll(() => decoded.every((mesh) => mesh.isDisposed())).toBe(true);
    expect(scene.meshes).toHaveLength(0);
});
