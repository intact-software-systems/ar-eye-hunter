import { RevoluteJoint, Vec2 } from 'planck';

import { fixedStep } from './drawing-world.js';
import { block, cutout, peg, WorkshopProps } from './workshop-props.js';

export class Orchard extends WorkshopProps {
    constructor(strokes, { center, direction, lift }) {
        super(strokes);
        const branch = this.prop('branch', 'static', center, lift);
        peg(branch, -3 * direction, 4.3, .16, '#7e5137');
        peg(branch, -.4 * direction, 3.45, .16, '#7e5137');
        this.apple = this.prop('apple', 'dynamic', center - 2.45 * direction, 6.7 + lift);
        peg(this.apple, 0, 0, .34, '#e6553c', 1);
        this.basket = this.prop('basket', 'static', center + (2.75 + .25 * lift) * direction, .65 + lift);
        block(this.basket, 0, 0, 3.15, .24, '#a5673b');
        for (const side of [-1, 1]) block(this.basket, side * 1.5, .52, .17, 1.1, '#be8454');
        this.settled = 0;
    }

    step() {
        this.world.step(fixedStep);
        this.elapsed += fixedStep;
        const fruit = this.apple.getPosition();
        const inside = Math.abs(fruit.x - this.basket.getPosition().x) < 1.32 && fruit.y > this.basket.getPosition().y + .2 && fruit.y < this.basket.getPosition().y + .95;
        this.settled = inside && this.apple.getLinearVelocity().length() < .28 ? this.settled + fixedStep : 0;
        if (this.settled > .45) this.result = 'picked';
        else if (this.elapsed > 12) this.result = 'missed';
    }
}

export class Belfry extends WorkshopProps {
    constructor(strokes, { center, direction, lift }) {
        super(strokes);
        const height = 5.55 + lift;
        const frame = this.prop('belfry', 'static', center, height);
        block(frame, 0, .77, 2.45, .19, '#80523b');
        peg(frame, 0, 0, .17, '#8d7547');
        const striker = peg(frame, direction * (1.72 + .12 * lift), -1.25, .22, '#b54f3a');
        const bell = this.prop('bell', 'dynamic', center, height);
        block(bell, 0, -.46, .18, .88, '#926738', .45);
        cutout(bell, [[-.99,-1.65],[.99,-1.65],[.7,-1.19],[.53,-.64],[-.53,-.64],[-.7,-1.19]], '#c49a46', .65);
        block(bell, -direction * 1.15, -.28, 2.25, .15, '#805638', .12);
        this.world.createJoint(RevoluteJoint({}, this.anchor, bell, Vec2(center, height)));
        this.rang = false;
        this.world.on('begin-contact', contact => {
            const a = contact.getFixtureA(), b = contact.getFixtureB();
            if ((a === striker && b.getBody() === bell) || (b === striker && a.getBody() === bell)) this.rang = true;
        });
    }

    step() {
        this.world.step(fixedStep);
        this.elapsed += fixedStep;
        if (this.rang) this.result = 'rang';
        else if (this.elapsed > 8) this.result = 'silent';
    }
}

export class Beacon extends WorkshopProps {
    constructor(strokes, { center, direction, lift }) {
        super(strokes);
        const height = 2.65 + lift;
        const tower = this.prop('tower', 'static', center, height);
        cutout(tower, [[-.6,-height],[.6,-height],[.13,-.3],[-.13,-.3]], '#b17c5b');
        peg(tower, 0, 0, .14, '#ad8751');
        this.arm = this.prop('lanternArm', 'dynamic', center, height);
        block(this.arm, 0, 0, 5.2, .18, '#456764', .65);
        block(this.arm, -direction * 2.52, .19, .13, .4, '#98714d', .4);
        this.lamp = Vec2(direction * 2.18, .38);
        peg(this.arm, this.lamp.x, this.lamp.y, .31, '#f4be4d', .8);
        this.world.createJoint(RevoluteJoint({ enableLimit: true, lowerAngle: -.6, upperAngle: .6 }, this.anchor, this.arm, Vec2(center, height)));
        this.goalHeight = height + 1.15 + .22 * lift;
        this.held = 0;
    }

    step() {
        this.world.step(fixedStep);
        this.elapsed += fixedStep;
        this.held = this.arm.getWorldPoint(this.lamp).y >= this.goalHeight ? this.held + fixedStep : 0;
        if (this.held >= 1) this.result = 'lit';
        else if (this.elapsed > 9) this.result = 'dark';
    }
}
