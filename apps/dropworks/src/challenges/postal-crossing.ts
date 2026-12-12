import { RevoluteJoint } from 'planck';
import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import { ChallengeWorld } from './challenge-world.ts';
import { createBlockFixture, createCutoutFixture, createPegFixture } from './prop-fixtures.ts';

export const VAN_HALF_LENGTH = 0.94;

export abstract class PostalCrossing extends ChallengeWorld {
    protected readonly van: Body;

    constructor(strokes: readonly BoardStroke[], westEdge: number, westHeight: number, eastEdge: number, eastHeight: number) {
        super(strokes);
        for (const [name, left, right, height] of [['west-bank', -1, westEdge, westHeight], ['east-bank', eastEdge, 17, eastHeight]] as const) {
            const bank = this.createProp({ name, type: 'static', x: (left + right) / 2, y: 0 });
            createBlockFixture(bank, {
                x: 0, y: height / 2, width: right - left, height,
                color: '#976e52', density: 0, friction: 0.9
            });
        }

        this.van = this.createProp({ name: 'mail-van', type: 'dynamic', x: 2, y: westHeight + 0.55 });
        createCutoutFixture(this.van, {
            points: [
                [-VAN_HALF_LENGTH, -0.15], [VAN_HALF_LENGTH, -0.15], [0.94, 0.18],
                [0.65, 0.65], [0.34, 0.7], [-0.94, 0.7]
            ],
            color: '#ffc349', density: 1
        });
        for (const [name, x] of [['rear-wheel', 1.39], ['front-wheel', 2.62]] as const) {
            const wheel = this.createProp({ name, type: 'dynamic', x, y: westHeight + 0.29 });
            createPegFixture(wheel, { x: 0, y: 0, radius: 0.29, color: '#303d40', density: 1 });
            this.world.createJoint(RevoluteJoint(
                { enableMotor: true, motorSpeed: -8.5, maxMotorTorque: 4 },
                this.van, wheel, wheel.getPosition()
            ));
        }
    }
}
