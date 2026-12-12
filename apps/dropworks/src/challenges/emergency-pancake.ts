import { Vec2 } from 'planck';
import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import { ChallengeWorld, FIXED_STEP } from './challenge-world.ts';
import { createBlockFixture, createPegFixture } from './prop-fixtures.ts';

export class EmergencyPancake extends ChallengeWorld {
    private readonly pancake: Body;
    private readonly spatula: Body;
    private tripped = false;
    private launched = false;
    private servedFor = 0;

    constructor(strokes: readonly BoardStroke[]) {
        super(strokes);
        const counter = this.createProp({ name: 'counter-pegs', type: 'static', x: 0, y: 0 });
        for (const [x, y] of [[2.6, 5.5], [6.5, 3.8], [10.6, 3.05], [13.2, 2.2]]) {
            createPegFixture(counter, { x, y, radius: 0.15, density: 0, color: '#ae7944' });
        }
        const marble = this.createProp({ name: 'amber-marble', type: 'dynamic', x: 3, y: 7.55 });
        createPegFixture(marble, { x: 0, y: 0, radius: 0.26, density: 1.6, color: '#e39a21' });
        this.spatula = this.createProp({ name: 'spring-spatula', type: 'kinematic', x: 8.1, y: 2.15 });
        createBlockFixture(this.spatula, {
            x: 0,
            y: 0,
            width: 2.7,
            height: 0.16,
            density: 0,
            friction: 0.6,
            color: '#797e81'
        });
        this.pancake = this.createProp({ name: 'pancake', type: 'dynamic', x: 9.12, y: 2.39 });
        createBlockFixture(this.pancake, {
            x: 0,
            y: 0,
            width: 0.83,
            height: 0.22,
            density: 0.7,
            friction: 0.08,
            color: '#cc8644'
        });
        const plate = this.createProp({ name: 'plate', type: 'static', x: 14.45, y: 1.35 });
        createBlockFixture(plate, {
            x: 0,
            y: 0,
            width: 2.35,
            height: 0.17,
            color: '#638c88',
            density: 0,
            friction: 0.8
        });
        createBlockFixture(plate, {
            x: 1.14,
            y: 0.41,
            width: 0.12,
            height: 0.88,
            color: '#638c88',
            density: 0,
            friction: 0.8
        });
        this.world.on('begin-contact', (contact) => {
            const a = contact.getFixtureA().getBody();
            const b = contact.getFixtureB().getBody();
            if ((a === marble && b === this.spatula) || (b === marble && a === this.spatula)) {
                this.tripped = true;
            }
        });
    }

    step(): void {
        if (this.result) {
            return;
        }
        if (this.tripped && !this.launched) {
            this.launched = true;
            this.pancake.setLinearVelocity(Vec2(2.85, 6.25));
            this.pancake.setAngularVelocity(4.8);
            this.spatula.setAngularVelocity(3.2);
        }
        if (this.spatula.getAngle() > 0.48) {
            this.spatula.setAngularVelocity(0);
        }
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        const at = this.pancake.getPosition();
        const plated = this.launched && at.x > 13.28 && at.x < 15.59 && at.y > 1.4 && at.y < 2.1;
        this.servedFor = plated ? this.servedFor + FIXED_STEP : 0;
        if (this.servedFor > 0.5) {
            this.result = 'served';
        }
        else if (at.y < 0.6 || this.elapsed >= 12) {
            this.result = this.launched ? 'splatted' : 'unflipped';
        }
    }
}
