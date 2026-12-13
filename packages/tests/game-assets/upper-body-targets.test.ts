import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { NodeIO } from '@gltf-transform/core';
import {
    beforeAll,
    beforeEach,
    expect,
    it
} from 'vitest';

import type { PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';
import type { SceneModel } from '../../game-assets/scene-models.ts';

import { ModelScene, world } from './model-scene.ts';
import { prepareModelLevels } from './prepare-model-levels.ts';

const reach = new Vector3(0.42, 1.21, 0.42);
const gaze = new Vector3(-0.6, 1.7, 1.9);
const still = { speed: 0, elapsedSeconds: 0 };
const levels = new Map<string, PreparedAssetLevel>();
let prepared: Map<string, PreparedAssetLevel>;
let fixture: ModelScene;

beforeAll(async () => {
    for (const [index, level] of (await prepareModelLevels('rallar-explorer')).entries()) {
        levels.set(String(index), level);
    }
});

beforeEach(() => {
    prepared = new Map(levels);
    fixture = new ModelScene(prepared);
    return () => fixture.engine.dispose();
});

function position(actor: SceneModel, joint: string): Vector3 {
    return actor.joint(joint)!.computeWorldMatrix(true).getTranslation();
}

function expectGaze(actor: SceneModel, target: Vector3): void {
    const head = actor.joint('Head')!.computeWorldMatrix(true);
    const forward = Vector3.TransformNormal(Vector3.Forward(), head).normalize();
    expect(Vector3.Dot(forward, target.subtract(head.getTranslation()).normalize())).toBeCloseTo(1, 6);
}

it('aims the grip and head after grounded movement and interaction without disturbing either foot or the event clock', async () => {
    fixture.parent.position.set(7, 0, 4);
    fixture.parent.rotation.y = 1.2;
    fixture.parent.scaling.setAll(0.8);
    const root = fixture.parent.computeWorldMatrix(true).clone();
    for (const level of levels.keys()) {
        const actor = await fixture.attach(level);
        const control = await fixture.attach(level);
        for (let frame = 0; frame < 60; frame++) {
            const motion = {
                speed: frame < 30 ? 1.5 : 4,
                elapsedSeconds: 1 / 60,
                direction: 1,
                action: frame === 0 ? 'Interact' as const : undefined,
                ground: { left: 0.04, right: -0.08 }
            };
            actor.update({ ...motion, reach, gaze });
            control.update(motion);
            expect(Vector3.Distance(position(actor, 'Grip.R'), Vector3.TransformCoordinates(reach, root))).toBeLessThan(0.00001);
            expectGaze(actor, Vector3.TransformCoordinates(gaze, root));
            for (const name of ['Foot.L', 'Foot.R', 'Chest']) {
                expect(world(actor, name)).toEqual(world(control, name));
            }
            expect(actor.interactionMarker).toEqual(control.interactionMarker);
        }
        expect(actor.interactionMarker?.count).toBe(1);
    }
    expect(fixture.parent.computeWorldMatrix(true).equals(root)).toBe(true);
});

it('edits and clears targets independently on zero-time redraws and falls back on invalid targets', async () => {
    const actor = await fixture.attach('0');
    const other = await fixture.attach('0');
    for (const model of [actor, other]) {
        model.update({ speed: 0, elapsedSeconds: 0.32, action: 'Interact' });
    }
    const marker = other.interactionMarker;
    actor.update({ ...still, reach });
    expect(position(actor, 'Grip.R').equalsWithEpsilon(reach, 1e-5)).toBe(true);
    expect(position(actor, 'Forearm.R').y).toBeLessThan(reach.y);
    expect(world(actor, 'Head')).toEqual(world(other, 'Head'));
    actor.update({ ...still, gaze });
    expectGaze(actor, gaze);
    expect(world(actor, 'Grip.R')).toEqual(world(other, 'Grip.R'));
    actor.update({ ...still, reach, gaze });
    actor.update(undefined);
    expectGaze(actor, gaze);
    for (const invalid of [undefined, new Vector3(1, NaN, 0), new Vector3(Infinity, 1, 0)]) {
        actor.update({ ...still, reach: invalid, gaze: invalid });
        for (const joint of ['Grip.R', 'Head']) {
            expect(world(actor, joint)).toEqual(world(other, joint));
        }
    }
    expect(actor.interactionMarker).toEqual(marker);
});

it('clamps reach without stretching or reversing a vertical bend and limits head rotations', async () => {
    const actor = await fixture.attach('0');
    actor.update(still);
    const shoulder = position(actor, 'Arm.R');
    const head = position(actor, 'Head');
    for (const offset of [new Vector3(0, 0, 20), new Vector3(0, 0, 0), new Vector3(0, 0.001, 0), new Vector3(0, 0, -1)]) {
        actor.update({ ...still, reach: shoulder.add(offset), gaze: head.add(offset) });
        const elbow = position(actor, 'Forearm.R');
        const grip = position(actor, 'Grip.R');
        expect(Vector3.Distance(shoulder, elbow)).toBeCloseTo(0.308, 5);
        expect(Vector3.Distance(elbow, grip)).toBeCloseTo(0.314, 5);
        if (offset.z === 20) {
            expect(grip.z - shoulder.z).toBeCloseTo(0.622, 5);
        }
    }
    const elbows = [];
    for (const side of [-1, 1]) {
        actor.update({ ...still, reach: shoulder.add(new Vector3(side * 1e-6, -0.4, 0)), gaze: head.add(new Vector3(side, 10, -1)) });
        elbows.push(position(actor, 'Forearm.R'));
        const angles = actor.joint('Head')!.rotationQuaternion!.toEulerAngles();
        expect(Math.abs(angles.y)).toBeLessThanOrEqual(Math.PI / 3 + 1e-5);
        expect(angles.x).toBeCloseTo(-Math.PI / 5, 5);
    }
    expect(Vector3.Distance(elbows[0], elbows[1])).toBeLessThan(0.0001);
});

it.each(['Grip.R', 'Hand.R'])('reaches through a stationary %s without rotation keys', async (joint) => {
    const io = new NodeIO();
    const level = prepared.get('0')!;
    const document = await io.readBinary(level.bytes);
    for (const clip of document.getRoot().listAnimations()) {
        for (const channel of clip.listChannels()) {
            if (channel.getTargetNode()?.getName() === joint && channel.getTargetPath() === 'rotation') {
                clip.removeChannel(channel);
            }
        }
    }
    prepared.set('stationary', { ...level, bytes: await io.writeBinary(document) });
    const actor = await fixture.attach('stationary');
    actor.update({ speed: 0, elapsedSeconds: 1, reach });
    expect(Vector3.Distance(position(actor, 'Grip.R'), reach)).toBeLessThan(0.00001);
});

it('leaves a missing grip chain authored while still tracking the gaze target', async () => {
    const io = new NodeIO();
    const level = prepared.get('0')!;
    const document = await io.readBinary(level.bytes);
    document.getRoot().listNodes().find((node) => node.getName() === 'Grip.R')!.setName('Socket');
    prepared.set('no-grip', { ...level, bytes: await io.writeBinary(document) });
    const actor = await fixture.attach('no-grip');
    const control = await fixture.attach('0');
    actor.update({ ...still, reach, gaze });
    control.update(still);
    expect(world(actor, 'Socket')).toEqual(world(control, 'Grip.R'));
    expectGaze(actor, gaze);
});

it('preserves authored motion if a wrist track breaks the elbow-to-grip link', async () => {
    const io = new NodeIO();
    const level = prepared.get('0')!;
    const document = await io.readBinary(level.bytes);
    const idle = document.getRoot().listAnimations().find((clip) => clip.getName() === 'Idle')!;
    const wrist = idle.listChannels().find((channel) => channel.getTargetNode()?.getName() === 'Hand.R' && channel.getTargetPath() === 'rotation')!;
    const input = wrist.getSampler()!.getInput()!;
    const values = new Float32Array(input.getCount() * 4);
    for (let i = 0; i < values.length; i += 4) {
        values.set([0, 0, Math.sin(0.4), Math.cos(0.4)], i);
    }
    const output = document.createAccessor().setType('VEC4').setArray(values).setBuffer(input.getBuffer());
    const sampler = document.createAnimationSampler().setInput(input).setOutput(output);
    idle.addSampler(sampler);
    wrist.setSampler(sampler);
    prepared.set('twist', { ...level, bytes: await io.writeBinary(document) });
    const actor = await fixture.attach('twist');
    const control = await fixture.attach('twist');
    actor.update({ ...still, reach, gaze });
    control.update(still);
    expect(world(actor, 'Grip.R')).toEqual(world(control, 'Grip.R'));
    expectGaze(actor, gaze);
});

it('keeps the elbow stable when a close target crosses the shoulder', async () => {
    const actor = await fixture.attach('0');
    actor.update(still);
    const shoulder = position(actor, 'Arm.R');
    const elbow = position(actor, 'Forearm.R');
    for (const distance of [-0.001, 0, 0.001]) {
        actor.update({ ...still, reach: shoulder.add(new Vector3(0, distance, 0)) });
        expect(Vector3.Distance(elbow, position(actor, 'Forearm.R'))).toBeLessThan(0.001);
    }
});

it('avoids flipping the elbow when the target passes directly behind the shoulder', async () => {
    const actor = await fixture.attach('0');
    actor.update(still);
    const shoulder = position(actor, 'Arm.R');
    const chest = actor.joint('Chest')!.computeWorldMatrix(true);
    const elbows = [];
    for (const offset of [0, 0.0001]) {
        const reach = shoulder.add(Vector3.TransformNormal(new Vector3(0, offset, -0.4), chest));
        actor.update({ ...still, reach });
        elbows.push(position(actor, 'Forearm.R'));
    }
    expect(Vector3.Distance(elbows[0], elbows[1])).toBeLessThan(0.001);
});

it.each([{ swing: 173, radius: 0.4 }, { swing: 169, radius: 0.11 }])(
    'keeps the elbow continuous around a full $swing° reach cone at $radius m',
    async ({ swing, radius }) => {
        const actor = await fixture.attach('0');
        actor.update(still);
        const shoulder = position(actor, 'Arm.R');
        const chest = actor.joint('Chest')!.computeWorldMatrix(true).clone();
        const angle = swing * Math.PI / 180;
        const ring = radius * Math.sin(angle);
        let previous: Vector3 | undefined;
        let largestStep = 0;
        for (let i = 0; i <= 3600; i++) {
            const azimuth = i * Math.PI / 1800;
            const offset = new Vector3(ring * Math.cos(azimuth), ring * Math.sin(azimuth), radius * Math.cos(angle));
            const reach = shoulder.add(Vector3.TransformNormal(offset, chest));
            actor.update({ ...still, reach });
            const elbow = position(actor, 'Forearm.R');
            if (previous) {
                largestStep = Math.max(largestStep, Vector3.Distance(previous, elbow));
            }
            previous = elbow;
        }
        expect(largestStep).toBeLessThan(0.002);
    }
);
