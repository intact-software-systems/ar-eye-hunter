import { Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import { NodeIO } from '@gltf-transform/core';
import {
    beforeAll,
    beforeEach,
    expect,
    it
} from 'vitest';

import type { PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';

import {
    alternate,
    explorer,
    ModelScene,
    prepareExplorer,
    world
} from './model-scene.ts';

let prepared: Map<string, PreparedAssetLevel>;
let fixture: ModelScene;

beforeAll(async () => {
    prepared = await prepareExplorer();
});

beforeEach(() => {
    fixture = new ModelScene(prepared);
    return () => fixture.engine.dispose();
});

it('keeps the skinned soles near the ground throughout walk and run cycles and their crossfade', async () => {
    for (const [from, to] of [[1.5, 1.5], [4, 4], [1.5, 4]]) {
        const actor = await fixture.attach(explorer);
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

it.each([
    { direction: 0, right: 0, forward: 0.63 },
    { direction: Math.PI / 2, right: 0.29, forward: 0 },
    { direction: -Math.PI / 2, right: -0.34, forward: 0 },
    { direction: Math.PI / 4, right: 0.20, forward: 0.44 },
    { direction: Math.PI, right: 0, forward: -0.63 }
])('directs a walking half-cycle at $direction radians without turning the chest or sliding across the other foot', async ({ direction, right, forward }) => {
    const actor = await fixture.attach(explorer);
    const control = await fixture.attach(explorer);
    const root = fixture.parent.computeWorldMatrix(true).clone();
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
    expect(fixture.parent.computeWorldMatrix(true).equals(root)).toBe(true);
});

it.each([0, 1.5, 4])('offsets each foot vertically without changing its lift, stride or orientation at %i m/s', async (speed) => {
    const actor = await fixture.attach(explorer);
    const control = await fixture.attach(explorer);
    const anchor = fixture.parent.computeWorldMatrix(true).clone();
    const ground = { left: 0.12, right: -0.06 };
    for (let frame = 0; frame < 60; frame++) {
        const motion = { speed, elapsedSeconds: 1 / 60, direction: Math.PI / 4, action: frame === 0 ? 'Interact' as const : undefined };
        actor.update({ ...motion, ground });
        control.update(motion);
        for (const [joint, offset] of [['Foot.L', ground.left], ['Foot.R', ground.right], ['Grip.R', ground.right]] as const) {
            const expected = world(control, joint);
            expected[13] += offset;
            expect(world(actor, joint)).toEqual(expected.map((value) => expect.closeTo(value, 5)));
        }
    }
    expect(fixture.parent.computeWorldMatrix(true).equals(anchor)).toBe(true);
    for (const ground of [undefined, { left: 0, right: 0 }, { left: NaN, right: -0.06 }, { left: 0.12, right: Infinity }]) {
        actor.update({ speed, elapsedSeconds: 0, ground });
        for (const joint of ['Foot.L', 'Foot.R', 'Pelvis']) {
            expect(world(actor, joint)).toEqual(world(control, joint));
        }
    }
});

it('limits extreme step heights and preserves the authored jump and landing', async () => {
    const actor = await fixture.attach(explorer);
    const control = await fixture.attach(explorer);
    const ground = { left: Number.MAX_VALUE, right: -Number.MAX_VALUE };
    actor.update({ speed: 0, elapsedSeconds: 0, ground });
    control.update({ speed: 0, elapsedSeconds: 0 });
    for (const [joint, offset] of [['Foot.L', 0.15], ['Foot.R', -0.15], ['Pelvis', -0.15]] as const) {
        expect(world(actor, joint)[13]).toBeCloseTo(world(control, joint)[13] + offset, 5);
    }
    for (const action of ['Jump', 'Land'] as const) {
        actor.update({ speed: 0, elapsedSeconds: 0.1, action, ground });
        control.update({ speed: 0, elapsedSeconds: 0.1, action });
        for (const joint of ['Foot.L', 'Foot.R', 'Pelvis']) {
            expect(world(actor, joint)).toEqual(world(control, joint));
        }
    }
});

it('blends a reversal without moving on redraw and ignores equivalent turns around the angle seam', async () => {
    const actor = await fixture.attach(explorer);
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
    const jumping = await fixture.attach(explorer);
    jumping.update({ speed: 1.5, elapsedSeconds: 0.2, action: 'Jump' });
    expect(world(actor, 'Foot.R')).toEqual(world(jumping, 'Foot.R'));
});

it('leaves rigs without the expected pelvis and chest hierarchy on the authored stride', async () => {
    const actor = await fixture.attach(alternate);
    const control = await fixture.attach(explorer);
    actor.update({ speed: 4, elapsedSeconds: 0.3, direction: Math.PI / 2 });
    control.update({ speed: 4, elapsedSeconds: 0.3 });
    expect(world(actor, 'Foot.R')).toEqual(world(control, 'Foot.R'));
});

it.each(
    [
        { joint: 'Pelvis', path: 'rotation', direction: 0, drop: -0.1 },
        { joint: 'Root', path: 'scale', direction: 0, drop: -0.1 },
        { joint: 'Thigh.R', path: 'rotation', direction: Math.PI / 2, drop: -0.08 },
        { joint: 'Calf.R', path: 'translation', direction: Math.PI / 2, drop: -0.08 },
        { joint: 'Calf.R', path: 'scale', direction: Math.PI / 2, drop: -0.08 }
    ] as const
)('keeps both legs authored for incompatible $joint $path during Walk despite a compatible rest pose', async ({ joint, path, direction, drop }) => {
    const io = new NodeIO();
    const level = prepared.get(explorer)!;
    const document = await io.readBinary(level.bytes);
    const walk = document.getRoot().listAnimations().find((clip) => clip.getName() === 'Walk')!;
    const channel = walk.listChannels().find((entry) => entry.getTargetNode()?.getName() === joint && entry.getTargetPath() === path)!;
    const rotation = walk.listChannels().find((entry) => entry.getTargetNode()?.getName() === joint && entry.getTargetPath() === 'rotation')!;
    const input = rotation.getSampler()!.getInput()!;
    const stride = path === 'rotation' ? 4 : 3;
    const values = new Float32Array(input.getCount() * stride);
    const roll = Quaternion.RotationYawPitchRoll(0, 0, joint === 'Pelvis' ? 0.3 : 0.35);
    const rotations = rotation.getSampler()!.getOutput()!.getArray()!;
    for (let i = 0; i < input.getCount(); i++) {
        if (path === 'rotation') {
            values.set(roll.multiply(Quaternion.FromArray(rotations, i * 4)).asArray(), i * 4);
        }
        else if (path === 'translation') {
            values.set([0, channel.getTargetNode()!.getTranslation()[1] + 0.08 * Math.cos(i), 0], i * 3);
        }
        else {
            values.set([1, joint === 'Root' ? 1.3 : 1 + 0.15 * Math.cos(i), 1], i * 3);
        }
    }
    const output = document.createAccessor().setType(path === 'rotation' ? 'VEC4' : 'VEC3').setArray(values).setBuffer(input.getBuffer());
    const sampler = document.createAnimationSampler().setInput(input).setOutput(output);
    walk.addSampler(sampler);
    channel.setSampler(sampler);

    const id = joint + '/' + path;
    prepared.set(id, { ...level, bytes: await io.writeBinary(document) });
    const actor = await fixture.attach(id);
    const control = await fixture.attach(id);
    const walkStep = { speed: 1.5, elapsedSeconds: 1 };
    actor.update({ ...walkStep, direction, ground: { left: 0.1, right: drop } });
    control.update(walkStep);
    for (const foot of ['Foot.R', 'Foot.L']) {
        expect(world(actor, foot)).toEqual(world(control, foot));
    }
});
