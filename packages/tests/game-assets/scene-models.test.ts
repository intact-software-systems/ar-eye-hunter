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

import type { PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';
import { SceneModels, type SceneModel } from '../../game-assets/scene-models.ts';

import {
    alternate,
    explorer,
    ModelScene,
    prepareExplorer,
    world
} from './model-scene.ts';
import { prepareModelLevels } from './prepare-model-levels.ts';

const beacon = 'atlas-beacon';
const pillar = 'signal-pillar';

let prepared: Map<string, PreparedAssetLevel>;
let fixture: ModelScene;

beforeAll(async () => {
    prepared = await prepareExplorer();
    for (const id of [beacon, pillar]) {
        prepared.set(id, (await prepareModelLevels(id))[0]);
    }
});

beforeEach(() => {
    fixture = new ModelScene(prepared);
    return () => fixture.engine.dispose();
});

it('shares geometry and materials while each skeleton and its grip follow only their own accepted motion', async () => {
    const other = new TransformNode('other', fixture.scene);
    fixture.parent.position.set(2, 3, 4);
    fixture.parent.rotation.y = 0.7;
    const [walker, runner] = await Promise.all([fixture.attach(explorer), fixture.attach(explorer, other)]);
    const body = walker.getChildMeshes().find((mesh) => mesh.getTotalVertices());
    const copy = runner.getChildMeshes().find((mesh) => mesh.getTotalVertices());
    expect(body?.geometry).toBeTruthy();
    expect(body?.geometry).toBe(copy?.geometry);
    expect(body?.material).toBeTruthy();
    expect(body?.material).toBe(copy?.material);
    expect(body?.skeleton).not.toBe(copy?.skeleton);
    expect(walker.getChildMeshes().every((mesh) => !mesh.isPickable && !mesh.checkCollisions)).toBe(true);
    expect(fixture.scene.animatables).toHaveLength(0);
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
    expect(fixture.parent.position.asArray()).toEqual([2, 3, 4]);
    expect(fixture.parent.rotation.y).toBe(0.7);

    fixture.parent.dispose(false, true);
    expect(fixture.scene.skeletons).toHaveLength(1);
    expect(fixture.scene.materials).toContain(copy?.material);
    expect(copy?.isDisposed()).toBe(false);
    fixture.models.dispose();
    expect(fixture.scene.meshes).toHaveLength(0);
    expect(fixture.scene.materials).toHaveLength(0);
    expect(fixture.scene.skeletons).toHaveLength(0);
    expect(fixture.scene.animationGroups).toHaveLength(0);
    expect(other.isDisposed()).toBe(false);
});

it('advances by distance across loop boundaries, crossfades poses, and consumes the remainder after each action', async () => {
    const actor = await fixture.attach(explorer);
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
    const whole = await fixture.attach(explorer);
    const split = await fixture.attach(explorer);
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
    const actor = await fixture.attach(explorer);
    const reference = await fixture.attach(explorer);
    actor.update({ speed: from, elapsedSeconds: quarter });
    actor.update({ speed: to, elapsedSeconds: 0.2 });
    reference.update({ speed: to, elapsedSeconds: targetQuarter + 0.2 });
    expect(thigh(actor)).toEqual(thigh(reference).map((value) => expect.closeTo(value, 5)));

    const fresh = await fixture.attach(explorer);
    actor.update({ speed: 0, elapsedSeconds: 0.2 });
    actor.update({ speed: from, elapsedSeconds: 0.3 });
    fresh.update({ speed: from, elapsedSeconds: 0.3 });
    expect(thigh(actor)).toEqual(thigh(fresh));
});

it('keeps the walking and running legs in phase while the upper body gestures and returns to gait', async () => {
    const actor = await fixture.attach(explorer);
    const control = await fixture.attach(explorer);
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

it.each([[explorer, 'Jump'], [explorer, 'Land'], [alternate, 'Jump'], [alternate, 'Land']] as const)(
    '%s cancels and ignores gestures during %s',
    async (id, action) => {
        const actor = await fixture.attach(id);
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
        const actor = await fixture.attach(id);
        const reference = await fixture.attach(id);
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
    const actor = await fixture.attach(alternate);
    const walker = await fixture.attach(explorer);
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
    const actor = await fixture.attach(explorer);
    actor.update({ speed: 1.5, elapsedSeconds: 0.5 });
    actor.update({ speed: 0, elapsedSeconds: 0.08 });
    const interrupted = thigh(actor);
    actor.update({ speed: 1.5, elapsedSeconds: 0 });
    expect(thigh(actor)).toEqual(interrupted);
    actor.update({ speed: 1.5, elapsedSeconds: 0.001 });
    expect(thigh(actor)[3]).toBeCloseTo(interrupted[3], 2);
    actor.update({ speed: 1.5, elapsedSeconds: 0.199 });
    const fresh = await fixture.attach(explorer);
    fresh.update({ speed: 1.5, elapsedSeconds: 0.2 });
    expect(thigh(actor)).toEqual(thigh(fresh));
});

it('returns from culling mid-blend with the same pose as a continuously visible explorer', async () => {
    const visible = await fixture.attach(explorer);
    const hidden = await fixture.attach(explorer);
    for (const actor of [visible, hidden]) {
        actor.update({ elapsedSeconds: 0.1, speed: 1.5 });
        const interval = actor === hidden ? Infinity : 0;
        actor.update({ elapsedSeconds: 0.4, speed: 1.5 }, interval);
        actor.update({ elapsedSeconds: 0.08, speed: 0 }, interval);
    }
    hidden.update({ elapsedSeconds: 0, speed: 0 });
    expect(thigh(hidden)).toEqual(thigh(visible));
});

it.each(['Jump', 'Interact'] as const)('retains the pose during a partially blended %s when changing detail', async (action) => {
    const actor = await fixture.attach(explorer);
    const replacement = await fixture.attach(explorer);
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
    const model = await fixture.attach(beacon);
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
    const cache = new SceneModels(fixture.scene, async (url) => {
        urls.push(String(url));
        return download.promise;
    });
    const controller = new AbortController();
    const cancelled = cache.attach(pillar, fixture.parent, controller.signal);
    const removed = new TransformNode('removed', fixture.scene);
    const orphaned = cache.attach(pillar, removed);
    const survivor = cache.attach(pillar, fixture.parent);
    controller.abort();
    removed.dispose();
    expect((await cancelled).left?.name).toBe('AbortError');
    expect((await orphaned).left?.name).toBe('AbortError');
    download.resolve(fixture.response(pillar));
    const model = (await survivor).right;
    const copy = (await cache.attach(pillar, fixture.parent)).right;
    expect(urls).toEqual([pillar]);
    expect(model?.getChildMeshes().some((mesh) => mesh.isAnInstance)).toBe(true);
    expect(copy?.getChildMeshes().some((mesh) => mesh.isAnInstance)).toBe(true);
    model?.dispose();
    cache.dispose();
    expect(fixture.scene.meshes).toHaveLength(0);
});

it('aborts on scene replacement, ignores late completion, and permits recovery after a failed request', async () => {
    const download = Promise.withResolvers<Response>();
    const signals: AbortSignal[] = [];
    const cache = new SceneModels(fixture.scene, async (_, init) => {
        if (init?.signal) {
            signals.push(init.signal);
        }
        return signals.length === 1 ? new Response('', { status: 503 }) : download.promise;
    });
    expect((await cache.attach(beacon, fixture.parent)).left?.message).toContain('503');
    const pending = cache.attach(beacon, fixture.parent);
    await expect.poll(() => signals.length).toBe(2);
    fixture.scene.dispose();
    expect(signals[1].aborted).toBe(true);
    download.resolve(fixture.response(beacon));
    expect((await pending).left?.name).toBe('AbortError');
    expect(fixture.scene.meshes).toHaveLength(0);
    const next = new Scene(fixture.scene.getEngine());
    const replacement = new SceneModels(next, async () => fixture.response(beacon));
    expect((await replacement.attach(beacon, new TransformNode('next', next))).right).toBeDefined();
});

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
                    fixture.models.dispose();
                }
            });
        }
    });
    expect((await fixture.models.attach(explorer, fixture.parent)).left?.name).toBe('AbortError');
    expect(decoded.length).toBeGreaterThan(0);
    await expect.poll(() => decoded.every((mesh) => mesh.isDisposed())).toBe(true);
    expect(fixture.scene.meshes).toHaveLength(0);
});

it('finds the hand socket on a second skeleton', async () => {
    const io = new NodeIO();
    const bytes = prepared.get(explorer)!.bytes;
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
    prepared.set('pair', { ...prepared.get(explorer)!, bytes: await io.writeBinary(pair) });

    const actor = await fixture.attach('pair');
    expect(actor.joint('Grip.R')?.parent?.name).toBe('Hand.R-second');
});

it('aborts the last waiter immediately and never consumes a stale response on reattachment', async () => {
    const old = Promise.withResolvers<Response>();
    const signals: AbortSignal[] = [];
    const cache = new SceneModels(fixture.scene, async (_, init) => {
        signals.push(init!.signal!);
        return signals.length === 1 ? old.promise : fixture.response(pillar);
    });
    const owner = new TransformNode('leaving', fixture.scene);
    const pending = cache.attach(pillar, owner);
    await expect.poll(() => signals.length).toBe(1);
    owner.dispose();
    const retry = cache.attach(pillar, fixture.parent);
    const late = fixture.response(pillar);
    old.resolve(late);
    expect((await pending).left?.name).toBe('AbortError');
    const replacement = (await retry).right!;
    expect(signals[0].aborted).toBe(true);
    expect(late.bodyUsed).toBe(false);
    expect(signals).toHaveLength(2);
    expect(replacement.getChildMeshes().length).toBeGreaterThan(0);
    replacement.dispose();
    expect(cache.diagnostics().retained).toBe(0);
});

it('bounds concurrent sources and promotes visible work ahead of waiting prefetches', async () => {
    const urls: string[] = [];
    const gate = Promise.withResolvers<void>();
    const cache = new SceneModels(fixture.scene, async (url) => {
        urls.push(String(url));
        await gate.promise;
        return fixture.response(pillar);
    });
    const active = ['a', 'b', 'c', 'd', 'e'].map((url) => cache.attach(url, fixture.parent));
    await expect.poll(() => urls.length).toBeGreaterThanOrEqual(4);
    expect(urls).toEqual(['a', 'b', 'c', 'd']);
    const departure = new AbortController();
    const area = new AbortController();
    const obsolete = cache.prefetch('gone', departure.signal);
    const approaching = cache.prefetch('near', area.signal);
    const shared = cache.prefetch('shared', area.signal);
    const visible = cache.attach('shared', fixture.parent);
    const arriving = cache.attach('arriving', fixture.parent);
    departure.abort();
    expect((await obsolete).left?.name).toBe('AbortError');
    gate.resolve();
    await Promise.all([...active, approaching, shared, visible, arriving]);
    expect(urls.slice(4)).toEqual(['e', 'shared', 'arriving', 'near']);
    expect((await visible).right?.isDisposed()).toBe(false);
});

it('evicts the oldest unused source while protecting pending reservations and live instances', async () => {
    const urls: string[] = [];
    const cache = new SceneModels(fixture.scene, async (url) => {
        urls.push(String(url));
        return fixture.response(pillar);
    }, { budgetBytes: 20, estimatedBytes: new Map([['a', 10], ['b', 10], ['c', 10]]) });
    const signal = new AbortController().signal;
    for (const url of ['a', 'b', 'a', 'c']) {
        expect((await cache.prefetch(url, signal)).right).toBe(true);
    }
    const pending = cache.attach('a', fixture.parent);
    const other = cache.attach('c', fixture.parent);
    const a = (await pending).right!;
    const c = (await other).right!;
    expect(cache.diagnostics()).toMatchObject({ retained: 2, idle: 0, estimatedBytes: 20, evictions: 1 });
    const b = (await cache.attach('b', fixture.parent)).right!;
    expect(urls).toEqual(['a', 'b', 'c', 'b']);
    expect(cache.diagnostics().estimatedBytes).toBe(30);
    expect([a, b, c].every((model) => model.getChildMeshes().length > 0)).toBe(true);
    c.dispose();
    expect(cache.diagnostics()).toMatchObject({ retained: 2, idle: 0, estimatedBytes: 20, evictions: 2 });
    cache.dispose();
    expect(cache.diagnostics()).toMatchObject({ retained: 0, pending: 0, estimatedBytes: 0 });
});
