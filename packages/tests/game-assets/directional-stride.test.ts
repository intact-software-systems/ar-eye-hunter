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
        const actor = await fixture.attach(path);
        const control = await fixture.attach(path);
        actor.update({ speed: 1.5, elapsedSeconds: 1, direction: Math.PI / 2, ground: { left: 0.1, right: -0.08 } });
        control.update({ speed: 1.5, elapsedSeconds: 1 });
        for (const foot of ['Foot.R', 'Foot.L']) {
            expect(world(actor, foot)).toEqual(world(control, foot));
        }
    }
);
