import { Vec2 } from 'planck';

import { fixedStep } from './drawing-world.js';
import { block, peg, WorkshopProps } from './workshop-props.js';

export class NightTrain extends WorkshopProps {
    constructor(strokes) {
        super(strokes);
        this.braking = false;
        const rack = this.prop('rack', 'static', 0, 0);
        block(rack, 5.8, 3.9, 9.2, 0.18, '#ad7936', 0, 0.16);
        peg(rack, 9.55, 5.95, 0.17, '#c89850');
        peg(rack, 9.55, 5.53, 0.17, '#b98843');
        this.suitcase = this.prop('suitcase', 'dynamic', 5.3, 4.65);
        block(this.suitcase, 0, 0, 1.75, 1.24, '#ad6133', 1, 0.15);
    }

    step() {
        if (this.result) {
            return;
        }
        this.elapsed += fixedStep;
        const braking = this.elapsed > 1 && this.elapsed < 2.75;
        if (braking !== this.braking) {
            this.braking = braking;
            this.world.setGravity(Vec2(braking ? 4.6 : 0, -9.8));
            this.suitcase.setAwake(true);
            for (const body of this.ink) {
                body.setAwake(true);
            }
        }
        this.world.step(fixedStep);
        const at = this.suitcase.getPosition();
        if (at.y < 2.55 || at.x > 14.9) {
            this.result = 'fallen';
        } else if (this.elapsed > 4.6 && at.x >= 1.2 && at.x <= 10.4 &&
            at.y > 4 && at.y < 5.25 && this.suitcase.getLinearVelocity().length() < 0.18) {
            this.result = 'secured';
        } else if (this.elapsed >= 10) {
            this.result = 'fallen';
        }
    }
}
