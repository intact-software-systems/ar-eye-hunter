import { Vec2 } from 'planck';
import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import {
    ChallengeWorld,
    FIXED_STEP
} from './challenge-world.ts';
import {
    createBlockFixture,
    createPegFixture
} from './prop-fixtures.ts';

export class NightTrain extends ChallengeWorld {
    private readonly suitcase: Body;
    private braking = false;

    constructor(strokes: readonly BoardStroke[]) {
        super(strokes);
        const rack = this.createProp({ name: 'rack', type: 'static', x: 0, y: 0 });
        createBlockFixture(rack, {
            x: 5.8,
            y: 3.9,
            width: 9.2,
            height: 0.18,
            color: '#ad7936',
            density: 0,
            friction: 0.16
        });
        createPegFixture(rack, { x: 9.55, y: 5.95, radius: 0.17, color: '#c89850', density: 0 });
        createPegFixture(rack, { x: 9.55, y: 5.53, radius: 0.17, color: '#b98843', density: 0 });
        this.suitcase = this.createProp({ name: 'suitcase', type: 'dynamic', x: 5.3, y: 4.65 });
        createBlockFixture(this.suitcase, {
            x: 0,
            y: 0,
            width: 1.75,
            height: 1.24,
            color: '#ad6133',
            density: 1,
            friction: 0.15
        });
    }

    step(): void {
        if (this.result) {
            return;
        }
        this.elapsed += FIXED_STEP;
        const braking = this.elapsed > 1 && this.elapsed < 2.75;
        if (braking !== this.braking) {
            this.braking = braking;
            this.world.setGravity(Vec2(braking ? 4.6 : 0, -9.8));
            this.suitcase.setAwake(true);
            for (const body of this.ink) {
                body.setAwake(true);
            }
        }
        this.world.step(FIXED_STEP);
        const at = this.suitcase.getPosition();
        if (at.y < 2.55 || at.x > 14.9) {
            this.result = 'fallen';
        }
        else if (
            this.elapsed > 4.6 && at.x >= 1.2 && at.x <= 10.4 && at.y > 4 && at.y < 5.25 &&
            this.suitcase.getLinearVelocity().length() < 0.18
        ) {
            this.result = 'secured';
        }
        else if (this.elapsed >= 10) {
            this.result = 'fallen';
        }
    }
}
