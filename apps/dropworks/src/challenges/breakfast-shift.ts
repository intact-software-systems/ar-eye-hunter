import { Vec2 } from 'planck';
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

export class BreakfastShift extends ChallengeWorld {
    private readonly egg: Body;
    private readonly yolk: Body;
    private readonly shells: readonly Body[];
    private crack = false;
    private settled = 0;

    constructor(strokes: readonly BoardStroke[]) {
        super(strokes);
        this.createKitchen();
        this.egg = this.createEgg();
        this.yolk = this.createProp({ name: 'yolk', type: 'dynamic', x: 4.85, y: 7.65 });
        createPegFixture(this.yolk, { x: 0, y: 0, radius: 0.24, color: '#efa62b', density: 1.4 });
        this.yolk.setLinearDamping(0.16);
        this.shells = [this.createShell('left shell'), this.createShell('right shell')];
        this.yolk.setActive(false);
        this.world.on('post-solve', (contact, impulse) => {
            const hitEgg = contact.getFixtureA().getBody() === this.egg || contact.getFixtureB().getBody() === this.egg;
            if (hitEgg && impulse.normalImpulses.some((value) => value > 0.55)) {
                this.crack = true;
            }
        });
    }

    step(): void {
        if (this.result) {
            return;
        }
        this.elapsed += FIXED_STEP;
        this.world.step(FIXED_STEP);
        if (this.crack) {
            this.releaseYolk();
        }
        const at = this.yolk.getPosition();
        const inPan = this.yolk.isActive() && at.x > 9.66 && at.x < 12.54 && at.y > 1.23 && at.y < 1.85;
        const resting = inPan && this.yolk.getLinearVelocity().length() < 0.48;
        this.settled = resting ? this.settled + FIXED_STEP : 0;
        if (this.settled > 0.85) {
            this.result = 'served';
        }
        else if ((this.yolk.isActive() && at.y < 0.65) || this.elapsed > 14) {
            this.result = 'spilled';
        }
    }

    private createKitchen(): void {
        const kitchen = this.createProp({ name: 'pan', type: 'static', x: 0, y: 0 });
        createPegFixture(kitchen, { x: 4.1, y: 4.5, radius: 0.16, color: '#b48748', density: 0 });
        createPegFixture(kitchen, { x: 7.7, y: 3.16, radius: 0.16, color: '#b48748', density: 0 });
        createBlockFixture(kitchen, {
            x: 11.1,
            y: 1.14,
            width: 3.2,
            height: 0.18,
            color: '#39423e',
            density: 0,
            friction: PROP_FRICTION
        });
        for (const x of [9.58, 12.62]) {
            createBlockFixture(kitchen, {
                x,
                y: 1.48,
                width: 0.16,
                height: 0.68,
                color: '#424b48',
                density: 0,
                friction: PROP_FRICTION
            });
        }
    }

    private createEgg(): Body {
        const egg = this.createProp({ name: 'egg', type: 'dynamic', x: 4.85, y: 7.65 });
        createPegFixture(egg, { x: 0, y: 0, radius: 0.34, color: '#f8e3b6', density: 1.05 });
        createPegFixture(egg, { x: 0, y: 0.13, radius: 0.262, color: '#f8e3b6', density: 0.7 });
        return egg;
    }

    private createShell(name: string): Body {
        const shell = this.createProp({ name, type: 'dynamic', x: 0, y: 0 });
        createCutoutFixture(shell, {
            points: [[-0.17, 0.08], [-0.1, -0.12], [0.14, -0.1], [0.17, 0.1], [0, 0.02]],
            color: '#f4d9ac',
            density: 0.3
        });
        shell.setActive(false);
        return shell;
    }

    private releaseYolk(): void {
        const at = this.egg.getPosition();
        const velocity = this.egg.getLinearVelocity();
        this.egg.setActive(false);
        this.yolk.setPosition(Vec2(at.x, at.y));
        this.yolk.setLinearVelocity(velocity);
        this.yolk.setActive(true);
        for (const [index, shell] of this.shells.entries()) {
            const side = index === 0 ? -1 : 1;
            shell.setPosition(Vec2(at.x + side * 0.43, at.y + 0.12));
            shell.setLinearVelocity(Vec2(velocity.x + side * 0.6, velocity.y + 0.4));
            shell.setAngularVelocity(side * 2);
            shell.setActive(true);
        }
        this.crack = false;
    }
}
