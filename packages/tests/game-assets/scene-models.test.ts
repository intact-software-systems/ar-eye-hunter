import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { SceneLoader } from '@babylonjs/core/Loading/sceneLoader.js';
import { Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Scene } from '@babylonjs/core/scene.js';
import { GLTFFileLoader, GLTFLoaderState } from '@babylonjs/loaders/glTF/glTFFileLoader.js';
import { NodeIO } from '@gltf-transform/core';
import {
    beforeAll,
    beforeEach,
    expect,
    it
} from 'vitest';

import type { PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';
import { SceneModels, type SceneModel } from '../../game-assets/scene-models.ts';

import { prepareModelLevels } from './prepare-model-levels.ts';

const explorer = 'rallar-explorer';
const alternate = 'alternate-rig';
const beacon = 'atlas-beacon';
const pillar = 'signal-pillar';
const prepared = new Map<string, PreparedAssetLevel>();
let scene: Scene;
let models: SceneModels;
let parent: TransformNode;

beforeAll(async () => {
    for (const id of [explorer, beacon, pillar]) {
        prepared.set(id, (await prepareModelLevels(id))[0]);
    }
    const io = new NodeIO();
    const level = prepared.get(explorer)!;
    const document = await io.readBinary(level.bytes);
    document.getRoot().listNodes().find((node) => node.getName() === 'Chest')!.setName('Torso');
    prepared.set(alternate, { ...level, bytes: await io.writeBinary(document) });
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
    const hand = walker.joint('Grip.R')?.computeWorldMatrix(true).getTranslation();
    expect(hand).toBeDefined();
    walker.update({ elapsedSeconds: 0.5, speed: 0, action: 'Interact' });
    expect(walker.joint('Grip.R')?.computeWorldMatrix(true).getTranslation()).not.toEqual(hand);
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
    for (const [action, duration] of [['Jump', 0.5], ['Land', 10 / 24]] as const) {
        actor.update({ elapsedSeconds: 0.2, speed: 1.5, action });
        expect(actor.clip).toBe(action);
        actor.update({ elapsedSeconds: duration + 0.3, speed: 1.5 });
        expect(actor.clip).toBe('Walk');
        expect(thigh(actor)[3]).toBeCloseTo(0.199368, 5);
    }
});

it.each([['Jump', 30], ['Land', 10], ['Interact', 65]] as const)('finishes %s at the same instant across %i frames', async (action, frames) => {
    const duration = prepared.get(explorer)!.clipSeconds[action];
    const whole = await attach(explorer, parent);
    const split = await attach(explorer, parent);
    whole.update({ action, speed: 1.5, elapsedSeconds: duration - 1e-8 });
    expect(whole.clip).toBe(action);
    whole.update({ speed: 1.5, elapsedSeconds: 1e-8 });
    expect(whole.clip).toBe('Walk');
    for (let i = 0; i < frames; i++) {
        split.update({ action: i === 0 ? action : undefined, speed: 1.5, elapsedSeconds: duration / frames });
    }
    expect(split.clip).toBe('Walk');
    expect(thigh(split)).toEqual(thigh(whole).map((value) => expect.closeTo(value, 6)));
});

it.each([
    { from: 1.5, to: 4, quarter: 0.25, targetQuarter: 1 / 6 },
    { from: 4, to: 1.5, quarter: 1 / 6, targetQuarter: 0.25 }
])('carries a quarter stride from $from to $to metres per second, resetting after idle', async ({ from, to, quarter, targetQuarter }) => {
    const actor = await attach(explorer, parent);
    const reference = await attach(explorer, parent);
    actor.update({ speed: from, elapsedSeconds: quarter });
    actor.update({ speed: to, elapsedSeconds: 0.2 });
    reference.update({ speed: to, elapsedSeconds: targetQuarter + 0.2 });
    expect(thigh(actor)).toEqual(thigh(reference).map((value) => expect.closeTo(value, 5)));

    const fresh = await attach(explorer, parent);
    actor.update({ speed: 0, elapsedSeconds: 0.2 });
    actor.update({ speed: from, elapsedSeconds: 0.3 });
    fresh.update({ speed: from, elapsedSeconds: 0.3 });
    expect(thigh(actor)).toEqual(thigh(fresh));
});

it('keeps the walking and running legs in phase while the upper body gestures and returns to gait', async () => {
    const actor = await attach(explorer, parent);
    const control = await attach(explorer, parent);
    const duration = prepared.get(explorer)!.clipSeconds.Interact;
    const advance = (elapsedSeconds: number, speed: number, action?: 'Interact') => {
        actor.update({ elapsedSeconds, speed, action });
        control.update({ elapsedSeconds, speed });
        for (const bone of ['Root', 'Pelvis', 'Foot.R', 'Foot.L']) {
            expect(world(actor, bone)).toEqual(world(control, bone));
        }
    };
    advance(0.25, 1.5);
    advance(0, 1.5, 'Interact');
    expect(world(actor, 'Grip.R')).toEqual(world(control, 'Grip.R'));
    advance(0.2, 1.5);
    advance(0.08, 4);
    expect(actor.clip).toBe('Interact');
    expect(world(actor, 'Grip.R')).not.toEqual(world(control, 'Grip.R'));
    advance(0.2, 4, 'Interact');
    advance(duration - 0.201, 4);
    expect(actor.clip).toBe('Interact');
    const grip = world(control, 'Grip.R');
    expect(world(actor, 'Grip.R')).toEqual(grip.map((value) => expect.closeTo(value, 1)));
    advance(0.001, 4);
    expect(actor.clip).toBe('Run');
    expect(world(actor, 'Grip.R')).toEqual(world(control, 'Grip.R'));
});

function world(actor: SceneModel, name: string): number[] {
    return Array.from(actor.joint(name)!.computeWorldMatrix(true).m);
}

it.each([[explorer, 'Jump'], [explorer, 'Land'], [alternate, 'Jump'], [alternate, 'Land']] as const)(
    '%s cancels and ignores gestures during %s',
    async (id, action) => {
        const actor = await attach(id, parent);
        actor.update({ speed: 1.5, elapsedSeconds: 0.2, action: 'Interact' });
        actor.update({ speed: 1.5, elapsedSeconds: 0.05, action });
        expect(actor.clip).toBe(action);
        actor.update({ speed: 1.5, elapsedSeconds: 0.05, action: 'Interact' });
        expect(actor.clip).toBe(action);
        actor.update({ speed: 1.5, elapsedSeconds: 0.4 });
        expect(actor.clip).toBe('Walk');
    }
);

it.each([[explorer, 'Interact'], [explorer, 'Jump'], [explorer, 'Land'], [alternate, 'Interact']] as const)(
    '%s starts %s from the exact interrupted grip, then clears the old gesture',
    async (id, action) => {
        const actor = await attach(id, parent);
        const reference = await attach(id, parent);
        actor.update({ speed: 1.5, elapsedSeconds: 0.3 });
        actor.update({ speed: 1.5, elapsedSeconds: 0.5, action: 'Interact' });
        reference.update({ speed: 1.5, elapsedSeconds: 0.8 });
        const grip = world(actor, 'Grip.R');
        actor.update({ speed: 1.5, elapsedSeconds: 0, action });
        expect(actor.clip).toBe(action);
        expect(world(actor, 'Grip.R')).toEqual(grip);
        actor.update({ speed: 1.5, elapsedSeconds: 0.001 });
        expect(world(actor, 'Grip.R')).toEqual(grip.map((value) => expect.closeTo(value, 1)));
        actor.update({ speed: 1.5, elapsedSeconds: 0.159 });
        reference.update({ speed: 1.5, elapsedSeconds: 0.16, action });
        expect(world(actor, 'Grip.R')).toEqual(world(reference, 'Grip.R').map((value) => expect.closeTo(value, 5)));
    }
);

it('uses the whole interaction clip when the skeleton has no Chest subtree', async () => {
    const actor = await attach(alternate, parent);
    const walker = await attach(explorer, parent);
    actor.update({ elapsedSeconds: 0.25, speed: 1.5 });
    actor.update({ elapsedSeconds: 0.2, speed: 1.5, action: 'Interact' });
    walker.update({ elapsedSeconds: 0.45, speed: 1.5 });
    expect(actor.clip).toBe('Interact');
    expect(world(actor, 'Foot.R')).not.toEqual(world(walker, 'Foot.R'));
    actor.update({ elapsedSeconds: prepared.get(alternate)!.clipSeconds.Interact, speed: 1.5 });
    walker.update({ elapsedSeconds: 0.75, speed: 1.5 });
    expect(thigh(actor)).toEqual(thigh(walker).map((value) => expect.closeTo(value, 5)));
});

it('fades from the interrupted pose when walking resumes halfway into idle', async () => {
    const actor = await attach(explorer, parent);
    actor.update({ speed: 1.5, elapsedSeconds: 0.5 });
    actor.update({ speed: 0, elapsedSeconds: 0.08 });
    const interrupted = thigh(actor);
    actor.update({ speed: 1.5, elapsedSeconds: 0 });
    expect(thigh(actor)).toEqual(interrupted);
    actor.update({ speed: 1.5, elapsedSeconds: 0.001 });
    expect(thigh(actor)[3]).toBeCloseTo(interrupted[3], 2);
    actor.update({ speed: 1.5, elapsedSeconds: 0.199 });
    const fresh = await attach(explorer, parent);
    fresh.update({ speed: 1.5, elapsedSeconds: 0.2 });
    expect(thigh(actor)).toEqual(thigh(fresh));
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

it('keeps the skinned soles near the ground throughout walk and run cycles and their crossfade', async () => {
    for (const [from, to] of [[1.5, 1.5], [4, 4], [1.5, 4]]) {
        const actor = await attach(explorer, parent);
        const body = actor.getChildMeshes().find((mesh) => mesh.skeleton);
        if (!body?.skeleton) {
            throw new Error('Missing skinned body');
        }
        for (let i = 0; i < 60; i++) {
            actor.update({ elapsedSeconds: 1 / 60, speed: i < 31 ? from : to });
            body.skeleton.prepare(true);
            body.refreshBoundingInfo(true, false);
            expect(Math.abs(body.getBoundingInfo().boundingBox.minimum.y)).toBeLessThan(0.015);
        }
        actor.dispose();
    }
});

it.each(['Jump', 'Interact'] as const)('retains the pose during a partially blended %s when changing detail', async (action) => {
    const actor = await attach(explorer, parent);
    const replacement = await attach(explorer, parent);
    actor.update({ elapsedSeconds: 0.35, speed: 4 });
    actor.update({ elapsedSeconds: 0.065, speed: 0, action });
    expect(replacement.resumeFrom(actor)).toBe(true);
    expect(world(replacement, 'Grip.R')).toEqual(world(actor, 'Grip.R'));
    for (const delta of [0.02, 0.15, 0.28]) {
        for (const model of [actor, replacement]) {
            model.update({ elapsedSeconds: delta, speed: 1.5 });
        }
        expect(thigh(replacement)).toEqual(thigh(actor));
        expect(replacement.clip).toBe(actor.clip);
    }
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
    return new Response(Uint8Array.from(prepared.get(id)?.bytes ?? []));
}

async function attach(id: string, parent: TransformNode): Promise<SceneModel> {
    const result = await models.attach(id, parent);
    if (!result.right) {
        throw result.left;
    }
    return result.right;
}

function thigh(actor: SceneModel): number[] {
    const rotation = actor.joint('Thigh.R')?.rotationQuaternion;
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

it.each([
    { direction: 0, right: 0, forward: 0.63 },
    { direction: Math.PI / 2, right: 0.29, forward: 0 },
    { direction: -Math.PI / 2, right: -0.34, forward: 0 },
    { direction: Math.PI / 4, right: 0.20, forward: 0.44 },
    { direction: Math.PI, right: 0, forward: -0.63 }
])('directs a walking half-cycle at $direction radians without turning the chest or sliding across the other foot', async ({ direction, right, forward }) => {
    const actor = await attach(explorer, parent);
    const control = await attach(explorer, parent);
    const root = parent.computeWorldMatrix(true).clone();
    const foot = actor.joint('Foot.R')!;
    actor.update({ speed: 1.5, elapsedSeconds: 1, direction });
    const start = foot.computeWorldMatrix(true).getTranslation();
    for (let frame = 0; frame < 30; frame++) {
        const motion = { speed: 1.5, elapsedSeconds: 1 / 60, action: frame === 0 ? 'Interact' as const : undefined };
        actor.update({ ...motion, direction });
        control.update(motion);
        expect(world(actor, 'Grip.R')).toEqual(world(control, 'Grip.R'));
        for (const joint of ['Foot.L', 'Foot.R']) {
            const ankle = world(actor, joint);
            const reference = world(control, joint);
            expect(ankle[13]).toBeCloseTo(reference[13], 5);
            expect(ankle.slice(0, 12)).toEqual(reference.slice(0, 12).map((v) => expect.closeTo(v, 5)));
            expect(ankle[12] * (joint === 'Foot.L' ? -1 : 1)).toBeGreaterThan(0.11);
        }
    }
    const travel = foot.computeWorldMatrix(true).getTranslation().subtract(start);
    expect(travel.x).toBeCloseTo(right, 1);
    expect(travel.z).toBeCloseTo(forward, 1);
    expect(parent.computeWorldMatrix(true).equals(root)).toBe(true);
});

it('blends a reversal without moving on redraw and ignores equivalent turns around the angle seam', async () => {
    const actor = await attach(explorer, parent);
    actor.update({ speed: 1.5, elapsedSeconds: 1 });
    const start = world(actor, 'Foot.R');
    actor.update({ speed: 1.5, elapsedSeconds: 0, direction: Math.PI });
    expect(world(actor, 'Foot.R')).toEqual(start);
    actor.update({ speed: 1.5, elapsedSeconds: 0.001, direction: Math.PI });
    expect(world(actor, 'Foot.R')[14]).toBeCloseTo(start[14], 1);
    actor.update({ speed: 1.5, elapsedSeconds: 0.999, direction: Math.PI });
    const back = world(actor, 'Foot.R');
    expect(back[14]).toBeGreaterThan(0.3);
    actor.update({ speed: 1.5, elapsedSeconds: 0.001, direction: -Math.PI });
    expect(world(actor, 'Foot.R')[14]).toBeCloseTo(back[14], 2);
    actor.update({ speed: 1.5, elapsedSeconds: 0.2, action: 'Jump', direction: Math.PI });
    const jumping = await attach(explorer, parent);
    jumping.update({ speed: 1.5, elapsedSeconds: 0.2, action: 'Jump' });
    expect(world(actor, 'Foot.R')).toEqual(world(jumping, 'Foot.R'));
});

it('leaves rigs without the expected pelvis and chest hierarchy on the authored stride', async () => {
    const actor = await attach(alternate, parent);
    const control = await attach(explorer, parent);
    actor.update({ speed: 4, elapsedSeconds: 0.3, direction: Math.PI / 2 });
    control.update({ speed: 4, elapsedSeconds: 0.3 });
    expect(world(actor, 'Foot.R')).toEqual(world(control, 'Foot.R'));
});

it.each(['rotation', 'translation', 'scale'] as const)(
    'keeps both legs authored for incompatible %s during Walk despite a compatible rest pose',
    async (path) => {
        const io = new NodeIO();
        const level = prepared.get(explorer)!;
        const document = await io.readBinary(level.bytes);
        const walk = document.getRoot().listAnimations().find((clip) => clip.getName() === 'Walk')!;
        const rotation = walk.listChannels().find((channel) => channel.getTargetNode()?.getName() === 'Thigh.R' && channel.getTargetPath() === 'rotation')!;
        if (path === 'rotation') {
            const values = rotation.getSampler()!.getOutput()!.getArray()!;
            const roll = Quaternion.RotationYawPitchRoll(0, 0, 0.35);
            for (let index = 0; index < values.length; index += 4) {
                values.set(roll.multiply(Quaternion.FromArray(values, index)).asArray(), index);
            }
        }
        else {
            const input = rotation.getSampler()!.getInput()!;
            const calf = document.getRoot().listNodes().find((node) => node.getName() === 'Calf.R')!;
            const data = new Float32Array(input.getCount() * 3);
            for (let i = 0; i < input.getCount(); i++) {
                const offset = Math.cos(i);
                data.set(path === 'translation' ? [0, calf.getTranslation()[1] + 0.08 * offset, 0] : [1, 1 + 0.15 * offset, 1], 3 * i);
            }
            const output = document.createAccessor().setType('VEC3').setArray(data).setBuffer(input.getBuffer());
            const sampler = document.createAnimationSampler().setInput(input).setOutput(output);
            walk.addSampler(sampler).addChannel(document.createAnimationChannel().setTargetNode(calf).setTargetPath(path).setSampler(sampler));
        }
        prepared.set(path, { ...level, bytes: await io.writeBinary(document) });
        const actor = await attach(path, parent);
        const control = await attach(path, parent);
        actor.update({ speed: 1.5, elapsedSeconds: 1, direction: Math.PI / 2 });
        control.update({ speed: 1.5, elapsedSeconds: 1 });
        for (const foot of ['Foot.R', 'Foot.L']) {
            expect(world(actor, foot)).toEqual(world(control, foot));
        }
    }
);
