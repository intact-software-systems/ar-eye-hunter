import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { NodeIO } from '@gltf-transform/core';
import {
    beforeAll,
    expect,
    it
} from 'vitest';

import type { PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';

import {
    explorer,
    ModelScene,
    world
} from './model-scene.ts';
import { prepareModelLevels } from './prepare-model-levels.ts';

const scout = 'rallar-scout';
let wayfinder: PreparedAssetLevel[];

beforeAll(async () => {
    wayfinder = await prepareModelLevels(explorer);
});

async function createEditedRig(
    joint: string,
    missing: 'all clips' | 'all tracks' | 'Walk' | 'Interact' | 'none',
    property: 'rotation' | 'scale'
): Promise<PreparedAssetLevel> {
    const io = new NodeIO();
    const level = wayfinder[0];
    const document = await io.readBinary(level.bytes);
    const root = document.getRoot();
    const bone = root.listNodes().find((node) => node.getName() === joint)!;
    if (property === 'rotation') {
        bone.setRotation([Math.sin(0.025), 0, 0, Math.cos(0.025)]);
    }
    else {
        bone.setScale([1, 1.3, 1]);
    }
    for (const clip of root.listAnimations()) {
        if (missing !== 'all clips' && missing !== 'all tracks' && clip.getName() !== missing) {
            continue;
        }
        for (const channel of clip.listChannels()) {
            if (channel.getTargetNode() === bone && (missing === 'all tracks' || channel.getTargetPath() === property)) {
                clip.removeChannel(channel);
            }
        }
    }
    for (const skin of root.listSkins()) {
        const binds = skin.getInverseBindMatrices()!;
        for (const [index, node] of skin.listJoints().entries()) {
            binds.setElement(index, Matrix.FromArray(node.getWorldMatrix()).invert().asArray());
        }
    }

    return { ...level, bytes: await io.writeBinary(document) };
}

it.each(
    [
        { joint: 'Calf.R', endpoint: 'Foot.R', missing: 'all clips', property: 'scale' },
        { joint: 'Root', endpoint: 'Foot.R', missing: 'all clips', property: 'scale' },
        { joint: 'Arm.R', endpoint: 'Grip.R', missing: 'Walk', property: 'scale' },
        { joint: 'Hand.R', endpoint: 'Grip.R', missing: 'all tracks', property: 'scale' },
        { joint: 'Hand.R', endpoint: 'Grip.R', missing: 'all tracks', property: 'rotation' }
    ] as const
)('keeps $endpoint authored when $joint uses unsupported rest $property in $missing', async ({ joint, endpoint, missing, property }) => {
    const fixture = new ModelScene(new Map([[explorer, await createEditedRig(joint, missing, property)]]));
    try {
        const actor = await fixture.attach(explorer);
        const control = await fixture.attach(explorer);
        const walk = { speed: 1.5, elapsedSeconds: 1 };
        const reach = new Vector3(0.42, 1.21, 0.42);
        actor.update({ ...walk, direction: Math.PI / 2, reach });
        control.update(walk);
        expect(world(actor, endpoint)).toEqual(world(control, endpoint));
        const other = endpoint === 'Grip.R' ? 'Foot.R' : 'Grip.R';
        expect(world(actor, other)).not.toEqual(world(control, other));
    }
    finally {
        fixture.engine.dispose();
    }
});

it.each(
    [
        { joint: 'Calf.R', endpoint: 'Foot.R', missing: 'Interact', property: 'scale' },
        { joint: 'Root', endpoint: 'Foot.R', missing: 'none', property: 'scale' },
        { joint: 'Arm.R', endpoint: 'Grip.R', missing: 'none', property: 'scale' },
        { joint: 'Hand.R', endpoint: 'Grip.R', missing: 'none', property: 'rotation' }
    ] as const
)('solves $endpoint when every body clip overrides the rest $property of $joint', async ({ joint, endpoint, missing, property }) => {
    const fixture = new ModelScene(new Map([[explorer, wayfinder[0]], ['edited', await createEditedRig(joint, missing, property)]]));
    try {
        const actor = await fixture.attach('edited');
        const control = await fixture.attach(explorer);
        for (const model of [actor, control]) {
            model.update({ speed: 1.5, elapsedSeconds: 1, direction: Math.PI / 2, reach: new Vector3(0.42, 1.21, 0.42) });
        }
        expect(world(actor, endpoint)).toEqual(world(control, endpoint));
    }
    finally {
        fixture.engine.dispose();
    }
});

it('transfers all six actions between explorers while solving the same targets with different arm lengths', async () => {
    const ridgeline = await prepareModelLevels(scout);
    const prepared = new Map(wayfinder.flatMap((level, index) => [
        [explorer + index, level] as const,
        [scout + index, ridgeline[index]] as const
    ]));
    const fixture = new ModelScene(prepared);
    try {
        for (const index of wayfinder.keys()) {
            const donor = await fixture.attach(explorer + index);
            const recipient = await fixture.attach(scout + index);
            expect(Math.abs(recipient.joint('Arm.R')!.position.x)).toBeGreaterThan(Math.abs(donor.joint('Arm.R')!.position.x));
            expect(recipient.joint('Forearm.R')!.position.length()).toBeGreaterThan(donor.joint('Forearm.R')!.position.length());
            for (
                const [clip, speed, elapsedSeconds, action] of [
                    ['Idle', 0, 0.53, undefined],
                    ['Run', 4, 0.31, undefined],
                    ['Jump', 0, 0.25, 'Jump'],
                    ['Land', 0, 0.21, 'Land'],
                    ['Walk', 1.5, 0.45, undefined],
                    ['Interact', 1.5, 0.56, 'Interact']
                ] as const
            ) {
                const motion = { speed, elapsedSeconds, action, direction: 0.78 };
                donor.update(motion);
                recipient.update(motion);
                expect(recipient.clip).toBe(clip);
                for (const joint of ['Foot.L', 'Foot.R', 'Head']) {
                    expect(world(recipient, joint)).toEqual(world(donor, joint).map((value) => expect.closeTo(value, 5)));
                }
                for (const joint of ['Arm.R', 'Forearm.R']) {
                    const rotation = recipient.joint(joint)!.rotationQuaternion!;
                    expect(rotation.equalsWithEpsilon(donor.joint(joint)!.rotationQuaternion!, 1e-5)).toBe(true);
                }
            }
            const reach = new Vector3(0.42, 1.25, 0.42);
            for (const actor of [donor, recipient]) {
                expect(actor.baseClip).toBe('Walk');
                expect(actor.interactionMarker?.count).toBe(1);
                const left = world(actor, 'Foot.L')[13];
                actor.update({ speed: 1.5, elapsedSeconds: 0, reach, ground: { left: 0.06, right: 0 } });
                expect(world(actor, 'Foot.L')[13] - left).toBeCloseTo(0.06, 5);
                const grip = actor.joint('Grip.R')!.computeWorldMatrix(true).getTranslation();
                expect(Vector3.Distance(grip, reach)).toBeLessThan(1e-5);
            }
        }
    }
    finally {
        fixture.engine.dispose();
    }
});
