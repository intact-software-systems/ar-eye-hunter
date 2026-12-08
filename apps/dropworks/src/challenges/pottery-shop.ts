import {
    RevoluteJoint,
    Vec2
} from 'planck';
import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import {
    ChallengeWorld,
    FIXED_STEP
} from './challenge-world.ts';
import {
    createBlockFixture,
    createCutoutFixture,
    createPegFixture,
    PROP_FRICTION
} from './prop-fixtures.ts';

const LATCH_ANGLE = -1.48;

export class PotteryShop extends ChallengeWorld {
    private readonly shutter: Body;
    private readonly vase: Body;
    private latched = false;
    private readonly hinge: RevoluteJoint;
    private quiet = 0;

    constructor(strokes: readonly BoardStroke[]) {
        super(strokes);
        const shelf = this.createProp({ name: 'shelf', type: 'static', x: 0, y: 0 });
        createBlockFixture(shelf, {
            x: 10.1,
            y: 1.72,
            width: 5.6,
            height: 0.22,
            color: '#ac704a',
            density: 0,
            friction: PROP_FRICTION
        });
        this.shutter = this.createProp({ name: 'shutter', type: 'dynamic', x: 6.65, y: 5.35 });
        createBlockFixture(this.shutter, {
            x: 1.5,
            y: 0,
            width: 3,
            height: 0.24,
            color: '#608266',
            density: 0.44,
            friction: PROP_FRICTION
        });
        createPegFixture(this.shutter, { x: 2.75, y: 0.18, radius: 0.13, color: '#bd9747', density: 0.4 });
        const propped = {
            enableLimit: true,
            lowerAngle: -Math.PI / 2,
            upperAngle: 0,
            enableMotor: true,
            motorSpeed: 0.8,
            maxMotorTorque: 5.8
        };
        this.hinge = RevoluteJoint(propped, this.anchor, this.shutter, Vec2(6.65, 5.35));
        this.world.createJoint(this.hinge);
        this.vase = this.createVase();
    }

    step(): void {
        if (this.result) {
            return;
        }
        this.elapsed += FIXED_STEP;
        this.world.step(FIXED_STEP);
        if (this.shutter.getAngle() < -0.38 && this.hinge.isMotorEnabled()) {
            this.hinge.enableMotor(false);
        }
        if (!this.latched && this.shutter.getAngle() < LATCH_ANGLE) {
            this.latched = true;
            this.hinge.setLimits(-Math.PI / 2, LATCH_ANGLE);
        }
        const at = this.vase.getPosition();
        const upright = Math.cos(this.vase.getAngle()) > 0.97 && at.x > 7.3 && at.x < 12.9 &&
            Math.abs(at.y - 2.55) < 0.12;
        const settled = upright && this.vase.getLinearVelocity().length() < 0.15 &&
            Math.abs(this.vase.getAngularVelocity()) < 0.15;
        this.quiet = this.latched && settled ? this.quiet + FIXED_STEP : 0;
        if (this.quiet > 1) {
            this.result = 'sheltered';
        }
        else if (at.y < 1.3 || this.elapsed > 12) {
            this.result = 'unprotected';
        }
    }

    private createVase(): Body {
        const vase = this.createProp({ name: 'vase', type: 'dynamic', x: 10.55, y: 2.55 });
        createCutoutFixture(vase, {
            points: [
                [-0.23, -0.7],
                [0.23, -0.7],
                [0.44, -0.15],
                [0.41, 0.27],
                [0.2, 0.48],
                [-0.2, 0.48],
                [-0.41, 0.27],
                [-0.44, -0.15]
            ],
            color: '#315a89',
            density: 1
        });
        createBlockFixture(vase, {
            x: 0,
            y: 0.55,
            width: 0.33,
            height: 0.19,
            color: '#315a89',
            density: 1,
            friction: PROP_FRICTION
        });
        createBlockFixture(vase, {
            x: 0,
            y: 0.68,
            width: 0.48,
            height: 0.08,
            color: '#c9d4c5',
            density: 0.7,
            friction: PROP_FRICTION
        });
        return vase;
    }
}
