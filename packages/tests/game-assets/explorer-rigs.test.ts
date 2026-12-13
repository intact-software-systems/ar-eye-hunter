import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { expect, it } from 'vitest';

import {
    explorer,
    ModelScene,
    world
} from './model-scene.ts';
import { prepareModelLevels } from './prepare-model-levels.ts';

const scout = 'rallar-scout';

it('transfers all six actions between explorers while solving the same targets with different arm lengths', async () => {
    const wayfinder = await prepareModelLevels(explorer);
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
