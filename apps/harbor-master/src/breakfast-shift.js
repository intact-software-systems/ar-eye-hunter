import { Vec2 } from 'planck';

import { fixedStep } from './drawing-world.js';
import { block, cutout, peg, WorkshopProps } from './workshop-props.js';

export class BreakfastShift extends WorkshopProps {
    constructor(strokes) {
        super(strokes);
        const kitchen = this.prop('pan', 'static', 0, 0);
        peg(kitchen, 4.1, 4.5, 0.16, '#b48748');
        peg(kitchen, 7.7, 3.16, 0.16, '#b48748');
        block(kitchen, 11.1, 1.14, 3.2, 0.18, '#39423e');
        block(kitchen, 9.58, 1.48, 0.16, 0.68, '#424b48');
        block(kitchen, 12.62, 1.48, 0.16, 0.68, '#424b48');
        this.egg = this.prop('egg', 'dynamic', 4.85, 7.65);
        peg(this.egg, 0, 0, 0.34, '#f8e3b6', 1.05);
        peg(this.egg, 0, 0.13, 0.262, '#f8e3b6', 0.7);
        this.yolk = this.prop('yolk', 'dynamic', 4.85, 7.65);
        peg(this.yolk, 0, 0, 0.24, '#efa62b', 1.4);
        this.yolk.setLinearDamping(0.16);
        this.shells = [-1, 1].map(side => {
            const shell = this.prop(side < 0 ? 'left shell' : 'right shell', 'dynamic', 0, 0);
            cutout(shell, [[-0.17, 0.08], [-0.1, -0.12], [0.14, -0.1], [0.17, 0.1], [0, 0.02]], '#f4d9ac', 0.3);
            shell.setActive(false);
            return shell;
        });
        this.yolk.setActive(false);
        this.crack = false;
        this.settled = 0;
        this.world.on('post-solve', (contact, impulse) => {
            const hitEgg = contact.getFixtureA().getBody() === this.egg || contact.getFixtureB().getBody() === this.egg;
            if (hitEgg && impulse.normalImpulses.some(value => value > 0.55)) {
                this.crack = true;
            }
        });
    }

    releaseYolk() {
        const at = this.egg.getPosition();
        const velocity = this.egg.getLinearVelocity();
        this.egg.setActive(false);
        this.yolk.setPosition(Vec2(at.x, at.y));
        this.yolk.setLinearVelocity(velocity);
        this.yolk.setActive(true);
        for (const [i, shell] of this.shells.entries()) {
            const side = i === 0 ? -1 : 1;
            shell.setPosition(Vec2(at.x + side * 0.43, at.y + 0.12));
            shell.setLinearVelocity(Vec2(velocity.x + side * 0.6, velocity.y + 0.4));
            shell.setAngularVelocity(side * 2);
            shell.setActive(true);
        }
        this.crack = false;
    }

    step() {
        if (this.result) {
            return;
        }
        this.elapsed += fixedStep;
        this.world.step(fixedStep);
        if (this.crack) {
            this.releaseYolk();
        }
        const at = this.yolk.getPosition();
        const inPan = this.yolk.isActive() && at.x > 9.66 && at.x < 12.54 && at.y > 1.23 && at.y < 1.85;
        const resting = inPan && this.yolk.getLinearVelocity().length() < 0.48;
        this.settled = resting ? this.settled + fixedStep : 0;
        if (this.settled > 0.85) {
            this.result = 'served';
        } else if ((this.yolk.isActive() && at.y < 0.65) || this.elapsed > 14) {
            this.result = 'spilled';
        }
    }
}
